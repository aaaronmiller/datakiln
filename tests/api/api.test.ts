/** The HTTP service, exercised through real requests against a real instance. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Issue, Molecule, Plan, QueueState, RunEvent, RunRecord, RunSummary, SelectorRegistry, Workflow, WorkflowBundle } from '@datakiln/schema';
import { loadConfig } from '../../apps/server/src/config.ts';
import { type TestService, explain, startTestService } from '../support/service.ts';

let service: TestService;

beforeAll(async () => {
  service = await startTestService({ DATAKILN_SECRET_VAULT_TOKEN: 'EXAMPLE_FAKE_SECRET_vault_token', GEMINI_API_KEY: 'EXAMPLE_FAKE_API_KEY' });
});

afterAll(async () => {
  await service.dispose();
});

const T = '2026-01-01T00:00:00.000Z';
function flow(id: string, nodes: Workflow['nodes'], edges: Workflow['edges'] = [], extra: Partial<Workflow> = {}): Workflow {
  return { schema: 'datakiln.workflow/v1', id, name: id, description: '', tags: [], revision: 0, inputs: [], nodes, edges, settings: {}, created_at: T, updated_at: T, ...extra };
}
const atom = (id: string, ref: string, params: Record<string, unknown>, x = 0): Workflow['nodes'][number] => ({ id, kind: 'atom', ref, version: 1, params, position: { x, y: 0 } });
const wire = (from: string, port: string, to: string): Workflow['edges'][number] => ({ id: `${from}-${to}`, from: { node: from, port }, to: { node: to, port: 'in' } });
const delayFlow = (id: string, ms: number): Workflow => flow(id, [atom('wait', 'flow.delay', { ms }), atom('note', 'io.log', { message: 'done' }, 200)], [wire('wait', 'out', 'note')]);
const codes = (issues: Issue[]): string[] => issues.filter((i) => i.severity === 'error').map((i) => i.code).sort();

describe('service', () => {
  test('SPEC-001: the registry is published with every primitive', async () => {
    const { body } = await service.api<{ schema: string; hash: string; atoms: { id: string; version: number; family: string; summary: string; params: object; inputs: unknown[]; outputs: unknown[] }[] }>('/registry');
    expect(body.schema).toBe('datakiln.registry/v1');
    expect(body.atoms.length).toBe(34);
    for (const a of body.atoms) expect(typeof a.id === 'string' && typeof a.version === 'number' && typeof a.family === 'string' && typeof a.summary === 'string' && typeof a.params === 'object' && Array.isArray(a.inputs) && Array.isArray(a.outputs)).toBe(true);
  });

  test('SPEC-095: the service reports which credentials exist, never their values', async () => {
    const { body } = await service.api<{ secrets: string[]; providers: Record<string, boolean> }>('/health');
    expect(body.secrets).toEqual(['VAULT_TOKEN']);
    expect(body.providers).toEqual({ gemini: true, anthropic: false, openai_compatible: false, practice: true });
    expect(JSON.stringify(body)).not.toContain('EXAMPLE_FAKE_SECRET_vault_token');
    expect(JSON.stringify(body)).not.toContain('EXAMPLE_FAKE_API_KEY');
  });

  test('SPEC-096: the service listens on the local address unless told otherwise, and refuses foreign hosts and sites', async () => {
    expect(loadConfig({}).host).toBe('127.0.0.1');
    expect(loadConfig({}).exposed).toBe(false);
    expect(loadConfig({ DATAKILN_HOST: '0.0.0.0' }).exposed).toBe(true);
    expect(service.origin.startsWith('http://127.0.0.1:')).toBe(true);
    const rebinding = await service.api<{ error: { code: string } }>('/health', { headers: { host: 'attacker.example:4777' } });
    expect(rebinding.status).toBe(403);
    expect(rebinding.body.error.code).toBe('FORBIDDEN_HOST');
    const crossSite = await service.api<{ error: { code: string } }>('/runs', { body: { workflow_id: 'gemini-deep-research' }, headers: { origin: 'https://attacker.example' } });
    expect(crossSite.status).toBe(403);
    expect(crossSite.body.error.code).toBe('FORBIDDEN_ORIGIN');
    const extension = await service.api('/workflows', { headers: { origin: 'chrome-extension://abcdefghijklmnop' } });
    expect(extension.status).toBe(200);
  });
});

describe('documents', () => {
  test('SPEC-010: validating, saving and running report the same issue codes for the same document', async () => {
    const broken = flow('broken-flow', [atom('open', 'page.goto', {}), atom('ghost', 'page.teleport', { target: 'x' }, 200), atom('read', 'page.extract', { target: '{{steps.later.value}}' }, 400)], [wire('open', 'nowhere', 'read')]);
    const validated = await service.api<{ issues: Issue[] }>('/workflows/validate', { body: broken });
    const saved = await service.api<{ workflow: Workflow; issues: Issue[] }>('/workflows', { body: broken });
    expect(saved.status).toBe(201);
    const ran = await service.api<{ error: { code: string; issues: Issue[] } }>('/runs', { body: { workflow_id: 'broken-flow' } });
    expect(ran.status).toBe(422);
    expect(ran.body.error.code).toBe('INVALID_DOCUMENT');
    const expected = codes(validated.body.issues);
    expect(expected).toEqual(expect.arrayContaining(['PARAM_REQUIRED', 'UNKNOWN_ATOM', 'UNKNOWN_PORT']));
    expect(codes(saved.body.issues)).toEqual(expected);
    expect(codes(ran.body.error.issues)).toEqual(expected);
    const planned = await service.api<{ ok: boolean; issues: Issue[] }>('/workflows/plan', { body: broken });
    expect(planned.body.ok).toBe(false);
    expect(codes(planned.body.issues)).toEqual(expected);
  });

  test('SPEC-014: each save raises the revision by one and keeps every earlier revision', async () => {
    const first = (await service.api<{ workflow: Workflow }>('/workflows', { body: flow('rev-flow', [atom('a', 'data.value', { value: 'one' })]) })).body.workflow;
    expect(first.revision).toBe(1);
    const second = (await service.api<{ workflow: Workflow }>('/workflows/rev-flow', { method: 'PUT', body: { ...first, nodes: [atom('a', 'data.value', { value: 'two' })] } })).body.workflow;
    expect(second.revision).toBe(2);
    const third = (await service.api<{ workflow: Workflow }>('/workflows/rev-flow', { method: 'PUT', body: { ...second, name: 'Renamed' } })).body.workflow;
    expect(third.revision).toBe(3);
    const list = (await service.api<{ revision: number }[]>('/workflows/rev-flow/revisions')).body;
    expect(list.map((r) => r.revision)).toEqual([3, 2, 1]);
    const one = (await service.api<Workflow>('/workflows/rev-flow/revisions/1')).body;
    expect(one.nodes[0]!.params.value).toBe('one');
    const two = (await service.api<Workflow>('/workflows/rev-flow/revisions/2')).body;
    expect(two.nodes[0]!.params.value).toBe('two');
    // A save that started from an older revision is refused rather than silently replacing newer work.
    const stale = await service.api<{ error: { code: string } }>('/workflows/rev-flow', { method: 'PUT', body: { ...first, name: 'Stale' } });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('REVISION_CONFLICT');
    const forced = await service.api<{ workflow: Workflow }>('/workflows/rev-flow', { method: 'PUT', body: { document: { ...first, name: 'Forced' }, force: true } });
    expect(forced.body.workflow.revision).toBe(4);
  });

  test('SPEC-013: an exported workflow imports to an equal document', async () => {
    const original = service.store.workflow('transcript-to-research');
    const bundle = (await service.api<WorkflowBundle>('/workflows/transcript-to-research/export')).body;
    expect(bundle.schema).toBe('datakiln.bundle/v1');
    expect(bundle.molecules.map((m) => m.id)).toEqual(['gemini-deep-research', 'youtube-open-transcript']);
    const other = await startTestService({}, {});
    try {
      await other.api('/workflows/transcript-to-research', { method: 'DELETE' });
      for (const id of ['gemini-deep-research', 'youtube-open-transcript']) await other.api(`/molecules/${id}?force=1`, { method: 'DELETE' });
      const imported = await other.api<{ workflow: Workflow; molecules_imported: string[]; issues: Issue[] }>('/workflows/import', { body: bundle });
      expect(imported.status).toBe(201);
      expect(imported.body.molecules_imported).toEqual(['gemini-deep-research', 'youtube-open-transcript']);
      expect(imported.body.issues).toEqual([]);
      const copy = imported.body.workflow;
      const essentials = (w: Workflow) => ({ id: w.id, nodes: w.nodes.map((n) => ({ id: n.id, kind: n.kind, ref: n.ref, params: n.params, position: n.position })), edges: w.edges, inputs: w.inputs, settings: w.settings });
      expect(essentials(copy)).toEqual(essentials(original));
    } finally {
      await other.dispose();
    }
  });

  test('SPEC-015: a plan is derived and shown without starting a run', async () => {
    const before = (await service.api<RunSummary[]>('/runs')).body.length;
    const { body } = await service.api<{ ok: boolean; plan: Plan }>('/workflows/youtube-transcript-analysis/plan');
    expect(body.ok).toBe(true);
    expect(body.plan.steps.map((s) => s.id)).toEqual([
      'transcript/video_id', 'transcript/bad_link', 'transcript/open', 'transcript/consent', 'transcript/title', 'transcript/expand', 'transcript/show', 'transcript/wait_lines', 'transcript/wait_settled', 'transcript/lines', 'transcript/tidy',
      'save_transcript', 'prompt', 'analyse', 'save_analysis',
    ]);
    expect(body.plan.groups.transcript!.molecule).toBe('youtube-open-transcript');
    expect((await service.api<RunSummary[]>('/runs')).body.length).toBe(before);
  });

  test('SPEC-016: a primitive version the registry does not offer is an issue, and the workflow does not run', async () => {
    const future = flow('future-flow', [{ ...atom('a', 'data.value', { value: 1 }), version: 9 }]);
    const validated = await service.api<{ issues: Issue[] }>('/workflows/validate', { body: future });
    expect(codes(validated.body.issues)).toEqual(['VERSION_UNAVAILABLE']);
    const ran = await service.api<{ error: { issues: Issue[] } }>('/runs', { body: { workflow: future } });
    expect(ran.status).toBe(422);
    expect(codes(ran.body.error.issues)).toEqual(['VERSION_UNAVAILABLE']);
  });

  test('SPEC-020, SPEC-024: a saved molecule is one node, and reordering its steps changes the next plan', async () => {
    const molecule: Molecule = {
      schema: 'datakiln.molecule/v1', id: 'shout', name: 'Shout', description: '', tags: [], revision: 0,
      params: [{ name: 'suffix', label: 'Suffix', type: 'string', default: '!' }],
      steps: [
        { id: 'tidy', atom: 'data.clean', atom_version: 1, params: { text: '{{input}}' } },
        { id: 'loud', atom: 'data.template', atom_version: 1, params: { template: '{{input | upper}}{{params.suffix}}' } },
      ],
      outputs: [],
    };
    const savedMolecule = (await service.api<{ molecule: Molecule; issues: Issue[] }>('/molecules', { body: molecule })).body;
    expect(savedMolecule.issues).toEqual([]);
    const user = flow('uses-shout', [atom('say', 'data.value', { value: '  hello  ' }), { id: 'shout', kind: 'molecule', ref: 'shout', params: { suffix: '?' }, position: { x: 200, y: 0 } }], [wire('say', 'value', 'shout')]);
    await service.api('/workflows', { body: user });
    const plan1 = (await service.api<{ plan: Plan }>('/workflows/uses-shout/plan')).body.plan;
    expect(plan1.steps.map((s) => s.id)).toEqual(['say', 'shout/tidy', 'shout/loud']);
    const run = await service.run({ workflow_id: 'uses-shout' });
    expect(explain(run)).toBe('succeeded');
    expect(run.steps.find((s) => s.step === 'shout/loud')!.outputs!.value).toBe('HELLO?');
    const used = (await service.api<{ used_by: string[] }>('/molecules/shout')).body.used_by;
    expect(used).toEqual(['uses-shout']);
    const refused = await service.api<{ error: { code: string } }>('/molecules/shout', { method: 'DELETE' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('MOLECULE_IN_USE');
    await service.api('/molecules/shout', { method: 'PUT', body: { ...savedMolecule.molecule, steps: [...savedMolecule.molecule.steps].reverse() } });
    const plan2 = (await service.api<{ plan: Plan }>('/workflows/uses-shout/plan')).body.plan;
    expect(plan2.steps.map((s) => s.id)).toEqual(['say', 'shout/loud', 'shout/tidy']);
  });

  test('SPEC-023: a molecule runs on its own with supplied parameters and input', async () => {
    const run = await service.run({ molecule_id: 'shout', params: { suffix: ' :)' }, input: 'quiet words' });
    expect(explain(run)).toBe('succeeded');
    expect(run.origin).toBe('molecule');
    expect(run.steps.filter((s) => s.group === 'molecule').map((s) => s.status)).toEqual(['succeeded', 'succeeded']);
    const events = await service.events(run.id);
    expect(events[0]!.type).toBe('run.started');
    expect(events.at(-1)!.type).toBe('run.finished');
    const stored = JSON.parse(await readFile(join(service.dataDir, 'runs', run.id, 'run.json'), 'utf8')) as RunRecord;
    expect(stored.status).toBe('succeeded');
    const practiceRun = await service.run({ molecule_id: 'youtube-open-transcript', params: { url: 'https://www.youtube.com/watch?v=glaze000002' }, profile: 'practice' });
    expect(explain(practiceRun)).toBe('succeeded');
  }, 60_000);

  test('SPEC-050: one registry holds sites with a base address and keys with ordered alternatives, and a page step addresses an element by key', async () => {
    const { registry } = (await service.api<{ registry: SelectorRegistry }>('/selectors')).body;
    const sites = Object.values(registry.sites);
    expect(sites.length).toBeGreaterThanOrEqual(2);
    for (const site of sites) {
      expect(site.base_url).toMatch(/^https?:\/\//);
      const keys = Object.values(site.keys);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(key.candidates.length).toBeGreaterThan(0);
        expect(key.candidates.every((candidate) => typeof candidate === 'string' && candidate.trim() !== '')).toBe(true);
      }
    }
    // A step that names only the key, never a selector, finds the element.
    const byKey = flow('by-key', [atom('open', 'page.goto', { url: '{{sites.youtube.base_url}}/watch?v=dQw4w9WgXcQ' }), atom('title', 'page.extract', { target: '@youtube.video_title', what: 'text' }, 200)], [wire('open', 'url', 'title')]);
    const run = await service.run({ workflow: byKey, profile: 'practice' });
    expect(explain(run)).toBe('succeeded');
    expect(String(run.steps.find((step) => step.step === 'title')?.outputs?.value ?? '')).toContain('Kiln');
  }, 60_000);

  test('SPEC-055: saving the selector registry raises its version, and run records state the version and profile used', async () => {
    const before = (await service.api<{ registry: SelectorRegistry }>('/selectors')).body.registry;
    const edited = structuredClone(before);
    edited.sites.youtube!.keys.video_title!.candidates.push('h1.title');
    const saved = await service.api<{ registry: SelectorRegistry }>('/selectors', { method: 'PUT', body: edited });
    expect(saved.body.registry.version).toBe(before.version + 1);
    const run = await service.run({ workflow: flow('tiny', [atom('a', 'data.value', { value: 1 })]), profile: 'practice' });
    expect(run.selectors_version).toBe(before.version + 1);
    expect(run.profile).toBe('practice');
    const stale = await service.api<{ error: { code: string } }>('/selectors', { method: 'PUT', body: before });
    expect(stale.status).toBe(409);
    const picked = await service.api<{ target: string; registry: SelectorRegistry }>('/selectors/keys', { body: { site: 'example', key: 'heading', candidates: ['h1', 'main h1'], base_url: 'https://example.com' } });
    expect(picked.status).toBe(201);
    expect(picked.body.target).toBe('@example.heading');
    expect(picked.body.registry.sites.example!.keys.heading!.candidates).toEqual(['h1', 'main h1']);
  });

  test('SPEC-054: testing a key against a page reports the matches of each alternative', async () => {
    const { status, body } = await service.api<{ url: string; results: { candidate: string; count: number; visible: number; error?: string }[] }>('/selectors/test', {
      body: { url: 'https://www.youtube.com/watch?v=kiln0000001', profile: 'practice', candidates: ['ytd-watch-metadata #title h1', 'h1.nope', 'button', 'bad >>> selector['] },
    });
    expect(status).toBe(200);
    expect(body.url).toContain('/practice/youtube/watch?v=kiln0000001');
    expect(body.results[0]).toMatchObject({ candidate: 'ytd-watch-metadata #title h1', count: 1, visible: 1 });
    expect(body.results[1]).toMatchObject({ count: 0 });
    expect(body.results[2]!.count).toBeGreaterThan(1);
    expect(body.results[3]!.error).toBeDefined();
  }, 60_000);
});

describe('runs', () => {
  test('SPEC-038: runs beyond the configured maximum wait in a queue and start in request order', async () => {
    await service.api('/settings', { method: 'PUT', body: { max_concurrent_runs: 1 } });
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      const created = await service.api<{ run: RunRecord }>('/runs', { body: { workflow: delayFlow(`queue-${n}`, 500) } });
      expect(created.status).toBe(202);
      ids.push(created.body.run.id);
    }
    const queue = (await service.api<QueueState>('/queue')).body;
    expect(queue.max).toBe(1);
    expect(queue.active.map((r) => r.id)).toEqual([ids[0]!]);
    expect(queue.queued.map((r) => r.id)).toEqual([ids[1]!, ids[2]!]);
    expect(queue.queued.map((r) => r.queue_position)).toEqual([1, 2]);
    const records = await Promise.all(ids.map((id) => service.runs.wait(id)));
    expect(records.map((r) => r.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
    const starts = records.map((r) => Date.parse(r.started_at!));
    const ends = records.map((r) => Date.parse(r.finished_at!));
    expect(starts[1]!).toBeGreaterThanOrEqual(ends[0]!);
    expect(starts[2]!).toBeGreaterThanOrEqual(ends[1]!);
    await service.api('/settings', { method: 'PUT', body: { max_concurrent_runs: 3 } });
  }, 30_000);

  test('SPEC-039: events arrive on the stream in order, each with a sequence number and a time, as they happen', async () => {
    const created = await service.api<{ run: RunRecord }>('/runs', { body: { workflow: delayFlow('stream-flow', 600) } });
    const id = created.body.run.id;
    const response = await fetch(`${service.origin}/api/v1/runs/${id}/stream`);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const received: { event: RunEvent; at: number }[] = [];
    let buffer = '';
    let ended = false;
    while (!ended) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const name = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (name === 'end') ended = true;
        else if (name === 'run' && data) received.push({ event: JSON.parse(data) as RunEvent, at: Date.now() });
      }
    }
    const types = received.map((r) => r.event.type);
    expect(types[0]).toBe('run.started');
    expect(types.at(-1)).toBe('run.finished');
    expect(types).toEqual(expect.arrayContaining(['step.started', 'step.succeeded']));
    expect(received.map((r) => r.event.seq)).toEqual(received.map((_, i) => i + 1));
    for (const r of received) {
      expect(Number.isNaN(Date.parse(r.event.ts))).toBe(false);
      expect(r.at - Date.parse(r.event.ts)).toBeLessThan(1000);
    }
    // A later subscriber is replayed the same events from the stored log.
    const replay = await (await fetch(`${service.origin}/api/v1/runs/${id}/stream`)).text();
    expect(replay.match(/^event: run$/gm)?.length).toBe(received.length);
    expect(replay).toContain('event: end');
  }, 30_000);

  test('SPEC-035: cancelling stops a run before its next step and records it as cancelled within five seconds', async () => {
    const created = await service.api<{ run: RunRecord }>('/runs', { body: { workflow: delayFlow('cancel-flow', 20_000) } });
    const id = created.body.run.id;
    await new Promise((r) => setTimeout(r, 300));
    const asked = Date.now();
    await service.api(`/runs/${id}/cancel`, { method: 'POST' });
    const record = await service.runs.wait(id);
    expect(Date.now() - asked).toBeLessThan(5000);
    expect(record.status).toBe('cancelled');
    expect(record.steps.find((s) => s.step === 'note')!.status).not.toBe('succeeded');
  }, 30_000);

  test('SPEC-060: a run that ends in any state leaves a record, an event log and an artifact index', async () => {
    const ok = await service.run({ workflow: flow('ends-ok', [atom('a', 'data.value', { value: 'kept' }), atom('save', 'io.export', { content: '{{input}}', name: 'note', format: 'txt' }, 200)], [wire('a', 'value', 'save')]) });
    const failed = await service.run({ workflow: flow('ends-failed', [atom('stop', 'flow.fail', { message: 'on purpose' })]) });
    const created = await service.api<{ run: RunRecord }>('/runs', { body: { workflow: delayFlow('ends-cancelled', 20_000) } });
    await new Promise((r) => setTimeout(r, 200));
    await service.api(`/runs/${created.body.run.id}/cancel`, { method: 'POST' });
    const cancelled = await service.runs.wait(created.body.run.id);
    expect([ok.status, failed.status, cancelled.status]).toEqual(['succeeded', 'failed', 'cancelled']);
    for (const run of [ok, failed, cancelled]) {
      const dir = join(service.dataDir, 'runs', run.id);
      expect(existsSync(join(dir, 'run.json'))).toBe(true);
      expect(existsSync(join(dir, 'events.jsonl'))).toBe(true);
      expect(existsSync(join(dir, 'plan.json'))).toBe(true);
      const index = JSON.parse(await readFile(join(dir, 'artifacts', 'index.json'), 'utf8')) as { artifacts: { name: string; kind: string; bytes: number; step: string }[] };
      expect(index.artifacts.length).toBe(run.artifacts.length);
    }
    const index = JSON.parse(await readFile(join(service.dataDir, 'runs', ok.id, 'artifacts', 'index.json'), 'utf8')) as { artifacts: { name: string; kind: string; bytes: number; step: string }[] };
    expect(index.artifacts).toEqual([expect.objectContaining({ name: 'note.txt', kind: 'text', bytes: 5, step: 'save' })]);
    const download = await fetch(`${service.origin}/api/v1/runs/${ok.id}/artifacts/note.txt?download=1`);
    expect(await download.text()).toBe('kept\n');
    expect(download.headers.get('content-disposition')).toContain('note.txt');
    const escape = await fetch(`${service.origin}/api/v1/runs/${ok.id}/artifacts/..%2Frun.json`);
    expect(escape.status).toBe(404);
    expect(failed.error).toMatchObject({ code: 'STEP_FAILED', step: 'stop', atom: 'flow.fail', attempts: 1 });
  }, 30_000);

  test('SPEC-040: after a restart earlier runs are still returned, and a run that was active is shown as interrupted', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'dk-restart-'));
    const first = await startTestService({}, { dataDir, keep: true });
    const done = await first.run({ workflow: flow('before-restart', [atom('a', 'data.value', { value: 'survives' }), atom('save', 'io.export', { content: '{{input}}', name: 'kept', format: 'txt' }, 200)], [wire('a', 'value', 'save')]) });
    expect(done.status).toBe('succeeded');
    const doneEvents = await first.events(done.id);
    await first.dispose();
    // Leave a run on disk exactly as a stopped process would: still marked as running, with its log cut short.
    const orphan = 'run_zzzzzzzz_orphan';
    await cp(join(dataDir, 'runs', done.id), join(dataDir, 'runs', orphan), { recursive: true });
    const record = JSON.parse(await readFile(join(dataDir, 'runs', orphan, 'run.json'), 'utf8')) as RunRecord;
    await writeFile(join(dataDir, 'runs', orphan, 'run.json'), JSON.stringify({ ...record, id: orphan, status: 'running', finished_at: undefined, steps: [], artifacts: [] }));
    const lines = (await readFile(join(dataDir, 'runs', orphan, 'events.jsonl'), 'utf8')).split('\n').filter(Boolean);
    await writeFile(join(dataDir, 'runs', orphan, 'events.jsonl'), `${lines.slice(0, 2).join('\n')}\n`);

    const second = await startTestService({}, { dataDir });
    try {
      const again = (await second.api<{ run: RunRecord }>(`/runs/${done.id}`)).body.run;
      expect(again.status).toBe('succeeded');
      expect(again.artifacts).toHaveLength(1);
      expect((await second.events(done.id)).length).toBe(doneEvents.length);
      expect(await (await fetch(`${second.origin}/api/v1/runs/${done.id}/artifacts/kept.txt`)).text()).toBe('survives\n');
      const interrupted = (await second.api<{ run: RunRecord }>(`/runs/${orphan}`)).body.run;
      expect(interrupted.status).toBe('interrupted');
      expect(interrupted.steps.find((s) => s.step === 'a')!.status).toBe('failed');
      expect(interrupted.steps.find((s) => s.step === 'save')!.status).toBe('waiting');
      const list = (await second.api<RunSummary[]>('/runs')).body;
      expect(list.map((r) => r.status).sort()).toEqual(['interrupted', 'succeeded']);
    } finally {
      await second.dispose();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 30_000);
});
