# DataKiln

[![CI](https://github.com/aaaronmiller/datakiln/actions/workflows/ci.yml/badge.svg)](https://github.com/aaaronmiller/datakiln/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

**DataKiln is an app that runs on your own computer and does your repetitive web browser chores for you.** You build a chore from small steps (open this page, click that, read this text, save it) in a visual editor called the workbench, which opens in your web browser, and run it again whenever you like. DataKiln carries out the steps in a browser of its own, not the one you use every day.

For example, the included **Video transcript analysis** workflow takes a video link and gives you two Markdown files: the full transcript, and a language model's analysis of it. To get them it opens the page, opens the transcript panel and reads every line, as you would.

![A workflow on the DataKiln canvas](docs/screenshots/assembler-canvas.jpg)

*Each box is one step. The large box at the top is a saved group of steps that reads a video's transcript.*

DataKiln is a tool for one person on their own machine. You assemble the steps yourself; it does not record your clicks. Installing it takes a terminal. Running a workflow takes no programming, and building one is easier if you know some HTML and CSS.

**Status:** version 2.0. All included workflows run on the built-in practice pages. *Video transcript analysis* also read real transcripts from YouTube on 26 December 2026. The Gemini workflows are untested on the live site, and Google refused a sign-in from DataKiln's browser when tried.

[Why use it](#why-use-it) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Usage](#usage) · [Configuration](#configuration) · [Development](#development)

## Why use it

Use it for any chore made of opening pages, clicking, typing, reading text and saving the result: keeping a page's text as a note, sending the same prompt to a chat site, filling in a routine form.

- **Page steps use no API credits.** DataKiln uses websites through their ordinary pages, as a visitor would. Where you save a sign-in, your account's usual limits apply. Only *Ask model* steps call a paid API.
- **The same steps every time.** A run follows the steps you saved. No AI decides where to click. A model is called only where you add an *Ask model* step.
- **When a site changes, you fix one thing.** Workflows refer to page elements by name (`@youtube.video_title`). Repair the name once and every workflow that uses it works again.
- **You can see what happened.** Each run keeps a record of every step, its timing and the files it wrote. A failed step says what it looked for and on which page.
- **Results are yours.** Workflows, runs, sign-ins and results are plain files on your computer. Saved notes are Markdown with a header recording which run and workflow made them, and can also be copied into a notes folder such as an Obsidian vault.

### When not to use it

- You want an AI agent that works out the steps for itself.
- The site turns automated browsers away, by asking for a challenge on each visit or refusing the sign-in, as Google did when tried. DataKiln does not try to get around either.
- You need a hosted service shared by several people. There are no user accounts.
- You need built-in scheduling. There is none, though cron can start runs through the API.
- You want no upkeep. When a site is redesigned, a selector will need repairing.

## How it works

You build with three sizes of piece:

| Piece | What it is | In the example above |
|---|---|---|
| **Atom** | One primitive step, such as Click, Extract or Export file. There are 34, covering pages, data, flow control, models and output. | Save the transcript, write the prompt, ask the model, save the analysis |
| **Molecule** | A saved sequence of atoms that you use as one step. | *Read a video transcript*, 11 atoms |
| **Workflow** | Molecules and atoms wired together, plus the inputs a run asks for. | *Video transcript analysis* |

Each step hands its result to the next, and any field can refer to an input or an earlier result, as in `{{inputs.url}}`.

A step that touches a page has to say which button or title it means. That description is a *selector*. DataKiln keeps selectors in one registry under names like `@youtube.video_title`, each with fallbacks, so workflows never hold page details.

When you press **Run**:

1. The workflow is checked and turned into an ordered list of steps. Problems are reported before a browser opens.
2. One browser page is opened for the run, hidden unless you change that in Settings, with a saved sign-in if you chose one.
3. Steps run one at a time, each passing its output on. Where an element has several known selectors, they are tried in order.
4. Files and a record of every step are written under `data/runs/`.

## Quick start

You need git, [Bun](https://bun.sh) 1.4 or later, and about 700 MB of disk for the Chromium browser it drives. An older Bun stops at `bun install` with `Unknown lockfile version`; `bun upgrade` fixes that. CI runs on Ubuntu, and DataKiln is also used on Windows through WSL2. macOS and native Windows are untested.

```bash
git clone https://github.com/aaaronmiller/datakiln.git
cd datakiln
bun install          # packages
bun run browsers     # the Chromium that DataKiln drives
bun run build        # the screens you see
bun run start
```

Then open <http://127.0.0.1:4777>. Ctrl+C in the terminal stops it, and next time `bun run start` is enough.

If the browser will not start on Linux, it is usually missing system libraries. This installs them and asks for your password:

```bash
(cd packages/executor && bunx playwright install --with-deps chromium)
```

If port 4777 is taken, start with `DATAKILN_PORT=4800 bun run start` and open that port instead.

To update, run `git pull`, `bun install` and `bun run build`, then start it again. Updates leave everything in `data/` as it is, so your copies of the included workflows and selectors do not change. To take a newer version of one, delete your copy (your edits to it go with it) and press **Restore examples** in Settings. The selectors are the file `data/selectors.json`.

To remove DataKiln, delete the project folder, which also deletes your workflows and results in `data/`. The downloaded browser stays in `~/.cache/ms-playwright`, which other Playwright tools share.

### Try it without any account

1. On **Workflows**, open **Video transcript analysis** and press **Run**. A box asks for the run's settings.
2. In **Video address**, enter any YouTube link, such as `https://youtu.be/aqz-KE-bpKQ`.
3. Set **Model provider** to **practice**.
4. Under **Where page steps act**, choose **Practice pages**.
5. Press **Start run**.

A real browser works through stand-in pages that DataKiln serves itself, and writes two Markdown files within seconds. Nothing leaves your computer.

Then run it again with **Where page steps act** set to **Live sites**, still on the **practice** model. This time the transcript is the video's own, read from YouTube. The analysis is still a placeholder until you [add a model key](#configuration).

![A finished run: each step with its timing, and the files it wrote](docs/screenshots/run.jpg)

### Start it from the Windows taskbar (WSL)

After the steps above have worked once, run this in the project folder inside WSL:

```bash
./scripts/windows-shortcut.sh
```

It puts **DataKiln** on the desktop and in the Start menu. To put it on the taskbar, press Start, type DataKiln, right-click it and choose **Pin to taskbar**. The icon starts the service in a minimised window, installing and rebuilding first if the code has changed, and opens the workbench in your browser. Closing that window stops it. If it is already running, the icon just opens the workbench.

The icon starts DataKiln without any model API keys. To run an *Ask model* step that needs one, start with `bun run start` instead.

## Usage

### The included workflows

| Workflow | You give it | You get | On live sites it needs |
|---|---|---|---|
| Video transcript analysis | a video link | the transcript and an analysis | an API key from a model provider |
| Deep research report | a topic | a research report | a Gemini sign-in |
| Transcript to research digest | a video link | research on the questions the video raises | an API key and a Gemini sign-in |

The two that need a Gemini sign-in use the Gemini website. Because Google refused that sign-in from DataKiln's browser, they may only work for you on the practice pages.

### On live sites

Choose **Live sites** in the run dialog, then:

- **Sign in where the site allows it.** DataKiln's browser starts with none of your sign-ins. In Settings, under Browser sessions, open a sign-in window, sign in by hand, then press **Save and close**. The Gemini workflows expect a session named `google`. DataKiln never types your password.
- **Guard the `data` folder.** A saved sign-in is a browser profile under `data/sessions/`, and your system's password keyring does not protect it. Anyone who can copy it may be able to use your sign-in.
- **Add a model provider's API key** if the workflow has an *Ask model* step. See [Configuration](#configuration).
- **Repair selectors when a site changes.** A failed run names the element and links to the Selectors screen, where you test alternatives against the page.
- **Check the site's terms** before you automate it.

### Build your own

This one saves the text of any web page as a note:

1. On **Workflows**, press **New workflow**.
2. In the panel on the right, press **Add input** and set **Identifier** to `url`.
3. From the catalogue on the left, click **Open address** and set **Address** to `{{inputs.url}}`.
4. Click **Extract** and set **Element** to `body`.
5. Click **Export file** and set **File name** to `page`. Each new step connects itself to the one before.
6. Press **Save**, then **Run**. Enter an address such as `https://example.com` and press **Start run**.

To reuse a sequence of steps elsewhere, save it as a molecule in **Library**. The [guide](docs/GUIDE.md) walks through each screen.

### From the page you are on

The Chrome extension starts a workflow with the current page, and lets you click an element to save it as a selector. With DataKiln running, open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose the `apps/extension` folder.

### From a file or a script

A workflow is a JSON document. Here are the same three steps as a file; save it as `page-text.json`:

```json
{
  "schema": "datakiln.workflow/v1",
  "id": "page-text",
  "name": "Save the text of a page",
  "inputs": [{ "name": "url", "kind": "url", "required": true }],
  "nodes": [
    { "id": "open", "kind": "atom", "ref": "page.goto", "params": { "url": "{{inputs.url}}" } },
    { "id": "read", "kind": "atom", "ref": "page.extract", "params": { "target": "body", "what": "text" } },
    { "id": "save", "kind": "atom", "ref": "io.export", "params": { "name": "page", "content": "{{steps.read.value}}" } }
  ],
  "edges": [
    { "id": "e1", "from": { "node": "open", "port": "url" }, "to": { "node": "read", "port": "in" } },
    { "id": "e2", "from": { "node": "read", "port": "value" }, "to": { "node": "save", "port": "in" } }
  ]
}
```

With the service running, store it and run it:

```bash
curl -X POST http://127.0.0.1:4777/api/v1/workflows/import \
  -H 'Content-Type: application/json' -d @page-text.json

curl -X POST http://127.0.0.1:4777/api/v1/runs \
  -H 'Content-Type: application/json' \
  -d '{"workflow_id":"page-text","inputs":{"url":"https://example.com"}}'
```

The reply holds the run's id and a link to watch it. Its files are listed at `/api/v1/runs/<id>/artifacts`, and `page.md` begins like this:

```markdown
---
title: "page"
created: "2026-12-26T15:56:25.418Z"
run_id: "run_my4lqjvd_6p9oia"
workflow_id: "page-text"
workflow_name: "Save the text of a page"
...
---

This domain is for use in documentation examples without needing permission. ...
```

Anything that can send an HTTP request, cron included, can start a run this way.

## Configuration

Set these in the environment of `bun run start`.

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` or `GOOGLE_API_KEY` | | Key for the `gemini` provider. |
| `ANTHROPIC_API_KEY` | | Key for the `anthropic` provider. |
| `DATAKILN_OPENAI_API_KEY`, `DATAKILN_OPENAI_BASE_URL` | | Key and address for any OpenAI-compatible endpoint. |
| `DATAKILN_GEMINI_MODEL`, `DATAKILN_ANTHROPIC_MODEL`, `DATAKILN_OPENAI_MODEL` | `gemini-3.8-flash`, `claude-opus-5-5`, none | The model a step uses when it names none. |
| `DATAKILN_SECRET_<NAME>` | | A credential of yours. A workflow reads `DATAKILN_SECRET_TOKEN` as `{{secrets.TOKEN}}`. |
| `DATAKILN_PORT` | `4777` | Port to listen on. |
| `DATAKILN_HOST` | `127.0.0.1` | Address to listen on. The service has no sign-in, so anyone who can reach it can run workflows. |
| `DATAKILN_DATA` | `./data` | Your documents, runs, sign-ins and settings. |
| `DATAKILN_LIBRARY` | `./library` | The included examples. |

Keys are never written to a workflow, a run record or a saved file. Notes folder, concurrency, time limits, default selector profile and a visible or hidden browser are set on the Settings screen.

## Project layout

A Bun monorepo in TypeScript.

| Path | Contents |
|---|---|
| `packages/schema` | The shared contract: atom registry, document types, validation, expressions and the compiler. No dependencies. |
| `packages/executor` | Runs a compiled plan with Playwright: one handler per atom, selector fallbacks, retries, files and an event log. |
| `apps/server` | Hono service: file storage, run queue, HTTP API under `/api/v1`, selector testing, sign-in sessions and practice pages. |
| `apps/web` | SvelteKit workbench. |
| `apps/extension` | Chrome extension (Manifest V3). |
| `library` | Included workflows, molecules and selectors, copied into `data/` on first start. |

## Development

```bash
bun run dev        # service and workbench with reload; open http://localhost:5173
bun run typecheck
bun run test       # schema, executor and service
bun run build      # needed before the end-to-end tests
bun run test:e2e   # the built workbench and extension in Chromium
```

## Documentation and help

- [Guide](docs/GUIDE.md): every screen, step by step.
- [Specification](specs/001-datakiln-workbench): intent, requirements and traceability.
- [Issues](https://github.com/aaaronmiller/datakiln/issues): questions and bugs.

## Licence

[MIT](LICENSE)
