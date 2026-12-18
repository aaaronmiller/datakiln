/**
 * File storage for documents. Everything DataKiln keeps is a readable file
 * under the data folder: workflows and molecules with every revision, the
 * selector registry with its match counts, and the settings.
 */
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from '@datakiln/executor';
import {
  DEFAULT_SETTINGS,
  type DocumentContext,
  type Molecule,
  type RevisionInfo,
  type SelectorRegistry,
  type SelectorStats,
  type Settings,
  type Workflow,
  emptySelectors,
  isPlainObject,
  shapeMolecule,
  shapeSelectors,
  shapeWorkflow,
} from '@datakiln/schema';
import { ApiFailure, notFound } from './errors.ts';

type Kind = 'workflows' | 'molecules';
type Doc = Workflow | Molecule;

export interface SaveOptions {
  /** Save even when the stored revision is newer than the one the client started from. */
  force?: boolean;
}

async function jsonFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
}

export function shapeSettings(value: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const v = isPlainObject(value) ? value : {};
  const b = isPlainObject(v.browser) ? v.browser : {};
  return {
    schema: 'datakiln.settings/v1',
    vault_dir: typeof v.vault_dir === 'string' ? v.vault_dir.trim() : base.vault_dir,
    max_concurrent_runs: clampInt(v.max_concurrent_runs, 1, 8, base.max_concurrent_runs),
    default_profile: typeof v.default_profile === 'string' ? v.default_profile.trim() : base.default_profile,
    default_timeout_ms: clampInt(v.default_timeout_ms, 1000, 3_600_000, base.default_timeout_ms),
    browser: {
      headless: typeof b.headless === 'boolean' ? b.headless : base.browser.headless,
      channel: typeof b.channel === 'string' ? b.channel.trim() : base.browser.channel,
      slow_mo_ms: clampInt(b.slow_mo_ms, 0, 5000, base.browser.slow_mo_ms),
    },
  };
}

export class Store {
  readonly runsDir: string;
  readonly sessionsDir: string;
  readonly uploadsDir: string;
  private readonly docs: { workflows: Map<string, Workflow>; molecules: Map<string, Molecule> } = { workflows: new Map(), molecules: new Map() };
  private registry: SelectorRegistry = emptySelectors();
  private selectorStats: SelectorStats = {};
  private prefs: Settings = DEFAULT_SETTINGS;
  private statsWrite: Promise<void> = Promise.resolve();

  private constructor(
    readonly dataDir: string,
    readonly libraryDir: string,
  ) {
    this.runsDir = join(dataDir, 'runs');
    this.sessionsDir = join(dataDir, 'sessions');
    this.uploadsDir = join(dataDir, 'uploads');
  }

  static async open(dataDir: string, libraryDir: string): Promise<Store> {
    const store = new Store(dataDir, libraryDir);
    for (const dir of ['workflows', 'molecules', 'runs', 'sessions', 'uploads']) await mkdir(join(dataDir, dir), { recursive: true });
    await store.seed(false);
    await store.load();
    return store;
  }

  /** Copy the included examples into the data folder. Each is copied once unless `again` is set. */
  async seed(again: boolean): Promise<{ workflows: string[]; molecules: string[]; selectors: boolean }> {
    const markerPath = join(this.dataDir, 'seed.json');
    const marker = (await readJson<{ seeded: string[] }>(markerPath)) ?? { seeded: [] };
    const seeded = new Set(marker.seeded);
    const added = { workflows: [] as string[], molecules: [] as string[], selectors: false };
    for (const kind of ['molecules', 'workflows'] as const) {
      for (const file of await jsonFiles(join(this.libraryDir, kind))) {
        const tag = `${kind}/${file}`;
        const target = join(this.dataDir, kind, file);
        const exists = await stat(target).then(() => true, () => false);
        if (exists || (seeded.has(tag) && !again)) continue;
        const raw = await readJson<unknown>(join(this.libraryDir, kind, file));
        const shaped = kind === 'workflows' ? shapeWorkflow(raw) : shapeMolecule(raw);
        if (!shaped.ok) throw new Error(`The included example ${tag} is malformed: ${shaped.message}`);
        const doc = { ...shaped.value, revision: Math.max(1, shaped.value.revision) };
        await writeJsonAtomic(target, doc);
        await writeJsonAtomic(join(this.dataDir, kind, '.history', doc.id, `${doc.revision}.json`), doc);
        seeded.add(tag);
        added[kind].push(doc.id);
      }
    }
    const selectorsPath = join(this.dataDir, 'selectors.json');
    if (!(await stat(selectorsPath).then(() => true, () => false))) {
      const raw = await readJson<unknown>(join(this.libraryDir, 'selectors.json'));
      const shaped = raw ? shapeSelectors(raw) : { ok: true as const, value: emptySelectors() };
      if (!shaped.ok) throw new Error(`The included selector registry is malformed: ${shaped.message}`);
      await writeJsonAtomic(selectorsPath, shaped.value);
      added.selectors = true;
    }
    await writeJsonAtomic(markerPath, { seeded: [...seeded].sort() });
    if (again) await this.load();
    return added;
  }

  private async load(): Promise<void> {
    this.docs.workflows.clear();
    this.docs.molecules.clear();
    for (const file of await jsonFiles(join(this.dataDir, 'workflows'))) {
      const shaped = shapeWorkflow(await readJson<unknown>(join(this.dataDir, 'workflows', file)));
      if (shaped.ok) this.docs.workflows.set(shaped.value.id, shaped.value);
      else console.warn(`[datakiln] Skipping workflows/${file}: ${shaped.message}`);
    }
    for (const file of await jsonFiles(join(this.dataDir, 'molecules'))) {
      const shaped = shapeMolecule(await readJson<unknown>(join(this.dataDir, 'molecules', file)));
      if (shaped.ok) this.docs.molecules.set(shaped.value.id, shaped.value);
      else console.warn(`[datakiln] Skipping molecules/${file}: ${shaped.message}`);
    }
    const reg = shapeSelectors(await readJson<unknown>(join(this.dataDir, 'selectors.json')));
    this.registry = reg.ok ? reg.value : emptySelectors();
    this.selectorStats = (await readJson<SelectorStats>(join(this.dataDir, 'selector-stats.json'))) ?? {};
    this.prefs = shapeSettings(await readJson<unknown>(join(this.dataDir, 'settings.json')));
  }

  // ───────────── documents ─────────────

  context(): DocumentContext {
    return { molecules: Object.fromEntries(this.docs.molecules), selectors: this.registry };
  }

  workflows(): Workflow[] {
    return [...this.docs.workflows.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  molecules(): Molecule[] {
    return [...this.docs.molecules.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  workflow(id: string): Workflow {
    const doc = this.docs.workflows.get(id);
    if (!doc) throw notFound(`workflow "${id}"`);
    return doc;
  }

  molecule(id: string): Molecule {
    const doc = this.docs.molecules.get(id);
    if (!doc) throw notFound(`molecule "${id}"`);
    return doc;
  }

  hasWorkflow(id: string): boolean {
    return this.docs.workflows.has(id);
  }

  hasMolecule(id: string): boolean {
    return this.docs.molecules.has(id);
  }

  /** Identifiers of the stored documents that use a molecule. */
  usedBy(moleculeId: string): string[] {
    const users: string[] = [];
    for (const wf of this.docs.workflows.values()) {
      if (wf.nodes.some((n) => (n.kind === 'molecule' && n.ref === moleculeId) || (n.kind === 'atom' && n.ref === 'flow.each' && n.params.molecule === moleculeId))) users.push(wf.id);
    }
    for (const mol of this.docs.molecules.values()) {
      if (mol.id !== moleculeId && mol.steps.some((s) => s.atom === 'flow.each' && s.params.molecule === moleculeId)) users.push(mol.id);
    }
    return users.sort();
  }

  private async save<T extends Doc>(kind: Kind, doc: T, options: SaveOptions): Promise<T> {
    const map = this.docs[kind] as Map<string, Doc>;
    const stored = map.get(doc.id);
    if (stored && doc.revision < stored.revision && !options.force) {
      throw new ApiFailure(409, 'REVISION_CONFLICT', `"${stored.name}" was saved elsewhere since you opened it (stored revision ${stored.revision}, yours ${doc.revision}).`, {
        hint: 'Reload to take the stored version, or save again to replace it.',
      });
    }
    const now = new Date().toISOString();
    const next = { ...doc, revision: (stored?.revision ?? 0) + 1, created_at: stored?.created_at ?? doc.created_at ?? now, updated_at: now } as T;
    await writeJsonAtomic(join(this.dataDir, kind, `${next.id}.json`), next);
    await writeJsonAtomic(join(this.dataDir, kind, '.history', next.id, `${next.revision}.json`), next);
    map.set(next.id, next);
    return next;
  }

  saveWorkflow(doc: Workflow, options: SaveOptions = {}): Promise<Workflow> {
    return this.save('workflows', doc, options);
  }

  saveMolecule(doc: Molecule, options: SaveOptions = {}): Promise<Molecule> {
    return this.save('molecules', doc, options);
  }

  /** Remove a document. Its file and history move to the data folder's trash, so a mistake can be undone by hand. */
  private async remove(kind: Kind, id: string): Promise<void> {
    const map = this.docs[kind] as Map<string, Doc>;
    if (!map.has(id)) throw notFound(`${kind === 'workflows' ? 'workflow' : 'molecule'} "${id}"`);
    const bin = join(this.dataDir, '.trash', kind, `${id}-${Date.now().toString(36)}`);
    await mkdir(bin, { recursive: true });
    await rename(join(this.dataDir, kind, `${id}.json`), join(bin, `${id}.json`)).catch(() => undefined);
    await rename(join(this.dataDir, kind, '.history', id), join(bin, 'history')).catch(() => undefined);
    map.delete(id);
  }

  deleteWorkflow(id: string): Promise<void> {
    return this.remove('workflows', id);
  }

  async deleteMolecule(id: string, force: boolean): Promise<void> {
    const users = this.usedBy(id);
    if (users.length > 0 && !force) {
      throw new ApiFailure(409, 'MOLECULE_IN_USE', `This molecule is used by ${users.length === 1 ? `"${users[0]}"` : `${users.length} documents (${users.join(', ')})`}.`, {
        hint: 'Remove it from those first, or delete anyway and repair them afterwards.',
      });
    }
    await this.remove('molecules', id);
  }

  async revisions(kind: Kind, id: string): Promise<RevisionInfo[]> {
    const out: RevisionInfo[] = [];
    for (const file of await jsonFiles(join(this.dataDir, kind, '.history', id))) {
      const doc = await readJson<Doc>(join(this.dataDir, kind, '.history', id, file));
      if (doc && typeof doc.revision === 'number') out.push({ revision: doc.revision, updated_at: doc.updated_at ?? '', name: doc.name });
    }
    return out.sort((a, b) => b.revision - a.revision);
  }

  async revision<T extends Doc>(kind: Kind, id: string, revision: number): Promise<T> {
    if (!Number.isInteger(revision) || revision < 1) throw notFound(`revision "${revision}"`);
    const doc = await readJson<T>(join(this.dataDir, kind, '.history', id, `${revision}.json`));
    if (!doc) throw notFound(`revision ${revision} of "${id}"`);
    return doc;
  }

  // ───────────── selectors ─────────────

  selectors(): SelectorRegistry {
    return this.registry;
  }

  stats(): SelectorStats {
    return this.selectorStats;
  }

  async saveSelectors(next: SelectorRegistry): Promise<SelectorRegistry> {
    const saved: SelectorRegistry = { ...next, version: this.registry.version + 1 };
    await writeJsonAtomic(join(this.dataDir, 'selectors.json'), saved);
    await writeJsonAtomic(join(this.dataDir, '.history', 'selectors', `${saved.version}.json`), saved);
    this.registry = saved;
    return saved;
  }

  /** Count one match or miss for an alternative of a key. */
  noteSelector(key: string, candidate: string, hit: boolean, at: string): void {
    const forKey = (this.selectorStats[key] ??= {});
    const stat = (forKey[candidate] ??= { hits: 0, misses: 0 });
    if (hit) {
      stat.hits += 1;
      stat.last_hit = at;
    } else {
      stat.misses += 1;
      stat.last_miss = at;
    }
  }

  flushStats(): Promise<void> {
    this.statsWrite = this.statsWrite.then(() => writeJsonAtomic(join(this.dataDir, 'selector-stats.json'), this.selectorStats)).catch(() => undefined);
    return this.statsWrite;
  }

  // ───────────── settings ─────────────

  settings(): Settings {
    return this.prefs;
  }

  async saveSettings(value: unknown): Promise<Settings> {
    const next = shapeSettings(value, this.prefs);
    await writeJsonAtomic(join(this.dataDir, 'settings.json'), next);
    this.prefs = next;
    return next;
  }

  // ───────────── sessions ─────────────

  async sessionNames(): Promise<{ name: string; modified_at: string }[]> {
    const out: { name: string; modified_at: string }[] = [];
    let names: string[] = [];
    try {
      names = await readdir(this.sessionsDir);
    } catch {
      return out;
    }
    for (const name of names.sort()) {
      const info = await stat(join(this.sessionsDir, name)).catch(() => null);
      if (info?.isDirectory()) out.push({ name, modified_at: info.mtime.toISOString() });
    }
    return out;
  }

  async deleteSession(name: string): Promise<void> {
    await rm(join(this.sessionsDir, name), { recursive: true, force: true });
  }
}
