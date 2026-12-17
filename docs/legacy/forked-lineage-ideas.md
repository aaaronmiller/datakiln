# Ideas from the removed forked lineages

The folders `frontend/frontend/` and `frontend/backend/` were older, divergent forks of files in the main tree. They were reviewed file by file before removal. Each section lists what was ported, what was not ported, and what was redundant or worse. The original files remain available in git history before the commit that removed them.

## frontend/backend/apis/workflow_api.py

- Ported: nothing.
- Not ported: a standalone `/workflow/execute` and `/workflow/status/{execution_id}` router that runs nodes in a FastAPI background task and stores per-node results (success, output, execution time, logs, timestamps) in a dictionary keyed by execution id. A polling status endpoint with a `completed_with_errors` state is a reasonable lightweight alternative to the WebSocket flow if a simple client is ever needed.
- Redundant or worse: `backend/app/main.py` already exposes `/workflow/execute`. The stray router only accepts `ai_dom` nodes, ignores edges (execution order is input order), keeps results in process memory only, and wraps its own `HTTPException` in a generic 500.

## frontend/backend/nodes/dom_action_node.py

- Ported: nothing.
- Not ported: a `youtube_transcript` shortcut that extracts the video id from a YouTube URL and returns a transcript URL without launching a browser; provider-specific ordered lists of fallback selectors for reading the final response text (Gemini and Perplexity), followed by a whole-page text fallback when no element holds more than 50 characters; an `output` mode that writes the result to `outputs/<node name>_<timestamp>.txt`.
- Redundant or worse: the main node has typed configs, assertions, timing overrides, and output capture. The stray version continues silently after a failed action and contains a bug (`return await self._execute_ytt(result), start_time` returns a tuple and never passes `start_time`).

## frontend/backend/providers/base_provider.py

- Ported: nothing.
- Not ported: a static `GeminiProvider` that carries selectors and ready-made action sequences (`deep_research`, `simple_query`) with delays, including a 120 second wait for the research response. These are useful as a reference for building default node templates.
- Redundant or worse: the main base provider has retries, a circuit breaker, usage statistics, and a session cache. Main also has `gemini_provider.py` and `perplexity_provider.py`.

## frontend/frontend/console-test.cjs

- Ported: nothing.
- Not ported: a dependency-free smoke script that checks that React Flow assets and the three workflow component files exist and import `@xyflow/react`. It could become a pre-dev sanity check.
- Redundant or worse: the main `console-test.cjs` drives a real browser and collects console and page errors, which covers the same purpose more thoroughly.

## frontend/frontend/src/components/workflow/AiDomNode.tsx

- Ported: the typed data kind registry and compatibility function, as a pure module at `frontend/src/utils/dataKinds.ts` with unit tests in `frontend/src/utils/dataKinds.test.ts`. It is not yet wired into the editor, so existing behaviour is unchanged.
- Not ported: typed, color-coded input and output handles with hover labels (`input`, `output`, `clipboard`, `artifact` ports); an in-node preview of the first four actions with action icon, selector, value, and delay; per-provider emoji and gradient styling.
- Redundant or worse: debug banners and watermarks ("PHASE 5"), `console.log` on every render, `hover:scale-105` transforms that disturb edge anchoring, and no `memo`, selection state, or status support. The main node is smaller but cleaner.

## frontend/frontend/src/components/workflow/NodeConfigDialog.tsx

- Ported: nothing.
- Not ported: a compact inline action editor (type, selector, value, delay per row, with the selector disabled for `wait`); the delay input falls back to 1000 ms when empty.
- Redundant or worse: the main dialog is more than twice as long and covers more node types. The stray dialog omits the `select` action from its dropdown even though its type allows it, and does not validate selectors.

## frontend/frontend/src/components/workflow/WorkflowEditor.tsx

- Ported: the connection compatibility logic (see AiDomNode above).
- Not ported: connection validation that rejects a link when the source and target port kinds are incompatible; edge styling by data kind; "unified node group" detection that finds connected components and draws them in the minimap; a default Gemini deep research action list used for new nodes.
- Redundant or worse: `alert()` on invalid connections, a version banner and audit trail constants rendered into the log panel, and `console.log` calls throughout.

## frontend/frontend/src/pages/Dashboard.tsx

- Ported: nothing.
- Not ported: a `quick-run/transcript-analysis` quick action alongside deep research, using the dashboard quick-run endpoints.
- Redundant or worse: this is an older revision. The main page adds top workflows from the results service, a run dialog, animated tiles, a time-of-day greeting, and clearer error messages.
