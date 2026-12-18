---
date: 2026-12-17 12:00:00 UTC
ver: 2.0.0
author: Claude Code (for aaaronmiller)
model: claude-code
tags: [datakiln, extension, chrome, selectors, workflow-launcher]
---
# DataKiln Extension

A Chrome extension (Manifest V3) with two jobs:

1. **Start a workflow with the page you are on.** The popup lists the stored workflows that have an input fed by the page address, the selected text or the clipboard, starts the one you choose, and shows the run's address in the workbench.
2. **Pick an element.** Click any element on a page to get up to six alternative selectors for it, each verified to match only that element, and save them under a site and key in the selector registry.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Press **Load unpacked** and choose this folder.

The DataKiln service must be running (`bun run start`). If it listens somewhere other than `http://127.0.0.1:4777`, set the address under **Service address** in the popup. Only an address on this computer is accepted.

## Files

| File | Role |
|------|------|
| `manifest.json` | Permissions: the active tab when the icon is clicked, script injection, storage, clipboard read, and the local service address. No access to any other site. |
| `popup.html`, `popup.css`, `popup.js` | The popup. |
| `launch.js` | The rules for filling a workflow's inputs from a page. No browser interface is used here, so the tests run it directly. |
| `service.js` | Requests to the DataKiln service. |
| `background.js` | Relays the picker's requests to the service, since a script inside a page is bound by that page's rules. |
| `selectors.js` | Generates the alternative selectors for an element. |
| `picker.js` | The in-page picker and its save panel, isolated from the page's styles. |

There is no build step. The files are loaded as they are.

## Tests

`tests/api/extension.test.ts` exercises the input rules and the requests against a real service. `tests/e2e/extension.test.ts` loads this folder into Chromium, starts runs from the popup and saves keys with the picker.

A browser's own popup window cannot be driven by a test, so the popup also opens as an ordinary page: `popup.html?tab=<id>` acts on the tab with that identifier.
