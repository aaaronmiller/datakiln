---
date: 2026-12-17 09:10:00 UTC
ver: 1.0.0
author: aaaronmiller (recovered and compiled by Claude Code)
model: claude-code
layer: human
tags: [datakiln, specification, contract, eval-bound, workflow, executor, selectors]
---

# DataKiln Specification v1.0

Every clause is one pass or fail claim bound to an evaluation identifier. Terms: a **primitive** is one registered action (an atom). A **group** is a saved ordered sequence of primitives with parameters (a molecule). A **workflow** is a saved graph of primitives and groups (a substance). A **plan** is the ordered list of primitive invocations derived from a workflow. A **key** is a named page element with ordered alternatives. A **practice profile** redirects the reference sites to local practice pages.

## 1. Contract clauses

### 1.1 Primitive registry

**SPEC-001** [EVAL-001] THE system SHALL publish one registry that lists, for every primitive, an identifier, a version, a family, a description, its parameters with types and defaults, and its input and output ports with data kinds.
- Eval: read the registry; assert each entry has all listed attributes and identifiers are unique.
- Traces to: intent section 2, US-A1

**SPEC-002** [EVAL-002] WHEN the service starts THE system SHALL refuse to start if any registry primitive has no executable implementation or any implementation has no registry entry.
- Eval: remove one implementation in a test double; assert start fails naming the primitive.
- Traces to: intent section 2

**SPEC-003** [EVAL-003] THE registry SHALL contain page primitives for: open an address, click, fill, press a key, wait for an element state, extract content, copy through a page control, choose an option, hover, scroll, attach a file, capture an image of the page, and assert an element state.
- Eval: assert one registry entry per listed capability, none named after a site.
- Traces to: US-A1, intent section 3

**SPEC-004** [EVAL-004] THE registry SHALL contain data primitives for: a literal value, a text template, a pattern match, a replacement, text tidying, splitting, joining, parsing structured text, converting to text, computing an expression, filtering a list, merging inputs, and converting page markup to Markdown.
- Eval: assert one registry entry per listed capability.
- Traces to: US-A1

**SPEC-005** [EVAL-005] THE registry SHALL contain flow primitives for: branching on a condition, repeating a group once per list item, a fixed delay, and failing with a message.
- Eval: assert one registry entry per listed capability.
- Traces to: US-A1, US-B4

**SPEC-006** [EVAL-006] THE registry SHALL contain primitives for: calling a language model, exporting a file, making a web request, and writing a log line.
- Eval: assert one registry entry per listed capability.
- Traces to: US-A1, intent section 3

### 1.2 Workflow document

**SPEC-010** [EVAL-010] THE system SHALL apply one validation procedure to a workflow in the assembler, on save and before a run, and the three entry points SHALL return the same issue codes for the same document.
- Eval: submit one invalid document through all three entry points; compare issue code sets.
- Traces to: intent section 2, US-A2

**SPEC-011** [EVAL-011] WHEN a workflow is validated THE system SHALL report each of these as an issue with a code, a location and a message: unknown primitive or group, missing required parameter, parameter of the wrong type, unknown port, incompatible port kinds, a cycle, duplicate identifiers, an edge with a missing end, a reference to an undeclared workflow input, a reference to a step that is not upstream, and an unknown key.
- Eval: one fixture per issue kind; assert the expected code and location.
- Traces to: intent section 6, US-A2

**SPEC-012** [EVAL-012] WHEN an edge joins ports of incompatible data kinds THE system SHALL reject it and, IF a single registered primitive converts the source kind to the target kind, name that primitive in the issue.
- Eval: connect a list output to a text-only input; assert rejection and a named converter.
- Traces to: intent section 6, US-A3

**SPEC-013** [EVAL-013] WHEN a workflow is exported and the export is imported THE system SHALL produce a document equal to the original in identifiers, parameters, positions, edges, inputs and settings.
- Eval: export, import, deep-compare.
- Traces to: US-A4

**SPEC-014** [EVAL-014] WHEN a workflow is saved THE system SHALL increase its revision number by one and keep every earlier revision retrievable.
- Eval: save three times; assert revisions 1 to 3 are each retrievable and distinct.
- Traces to: US-A4

**SPEC-015** [EVAL-015] THE system SHALL derive from every valid workflow a plan that contains only registry primitives in an order consistent with the edges, with each group expanded into its steps, and SHALL show that plan without starting a run.
- Eval: request the plan for a workflow that uses a group; assert no group entries remain and the order respects every edge.
- Traces to: US-A5, intent section 2

**SPEC-016** [EVAL-016] IF a workflow names a primitive version that the registry does not offer THEN the system SHALL report a version issue and SHALL NOT run the workflow.
- Eval: alter a version in a fixture; assert the issue and a refused run.
- Traces to: US-A5

### 1.3 Groups

**SPEC-020** [EVAL-020] THE system SHALL let an operator save an ordered sequence of primitives with declared parameters as a named group and use it as a single node in any workflow.
- Eval: create a group, place it in two workflows, run both.
- Traces to: US-B1

**SPEC-021** [EVAL-021] WHEN a workflow containing a group runs THE run record SHALL list each inner step of the group in order, each attributed to that group.
- Eval: inspect the run record; assert inner steps carry the group attribution.
- Traces to: US-B1, intent section 5

**SPEC-022** [EVAL-022] WHEN the operator converts a selected straight chain of primitive nodes into a group THE system SHALL replace the chain with one node, turn every value that referred outside the chain into a group parameter, and yield a plan with the same primitive sequence as before.
- Eval: compare the primitive sequence and resolved parameters of the plan before and after conversion.
- Traces to: US-B2

**SPEC-023** [EVAL-023] THE system SHALL run a group on its own with operator-supplied parameters and input, producing a run record like any other run.
- Eval: start a run of a single group; assert a run record with its steps.
- Traces to: US-B3

**SPEC-024** [EVAL-024] WHEN the operator changes the order of steps inside a group THE next plan of any workflow using it SHALL reflect the new order.
- Eval: swap two steps; assert the plan order changed accordingly.
- Traces to: US-B1

**SPEC-025** [EVAL-025] WHEN the repeat primitive receives a list THE system SHALL run the chosen group once per item in list order, stop after the configured maximum, and output the results as a list in the same order.
- Eval: repeat over five items with a maximum of three; assert three ordered results.
- Traces to: US-B4

### 1.4 Execution

**SPEC-030** [EVAL-030] WHEN a run executes THE system SHALL run steps in plan order and make each step's output available to later steps both through its edges and by reference to the step's identifier.
- Eval: a three-step workflow where step three reads step one by reference and step two by edge; assert both values.
- Traces to: US-C1

**SPEC-031** [EVAL-031] WHILE a run is executing THE system SHALL use one browser session and one page for all its page steps, so state created by one step is visible to the next.
- Eval: fill a field in one step and extract its value in a later step.
- Traces to: US-C1

**SPEC-032** [EVAL-032] WHEN a branch condition selects one output THE steps reachable only from the other output SHALL be recorded as skipped and SHALL NOT execute.
- Eval: branch on a false condition; assert skipped status and no side effect from the untaken path.
- Traces to: US-C1

**SPEC-033** [EVAL-033] WHEN a step fails after its configured retries THE system SHALL mark the run failed, record the step identifier, the primitive, the attempt count and the reason, and SHALL NOT execute later steps unless the failed step is marked as allowed to fail.
- Eval: force a failure with two retries; assert three attempts, a failed run and no later step.
- Traces to: intent section 6, US-C2

**SPEC-034** [EVAL-034] WHEN a step exceeds its time limit THE system SHALL end the step as failed with a timeout reason.
- Eval: a wait with a 500 millisecond limit on an absent element; assert a timeout failure within two seconds.
- Traces to: US-C2

**SPEC-035** [EVAL-035] WHEN the operator cancels a run THE system SHALL stop it before the next step begins and record it as cancelled within five seconds.
- Eval: cancel during a long delay; assert cancelled status within five seconds.
- Traces to: intent section 6, US-C3

**SPEC-036** [EVAL-036] THE system SHALL NOT record a page step as succeeded unless it acted on a live page in that run.
- Eval: target an absent element; assert the step fails. Assert no run mode exists that skips page actions and reports success.
- Traces to: intent section 5, US-C1

**SPEC-037** [EVAL-037] WHEN a page presents an access barrier THE system SHALL fail the step with a blocked classification that names the barrier kind and SHALL make no attempt to get past it.
- Eval: open a practice page that imitates a challenge; assert a blocked failure with a kind.
- Traces to: intent section 3, intent section 6, US-C2

**SPEC-038** [EVAL-038] WHILE the number of active runs equals the configured maximum THE system SHALL hold new runs in a queue and start them in request order as capacity frees.
- Eval: set the maximum to one and start three runs; assert they execute one at a time in order.
- Traces to: intent section 4, US-C3

**SPEC-039** [EVAL-039] WHILE a run executes THE system SHALL emit ordered events for run start, step start, key resolution, step success, step failure, step skip, artifact creation and run end, each with a sequence number and a time, and deliver each to a subscribed interface within one second.
- Eval: subscribe, run, assert the event kinds, strictly increasing sequence numbers and delivery lag under one second.
- Traces to: intent section 4, US-C3

**SPEC-040** [EVAL-040] WHEN the service restarts THE system SHALL still return every earlier run's record, events and artifacts, and SHALL show any run that was active at shutdown as interrupted.
- Eval: run, restart, fetch the record, events and an artifact; start a run, stop the service mid-run, restart, assert interrupted.
- Traces to: intent section 4, intent section 6, US-C3

**SPEC-041** [EVAL-041] WHEN a run names a saved browser session THE system SHALL start the run with that session's stored sign-in state.
- Eval: store a marker in a named session in one run; assert a second run using that name sees the marker.
- Traces to: intent section 3, US-C4

### 1.5 Selector registry

**SPEC-050** [EVAL-050] THE system SHALL keep one registry of sites, each with a base address and named keys, where every key has an ordered list of alternatives, and SHALL let any page step address an element by key.
- Eval: read the registry; run a step addressed by key.
- Traces to: US-D1

**SPEC-051** [EVAL-051] WHEN the first alternative of a key matches nothing and a later one matches THE system SHALL act on the later one and record the key, the alternative used, its position in the list and that a fallback occurred.
- Eval: run against a practice page variant where only the second alternative exists; assert the recorded fallback.
- Traces to: intent section 5, US-D1

**SPEC-052** [EVAL-052] IF no alternative of a key matches within the step's time limit THEN the system SHALL fail the step with a reason that names the key, every alternative tried and the page address.
- Eval: use a key whose alternatives are all absent; assert the three items appear in the failure.
- Traces to: intent section 6, US-D1

**SPEC-053** [EVAL-053] WHEN a run selects a different profile THE system SHALL resolve site base addresses and keys through that profile and run the unchanged workflow document.
- Eval: run one stored workflow under the practice profile; assert every page address requested is local and the stored document is byte-identical afterwards.
- Traces to: US-D3

**SPEC-054** [EVAL-054] WHEN the operator tests a key against a page address THE system SHALL report the number of matching elements for each alternative.
- Eval: test a key against a practice page; assert per-alternative counts.
- Traces to: US-D2

**SPEC-055** [EVAL-055] WHEN the selector registry is saved THE system SHALL increase its version by one, and every run record SHALL state the registry version and profile it used.
- Eval: save twice; assert the version rose by two; assert a run record carries the version and profile.
- Traces to: US-D1

**SPEC-056** [EVAL-056] THE system SHALL keep, for each alternative of each key, a count of matches and misses and the time of the most recent of each, updated after every run.
- Eval: run twice; assert the counts rose.
- Traces to: US-D2

### 1.6 Artifacts

**SPEC-060** [EVAL-060] WHEN a run ends in any state THE system SHALL have stored a run record, an event log and an artifact index that lists every artifact with its name, kind, size and the step that produced it.
- Eval: after a succeeded run and a failed run, assert the three items exist and the index matches the files.
- Traces to: intent section 5, US-E1

**SPEC-061** [EVAL-061] WHEN the export primitive writes a Markdown document with metadata THE file SHALL begin with a metadata block containing at least: title, creation time, run identifier, workflow identifier, workflow revision, selector profile, selector registry version, generator name, generator version and tags, followed by any fields the step adds.
- Eval: parse the metadata block of an exported file; assert every listed field is present and correct for the run.
- Traces to: US-E2

**SPEC-062** [EVAL-062] WHEN a notes folder is configured and an export step targets it THE system SHALL write the file there as well, and IF a file of that name exists THEN the system SHALL write under a new name and leave the existing file unchanged.
- Eval: export twice with the same name; assert two files and the first unchanged.
- Traces to: intent section 6, US-E2

**SPEC-063** [EVAL-063] THE interface SHALL show, for any run, its artifacts with a rendered view of Markdown documents and their metadata, and SHALL let the operator download each artifact.
- Eval: open a finished run; assert the rendered document, the metadata fields and a working download.
- Traces to: US-E1

### 1.7 Reference workflows

**SPEC-070** [EVAL-070] THE product SHALL include a video transcript analysis workflow and a deep research workflow whose plans contain only registry primitives, and no registry primitive or executor path SHALL be named after or specific to a site or to either workflow.
- Eval: compile both; assert every plan entry is a registry primitive; search the registry and executor for site names and assert none.
- Traces to: intent section 3

**SPEC-071** [EVAL-071] WHEN the video transcript analysis workflow runs under the practice profile with a video address THE system SHALL produce a transcript artifact containing the practice transcript text and an analysis artifact whose text was produced from that transcript.
- Eval: run; assert the transcript artifact contains known transcript sentences and the analysis artifact contains a digest derived from them.
- Traces to: US-F1

**SPEC-072** [EVAL-072] WHEN the deep research workflow runs under the practice profile with a topic THE system SHALL enable research mode, submit the topic, confirm the research plan, wait until the report is complete, capture the report and export it as a Markdown document with metadata.
- Eval: run; assert the event order matches those stages and the exported document contains the topic and the completed report.
- Traces to: US-F2

**SPEC-073** [EVAL-073] WHEN an operator assembles either reference workflow from an empty canvas using only the assembler's controls THE saved workflow SHALL compile to the same primitive sequence as the included one and run to the same artifact kinds.
- Eval: drive the assembler through its interface to build each workflow; compare plans; run and compare artifact kinds.
- Traces to: intent section 5, US-F1, US-F2

**SPEC-074** [EVAL-074] WHEN the chained workflow runs under the practice profile THE system SHALL derive follow-up questions from the transcript analysis, run deep research once per question up to the configured maximum, and export one combined document.
- Eval: run with a maximum of two; assert two research passes and one combined document containing both.
- Traces to: US-F3

### 1.8 Interface

**SPEC-080** [EVAL-080] THE assembler SHALL let the operator add a primitive or group from a catalogue, connect two nodes, remove a node or edge, and see the current validation issues, without leaving the screen.
- Eval: perform each operation through the interface; assert the saved document reflects it.
- Traces to: US-A1

**SPEC-081** [EVAL-081] WHEN a node is selected THE inspector SHALL present one labelled control for every parameter the registry declares for that primitive or group, and no control the registry does not declare.
- Eval: for every registry primitive, select a node of that kind; compare control names with registry parameter names.
- Traces to: US-A2, intent section 2

**SPEC-082** [EVAL-082] Every button and link in the interface SHALL, WHEN activated, change visible state, navigate, or issue a request to the service.
- Eval: activate every button and link on every screen; assert one of the three effects for each.
- Traces to: intent section 5, US-G1

**SPEC-083** [EVAL-083] WHILE a run started from the assembler executes THE canvas SHALL show each node as waiting, running, succeeded, failed or skipped, using both a text label and a colour.
- Eval: run from the assembler; assert node states change in step with events and each has a text label.
- Traces to: US-C3

**SPEC-084** [EVAL-084] THE assembler SHALL offer every build operation (add, select, connect, reorder, configure, remove, save, run) through the keyboard, including an ordered outline of the workflow as an alternative to the canvas.
- Eval: build and run a three-step workflow using only the keyboard.
- Traces to: US-G2

**SPEC-085** [EVAL-085] WHEN a run fails on an unmatched key THE run view SHALL show the key, the alternatives tried and a link that opens that key in the selector screen.
- Eval: fail a run on a key; follow the link; assert the key is opened.
- Traces to: intent section 5, US-C3

**SPEC-086** [EVAL-086] THE overview screen SHALL show the stored workflows, the most recent runs with their states, and the current queue, each taken from stored records.
- Eval: create a workflow and a run; assert both appear; assert an empty store shows empty states and no numbers.
- Traces to: intent section 5, US-G1

**SPEC-087** [EVAL-087] THE interface SHALL meet a contrast ratio of at least 4.5 to 1 for body text in both themes, show a visible focus indicator on every focusable control, and disable non-essential motion when the operator's system requests reduced motion.
- Eval: measure contrast of text tokens against their surfaces; tab through each screen; toggle the reduced-motion setting.
- Traces to: US-G2

**SPEC-088** [EVAL-088] WHEN the operator presses the command shortcut THE interface SHALL open a searchable list of screens, workflows and actions and execute the chosen entry.
- Eval: open it, type part of a workflow name, choose it, assert navigation.
- Traces to: US-G2

**SPEC-089** [EVAL-089] WHILE a workflow of fifty nodes is open THE assembler SHALL reflect a node selection or move within 100 milliseconds.
- Eval: load a fifty-node fixture; measure selection and move latency.
- Traces to: intent section 4, US-G2

### 1.9 Browser extension

**SPEC-090** [EVAL-090] WHEN the operator opens the extension on a page THE extension SHALL list the stored workflows that accept a page address, a selection or clipboard text, and WHEN one is chosen SHALL start a run with that input and show the run's address.
- Eval: with the service running, request the list and trigger a run through the same requests the extension issues; assert a run is created with the supplied input.
- Traces to: US-G3

**SPEC-091** [EVAL-091] WHEN the operator picks an element on a page with the extension THE extension SHALL produce at least two alternative selectors for it and save them under a site and key name the operator supplies.
- Eval: run the selector generator on a fixture element; assert two or more alternatives that each match the element; assert the save request stores the key.
- Traces to: US-G3

### 1.10 Safety

**SPEC-095** [EVAL-095] THE system SHALL NOT write the value of any credential to a workflow document, a run record, an event or an artifact.
- Eval: run a model step with a marked credential; search all stored output for the marker; assert absent.
- Traces to: intent section 3, US-G4

**SPEC-096** [EVAL-096] THE service SHALL accept connections only from the local machine unless the operator sets an explicit option.
- Eval: assert the default listening address is the loopback address.
- Traces to: intent section 3, US-G4

**SPEC-097** [EVAL-097] IF an export file name or folder resolves outside the run's artifact area or the configured notes folder THEN the system SHALL fail the step and write nothing.
- Eval: export with a parent-directory path; assert failure and no file.
- Traces to: US-G4

**SPEC-098** [EVAL-098] THE condition and template expressions SHALL have no means to call functions outside a fixed list, assign values or loop, and SHALL fail any expression nested deeper than 64 levels.
- Eval: submit a function call outside the list, an assignment and a deeply nested expression; assert each is rejected.
- Traces to: intent section 3, US-G4

## 2. Acceptance scenarios

**Scenario 1: assemble and run (happy path).** Given an empty canvas, when the operator adds open, click, wait, extract and export steps, connects them, fills their forms and runs under the practice profile, then the run succeeds and the exported document contains the extracted text. Bound to EVAL-030, EVAL-031, EVAL-060, EVAL-061, EVAL-080, EVAL-081.

**Scenario 2: page drift.** Given a key whose first alternative no longer matches, when a workflow using it runs, then the step succeeds through the second alternative and the run view shows that a fallback was used. Bound to EVAL-051, EVAL-056.

**Scenario 3: element gone.** Given a key with no matching alternative, when the workflow runs, then the run fails naming the key and offers a link to the selector screen. Bound to EVAL-052, EVAL-085, EVAL-033.

**Scenario 4: barrier.** Given a page that presents a challenge, when a step opens it, then the run fails as blocked with the barrier kind. Bound to EVAL-037.

**Scenario 5: group reuse.** Given three steps that submit a prompt, when the operator converts them into a group and uses that group in a second workflow, then both workflows run and their records attribute the inner steps to the group. Bound to EVAL-020, EVAL-021, EVAL-022.

**Scenario 6: reference workflows from scratch.** Given an empty canvas, when the operator assembles each reference workflow through the assembler and runs it under the practice profile, then the artifacts match those of the included workflows. Bound to EVAL-071, EVAL-072, EVAL-073.

**Scenario 7: invalid document.** Given a workflow with an incompatible connection and a missing required parameter, when it is saved or run, then both problems are listed with locations and no run starts. Bound to EVAL-010, EVAL-011, EVAL-012.

**Scenario 8: cancel and restart.** Given a long run, when the operator cancels, then it is recorded as cancelled; and given a restart, then earlier runs remain readable. Bound to EVAL-035, EVAL-040.

**Scenario 9: boundary, no scripts.** Given the registry, then no primitive executes operator-supplied program text. Bound to EVAL-070, EVAL-098.

## 3. Eval index

Evaluations are stored outside the build tree at the operator's evaluation store for this project. Isolation from the implementing session is not established for this build (see the substrate file).

| EVAL-ID | Bound clause | EVAL-ID | Bound clause | EVAL-ID | Bound clause |
|---------|--------------|---------|--------------|---------|--------------|
| EVAL-001 | SPEC-001 | EVAL-025 | SPEC-025 | EVAL-060 | SPEC-060 |
| EVAL-002 | SPEC-002 | EVAL-030 | SPEC-030 | EVAL-061 | SPEC-061 |
| EVAL-003 | SPEC-003 | EVAL-031 | SPEC-031 | EVAL-062 | SPEC-062 |
| EVAL-004 | SPEC-004 | EVAL-032 | SPEC-032 | EVAL-063 | SPEC-063 |
| EVAL-005 | SPEC-005 | EVAL-033 | SPEC-033 | EVAL-070 | SPEC-070 |
| EVAL-006 | SPEC-006 | EVAL-034 | SPEC-034 | EVAL-071 | SPEC-071 |
| EVAL-010 | SPEC-010 | EVAL-035 | SPEC-035 | EVAL-072 | SPEC-072 |
| EVAL-011 | SPEC-011 | EVAL-036 | SPEC-036 | EVAL-073 | SPEC-073 |
| EVAL-012 | SPEC-012 | EVAL-037 | SPEC-037 | EVAL-074 | SPEC-074 |
| EVAL-013 | SPEC-013 | EVAL-038 | SPEC-038 | EVAL-080 | SPEC-080 |
| EVAL-014 | SPEC-014 | EVAL-039 | SPEC-039 | EVAL-081 | SPEC-081 |
| EVAL-015 | SPEC-015 | EVAL-040 | SPEC-040 | EVAL-082 | SPEC-082 |
| EVAL-016 | SPEC-016 | EVAL-041 | SPEC-041 | EVAL-083 | SPEC-083 |
| EVAL-020 | SPEC-020 | EVAL-050 | SPEC-050 | EVAL-084 | SPEC-084 |
| EVAL-021 | SPEC-021 | EVAL-051 | SPEC-051 | EVAL-085 | SPEC-085 |
| EVAL-022 | SPEC-022 | EVAL-052 | SPEC-052 | EVAL-086 | SPEC-086 |
| EVAL-023 | SPEC-023 | EVAL-053 | SPEC-053 | EVAL-087 | SPEC-087 |
| EVAL-024 | SPEC-024 | EVAL-054 | SPEC-054 | EVAL-088 | SPEC-088 |
| EVAL-089 | SPEC-089 | EVAL-055 | SPEC-055 | EVAL-090 | SPEC-090 |
| EVAL-091 | SPEC-091 | EVAL-056 | SPEC-056 | EVAL-095 | SPEC-095 |
| EVAL-096 | SPEC-096 | EVAL-097 | SPEC-097 | EVAL-098 | SPEC-098 |
