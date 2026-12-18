---
date: 2026-12-17 09:30:00 UTC
ver: 1.0.0
author: Claude Code (system-derived)
model: claude-code
layer: derived
tags: [datakiln, experience, ux, design-tokens, atomic-design, assembler, accessibility]
---

# DataKiln Experience v1.0 (derived)

## 1. Interaction model

**Direction: the kiln floor at night.** A warm, dark workshop rather than a cold dashboard. The product's own vocabulary (atoms, molecules, substances) is made literal: every primitive is an element tile with a symbol and a number, grouped by family colour like a periodic table; a molecule reads as a formula (`Go·Fi·Ck·Wt·Ex`); a running step glows like an ember. That tile is the one thing an operator should remember. It serves US-A1 and US-B1 by making "what is this made of" visible at every level.

**Navigation.** A slim left rail with six destinations and a command palette on `Ctrl/Cmd+K` (SPEC-088). No nested menus. The rail collapses to icons below 1100 px and becomes a bottom bar below 720 px.

| Screen | Route | Serves |
|--------|-------|--------|
| Floor (overview) | `/` | US-G1, SPEC-086 |
| Workflows | `/workflows` | US-A4 |
| Assembler | `/workflows/[id]` | US-A1 to US-A5, US-B2, SPEC-080 to SPEC-084 |
| Library (atoms and molecules) | `/library`, `/library/molecules/[id]` | US-B1, US-B3 |
| Runs | `/runs`, `/runs/[id]` | US-C3, US-E1, SPEC-063, SPEC-085 |
| Selector lab | `/selectors` | US-D1, US-D2 |
| Settings | `/settings` | US-C4, US-E2 |

**Assembler layout.** Three columns and a drawer.

- Left, the catalogue: a searchable periodic table of atoms and a list of molecules. Activating a tile adds it after the selected node and wires it; dragging places it freely.
- Centre, two synchronized views of the same document. **Canvas**: cards on a dotted grid, one wire per connection, a `+` on every output port to add the next step. **Script**: the plan in run order, molecules as collapsible groups. The script view is the keyboard and screen-reader path (SPEC-084) and matches the operator's own phrase for the product, "a script progression".
- Right, the inspector: a form generated from the registry for the selected node (SPEC-081), with field-level issues, a reference picker for upstream values, and the node's policy. With nothing selected it shows the workflow's inputs and settings.
- Bottom drawer with three tabs: **Issues** (live validation, each row focuses its node), **Plan** (exactly what will run, SPEC-015), **Run** (live events of the last run started here, SPEC-083).

**The first thirty seconds.** A fresh install opens on the Floor with the three seed workflows and a single primary action, "Run on practice pages". One click produces a real run and a real document, so the operator sees the whole loop before building anything.

**States.** Every list has an empty state with one action. Loading uses skeleton rows, never spinners over content. Errors appear where they occur: field issues under the field, connection refusals as a toast naming the converter to use (SPEC-012), run failures in the run view with the failing step expanded.

**Run view.** A vertical timeline of steps grouped by molecule, each row showing status, duration, attempts, the key and candidate that matched (with a "fallback" badge), and an expandable output preview. A failed key links to the selector lab with that key open (SPEC-085). Artifacts sit in a side panel with a rendered Markdown reader and its metadata.

## 2. Design tokens

Colours are defined in OKLCH in `apps/web/src/lib/ui/tokens.css`; this table mirrors it.

| Token | Dark (default, "night firing") | Light ("bisque") | Role |
|-------|-------------------------------|------------------|------|
| `--base-100` | `oklch(0.165 0.012 50)` | `oklch(0.975 0.008 75)` | Page background |
| `--base-200` | `oklch(0.205 0.014 50)` | `oklch(0.945 0.010 75)` | Surfaces, cards |
| `--base-300` | `oklch(0.255 0.016 50)` | `oklch(0.905 0.012 75)` | Raised, hover |
| `--line` | `oklch(0.34 0.016 50)` | `oklch(0.82 0.014 75)` | Borders |
| `--ink` | `oklch(0.93 0.012 80)` | `oklch(0.24 0.02 50)` | Body text |
| `--ink-soft` | `oklch(0.76 0.016 75)` | `oklch(0.42 0.02 50)` | Secondary text |
| `--ink-faint` | `oklch(0.62 0.016 70)` | `oklch(0.52 0.02 50)` | Hints, meta |
| `--ember` | `oklch(0.70 0.17 45)` | `oklch(0.56 0.17 42)` | Primary: actions, running state, page family |
| `--ember-vivid` | `oklch(0.77 0.17 55)` | `oklch(0.50 0.17 40)` | Hover, focus ring |
| `--ember-muted` | `oklch(0.34 0.07 45)` | `oklch(0.90 0.05 55)` | Primary backgrounds |
| `--glaze` | `oklch(0.76 0.10 175)` | `oklch(0.48 0.09 180)` | Accent: data family, links |
| `--cobalt` | `oklch(0.72 0.12 250)` | `oklch(0.48 0.14 255)` | Flow family, info |
| `--rose` | `oklch(0.74 0.14 350)` | `oklch(0.52 0.16 352)` | Model family |
| `--ochre` | `oklch(0.82 0.13 90)` | `oklch(0.52 0.11 85)` | Output family, warning |
| `--ok` | `oklch(0.78 0.15 150)` | `oklch(0.48 0.13 150)` | Succeeded |
| `--bad` | `oklch(0.70 0.19 25)` | `oklch(0.52 0.20 27)` | Failed, destructive |

Type: display Bricolage Grotesque (variable), body IBM Plex Sans, code and selectors JetBrains Mono, all self-hosted so the tool works offline. Scale 1.2 from a 15 px body: 12.5, 15, 18, 21.6, 26, 31. Spacing on a 4 px base. Radii 4, 8, 12. Motion 140 ms for state, 220 ms for layout, ease-out; none above 300 ms.

Reasoning: warm neutrals tinted toward the primary hue avoid dead grey; ember against celadon is a split-complementary pair, so actions stand apart from data; the five family hues are spaced far enough apart in hue and lightness to stay distinct, and every family is also carried by its symbol, never by colour alone.

## 3. Components with behaviour contracts

Organised by atomic design under `apps/web/src/lib/ui/`.

**Atoms** (`atoms/`): `Button`, `IconButton`, `Icon`, `Input`, `Textarea`, `Select`, `Switch`, `Badge`, `Kbd`, `ElementTile`, `StatusDot`, `Spinner`, `Skeleton`.

**Molecules** (`molecules/`): `Field` (label, control, help, issue), `SearchBox`, `Tabs`, `Formula`, `EmptyState`, `Toast`, `Dialog`, `Menu`, `KeyValueEditor`, `RefPicker`, `StepRow`, `Stat`.

**Organisms** (`organisms/`): `AppShell`, `CommandPalette`, `Catalogue`, `Canvas`, `NodeCard`, `ScriptOutline`, `Inspector`, `ParamForm`, `IssuesPanel`, `PlanPanel`, `RunConsole`, `RunTimeline`, `ArtifactReader`, `MoleculeEditor`, `SelectorTable`, `RunDialog`.

Critical contracts:

- **ElementTile.** Shows symbol, number, name; family by colour and by a corner glyph. As a catalogue item it is a `button` with accessible name "Add <title>". Enter or click adds after the selection; it never moves layout on hover (border and background only).
- **Canvas.** Pointer: drag a card to move, drag the background to pan, wheel to zoom, drag from an output port to an input port to connect, click an output `+` to open the quick-add list. Keyboard: Tab moves through cards in plan order, arrows nudge by one grid step, Delete removes, `C` starts a connection from the focused card and Enter on another card completes it. Role `application` with an accessible description pointing to the Script view.
- **NodeCard.** Header with tile, label and status; body listing up to four parameter summaries; for a molecule, its formula and step count. Status is text plus colour (SPEC-083).
- **ParamForm.** One `Field` per registry parameter, widget chosen by field type: `target` gets a key picker with free text; `template` and `expression` get a mono editor with a reference inserter; `enum` a select; `boolean` a switch; `map` a key and value editor. Issues from `validate()` render under the field they name.
- **RunConsole and RunTimeline.** `aria-live="polite"` region; new events append; the failing step is expanded and focused when a run fails.
- **Dialog.** Focus trapped, Escape closes, focus returns to the opener.

## 4. Copy rules

Plain verbs and sentence case. The same verb for the same act everywhere: Add, Connect, Save, Run, Cancel, Test, Export, Import, Fuse (make a molecule from selected steps), Restore. Status words are fixed: queued, running, succeeded, failed, skipped, cancelled, interrupted, blocked. Errors say what failed, where, and what to do next ("No element matched `@gemini.send` on https://… Open the key to test its candidates."). No exclamation marks, no "oops", no emoji. Empty states name the one next action. The kiln metaphor lives in visuals and in the three nouns (atom, molecule, substance); actions keep ordinary names.

## 5. Mockup

No separate mockup is produced; the built application is the artifact. Screenshots of each screen in both themes at 1440 px and 390 px are captured by the end-to-end suite into `docs/screenshots/` and reviewed before delivery.

## 6. Accessibility

Target WCAG 2.1 AA. Text tokens are chosen for at least 4.5:1 against their surfaces in both themes and checked by a unit test that computes contrast from the token values (SPEC-087). Every interactive element is a native `button`, `a`, `input`, `select` or `textarea`, or carries the matching role, name and keyboard handling. Focus is a 2 px `--ember-vivid` outline with 2 px offset. `prefers-reduced-motion` removes the ember pulse, wire animation and transitions. The Script view provides a non-spatial equivalent of the canvas (SPEC-084). Touch targets are at least 40 px in the rail and toolbars.
