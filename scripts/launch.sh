#!/usr/bin/env bash
# Start DataKiln, unless it is already running, and open it in the browser.
# The icon made by windows-shortcut.sh runs this in a minimised window; closing that window stops DataKiln.
set -u
cd "$(dirname "$(readlink -f "$0")")/.." || exit 1

export DATAKILN_PORT="${DATAKILN_PORT:-4777}"
url="http://127.0.0.1:$DATAKILN_PORT"
printf '\033]0;DataKiln\007'

# A window that closes on an error takes the message with it.
fail() {
  echo "DataKiln could not start: $1"
  read -r -p "Press Enter to close. " _
  exit 1
}

running() { curl -fsS -o /dev/null --max-time 2 "$url/api/v1/health" 2>/dev/null; }

open_page() {
  if command -v powershell.exe >/dev/null; then
    powershell.exe -NoProfile -Command "Start-Process '$url'" </dev/null >/dev/null 2>&1
  else
    xdg-open "$url" >/dev/null 2>&1
  fi
}

wait_then_open() {
  for _ in $(seq 120); do
    if running; then open_page; return 0; fi
    sleep 0.5
  done
  return 1
}

if running; then
  open_page
  exit 0
fi

# A second click while the first is still starting waits for it instead of starting another.
exec 9>"${XDG_RUNTIME_DIR:-/tmp}/datakiln-$DATAKILN_PORT.lock"
if ! flock -n 9; then
  wait_then_open || fail "another start is in progress but $url does not answer"
  exit 0
fi

# Bun 1.4 or later is needed; an older one on the path cannot read bun.lock.
case "$(bun --version 2>/dev/null)" in
  1.[4-9]* | 1.[1-9][0-9]* | [2-9].*) bun=(bun) ;;
  *) bun=(npx --prefer-offline -y -p bun@1.4.4 bun) ;;
esac

# Browsers installed inside the project, if that is where they are.
[ -d data/browsers ] && export PLAYWRIGHT_BROWSERS_PATH="$PWD/data/browsers"

# Model keys are withheld so that nothing run from the icon can be billed.
unset GEMINI_API_KEY GOOGLE_API_KEY ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ANTHROPIC_BASE_URL OPENAI_API_KEY DATAKILN_OPENAI_API_KEY

if [ ! -d node_modules ] || [ bun.lock -nt node_modules ]; then
  "${bun[@]}" install --frozen-lockfile || fail "installing the packages failed"
  touch node_modules
fi

built=apps/web/build/index.html
if [ ! -f "$built" ] || [ -n "$(find apps/web/src apps/web/static packages/schema/src -newer "$built" -print -quit)" ]; then
  echo "Building the workbench..."
  "${bun[@]}" run build || fail "the build failed"
fi

echo "DataKiln is starting at $url. Close this window to stop it."
wait_then_open 9>&- &
"${bun[@]}" run start 9>&- || fail "the service stopped with an error"
