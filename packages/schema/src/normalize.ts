/**
 * Shape checks for documents that arrive from outside (a request body or an
 * imported file). They decide only whether a value has the form of a document;
 * whether the document makes sense is the job of the validation procedure.
 */
import { DOC_ID_PATTERN, type Molecule, type SelectorRegistry, type Workflow } from './documents.ts';
import { isKind } from './kinds.ts';
import { isPlainObject } from './text.ts';

export type Shaped<T> = { ok: true; value: T } | { ok: false; message: string };

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });
const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function policy(v: unknown): Record<string, unknown> | undefined {
  return isPlainObject(v) && Object.keys(v).length > 0 ? { ...v } : undefined;
}

export function shapeWorkflow(value: unknown): Shaped<Workflow> {
  if (!isPlainObject(value)) return fail('A workflow must be a JSON object.');
  if (value.schema !== 'datakiln.workflow/v1') return fail('This is not a DataKiln workflow (its "schema" is not "datakiln.workflow/v1").');
  if (typeof value.id !== 'string' || !DOC_ID_PATTERN.test(value.id)) return fail('A workflow identifier may contain lower-case letters, digits and hyphens, up to 64 characters.');
  if (!Array.isArray(value.nodes) || !Array.isArray(value.edges)) return fail('A workflow needs a "nodes" list and an "edges" list.');
  const nodes: Workflow['nodes'] = [];
  for (const [i, raw] of value.nodes.entries()) {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || typeof raw.ref !== 'string' || (raw.kind !== 'atom' && raw.kind !== 'molecule')) {
      return fail(`Node ${i + 1} needs an "id", a "kind" of "atom" or "molecule", and a "ref".`);
    }
    const pos = isPlainObject(raw.position) ? raw.position : {};
    const node: Workflow['nodes'][number] = { id: raw.id, kind: raw.kind, ref: raw.ref, params: isPlainObject(raw.params) ? { ...raw.params } : {}, position: { x: num(pos.x, 0), y: num(pos.y, 0) } };
    if (typeof raw.version === 'number') node.version = raw.version;
    if (typeof raw.label === 'string' && raw.label !== '') node.label = raw.label;
    if (typeof raw.notes === 'string' && raw.notes !== '') node.notes = raw.notes;
    const p = policy(raw.policy);
    if (p) node.policy = p;
    nodes.push(node);
  }
  const edges: Workflow['edges'] = [];
  for (const [i, raw] of value.edges.entries()) {
    const from = isPlainObject(raw) && isPlainObject(raw.from) ? raw.from : null;
    const to = isPlainObject(raw) && isPlainObject(raw.to) ? raw.to : null;
    if (!isPlainObject(raw) || !from || !to || typeof from.node !== 'string' || typeof to.node !== 'string') return fail(`Wire ${i + 1} needs a "from" and a "to", each naming a node.`);
    edges.push({ id: text(raw.id, `e${i + 1}`), from: { node: from.node, port: text(from.port, 'out') }, to: { node: to.node, port: text(to.port, 'in') } });
  }
  const inputs: Workflow['inputs'] = [];
  for (const raw of Array.isArray(value.inputs) ? value.inputs : []) {
    if (!isPlainObject(raw) || typeof raw.name !== 'string') return fail('Every workflow input needs a "name".');
    const input: Workflow['inputs'][number] = { name: raw.name, label: text(raw.label, raw.name), kind: isKind(raw.kind) ? raw.kind : 'text' };
    if (raw.required === true) input.required = true;
    if (raw.default !== undefined) input.default = raw.default;
    if (typeof raw.description === 'string' && raw.description !== '') input.description = raw.description;
    if (raw.multiline === true) input.multiline = true;
    if (Array.isArray(raw.options) && raw.options.length > 0) input.options = strings(raw.options);
    if (raw.source === 'url' || raw.source === 'selection' || raw.source === 'clipboard' || raw.source === 'title') input.source = raw.source;
    inputs.push(input);
  }
  const s = isPlainObject(value.settings) ? value.settings : {};
  const settings: Workflow['settings'] = {};
  if (typeof s.profile === 'string' && s.profile !== '') settings.profile = s.profile;
  if (typeof s.session === 'string' && s.session !== '') settings.session = s.session;
  if (typeof s.default_timeout_ms === 'number') settings.default_timeout_ms = s.default_timeout_ms;
  if (typeof s.step_delay_ms === 'number') settings.step_delay_ms = s.step_delay_ms;
  const now = new Date().toISOString();
  return {
    ok: true,
    value: {
      schema: 'datakiln.workflow/v1',
      id: value.id,
      name: text(value.name, value.id).slice(0, 120) || value.id,
      description: text(value.description),
      tags: strings(value.tags),
      revision: Math.max(0, Math.trunc(num(value.revision, 0))),
      inputs,
      nodes,
      edges,
      settings,
      created_at: text(value.created_at, now),
      updated_at: text(value.updated_at, now),
    },
  };
}

export function shapeMolecule(value: unknown): Shaped<Molecule> {
  if (!isPlainObject(value)) return fail('A molecule must be a JSON object.');
  if (value.schema !== 'datakiln.molecule/v1') return fail('This is not a DataKiln molecule (its "schema" is not "datakiln.molecule/v1").');
  if (typeof value.id !== 'string' || !DOC_ID_PATTERN.test(value.id)) return fail('A molecule identifier may contain lower-case letters, digits and hyphens, up to 64 characters.');
  if (!Array.isArray(value.steps)) return fail('A molecule needs a "steps" list.');
  const steps: Molecule['steps'] = [];
  for (const [i, raw] of value.steps.entries()) {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || typeof raw.atom !== 'string') return fail(`Step ${i + 1} needs an "id" and an "atom".`);
    const step: Molecule['steps'][number] = { id: raw.id, atom: raw.atom, atom_version: Math.trunc(num(raw.atom_version, 1)), params: isPlainObject(raw.params) ? { ...raw.params } : {} };
    if (typeof raw.label === 'string' && raw.label !== '') step.label = raw.label;
    if (typeof raw.when === 'string' && raw.when.trim() !== '') step.when = raw.when;
    if (typeof raw.input_from === 'string' && raw.input_from.trim() !== '') step.input_from = raw.input_from;
    const p = policy(raw.policy);
    if (p) step.policy = p;
    steps.push(step);
  }
  const params: Molecule['params'] = [];
  for (const raw of Array.isArray(value.params) ? value.params : []) {
    if (!isPlainObject(raw) || typeof raw.name !== 'string') return fail('Every molecule parameter needs a "name".');
    const type = ['string', 'text', 'number', 'boolean', 'enum', 'target', 'json'].includes(raw.type as string) ? (raw.type as Molecule['params'][number]['type']) : 'string';
    const param: Molecule['params'][number] = { name: raw.name, label: text(raw.label, raw.name), type };
    if (raw.required === true) param.required = true;
    if (raw.default !== undefined) param.default = raw.default;
    if (Array.isArray(raw.options)) param.options = strings(raw.options);
    if (typeof raw.help === 'string' && raw.help !== '') param.help = raw.help;
    params.push(param);
  }
  const outputs: Molecule['outputs'] = [];
  for (const raw of Array.isArray(value.outputs) ? value.outputs : []) {
    if (!isPlainObject(raw) || typeof raw.name !== 'string' || typeof raw.from !== 'string') return fail('Every molecule output needs a "name" and a "from".');
    const output: Molecule['outputs'][number] = { name: raw.name, from: raw.from };
    if (isKind(raw.kind)) output.kind = raw.kind;
    outputs.push(output);
  }
  const now = new Date().toISOString();
  const molecule: Molecule = {
    schema: 'datakiln.molecule/v1',
    id: value.id,
    name: text(value.name, value.id).slice(0, 120) || value.id,
    description: text(value.description),
    tags: strings(value.tags),
    revision: Math.max(0, Math.trunc(num(value.revision, 0))),
    params,
    steps,
    outputs,
    created_at: text(value.created_at, now),
    updated_at: text(value.updated_at, now),
  };
  if (typeof value.site === 'string' && value.site !== '') molecule.site = value.site;
  if (isKind(value.input_kind)) molecule.input_kind = value.input_kind;
  return { ok: true, value: molecule };
}

export function shapeSelectors(value: unknown): Shaped<SelectorRegistry> {
  if (!isPlainObject(value)) return fail('A selector registry must be a JSON object.');
  if (value.schema !== 'datakiln.selectors/v1') return fail('This is not a DataKiln selector registry (its "schema" is not "datakiln.selectors/v1").');
  const sites: SelectorRegistry['sites'] = {};
  for (const [id, raw] of Object.entries(isPlainObject(value.sites) ? value.sites : {})) {
    if (!isPlainObject(raw)) return fail(`Site "${id}" must be an object.`);
    const keys: SelectorRegistry['sites'][string]['keys'] = {};
    for (const [keyId, k] of Object.entries(isPlainObject(raw.keys) ? raw.keys : {})) {
      if (!isPlainObject(k)) return fail(`Key "${id}.${keyId}" must be an object.`);
      const key: SelectorRegistry['sites'][string]['keys'][string] = { description: text(k.description), candidates: strings(k.candidates).map((c) => c.trim()).filter((c) => c !== '') };
      if (typeof k.verified_at === 'string') key.verified_at = k.verified_at;
      if (typeof k.note === 'string' && k.note !== '') key.note = k.note;
      keys[keyId] = key;
    }
    const site: SelectorRegistry['sites'][string] = { name: text(raw.name, id), base_url: text(raw.base_url), keys };
    const aliases = strings(raw.aliases);
    if (aliases.length > 0) site.aliases = aliases;
    if (raw.login_required === true) site.login_required = true;
    sites[id] = site;
  }
  const profiles: SelectorRegistry['profiles'] = {};
  for (const [id, raw] of Object.entries(isPlainObject(value.profiles) ? value.profiles : {})) {
    if (!isPlainObject(raw)) return fail(`Profile "${id}" must be an object.`);
    const profileSites: SelectorRegistry['profiles'][string]['sites'] = {};
    for (const [siteId, s] of Object.entries(isPlainObject(raw.sites) ? raw.sites : {})) {
      if (!isPlainObject(s)) return fail(`Profile "${id}" has a malformed entry for "${siteId}".`);
      const entry: SelectorRegistry['profiles'][string]['sites'][string] = {};
      if (typeof s.base_url === 'string' && s.base_url !== '') entry.base_url = s.base_url;
      if (isPlainObject(s.keys)) {
        entry.keys = {};
        for (const [keyId, list] of Object.entries(s.keys)) entry.keys[keyId] = strings(list);
      }
      profileSites[siteId] = entry;
    }
    const profile: SelectorRegistry['profiles'][string] = { name: text(raw.name, id), sites: profileSites };
    if (typeof raw.description === 'string' && raw.description !== '') profile.description = raw.description;
    profiles[id] = profile;
  }
  return { ok: true, value: { schema: 'datakiln.selectors/v1', version: Math.max(1, Math.trunc(num(value.version, 1))), sites, profiles } };
}
