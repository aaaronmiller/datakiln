---
date: 2026-12-17 09:40:00 UTC
ver: 1.1.0
author: Claude Code (declared on the operator's behalf)
model: claude-code
tags: [datakiln, substrate, honesty, self-location]
---

# Substrate Self-Location

## Declared level

S4. The operator wrote the request and the original documents, does not read the code, and judges the outcome. The system recovered intent, wrote the specification, derived the plan and implements it in one session.

The reach toward S5 is not claimed: the evaluations were written by the same session that implements them, so they are not held out.

## Pre-locked decisions

- Runtime, service framework, interface framework and browser driver (plan CTX-002, CTX-011), fixed from the operator's stated preferences and one measurement.
- File storage rather than a database (CTX-008).
- The atom catalogue of 34 primitives and the single-wire edge model (CTX-003, CTX-004).
- Practice pages as the proof target for the reference workflows (CTX-007).
- Deferral of scheduling, approval pauses, session recording and the research tree (intent section 9).

## Live-resolved decisions

- Exact selector candidates for the reference sites: resolved while building the seed registry from the legacy audit and current public reports, and expected to change with the sites.
- Canvas interaction details and component boundaries: resolved against rendered screenshots during the build.
- Whether the browser driver stays on the preferred runtime: resolved by the browser test suite.

## Empirical memory state

Empty ledger at preparation. Architecture selection is judgement plus the legacy audit, not accumulated outcomes.

## Known reach

- The reference workflows are proven against local practice pages that imitate the reference sites. They have not been run against the live sites from this environment: the network policy blocks both hosts, and the research site needs the operator's signed-in session. Selector candidates for the live sites come from the legacy live audit of June 2026 and public reports from 2026; they are plausible, not verified here.
- The sign-in helper opens a visible browser window. This environment has no display, so that path is implemented but not exercised.
- The browser extension is loaded unpacked into headless Chromium by the end-to-end tests, which start runs from its popup code and save keys with its picker. The browser's own toolbar popup window cannot be driven by a test, so the popup is opened as a page; clicking the toolbar icon in a desktop browser is not exercised here.
- Principle VIII (fresh-session initiation) is waived by the operator's instruction to finish without further intervention.
