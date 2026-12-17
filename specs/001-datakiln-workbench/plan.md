---
date: 2026-12-17 12:10:00 UTC
ver: 1.1.0
author: Claude Code (system-derived)
model: claude-code
layer: derived
tags: [datakiln, plan, architecture, bun, hono, sveltekit, playwright, schema, executor]
---

# DataKiln Plan v1.1 (derived)

## 1. Derivation summary

Derived from intent sections 3 and 4 (one operator, one machine, plain files, three concurrent runs, fifty-node canvas, no hosted deployment), from the operator's stated stack preference (Svelte, Hono, Bun, with React, Express and Node as fallbacks) and from the legacy audit (`docs/AUDIT.md`). The ledger was empty at derivation time: there is no empirical memory from earlier spec-prep projects, so the choices below rest on the audit's evidence and on engineering judgement. The one measured input is CTX-002, verified before the plan was written.

## 2. Architecture overview

```
                  packages/schema  (no runtime dependencies; runs in browser and server)
   ┌────────────────────────────────────────────────────────────────────────────┐
   │ fields · kinds lattice · atom registry · DKEL · templates                  │
   │ molecule / workflow / selector documents · validate() · compile() → Plan   │
   └───────────────▲───────────────────────────▲───────────────────────────────┘
                   │ same module               │ same module
   ┌───────────────┴─────────────┐   ┌─────────┴──────────────────────────────┐
   │ apps/web  (SvelteKit SPA)   │   │ packages/executor                      │
   │ assembler · library · runs  │   │ handlers: { [K in AtomId]: Handler<K> }│
   │ selector lab · settings     │   │ runPlan() · browser session · locate() │
   └───────────────┬─────────────┘   │ artifacts · events                     │
                   │ HTTP + SSE      └─────────▲──────────────────────────────┘
   ┌───────────────▼───────────────────────────┴──────────────────────────────┐
   │ apps/server  (Hono on Bun, loopback)                                      │
   │ file store · run manager (queue) · registry/validate/plan/run endpoints   │
   │ sandbox practice sites · static hosting of the built web app              │
   └───────────────▲───────────────────────────────────────────────────────────┘
                   │ HTTP
   ┌───────────────┴─────────────┐        library/  seed data: selectors,
   │ extension/ (MV3)            │        molecules, workflows (JSON documents)
   └─────────────────────────────┘
```

## 3. Decisions

**CTX-001: One schema module shared by assembler and executor.**
- Derived from: intent section 2; project principle P1. Serves SPEC-001, SPEC-010, SPEC-011, SPEC-012, SPEC-016, SPEC-081.
- Memory: no empirical memory; driven by audit defects 1, 2 and the fourteen competing schemas.
- Decision: `packages/schema` is plain TypeScript with zero runtime dependencies. The web app and the server import the same `validate()` and `compile()`. Parameter forms are generated from the registry's field descriptors, so the inspector cannot show a control the executor does not accept.
- Options considered: JSON Schema files plus generated types (two artifacts to keep in step); a validation library (adds a dependency and poorer issue messages); the chosen hand-written field DSL.
- Trade-off accepted: a small custom validator to maintain.

**CTX-002: Bun runtime, Hono service, Playwright Chromium driver.**
- Derived from: operator preference; intent section 3 (local, own browser session). Serves SPEC-031, SPEC-036, SPEC-041, SPEC-096.
- Memory: measured. Playwright 1.63 launched Chromium, clicked and read back under Bun 1.4.4 in 561 ms in this environment.
- Options considered: Node with Express (fallback if the driver misbehaves under Bun); the legacy Python service (rejected: a second language recreates the split contract).
- Trade-off accepted: Bun is younger than Node; the executor avoids Bun-only APIs in `packages/executor` so it can run under Node.

**CTX-003: Handlers are type-exhaustive over the registry.**
- Derived from: project principle P1, P4. Serves SPEC-002, SPEC-003, SPEC-004, SPEC-005, SPEC-006, SPEC-070.
- Decision: `handlers` is typed `{ [K in AtomId]: Handler<K> }`, so a registry entry without a handler is a compile error, and a start-up check repeats the comparison at run time. Atom identifiers use the namespaces `page.`, `data.`, `flow.`, `ai.`, `io.` only; a test fails if any identifier or handler file names a site.
- Memory: no empirical memory; driven by audit defect 8 (unregistered executors passed inputs through).

**CTX-004: Workflows compile to a flat plan; the executor runs only atoms.**
- Derived from: intent section 2. Serves SPEC-015, SPEC-020, SPEC-021, SPEC-022, SPEC-024, SPEC-025, SPEC-030, SPEC-032.
- Decision: `compile()` orders nodes topologically (ties broken by node order), expands each molecule into consecutive atom steps with identifiers `node/step`, and attaches the molecule body to `flow.each` as a sub-plan. Edges give order and carry the source port value to the target's `in`; any parameter may also read an upstream step by reference. A step whose every incoming source was skipped or not emitted is skipped.
- Options considered: interpreting the graph directly (hides what will run); separate control and data wires (harder to author). One wire for order and data, plus references, is the n8n pattern noted in intent section 10.

**CTX-005: Templates and conditions use one small expression language (DKEL).**
- Derived from: `docs/legacy/DATA_KILN_SPEC_V40.md` Appendix VII. Serves SPEC-011, SPEC-098.
- Decision: recursive-descent parser and evaluator in `packages/schema`; scopes `input`, `inputs`, `steps`, `params`, `item`, `index`, `run`, `sites`; a fixed method list; depth limit 64; no assignment, no calls outside the list. `{{ expr | filter }}` interpolation reuses it.

**CTX-006: Selector registry with sites, keys, ordered candidates and profiles.**
- Derived from: project principle P6; intent sections 5 and 6. Serves SPEC-050, SPEC-051, SPEC-052, SPEC-053, SPEC-054, SPEC-055, SPEC-056, SPEC-085.
- Decision: one `selectors.json` document. A target parameter is `@site.key` or a raw selector. `locate()` polls the candidates in priority order until one matches or the step times out, emits `selector.resolved` with the candidate index, and raises `SELECTOR_NOT_FOUND` with key, candidates and page address. Profiles override base addresses and candidates; the `sandbox` profile points the reference sites at the service's own practice pages. Statistics are aggregated from events after each run.
- Memory: no empirical memory; pattern taken from the prior-art survey (ordered operator-controlled fallbacks rather than model inference).

**CTX-007: Practice sites replace dry-run.**
- Derived from: project principle P3, P4; audit defect 3. Serves SPEC-036, SPEC-037, SPEC-053, SPEC-071, SPEC-072, SPEC-074.
- Decision: the service hosts practice pages under `/sandbox/` that reproduce the element structure of the reference sites (video page with transcript panel in two layout generations; chat page with research mode, streaming answer and copy control; a challenge page). Runs against them are real browser runs. No mode exists that skips page actions.
- Trade-off accepted: practice pages prove the mechanism, not that the live sites still match. That gap is stated in the substrate file.

**CTX-008: File store with atomic writes; runs are self-contained folders.**
- Derived from: intent section 3 (plain files) and section 4 (survive restart). Serves SPEC-013, SPEC-014, SPEC-040, SPEC-060, SPEC-061, SPEC-062, SPEC-063, SPEC-097.
- Decision: `data/workflows/<id>.json` with `data/workflows/.history/<id>/<rev>.json`; `data/molecules/`; `data/selectors.json`; `data/settings.json`; `data/runs/<run>/` holding `run.json`, `plan.json`, `events.jsonl`, `steps/`, `artifacts/` and `artifacts/index.json`. Writes go to a temporary file and are renamed. On start, runs left in `running` or `queued` are marked `interrupted`. Export paths are resolved and rejected if they leave the artifact area or the configured vault.
- Options considered: SQLite (queryable but opaque to the operator); the chosen files.

**CTX-009: Run manager with a bounded queue and an event log per run.**
- Derived from: intent section 4. Serves SPEC-033, SPEC-034, SPEC-035, SPEC-038, SPEC-039, SPEC-040, SPEC-023.
- Decision: in-process FIFO queue, `max_concurrent_runs` default 3. Each run owns an `AbortController`. Events are appended to `events.jsonl` and fanned out to Server-Sent Events subscribers, which first replay the stored log. Ad-hoc runs accept an inline document, which is how a molecule or a single node is tested alone.

**CTX-010: Browser session per run, optional named persistent profile.**
- Derived from: intent section 3. Serves SPEC-031, SPEC-041, SPEC-037.
- Decision: a run lazily launches one context and one page on its first page atom and closes them at the end. A named session maps to a persistent profile directory under `data/sessions/`. A sign-in helper opens a headed window for the operator and saves the profile. After navigation the page is checked for known barrier signatures and the step fails as `BLOCKED`.

**CTX-011: SvelteKit single-page app, custom canvas, generated forms.**
- Derived from: operator preference; intent section 4 (fifty nodes under 100 ms). Serves SPEC-080, SPEC-081, SPEC-082, SPEC-083, SPEC-084, SPEC-086, SPEC-087, SPEC-088, SPEC-089, SPEC-063, SPEC-073.
- Decision: Svelte 5 runes, static adapter, hosted by the service. The canvas is a small in-house component (absolutely positioned cards in a transformed layer, SVG wires from fixed port offsets) so geometry is deterministic and testable; an ordered outline gives a keyboard and screen-reader path over the same document. Components are organised as atoms, molecules and organisms. Design decisions are in `experience.md`.
- Options considered: a graph library (heavier, harder to drive in tests, default look); the chosen in-house canvas.
- Memory: no empirical memory; the legacy plan named canvas-library instability as its blocking risk.

**CTX-012: Model calls are one atom with pluggable providers.**
- Derived from: intent section 3 (no model unless a step calls one; credentials from the environment). Serves SPEC-006, SPEC-095.
- Decision: `ai.generate` supports `gemini`, `anthropic`, `openai_compatible` and `sandbox` (the local practice model). Keys are read from environment variables at call time and are never placed in documents or events. A missing key fails the step.

**CTX-013: Reference workflows are seed documents.**
- Derived from: project principle P2. Serves SPEC-070, SPEC-071, SPEC-072, SPEC-073, SPEC-074.
- Decision: `library/` holds the selector registry, molecules and workflows as JSON. They are copied into the data folder on first start and can be restored from the interface. A test builds each from an empty canvas through the assembler and compares plans.

**CTX-014: Extension is a thin client of the service.**
- Derived from: `docs/legacy/consolidated-prd.md` Epic 3. Serves SPEC-090, SPEC-091.
- Decision: Manifest V3 popup lists workflows whose inputs declare a `source`, starts a run with the tab address, selection or clipboard, and offers an element picker that generates candidate selectors and saves them as a key.

## 4. Data model

```ts
// Field descriptors (packages/schema/src/fields.ts)
type FieldType = 'string'|'text'|'number'|'boolean'|'enum'|'target'|'expression'|'template'|'map'|'molecule'|'bindings';
interface Field { type: FieldType; label: string; help?: string; required?: boolean; default?: unknown;
                  options?: string[]; min?: number; max?: number; templated?: boolean }

// Atom registry entry
interface AtomSpec { id: AtomId; version: number; family: 'page'|'data'|'flow'|'ai'|'io'; symbol: string; number: number;
                     title: string; summary: string; capabilities: Capability[];
                     params: Record<string, Field>; inputs: Port[]; outputs: Port[] }
interface Port { name: string; kind: Kind; description?: string; multiple?: boolean }
type Kind = 'any'|'text'|'markdown'|'html'|'url'|'json'|'list'|'number'|'boolean'|'artifact';

// Documents
interface Molecule { schema: 'datakiln.molecule/v1'; id: string; name: string; description: string; site?: string; tags: string[];
                     revision: number; params: ParamDecl[]; steps: MoleculeStep[]; output?: string }
interface MoleculeStep { id: string; atom: AtomId; atom_version: number; label?: string; params: Record<string, unknown>; policy?: Policy }
interface Workflow { schema: 'datakiln.workflow/v1'; id: string; name: string; description: string; tags: string[]; revision: number;
                     inputs: WorkflowInput[]; nodes: Node[]; edges: Edge[]; settings: WorkflowSettings; created_at: string; updated_at: string }
interface Node { id: string; kind: 'atom'|'molecule'; ref: string; version?: number; label?: string;
                 params: Record<string, unknown>; position: { x: number; y: number }; policy?: Policy }
interface Edge { id: string; from: { node: string; port: string }; to: { node: string; port: string } }
interface Policy { retries?: number; retry_delay_ms?: number; timeout_ms?: number; on_error?: 'fail'|'continue' }
interface SelectorRegistry { schema: 'datakiln.selectors/v1'; version: number;
                             sites: Record<string, Site>; profiles: Record<string, Profile> }
interface Site { name: string; base_url: string; login_required?: boolean; keys: Record<string, SelectorKey> }
interface SelectorKey { description: string; candidates: string[]; verified_at?: string }

// Derived
interface Plan { schema: 'datakiln.plan/v1'; workflow: { id: string; name: string; revision: number }; registry_hash: string;
                 inputs: WorkflowInput[]; steps: PlanStep[]; groups: Record<string, PlanGroup> }
interface PlanStep { id: string; node: string; group?: string; atom: AtomId; atom_version: number; label: string;
                     params: Record<string, unknown>; sources: { step: string; port: string }[]; policy: Required<Policy>; body?: PlanBody }
```

Access patterns: documents are read whole and written whole. Runs are appended (events) and finalised once (`run.json`). No migration is needed for a first release; every document carries a `schema` tag so a later version can upgrade on read.

## 5. Component specifications

| Component | Responsibility | Interface | Failure surfacing |
|-----------|----------------|-----------|-------------------|
| `packages/schema` | Registry, documents, DKEL, validation, compilation | `ATOMS`, `validateWorkflow`, `validateMolecule`, `compileWorkflow`, `renderTemplate`, `evaluate` | Returns `Issue[]` with code, path, node, message, hint; never throws on bad documents |
| `packages/executor` | Run a plan | `runPlan(plan, options)` returning a result; emits events | Throws `KilnError` codes: `SELECTOR_NOT_FOUND`, `BLOCKED`, `TIMEOUT`, `PARAM_INVALID`, `ASSERTION_FAILED`, `PROVIDER_ERROR`, `CANCELLED`, `EXPORT_REFUSED` |
| `apps/server` | Store, queue, HTTP, practice sites, static hosting | `/api/v1/*`, `/sandbox/*` | JSON error body `{ error: { code, message, issues? } }` with 400, 404, 409, 422 |
| `apps/web` | Workbench | Screens listed in `experience.md` | Inline issues, toasts for request failures, run view for run failures |
| `extension` | Trigger and pick | Popup, content script | Popup shows the service error text |

HTTP surface (all under `/api/v1`): `GET /health`, `GET /registry`, `GET|POST /workflows`, `GET|PUT|DELETE /workflows/:id`, `GET /workflows/:id/revisions[/:rev]`, `POST /workflows/validate`, `POST /workflows/plan`, `GET|POST /molecules`, `GET|PUT|DELETE /molecules/:id`, `GET|PUT /selectors`, `POST /selectors/probe`, `PUT /selectors/sites/:site/keys/:key`, `GET /selectors/stats`, `GET|POST /runs`, `GET /runs/:id`, `GET /runs/:id/events` (SSE), `POST /runs/:id/cancel`, `GET /runs/:id/artifacts/:name`, `GET /runs/:id/steps/:step`, `GET|PUT /settings`, `POST /library/restore`, `GET /extension/workflows`, `POST /extension/trigger`, `POST /sessions/:name/login`.

## 6. Hosting and deployment

Derived from the intent constraint "runs on the operator's own computer". One process started with `bun run start` serves the interface, the service and the practice pages on `127.0.0.1:4777`. `DATAKILN_HOST` must be set explicitly to listen elsewhere (SPEC-096). No container or cloud target is provided; the operator's stated cloud preferences do not apply to a local tool that drives a browser.

## 7. Security

- Loopback only by default (SPEC-096). No authentication, because the only client is the local operator; the extension is allowed by an origin check.
- Credentials are read from the environment inside the provider call and redacted from error text (SPEC-095).
- Export paths are normalised and confined (SPEC-097).
- No atom executes operator-supplied program text. DKEL is side-effect free with a depth limit (SPEC-098).
- Barrier pages are reported, not evaded (SPEC-037).
- Supply chain: runtime dependencies are limited to `hono` and `playwright` for the service, and Svelte tooling plus self-hosted fonts for the web app.

## 8. Build phases

- **Phase 1, contract:** `packages/schema` with unit tests. Validates SPEC-001, SPEC-003 to SPEC-006, SPEC-010 to SPEC-016, SPEC-020, SPEC-022, SPEC-024, SPEC-098.
- **Phase 2, executor:** `packages/executor` with practice pages and browser tests. Validates SPEC-002, SPEC-025, SPEC-030 to SPEC-037, SPEC-041, SPEC-050 to SPEC-053, SPEC-061, SPEC-095, SPEC-097.
- **Phase 3, service:** `apps/server` with store, queue, events and HTTP tests. Validates SPEC-014, SPEC-023, SPEC-038 to SPEC-040, SPEC-054 to SPEC-056, SPEC-060, SPEC-062, SPEC-090, SPEC-096.
- **Phase 4, seed library:** selector registry, molecules and workflows. Validates SPEC-070 to SPEC-072, SPEC-074, SPEC-021.
- **Phase 5, workbench:** `apps/web`. Validates SPEC-063, SPEC-080 to SPEC-089, SPEC-073.
- **Phase 6, reach:** extension, documentation, continuous integration. Validates SPEC-091.

## 9. Project structure

```
packages/schema/src/      fields.ts kinds.ts atoms.ts dkel.ts template.ts documents.ts validate.ts compile.ts refs.ts index.ts
packages/schema/test/
packages/executor/src/    errors.ts context.ts browser.ts locate.ts handlers/{page,data,flow,ai,io}.ts run.ts markdown.ts index.ts
packages/executor/test/
apps/server/src/          index.ts app.ts store.ts runs.ts sandbox/ routes/
apps/server/test/
apps/web/src/             lib/ui/{atoms,molecules,organisms}/ lib/{api,stores,canvas}/ routes/
library/                  selectors.json molecules/*.json workflows/*.json
extension/                manifest.json popup.* picker.js background.js
tests/e2e/                assembler and reference-workflow journeys
specs/001-datakiln-workbench/
docs/                     AUDIT.md legacy/
```

Organising principle: the dependency arrow points only toward `packages/schema`. Nothing in `packages/schema` imports the browser driver, the service or the interface, which is what lets the assembler and the executor share it.

## 10. Constitution Check

| Principle | Verdict | Reason |
|-----------|---------|--------|
| I. Layer Separation | PASS | Technology appears only in this file, `experience.md` and `tasks.md`; the validator enforces it. |
| II. Evaluable, Eval-Bound Requirements | PASS with disclosure | 63 clauses each bound to an evaluation stored outside the repository. Isolation from the implementing session is not established. |
| III. Authorship and Ratification | PASS with disclosure | Intent was recovered; inferred statements are tagged. The operator delegated ratification in the initiating request. |
| IV. Change Enters at Intent | PASS | No pivots yet. |
| V. Continuity | PASS | Ledger and standing are written and updated through the build. |
| VI. Evidence-Gated Tasks | PASS | Each task names its gate; completion is recorded with the command result. |
| VII. Honest Substrate | PASS | Declared in `substrate.md`, including the unproven live-site reach. |
| VIII. Initiation Boundary | FAIL, waived by the operator | The operator's request requires the build to finish "without any further user intervention", which a fresh, operator-launched session cannot satisfy. Implementation therefore proceeds in the authoring session. Recorded as ledger entry 4. |
| IX. Lawful, Traceable Inputs | PASS | Sources mapped in `traceability.md`; dependencies are permissively licensed; no secret is added. The practice transcript is original text. |
| X. Simplicity | PASS | One process, files for storage, two runtime dependencies for the service; each component cites its clauses. |
| P1. One Contract | PASS | CTX-001, CTX-003, CTX-004. |
| P2. Composition Over Special Cases | PASS | CTX-003, CTX-013; a test rejects site names in the registry and executor. |
| P3. Evidence Over Presence | PASS | CTX-007; end-to-end tests inspect produced artifacts. |
| P4. Honest Failure | PASS | No dry-run; typed errors; barrier detection. |
| P5. Local First, Transparent | PASS | CTX-008; loopback default. |
| P6. Selectors Are Central, Versioned Data | PASS | CTX-006. |
| P7. No Decorative Controls | PASS | SPEC-082 is tested by activating every control. |

## 11. As-built amendments (v1.1)

Sections 1 to 10 are the plan as derived before the build. Where the build chose differently, this section is authoritative. No amendment changes intent or a specification clause; each is recorded in the ledger.

| Area | Planned | As built | Why |
|------|---------|----------|-----|
| Practice pages (CTX-007) | Served under `/sandbox/`; profile and practice model named `sandbox` | Served under `/practice/`; profile `practice`; model provider `practice`; code in `apps/server/src/practice/` | One plain word for the operator across the interface, documents and artifacts. Every artifact made this way is labelled as practice output. |
| Molecule model (section 4) | One `output` | Named `outputs`, each bound to a step output; a step may carry `when` (a condition) and `input_from` (an earlier step) | The transcript molecule must hand back a title as well as the text, skip the consent step when no consent screen appears, and read two things from one page. |
| Plan model (section 4) | `steps`, `groups` | Also `bodies` (the sub-plan of each Repeat step) and `settings` (profile, session, limits) | The executor needs nothing but the plan to run. |
| Workflow inputs | Name, label, kind, default | Also `options` (a fixed list), `multiline` and `source` (what the extension supplies) | The run dialog and the extension are generated from the declaration. |
| Workflow settings | Not detailed | `profile`, `session`, time limit | A workflow that needs a signed-in session says so itself. A run may override both; an explicitly empty session means a fresh browser. |
| HTTP surface (section 5) | As listed | Adds `POST /workflows/import`, `GET /workflows/:id/plan`, `GET /workflows/:id/export`, `POST /molecules/validate`, molecule revisions, `POST /library/restore`, `POST /selectors/keys`, `POST /selectors/test`, `GET /queue`, `GET /runs/:id/plan`, `DELETE /runs/:id`, `GET|POST|DELETE /sessions...`. Practice pages at `/practice/*` | Each serves a control in the workbench or the extension. |
| Runtime dependencies (section 7) | `hono`, `playwright` | Also `@anthropic-ai/sdk`, used only by the `anthropic` provider of the model atom | The provider's own client is the supported way to call it. For models that support it the request opts into the provider's server-side refusal fallback. |
| Interface framework (CTX-011) | SvelteKit, Svelte 5 | SvelteKit 3.5 with Svelte 5.61 and Vite 8. Imports use `#lib/...` with explicit file extensions, as that major version requires | Current release at build time. |
| Component library | Generated components from a registry | Components written and owned in the repository in the same style, under `apps/web/src/lib/components/{atoms,molecules,organisms}`, with tokens in `lib/styles/tokens.css` | The registry host was not reachable from the build environment. Owned components also keep the dependency list short. |
| Interface dependencies | Svelte tooling and self-hosted fonts | Also `@lucide/svelte` (icons), `marked` and `dompurify` (rendering exported Markdown safely in the reader) | Needed by the artifact reader and the icon system. |
| Extension (CTX-014) | `extension/` with a service route of its own | `apps/extension/`, no build step, no dedicated route: it calls `/workflows`, `/runs`, `/selectors` and `/selectors/keys`. The popup also opens as a page (`popup.html?tab=<id>`) | Fewer surfaces to keep in step. The page form is what lets a test drive the shipped popup code. |
| Tests (section 9) | Beside each package, plus `tests/e2e` | Unit tests beside `packages/schema` and `packages/executor`; service tests in `tests/api`; reference runs in `tests/reference`; browser journeys in `tests/e2e` | Service and journey tests need the whole workspace. |
| Contrast check (T013) | Unit test over token pairs | Measured on rendered screens in both themes | A token pair can pass while the rendered combination fails; the rendered check found one such case. |
