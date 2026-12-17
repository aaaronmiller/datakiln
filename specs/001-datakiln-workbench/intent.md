---
date: 2026-12-17 09:05:00 UTC
ver: 1.0.0
author: aaaronmiller (recovered and compiled by Claude Code)
model: claude-code
layer: human
tags: [datakiln, intent, workflow-automation, page-actions, recovery, local-first]
---

# DataKiln Intent v1.0

Recovery mode. Statements compiled from the original documents cite their source in section 13. Statements the system inferred to close a gap are marked `[INFERENCE]`. The operator delegated ratification in the initiating request ("choose the best solution according to the original user intent"); each inference is also recorded in the ledger.

## 1. Goal

A single operator can turn anything they repeat in a web page into a saved, replayable progression of page actions that runs later without an assistant in the loop and leaves a traceable record of what it produced.

## 2. Intent level

Consumer intent: the operator assembles, saves, runs and inspects workflows through a visual workbench.

Engineering intent: what the assembler saves is exactly what the executor runs, by construction, so the two cannot drift apart again.

## 3. Constraints

- Runs on the operator's own computer. No hosted, multi-tenant deployment.
- Primary platform is macOS; Linux and Windows must not be excluded.
- State is kept in plain readable files the operator can inspect, copy and version.
- Credentials come from the operator's environment and never enter saved documents, logs or artifacts.
- Sites that require sign-in are used through the operator's own signed-in session. Access barriers are reported, never evaded.
- The reference workflows must be built from the same parts any operator can use. No part may exist only to serve one site or one example.
- A workflow replays without a language model unless a step explicitly calls one.
- Dark presentation by default.

## 4. Scale and quality expectations

- One operator, one machine.
- At most three runs active at once by default; further runs wait in order.
- A workflow of fifty nodes stays responsive in the assembler: a pointer or keyboard action is reflected in under 100 milliseconds.
- A run begins executing within five seconds of the request.
- Run progress reaches the interface within one second of the event.
- A long wait for a page to finish working (research that takes minutes) is normal and must not be treated as a failure before its own time limit.
- Run history, artifacts and saved work survive a restart.
- An operator who knows the target page can assemble a new ten-step workflow in under ten minutes.

## 5. Success conditions

- The operator builds each reference workflow from an empty canvas using only the assembler, saves it, runs it, and reads the produced documents.
- Rearranging, regrouping or reusing steps never requires editing code or a file by hand.
- When a page changes and an element is no longer found, the operator learns which named element failed, fixes it in one place, and every workflow that uses it works again.
- Nothing in the interface is decorative: every control does something real, and every number shown comes from real records.
- A green run means the pages were really driven and the artifacts really exist.

## 6. Failure conditions

- An element is not found: try the ordered alternatives; if none match in time, stop the step and name the element key, the alternatives tried and the page address.
- A page presents an access barrier (challenge, sign-in wall, refusal): stop and report the barrier kind. Do not attempt to get around it.
- A step fails: retry according to its policy, then stop the run and say which step failed and why. Later steps do not run unless the step was marked as allowed to fail.
- A workflow document is invalid: refuse to save a broken reference silently and refuse to run; list every problem with its location.
- Two connected ports carry incompatible kinds of data: refuse the connection and suggest a converting step when one exists.
- The operator cancels: stop before the next step and record the run as cancelled.
- A model call has no credential configured: fail the step with that reason. Never substitute placeholder text.
- The export folder is missing or a file with the same name exists: keep the artifact in the run record regardless, and never overwrite an existing file.
- The service restarts during a run: the run is recorded as interrupted, not left as running forever. `[INFERENCE]`

## 7. Personas

**The operator (primary).** A technically fluent individual who repeats research and capture tasks in web interfaces and wants them scripted. Comfortable with selectors and structured text. Frustrated by tools that look finished but do nothing, by automations that silently break when a page changes, and by assistants inserted where a script would do. Works alone on a laptop, often leaving long runs unattended.

**The workflow designer (same person, different hat).** Builds reusable groups for a site once and composes them many times. Cares about naming, parameters and seeing exactly what will run.

**The selector maintainer (same person, different hat).** Arrives after a failure, wants to see which element broke, test alternatives against the live page and publish a fix.

## 8. User stories

### Epic A: Assemble

- **US-A1** As an operator, I want to add page actions and data steps from a catalogue and link them, so that I can lay out a progression visually.
  Given an empty canvas, when I add steps and connect them, then the progression is shown in the order it will run. Verified by SPEC-001, SPEC-003, SPEC-004, SPEC-005, SPEC-006, SPEC-080, SPEC-084.
- **US-A2** As an operator, I want each step configured through a form that matches what the step accepts, so that I cannot enter something the executor will reject.
  Given a selected step, when I edit a field, then problems appear immediately beside it. Verified by SPEC-010, SPEC-011, SPEC-081.
- **US-A3** As an operator, I want incompatible connections refused with a suggested fix, so that broken structures are caught while I build. Verified by SPEC-012.
- **US-A4** As an operator, I want to save versions, export and import a workflow without losing anything. Verified by SPEC-013, SPEC-014.
- **US-A5** As an operator, I want to see exactly what will run before I run it. Verified by SPEC-015, SPEC-016.

### Epic B: Group and reuse

- **US-B1** As a workflow designer, I want to save an ordered set of actions as a named group with parameters, so that I can reuse a site behaviour such as "submit a prompt". Verified by SPEC-020, SPEC-021, SPEC-024.
- **US-B2** As a workflow designer, I want to turn steps already on my canvas into a group, with outside values becoming parameters. Verified by SPEC-022.
- **US-B3** As a workflow designer, I want to try a group on its own before I rely on it. Verified by SPEC-023.
- **US-B4** As an operator, I want to repeat a group for each item of a list, with a limit. Verified by SPEC-025.

### Epic C: Run

- **US-C1** As an operator, I want a run to drive a real page through all its steps in one session, passing results forward. Verified by SPEC-030, SPEC-031, SPEC-032, SPEC-036.
- **US-C2** As an operator, I want failures to be loud, specific and honest. Verified by SPEC-033, SPEC-034, SPEC-037.
- **US-C3** As an operator, I want to watch progress live, cancel, and find the run later. Verified by SPEC-035, SPEC-038, SPEC-039, SPEC-040, SPEC-083, SPEC-085.
- **US-C4** As an operator, I want runs to use my signed-in session for sites that need it. Verified by SPEC-041.

### Epic D: Selectors

- **US-D1** As a selector maintainer, I want page elements addressed by named keys with ordered alternatives kept in one place. Verified by SPEC-050, SPEC-051, SPEC-052, SPEC-055.
- **US-D2** As a selector maintainer, I want to test a key against a page and see how each alternative performs over time. Verified by SPEC-054, SPEC-056.
- **US-D3** As an operator, I want to rehearse a workflow against practice pages without changing it. Verified by SPEC-053.

### Epic E: Results

- **US-E1** As an operator, I want every run to leave a record, a log and its artifacts. Verified by SPEC-060, SPEC-063.
- **US-E2** As an operator, I want exported documents to carry provenance and land in my notes folder. Verified by SPEC-061, SPEC-062.

### Epic F: Reference workflows

- **US-F1** As an operator, I want a video transcript turned into an analysis document. Verified by SPEC-070, SPEC-071, SPEC-073.
- **US-F2** As an operator, I want a deep research report produced through the web interface and saved. Verified by SPEC-072, SPEC-073.
- **US-F3** As an operator, I want the transcript analysis to feed follow-up questions into deep research. Verified by SPEC-074.

### Epic G: Workbench and reach

- **US-G1** As an operator, I want an overview of my workflows, recent runs and the queue that reflects real records. Verified by SPEC-082, SPEC-086.
- **US-G2** As an operator, I want to drive the workbench from the keyboard and find anything quickly. Verified by SPEC-084, SPEC-087, SPEC-088, SPEC-089.
- **US-G3** As an operator, I want to start a workflow from the page I am looking at, and to capture an element from a page as a selector key. Verified by SPEC-090, SPEC-091.
- **US-G4** As an operator, I want my credentials and my machine kept safe. Verified by SPEC-095, SPEC-096, SPEC-097, SPEC-098.

## 9. Scope boundaries

| In scope | Out of scope | Rationale |
|----------|--------------|-----------|
| Page actions, data steps, branching, bounded repetition, model call, export | Arbitrary script execution inside a step | Scripts are the hard-coding the product exists to replace; revisit only with a recorded need |
| Saved groups with parameters; workflows built from groups | Marketplace or community exchange of workflows | Marked future in the original requirements |
| Single operator on one machine | Accounts, roles, live collaboration | Explicitly out of scope in the original requirements |
| Sign-in through the operator's own session | Evading challenges or bot detection | Original handoff: detection and reporting, not bypass |
| Practice pages that imitate the reference sites | Guaranteeing third-party pages never change | Page drift is handled by the selector registry, not prevented |
| Manual and extension-triggered runs | Time-based scheduling, approval pauses | Marked future; `[INFERENCE]` deferred to keep the first release small |
| Markdown, plain text and structured text export | Charts, sentiment views, result comparison statistics | Belong to an unrelated analytics idea found in later documents |
| Capturing an element as a selector key from a page | Recording a whole session into a workflow | `[INFERENCE]` valuable but separable; the assembler is the required path |
| Step-level research through the web interface | Re-implementing a multi-query research agent with a research tree | The upstream agent is a different product; the tree is recorded as deferred |

## 10. Prior art

| Solution | Strength | Weakness | Gap this fills |
|----------|----------|----------|----------------|
| Automa (browser extension, connect blocks) | Mature block catalogue, recording, runs inside the user's own browser | Lives inside the browser; copyleft or commercial licence; groups are not first-class typed units | A local workbench with typed groups and durable, provenance-stamped artifacts |
| Axiom.ai (recorder) | Very low barrier: record clicking and typing | Fixed selectors break when layouts change; hosted pricing | Named keys with ordered alternatives and per-run provenance |
| n8n, Zapier, Make | Deterministic, visible, testable steps | Not built around page elements; browser steps need add-ons | Page actions as the native unit |
| Skyvern | First run by an agent, later runs replay compiled steps without a model | An agent is still the authoring path; hosted focus | Authoring by a person, replay with no model at all |
| Stagehand | Cached actions replay deterministically; falls back to inference when a selector breaks | Fallback is a model call, which is non-deterministic | Fallback is an ordered list the operator controls |
| Selenium IDE, UI.Vision, Playwright codegen | Record and replay as a linear script | Scripts, not composable typed units; little provenance | Atoms, groups and workflows with artifacts |

Patterns adopted: deterministic replay with no model at run time; ordered selector fallback chains with the match recorded; a block catalogue as the only authoring vocabulary; every step visible and testable on its own.

Patterns avoided: single fixed selectors; model inference as the repair path; site-specific node types; success states that do not prove action.

Sources: https://github.com/AutomaApp/automa , https://skyvern.com/blog/axiom-reviews-pricing-alternatives/ , https://www.skyvern.com/blog/axiom-vs-skyvern/ , https://docs.stagehand.dev/best-practices/caching , https://browserbase.com/blog/stagehand-caching , https://dev.to/nebulagg/workflow-builders-vs-ai-agents-5-automation-tools-compared-2026-3ld5 , https://searchfox.org/firefox-main/source/toolkit/components/pageextractor/YouTubeExtraction.sys.mjs , https://forum.obsidian.md/t/web-clipper-youtube-video-transcript-for-yts-ui-feb-2026-update/111550

## 11. Assumptions and dependencies

- The operator has a desktop browser engine available that can be driven programmatically, with and without a visible window.
- Reference sites change their pages without notice. The selector values recovered from the legacy audit are a starting point, not a guarantee.
- A model call needs a credential the operator supplies; without one, model steps fail and page-driven model use (through the web interface) remains available.
- The notes folder is an ordinary folder on disk.
- `[INFERENCE]` The transcript is read from the video page itself. The original design used a third-party transcript page; the legacy audit found one such page gone and the other refusing unattended access.

## 12. Open intent questions

None blocking. Deferred items (scheduling, approval pauses, session recording, research tree) are listed in section 9 and in the standing file with the default applied.

## 13. Provenance

| Statement | Source |
|-----------|--------|
| Goal, constraint "no assistant unless a step calls one" | Initiating request; `docs/legacy/README-legacy.md` positioning |
| Atoms, groups, workflows | `docs/legacy/early-directives.md` (Workflow Model); `docs/legacy/PROJECT-HANDOFF.md` (Product Goal) |
| Builder output is what the executor runs | `docs/legacy/early-directives.md`; initiating request |
| Selector keys, alternatives, provenance | `docs/legacy/early-directives.md` (DOM Automation); `docs/legacy/DATA_KILN_SPEC_V40.md` Appendix VIII |
| Reference workflows and their steps | `docs/legacy/early-directives.md` (Execution Semantics); `docs/legacy/old-specs/ux-proposal-review.md` |
| Artifact families and metadata fields | `docs/legacy/early-directives.md` (Artifact Contract) |
| Three active runs, state-based waits | `docs/legacy/early-directives.md` (Queueing And Pacing) |
| No decorative controls; evidence over presence | `docs/legacy/early-directives.md` (UI Requirements, Testing Directive); `docs/legacy/old-specs/TESTING_METHODOLOGY_OVERHAUL.md` |
| Typed ports, compatibility, suggested converters | `docs/legacy/workflow_model.md` |
| Condition expressions | `docs/legacy/DATA_KILN_SPEC_V40.md` Appendix VII |
| Barrier detection without bypass; signed-in sessions | `docs/legacy/PROJECT-HANDOFF.md` (Auth And Headless Model) |
| Fifty nodes under 100 ms; ten-minute authoring | `docs/legacy/consolidated-prd.md`; `.kiro/specs/node-based-workflow-system/requirements.md` |
| Extension triggers and element capture | `docs/legacy/consolidated-prd.md` Epic 3; `docs/legacy/consolidated-contract.md` |
| Local only, macOS primary, dark | `docs/legacy/old-specs/requirements/functional.md`, `non-functional.md` |
