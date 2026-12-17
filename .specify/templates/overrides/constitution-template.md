<!-- spec-prep:standard BEGIN (managed by spec-prep-speckit.py; edits are reverted) -->
# Spec-Prep Standard Constitution

This block is the standard governance for every project prepared with spec-prep. `scripts/spec-prep-speckit.py` installs it verbatim at the top of `.specify/memory/constitution.md` between spec-prep markers and restores it if anything changes it. Project-specific principles live in the Project Principles section below the standard block in the same file, so every Spec Kit command that reads the constitution sees both. Project principles may add obligations but never weaken, remove or redefine anything in this block. Where they conflict, this block wins.

## Core Principles

### I. Layer Separation

Intent and specification are human-owned and contain no technology, framework or library choices. Architecture and implementation choices live only in the derived plan. Explicit user constraints and product names that must appear in a human layer are declared in the project's layer allowlist with a reason. A leaked choice in a human layer is a defect that blocks preparation.

### II. Evaluable, Eval-Bound Requirements

Every specification clause is a pass or fail statement bound to an evaluation identifier. Its held-out evaluation is stored outside the build tree. A separate path is not isolation: true held-out evaluation runs from a context the implementing agent cannot read, and any isolation not yet established is disclosed in the preparation receipt.

### III. Authorship and Ratification

Material the human authored is ratified by authorship. Material the system drafted, reconstructed or inferred is ratified by the human before planning is relied on or initiation begins. The system owns derived context and never asks the human to choose architecture.

### IV. Change Enters at Intent

A change of direction enters at intent. Specification, plan and tasks are re-derived from it, and the delta is recorded in the ledger. Pivots are never propagated by editing tasks directly.

### V. Continuity

Every decision and outcome is appended to the ledger, and the standing file is rewritten every time, so a dormant project resumes from its records rather than from memory or chat history.

### VI. Evidence-Gated Tasks

Every task cites the story and clauses it serves, its dependencies, its affected paths and a named acceptance gate. A task is complete only when its gate produced evidence that is linked from the task. Meaningful risky changes carry a recovery step prepared before the change begins.

### VII. Honest Substrate

The declared substrate level, the boundary between pre-locked and live-resolved decisions, and every estimate are stated as they really are. Certainty the project has not earned is not recorded, and every gate result is a captured result, never an invented pass.

### VIII. Initiation Boundary

Producing specifications, plans or tasks does not authorize implementation. Implementation starts only on explicit current authority, in a fresh harness session started from the real build root with the reset handoff, never in the authoring session and never through a task or subagent spawned from it. Unresolved critical analysis findings block initiation.

### IX. Lawful, Traceable Inputs

Every source, dataset and dependency is used within its license and terms, and its provenance is recorded. Secrets and credentials are never committed or copied into artifacts; configuration examples use placeholders.

### X. Simplicity

The smallest design that satisfies the measured need wins. New components, services or abstractions require a recorded reason tied to a clause or a failed measurement.

## Session Instructions

`AGENTS.md` in the build root references this file, states the read order and the task gates, and never contains a second editable copy of it. Harness-specific instruction files import or point to `AGENTS.md`.

## Governance

This standard is amended only in the spec-prep skill that distributes it, with a version bump (MAJOR for removed or redefined principles, MINOR for added principles, PATCH for wording) and a changelog entry. Projects adopt a new standard version by rerunning the installer, which replaces this block verbatim and keeps the Project Principles section, and by recording the adoption in the ledger. A project that needs different rules expresses them in its Project Principles section, within the limits above. Every plan's Constitution Check enumerates each `###` principle heading in this file, standard and project, with a pass, fail or not-applicable verdict and a reason.

**Standard**: spec-prep constitution | **Version**: 1.1.0 | **Ratified**: 2026-12-03 | **Last Amended**: 2026-12-03
<!-- spec-prep:standard END -->

<!-- spec-prep:project BEGIN -->
## Project Principles

Project-specific additions to the standard above. They add obligations and never weaken, remove or redefine a standard principle. Use IDs P1 onward. If the project has none, this section reads "None beyond the standard."

### P1. [PROJECT_PRINCIPLE_1_NAME]

[PROJECT_PRINCIPLE_1_DESCRIPTION]

### P2. [PROJECT_PRINCIPLE_2_NAME]

[PROJECT_PRINCIPLE_2_DESCRIPTION]

**Project Principles Version**: [PROJECT_PRINCIPLES_VERSION] | **Ratified**: [RATIFICATION_DATE] | **Last Amended**: [LAST_AMENDED_DATE]
<!-- spec-prep:project END -->
