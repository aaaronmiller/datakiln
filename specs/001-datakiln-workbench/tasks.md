---
date: 2026-12-17 09:35:00 UTC
ver: 1.0.0
author: Claude Code (system-derived)
model: claude-code
layer: derived
tags: [datakiln, tasks, gates, build-phases]
---

# DataKiln Tasks v1.0

Each task cites its stories and clauses, its dependencies, the paths it owns and a named acceptance gate. A box is ticked only when the gate produced evidence; the evidence line is added under the task at that time.

## Phase 1: Contract (`packages/schema`)

- [ ] **T001 Workspace and tooling.** Stories: all. Clauses: none directly. Depends on: none. Paths: `package.json`, `tsconfig.base.json`, `bunfig.toml`, `packages/*/package.json`, `apps/*/package.json`. Create a Bun workspace with four members, strict TypeScript settings shared through a base config, and root scripts `dev`, `build`, `start`, `test`, `typecheck`. Gate **G-BUILD**: `bun install` and `bun run typecheck` exit 0.
- [ ] **T002 Field descriptors and data kinds.** Stories: US-A2, US-A3. Clauses: SPEC-001, SPEC-012. Depends on: T001. Paths: `packages/schema/src/fields.ts`, `kinds.ts`. Implement the field DSL with type inference for handler parameters, per-field validation that returns issues, and the kind lattice with `isAssignable` and `suggestAdapter`. Gate **G-UNIT-SCHEMA**: `bun test packages/schema` passes, including lattice cases for every kind pair.
- [ ] **T003 Expression language and templates.** Stories: US-A2, US-G4. Clauses: SPEC-098, SPEC-011. Depends on: T001. Paths: `packages/schema/src/dkel.ts`, `template.ts`, `refs.ts`. Tokenizer, recursive-descent parser with the precedence table from the original Appendix VII, evaluator over a scope object, whitelisted methods, depth limit 64, `{{ expr | filter }}` rendering, and extraction of the references an expression makes. Gate **G-UNIT-SCHEMA** with cases for each operator, each rejected construct and the depth limit.
- [ ] **T004 Atom registry.** Stories: US-A1. Clauses: SPEC-001, SPEC-003, SPEC-004, SPEC-005, SPEC-006, SPEC-070. Depends on: T002. Paths: `packages/schema/src/atoms.ts`. Declare all 34 atoms with family, symbol, number, capabilities, parameters and ports; export `ATOMS`, `AtomId`, `ParamsOf`, and a stable `registryHash`. Gate **G-UNIT-SCHEMA**: registry shape test, unique symbols, and a test that no identifier or title names a site.
- [ ] **T005 Documents, validation and compilation.** Stories: US-A2 to US-A5, US-B1, US-B2, US-B4. Clauses: SPEC-010, SPEC-011, SPEC-012, SPEC-013, SPEC-015, SPEC-016, SPEC-020, SPEC-022, SPEC-024. Depends on: T003, T004. Paths: `packages/schema/src/documents.ts`, `validate.ts`, `compile.ts`, `fuse.ts`. Document types and factories; `validateWorkflow`, `validateMolecule`, `validateSelectors` returning coded issues; `compileWorkflow` producing the flat plan with molecule expansion and `flow.each` bodies; `fuseChain` that turns a chain into a molecule and lifts outside references into parameters. Gate **G-UNIT-SCHEMA**: one fixture per issue code, plan-order tests, and plan equivalence before and after `fuseChain`.

## Phase 2: Executor (`packages/executor`)

- [ ] **T006 Runtime core.** Stories: US-C1, US-C2, US-C3. Clauses: SPEC-002, SPEC-030, SPEC-032, SPEC-033, SPEC-034, SPEC-035, SPEC-039. Depends on: T005. Paths: `packages/executor/src/errors.ts`, `context.ts`, `run.ts`. `runPlan` with scope construction, parameter rendering and post-render validation, skip propagation, retries, time limits, cancellation, typed errors, sequenced events and the start-up registry check. Gate **G-UNIT-EXEC**: `bun test packages/executor` passes for data-only plans covering each clause.
- [ ] **T007 Browser session and key resolution.** Stories: US-C1, US-C4, US-D1. Clauses: SPEC-031, SPEC-036, SPEC-037, SPEC-041, SPEC-050, SPEC-051, SPEC-052. Depends on: T006. Paths: `packages/executor/src/browser.ts`, `locate.ts`. Lazy single context and page per run, named persistent profiles, clipboard permission, barrier signatures, and `locate()` with prioritised polling, provenance events and the not-found error. Gate **G-BROWSER**: browser tests against practice pages prove fallback use, not-found content, barrier classification and session reuse.
- [ ] **T008 Handlers for every atom.** Stories: US-A1, US-B4, US-E2, US-G4. Clauses: SPEC-003, SPEC-004, SPEC-005, SPEC-006, SPEC-025, SPEC-061, SPEC-062, SPEC-095, SPEC-097. Depends on: T007. Paths: `packages/executor/src/handlers/*.ts`, `markdown.ts`, `artifacts.ts`. One handler per atom, typed against the registry; the in-page Markdown serializer; the export writer with metadata block, confinement and conflict-safe naming; model providers reading keys from the environment. Gate **G-UNIT-EXEC** and **G-BROWSER**: a test per atom, an export metadata test, a path-escape test and a credential-leak search.

## Phase 3: Service (`apps/server`)

- [ ] **T009 Practice sites.** Stories: US-D3, US-F1, US-F2. Clauses: SPEC-037, SPEC-053, SPEC-071, SPEC-072. Depends on: T001. Paths: `apps/server/src/sandbox/*`. Video page with description expander, transcript control and both transcript layout generations; chat page with research mode, plan confirmation, streamed answer, stop control and copy control; a challenge page; a practice model endpoint that derives its answer from the prompt. Gate **G-BROWSER**: page tests assert each structure and that answers depend on the prompt.
- [ ] **T010 Store, run manager and HTTP surface.** Stories: US-A4, US-B3, US-C3, US-D2, US-E1. Clauses: SPEC-014, SPEC-023, SPEC-038, SPEC-039, SPEC-040, SPEC-054, SPEC-055, SPEC-056, SPEC-060, SPEC-063, SPEC-096. Depends on: T008, T009. Paths: `apps/server/src/*.ts`, `apps/server/src/routes/*.ts`. Atomic file store with revisions, seed copy, queue with a concurrency limit, event log with replay over Server-Sent Events, interrupted-run recovery, selector probe and statistics, artifact download and the routes listed in the plan. Gate **G-API**: `bun test apps/server` drives create, validate, plan, run, events, cancel, restart and artifact download over HTTP.

## Phase 4: Seed library (`library/`)

- [ ] **T011 Selector registry and molecules.** Stories: US-B1, US-D1. Clauses: SPEC-050, SPEC-070. Depends on: T005. Paths: `library/selectors.json`, `library/molecules/*.json`. Sites `youtube` and `gemini` with keys and ordered candidates from the legacy live audit and current public reports, the `sandbox` profile, and molecules for opening a video transcript, asking a question in chat, and running research mode. Gate **G-UNIT-SCHEMA**: every seed document validates with zero issues.
- [ ] **T012 Reference workflows.** Stories: US-F1, US-F2, US-F3. Clauses: SPEC-021, SPEC-071, SPEC-072, SPEC-074. Depends on: T010, T011. Paths: `library/workflows/*.json`, `tests/reference/*.test.ts`. Three workflows composed from the molecules and generic atoms. Gate **G-REFERENCE**: each runs under the practice profile through the service and its artifacts are read back and checked for transcript-derived and topic-derived content.

## Phase 5: Workbench (`apps/web`)

- [ ] **T013 Design system.** Stories: US-G2. Clauses: SPEC-087. Depends on: T001. Paths: `apps/web/src/lib/ui/**`, `apps/web/src/app.css`. Tokens for both themes, self-hosted fonts, the atoms and molecules listed in `experience.md`. Gate **G-UNIT-WEB**: contrast test over the token pairs passes; `bun run build` succeeds.
- [ ] **T014 Shell, overview, lists, settings.** Stories: US-G1, US-C4, US-E2. Clauses: SPEC-082, SPEC-086, SPEC-088. Depends on: T010, T013. Paths: `apps/web/src/routes/+layout.svelte`, `+page.svelte`, `workflows/`, `settings/`. Rail, command palette, overview from stored records, workflow list with create, import, duplicate, delete and restore, settings form. Gate **G-E2E**: the control-activation crawl and the palette journey pass.
- [ ] **T015 Assembler.** Stories: US-A1 to US-A5, US-B2. Clauses: SPEC-010, SPEC-013, SPEC-015, SPEC-022, SPEC-080, SPEC-081, SPEC-083, SPEC-084, SPEC-089. Depends on: T014. Paths: `apps/web/src/routes/workflows/[id]/`, `apps/web/src/lib/ui/organisms/{Canvas,NodeCard,Catalogue,Inspector,ParamForm,ScriptOutline,IssuesPanel,PlanPanel,RunConsole,RunDialog}.svelte`, `apps/web/src/lib/stores/assembler.svelte.ts`. Canvas, script outline, generated inspector, live validation with the shared module, plan view, fuse to molecule, run dialog and live node status. Gate **G-E2E**: keyboard-only build, generated-form parity for every atom, fifty-node latency measurement.
- [ ] **T016 Library, runs, selector lab.** Stories: US-B1, US-B3, US-C3, US-D1, US-D2, US-E1. Clauses: SPEC-020, SPEC-023, SPEC-024, SPEC-054, SPEC-063, SPEC-085. Depends on: T014. Paths: `apps/web/src/routes/{library,runs,selectors}/`. Periodic table, molecule editor with reorder and test run, run list and timeline with artifact reader, selector table with probe and statistics. Gate **G-E2E**: molecule reorder changes the plan; a failed key links into the lab.
- [ ] **T017 Reference workflows from an empty canvas.** Stories: US-F1, US-F2. Clauses: SPEC-073. Depends on: T012, T015, T016. Paths: `tests/e2e/assemble-reference.test.ts`. Drive the assembler through its interface to build both reference workflows, compare each plan with the seed plan, run and compare artifacts. Gate **G-E2E**.

## Phase 6: Reach

- [ ] **T018 Browser extension.** Stories: US-G3. Clauses: SPEC-090, SPEC-091. Depends on: T010. Paths: `extension/*`, `apps/server/src/routes/extension.ts`. Popup, trigger, element picker and selector generation. Gate **G-API** for the two endpoints and a unit test of the generator in a real page.
- [ ] **T019 Documentation and continuous integration.** Stories: all. Clauses: none directly. Depends on: T017. Paths: `README.md`, `docs/GUIDE.md`, `AGENTS.md`, `.github/workflows/ci.yml`. Operator guide, architecture note on the schema and executor contract, agent instructions, a pipeline that runs typecheck, unit, browser and end-to-end suites. Gate **G-ALL**: `bun run test:all` exits 0 from a clean checkout.

## Gates

| Gate | Command | Proves |
|------|---------|--------|
| G-BUILD | `bun install && bun run typecheck` | The workspace resolves and types hold, including handler exhaustiveness |
| G-UNIT-SCHEMA | `bun test packages/schema` | The contract |
| G-UNIT-EXEC | `bun test packages/executor` | Runtime semantics without a browser |
| G-BROWSER | `bun test packages/executor/test/browser apps/server/test/sandbox.test.ts` | Real page actions |
| G-API | `bun test apps/server` | The service over HTTP |
| G-REFERENCE | `bun test tests/reference` | Reference workflows produce real artifacts |
| G-UNIT-WEB | `bun test apps/web` and `bun run build` | Tokens and build |
| G-E2E | `bun test tests/e2e` | The workbench, driven through its interface |
| G-ALL | `bun run test:all` | Everything |

## Recovery

T015 and T016 replace nothing in the repository, so recovery is `git revert` of the task's commit. The legacy tree is restorable at any time from `2591f2b`.
