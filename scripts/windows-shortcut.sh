#!/usr/bin/env bash
# Put a DataKiln icon on the Windows desktop and in the Start menu. Run it inside WSL.
set -euo pipefail

root=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
ps=$(command -v powershell.exe) || { echo "powershell.exe was not found: this needs WSL on Windows." >&2; exit 1; }
: "${WSL_DISTRO_NAME:?this needs to run inside WSL}"

# The icon has to live on the Windows disk: Windows cannot read it from WSL while WSL is stopped.
local_app_data=$("$ps" -NoProfile -Command '$env:LOCALAPPDATA' | tr -d '\r')
icon_dir=$(wslpath "$local_app_data")/DataKiln
mkdir -p "$icon_dir"

cp "$root/scripts/datakiln.ico" "$icon_dir/kiln.ico"

# conhost keeps the classic console, which honours "start minimised".
script=$(cat <<'PS'
$ProgressPreference = 'SilentlyContinue'
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
  $link = $shell.CreateShortcut((Join-Path $folder 'DataKiln.lnk'))
  $link.TargetPath = "$env:SystemRoot\System32\conhost.exe"
  $link.Arguments = "wsl.exe -d `"$env:DK_DISTRO`" --cd `"$env:DK_ROOT`" -- bash -lc ./scripts/launch.sh"
  $link.IconLocation = "$env:LOCALAPPDATA\DataKiln\kiln.ico,0"
  $link.WindowStyle = 7
  $link.Description = 'Start DataKiln and open it'
  $link.Save()
  $link.FullName
}
PS
)
DK_DISTRO="$WSL_DISTRO_NAME" DK_ROOT="$root" WSLENV="DK_DISTRO:DK_ROOT${WSLENV:+:$WSLENV}" \
  "$ps" -NoProfile -EncodedCommand "$(printf '%s' "$script" | iconv -t UTF-16LE | base64 -w0)" | tr -d '\r'

echo "To put it on the taskbar: press Start, type DataKiln, right-click it and choose Pin to taskbar."
