---
date: 2026-12-17 09:00:00 UTC
ver: 1.0.0
author: Claude Code (for aaaronmiller)
model: claude-code
tags: [datakiln, audit, legacy, schema, executor, ux, greenfield]
---
# DataKiln Legacy Audit

## Verdict

The legacy tree at commit `2591f2b` could not do the one thing the product exists for: assemble a workflow from page actions in the editor, save it, run it through the executor and get artifacts. A greenfield rebuild was cheaper than repair because the defects were structural, not local. This document records the evidence. The legacy implementation was removed from the working tree in commit `6244932`; every file is recoverable with `git show 2591f2b:<path>` or `git checkout 2591f2b -- <path>`.

The audit read the code. It did not run the legacy test suites.

## What the project was meant to be

Recovered from `docs/legacy/early-directives.md`, `docs/legacy/PROJECT-HANDOFF.md`, `docs/legacy/workflow_model.md`, `docs/legacy/DATA_KILN_SPEC_V40.md`, the consolidated PRD and contract, the Kiro requirements and the old-specs tree:

- A local, power-user tool. A visual builder links small page actions (open, click, fill, wait, extract) and data steps into saved workflows that replay later with no AI in the loop, unless a step explicitly calls a model.
- Units are layered: atoms (one action), molecules (a reusable group of atoms for one site behaviour), substances (a whole workflow built from molecules).
- What the builder saves is exactly what the executor runs. Selectors are central, versioned data with fallbacks. Every run leaves traceable artifacts.
- Two reference workflows prove the model: video transcript analysis and Gemini Deep Research. They are examples of composition, not features.

## Top defects, ranked by impact on assemble, save, run, artifacts

| # | Defect | Evidence (legacy paths) |
|---|--------|-------------------------|
| 1 | The editor's action list was dropped before execution. The config dialog saved `data.actions`; the executor read only `dom_action_sequence`, `sequence` or a single `action`. | `frontend/src/components/workflow/NodeConfigDialog.tsx:136`, `backend/dag_executor.py:1768` |
| 2 | Edges carried no ports and the planner guessed them. Edges out of condition and export nodes and into join nodes failed planning. The palette's `ai_dom` type was unknown to the executor. | `backend/dag_executor.py:1887-1912`, `:1194`, `:1340` |
| 3 | Dry run was the default with no control to turn it off. It returned `"[dry-run:type] <query>"` without touching a page, so every green run had done nothing. | `backend/dag_executor.py:522` |
| 4 | Each page node launched and closed its own browser. Multi-step flows could not share a page or a signed-in session. | `backend/dag_executor.py:537-595` |
| 5 | The reference workflows were hard-coded: a built-in Gemini action sequence inside the executor, a dedicated transcript executor that bypassed the page, a dedicated video-id node, and endpoints that switched on workflow id and shelled out to scripts. | `backend/dag_executor.py:276-293`, `:830-872`, `backend/app/models/workflow_schema.py:692-801`, `backend/main.py:668-750` |
| 6 | Two incompatible services claimed the same port. Save and run needed one; the run log, the extension popup and the start script needed the other. A third service in another language was what the container image built. | `backend/main.py`, `backend/app/main.py`, `backend/src/` |
| 7 | The edit route never loaded a workflow and save always created a new one. There was no round trip. | `frontend/src/App.tsx:50-56`, `frontend/src/components/workflow/WorkflowEditor.tsx:206` |
| 8 | Failures looked like success. Page errors were returned as data so retries never fired, model stubs returned placeholder text with success status, and unregistered step types passed their inputs through. | `backend/dag_executor.py:1603-1607`, `backend/research_agent.py:394-397` |
| 9 | The selector registry was never consulted. A selector key was used as a literal selector string, and the registry file path depended on the working directory (28 entries from one directory, 9 stale ones from another). | `backend/dag_executor.py:1828`, `backend/dom_selectors.py:39` |
| 10 | Grouping existed only as an unreachable schema with two bugs. Artifact metadata and event queues did not survive a restart. | `backend/app/models/workflow_schema.py:310-411`, `backend/app/services/artifact_service.py:19` |

## Structural findings

**Fourteen competing schema or registry definitions.** Seven in the Python service, three in the second-language service, three in the editor and one in the extension. A 280-line shim (`legacy_workflow_to_composition`) translated one into another by string mapping and by inventing edge sources from list order. No single change could fix a contract that had no single definition.

**The primitive set was inconsistent across layers.** The schema advertised `extract` and `waitForVisible`; the executor implemented neither. The editor offered `type`, `wait` and `scroll`; the executor implemented none of them. Six palette node types had no working executor.

**The interface showed fabricated data.** Dashboard status came from a random-number generator. The templates page was a hard-coded array. Settings said "coming soon". The second frontend was 25 static files with no service calls.

**Tests proved presence, not behaviour.** The contract tests used fake page objects and asserted that a dry-run string echoed its input. Nothing tested the editor-to-executor round trip. The project's own testing review had already said so: "Tests only verified element presence, not actual functionality."

**Unrelated subsystems.** Memory and context-portal scripts, a collaboration panel, SQL-style join and union nodes and a formula bar came from a different product idea (a generic query builder) and were never part of the page-automation tool.

**The extension called endpoints that did not exist** (`/api/v1/extension/trigger-workflow`) and injected a script file that was not in the repository, so the element picker could not load.

## Security note

`.mcp.json` and `.roo/mcp.json` are tracked files, and `.mcp.json` contains what appears to be a live service access token. It was left untouched because it is the operator's configuration, but it should be rotated and moved out of version control.

## What the rebuild keeps

- The atoms, molecules, substances model and the two reference workflows as its proof.
- The idea of a central selector registry with ordered fallbacks, and the selector values the legacy audit verified against live pages (`docs/legacy/live-dom-selector-audit.md`, `docs/legacy/selectors-backend-legacy.json`).
- The expression language for conditions specified in `docs/legacy/DATA_KILN_SPEC_V40.md`, Appendix VII.
- Typed ports with a small compatibility lattice from `docs/legacy/workflow_model.md`, and the data-kind module ported from the removed fork.
- Blocked-page detection that reports instead of evading.
- Markdown export with a provenance metadata block.

## What the rebuild drops, and why

| Dropped | Reason |
|---------|--------|
| Dry-run mode | It reported success without acting. Replaced by a plan preview that claims nothing and a practice profile that runs for real against local pages. |
| Site-specific node types and scripts | They are compositions. They ship as saved groups and workflows built from the generic primitives. |
| Normalisation shim and all duplicate schemas | One definition is shared by the assembler and the executor. |
| SQL-style aggregate, join and union nodes, formula bar | Belong to the query-builder idea, not this product. |
| Collaboration, memory system, context portal | Unrelated to the product goal. |
| Third-party transcript sites | One returned 404 and the other blocked headless access in the legacy audit. The transcript is read from the video page itself; the selector registry can add another site as data. |
| Relational store and cache service | A single local operator needs neither. State is plain files. |

## Disposition of the original documents

All original design documents are preserved under `docs/legacy/`. The source-to-requirement mapping is in `specs/001-datakiln-workbench/traceability.md`.
