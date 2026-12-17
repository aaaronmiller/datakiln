---
date: 2026-12-17 09:40:00 UTC
ver: 1.0.0
author: Claude Code (system-owned)
model: claude-code
tags: [datakiln, standing, continuity]
---

# Standing

## Where this is

DataKiln is being rebuilt from its original design documents as a local workbench that assembles page actions into saved, replayable workflows. The legacy implementation was audited and removed from the tree. Intent, specification, plan, experience and tasks are written and validated. Implementation is starting at Phase 1 (the shared contract package).

Assumption stated up front: the operator is not present, so every ambiguity is resolved by the reading closest to the original documents and recorded in the ledger.

## Last decisions that matter

- Ledger 4: the build runs in the authoring session by the operator's instruction; Principle VIII is waived and evaluation isolation is not established.
- Ledger 5: Bun, Hono, SvelteKit, Playwright; one dependency-free schema package shared by assembler and executor.
- Ledger 6: no dry-run; practice pages are the proof target.
- Ledger 3: transcript is read from the video page; scheduling, approval pauses, session recording and research tree are deferred.

## Not yet decided

| Item | Resolved by | Default in force |
|------|-------------|------------------|
| Live-site selector candidates | First live run by the operator | Candidates from the legacy audit and 2026 public reports |
| Scheduling and approval pauses | A future intent change (section 9) | Not built |
| Session recording into a workflow | A future intent change (section 9) | Not built; element capture only |

## Next

Task T001 in `tasks.md`, then Phase 1 through Phase 6 in order.

## Substrate note

Declared S4. Stack, storage and the atom catalogue are pre-locked. Live-site behaviour is unproven from this environment.
