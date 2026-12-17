/**
 * SPEC-073: the reference workflows can be assembled by hand.
 *
 * The service starts with an empty library (selector registry only). Each molecule is then built in
 * the molecule editor from primitives, and each workflow is built on an empty canvas from those
 * molecules and further primitives. The included documents are used only as the script of what to
 * click and type, and as the expected result: the assembled documents must compile to the same
 * plan as the included ones and, when run, produce the same kinds of file.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Molecule, Plan, RunRecord, Workflow } from '@datakiln/schema';
import { ROOT, type TestService, startTestService } from '../support/service.ts';
import { type Workbench, assembleMolecule, assembleWorkflow, openWorkbench, renamed, runFromAssembler } from './support.ts';

const VIDEO = 'https://www.youtube.com/watch?v=kiln0000001';

async function included<T>(kind: 'workflows' | 'molecules', id: string): Promise<T> {
  return JSON.parse(await readFile(join(ROOT, 'library', kind, `${id}.json`), 'utf8')) as T;
}

let bench: Workbench;
let shipped: TestService;
/** Included identifier to the identifier the assembled copy was saved under. */
const molecules = new Map<string, string>();
const workflows = new Map<string, string>();

beforeAll(async () => {
  [bench, shipped] = await Promise.all([openWorkbench({ examples: false }), startTestService()]);
});

afterAll(async () => {
  await bench?.dispose();
  await shipped?.dispose();
});

/** The plan of an assembled workflow, with its identifiers mapped back to the included ones. */
async function comparablePlans(id: string): Promise<{ built: Plan; expected: Plan }> {
  const builtId = workflows.get(id)!;
  const { plan: built } = await bench.api<{ plan: Plan }>(`/workflows/${encodeURIComponent(builtId)}/plan`);
  const { body } = await shipped.api<{ plan: Plan }>(`/workflows/${id}/plan`);
  const names = new Map<string, string>([[builtId, id], ...[...molecules].map(([ref, own]) => [own, ref] as [string, string])]);
  return { built: renamed(built, names), expected: body.plan };
}

/** Revision counters record how often a document was saved, not what it does. */
function withoutRevisions<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, v: unknown) => (key === 'molecule_revision' ? undefined : v))) as T;
}

function expectSamePlan(built: Plan, expected: Plan): void {
  // The primitive sequence first, so a difference is reported in its most readable form.
  expect(built.steps.map((s) => `${s.id} ${s.atom}`)).toEqual(expected.steps.map((s) => `${s.id} ${s.atom}`));
  expect(built.steps).toEqual(expected.steps);
  expect(withoutRevisions(built.bodies)).toEqual(withoutRevisions(expected.bodies));
  expect(withoutRevisions(built.groups)).toEqual(withoutRevisions(expected.groups));
  expect(built.inputs).toEqual(expected.inputs);
  expect(built.settings).toEqual(expected.settings);
}

async function lastRun(workflowId: string): Promise<RunRecord> {
  const runs = await bench.api<RunRecord[]>(`/runs?workflow=${encodeURIComponent(workflowId)}`);
  expect(runs.length).toBeGreaterThan(0);
  return (await bench.api<{ run: RunRecord }>(`/runs/${runs[0]!.id}`)).run;
}

describe('assembling the reference workflows in the workbench', () => {
  test('the library starts with no workflow and no molecule', async () => {
    expect(await bench.api<unknown[]>('/workflows')).toEqual([]);
    expect(await bench.api<unknown[]>('/molecules')).toEqual([]);
  });

  test('the transcript molecule is assembled from primitives in the molecule editor', async () => {
    const reference = await included<Molecule>('molecules', 'youtube-open-transcript');
    const id = await assembleMolecule(bench, reference);
    molecules.set(reference.id, id);
    const { molecule, issues } = await bench.api<{ molecule: Molecule; issues: { severity: string }[] }>(`/molecules/${id}`);
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(molecule.steps.map((s) => `${s.id} ${s.atom}`)).toEqual(reference.steps.map((s) => `${s.id} ${s.atom}`));
    expect(molecule.params).toEqual(reference.params);
    expect(molecule.outputs.map((o) => ({ name: o.name, from: o.from }))).toEqual(reference.outputs.map((o) => ({ name: o.name, from: o.from })));
  }, 120_000);

  test('the research molecule is assembled from primitives in the molecule editor', async () => {
    const reference = await included<Molecule>('molecules', 'gemini-deep-research');
    const id = await assembleMolecule(bench, reference);
    molecules.set(reference.id, id);
    const { molecule, issues } = await bench.api<{ molecule: Molecule; issues: { severity: string }[] }>(`/molecules/${id}`);
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(molecule.steps.map((s) => `${s.id} ${s.atom}`)).toEqual(reference.steps.map((s) => `${s.id} ${s.atom}`));
    expect(molecule.steps.map((s) => s.policy ?? null)).toEqual(reference.steps.map((s) => s.policy ?? null));
  }, 120_000);

  test('SPEC-073, SPEC-083: the video transcript analysis, assembled on an empty canvas, compiles to the included plan, runs, and shows each node\'s state as it changes', async () => {
    const reference = await included<Workflow>('workflows', 'youtube-transcript-analysis');
    workflows.set(reference.id, await assembleWorkflow(bench, reference, molecules));
    const { built, expected } = await comparablePlans(reference.id);
    expectSamePlan(built, expected);

    // SPEC-083: note every state each node on the canvas passes through while the run executes,
    // and whether the node carried that state as a word at that moment.
    await bench.page.evaluate(() => {
      const seen: Record<string, string[]> = {};
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          const node = record.target instanceof Element ? record.target.closest('[data-node]') : null;
          const word = node?.getAttribute('data-state');
          if (!node || !word) continue;
          const labelled = (node.textContent ?? '').toLowerCase().includes(word);
          (seen[node.getAttribute('data-node') ?? ''] ??= []).push(labelled ? word : `${word} without a label`);
        }
      });
      observer.observe(document.querySelector('.canvas') ?? document.body, { subtree: true, attributes: true, attributeFilter: ['data-state'] });
      (window as unknown as { nodeStates: typeof seen }).nodeStates = seen;
    });
    const state = await runFromAssembler(bench, { url: VIDEO, provider: 'practice' });
    expect(state).toContain('succeeded');
    const seen = await bench.page.evaluate(() => (window as unknown as { nodeStates: Record<string, string[]> }).nodeStates);
    const everyState = Object.values(seen).flat();
    expect(Object.keys(seen).length).toBe(reference.nodes.length);
    expect(everyState.filter((word) => !['waiting', 'running', 'succeeded', 'failed', 'skipped'].includes(word))).toEqual([]);
    expect(everyState).toContain('running');
    for (const words of Object.values(seen)) expect(words.at(-1)).toBe('succeeded');
    const run = await lastRun(workflows.get(reference.id)!);
    const shippedRun = await shipped.run({ workflow_id: reference.id, inputs: { url: VIDEO, provider: 'practice' }, profile: 'practice' });
    expect(run.status).toBe('succeeded');
    expect(run.artifacts.map((a) => `${a.kind} ${a.name}`)).toEqual(shippedRun.artifacts.map((a) => `${a.kind} ${a.name}`));
    // When the run has ended, every node shows its final state as a word, not only as a colour.
    const states = await bench.page.locator('[data-node]').evaluateAll((nodes) => nodes.map((n) => [n.getAttribute('data-state'), (n.textContent ?? '').toLowerCase()] as const));
    expect(states.length).toBe(reference.nodes.length);
    for (const [word, text] of states) {
      expect(word).toBe('succeeded');
      expect(text).toContain('succeeded');
    }
  }, 180_000);

  test('SPEC-073: the deep research report, assembled on an empty canvas, compiles to the included plan and runs', async () => {
    const reference = await included<Workflow>('workflows', 'gemini-deep-research');
    workflows.set(reference.id, await assembleWorkflow(bench, reference, molecules));
    const { built, expected } = await comparablePlans(reference.id);
    expectSamePlan(built, expected);

    const topic = 'How do wood ash glazes form on stoneware?';
    const state = await runFromAssembler(bench, { topic });
    expect(state).toContain('succeeded');
    const run = await lastRun(workflows.get(reference.id)!);
    const shippedRun = await shipped.run({ workflow_id: reference.id, inputs: { topic }, profile: 'practice', session: '' });
    expect(run.artifacts.map((a) => `${a.kind} ${a.name}`)).toEqual(shippedRun.artifacts.map((a) => `${a.kind} ${a.name}`));
    expect(run.artifacts.map((a) => a.kind)).toEqual(['markdown']);
  }, 180_000);

  test('the chained workflow, assembled on an empty canvas, compiles to the included plan and runs', async () => {
    const reference = await included<Workflow>('workflows', 'transcript-to-research');
    workflows.set(reference.id, await assembleWorkflow(bench, reference, molecules));
    const { built, expected } = await comparablePlans(reference.id);
    expectSamePlan(built, expected);

    const state = await runFromAssembler(bench, { url: VIDEO, max_questions: '2', provider: 'practice' });
    expect(state).toContain('succeeded');
    const run = await lastRun(workflows.get(reference.id)!);
    expect(run.artifacts.map((a) => a.kind)).toEqual(['markdown']);
    expect(run.artifacts[0]!.name).toContain('research-digest');
  }, 240_000);

  test('no console error or uncaught page error was raised while assembling and running', () => {
    expect(bench.problems).toEqual([]);
  });
});
