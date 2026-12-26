---
date: 2026-12-17 12:00:00 UTC
ver: 1.0.0
author: Claude Code (for aaaronmiller)
model: claude-code
tags: [datakiln, guide, workflows, molecules, selectors, runs, extension]
---
# DataKiln Guide

This guide covers the whole workbench: building a workflow, saving a reusable molecule, running, repairing selectors, signing in to sites, and the browser extension. Start the service first (`bun run start`) and open <http://127.0.0.1:4777>.

![The overview: stored workflows, recent runs and the queue](screenshots/overview.jpg)

## 1. The vocabulary

- **Atom.** One primitive step. Each has a two-letter symbol, a colour for what it does, typed input and output ports, and parameters. The Library screen lists all 34, grouped by family.
- **Molecule.** A saved sequence of atoms that behaves as one step, for example *Read a video transcript*. It declares parameters (what the caller supplies) and outputs (what it hands back).
- **Workflow.** A graph of atom and molecule steps, with declared inputs (what a run asks for) and settings (which selector profile and browser session to use).
- **Selector key.** A name such as `@youtube.transcript_segments` that stands for an ordered list of alternative selectors. Steps refer to keys, so a site change is repaired in one place.
- **Profile.** A set of site address overrides. The included `practice` profile points the example sites at practice pages served by DataKiln itself, so a workflow can be built and run with no account.
- **Run.** One execution of a workflow. It keeps its plan, a step-by-step record, an event log and the files it wrote.

| Family | Atoms |
|--------|-------|
| Page | Open address, Click, Fill, Press key, Wait for, Extract, Copy via control, Choose option, Hover, Scroll, Attach file, Capture image, Assert |
| Data | Value, Template, Match pattern, Replace, Tidy text, Split, Join, Parse structured text, To text, Compute, Filter list, Merge, Markup to Markdown |
| Flow | Branch, Repeat, Pause, Stop with error |
| Model | Ask model |
| Output | Export file, Web request, Log |

A step's colour says what it does, which is not always its family.

| Colour | Atoms |
|--------|-------|
| Open (blue) | Open address, Web request |
| Act (orange) | Click, Fill, Press key, Choose option, Hover, Scroll, Attach file |
| Wait (grey) | Wait for, Pause |
| Read (teal) | Extract, Copy via control, Capture image |
| Control (yellow) | Assert, Branch, Repeat, Stop with error |
| Reshape (violet) | every Data atom |
| Ask AI (pink) | Ask model |
| Save (green) | Export file, Log |

## 2. Build a workflow

![The script view lists the same workflow in run order](screenshots/assembler-script.jpg)

1. On **Workflows**, press **New workflow**. The assembler opens with an empty canvas.
2. Add steps from the catalogue on the left. Click one, drag it onto the canvas, or press `/`, type part of its name and press Enter.
3. Connect steps by dragging from an output port (right edge) to an input port (left edge). The main output of a step feeds the next step's `{{input}}`.
4. Select a step to edit it in the inspector on the right. The controls shown are exactly the parameters the registry declares for that atom, so nothing can be set that the executor does not read.
5. With no step selected, the right-hand panel shows the workflow itself. Declare its **inputs** there and choose a default selector profile and browser session.
6. Watch the drawer at the bottom. **Issues** lists anything that would stop a run, each with a link to the step. **Plan** shows the exact order the executor will follow.
7. Press **Save** (`Ctrl+S`), then **Run** (`Ctrl+Enter`).

### The canvas

Steps read left to right and carry on to a new row when the next one does not fit, so a long workflow needs no sideways scrolling. The rows re-arrange when the window or the panels change size. A wire that leaves its row is marked with a down arrow.

A molecule is shown open, with the steps it runs inside it. The arrow button on its header closes and reopens it, and the choice is remembered for that workflow. During a run each inner step shows its own state. Output port names appear when you point at or select a step.

Wrapping only changes how the workflow is drawn. To arrange steps yourself, turn off **Wrap steps to the window** at the bottom left of the canvas: steps can then be dragged, and **Tidy the layout** sets them out again in columns. Those positions are saved with the workflow.

The **Canvas** and **Script** buttons switch between the graph and an ordered outline of the same document. Both edit the same thing. The script view is the quicker one for linear work and is fully usable from the keyboard.

### Referring to values

Any text parameter can contain references in double braces.

| Reference | Meaning |
|-----------|---------|
| `{{input}}` | What arrived on the step's main input. |
| `{{inputs.url}}` | A workflow input, by name. |
| `{{steps.transcript.title}}` | A named output of an earlier step, by step identifier. |
| `{{params.url}}` | Inside a molecule: a parameter of the molecule. |
| `{{run.id}}`, `{{run.date}}`, `{{run.time}}` | Facts about the current run. |

The `{}` button beside a field lists every reference that is valid at that point. The `fx` button turns a number, switch or list control into a computed one that accepts a reference.

Filters shape a value: `{{steps.transcript.title | slug(60)}}`. Available filters: `json`, `text`, `trim`, `lower`, `upper`, `slug`, `urlencode`, `first`, `last`, `join`, `lines`, `length`, `number`, `default`, `truncate`.

Conditions (Branch, Assert, Filter list, Compute) use a small expression language with comparison, arithmetic, `and`, `or`, `not` and a fixed list of functions. It cannot assign, loop or call anything else.

### Keyboard

| Keys | Action |
|------|--------|
| `Ctrl+K` | Command palette: go to a screen, open a workflow, act on the current one. |
| `/` | Find a step in the catalogue. Enter adds the best match. |
| `Ctrl+S`, `Ctrl+Enter` | Save, run. |
| `Ctrl+Z`, `Ctrl+Shift+Z` | Undo, redo. |
| `Ctrl+D`, `Delete` | Duplicate, remove the selection. |
| `[`, `]` | Select the previous or next step in run order. |
| Arrow keys on a step | With wrapping on, go to the neighbouring step or row. With it off, move the step (hold Shift for larger moves). |
| `Alt+Up`, `Alt+Down` in the script view | Move a step earlier or later. |

On macOS use `Cmd` in place of `Ctrl`.

## 3. Save a molecule

![A molecule is a linear sequence with declared parameters and outputs](screenshots/molecule.jpg)

When a sequence of page steps does one job on one site, save it as a molecule so workflows can use it as a single step.

1. On **Library**, press **New molecule**.
2. Add steps in order. Each step receives the previous step's main output.
3. Declare **parameters** for anything the caller should supply and use them as `{{params.name}}`.
4. Declare **outputs** by naming a step's output, for example `title` from the *Read the title* step.
5. A step can have a **condition** (run only when it holds) and can take its input from an earlier named step instead of the previous one.
6. Press **Try it** to run the molecule by itself, then save.

The molecule appears at the top of the assembler's catalogue. The Library shows which workflows use it. Editing a molecule changes every workflow that uses it from its next run.

## 4. Run and read the result

![The run monitor: every step, its timing, and the files written](screenshots/run.jpg)

The run dialog asks for the workflow's inputs, the selector profile and the browser session. An empty session means a fresh browser with no sign-in.

The run monitor updates as steps finish. Each step shows its state in words as well as colour, how long it took and how many attempts it needed. Files written by Export steps are listed with a reader for Markdown, JSON and text. Every exported Markdown file starts with a metadata block naming the run, the workflow revision, the selector profile and the source address.

When a step fails because no alternative of a selector key matched, the monitor names the key, lists what was tried, and links to that key in the selector lab with the page address filled in.

Runs that share a browser session wait for one another. Other runs proceed side by side up to the limit in Settings.

## 5. Repair a selector

![The selector lab](screenshots/selectors.jpg)

Open **Selectors**, choose the site and key, and enter the address of a page where the element should exist. **Test** opens that page in a browser and reports, for each alternative, how many elements matched and how many of those were visible. Reorder, edit or add alternatives and save. The lab also shows how often each alternative has matched in real runs, which tells you which ones have gone stale.

## 6. Sign in to a site

Workflows that need an account (the Gemini examples) use a named browser session.

1. Open **Settings**, section **Browser sessions**.
2. Enter a session name (`google` for the included examples) and the address to open.
3. Press **Open a window to sign in**. A visible browser window opens. Sign in by hand.
4. Press **Save and close**. The session is stored under `data/sessions` on this machine.

DataKiln never handles the password. If a site later asks for a sign-in again, a run reports a blocked page and you repeat these steps.

Some sites refuse to sign in an automated browser. Google did when tried on 23 December 2026, so the Gemini examples may only run on the practice pages. A saved session is not protected by your system's password keyring, so keep the `data` folder private.

## 7. Model steps

**Ask model** sends a prompt to a provider through its interface and returns the answer. Providers:

| Provider | Key read from the service's environment |
|----------|------------------------------------------|
| `gemini` | `GEMINI_API_KEY` or `GOOGLE_API_KEY` |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `openai_compatible` | `DATAKILN_OPENAI_API_KEY` and `DATAKILN_OPENAI_BASE_URL` |
| `practice` | None. Composes a deterministic stand-in answer locally, for building and testing. |

Settings shows which providers have a key, never the key. Leave **Model** empty to use the provider's default, or name one. For the `anthropic` provider, where the chosen model supports it, a request the model declines is retried by the provider on a fallback model. That behaviour is on by default and has no switch in the step.

Other credentials a workflow needs (for a **Web request** step, say) are set as environment variables beginning with `DATAKILN_SECRET_` and referred to as `{{secrets.NAME}}`. Their values are removed from every event, record and file a run writes.

## 8. The browser extension

![Popup](screenshots/extension-popup.png)

Load it once: open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose the `apps/extension` folder.

**Start a workflow with the page you are on.** Click the DataKiln icon. The popup lists every stored workflow with an input that takes the page address, the selected text or the clipboard. Click one to start it; hold Shift to review the inputs first. If a required input cannot be filled from the page, the popup asks for it. When the run starts, the popup shows its address in the workbench.

To make one of your own workflows appear there, give one of its inputs a **source** (page address, selection, clipboard or page title) in the workflow's panel in the assembler.

![Picker](screenshots/extension-picker.jpg)

**Pick an element.** Press **Pick an element on this page**, then click the element. The picker offers up to six alternative selectors, each checked to match only that element, ordered from most to least likely to survive a redesign. Choose the site (an existing one or a new one), name the key, and save. The key is then available to every workflow as `@site.key`.

The extension talks only to the DataKiln service on this computer and holds no permission for any other site. It reads a page only when you click its icon on that page.

## 9. Files and backups

Everything is a plain file under `data/`:

| Path | Contents |
|------|----------|
| `data/workflows`, `data/molecules` | One JSON document each. Earlier revisions are kept beside them under `.history`. |
| `data/selectors.json` | The selector registry. |
| `data/runs/<id>` | The run record, its plan, events and written files. |
| `data/sessions` | Saved browser sessions. Treat as credentials. |
| `data/settings.json` | Settings. |

Copy the folder to back it up. **Settings, Included examples, Restore examples** puts back any included document that was deleted, without touching edited ones.

## 10. When something goes wrong

| What you see | What to do |
|--------------|------------|
| A step fails with a selector key | Follow the link to the selector lab and repair the key (section 5). |
| "Blocked page" | The site wants a sign-in or a challenge solved. Sign in to the session again (section 6). |
| "The provider has no key" | Set the key in the service's environment and restart it (section 7). |
| The popup says the service is not answering | Start the service, or correct the address under **Service address** in the popup. |
| A run is waiting | Another run is using the same browser session. It starts when that one ends. |
