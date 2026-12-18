/**
 * The reference workflows, run through the real service and the real executor
 * against the practice pages. Nothing here names a site in executor code: the
 * workflows are stored documents made of registry primitives.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ATOM_IDS, ATOM_LIST, type Molecule, type Plan, type Workflow, compileWorkflow, planSequence, shapeMolecule, shapeSelectors, shapeWorkflow, validateMolecule, validateSelectors, validateWorkflow } from '@datakiln/schema';
import { ROOT, type TestService, explain, startTestService } from '../support/service.ts';

const VIDEO = 'https://www.youtube.com/watch?v=kiln0000001';
let service: TestService;

beforeAll(async () => {
  service = await startTestService();
});

afterAll(async () => {
  await service.dispose();
});

const read = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, 'library', path), 'utf8'));

describe('the included library', () => {
  test('every included document is valid, with no errors and no warnings', () => {
    const selectors = shapeSelectors(read('selectors.json'));
    if (!selectors.ok) throw new Error(selectors.message);
    expect(validateSelectors(selectors.value)).toEqual([]);
    const molecules: Record<string, Molecule> = {};
    for (const file of readdirSync(join(ROOT, 'library/molecules'))) {
      const shaped = shapeMolecule(read(`molecules/${file}`));
      if (!shaped.ok) throw new Error(`${file}: ${shaped.message}`);
      molecules[shaped.value.id] = shaped.value;
    }
    const ctx = { molecules, selectors: selectors.value };
    for (const mol of Object.values(molecules)) expect({ id: mol.id, issues: validateMolecule(mol, ctx) }).toEqual({ id: mol.id, issues: [] });
    for (const file of readdirSync(join(ROOT, 'library/workflows'))) {
      const shaped = shapeWorkflow(read(`workflows/${file}`));
      if (!shaped.ok) throw new Error(`${file}: ${shaped.message}`);
      expect({ id: shaped.value.id, issues: validateWorkflow(shaped.value, ctx) }).toEqual({ id: shaped.value.id, issues: [] });
    }
  });

  test('SPEC-070: the reference plans contain only registry primitives, and no primitive is named after a site or a workflow', async () => {
    const ctx = service.store.context();
    for (const id of ['youtube-transcript-analysis', 'gemini-deep-research', 'transcript-to-research']) {
      const compiled = compileWorkflow(service.store.workflow(id), ctx);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
      const sequence = planSequence(compiled.plan);
      expect(sequence.length).toBeGreaterThan(1);
      for (const atom of sequence) expect(ATOM_IDS).toContain(atom);
      for (const body of Object.values(compiled.plan.bodies)) for (const step of body.steps) expect(ATOM_IDS).toContain(step.atom);
    }
    const siteWords = /youtube|gemini|google|transcript|research|video/i;
    for (const atom of ATOM_LIST) {
      expect(siteWords.test(atom.id)).toBe(false);
      expect(siteWords.test(atom.title)).toBe(false);
    }
    // The executor's source names no site either.
    const scan = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? scan(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
    for (const file of scan(join(ROOT, 'packages/executor/src'))) {
      const source = readFileSync(file, 'utf8');
      expect({ file, hit: /youtube|youtu\.be|ytd-|gemini\.google|deep.?research/i.test(source.replace(/generativelanguage\.googleapis\.com|GEMINI_[A-Z_]+|gemini-[\d.]+-[a-z]+|'gemini'|gemini:|Gemini/g, '')) }).toEqual({ file, hit: false });
    }
  });
});

describe('the reference workflows under the practice profile', () => {
  test('SPEC-071: video transcript analysis produces a transcript and an analysis made from it', async () => {
    const run = await service.run({ workflow_id: 'youtube-transcript-analysis', inputs: { url: VIDEO, provider: 'practice' }, profile: 'practice' });
    expect(explain(run)).toBe('succeeded');
    expect(run.profile).toBe('practice');
    expect(run.artifacts.map((a) => a.kind)).toEqual(['markdown', 'markdown']);
    const [transcript, analysis] = await Promise.all(run.artifacts.map((a) => service.artifact(run.id, a)));
    expect(run.artifacts[0]!.name).toBe('how-a-kiln-reaches-temperature-transcript.md');
    expect(transcript).toContain('title: "Transcript: How a Kiln Reaches Temperature"');
    expect(transcript).toContain(`source_url: "${VIDEO}"`);
    // The transcript is the practice page's own text, read from the page.
    const { VIDEOS } = await import('../../apps/server/src/practice/fixtures.ts');
    const lines = VIDEOS.kiln0000001!.segments.map((s) => s[1]);
    expect(lines.length).toBeGreaterThan(10);
    for (const line of lines) expect(transcript).toContain(line);
    expect(transcript).not.toMatch(/^\d+:\d\d/m);
    // The analysis was produced from that transcript by the model step.
    expect(analysis).toContain('## Summary');
    expect(analysis).toContain('## Follow-up questions');
    expect(analysis).toContain('model_provider: "practice"');
    const analyse = run.steps.find((s) => s.step === 'analyse')!;
    expect(analyse.status).toBe('succeeded');
    const prompt = run.steps.find((s) => s.step === 'prompt')!;
    expect(String(prompt.outputs?.value)).toContain('How a Kiln Reaches Temperature');
    // Every inner step of the molecule is in the record, attributed to it (SPEC-021).
    const inner = run.steps.filter((s) => s.group === 'transcript');
    expect(inner.map((s) => s.atom)).toEqual(['data.regex', 'flow.fail', 'page.goto', 'page.click', 'page.extract', 'page.click', 'page.click', 'page.wait_for', 'page.wait_for', 'page.extract', 'data.clean']);
    expect(inner.find((s) => s.atom === 'flow.fail')!.status).toBe('skipped');
    expect(inner.every((s) => s.molecule === 'youtube-open-transcript')).toBe(true);
  }, 90_000);

  test('SPEC-051: the same document survives a changed page layout through a later alternative', async () => {
    // This practice video uses the newer transcript markup and opens with a cookie notice.
    const run = await service.run({ workflow_id: 'youtube-transcript-analysis', inputs: { url: 'https://youtu.be/wedge000003', provider: 'practice' }, profile: 'practice' });
    expect(explain(run)).toBe('succeeded');
    const events = await service.events(run.id);
    const resolved = events.filter((e) => e.type === 'selector.resolved');
    const segments = resolved.filter((e) => e.type === 'selector.resolved' && e.key === 'youtube.transcript_segments');
    expect(segments.length).toBeGreaterThan(0);
    expect(segments.every((e) => e.type === 'selector.resolved' && e.fallback && e.index === 1 && e.tried.length === 1)).toBe(true);
    expect(resolved.some((e) => e.type === 'selector.resolved' && e.key === 'youtube.consent_reject')).toBe(true);
    const transcript = await service.artifact(run.id, run.artifacts[0]!);
    expect(transcript).toContain('spiral wedging');
    expect(run.artifacts[0]!.name).toBe('wedging-clay-without-trapping-air-transcript.md');
    // SPEC-056: the match counts record the miss of the first alternative and the hit of the second.
    const stats = (await service.api<{ stats: Record<string, Record<string, { hits: number; misses: number; last_hit?: string; last_miss?: string }>> }>('/selectors')).body.stats['youtube.transcript_segments']!;
    expect(stats['ytd-transcript-segment-renderer .segment-text']!.misses).toBeGreaterThan(0);
    expect(stats['ytd-transcript-segment-renderer .segment-text']!.last_miss).toBeDefined();
    expect(stats['transcript-segment-view-model .yt-core-attributed-string']!.hits).toBeGreaterThan(0);
    expect(stats['transcript-segment-view-model .yt-core-attributed-string']!.last_hit).toBeDefined();
  }, 90_000);

  test('SPEC-072: deep research enables research mode, submits, confirms the plan, waits, captures and exports', async () => {
    const topic = 'How do reduction and oxidation firings change copper glazes?';
    const run = await service.run({ workflow_id: 'gemini-deep-research', inputs: { topic }, profile: 'practice', session: '' });
    expect(explain(run)).toBe('succeeded');
    const inner = run.steps.filter((s) => s.group === 'research');
    expect(inner.map((s) => `${s.step.split('/')[1]}:${s.status}`)).toEqual([
      'open:succeeded',
      'ready:succeeded',
      'tools:succeeded',
      'mode:succeeded',
      'prompt:succeeded',
      'send:succeeded',
      'plan:succeeded',
      'start:succeeded',
      'finished:succeeded',
      'settled:succeeded',
      'copy:succeeded',
    ]);
    expect(run.artifacts).toHaveLength(1);
    expect(run.artifacts[0]!.kind).toBe('markdown');
    const report = await service.artifact(run.id, run.artifacts[0]!);
    expect(report.startsWith('---\n')).toBe(true);
    for (const field of ['title:', 'created:', 'run_id:', 'workflow_id:', 'workflow_revision:', 'selector_profile:', 'selector_registry_version:', 'generator:', 'generator_version:', 'tags:']) expect(report).toContain(field);
    expect(report).toContain('selector_profile: "practice"');
    // The practice page writes a research report only when research mode was on and the plan was confirmed.
    expect(report).toContain('# Research report');
    expect(report).toContain('copper glazes');
    expect(report).toContain('## Findings');
  }, 90_000);

  test('SPEC-074: the chained workflow researches each follow-up question up to the maximum and exports one document', async () => {
    const run = await service.run({ workflow_id: 'transcript-to-research', inputs: { url: VIDEO, max_questions: 2, provider: 'practice' }, profile: 'practice', session: '' });
    expect(explain(run)).toBe('succeeded');
    const questions = run.steps.find((s) => s.step === 'questions')!;
    expect(Array.isArray(questions.outputs?.value)).toBe(true);
    const repeat = run.steps.find((s) => s.step === 'research')!;
    expect(repeat.outputs?.count).toBe(2);
    const iterations = new Set(run.steps.filter((s) => s.step.startsWith('research[')).map((s) => s.iteration));
    expect([...iterations].sort()).toEqual([0, 1]);
    expect(run.artifacts).toHaveLength(1);
    const digest = await service.artifact(run.id, run.artifacts[0]!);
    expect(digest).toContain('# Research digest: How a Kiln Reaches Temperature');
    expect(digest).toContain('questions_researched: "2"');
    expect(digest.match(/# Research report/g)?.length).toBe(2);
    expect(digest).toContain('\n---\n');
  }, 150_000);

  test('SPEC-053: the stored document is unchanged by the profile, and its plan is the same under either', async () => {
    const before = JSON.stringify(service.store.workflow('youtube-transcript-analysis'));
    const plan = (await service.api<{ ok: boolean; plan: Plan }>('/workflows/youtube-transcript-analysis/plan')).body.plan;
    expect(plan.steps.some((s) => JSON.stringify(s.params).includes('practice'))).toBe(false);
    expect(JSON.stringify(service.store.workflow('youtube-transcript-analysis'))).toBe(before);
    const stored = service.store.workflow('youtube-transcript-analysis') as Workflow;
    expect(JSON.stringify(stored)).not.toContain('/practice/');
  });

  test('SPEC-037: a page that refuses automated access stops the run as blocked', async () => {
    const run = await service.run({
      workflow: {
        schema: 'datakiln.workflow/v1',
        id: 'blocked-check',
        name: 'Blocked check',
        description: '',
        tags: [],
        revision: 0,
        inputs: [],
        nodes: [
          { id: 'open', kind: 'atom', ref: 'page.goto', version: 1, params: { url: `${service.origin}/practice/challenge` }, position: { x: 0, y: 0 } },
          { id: 'read', kind: 'atom', ref: 'page.extract', version: 1, params: { target: 'h1' }, position: { x: 200, y: 0 } },
        ],
        edges: [{ id: 'e1', from: { node: 'open', port: 'url' }, to: { node: 'read', port: 'in' } }],
        settings: {},
        created_at: '',
        updated_at: '',
      },
    });
    expect(run.status).toBe('failed');
    expect(run.error?.code).toBe('BLOCKED');
    expect(run.error?.barrier).toBe('challenge');
    expect(run.steps.find((s) => s.step === 'read')?.status).not.toBe('succeeded');
  }, 60_000);
});
