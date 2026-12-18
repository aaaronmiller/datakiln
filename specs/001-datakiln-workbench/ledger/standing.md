---
date: 2026-12-17 12:50:00 UTC
ver: 2.1.0
author: Claude Code (system-owned)
model: claude-code
tags: [datakiln, standing, continuity]
---

# Standing

## Where this is

The rebuild is complete. All nineteen tasks are ticked with evidence in `tasks.md`. DataKiln is a local workbench in which page actions and data steps are linked into saved workflows that replay through one executor, with a model involved only where a step calls one.

What exists: a dependency-free schema package that the assembler and the executor both import; an executor with one handler for each of the 34 atoms; a service with a file store, a run queue and practice pages; a workbench with canvas and script views, library, run monitor, selector lab and settings; a browser extension; three included workflows and two molecules, all built from the generic atoms.

Assumption stated up front: the operator was not present during the build, so every ambiguity was resolved by the reading closest to the original documents and recorded in the ledger.

## Last decisions that matter

- Ledger 15: proven against the practice pages only. The live sites were unreachable from the build environment.
- Ledger 9: `sandbox` renamed `practice`; molecules have named outputs, step conditions and `input_from`.
- Ledger 10: interface components are owned in the repository; the `anthropic` provider opts into the provider's refusal fallback.
- Ledger 4: the build ran in the authoring session by the operator's instruction; Principle VIII is waived and evaluation isolation is not established.

## Not yet decided

| Item | Resolved by | Default in force |
|------|-------------|------------------|
| Live-site selector candidates | The operator's first live run | Candidates from the legacy audit and 2026 public reports; repair in the selector lab |
| The access token tracked in `.mcp.json` | The operator | Left untouched; rotating it and removing it from version control is recommended (`docs/AUDIT.md`) |
| Scheduling and approval pauses | A future intent change (section 9) | Not built |
| Session recording into a workflow | A future intent change (section 9) | Not built; element capture only |

## Next

1. The operator signs in once (Settings, Browser sessions, name `google`) and runs each included workflow with the live profile.
2. Repair any selector key the run monitor names.
3. Further features enter at `intent.md` section 9, never by editing tasks.

## How to verify the current state

`bun install`, `bun run browsers`, then `bun run test:all`. Expect exit 0 with 243 tests passing. If a browser journey fails only in the pipeline, run `DATAKILN_E2E_DELAY_MS=400 bun run test:e2e`, which holds back every answer the service gives the browser and makes a journey that reads too early fail on any machine.

## Substrate note

Declared S4. Stack, storage and the atom catalogue are fixed and built. Live-site behaviour is unproven from the build environment.
