/**
 * Drives the built workbench in a real browser. Every edit made here goes through a control an
 * operator would use (a click, typed text, a chosen option). Nothing is written through the API,
 * so a document these helpers produce is proof of what the assembler itself can author.
 */
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Field as FieldSpec, type Molecule, type MoleculeStep, type Node, type ParamDecl, type Policy, type Workflow, getAtom } from '@datakiln/schema';
import { type Service, startService } from '@datakiln/server';
import { type Browser, type BrowserContext, type Locator, type Page, chromium } from 'playwright';
import { ROOT } from '../support/service.ts';

export interface Workbench {
  service: Service;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  /** Console errors and uncaught page errors seen so far. */
  problems: string[];
  api<T>(path: string): Promise<T>;
  dispose(): Promise<void>;
}

/**
 * Start a service and open the workbench in a browser.
 * With `examples: false` the library holds the selector registry only: no workflow and no molecule
 * exists until one is assembled.
 */
export async function openWorkbench(options: { examples?: boolean; viewport?: { width: number; height: number }; dialogs?: 'accept' | 'dismiss'; reducedMotion?: boolean } = {}): Promise<Workbench> {
  const dataDir = await mkdtemp(join(tmpdir(), 'dk-e2e-data-'));
  let libraryDir = join(ROOT, 'library');
  let ownLibrary: string | null = null;
  if (options.examples === false) {
    ownLibrary = await mkdtemp(join(tmpdir(), 'dk-e2e-library-'));
    await cp(join(ROOT, 'library/selectors.json'), join(ownLibrary, 'selectors.json'));
    await mkdir(join(ownLibrary, 'workflows'));
    await mkdir(join(ownLibrary, 'molecules'));
    libraryDir = ownLibrary;
  }
  const service = await startService({ port: 0, dataDir, libraryDir, webDir: join(ROOT, 'apps/web/build') }, {});
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: options.viewport ?? { width: 1440, height: 900 }, reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference' });
  context.setDefaultTimeout(15_000);
  await slowService(context);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
  // The unsaved-changes guard asks before leaving; a test that navigates on purpose accepts it.
  // Leaving a page is always allowed; other questions are answered as the test asked.
  page.on('dialog', (dialog) => void (options.dialogs === 'dismiss' && dialog.type() !== 'beforeunload' ? dialog.dismiss() : dialog.accept()).catch(() => undefined));
  return {
    service,
    browser,
    context,
    page,
    problems,
    async api<T>(path: string): Promise<T> {
      const response = await fetch(`${service.origin}/api/v1${path}`);
      if (!response.ok) throw new Error(`GET ${path} answered ${response.status}: ${await response.text()}`);
      return (await response.json()) as T;
    },
    async dispose() {
      await browser.close();
      await service.stop();
      await rm(dataDir, { recursive: true, force: true });
      if (ownLibrary) await rm(ownLibrary, { recursive: true, force: true });
    },
  };
}

/**
 * Hold back every answer the service gives the browser by `DATAKILN_E2E_DELAY_MS` milliseconds.
 * Off unless the variable is set. A screen draws its frame before its data arrives, so a test that
 * reads the screen as soon as the frame is there passes on a fast machine and fails on a slow one.
 * Running the journeys with a delay makes that mistake fail everywhere:
 *
 *   DATAKILN_E2E_DELAY_MS=400 bun run test:e2e
 */
export async function slowService(context: BrowserContext): Promise<void> {
  const delay = Number(process.env.DATAKILN_E2E_DELAY_MS ?? 0);
  if (!Number.isFinite(delay) || delay <= 0) return;
  await context.route('**/api/v1/**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, delay));
    await route.continue().catch(() => undefined);
  });
}

// ───────────────────────── small control helpers ─────────────────────────

/** Type a value into a text control and leave it, as an operator would. */
async function enter(control: Locator, value: string): Promise<void> {
  await control.fill(value);
  await control.blur();
}

async function setSwitch(control: Locator, on: boolean): Promise<void> {
  if ((await control.getAttribute('aria-checked')) !== String(on)) await control.click();
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Set one generated parameter control inside `scope` (the inspector) to `value`.
 * `field` is the registry's declaration, which decides what kind of control is on screen.
 */
export async function setParam(scope: Locator, name: string, field: FieldSpec, value: unknown): Promise<void> {
  const wrap = scope.locator(`[data-param="${name}"]`).first();
  if (!(await wrap.isVisible())) await scope.locator('details.more > summary').first().click();
  await wrap.waitFor({ state: 'visible' });
  const isReference = typeof value === 'string' && value.includes('{{');
  if (isReference && (field.type === 'number' || field.type === 'boolean' || field.type === 'enum')) {
    // A typed control is switched to "computed" before it accepts a reference.
    await wrap.locator('button.fx').click();
    await enter(wrap.locator('input.input').first(), value);
    return;
  }
  switch (field.type) {
    case 'boolean':
      await setSwitch(wrap.locator('[role="switch"]'), value === true);
      return;
    case 'number':
      await enter(wrap.locator('input[type="number"]'), String(value));
      return;
    case 'enum':
    case 'molecule':
      await wrap.locator('select').first().selectOption(String(value));
      return;
    case 'map': {
      const entries = Object.entries(value as Record<string, string>);
      for (const [index, [key, text]] of entries.entries()) {
        await wrap.getByRole('button', { name: 'Add an entry' }).click();
        await wrap.getByLabel(`${field.label} name ${index + 1}`).fill(key);
        await wrap.getByLabel(`${field.label} value ${index + 1}`).fill(text);
      }
      return;
    }
    case 'bindings':
      for (const [key, text] of Object.entries(value as Record<string, unknown>)) {
        await enter(scope.locator(`[data-param="${name}.${key}"]`).locator('textarea.input, input.input').first(), String(text));
      }
      return;
    case 'json':
      await enter(wrap.locator('textarea.input').first(), typeof value === 'string' ? value : JSON.stringify(value));
      return;
    default:
      await enter(wrap.locator('textarea.input, input.input').first(), String(value));
  }
}

async function setPolicy(page: Page, prefix: 'node' | 'step', policy: Policy | undefined): Promise<void> {
  if (!policy) return;
  if (policy.on_error === 'continue') await page.locator(`#${prefix}-on-error`).selectOption('continue');
  if (policy.retries !== undefined) await enter(page.locator(`#${prefix}-retries`), String(policy.retries));
  if (policy.retry_delay_ms !== undefined) await enter(page.locator(`#${prefix}-retry-delay`), String(policy.retry_delay_ms));
  if (policy.timeout_ms !== undefined) await enter(page.locator(`#${prefix}-timeout`), String(policy.timeout_ms));
}

async function waitSaved(page: Page): Promise<void> {
  await page.locator('.saved[data-dirty="false"]').waitFor();
}

// ───────────────────────── molecules ─────────────────────────

async function declareParam(page: Page, index: number, decl: ParamDecl): Promise<void> {
  const section = page.locator('aside.inspect section', { has: page.getByRole('heading', { name: 'Parameters' }) });
  await section.getByRole('button', { name: 'Add' }).click();
  await section.locator('details').nth(index).locator('summary').click();
  await enter(page.locator(`#dp-${index}-name`), decl.name);
  await page.locator(`#dp-${index}-label`).fill(decl.label);
  await page.locator(`#dp-${index}-type`).selectOption(decl.type);
  if (decl.type === 'enum' && decl.options) await enter(page.locator(`#dp-${index}-options`), decl.options.join('\n'));
  if (decl.default !== undefined) await page.locator(`#dp-${index}-default`).fill(String(decl.default));
  if (decl.help) await page.locator(`#dp-${index}-help`).fill(decl.help);
  if (decl.required) await setSwitch(section.locator('details').nth(index).locator('[role="switch"][aria-label="Required"]'), true);
}

async function addMoleculeStep(page: Page, step: MoleculeStep): Promise<void> {
  const atom = getAtom(step.atom);
  if (!atom) throw new Error(`The registry has no primitive ${step.atom}.`);
  await page.locator(`[data-add="atom:${step.atom}"]`).click();
  // The new step is selected and its inspector is open. Name it first: the inspector is rebuilt on a rename.
  const idBox = page.locator('#step-id');
  await idBox.fill(step.id);
  await idBox.press('Enter');
  await page.locator(`[data-step="${step.id}"]`).waitFor();
  if (step.label) await page.locator('#step-label').fill(step.label);
  const inspector = page.locator('aside.inspect');
  const fields = atom.params as Record<string, FieldSpec>;
  for (const [name, value] of Object.entries(step.params)) {
    const field = fields[name];
    if (!field) throw new Error(`${step.atom} declares no parameter ${name}.`);
    if (sameValue(field.default, value)) continue;
    await setParam(inspector, name, field, value);
  }
  if (step.input_from) await page.locator('#step-from').selectOption(step.input_from);
  if (step.when) await enter(page.locator('#step-when'), step.when);
  await setPolicy(page, 'step', step.policy);
}

/** Assemble a molecule in the molecule editor from primitives only. Returns the identifier it was saved under. */
export async function assembleMolecule(bench: Workbench, reference: Molecule): Promise<string> {
  const { page, service } = bench;
  await page.goto(`${service.origin}/library`);
  await page.locator('[data-new-molecule]').click();
  await page.waitForURL(/\/library\/molecules\/[^/]+$/);
  const id = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)!);
  await page.locator('#mol-name').fill(reference.name);
  await page.locator('#mol-description').fill(reference.description);
  if (reference.site) await page.locator('#mol-site').selectOption(reference.site);
  if (reference.tags.length > 0) await enter(page.locator('#mol-tags'), reference.tags.join(', '));
  if (reference.input_kind) await page.locator('#mol-kind').selectOption(reference.input_kind);
  for (const [index, decl] of reference.params.entries()) await declareParam(page, index, decl);
  for (const step of reference.steps) await addMoleculeStep(page, step);
  if (reference.outputs.length > 0) {
    await page.getByRole('button', { name: "Back to the molecule's own fields" }).click();
    const section = page.locator('aside.inspect section', { has: page.getByRole('heading', { name: 'Results' }) });
    for (const [index, output] of reference.outputs.entries()) {
      await section.getByRole('button', { name: 'Add' }).click();
      await enter(page.locator(`#do-${index}-name`), output.name);
      await page.locator(`#do-${index}-from`).selectOption(output.from);
    }
  }
  await page.locator('[data-save]').click();
  await waitSaved(page);
  return id;
}

// ───────────────────────── workflows ─────────────────────────

async function clearSelection(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
  await page.locator('#wf-name').waitFor();
}

async function addNode(bench: Workbench, node: Node, reference: Workflow, moleculeIds: Map<string, string>): Promise<void> {
  const { page } = bench;
  await clearSelection(page);
  const ref = node.kind === 'molecule' ? (moleculeIds.get(node.ref) ?? node.ref) : node.ref;
  await page.locator(`[data-add="${node.kind}:${ref}"]`).click();
  const idBox = page.locator('#node-id');
  await idBox.fill(node.id);
  await idBox.press('Enter');
  const inspector = page.locator(`[data-inspect="${node.id}"]`);
  await inspector.waitFor();
  if (node.label) await page.locator('#node-label').fill(node.label);

  let fields: Record<string, FieldSpec>;
  if (node.kind === 'atom') {
    const atom = getAtom(node.ref);
    if (!atom) throw new Error(`The registry has no primitive ${node.ref}.`);
    fields = atom.params as Record<string, FieldSpec>;
  } else {
    // A molecule node shows one control per parameter the molecule declares.
    const { molecule } = await bench.api<{ molecule: Molecule }>(`/molecules/${encodeURIComponent(ref)}`);
    fields = Object.fromEntries(molecule.params.map((p) => [p.name, { type: p.type === 'string' ? 'string' : p.type, label: p.label } as FieldSpec]));
  }
  // The molecule a step repeats is chosen before its bindings: the binding controls come from it.
  const names = Object.keys(node.params).sort((a, b) => Number(fields[b]?.type === 'molecule') - Number(fields[a]?.type === 'molecule'));
  for (const name of names) {
    const field = fields[name];
    if (!field) throw new Error(`${node.ref} declares no parameter ${name}.`);
    let value = node.params[name];
    if (field.type === 'molecule' && typeof value === 'string') value = moleculeIds.get(value) ?? value;
    if (sameValue(field.default, value)) continue;
    await setParam(inspector, name, field, value);
  }
  for (const edge of reference.edges.filter((e) => e.to.node === node.id)) {
    await inspector.locator('select[data-wire-from]').selectOption(`${edge.from.node}\u0000${edge.from.port}`);
    await inspector.locator('.wires').getByText(`${edge.from.node}.${edge.from.port}`).waitFor();
  }
  await setPolicy(page, 'node', node.policy);
}

/**
 * Assemble a workflow from an empty canvas. Nodes are added from the catalogue, configured in the
 * inspector and wired with the inspector's wiring control. Returns the identifier it was saved under.
 */
export async function assembleWorkflow(bench: Workbench, reference: Workflow, moleculeIds: Map<string, string> = new Map()): Promise<string> {
  const { page, service } = bench;
  await page.goto(`${service.origin}/workflows`);
  await page.locator('[data-new-workflow]').first().click();
  await page.waitForURL(/\/workflows\/[^/]+$/);
  const id = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)!);
  await page.locator('#wf-name').fill(reference.name);
  await page.locator('#wf-description').fill(reference.description);
  if (reference.tags.length > 0) await enter(page.locator('#wf-tags'), reference.tags.join(', '));

  for (const [index, input] of reference.inputs.entries()) {
    await page.getByRole('button', { name: 'Add input' }).click();
    await enter(page.locator(`#in-${index}-name`), input.name);
    await page.locator(`#in-${index}-label`).fill(input.label);
    await page.locator(`#in-${index}-kind`).selectOption(input.kind);
    if (input.default !== undefined) await page.locator(`#in-${index}-default`).fill(String(input.default));
    if (input.options) await enter(page.locator(`#in-${index}-options`), input.options.join('\n'));
    if (input.description) await page.locator(`#in-${index}-description`).fill(input.description);
    if (input.source) await page.locator(`#in-${index}-source`).selectOption(input.source);
    const open = page.locator(`details[data-input="${input.name}"]`);
    if (input.required) await setSwitch(open.locator('[role="switch"][aria-label="Required"]'), true);
    if (input.multiline) await setSwitch(open.locator('[role="switch"][aria-label="Several lines"]'), true);
  }
  if (reference.settings.session) await enter(page.locator('#wf-session'), reference.settings.session);
  if (reference.settings.profile) await page.locator('#wf-profile').selectOption(reference.settings.profile);

  for (const node of reference.nodes) await addNode(bench, node, reference, moleculeIds);
  await clearSelection(page);
  await page.locator('[data-save]').click();
  await waitSaved(page);
  return id;
}

/** Start a run from the open assembler through the run dialog and wait until the run view reports an end state. */
export async function runFromAssembler(bench: Workbench, inputs: Record<string, string>, profile = 'practice'): Promise<string> {
  const { page } = bench;
  await page.locator('[data-run]').click();
  for (const [name, value] of Object.entries(inputs)) {
    const control = page.locator(`#run-${name}`);
    if ((await control.evaluate((el) => el.tagName)) === 'SELECT') await control.selectOption(value);
    else await control.fill(value);
  }
  await page.locator(`input[name="profile"][value="${profile}"]`).check();
  // An empty session box asks for a fresh browser, whatever the workflow names.
  await page.locator('#run-session').fill('');
  await page.locator('[data-run-start]').click();
  const tab = page.locator('#drawer-tab-run');
  await tab.filter({ hasText: /succeeded|failed|blocked|cancelled|interrupted/i }).waitFor({ timeout: 90_000 });
  return ((await tab.textContent()) ?? '').toLowerCase();
}

/** Replace identifiers in a compiled plan so that two plans built under different names can be compared. */
export function renamed<T>(value: T, names: Map<string, string>): T {
  let text = JSON.stringify(value);
  for (const [from, to] of [...names].sort((a, b) => b[0].length - a[0].length)) text = text.split(JSON.stringify(from)).join(JSON.stringify(to));
  return JSON.parse(text) as T;
}
