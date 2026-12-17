/**
 * A stand-in for an assistant chat page with a research mode. It reproduces the
 * interaction a research workflow has to drive: open the tools menu, switch
 * research on, type a prompt, send, confirm the plan, wait while the report is
 * written, and copy it. Answers come from the local practice model.
 */
import { practicePage } from './shell.ts';

const CSS = `
  chat-app, chat-window, input-area-v2, rich-textarea, toolbox-drawer, user-query, model-response, message-content, message-actions,
  deep-research-confirmation-widget, .conversation-container { display: block; }
  chat-app { max-width: 860px; margin: 0 auto; padding: 16px 16px 190px; }
  h1.greeting { font-size: 28px; font-weight: 500; margin: 48px 0 24px; color: var(--dim); }
  .conversation-container { margin: 0 0 28px; }
  user-query { margin-left: auto; max-width: 80%; width: fit-content; background: #2e261d; border-radius: 18px 18px 4px 18px; padding: 10px 16px; white-space: pre-wrap; }
  model-response { margin-top: 16px; }
  message-content { font-size: 16px; }
  message-content h1 { font-size: 24px; } message-content h2 { font-size: 19px; margin-top: 22px; } message-content h3 { font-size: 16px; }
  message-content li { margin: 4px 0; }
  deep-research-confirmation-widget { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px; }
  deep-research-confirmation-widget h2 { font-size: 16px; margin: 0 0 8px; }
  deep-research-confirmation-widget ol { margin: 0 0 14px; padding-left: 20px; color: var(--dim); }
  deep-research-confirmation-widget button, .send-button, .stop-button, message-actions button, .toolbox-drawer-button, .toolbox-drawer-item-button { min-height: 40px; border-radius: 20px; border: 1px solid var(--line); background: #2a231b; padding: 8px 16px; }
  deep-research-confirmation-widget button[data-test-id="confirm-button"] { background: var(--ember); border-color: var(--ember); color: #1a120b; font-weight: 600; }
  .research-progress { color: var(--dim); font-size: 14px; padding: 10px 0; }
  message-actions { margin-top: 10px; display: flex; gap: 8px; }
  input-area-v2 { position: fixed; left: 0; right: 0; bottom: 0; padding: 12px 16px 18px; background: linear-gradient(transparent, var(--bg) 28%); }
  .text-input-field { max-width: 860px; margin: 0 auto; background: var(--panel); border: 1px solid var(--line); border-radius: 24px; padding: 12px 14px; }
  .ql-editor { min-height: 48px; max-height: 180px; overflow: auto; outline: none; white-space: pre-wrap; }
  .ql-editor:empty::before { content: attr(data-placeholder); color: var(--dim); }
  .input-buttons { display: flex; align-items: center; gap: 8px; margin-top: 8px; position: relative; }
  .send-button-container { margin-left: auto; }
  .send-button:disabled { opacity: 0.4; cursor: not-allowed; }
  .send-button:not(:disabled) { background: var(--ember); border-color: var(--ember); color: #1a120b; font-weight: 600; }
  .toolbox-menu { position: absolute; bottom: 48px; left: 0; background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 6px; display: grid; gap: 4px; min-width: 220px; }
  .toolbox-drawer-item-button { text-align: left; border-color: transparent; background: transparent; }
  .toolbox-drawer-item-button:hover { background: #2a231b; }
  .toolbox-drawer-item-button[aria-checked="true"] { color: var(--glaze); }
  .toolbox-drawer-item-button[aria-checked="true"]::after { content: "  on"; font-size: 12px; }
  .mode-chip { font-size: 13px; color: var(--glaze); border: 1px solid var(--glaze); border-radius: 14px; padding: 4px 10px; }
`;

const SCRIPT = `
const params = new URLSearchParams(location.search);
const pace = params.get('slow') === '1' ? 4 : 1;
const editor = document.querySelector('rich-textarea .ql-editor');
const send = document.querySelector('.send-button');
const stop = document.querySelector('.stop-button');
const history = document.getElementById('chat-history');
const toolsButton = document.querySelector('.toolbox-drawer-button');
const menu = document.querySelector('.toolbox-menu');
const chip = document.querySelector('.mode-chip');
let research = false;
let busy = false;
let cancelled = false;

const text = () => editor.innerText.replace(/\\u00a0/g, ' ').trim();
const refresh = () => { send.disabled = busy || text() === ''; };
editor.addEventListener('input', refresh);
editor.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!send.disabled) submit(); } });
toolsButton.addEventListener('click', () => { menu.hidden = !menu.hidden; toolsButton.setAttribute('aria-expanded', String(!menu.hidden)); });
menu.querySelectorAll('button').forEach((item) => item.addEventListener('click', () => {
  const on = item.getAttribute('aria-checked') !== 'true';
  menu.querySelectorAll('button').forEach((other) => other.setAttribute('aria-checked', 'false'));
  item.setAttribute('aria-checked', String(on));
  research = on && item.dataset.tool === 'deep-research';
  chip.hidden = !research;
  menu.hidden = true;
  toolsButton.setAttribute('aria-expanded', 'false');
}));
send.addEventListener('click', submit);
stop.addEventListener('click', () => { cancelled = true; });

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const inline = (s) => esc(s)
  .replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>')
  .replace(/(^|[^\\w*])_([^_]+)_(?!\\w)/g, '$1<em>$2</em>')
  .replace(/\\[([^\\]]+)\\]\\((https?:[^)\\s]+)\\)/g, '<a href="$2">$1</a>');
function toHtml(markdown) {
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push('</' + list + '>'); list = null; } };
  for (const raw of markdown.split('\\n')) {
    const line = raw.trimEnd();
    let m;
    if ((m = /^(#{1,4})\\s+(.*)$/.exec(line))) { close(); out.push('<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>'); }
    else if ((m = /^\\d+\\.\\s+(.*)$/.exec(line))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push('<li>' + inline(m[1]) + '</li>'); }
    else if ((m = /^[-*]\\s+(.*)$/.exec(line))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push('<li>' + inline(m[1]) + '</li>'); }
    else if (line === '') { close(); }
    else { close(); out.push('<p>' + inline(line) + '</p>'); }
  }
  close();
  return out.join('\\n');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * pace));

async function submit() {
  const prompt = text();
  if (prompt === '' || busy) return;
  busy = true; cancelled = false; refresh();
  document.querySelector('h1.greeting')?.remove();
  editor.innerHTML = '';
  const turn = document.createElement('div');
  turn.className = 'conversation-container';
  turn.innerHTML = '<user-query><div class="query-text"></div></user-query><model-response></model-response>';
  turn.querySelector('.query-text').textContent = prompt;
  history.appendChild(turn);
  turn.scrollIntoView({ block: 'end' });
  const response = turn.querySelector('model-response');
  const mode = research ? 'research' : 'answer';

  const reply = fetch('/practice/gemini/api/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, mode }) }).then((r) => r.json());

  if (research) {
    await sleep(350);
    const widget = document.createElement('deep-research-confirmation-widget');
    widget.innerHTML = '<h2>Research plan</h2><ol><li>Restate the request</li><li>Collect what is known</li><li>Write up findings and open questions</li></ol><button data-test-id="confirm-button" aria-label="Start research">Start research</button> <button data-test-id="edit-button" aria-label="Edit plan">Edit plan</button>';
    response.appendChild(widget);
    await new Promise((resolve) => widget.querySelector('[data-test-id="confirm-button"]').addEventListener('click', resolve, { once: true }));
    widget.remove();
  }

  stop.hidden = false; send.hidden = true;
  const content = document.createElement('message-content');
  content.className = 'model-response-text';
  if (research) {
    const progress = document.createElement('div');
    progress.className = 'research-progress';
    response.appendChild(progress);
    for (const step of ['Reading the request', 'Collecting sources', 'Comparing findings', 'Writing the report']) {
      if (cancelled) break;
      progress.textContent = step + '...';
      await sleep(300);
    }
    progress.remove();
  }
  response.appendChild(content);
  const { markdown } = await reply;
  const words = markdown.split(/(?<=\\s)/);
  let shown = '';
  for (let i = 0; i < words.length && !cancelled; i += 12) {
    shown += words.slice(i, i + 12).join('');
    content.innerHTML = '<div class="markdown">' + toHtml(shown) + '</div>';
    await sleep(25);
  }
  if (!cancelled) content.innerHTML = '<div class="markdown">' + toHtml(markdown) + '</div>';
  content.dataset.markdown = cancelled ? shown : markdown;

  const actions = document.createElement('message-actions');
  actions.innerHTML = '<button aria-label="Copy" data-test-id="copy-button"><mat-icon fonticon="content_copy" aria-hidden="true"></mat-icon>Copy</button>';
  actions.querySelector('button').addEventListener('click', () => navigator.clipboard.writeText(content.dataset.markdown));
  response.appendChild(actions);
  stop.hidden = true; send.hidden = false;
  busy = false; refresh();
  turn.scrollIntoView({ block: 'end' });
}
`;

export function geminiApp(): string {
  const body = `
<chat-app>
  <chat-window>
    <h1 class="greeting">Hello. What should we look into?</h1>
    <div id="chat-history" class="chat-history" aria-live="polite"></div>
  </chat-window>
  <input-area-v2>
    <div class="text-input-field">
      <rich-textarea><div class="ql-editor textarea" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Enter a prompt here" data-placeholder="Ask the practice assistant"></div></rich-textarea>
      <div class="input-buttons">
        <toolbox-drawer>
          <button class="toolbox-drawer-button" aria-label="Tools" aria-haspopup="menu" aria-expanded="false"><mat-icon fonticon="page_info" aria-hidden="true"></mat-icon>Tools</button>
          <div class="toolbox-menu" role="menu" hidden>
            <button class="toolbox-drawer-item-button" role="menuitemcheckbox" aria-checked="false" data-tool="deep-research">Deep Research</button>
            <button class="toolbox-drawer-item-button" role="menuitemcheckbox" aria-checked="false" data-tool="canvas">Canvas</button>
          </div>
        </toolbox-drawer>
        <span class="mode-chip" hidden>Deep Research</span>
        <div class="send-button-container">
          <button class="send-button" aria-label="Send message" disabled><mat-icon fonticon="send" aria-hidden="true"></mat-icon>Send</button>
          <button class="stop-button" aria-label="Stop response" hidden><mat-icon fonticon="stop" aria-hidden="true"></mat-icon>Stop</button>
        </div>
      </div>
    </div>
  </input-area-v2>
</chat-app>`;
  return practicePage({ title: 'Practice assistant', site: 'Assistant chat', head: CSS, body, script: SCRIPT });
}
