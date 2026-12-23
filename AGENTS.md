---
date: 2026-12-17 12:40:00 UTC
ver: 1.1.0
author: Claude Code (for aaaronmiller)
model: claude-code
tags: [datakiln, agents, contributing, schema, executor, testing]
---
# Working on DataKiln

Read this before changing code. It is short on purpose.

## Where authority lives

| Question | Source |
|----------|--------|
| What the product is for | `specs/001-datakiln-workbench/intent.md` |
| What it must do (SPEC-001 to SPEC-098) | `specs/001-datakiln-workbench/spec.md` |
| How it is built | `specs/001-datakiln-workbench/plan.md` |
| Where the project stands | `specs/001-datakiln-workbench/ledger/standing.md`, then the tail of `ledger/ledger.md` |
| Governance | `.specify/memory/constitution.md` |
| Why the earlier code was replaced | `docs/AUDIT.md` |

A change in what the product should do enters at `intent.md` or `spec.md`, never by editing tasks.

## Rules that keep the product honest

1. **One contract.** `packages/schema` is the only definition of atoms, documents, validation and the plan. The workbench and the executor both import it. Do not restate a shape anywhere else.
2. **Every atom has a handler, and only atoms have handlers.** `packages/executor/src/handlers` must cover the registry exactly; a test fails otherwise. To add a capability, add an atom to the registry and its handler together.
3. **No site knowledge in code.** No atom, handler or interface component may contain a selector or a sequence for a particular site. Site behaviour is data: selector keys in `library/selectors.json`, molecules and workflows in `library/`. The two exceptions are deliberate: the practice pages in `apps/server/src/practice` imitate sites so runs can be proven locally, and `gemini` is one provider name of the generic model atom.
4. **The examples must be assemblable.** `tests/e2e/assemble.test.ts` rebuilds every included document through the interface and compares plans. If an included document changes, that test must still pass without touching the API.
5. **A run never pretends.** No dry-run mode, no stand-in success. A step that cannot do its work fails with a reason. The practice profile and the practice model are real runs against local stand-ins, and are labelled as such in every artifact.
6. **Credentials stay in the environment.** Never write a key to a document, record, event or artifact.
7. **Interface components are layered** as `atoms`, `molecules`, `organisms` under `apps/web/src/lib/components`. Import with `#lib/...` and explicit file extensions.

## Before you hand work back

```bash
bun run typecheck
```

```bash
bun run build
```

```bash
bun run test
```

```bash
bun run test:e2e
```

All four must pass. Append what changed and why to `specs/001-datakiln-workbench/ledger/ledger.md`, and overwrite `ledger/standing.md`.

A browser journey must wait for the content it reads, not for a heading that is on screen before the data arrives. A journey that makes this mistake passes on a fast machine and fails in the pipeline. To make it fail everywhere, hold back every answer the service gives the browser:

```bash
DATAKILN_E2E_DELAY_MS=400 bun run test:e2e
```

## Do not touch

`.mcp.json` (untracked; template in `.mcp.example.json`), `.roo/`, `.kiro/` and `CLAUDE.md` are the operator's own configuration. `docs/legacy/` is a preserved record.
