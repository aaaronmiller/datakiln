import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ATOM_IDS, type RunRecord } from '@datakiln/schema';
import { RunRecorder, assertHandlersComplete, handlers, readEvents } from '../src/index.ts';
import { edge, group, molecule, node, run, workflow } from './helpers.ts';

describe('registry and implementations', () => {
  test('SPEC-002: the table implements exactly the registry', () => {
    expect(Object.keys(handlers).sort()).toEqual([...ATOM_IDS].sort());
    expect(() => assertHandlersComplete(handlers)).not.toThrow();
  });

  test('SPEC-002: a missing or unregistered implementation is refused', async () => {
    const { 'io.log': _dropped, ...missing } = handlers;
    expect(() => assertHandlersComplete(missing)).toThrow(/no implementation for: io\.log/);
    expect(() => assertHandlersComplete({ ...handlers, 'page.teleport': () => ({}) })).toThrow(/without a registry entry: page\.teleport/);
    const wf = workflow([node('a', 'data.value', { value: 1 })]);
    await expect(run(wf, { handlers: missing as never })).rejects.toThrow(/disagree/);
  });
});

describe('execution order and data flow', () => {
  test('SPEC-030: steps run in plan order; outputs travel by wire and by reference', async () => {
    const wf = workflow(
      [
        node('greeting', 'data.value', { value: 'hello' }),
        node('shout', 'data.eval', { expression: 'input.upper()' }),
        node('both', 'data.template', { template: '{{input}} / {{steps.greeting.value}} / {{inputs.who}}' }),
      ],
      [edge('greeting', 'shout'), edge('shout', 'both')],
      { inputs: [{ name: 'who', label: 'Who', kind: 'text', required: true }] },
    );
    const ran = await run(wf, { inputs: { who: 'Ice' } });
    expect(ran.result.status).toBe('succeeded');
    expect(ran.of('step.started').map((e) => e.step)).toEqual(ran.plan.steps.map((s) => s.id));
    expect(ran.result.outputs.both?.value).toBe('HELLO / hello / Ice');
  });

  test('a required input that is missing fails the run before any step', async () => {
    const wf = workflow([node('a', 'data.template', { template: '{{inputs.url}}' })], [], { inputs: [{ name: 'url', label: 'Address', kind: 'url', required: true }] });
    const ran = await run(wf);
    expect(ran.result.status).toBe('failed');
    expect(ran.result.error?.code).toBe('PARAM_INVALID');
    expect(ran.of('step.started')).toHaveLength(0);
  });

  test('SPEC-032: only the chosen branch runs; the other is recorded as skipped', async () => {
    const wf = workflow(
      [
        node('n', 'data.value', { value: 7 }),
        node('big', 'flow.if', { condition: 'input > 5' }),
        node('yes', 'data.template', { template: 'big {{input}}' }),
        node('no', 'data.template', { template: 'small {{input}}' }),
        node('after_no', 'data.template', { template: 'after {{input}}' }),
        node('joined', 'data.merge', { mode: 'text' }),
      ],
      [edge('n', 'big'), edge('big.true', 'yes'), edge('big.false', 'no'), edge('no', 'after_no'), edge('yes', 'joined'), edge('after_no', 'joined')],
    );
    const ran = await run(wf);
    expect(ran.result.status).toBe('succeeded');
    expect(ran.status('yes')).toBe('succeeded');
    expect(ran.status('no')).toBe('skipped');
    expect(ran.status('after_no')).toBe('skipped');
    expect(ran.of('step.skipped').map((e) => e.step)).toEqual(['no', 'after_no']);
    expect(ran.of('step.started').map((e) => e.step)).not.toContain('no');
    expect(ran.result.outputs.joined?.value).toBe('big 7');
  });
});

describe('failure, retries, time limits and cancelling', () => {
  const failing = { ...handlers, 'io.log': () => { throw new Error('the log is broken'); } } as typeof handlers;

  test('SPEC-033: a step that keeps failing ends the run with step, primitive, attempts and reason', async () => {
    const wf = workflow(
      [node('a', 'data.value', { value: 'x' }), node('b', 'io.log', { message: 'hi' }, { policy: { retries: 2, retry_delay_ms: 10 } }), node('c', 'data.template', { template: 'never' })],
      [edge('a', 'b'), edge('b.out', 'c')],
    );
    const ran = await run(wf, { handlers: failing });
    expect(ran.result.status).toBe('failed');
    expect(ran.result.error).toMatchObject({ step: 'b', node: 'b', atom: 'io.log', attempts: 3, code: 'STEP_FAILED', message: 'the log is broken' });
    expect(ran.of('step.retrying')).toHaveLength(2);
    expect(ran.of('step.started').filter((e) => e.step === 'b').map((e) => e.attempt)).toEqual([1, 2, 3]);
    expect(ran.status('c')).toBe('waiting');
    expect(ran.of('run.finished')[0]?.status).toBe('failed');
  });

  test('SPEC-033: a step marked "continue on failure" lets later steps run', async () => {
    const wf = workflow(
      [node('b', 'io.log', { message: 'hi' }, { policy: { on_error: 'continue' } }), node('c', 'data.template', { template: 'still here' })],
      [edge('b.out', 'c')],
    );
    const ran = await run(wf, { handlers: failing });
    expect(ran.result.status).toBe('succeeded');
    expect(ran.status('b')).toBe('failed');
    expect(ran.result.outputs.c?.value).toBe('still here');
  });

  test('SPEC-034: a step that passes its time limit fails with a timeout', async () => {
    const wf = workflow([node('wait', 'flow.delay', { ms: 5000 }, { policy: { timeout_ms: 200 } })]);
    const began = Date.now();
    const ran = await run(wf);
    expect(Date.now() - began).toBeLessThan(2000);
    expect(ran.result.status).toBe('failed');
    expect(ran.result.error?.code).toBe('TIMEOUT');
  });

  test('SPEC-035: cancelling stops the run before the next step, within five seconds', async () => {
    const wf = workflow([node('wait', 'flow.delay', { ms: 20000 }), node('next', 'data.template', { template: 'never' })], [edge('wait.out', 'next')]);
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 150);
    const began = Date.now();
    const ran = await run(wf, { signal: abort.signal });
    expect(Date.now() - began).toBeLessThan(5000);
    expect(ran.result.status).toBe('cancelled');
    expect(ran.status('next')).toBe('waiting');
    expect(ran.of('run.finished')[0]?.status).toBe('cancelled');
  });

  test('flow.fail stops the workflow with its message', async () => {
    const ran = await run(workflow([node('stop', 'flow.fail', { message: 'Nothing to do.' })]));
    expect(ran.result.error).toMatchObject({ code: 'STEP_FAILED', message: 'Nothing to do.' });
  });
});

describe('events and records', () => {
  test('SPEC-039: events are ordered, numbered and timed, and cover the life of the run', async () => {
    const wf = workflow([node('text', 'data.value', { value: 'body' }), node('save', 'io.export', { name: 'note', format: 'txt' })], [edge('text', 'save')]);
    const ran = await run(wf);
    expect(ran.events.map((e) => e.seq)).toEqual(ran.events.map((_e, i) => i + 1));
    expect(ran.events.every((e) => !Number.isNaN(Date.parse(e.ts)) && e.run_id === 'run_test')).toBe(true);
    expect(ran.events.map((e) => e.type)).toEqual(['run.started', 'step.started', 'step.succeeded', 'step.started', 'artifact.created', 'step.succeeded', 'run.finished']);
  });

  test('SPEC-060: the recorder stores the record, the event log and the artifact index', async () => {
    const wf = workflow([node('text', 'data.value', { value: 'body' }), node('save', 'io.export', { name: 'note', format: 'txt' })], [edge('text', 'save')]);
    const dir = await mkdtemp(join(tmpdir(), 'dk-rec-'));
    const seed: RunRecord = {
      schema: 'datakiln.run/v1', id: 'run_test', status: 'queued', workflow: { id: 'test-flow', name: 'Test flow', revision: 4 }, origin: 'inline', trigger: 'api',
      inputs: {}, profile: '', session: '', selectors_version: 1, registry_hash: 'x', created_at: new Date().toISOString(), steps: [], artifacts: [], generator: { name: 'DataKiln', version: '2.0.0' },
    };
    const recorder = new RunRecorder(dir, seed);
    const { compileWorkflow, emptySelectors } = await import('@datakiln/schema');
    const compiled = compileWorkflow(wf, { molecules: {}, selectors: emptySelectors() });
    if (!compiled.ok) throw new Error('compile');
    await recorder.open(compiled.plan);
    const { runPlan } = await import('../src/index.ts');
    const result = await runPlan({ runId: 'run_test', plan: compiled.plan, selectors: emptySelectors(), origin: 'http://127.0.0.1:1', runDir: dir, env: {}, onEvent: recorder.event });
    const record = await recorder.close(result);
    expect(record.status).toBe('succeeded');
    const onDisk = JSON.parse(await readFile(join(dir, 'run.json'), 'utf8')) as RunRecord;
    expect(onDisk.status).toBe('succeeded');
    expect(onDisk.steps.map((s) => s.status)).toEqual(['succeeded', 'succeeded']);
    const index = JSON.parse(await readFile(join(dir, 'artifacts', 'index.json'), 'utf8')) as { artifacts: Record<string, unknown>[] };
    expect(index.artifacts).toHaveLength(1);
    expect(index.artifacts[0]).toMatchObject({ name: 'note.txt', kind: 'text', step: 'save', bytes: 5 });
    const events = await readEvents(dir);
    expect(events[0]?.type).toBe('run.started');
    expect(events.at(-1)?.type).toBe('run.finished');
    expect((await readEvents(dir, 3)).every((e) => e.seq > 3)).toBe(true);
    expect(existsSync(join(dir, 'plan.json'))).toBe(true);
  });
});

describe('molecules and repetition', () => {
  const ask = molecule(
    'ask',
    [
      { id: 'compose', atom: 'data.template', atom_version: 1, params: { template: '{{params.prefix}}: {{input}}' } },
      { id: 'loud', atom: 'data.eval', atom_version: 1, params: { expression: 'input.upper()' } },
    ],
    { params: [{ name: 'prefix', label: 'Prefix', type: 'string', default: 'Q' }], outputs: [{ name: 'answer', from: 'loud.value' }] },
  );

  test('SPEC-021: inner steps of a group are listed in order and attributed to it', async () => {
    const wf = workflow([node('q', 'data.value', { value: 'why' }), group('asked', 'ask', { prefix: 'Ask' })], [edge('q', 'asked')]);
    const ran = await run(wf, { molecules: [ask] });
    expect(ran.result.status).toBe('succeeded');
    expect(ran.result.steps.map((s) => s.step)).toEqual(['q', 'asked/compose', 'asked/loud']);
    expect(ran.result.steps.filter((s) => s.group === 'asked').map((s) => s.molecule)).toEqual(['ask', 'ask']);
    expect(ran.result.outputs.asked?.answer).toBe('ASK: WHY');
  });

  test('SPEC-025: repeat runs the group once per item, in order, up to the maximum', async () => {
    const wf = workflow(
      [node('list', 'data.value', { value: ['one', 'two', 'three', 'four'] }), node('loop', 'flow.each', { molecule: 'ask', bindings: { prefix: 'Item {{index + 1}}' }, max_items: 3 })],
      [edge('list', 'loop')],
    );
    const ran = await run(wf, { molecules: [ask] });
    expect(ran.result.status).toBe('succeeded');
    expect(ran.result.outputs.loop).toEqual({ items: ['ITEM 1: ONE', 'ITEM 2: TWO', 'ITEM 3: THREE'], count: 3 });
    expect(ran.result.steps.map((s) => s.step)).toEqual(['list', 'loop', 'loop[0]/compose', 'loop[0]/loud', 'loop[1]/compose', 'loop[1]/loud', 'loop[2]/compose', 'loop[2]/loud']);
  });

  test('repeat can leave out entries that fail', async () => {
    const picky = molecule('picky', [
      { id: 'check', atom: 'flow.fail', atom_version: 1, params: { message: 'no twos' }, when: 'input === "two"' },
      { id: 'keep', atom: 'data.template', atom_version: 1, params: { template: 'kept {{input}}' }, input_from: undefined },
    ]);
    const wf = workflow([node('list', 'data.value', { value: ['one', 'two', 'three'] }), node('loop', 'flow.each', { molecule: 'picky', on_item_error: 'skip' })], [edge('list', 'loop')]);
    const ran = await run(wf, { molecules: [picky] });
    expect(ran.result.status).toBe('succeeded');
    expect(ran.result.outputs.loop?.items).toEqual(['kept one', 'kept three']);
  });
});

describe('exports', () => {
  test('SPEC-061: a Markdown export opens with the full metadata block', async () => {
    const wf = workflow(
      [node('text', 'data.value', { value: '# Findings\n\nBody.' }), node('save', 'io.export', { name: 'Findings report', title: 'Findings: a "quoted" title', tags: 'research, video', metadata: { source: 'https://example.org/v' } })],
      [edge('text', 'save')],
    );
    const ran = await run(wf);
    expect(ran.result.status).toBe('succeeded');
    const artifact = ran.result.artifacts[0]!;
    expect(artifact).toMatchObject({ name: 'Findings-report.md', kind: 'markdown', step: 'save', path: 'artifacts/Findings-report.md' });
    const body = await readFile(join(ran.runDir, artifact.path), 'utf8');
    expect(body.startsWith('---\n')).toBe(true);
    const block = body.slice(4, body.indexOf('\n---\n', 4));
    for (const line of [
      'title: "Findings: a \\"quoted\\" title"',
      'run_id: "run_test"',
      'workflow_id: "test-flow"',
      'workflow_revision: 4',
      'selector_profile: "default"',
      'selector_registry_version: 1',
      'generator: "DataKiln"',
      'generator_version: "2.0.0"',
      'tags:\n  - "research"\n  - "video"',
      'source: "https://example.org/v"',
    ]) {
      expect(block).toContain(line);
    }
    expect(block).toMatch(/created: "\d{4}-\d{2}-\d{2}T/);
    expect(body.endsWith('# Findings\n\nBody.\n')).toBe(true);
  });

  test('SPEC-062: an export never overwrites, in the run or in the notes folder', async () => {
    const vault = await mkdtemp(join(tmpdir(), 'dk-vault-'));
    await writeFile(join(vault, 'note.md'), 'mine');
    const wf = workflow(
      [
        node('text', 'data.value', { value: 'first' }),
        node('one', 'io.export', { name: 'note', format: 'md', to_vault: true }),
        node('two', 'io.export', { name: 'note', format: 'md', to_vault: true }),
      ],
      [edge('text', 'one'), edge('text', 'two')],
    );
    const ran = await run(wf, { vaultDir: vault });
    expect(ran.result.status).toBe('succeeded');
    expect(ran.result.artifacts.map((a) => a.name)).toEqual(['note.md', 'note-2.md']);
    expect(await readFile(join(vault, 'note.md'), 'utf8')).toBe('mine');
    expect((await readdir(vault)).sort()).toEqual(['note-2.md', 'note-3.md', 'note.md']);
  });

  test('SPEC-062: writing to the notes folder without one configured is refused', async () => {
    const ran = await run(workflow([node('save', 'io.export', { content: 'x', name: 'n', to_vault: true })]));
    expect(ran.result.error?.code).toBe('EXPORT_REFUSED');
  });

  test('SPEC-097: a folder outside the artifact area fails the step and writes nothing', async () => {
    const wf = workflow([node('save', 'io.export', { content: 'x', name: 'escape', folder: '../../outside', format: 'txt' })]);
    const ran = await run(wf);
    expect(ran.result.status).toBe('failed');
    expect(ran.result.error?.code).toBe('EXPORT_REFUSED');
    expect(existsSync(join(ran.runDir, '..', 'outside'))).toBe(false);
    expect(await readdir(join(ran.runDir, 'artifacts'))).toEqual([]);
    const named = await run(workflow([node('save', 'io.export', { content: 'x', name: '../../up', format: 'txt' })]));
    expect(named.result.artifacts.map((a) => a.path)).toEqual(['artifacts/up.txt']);
  });
});

describe('credentials', () => {
  test('SPEC-095: a credential value never reaches events, step files or artifacts', async () => {
    const secret = 'EXAMPLE_FAKE_SECRET_api_token';
    const wf = workflow(
      [node('compose', 'data.template', { template: 'Authorization: {{secrets.API_TOKEN}}' }), node('say', 'io.log', {}), node('save', 'io.export', { name: 'dump', format: 'txt' })],
      [edge('compose', 'say'), edge('say.out', 'save')],
    );
    const ran = await run(wf, { env: { DATAKILN_SECRET_API_TOKEN: secret, GEMINI_API_KEY: 'EXAMPLE_FAKE_API_KEY' } });
    expect(ran.result.status).toBe('succeeded');
    expect(JSON.stringify(ran.events)).not.toContain(secret);
    expect(JSON.stringify(ran.result)).not.toContain(secret);
    expect(JSON.stringify(ran.events)).toContain('[redacted]');
    for (const file of await readdir(join(ran.runDir, 'steps'))) expect(await readFile(join(ran.runDir, 'steps', file), 'utf8')).not.toContain(secret);
    expect(await readFile(join(ran.runDir, 'artifacts', 'dump.txt'), 'utf8')).toBe('Authorization: [redacted]\n');
  });
});
