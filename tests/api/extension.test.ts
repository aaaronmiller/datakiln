/**
 * The extension's own rules and requests, run against a real service without a browser:
 * which workflows it offers, what it fills in from a page, and the run it starts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { RunRecord, WorkflowInput, WorkflowSummary } from '@datakiln/schema';
import { describeSources, fillFromPage, inputsToSend, missingInputs, runRequest } from '../../apps/extension/launch.js';
import { DEFAULT_ORIGIN, acceptsPage, call, normaliseOrigin, serviceOrigin } from '../../apps/extension/service.js';
import { type TestService, startTestService } from '../support/service.ts';

let service: TestService;
let stored: Record<string, unknown> = {};

beforeAll(async () => {
  service = await startTestService();
  // The one browser facility the service module uses: its remembered service address.
  (globalThis as { chrome?: unknown }).chrome = { storage: { local: { get: async (key: string) => ({ [key]: stored[key] }) } } };
});

afterAll(async () => {
  (globalThis as { chrome?: unknown }).chrome = undefined;
  await service.dispose();
});

const input = (over: Partial<WorkflowInput> & { name: string }): WorkflowInput => ({ label: over.name, kind: 'text', ...over });
const offered = (inputs: WorkflowInput[]) => ({ id: 'w', name: 'W', inputs });

describe('what the extension fills in from a page', () => {
  test('an input takes what its source supplies, then its default, then nothing', () => {
    const workflow = offered([
      input({ name: 'url', kind: 'url', source: 'url', required: true }),
      input({ name: 'heading', source: 'title', default: 'Untitled' }),
      input({ name: 'quote', source: 'selection', default: 'nothing selected' }),
      input({ name: 'paste', source: 'clipboard' }),
      input({ name: 'count', kind: 'number', default: 2 }),
      input({ name: 'deep', kind: 'boolean' }),
    ]);
    const { values, filled } = fillFromPage(workflow, { url: 'https://example.com/a', title: 'A page', selection: '', clipboard: 'copied' });
    expect(values).toEqual({ url: 'https://example.com/a', heading: 'A page', quote: 'nothing selected', paste: 'copied', count: 2, deep: false });
    expect(filled).toEqual(['url', 'heading', 'paste']);
    expect(missingInputs(workflow, values)).toEqual([]);
  });

  test('a required input the page cannot supply is reported as missing', () => {
    const workflow = offered([input({ name: 'topic', label: 'Research topic', source: 'selection', required: true }), input({ name: 'note' })]);
    const { values } = fillFromPage(workflow, { url: 'https://example.com', selection: '' });
    expect(missingInputs(workflow, values).map((i) => i.label)).toEqual(['Research topic']);
  });

  test('a page value outside an input\'s allowed list is not used', () => {
    const workflow = offered([input({ name: 'mode', source: 'selection', options: ['fast', 'deep'], default: 'fast' })]);
    expect(fillFromPage(workflow, { selection: 'anything else' }).values).toEqual({ mode: 'fast' });
    expect(fillFromPage(workflow, { selection: 'deep' }).values).toEqual({ mode: 'deep' });
  });

  test('values are sent in the form the service expects', () => {
    const workflow = offered([input({ name: 'url', source: 'url' }), input({ name: 'count', kind: 'number' }), input({ name: 'deep', kind: 'boolean' }), input({ name: 'blank' })]);
    expect(inputsToSend(workflow, { url: 'https://example.com', count: '3', deep: 'true', blank: '' })).toEqual({ url: 'https://example.com', count: 3, deep: true });
    expect(() => inputsToSend(workflow, { count: 'three' })).toThrow('must be a number');
    expect(runRequest(workflow, { url: 'https://example.com' })).toEqual({ workflow_id: 'w', inputs: { url: 'https://example.com' }, trigger: 'extension' });
  });

  test('the list says in plain words what each workflow takes', () => {
    expect(describeSources(offered([input({ name: 'a', source: 'url' })]))).toBe('Takes the page address');
    expect(describeSources(offered([input({ name: 'a', source: 'url' }), input({ name: 'b', source: 'selection' }), input({ name: 'c', source: 'url' })]))).toBe('Takes the page address and selected text');
    expect(describeSources(offered([input({ name: 'a' })]))).toBe('');
  });
});

describe('the service address', () => {
  test('only an address on this computer is accepted', () => {
    expect(normaliseOrigin(' http://127.0.0.1:4777/ ')).toBe('http://127.0.0.1:4777');
    expect(normaliseOrigin('http://localhost:5000/anything')).toBe('http://localhost:5000');
    expect(normaliseOrigin('https://127.0.0.1:4777')).toBeNull();
    expect(normaliseOrigin('http://example.com')).toBeNull();
    expect(normaliseOrigin('http://192.168.1.20:4777')).toBeNull();
    expect(normaliseOrigin('not an address')).toBeNull();
  });

  test('the default is used until one is saved', async () => {
    stored = {};
    expect(await serviceOrigin()).toBe(DEFAULT_ORIGIN);
    stored = { origin: service.origin };
    expect(await serviceOrigin()).toBe(service.origin);
  });

  test('an unanswered service is reported in plain words', async () => {
    stored = { origin: 'http://127.0.0.1:9' };
    await expect(call('/workflows')).rejects.toThrow('is not answering');
    stored = { origin: service.origin };
  });
});

describe('SPEC-090 through the extension\'s own requests', () => {
  test('lists the workflows a page can feed and starts one with the page address', async () => {
    stored = { origin: service.origin };
    const all = await call<WorkflowSummary[]>('/workflows');
    const offeredNow = all.filter(acceptsPage);
    expect(offeredNow.map((w) => w.id).sort()).toEqual(['gemini-deep-research', 'transcript-to-research', 'youtube-transcript-analysis']);

    const workflow = offeredNow.find((w) => w.id === 'youtube-transcript-analysis');
    if (!workflow) throw new Error('The example workflow is missing.');
    const address = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const { values } = fillFromPage(workflow, { url: address, title: 'A video' });
    expect(missingInputs(workflow, values)).toEqual([]);
    const started = await call<{ run: RunRecord; url: string }>('/runs', { body: { ...runRequest(workflow, { ...values, provider: 'practice' }), profile: 'practice' } });
    expect(started.url).toBe(`${service.origin}/runs/${started.run.id}`);
    const finished = await service.runs.wait(started.run.id);
    expect(finished.trigger).toBe('extension');
    expect(finished.inputs.url).toBe(address);
    expect({ status: finished.status, error: finished.error?.message }).toEqual({ status: 'succeeded', error: undefined });
  }, 60_000);

  test('a refusal from the service reaches the operator in the service\'s own words', async () => {
    await expect(call('/runs', { body: { workflow_id: 'no-such-workflow', inputs: {}, trigger: 'extension' } })).rejects.toThrow(/no-such-workflow|not found|no workflow/i);
  });

  test('SPEC-091: the save request stores a key and adds to it without losing what was there', async () => {
    const first = await call<{ target: string; created: boolean }>('/selectors/keys', { body: { site: 'example', key: 'send', candidates: ['button[aria-label="Send"]', 'form > button:nth-of-type(2)'], description: 'Send button', site_name: 'Example', base_url: 'https://example.com/' } });
    expect(first).toMatchObject({ target: '@example.send', created: true });
    const second = await call<{ created: boolean; registry: { sites: Record<string, { base_url: string; keys: Record<string, { candidates: string[]; description: string }> }> } }>('/selectors/keys', { body: { site: 'example', key: 'send', candidates: ['#send'] } });
    expect(second.created).toBe(false);
    expect(second.registry.sites.example?.base_url).toBe('https://example.com');
    expect(second.registry.sites.example?.keys.send).toMatchObject({ candidates: ['#send', 'button[aria-label="Send"]', 'form > button:nth-of-type(2)'], description: 'Send button' });
  });
});
