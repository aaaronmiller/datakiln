/**
 * The popup: lists the stored workflows that can take something from the page in front of the
 * operator, starts the chosen one and shows where to watch it. Also starts the element picker.
 */
import { describeSources, fillFromPage, missingInputs, runRequest } from './launch.js';
import { acceptsPage, call, normaliseOrigin, serviceOrigin } from './service.js';

const $ = (id) => document.getElementById(id);
const status = $('status');
const list = $('workflows');
const emptyNote = $('empty');
const problem = $('problem');
const askForm = $('ask');
const fields = $('fields');
const started = $('started');
const runSection = list.closest('section');

let tab = null;
let facts = { url: '', title: '', selection: '', clipboard: '' };
let asking = null;

function fail(error) {
  problem.textContent = error instanceof Error ? error.message : String(error);
  problem.hidden = false;
}

function show(view) {
  runSection.hidden = view !== 'list';
  askForm.hidden = view !== 'ask';
  started.hidden = view !== 'started';
  problem.hidden = true;
}

/** Text selected in the page. Pages the browser protects (its own pages, the extension store) give nothing. */
async function readSelection() {
  if (!tab?.id) return '';
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(globalThis.getSelection?.() ?? '') });
    return typeof result?.result === 'string' ? result.result.trim() : '';
  } catch {
    return '';
  }
}

async function readClipboard() {
  try {
    return (await navigator.clipboard.readText()).trim();
  } catch {
    return '';
  }
}

async function gather(workflow) {
  const wanted = new Set(workflow.inputs.map((input) => input.source));
  if (wanted.has('selection')) facts.selection = await readSelection();
  if (wanted.has('clipboard')) facts.clipboard = await readClipboard();
  return fillFromPage(workflow, facts);
}

async function start(workflow, values) {
  const { run, url } = await call('/runs', { body: runRequest(workflow, values) });
  $('started-name').textContent = `${workflow.name} is ${run.status === 'queued' ? 'waiting for its turn' : 'running'}.`;
  const link = $('run-link');
  link.href = url;
  link.textContent = url;
  show('started');
  link.focus();
}

function control(input, value) {
  const id = `in-${input.name}`;
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = input.required ? `${input.label} (needed)` : input.label;
  let element;
  if (input.options?.length) {
    element = document.createElement('select');
    for (const option of input.options) element.append(new Option(option, option));
    element.value = String(value ?? input.options[0]);
  } else if (input.kind === 'boolean') {
    element = document.createElement('select');
    element.append(new Option('No', 'false'), new Option('Yes', 'true'));
    element.value = value === true || value === 'true' ? 'true' : 'false';
  } else if (input.multiline || ['markdown', 'json', 'list'].includes(input.kind)) {
    element = document.createElement('textarea');
    element.value = typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value, null, 2);
  } else {
    element = document.createElement('input');
    element.type = 'text';
    element.inputMode = input.kind === 'number' ? 'decimal' : 'text';
    element.value = value === undefined ? '' : String(value);
  }
  element.id = id;
  element.name = input.name;
  element.spellcheck = false;
  const wrap = document.createElement('div');
  wrap.append(label, element);
  if (input.description) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = input.description;
    wrap.append(note);
  }
  return wrap;
}

function ask(workflow, values) {
  asking = workflow;
  $('ask-title').textContent = workflow.name;
  fields.replaceChildren(...workflow.inputs.map((input) => control(input, values[input.name])));
  show('ask');
  const first = missingInputs(workflow, values)[0] ?? workflow.inputs[0];
  if (first) fields.querySelector(`[name="${CSS.escape(first.name)}"]`)?.focus();
}

async function choose(workflow, review) {
  try {
    const { values } = await gather(workflow);
    if (review || missingInputs(workflow, values).length > 0) ask(workflow, values);
    else await start(workflow, values);
  } catch (error) {
    fail(error);
  }
}

function row(workflow) {
  const item = document.createElement('li');
  const run = document.createElement('button');
  run.type = 'button';
  run.dataset.workflow = workflow.id;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = workflow.name;
  const takes = document.createElement('span');
  takes.className = 'takes';
  takes.textContent = describeSources(workflow);
  run.append(name, takes);
  run.addEventListener('click', (event) => void choose(workflow, event.shiftKey));
  run.title = 'Start now. Hold Shift to review the inputs first.';
  item.append(run);
  return item;
}

async function load() {
  status.textContent = 'Connecting';
  status.className = 'status';
  list.replaceChildren();
  emptyNote.hidden = true;
  const origin = await serviceOrigin();
  $('origin').value = origin;
  $('open-workbench').href = origin;
  try {
    const workflows = (await call('/workflows')).filter(acceptsPage);
    status.textContent = 'Connected';
    status.className = 'status ready';
    list.replaceChildren(...workflows.map(row));
    if (workflows.length === 0) {
      emptyNote.textContent = 'No stored workflow takes a page address, a selection or clipboard text yet. Give a workflow input a source in the workbench.';
      emptyNote.hidden = false;
    }
  } catch (error) {
    status.textContent = 'Not connected';
    status.className = 'status down';
    fail(error);
  }
}

askForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!asking) return;
  const values = {};
  for (const input of asking.inputs) values[input.name] = fields.querySelector(`[name="${CSS.escape(input.name)}"]`)?.value ?? '';
  const missing = missingInputs(asking, values);
  if (missing.length > 0) return fail(`Still needed: ${missing.map((input) => input.label).join(', ')}.`);
  try {
    await start(asking, values);
  } catch (error) {
    fail(error);
  }
});
$('ask-cancel').addEventListener('click', () => show('list'));
$('started-back').addEventListener('click', () => show('list'));

$('pick').addEventListener('click', async () => {
  if (!tab?.id) return fail('There is no page to pick from.');
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['selectors.js', 'picker.js'] });
    window.close();
  } catch {
    fail('This page does not allow picking. Browser pages and the extension store are protected.');
  }
});

$('origin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const origin = normaliseOrigin($('origin').value);
  const note = $('origin-note');
  if (!origin) {
    note.textContent = 'Use an address on this computer, for example http://127.0.0.1:4777.';
    return;
  }
  await chrome.storage.local.set({ origin });
  note.textContent = 'Saved.';
  problem.hidden = true;
  await load();
});

/** The popup acts on the tab it was opened over. Opened as a page of its own, its address names the tab (`popup.html?tab=12`). */
async function targetTab() {
  const named = Number(new URLSearchParams(location.search).get('tab'));
  if (Number.isInteger(named) && named > 0) return chrome.tabs.get(named).catch(() => null);
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  return active ?? null;
}

tab = await targetTab();
facts = { url: /^https?:/.test(tab?.url ?? '') ? tab.url : '', title: tab?.title ?? '', selection: '', clipboard: '' };
$('page').textContent = facts.url || 'This page has no web address.';
$('page').title = facts.url;
await load();
