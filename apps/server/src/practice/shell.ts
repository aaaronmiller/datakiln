/** The frame shared by the practice pages: clearly labelled, quiet, and plain HTML. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function practicePage(options: { title: string; site: string; head?: string; body: string; script?: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(options.title)}</title>
<style>
  :root { color-scheme: dark; --bg: #16130f; --panel: #211c16; --line: #3a3128; --ink: #ece4d8; --dim: #a99c8a; --ember: #f0803c; --glaze: #7fd1b9; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.5 ui-sans-serif, system-ui, "Segoe UI", sans-serif; }
  a { color: var(--glaze); }
  button { font: inherit; color: inherit; cursor: pointer; }
  button:focus-visible, [contenteditable]:focus-visible, a:focus-visible { outline: 2px solid var(--glaze); outline-offset: 3px; }
  .practice-banner { display: flex; gap: 12px; align-items: center; padding: 8px 16px; background: #2b2118; border-bottom: 1px solid var(--line); font-size: 13px; color: var(--dim); }
  .practice-banner strong { color: var(--ember); letter-spacing: 0.08em; text-transform: uppercase; font-size: 11px; }
  [hidden] { display: none !important; }
${options.head ?? ''}
</style>
</head>
<body>
<div class="practice-banner" role="note"><strong>Practice page</strong><span>${escapeHtml(options.site)} stand-in served by DataKiln for building and testing workflows. Not affiliated with any real site.</span><a href="/practice/">All practice pages</a></div>
${options.body}
${options.script ? `<script>\n${options.script}\n</script>` : ''}
</body>
</html>`;
}
