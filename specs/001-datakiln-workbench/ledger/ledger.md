---
date: 2026-12-17 12:50:00 UTC
ver: 1.2.0
author: Claude Code (system-owned, append-only)
model: claude-code
tags: [datakiln, ledger, continuity]
---

# Ledger

## 1 0.1 decision
- What: Operation is specification preparation followed by initiation, in Recovery mode. Sources are the original design documents and the legacy code at `2591f2b`.
- Why: The initiating request asks for an audit, a spec derived with spec-prep, and a finished greenfield build with no further intervention.
- Effect: Created `docs/AUDIT.md`; legacy implementation removed from the tree in `6244932`; original documents moved to `docs/legacy/`.
- Outcome: Done.

## 2 0.2 decision
- What: Confidence gate scored 88 percent weighted. Problem clarity 100, solution 90, personas 75, success criteria 90, data model 90, scope 85, technical constraints 90, business context 75, layer separation 85, continuity 90.
- Why: Ten-dimension rubric applied to the recovered material. No dimension below 75, so no clarification markers.
- Effect: Proceeded without questions, as the operator directed.
- Outcome: Done.

## 3 1.1 decision
- What: Inferences ratified by delegation: transcript read from the video page itself; interrupted-run state after restart; scheduling, approval pauses, session recording and research tree deferred.
- Why: The operator delegated ambiguity resolution ("choose the best solution according to the original user intent"). The legacy audit found the third-party transcript pages unavailable.
- Effect: Tagged `[INFERENCE]` in `intent.md` sections 6, 9 and 11.
- Outcome: Pending operator review; review is available, not required.

## 4 4.1 decision
- What: Constitution Principle VIII (implementation in a fresh, operator-launched session) is waived. The build proceeds in the authoring session.
- Why: The request states "i want the project finished without any further user intervention from this point forwards". A session launched by this one carries its lineage and would not qualify either.
- Effect: `plan.md` Constitution Check records FAIL, waived. Held-out evaluation isolation is not established and is disclosed in `substrate.md` and in the evaluation manifest.
- Outcome: Accepted risk.

## 5 3.1 decision
- What: Stack fixed as Bun, Hono, SvelteKit with Svelte 5, Playwright Chromium; shared dependency-free schema package.
- Why: Operator's stated primary stack; measured launch of the browser driver under the runtime (561 ms).
- Effect: `plan.md` CTX-001, CTX-002, CTX-011.
- Outcome: Pending build.

## 6 3.2 decision
- What: Dry-run removed. Practice pages hosted by the service are the rehearsal and test target.
- Why: Audit defect 3: dry-run reported success without acting. Project principles P3 and P4.
- Effect: `plan.md` CTX-007; `spec.md` SPEC-036, SPEC-053.
- Outcome: Pending build.

## 7 2.1 outcome
- What: Prior-art survey completed (Automa, Axiom, n8n, Skyvern, Stagehand, recorder tools; current video-page transcript structure).
- Why: Phase 2 is mandatory.
- Effect: `intent.md` section 10; seed selector candidates include both transcript layout generations.
- Outcome: Done.

## 8 5.1 outcome
- What: Phases 1 to 4 built: shared schema package, executor with one handler per atom, service with file store, run queue and practice pages, and the included library (two molecules, three workflows, selector registry).
- Why: Tasks T001 to T012.
- Effect: Commits `476205c`, `d436990`, `cb50f04`. The three reference workflows run through the service under the practice profile and their files are checked (`tests/reference`).
- Outcome: Done. Gates G-UNIT-SCHEMA, G-UNIT-EXEC, G-BROWSER, G-API, G-REFERENCE pass.

## 9 5.2 decision
- What: Naming and model changes made during the build: `sandbox` became `practice`; molecules gained named outputs, step conditions and `input_from`; the plan gained `bodies` and `settings`; inputs gained `options` and `source`.
- Why: Each was forced by composing the reference workflows from generic primitives without special cases (project principle P2).
- Effect: `plan.md` section 11. No intent or specification change.
- Outcome: Done.

## 10 5.3 decision
- What: Interface components are written and owned in the repository instead of generated from a component registry. The model atom's `anthropic` provider uses the provider's own client and opts into its server-side refusal fallback where the model supports it.
- Why: The registry host was unreachable from the build environment. The provider's client is its supported interface, and the fallback is that provider's recommended default.
- Effect: `plan.md` section 11; `apps/web/src/lib/components/`; `packages/executor/src/handlers/providers/anthropic.ts`.
- Outcome: Done. Disclosed to the operator in the delivery summary.

## 11 5.4 outcome
- What: Phase 5 built: the workbench (overview, workflow list, assembler with canvas and script views, library, molecule editor, run monitor, selector lab, settings) in two themes.
- Why: Tasks T013 to T016.
- Effect: Commit `472db26`. Reviewed against rendered screenshots at desktop, tablet and phone widths.
- Outcome: Done.

## 12 5.5 refinement
- What: End-to-end tests written against the built workbench found and drove fixes for: a session form that relied on a browser validation bubble; the selector lab reporting unsaved changes while loading; accent text below the contrast floor in the light theme; search boxes without a focus ring; a horizontal overflow at phone width; a canvas zoom too small to read on first open; number and boolean input defaults saved as text; an empty session box not overriding a workflow's named session.
- Why: Project principles P3 (evidence over presence) and P7 (no decorative controls).
- Effect: Commit `cc3b54f`. `tests/e2e/assemble.test.ts` builds every included document from an empty library through the interface and compares plans; `interface.test.ts` and `accessibility.test.ts` cover SPEC-080 to SPEC-089.
- Outcome: Done. Gate G-E2E passes.

## 13 6.1 outcome
- What: Phase 6 built: the browser extension (workflow launcher and element picker), the operator guide, the agent notes and a replacement pipeline.
- Why: Tasks T018 and T019.
- Effect: `apps/extension/`, `README.md`, `docs/GUIDE.md`, `AGENTS.md`, `.github/workflows/ci.yml`. The extension is loaded into Chromium by `tests/e2e/extension.test.ts`; a run started from its popup succeeds and keys saved by its picker reach the registry.
- Outcome: Done. Gate G-ALL passes: 242 tests (213 unit and service, 29 end to end).

## 14 6.2 refinement
- What: Taking the documentation screenshots exposed a canvas fault: when a browser scrolled the clipped canvas to bring a focused step into view, the canvas content and its tools shifted out of place.
- Why: Keyboard users reach off-screen steps with Tab, which triggers exactly that scroll.
- Effect: The canvas turns such a scroll into a pan and resets the scroll position; a test in `interface.test.ts` covers it.
- Outcome: Done.

## 15 6.3 outcome
- What: Known reach at delivery. Proven here: every clause, against the practice pages, in a real browser. Not proven here: the two live sites (both hosts are blocked by the build environment's network policy, and the research site needs the operator's signed-in session), and the visible sign-in window (no display).
- Why: Constitution principle VII (honest substrate).
- Effect: `substrate.md`, `README.md` section "Running on live sites", `standing.md`.
- Outcome: Open until the operator's first live run.

## 16 6.4 refinement
- What: Three clauses (SPEC-050, SPEC-063, SPEC-083) were satisfied by the build but no test cited them by number. Explicit tests were added: the registry's shape and a step addressed by key; the run view's rendered document, metadata fields and download; and the states each canvas node passes through during a run.
- Why: Constitution principle II (every clause bound to an evaluation) and project principle P3.
- Effect: `tests/api/api.test.ts`, `tests/e2e/interface.test.ts`, `tests/e2e/assemble.test.ts`. `traceability.md` now carries a clause-to-test table generated from the tests; all 63 clauses are cited.
- Outcome: Done.

## 17 6.5 outcome
- What: The first pipeline run on the pull request failed in one browser journey (SPEC-086, the overview). The journey waited for a heading that is on screen before the overview's lists arrive, then read the screen once; the slower pipeline machine lost that race. The failure was reproduced locally, at the same line, by holding back every answer the service gives the browser.
- Why: A red pipeline is a defect in the evidence, and "it passes here" is not a root cause.
- Effect: `tests/e2e/support.ts` gains an opt-in slowed service (`DATAKILN_E2E_DELAY_MS`). The journey now waits for a list entry. Running every journey against the slowed service found two more faults of the same family, both fixed: the command list journey pressed Enter before the stored workflows had reached the list, and, in the product, "New molecule" chose its identifier from the page's own list of molecules, which may be stale or still loading, so the service answered 409 and nothing opened.
- Outcome: Done. `newMolecule` now asks the service which identifiers are in use, as `newWorkflow` already did; the command list says it is reading the stored workflows instead of "Nothing matches" while it loads; a new journey holds the list back and requires the second molecule to be created. Gate G-ALL passes: 243 tests (213 unit and service, 30 end to end), and the journeys also pass with a 400 ms delay on every answer.
