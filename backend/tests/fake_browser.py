"""
A small in-memory browser that implements the subset of the Playwright async
API the DOM step engine uses. Sites are described as data, so the tests
exercise the same generic engine a live run uses without touching a network.

A site maps a URL to a page: a title and a dict of CSS-like selector keys to
``FakeElement``. Clicking an element can navigate (``navigates_to``) or run a
callback that changes the page (``on_click``).
"""

from __future__ import annotations

import fnmatch
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional


class FakeTimeout(Exception):
    pass


class FakeElement:
    def __init__(
        self,
        text: str = "",
        *,
        visible: bool = True,
        value: str = "",
        options: Optional[List[str]] = None,
        attrs: Optional[Dict[str, str]] = None,
        navigates_to: Optional[str] = None,
        on_click: Optional[Callable[["FakeBrowserPage"], None]] = None,
        is_file_input: bool = False,
        html: Optional[str] = None,
    ):
        self.text = text
        self.visible = visible
        self.value = value
        self.options = options or []
        self.attrs = attrs or {}
        self.navigates_to = navigates_to
        self.on_click = on_click
        self.is_file_input = is_file_input
        self.files: List[str] = []
        self.checked = False
        self.selected: List[str] = []
        self.clicks = 0
        self.html = html


class FakeLocator:
    def __init__(self, page: "FakeBrowserPage", selector: str, text_filter: Optional[str] = None):
        self.page = page
        self.selector = selector
        self.text_filter = text_filter

    @property
    def first(self) -> "FakeLocator":
        return self

    def _element(self) -> Optional[FakeElement]:
        element = self.page.elements.get(self.selector)
        if element is not None and self.text_filter and self.text_filter not in element.text:
            return None
        return element

    def _require(self) -> FakeElement:
        element = self._element()
        if element is None:
            raise FakeTimeout(f"locator {self.selector!r} not found")
        return element

    async def wait_for(self, state: str = "visible", timeout: int = 0) -> None:
        element = self._element()
        ok = {
            "visible": element is not None and element.visible,
            "attached": element is not None,
            "hidden": element is None or not element.visible,
            "detached": element is None,
        }[state]
        if not ok:
            raise FakeTimeout(f"locator {self.selector!r} not {state}")

    async def count(self) -> int:
        return 0 if self._element() is None else 1

    async def click(self, timeout: int = 0) -> None:
        element = self._require()
        element.clicks += 1
        self.page.log.append(("click", self.selector))
        if element.on_click:
            element.on_click(self.page)
        if element.navigates_to:
            self.page._open(element.navigates_to)

    async def fill(self, value: str, timeout: int = 0) -> None:
        element = self._require()
        element.value = value
        self.page.log.append(("fill", self.selector, value))

    async def press_sequentially(self, value: str, delay: int = 0) -> None:
        element = self._require()
        element.value += value
        self.page.log.append(("type", self.selector, value))

    async def press(self, key: str, timeout: int = 0) -> None:
        self._require()
        self.page.log.append(("press", self.selector, key))

    async def select_option(self, value=None, label=None, timeout: int = 0, **_: Any) -> None:
        element = self._require()
        wanted = value if value is not None else label
        wanted = wanted if isinstance(wanted, list) else [wanted]
        missing = [w for w in wanted if w not in element.options]
        if missing:
            raise FakeTimeout(f"options {missing} not in {element.options}")
        element.selected = list(wanted)
        self.page.log.append(("select", self.selector, list(wanted)))

    async def check(self, timeout: int = 0) -> None:
        self._require().checked = True
        self.page.log.append(("check", self.selector))

    async def uncheck(self, timeout: int = 0) -> None:
        self._require().checked = False
        self.page.log.append(("uncheck", self.selector))

    async def hover(self, timeout: int = 0) -> None:
        self._require()
        self.page.log.append(("hover", self.selector))

    async def set_input_files(self, paths: List[str], timeout: int = 0) -> None:
        element = self._require()
        if not element.is_file_input:
            raise FakeTimeout(f"{self.selector!r} is not a file input")
        for path in paths:
            if not Path(path).is_file():
                raise FakeTimeout(f"file not found: {path}")
        element.files = list(paths)
        self.page.log.append(("upload", self.selector, [Path(p).name for p in paths]))

    async def inner_text(self, timeout: int = 0) -> str:
        return self._require().text

    async def inner_html(self, timeout: int = 0) -> str:
        element = self._require()
        return element.html if element.html is not None else f"<div>{element.text}</div>"

    async def input_value(self, timeout: int = 0) -> str:
        return self._require().value

    async def get_attribute(self, name: str, timeout: int = 0) -> Optional[str]:
        return self._require().attrs.get(name)

    async def scroll_into_view_if_needed(self, timeout: int = 0) -> None:
        self._require()
        self.page.log.append(("scroll", self.selector))

    def filter(self, has_text: str) -> "FakeLocator":
        return FakeLocator(self.page, self.selector, has_text)


class _Keyboard:
    def __init__(self, page: "FakeBrowserPage"):
        self.page = page

    async def press(self, key: str) -> None:
        self.page.log.append(("press", None, key))


class _Mouse:
    def __init__(self, page: "FakeBrowserPage"):
        self.page = page

    async def wheel(self, dx: int, dy: int) -> None:
        self.page.log.append(("wheel", dy))


class FakeBrowserPage:
    """One tab. ``site`` maps URL patterns (fnmatch) to page factories."""

    def __init__(self, site: Dict[str, Callable[[], Dict[str, Any]]]):
        self.site = site
        self.url = "about:blank"
        self._title = ""
        self.elements: Dict[str, FakeElement] = {}
        self.log: List[tuple] = []
        self.keyboard = _Keyboard(self)
        self.mouse = _Mouse(self)
        self.visits: List[str] = []

    def _open(self, url: str) -> None:
        for pattern, factory in self.site.items():
            if fnmatch.fnmatch(url, pattern):
                spec = factory()
                self.url = url
                self._title = spec.get("title", "")
                self.elements = dict(spec.get("elements", {}))
                self.visits.append(url)
                return
        raise FakeTimeout(f"no fake page for {url}")

    async def goto(self, url: str, wait_until: str = "load", timeout: int = 0) -> None:
        self.log.append(("goto", url))
        self._open(url)

    async def title(self) -> str:
        return self._title

    def locator(self, selector: str) -> FakeLocator:
        if selector == "h1, h2":
            for key in ("h1", "h2"):
                if key in self.elements:
                    return FakeLocator(self, key)
        return FakeLocator(self, selector)

    def get_by_text(self, text: str) -> FakeLocator:
        for selector, element in self.elements.items():
            if text in element.text:
                return FakeLocator(self, selector)
        return FakeLocator(self, f"text={text}")

    async def wait_for_timeout(self, ms: int) -> None:
        return None

    async def wait_for_load_state(self, state: str = "load", timeout: int = 0) -> None:
        return None

    async def wait_for_url(self, predicate: Any, timeout: int = 0) -> None:
        ok = predicate(self.url) if callable(predicate) else fnmatch.fnmatch(self.url, predicate)
        if not ok:
            raise FakeTimeout(f"url {self.url!r} did not match")

    async def screenshot(self, path: str, full_page: bool = True) -> None:
        Path(path).write_bytes(b"\x89PNG fake")
        self.log.append(("screenshot", Path(path).name))

    async def evaluate(self, script: str) -> Any:
        return self.elements.get("__clipboard__", FakeElement("")).text
