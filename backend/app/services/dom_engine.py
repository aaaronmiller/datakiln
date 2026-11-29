"""
Generic DOM step engine for DataKiln.

Site knowledge (URLs, selectors, waits, step order) lives only in workflow,
molecule and selector-registry data. This module interprets a site-agnostic
step grammar against a Playwright-compatible page object:

    {"action": "goto|click|fill|type|press|select|check|uncheck|hover|upload|
                wait|capture|screenshot|assert|scroll|copy",
     "target": "<css | text=... | @registry_key>",
     "fallback_targets": [...],
     "value": "<template>", "files": ["<template>"], "key": "Enter",
     "until": "visible|hidden|attached|detached|url|load|domcontentloaded|
               networkidle|text|timeout",
     "match": "<url glob | regex:... | text>",
     "mode": "text|html|value|attr|url|count", "attr": "href",
     "save_as": "<output name>", "timeout_ms": 30000, "optional": false,
     "delay_before_ms": 250, "delay_after_ms": 0}

Templates use ``{{scope.path.to.value}}`` with scopes ``inputs`` (edge data),
``params`` (node/molecule parameters), ``steps`` (earlier ``save_as`` values)
and ``run`` (run metadata). An unresolved placeholder is an error, never an
empty string.
"""

from __future__ import annotations

import asyncio
import fnmatch
import json
import os
import re
from copy import deepcopy
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional

TEMPLATE_RE = re.compile(r"\{\{\s*([a-zA-Z_][\w]*(?:\.[\w\-]+)*)\s*\}\}")
TEMPLATE_SCOPES = ("inputs", "params", "steps", "run")

SUPPORTED_ACTIONS = {
    "goto", "click", "fill", "type", "press", "select", "check", "uncheck",
    "hover", "upload", "wait", "capture", "screenshot", "assert", "scroll",
    "copy",
}

# Aliases accepted from older editors and specs.
ACTION_ALIASES = {
    "navigate": "goto",
    "open": "goto",
    "waitFor": "wait",
    "waitForVisible": "wait",
    "waitForSelector": "wait",
    "waitForNavigation": "wait",
    "waitForUrl": "wait",
    "extract": "capture",
    "selectOption": "select",
    "setInputFiles": "upload",
    "keypress": "press",
}

DEFAULT_TIMEOUT_MS = 30000
DEFAULT_DELAY_BEFORE_MS = 250


class TemplateError(ValueError):
    """Raised when a template placeholder cannot be resolved."""


class StepError(RuntimeError):
    """Raised when a DOM step fails. Carries the step index for reporting."""

    def __init__(self, index: int, step: Dict[str, Any], message: str):
        self.index = index
        self.step = step
        super().__init__(f"step {index + 1} ({step.get('action')}): {message}")


class DomAutomationBlocked(RuntimeError):
    def __init__(self, blocker: Dict[str, Any]):
        self.blocker = blocker
        super().__init__(blocker.get("message", "DOM automation blocked"))


# ─────────────────────────────────────────────────────────────────────────────
# Templates
# ─────────────────────────────────────────────────────────────────────────────


def _maybe_json(value: Any) -> Any:
    if isinstance(value, str):
        text = value.strip()
        if text[:1] in "{[":
            try:
                return json.loads(text)
            except ValueError:
                return value
    return value


def lookup_path(scope: Dict[str, Any], dotted: str) -> Any:
    """Resolve ``a.b.0.c`` against nested dicts/lists. JSON strings are parsed."""
    current: Any = scope
    for part in dotted.split("."):
        current = _maybe_json(current)
        if isinstance(current, dict):
            if part not in current:
                raise KeyError(dotted)
            current = current[part]
        elif isinstance(current, (list, tuple)) and part.isdigit():
            idx = int(part)
            if idx >= len(current):
                raise KeyError(dotted)
            current = current[idx]
        else:
            raise KeyError(dotted)
    return current


def render_template(value: Any, scope: Dict[str, Any]) -> Any:
    """Render ``{{...}}`` placeholders.

    A string that is exactly one placeholder returns the raw value (so lists
    and dicts survive, e.g. a list of photo paths). Otherwise placeholders are
    stringified into the surrounding text. Dicts and lists render recursively.
    """
    if isinstance(value, dict):
        return {k: render_template(v, scope) for k, v in value.items()}
    if isinstance(value, list):
        return [render_template(v, scope) for v in value]
    if not isinstance(value, str) or "{{" not in value:
        return value

    def resolve(expr: str) -> Any:
        head = expr.split(".", 1)[0]
        if head not in TEMPLATE_SCOPES:
            raise TemplateError(
                f"unknown template scope '{head}' in '{{{{{expr}}}}}'; "
                f"use one of {', '.join(TEMPLATE_SCOPES)}"
            )
        try:
            return lookup_path(scope, expr)
        except KeyError:
            raise TemplateError(f"unresolved template '{{{{{expr}}}}}'") from None

    whole = TEMPLATE_RE.fullmatch(value.strip())
    if whole:
        return resolve(whole.group(1))

    def sub(match: "re.Match[str]") -> str:
        resolved = resolve(match.group(1))
        if isinstance(resolved, (dict, list)):
            return json.dumps(resolved)
        return "" if resolved is None else str(resolved)

    return TEMPLATE_RE.sub(sub, value)


def render_params(value: Any, params: Dict[str, Any]) -> Any:
    """Substitute only ``{{params.*}}`` placeholders (plan time).

    Other scopes (inputs, steps, run) are left for the runtime renderer. A
    params placeholder that names no param is an error.
    """
    if isinstance(value, dict):
        return {k: render_params(v, params) for k, v in value.items()}
    if isinstance(value, list):
        return [render_params(v, params) for v in value]
    if not isinstance(value, str) or "{{" not in value:
        return value

    def resolve(expr: str) -> Any:
        try:
            return lookup_path({"params": params}, expr)
        except KeyError:
            raise TemplateError(f"unresolved template '{{{{{expr}}}}}'") from None

    whole = TEMPLATE_RE.fullmatch(value.strip())
    if whole and whole.group(1).startswith("params."):
        return resolve(whole.group(1))

    def sub(match: "re.Match[str]") -> str:
        expr = match.group(1)
        if not expr.startswith("params."):
            return match.group(0)
        resolved = resolve(expr)
        if isinstance(resolved, (dict, list)):
            return json.dumps(resolved)
        return "" if resolved is None else str(resolved)

    return TEMPLATE_RE.sub(sub, value)


def template_placeholders(value: Any) -> List[str]:
    """List every placeholder expression found in a value (for validation)."""
    found: List[str] = []
    if isinstance(value, dict):
        for v in value.values():
            found.extend(template_placeholders(v))
    elif isinstance(value, list):
        for v in value:
            found.extend(template_placeholders(v))
    elif isinstance(value, str):
        found.extend(m.group(1) for m in TEMPLATE_RE.finditer(value))
    return found


# ─────────────────────────────────────────────────────────────────────────────
# Step normalization
# ─────────────────────────────────────────────────────────────────────────────


def normalize_step(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Map legacy/editor step shapes onto the canonical grammar."""
    step = dict(raw)
    action = step.pop("actionType", None) or step.get("action") or step.get("type")
    step.pop("type", None)
    action = ACTION_ALIASES.get(str(action), str(action)) if action else ""
    original = raw.get("action") or raw.get("actionType")
    step["action"] = action

    if "target" not in step:
        for key in ("selector", "selector_key", "url"):
            if step.get(key):
                value = step.pop(key)
                if key == "selector_key" and not str(value).startswith("@"):
                    value = "@" + str(value)
                step["target"] = value
                break
    if "fallback_selectors" in step and "fallback_targets" not in step:
        step["fallback_targets"] = step.pop("fallback_selectors")
    if "delay" in step and "delay_before_ms" not in step:
        step["delay_before_ms"] = step.pop("delay")
    if "timeout" in step and "timeout_ms" not in step:
        step["timeout_ms"] = step.pop("timeout")
    timing = step.pop("timingOverride", None) or step.pop("timing_override", None)
    if isinstance(timing, dict):
        step.setdefault("timeout_ms", timing.get("timeout_ms") or timing.get("action_timeout_ms"))
        step.setdefault("delay_before_ms", timing.get("delay_ms") or timing.get("default_delay_ms"))
    if action == "type" and original == "type" and "value" in step and raw.get("actionType"):
        # Older editor called "fill" "type"; keep keystroke semantics only when explicit.
        step["action"] = "fill"
    if original in {"waitForVisible", "waitForSelector"}:
        step.setdefault("until", "visible")
    if original == "waitForNavigation":
        step.setdefault("until", "load")
    if original == "waitForUrl":
        step.setdefault("until", "url")
    if "value_source" in step and "value" not in step:
        step["value"] = _value_source_to_template(step.pop("value_source"))
    return {k: v for k, v in step.items() if v is not None}


def _value_source_to_template(source: str) -> str:
    source = str(source)
    if source.startswith("input."):
        return "{{inputs." + source.split(".", 1)[1] + "}}"
    if source.startswith("config."):
        return "{{params." + source.split(".", 1)[1] + "}}"
    return source


def validate_steps(steps: Iterable[Dict[str, Any]]) -> List[str]:
    """Static checks run at plan time. Returns a list of problems."""
    problems: List[str] = []
    for i, raw in enumerate(steps):
        step = normalize_step(raw)
        action = step.get("action")
        where = f"step {i + 1}"
        if action not in SUPPORTED_ACTIONS:
            problems.append(f"{where}: unsupported action '{action}'")
            continue
        needs_target = action in {"click", "fill", "type", "select", "check", "uncheck", "hover", "upload", "capture"}
        if needs_target and not step.get("target"):
            problems.append(f"{where}: '{action}' needs a target selector")
        if action == "goto" and not step.get("target"):
            problems.append(f"{where}: 'goto' needs a URL in target")
        if action == "upload" and not step.get("files") and not step.get("value"):
            problems.append(f"{where}: 'upload' needs files")
        if action == "wait" and not (step.get("target") or step.get("until") or step.get("timeout_ms")):
            problems.append(f"{where}: 'wait' needs a target, an until condition or a timeout")
        for expr in template_placeholders(step):
            if expr.split(".", 1)[0] not in TEMPLATE_SCOPES:
                problems.append(f"{where}: unknown template scope in '{{{{{expr}}}}}'")
    return problems


# ─────────────────────────────────────────────────────────────────────────────
# Selector registry
# ─────────────────────────────────────────────────────────────────────────────


class SelectorResolver:
    """Resolves ``@key`` targets through the selector registry."""

    def __init__(self, lookup: Optional[Callable[[str], Optional[Dict[str, Any]]]] = None):
        self._lookup = lookup

    @classmethod
    def from_registry(cls, registry: Any) -> "SelectorResolver":
        if registry is None:
            return cls(None)

        def lookup(key: str) -> Optional[Dict[str, Any]]:
            getter = getattr(registry, "get_selector", None)
            entry = getter(key) if getter else None
            if entry is None:
                return None
            if isinstance(entry, dict):
                return entry
            return {
                "selector": getattr(entry, "selector", None),
                "fallback_selectors": list(getattr(entry, "fallback_selectors", []) or []),
                "timing_policy": getattr(entry, "timing_policy", None),
            }

        return cls(lookup)

    def targets(self, step: Dict[str, Any]) -> List[str]:
        out: List[str] = []
        for raw in [step.get("target"), *(step.get("fallback_targets") or [])]:
            if not raw:
                continue
            raw = str(raw)
            if raw.startswith("@"):
                key = raw[1:]
                entry = self._lookup(key) if self._lookup else None
                if not entry or not entry.get("selector"):
                    raise ValueError(f"selector key '{key}' is not in the selector registry")
                out.append(entry["selector"])
                out.extend(entry.get("fallback_selectors") or [])
            else:
                out.append(raw)
        seen = set()
        return [t for t in out if not (t in seen or seen.add(t))]


# ─────────────────────────────────────────────────────────────────────────────
# Browser sessions
# ─────────────────────────────────────────────────────────────────────────────


def auth_root() -> Path:
    return Path(os.environ.get("DATAKILN_AUTH_DIR", Path(__file__).resolve().parents[2] / "data" / "auth"))


def upload_root() -> Path:
    return Path(os.environ.get("DATAKILN_UPLOAD_ROOT", Path(__file__).resolve().parents[2] / "data" / "uploads"))


def resolve_auth_profile(name: Optional[str]) -> Dict[str, Optional[str]]:
    """Map an auth profile name to a storage-state file or a persistent profile dir."""
    if not name:
        return {"storage_state_path": None, "user_data_dir": None}
    if not re.fullmatch(r"[A-Za-z0-9_.\-]+", name):
        raise ValueError(f"invalid auth profile name: {name!r}")
    root = auth_root()
    profile_dir = root / f"{name}.profile"
    state_file = root / f"{name}.storage.json"
    if profile_dir.is_dir():
        return {"storage_state_path": None, "user_data_dir": str(profile_dir)}
    if state_file.is_file():
        return {"storage_state_path": str(state_file), "user_data_dir": None}
    raise FileNotFoundError(
        f"auth profile '{name}' not found; capture it with "
        f"scripts/capture_auth_state.py --profile {name}"
    )


class BrowserSessionPool:
    """Run-scoped browser sessions shared by every DOM node that names them.

    A session is created lazily on first use and closed when the run ends,
    so chained DOM nodes keep the same page, cookies and form state.
    """

    def __init__(
        self,
        options: Optional[Dict[str, Any]] = None,
        page_factory: Optional[Callable[[str, Dict[str, Any]], Any]] = None,
    ):
        self.options = dict(options or {})
        self._page_factory = page_factory
        self._sessions: Dict[str, Dict[str, Any]] = {}
        self._playwright = None
        self._lock = asyncio.Lock()

    async def page(self, session: str = "default", config: Optional[Dict[str, Any]] = None) -> Any:
        config = config or {}
        async with self._lock:
            if session in self._sessions:
                return self._sessions[session]["page"]
            if self._page_factory is not None:
                page = self._page_factory(session, config)
                if asyncio.iscoroutine(page):
                    page = await page
                self._sessions[session] = {"page": page, "metadata": {"managed_browser": False}}
                return page
            entry = await self._launch(config)
            self._sessions[session] = entry
            return entry["page"]

    def metadata(self, session: str = "default") -> Dict[str, Any]:
        return dict(self._sessions.get(session, {}).get("metadata", {}))

    async def _launch(self, config: Dict[str, Any]) -> Dict[str, Any]:
        try:
            from playwright.async_api import async_playwright
        except Exception as exc:  # pragma: no cover - exercised only without playwright
            raise RuntimeError(f"Playwright is required for live DOM execution: {exc}") from exc

        if self._playwright is None:
            self._playwright = await async_playwright().start()
        pw = self._playwright
        opts = {**self.options, **{k: v for k, v in config.items() if v is not None}}
        headless = bool(opts.get("headless", True))
        timeout_ms = int(opts.get("browser_timeout_ms", DEFAULT_TIMEOUT_MS))
        viewport = opts.get("viewport") or {"width": 1440, "height": 1000}
        user_agent = opts.get("user_agent")
        auth = resolve_auth_profile(opts.get("auth_profile"))
        storage_state = opts.get("storage_state_path") or auth["storage_state_path"]
        user_data_dir = opts.get("user_data_dir") or auth["user_data_dir"]

        context_kwargs: Dict[str, Any] = {"viewport": viewport}
        if user_agent:
            context_kwargs["user_agent"] = user_agent

        if user_data_dir:
            context = await pw.chromium.launch_persistent_context(user_data_dir, headless=headless, **context_kwargs)
            browser = None
            page = context.pages[0] if context.pages else await context.new_page()
            auth_state = "persistent_profile"
        else:
            browser = await pw.chromium.launch(headless=headless)
            if storage_state:
                if not Path(storage_state).is_file():
                    await browser.close()
                    raise FileNotFoundError(f"storage state not found: {storage_state}")
                context_kwargs["storage_state"] = storage_state
            context = await browser.new_context(**context_kwargs)
            page = await context.new_page()
            auth_state = "storage_state" if storage_state else "none"
        context.set_default_timeout(timeout_ms)
        return {
            "page": page,
            "context": context,
            "browser": browser,
            "metadata": {"managed_browser": True, "headless": headless, "auth_state": auth_state,
                         "auth_profile": opts.get("auth_profile")},
        }

    async def close(self) -> None:
        for entry in list(self._sessions.values()):
            context = entry.get("context")
            browser = entry.get("browser")
            try:
                if context is not None:
                    await context.close()
            except Exception:
                pass
            try:
                if browser is not None:
                    await browser.close()
            except Exception:
                pass
        self._sessions.clear()
        if self._playwright is not None:
            try:
                await self._playwright.stop()
            except Exception:
                pass
            self._playwright = None


# ─────────────────────────────────────────────────────────────────────────────
# Blocker detection
# ─────────────────────────────────────────────────────────────────────────────

BLOCKER_SELECTORS = {
    "captcha": ["iframe[src*='recaptcha']", "iframe[src*='hcaptcha']", "iframe[src*='challenges.cloudflare.com']",
                "[data-sitekey]", ".g-recaptcha", ".h-captcha"],
    "cloudflare_challenge": ["#cf-challenge-running", ".cf-browser-verification", "[name='cf-turnstile-response']"],
}
BLOCKER_TEXT_MARKERS = [
    ("cloudflare_challenge", ["just a moment", "checking your browser", "cf-challenge"]),
    ("captcha", ["verify you are human", "are you human", "captcha"]),
    ("access_denied", ["access denied", "request blocked", "unusual traffic"]),
    ("auth_required", ["sign in to continue", "log in to continue", "login to continue", "authentication required"]),
]
BLOCKER_MESSAGE = "DOM automation blocked by {kind}; human auth/session or API fallback required"


async def detect_blocker(page: Any) -> Optional[Dict[str, Any]]:
    """Detect challenge pages from the title, URL, top headings and widget markers.

    Body text is not scanned: an ordinary page that mentions "captcha" or
    "access denied" in its content must not stop a run.
    """
    title, url, headings = "", "", ""
    try:
        title = (await page.title()) or ""
    except Exception:
        pass
    try:
        url = page.url or ""
    except Exception:
        pass
    try:
        headings = (await page.locator("h1, h2").first.inner_text(timeout=500)) or ""
    except Exception:
        pass
    haystack = f"{title}\n{url}\n{headings}".lower()
    for kind, markers in BLOCKER_TEXT_MARKERS:
        for marker in markers:
            if marker in haystack:
                return {"kind": kind, "marker": marker, "url": url, "title": title,
                        "message": BLOCKER_MESSAGE.format(kind=kind)}
    for kind, selectors in BLOCKER_SELECTORS.items():
        for selector in selectors:
            try:
                if await page.locator(selector).count() > 0:
                    return {"kind": kind, "selector": selector, "url": url, "title": title,
                            "message": BLOCKER_MESSAGE.format(kind=kind)}
            except Exception:
                continue
    return None


# ─────────────────────────────────────────────────────────────────────────────
# Step runner
# ─────────────────────────────────────────────────────────────────────────────


def _url_matches(url: str, pattern: str) -> bool:
    if pattern.startswith("regex:"):
        return re.search(pattern[6:], url) is not None
    if any(ch in pattern for ch in "*?["):
        return fnmatch.fnmatch(url, pattern)
    return pattern in url


class StepRunner:
    """Executes canonical steps against one page."""

    def __init__(
        self,
        page: Any,
        resolver: SelectorResolver,
        scope: Dict[str, Any],
        url_guard: Callable[[str], str],
        defaults: Optional[Dict[str, Any]] = None,
        check_blockers: bool = True,
        screenshot_dir: Optional[Path] = None,
        blocker_detector: Optional[Callable[[Any], Any]] = None,
    ):
        self.page = page
        self.resolver = resolver
        self.scope = scope
        self.scope.setdefault("steps", {})
        self.url_guard = url_guard
        self.defaults = defaults or {}
        self.check_blockers = check_blockers
        self.screenshot_dir = screenshot_dir
        self.blocker_detector = blocker_detector or detect_blocker
        self.captured: Any = ""
        self.log: List[Dict[str, Any]] = []

    async def run(self, steps: List[Dict[str, Any]]) -> Dict[str, Any]:
        for index, raw in enumerate(steps):
            step = normalize_step(raw)
            try:
                rendered = render_template(step, self.scope)
            except TemplateError as exc:
                raise StepError(index, step, str(exc)) from None
            try:
                await self._run_step(rendered)
                self.log.append({"index": index, "action": rendered.get("action"), "status": "ok"})
            except DomAutomationBlocked:
                raise
            except Exception as exc:
                if rendered.get("optional"):
                    self.log.append({"index": index, "action": rendered.get("action"), "status": "skipped",
                                     "error": str(exc)})
                    continue
                raise StepError(index, rendered, str(exc)) from exc
        return {"result": self.captured, "outputs": dict(self.scope["steps"]), "step_log": self.log}

    def _timeout(self, step: Dict[str, Any]) -> int:
        return int(step.get("timeout_ms") or self.defaults.get("timeout_ms") or DEFAULT_TIMEOUT_MS)

    async def _first_locator(self, step: Dict[str, Any], state: str = "visible") -> Any:
        """Return the first target that becomes ``state`` within the timeout."""
        targets = self.resolver.targets(step)
        if not targets:
            raise ValueError(f"'{step.get('action')}' needs a target")
        timeout = self._timeout(step)
        per_target = max(1000, timeout // max(1, len(targets))) if len(targets) > 1 else timeout
        last: Optional[Exception] = None
        for target in targets:
            locator = self.page.locator(target).first
            try:
                await locator.wait_for(state=state, timeout=per_target)
                return locator
            except Exception as exc:
                last = exc
        raise last or ValueError("no target matched")

    def _save(self, step: Dict[str, Any], value: Any) -> None:
        self.captured = value
        name = step.get("save_as")
        if name:
            self.scope["steps"][name] = value

    async def _run_step(self, step: Dict[str, Any]) -> None:
        action = step.get("action")
        if action not in SUPPORTED_ACTIONS:
            raise ValueError(f"unsupported action '{action}'")
        delay = step.get("delay_before_ms", self.defaults.get("delay_before_ms", DEFAULT_DELAY_BEFORE_MS))
        if delay:
            await self.page.wait_for_timeout(int(delay))
        timeout = self._timeout(step)
        page = self.page

        if action == "goto":
            url = self.url_guard(str(step["target"]))
            await page.goto(url, wait_until=step.get("until", "domcontentloaded"), timeout=timeout)
        elif action == "click":
            locator = await self._first_locator(step)
            await locator.click(timeout=timeout)
        elif action == "fill":
            locator = await self._first_locator(step)
            await locator.fill("" if step.get("value") is None else str(step.get("value")), timeout=timeout)
        elif action == "type":
            locator = await self._first_locator(step)
            await locator.press_sequentially(str(step.get("value", "")), delay=int(step.get("key_delay_ms", 20)))
        elif action == "press":
            key = step.get("key") or step.get("value") or "Enter"
            if step.get("target"):
                locator = await self._first_locator(step)
                await locator.press(str(key), timeout=timeout)
            else:
                await page.keyboard.press(str(key))
        elif action == "select":
            locator = await self._first_locator(step)
            option = step.get("option", step.get("value"))
            if isinstance(option, dict):
                await locator.select_option(**option, timeout=timeout)
            else:
                values = option if isinstance(option, list) else [str(option)]
                try:
                    await locator.select_option(value=values, timeout=timeout)
                except Exception:
                    await locator.select_option(label=values, timeout=timeout)
        elif action in {"check", "uncheck"}:
            locator = await self._first_locator(step)
            await (locator.check if action == "check" else locator.uncheck)(timeout=timeout)
        elif action == "hover":
            locator = await self._first_locator(step)
            await locator.hover(timeout=timeout)
        elif action == "upload":
            files = step.get("files", step.get("value"))
            if isinstance(files, str):
                files = [f for f in re.split(r"[\n,]", files) if f.strip()]
            paths = [str(self._resolve_upload(f)) for f in (files or [])]
            if not paths:
                raise ValueError("no files to upload")
            locator = await self._first_locator(step, state="attached")
            await locator.set_input_files(paths, timeout=timeout)
        elif action == "wait":
            await self._wait(step, timeout)
        elif action == "capture":
            locator = await self._first_locator(step, state=step.get("state", "attached"))
            mode = step.get("mode", "text")
            if mode == "text":
                value = await locator.inner_text(timeout=timeout)
            elif mode == "html":
                value = await locator.inner_html(timeout=timeout)
            elif mode == "value":
                value = await locator.input_value(timeout=timeout)
            elif mode == "attr":
                value = await locator.get_attribute(step.get("attr", "href"), timeout=timeout)
            elif mode == "count":
                value = await page.locator(self.resolver.targets(step)[0]).count()
            else:
                raise ValueError(f"unknown capture mode '{mode}'")
            self._save(step, value)
        elif action == "screenshot":
            directory = self.screenshot_dir or upload_root().parent / "outputs" / "screenshots"
            directory.mkdir(parents=True, exist_ok=True)
            name = re.sub(r"[^A-Za-z0-9_.\-]", "-", str(step.get("value") or f"shot-{len(self.log) + 1}"))
            path = directory / (name if name.endswith(".png") else name + ".png")
            await page.screenshot(path=str(path), full_page=bool(step.get("full_page", True)))
            self._save(step, str(path))
        elif action == "assert":
            await self._assert(step, timeout)
        elif action == "scroll":
            if step.get("target"):
                locator = await self._first_locator(step, state="attached")
                await locator.scroll_into_view_if_needed(timeout=timeout)
            else:
                await page.mouse.wheel(0, int(step.get("value") or 800))
        elif action == "copy":
            locator = await self._first_locator(step)
            await locator.click(timeout=timeout)
            self._save(step, await page.evaluate("navigator.clipboard.readText()"))

        if step.get("save_as") and action in {"goto", "wait"}:
            self._save(step, page.url)
        if self.check_blockers and action in {"goto", "click", "press", "wait"}:
            blocker = await self.blocker_detector(page)
            if blocker:
                raise DomAutomationBlocked(blocker)
        if step.get("delay_after_ms"):
            await page.wait_for_timeout(int(step["delay_after_ms"]))

    def _resolve_upload(self, value: Any) -> Path:
        root = upload_root().resolve()
        candidate = Path(str(value)).expanduser()
        if not candidate.is_absolute():
            candidate = root / candidate
        resolved = candidate.resolve()
        try:
            resolved.relative_to(root)
        except ValueError:
            raise ValueError(f"upload path is outside the upload folder ({root}): {value}") from None
        if not resolved.is_file():
            raise FileNotFoundError(f"upload file not found: {resolved}")
        return resolved

    async def _wait(self, step: Dict[str, Any], timeout: int) -> None:
        until = step.get("until")
        page = self.page
        if until in {"load", "domcontentloaded", "networkidle"}:
            await page.wait_for_load_state(until, timeout=timeout)
        elif until == "url":
            pattern = str(step.get("match") or step.get("value") or "")
            if not pattern:
                raise ValueError("wait until url needs match")
            await page.wait_for_url(lambda u: _url_matches(str(u), pattern), timeout=timeout)
        elif until == "text":
            text = str(step.get("match") or step.get("value") or "")
            if step.get("target"):
                locator = await self._first_locator(step, state="attached")
                await locator.filter(has_text=text).first.wait_for(state="visible", timeout=timeout)
            else:
                await page.get_by_text(text).first.wait_for(state="visible", timeout=timeout)
        elif until == "timeout" or (not until and not step.get("target")):
            await page.wait_for_timeout(int(step.get("timeout_ms") or step.get("value") or 1000))
        else:
            await self._first_locator(step, state=until or "visible")

    async def _assert(self, step: Dict[str, Any], timeout: int) -> None:
        expected = step.get("match", step.get("value"))
        if step.get("until") == "url" or (not step.get("target") and expected):
            if not _url_matches(self.page.url, str(expected)):
                raise AssertionError(f"url {self.page.url!r} does not match {expected!r}")
            return
        locator = await self._first_locator(step, state=step.get("state", "visible"))
        if expected is not None:
            text = await locator.inner_text(timeout=timeout)
            pattern = str(expected)
            ok = re.search(pattern[6:], text) if pattern.startswith("regex:") else pattern in text
            if not ok:
                raise AssertionError(f"text {text[:120]!r} does not contain {pattern!r}")


def dry_run_plan(steps: List[Dict[str, Any]], scope: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Render steps without a browser; unresolved templates are reported, not hidden."""
    rendered = []
    for i, raw in enumerate(steps):
        step = normalize_step(raw)
        try:
            out = render_template(deepcopy(step), scope)
            out["_status"] = "ok"
        except TemplateError as exc:
            out = dict(step)
            out["_status"] = f"error: {exc}"
        out["_index"] = i
        rendered.append(out)
    return rendered
