/**
 * Talks to the DataKiln service on this computer. Used by the popup and by the background worker.
 * The service address is the only setting the extension keeps.
 */
export const DEFAULT_ORIGIN = 'http://127.0.0.1:4777';

export async function serviceOrigin() {
  const stored = await chrome.storage.local.get('origin');
  return typeof stored.origin === 'string' && stored.origin !== '' ? stored.origin : DEFAULT_ORIGIN;
}

/** Only an address on this computer is accepted: the extension holds no permission for any other host. */
export function normaliseOrigin(text) {
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) return null;
  return url.origin;
}

export async function call(path, init = {}) {
  const origin = await serviceOrigin();
  let response;
  try {
    response = await fetch(`${origin}/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new Error(`The DataKiln service at ${origin} is not answering. Start it with "bun run start".`);
  }
  let body = null;
  try {
    body = await response.json();
  } catch {
    // An empty or non-JSON answer is reported by its status below.
  }
  if (!response.ok) throw new Error(body?.error?.message ?? `The service answered ${response.status}.`);
  return body;
}

/** The inputs of a workflow that a page can supply, by what supplies them. */
export const PAGE_SOURCES = ['url', 'selection', 'clipboard', 'title'];

/** A workflow is offered when at least one of its inputs is filled from the page address, the selection or the clipboard. */
export function acceptsPage(workflow) {
  return workflow.inputs.some((input) => ['url', 'selection', 'clipboard'].includes(input.source));
}
