---
date: 2026-12-17 09:40:00 UTC
ver: 1.1.0
author: Claude Code (system-derived)
model: claude-code
layer: derived
tags: [datakiln, traceability, provenance, disposition]
---

# Traceability and Source Disposition

## Source disposition

| Source (under `docs/legacy/` unless noted) | Disposition | Lands in |
|--------------------------------------------|-------------|----------|
| `early-directives.md` | Adopted as the primary statement of intent | intent 1 to 8; SPEC-020 to SPEC-025, SPEC-050 to SPEC-062 |
| `PROJECT-HANDOFF.md` | Adopted: product goal, auth model, remaining work | intent 3, 6; SPEC-037, SPEC-041 |
| `workflow_model.md` | Adopted in reduced form: typed ports, lattice, suggested adapters, event model. Scheduler budgets and learned selectors deferred | SPEC-012, SPEC-039; plan CTX-004 |
| `DATA_KILN_SPEC_V40.md` | Adopted: expression language, adapter format as the selector registry shape, atomic writes. Its stack and deployment appendix rejected | SPEC-098; plan CTX-005, CTX-006, CTX-008 |
| `consolidated-prd.md`, `consolidated-contract.md` | Adopted: epics, endpoint families, event names. Performance and availability figures for a hosted service rejected as out of scope | intent 4, 8; plan section 5 |
| `consolidated-plan.md`, `consolidated-tasks.md`, `planning.md` | Superseded: status claims contradicted by the audit | `docs/AUDIT.md` |
| `old-specs/contracts/*` | Superseded by one schema; node list mined for primitives | SPEC-003 to SPEC-006 |
| `old-specs/requirements/*`, `.kiro/specs/node-based-workflow-system/*` (repository root) | Adopted: local, dark, node tested alone, drag configuration of inner steps | SPEC-023, SPEC-024, intent 3, 4 |
| `old-specs/ux-proposal-review.md`, `old-specs/reference_old/UXplan/*`, `old-specs/design/*` | Adopted: screens, run console behaviour, selector lab, command palette. Colour and type tokens replaced | `experience.md`; SPEC-085, SPEC-088 |
| `old-specs/TESTING_METHODOLOGY_OVERHAUL.md` | Adopted as project principle P3 | constitution P3; SPEC-082 |
| `old-specs/guides/*` | Mined: validation rules, selector entry shape, health tracking | SPEC-011, SPEC-056 |
| `old-specs/reference_old/build_docs_CURRENT/PRD-NEW.MD`, `PLAN.MD` | Adopted: reference workflow steps, selector map, metadata fields. Research-agent internals (modes, tree) deferred | SPEC-061, SPEC-071, SPEC-072, intent 9 |
| `old-specs/reference_old/build_docs_FUTURE/*` | Rejected: generic query-builder vision contradicts the product | intent 9 |
| `live-dom-selector-audit.md`, `selectors-backend-legacy.json` | Adopted as seed selector candidates | `library/selectors.json` |
| `forked-lineage-ideas.md` | Adopted: typed handles, compact inline action editor, in-node step preview | `experience.md` 3 |
| `MEMORY_SYSTEM_README.md`, `CUSTOM_NODE_FRAMEWORK_README.md`, collaboration sections of `USER_GUIDE.md` | Rejected as unrelated scope | intent 9 |
| `DEPLOYMENT_*`, `SECURITY-REMEDIATION-2026-06-21.md`, `SYSTEM_STATUS_REPORT.md` | Not applicable to the rebuild; kept for history | none |
| `reference/datakiln-copy/**` | Mined: transcript layout notes, research-mode selector notes, extension trigger request shape | `library/selectors.json`; SPEC-090 |
| `CLAUDE.md` (repository root) | Kept unchanged. Its memory-tool workflow could not be followed: those tools are not connected in the build session | none |

## Story to clause to task

| Story | Clauses | Tasks |
|-------|---------|-------|
| US-A1 | SPEC-001, SPEC-003 to SPEC-006, SPEC-080, SPEC-084 | T004, T008, T015 |
| US-A2 | SPEC-010, SPEC-011, SPEC-081 | T002, T005, T015 |
| US-A3 | SPEC-012 | T002, T005, T015 |
| US-A4 | SPEC-013, SPEC-014 | T005, T010, T014 |
| US-A5 | SPEC-015, SPEC-016 | T005, T015 |
| US-B1 | SPEC-020, SPEC-021, SPEC-024 | T005, T011, T016 |
| US-B2 | SPEC-022 | T005, T015 |
| US-B3 | SPEC-023 | T010, T016 |
| US-B4 | SPEC-025 | T008 |
| US-C1 | SPEC-030, SPEC-031, SPEC-032, SPEC-036 | T006, T007 |
| US-C2 | SPEC-033, SPEC-034, SPEC-037 | T006, T007 |
| US-C3 | SPEC-035, SPEC-038, SPEC-039, SPEC-040, SPEC-083, SPEC-085 | T006, T010, T015, T016 |
| US-C4 | SPEC-041 | T007, T014 |
| US-D1 | SPEC-050, SPEC-051, SPEC-052, SPEC-055 | T007, T010, T011 |
| US-D2 | SPEC-054, SPEC-056 | T010, T016 |
| US-D3 | SPEC-053 | T009, T011 |
| US-E1 | SPEC-060, SPEC-063 | T010, T016 |
| US-E2 | SPEC-061, SPEC-062 | T008 |
| US-F1 | SPEC-070, SPEC-071, SPEC-073 | T012, T017 |
| US-F2 | SPEC-072, SPEC-073 | T012, T017 |
| US-F3 | SPEC-074 | T012 |
| US-G1 | SPEC-082, SPEC-086 | T014 |
| US-G2 | SPEC-084, SPEC-087, SPEC-088, SPEC-089 | T013, T014, T015 |
| US-G3 | SPEC-090, SPEC-091 | T018 |
| US-G4 | SPEC-095, SPEC-096, SPEC-097, SPEC-098 | T003, T008, T010 |

## Clause to evidence (as built)

Generated from the clause numbers written in the test names and comments. All 63 clauses of `spec.md` are cited by at least one test.

| Test file | Clauses it cites by number |
|-----------|-----------------------------|
| `packages/schema/test/` | SPEC-001, SPEC-003, SPEC-004, SPEC-005, SPEC-006, SPEC-011, SPEC-012, SPEC-013, SPEC-015, SPEC-016, SPEC-021, SPEC-022, SPEC-023, SPEC-024, SPEC-025, SPEC-053, SPEC-070, SPEC-098 |
| `packages/executor/test/` | SPEC-002, SPEC-021, SPEC-025, SPEC-030, SPEC-031, SPEC-032, SPEC-033, SPEC-034, SPEC-035, SPEC-036, SPEC-037, SPEC-039, SPEC-041, SPEC-051, SPEC-052, SPEC-053, SPEC-054, SPEC-060, SPEC-061, SPEC-062, SPEC-095, SPEC-097 |
| `tests/api/api.test.ts` | SPEC-001, SPEC-010, SPEC-013, SPEC-014, SPEC-015, SPEC-016, SPEC-020, SPEC-023, SPEC-024, SPEC-035, SPEC-038, SPEC-039, SPEC-040, SPEC-050, SPEC-054, SPEC-055, SPEC-060, SPEC-095, SPEC-096 |
| `tests/api/extension.test.ts` | SPEC-090, SPEC-091 |
| `tests/reference/reference.test.ts` | SPEC-021, SPEC-037, SPEC-051, SPEC-053, SPEC-056, SPEC-070, SPEC-071, SPEC-072, SPEC-074 |
| `tests/e2e/assemble.test.ts` | SPEC-073, SPEC-083 |
| `tests/e2e/interface.test.ts` | SPEC-063, SPEC-080, SPEC-081, SPEC-082, SPEC-084, SPEC-085, SPEC-086, SPEC-088, SPEC-089 |
| `tests/e2e/accessibility.test.ts` | SPEC-087 |
| `tests/e2e/extension.test.ts` | SPEC-090, SPEC-091 |
