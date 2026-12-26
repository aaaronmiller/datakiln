---
date: 2026-12-17 12:00:00 UTC
ver: 2.0.0
author: Claude Code (for aaaronmiller)
model: claude-code
tags: [datakiln, readme, workflow-automation, browser-automation, svelte, hono, bun]
---
# DataKiln

DataKiln is a local workbench for linking page actions (open, click, fill, wait, extract) and data steps into saved workflows that replay on demand. A model is involved only where a workflow contains a step that calls one. What the assembler saves is exactly what the executor runs, because both read one schema.

![The assembler: catalogue, canvas and inspector](docs/screenshots/assembler-canvas.jpg)

## The idea in three words

| Unit | What it is | Where it lives |
|------|------------|----------------|
| **Atom** | One primitive action with typed inputs, outputs and parameters. 34 exist, in five families: page, data, flow, model, output. | `packages/schema/src/atoms.ts` (the registry) and `packages/executor/src/handlers` (one handler each) |
| **Molecule** | A saved, linear sequence of atoms with declared parameters and named outputs. Used as one step. | `library/molecules/*.json`, editable in the workbench |
| **Substance** | A workflow: a graph of atom and molecule steps with inputs and settings. | `library/workflows/*.json`, editable in the workbench |

The interface components follow the same layering (`apps/web/src/lib/components/atoms`, `molecules`, `organisms`).

![The library lists every primitive as an element, grouped by family](docs/screenshots/library.jpg)

The two reference workflows from the original design, video transcript analysis and Gemini Deep Research, ship as ordinary documents built from these primitives. No page behaviour for YouTube or Gemini is written into the executor: the selectors, the sequences and the workflows are all data. The test suite rebuilds each of them from an empty canvas through the interface and checks that the result compiles to the same plan and runs.

## Quick start

Requires [Bun](https://bun.sh) 1.4 or later (built and tested with 1.4.4).

```bash
bun install
```

```bash
bun run browsers
```

```bash
bun run build
```

```bash
bun run start
```

Open <http://127.0.0.1:4777>. The service listens on the local machine only.

On Windows with WSL you can have an icon instead. Run this once inside WSL:

```bash
./scripts/windows-shortcut.sh
```

It puts **DataKiln** on the desktop and in the Start menu. To put it on the taskbar, press Start, type DataKiln, right-click it and choose **Pin to taskbar**. The icon starts the service in a minimised window, installing and rebuilding first if the code has changed, and opens the workbench in your browser; closing that window stops it. If it is already running, the icon just opens the workbench. A service started this way listens to this machine only and is given no model API keys, although a model step pointed at a server of yours that needs no key would still reach it. Use `bun run start` when you want model steps that need a key.

To try a run without any account or key, open **Video transcript analysis**, press **Run**, choose the selector profile **practice** and the model provider **practice**. The run drives a real browser against practice pages that the service itself serves, and writes two Markdown files.

The workbench has a dark theme (kiln) and a light one (bisque); the switch is at the foot of the navigation rail.

![The same assembler in the light theme](docs/screenshots/assembler-bisque.jpg)

## What is in the box

| Path | Purpose |
|------|---------|
| `packages/schema` | The single contract: atom registry, document types, validation, the expression language, and the compiler that turns a workflow into an execution plan. No dependencies. |
| `packages/executor` | Runs a plan: one handler per atom, a shared browser page per run, selector resolution with ordered fallbacks, retries, artifacts and a run event log. |
| `apps/server` | Hono service: document storage as plain files, run queue, selector lab, browser sessions, practice pages, and the built workbench. |
| `apps/web` | SvelteKit workbench: overview, workflow list, assembler (canvas and script views), library, run monitor, selector lab, settings. |
| `apps/extension` | Chrome extension: start a workflow with the current page, and pick page elements into the selector registry. |
| `library` | The included molecules, workflows and selector registry. Copied into `data/` on first start; `data/` is the working copy. |
| `specs/001-datakiln-workbench` | Intent, specification (SPEC-001 to SPEC-098), plan, tasks, ledger and traceability. |
| `docs/GUIDE.md` | How to use the workbench. |
| `docs/AUDIT.md` | Why the earlier implementation was replaced, with evidence. |
| `docs/legacy` | Every original design document, preserved. |

## Running on live sites

- **Selectors** are data. Each site has keys (`@youtube.transcript_segments`) with ordered alternatives. When a site changes, repair the key in the selector lab; no workflow changes.
- **Signed-in sites** use a named browser session. In Settings, open a sign-in window, sign in by hand once, and save. The Gemini workflows use the session named `google`.
- **Model steps** read keys from the environment of the service: `GEMINI_API_KEY` (or `GOOGLE_API_KEY`), `ANTHROPIC_API_KEY`, or `DATAKILN_OPENAI_API_KEY` with `DATAKILN_OPENAI_BASE_URL` for any compatible endpoint. Keys are never written to a document, a run record or an artifact.
- **Blocked pages** (sign-in walls, challenges, consent screens that cannot be declined) are detected and reported as such. DataKiln does not try to evade them.

The selector values for the two live sites were carried over from the legacy audit of the real pages. They have not been re-verified against the live sites from the environment this version was built in, where both hosts were unreachable. Expect to repair a key or two in the selector lab on first use; the run monitor names the key that failed and links to the lab.

## Configuration

| Variable | Default | Meaning |
|----------|---------|---------|
| `DATAKILN_PORT` | `4777` | Port to listen on. |
| `DATAKILN_HOST` | `127.0.0.1` | Address to listen on. Anything other than a loopback address must be set on purpose and is reported at start. |
| `DATAKILN_DATA` | `./data` | Working copy of documents, runs, sessions and settings. |
| `DATAKILN_LIBRARY` | `./library` | The included examples. |

Everything else (notes folder, concurrency, time limits, default selector profile, visible or hidden browser) is in Settings.

## Development

```bash
bun run dev
```

```bash
bun run typecheck
```

```bash
bun run test
```

```bash
bun run test:e2e
```

`bun run test` covers the schema, the executor and the service API, including full runs of the reference workflows against the practice pages. `bun run test:e2e` drives the built workbench and the extension in Chromium: it assembles every included document from nothing, runs them, and checks keyboard use, contrast, focus and the absence of dead controls.

## Licence

See `LICENSE`.
