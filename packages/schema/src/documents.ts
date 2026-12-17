/**
 * Stored documents: workflows, molecules, the selector registry, and the plan
 * derived from a workflow.
 */
import { type AtomId, type AtomSpec, getAtom } from './atoms.ts';
import type { Field, FieldType } from './fields.ts';
import type { Kind, Port } from './kinds.ts';

export const GENERATOR = { name: 'DataKiln', version: '2.0.0' } as const;

export const ID_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;
export const DOC_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface Policy {
  retries?: number;
  retry_delay_ms?: number;
  /** Step time limit. 0 means no limit. */
  timeout_ms?: number;
  on_error?: 'fail' | 'continue';
}

// ───────────────────────────── molecule ─────────────────────────────

export type ParamType = 'string' | 'text' | 'number' | 'boolean' | 'enum' | 'target' | 'json';

export interface ParamDecl {
  name: string;
  label: string;
  type: ParamType;
  required?: boolean;
  default?: unknown;
  options?: string[];
  help?: string;
}

export interface MoleculeOutput {
  name: string;
  /** `stepId.port` inside the molecule. */
  from: string;
  kind?: Kind;
}

export interface MoleculeStep {
  id: string;
  atom: AtomId | string;
  atom_version: number;
  label?: string;
  params: Record<string, unknown>;
  policy?: Policy;
  /** Expression. The step is skipped when it is false. */
  when?: string;
  /** `stepId.port` to read as this step's input instead of the previous step's first output. */
  input_from?: string;
}

export interface Molecule {
  schema: 'datakiln.molecule/v1';
  id: string;
  name: string;
  description: string;
  /** Formula shown on the molecule card; derived from the steps when absent. */
  site?: string;
  tags: string[];
  revision: number;
  input_kind?: Kind;
  params: ParamDecl[];
  steps: MoleculeStep[];
  /** Named results. When empty the molecule exposes `out`, the first output of its last step. */
  outputs: MoleculeOutput[];
  created_at?: string;
  updated_at?: string;
}

// ───────────────────────────── workflow ─────────────────────────────

export type InputSource = 'url' | 'selection' | 'clipboard' | 'title';

export interface WorkflowInput {
  name: string;
  label: string;
  kind: Kind;
  required?: boolean;
  default?: unknown;
  description?: string;
  multiline?: boolean;
  /** When present, the value must be one of these and the run dialog offers a list. */
  options?: string[];
  /** What the browser extension may supply for this input. */
  source?: InputSource;
}

export interface WorkflowSettings {
  /** Selector profile. Empty uses the service default. */
  profile?: string;
  /** Named browser session to reuse. Empty uses a fresh session. */
  session?: string;
  default_timeout_ms?: number;
  /** Pause after every page step. */
  step_delay_ms?: number;
}

export interface Node {
  id: string;
  kind: 'atom' | 'molecule';
  /** Atom identifier or molecule identifier. */
  ref: string;
  /** Atom version this node was built against. */
  version?: number;
  label?: string;
  params: Record<string, unknown>;
  position: { x: number; y: number };
  policy?: Policy;
  notes?: string;
}

export interface Edge {
  id: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
}

export interface Workflow {
  schema: 'datakiln.workflow/v1';
  id: string;
  name: string;
  description: string;
  tags: string[];
  revision: number;
  inputs: WorkflowInput[];
  nodes: Node[];
  edges: Edge[];
  settings: WorkflowSettings;
  created_at: string;
  updated_at: string;
}

// ───────────────────────────── selectors ─────────────────────────────

export interface SelectorKey {
  description: string;
  /** Alternatives in priority order. */
  candidates: string[];
  verified_at?: string;
  note?: string;
}

export interface Site {
  name: string;
  base_url: string;
  /** Other addresses that mean the same site. */
  aliases?: string[];
  login_required?: boolean;
  keys: Record<string, SelectorKey>;
}

export interface ProfileSite {
  /** May contain `{origin}`, replaced by the service's own address. */
  base_url?: string;
  keys?: Record<string, string[]>;
}

export interface Profile {
  name: string;
  description?: string;
  sites: Record<string, ProfileSite>;
}

export interface SelectorRegistry {
  schema: 'datakiln.selectors/v1';
  version: number;
  sites: Record<string, Site>;
  profiles: Record<string, Profile>;
}

// ───────────────────────────── plan ─────────────────────────────

export interface Source {
  /** A plan step identifier or a group identifier. */
  step: string;
  port: string;
}

export interface PlanStep {
  /** `node` for a primitive node, `node/step` for a step of an expanded molecule. */
  id: string;
  node: string;
  /** Identifier of the group this step belongs to (the molecule node). */
  group?: string;
  /** Molecule this step came from, for attribution in run records. */
  molecule?: string;
  /** Step identifier inside its molecule. */
  local_id?: string;
  atom: AtomId;
  atom_version: number;
  label: string;
  /** Parameters with defaults applied, before templates are rendered. */
  params: Record<string, unknown>;
  /** Where the incoming value comes from, in wire order. Empty inside a molecule. */
  sources: Source[];
  policy: Required<Policy>;
  when?: string;
  input_from?: string;
}

export interface ResolvedOutput {
  name: string;
  step: string;
  port: string;
}

export interface PlanGroup {
  id: string;
  node: string;
  molecule: string;
  molecule_name: string;
  molecule_revision: number;
  label: string;
  /** Molecule parameter values as written on the node, rendered when the group starts. */
  bindings: Record<string, unknown>;
  params: ParamDecl[];
  sources: Source[];
  /** Plan step identifiers, in order. */
  steps: string[];
  outputs: ResolvedOutput[];
}

/** A molecule compiled for repetition by the repeat primitive. */
export interface PlanBody {
  molecule: string;
  molecule_name: string;
  molecule_revision: number;
  params: ParamDecl[];
  /** Steps with identifiers local to the molecule. */
  steps: PlanStep[];
  outputs: ResolvedOutput[];
}

export interface Plan {
  schema: 'datakiln.plan/v1';
  workflow: { id: string; name: string; revision: number };
  registry_hash: string;
  inputs: WorkflowInput[];
  settings: WorkflowSettings;
  steps: PlanStep[];
  groups: Record<string, PlanGroup>;
  bodies: Record<string, PlanBody>;
}

// ───────────────────────────── helpers ─────────────────────────────

export interface DocumentContext {
  molecules: Readonly<Record<string, Molecule>>;
  selectors?: SelectorRegistry;
}

const PARAM_TO_FIELD: Record<ParamType, FieldType> = {
  string: 'string',
  text: 'text',
  number: 'number',
  boolean: 'boolean',
  enum: 'enum',
  target: 'target',
  json: 'json',
};

/** The inspector fields for a molecule's declared parameters. */
export function moleculeFields(molecule: Molecule): Record<string, Field> {
  const out: Record<string, Field> = {};
  for (const p of molecule.params) {
    out[p.name] = {
      type: PARAM_TO_FIELD[p.type] ?? 'string',
      label: p.label || p.name,
      help: p.help,
      required: p.required,
      default: p.default,
      options: p.options,
    };
  }
  return out;
}

export function firstOutput(atom: AtomSpec): Port | undefined {
  return atom.outputs[0];
}

/** The outputs a molecule offers when used as a node. */
export function moleculeOutputs(molecule: Molecule): Port[] {
  if (molecule.outputs.length > 0) {
    return molecule.outputs.map((o) => {
      const [stepId, port] = splitRef(o.from);
      const step = molecule.steps.find((s) => s.id === stepId);
      const kind = o.kind ?? getAtom(step?.atom ?? '')?.outputs.find((p) => p.name === port)?.kind ?? 'any';
      return { name: o.name, kind };
    });
  }
  const last = molecule.steps[molecule.steps.length - 1];
  const port = last ? firstOutput(getAtom(last.atom) ?? ({ outputs: [] } as unknown as AtomSpec)) : undefined;
  return [{ name: 'out', kind: port?.kind ?? 'any', description: 'The result of the last step.' }];
}

export function splitRef(ref: string): [string, string] {
  const dot = ref.indexOf('.');
  return dot === -1 ? [ref, ''] : [ref.slice(0, dot), ref.slice(dot + 1)];
}

export interface NodeShape {
  title: string;
  fields: Readonly<Record<string, Field>>;
  inputs: readonly Port[];
  outputs: readonly Port[];
  atom?: AtomSpec;
  molecule?: Molecule;
}

/** Everything the assembler needs to draw and check a node, from the same source the executor uses. */
export function nodeShape(node: Pick<Node, 'kind' | 'ref'>, ctx: DocumentContext): NodeShape | null {
  if (node.kind === 'atom') {
    const atom = getAtom(node.ref);
    if (!atom) return null;
    return { title: atom.title, fields: atom.params, inputs: atom.inputs, outputs: atom.outputs, atom };
  }
  const molecule = ctx.molecules[node.ref];
  if (!molecule) return null;
  return {
    title: molecule.name,
    fields: moleculeFields(molecule),
    inputs: [{ name: 'in', kind: molecule.input_kind ?? 'any', description: 'Arrives at the first step as its incoming value.' }],
    outputs: moleculeOutputs(molecule),
    molecule,
  };
}

/** The element symbols of a molecule's steps, for example `Go·Ck·Wt·Ex`. */
export function formula(molecule: Pick<Molecule, 'steps'>): string {
  return molecule.steps.map((s) => getAtom(s.atom)?.symbol ?? '??').join('\u00b7');
}

export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const clean =
    base
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^[^a-z]+/, '')
      .replace(/_+$/g, '')
      .slice(0, 40) || 'node';
  if (!used.has(clean)) return clean;
  for (let i = 2; ; i++) {
    const candidate = `${clean}_${i}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** A short identifier base for a new node of an atom, for example `goto` for `page.goto`. */
export function idBaseFor(ref: string): string {
  const tail = ref.includes('.') ? ref.slice(ref.indexOf('.') + 1) : ref;
  return tail.replace(/-/g, '_');
}

export function createWorkflow(id: string, name: string, now = new Date().toISOString()): Workflow {
  return {
    schema: 'datakiln.workflow/v1',
    id,
    name,
    description: '',
    tags: [],
    revision: 0,
    inputs: [],
    nodes: [],
    edges: [],
    settings: {},
    created_at: now,
    updated_at: now,
  };
}

export function createMolecule(id: string, name: string, now = new Date().toISOString()): Molecule {
  return {
    schema: 'datakiln.molecule/v1',
    id,
    name,
    description: '',
    tags: [],
    revision: 0,
    params: [],
    steps: [],
    outputs: [],
    created_at: now,
    updated_at: now,
  };
}

export function createNode(workflow: Pick<Workflow, 'nodes'>, kind: Node['kind'], ref: string, position: { x: number; y: number }, ctx: DocumentContext): Node {
  const id = uniqueId(idBaseFor(ref), workflow.nodes.map((n) => n.id));
  const node: Node = { id, kind, ref, params: {}, position };
  if (kind === 'atom') node.version = getAtom(ref)?.version ?? 1;
  const shape = nodeShape(node, ctx);
  if (shape) for (const [name, f] of Object.entries(shape.fields)) if (f.default !== undefined) node.params[name] = structuredCloneSafe(f.default);
  return node;
}

function structuredCloneSafe<T>(value: T): T {
  return value !== null && typeof value === 'object' ? (JSON.parse(JSON.stringify(value)) as T) : value;
}

// ───────────────────────────── selector helpers ─────────────────────────────

export type ParsedTarget = { kind: 'key'; site: string; key: string } | { kind: 'raw'; candidates: string[] };

/** Read a target parameter: `@site.key`, or selectors separated by `||`. */
export function parseTarget(value: string): ParsedTarget {
  const text = value.trim();
  const m = /^@([a-z0-9_-]+)\.([a-z0-9_-]+)$/i.exec(text);
  if (m) return { kind: 'key', site: m[1]!, key: m[2]! };
  return {
    kind: 'raw',
    candidates: text
      .split('||')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
  };
}

export interface ResolvedTarget {
  /** `site.key` when the target was a key. */
  key?: string;
  site?: string;
  candidates: string[];
}

/** Resolve a target through a profile. Returns null when a key does not exist. */
export function resolveTarget(registry: SelectorRegistry | undefined, profile: string | undefined, value: string): ResolvedTarget | null {
  const parsed = parseTarget(value);
  if (parsed.kind === 'raw') return { candidates: parsed.candidates };
  const site = registry?.sites[parsed.site];
  const key = site?.keys[parsed.key];
  if (!site || !key) return null;
  const override = profile ? registry?.profiles[profile]?.sites[parsed.site]?.keys?.[parsed.key] : undefined;
  return { key: `${parsed.site}.${parsed.key}`, site: parsed.site, candidates: override && override.length > 0 ? override : key.candidates };
}

/** The base address of a site under a profile. `{origin}` becomes the service's own address. */
export function siteBaseUrl(registry: SelectorRegistry | undefined, profile: string | undefined, siteId: string, origin: string): string | undefined {
  const site = registry?.sites[siteId];
  if (!site) return undefined;
  const override = profile ? registry?.profiles[profile]?.sites[siteId]?.base_url : undefined;
  return (override ?? site.base_url).replaceAll('{origin}', origin).replace(/\/+$/, '');
}

/**
 * Rewrite an address through a profile: an address under a site's normal base
 * address (or an alias) moves to the profile's base address for that site.
 */
export function rewriteUrl(registry: SelectorRegistry | undefined, profile: string | undefined, url: string, origin: string): { url: string; site?: string } {
  if (!registry) return { url };
  for (const [siteId, site] of Object.entries(registry.sites)) {
    const bases = [site.base_url, ...(site.aliases ?? [])].map((b) => b.replace(/\/+$/, ''));
    for (const base of bases) {
      if (url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`) || url.startsWith(`${base}#`)) {
        const target = siteBaseUrl(registry, profile, siteId, origin) ?? base;
        return { url: target + url.slice(base.length), site: siteId };
      }
    }
  }
  return { url };
}

export function emptySelectors(): SelectorRegistry {
  return { schema: 'datakiln.selectors/v1', version: 1, sites: {}, profiles: {} };
}
