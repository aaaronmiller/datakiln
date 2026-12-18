/**
 * The one validation procedure. The assembler, the save path and the run path
 * all call these functions, so they cannot disagree about a document.
 */
import { type AtomSpec, getAtom, suggestAdapter } from './atoms.ts';
import {
  DOC_ID_PATTERN,
  type DocumentContext,
  ID_PATTERN,
  type Molecule,
  type Policy,
  type SelectorRegistry,
  type Workflow,
  moleculeFields,
  nodeShape,
  parseTarget,
  splitRef,
} from './documents.ts';
import { type Field, applyDefaults, checkStatic, isEmpty, isTemplate } from './fields.ts';
import { isAssignable, isKind, KIND_LABEL, type Kind } from './kinds.ts';
import { checkExpression, checkTemplate, expressionRefs, templateRefs, walkStrings } from './template.ts';
import type { Ref } from './dkel.ts';
import { isPlainObject } from './text.ts';

export type IssueCode =
  | 'SCHEMA'
  | 'EMPTY'
  | 'INVALID_ID'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_ATOM'
  | 'UNKNOWN_MOLECULE'
  | 'MOLECULE_INVALID'
  | 'MOLECULE_RECURSION'
  | 'ATOM_NOT_ALLOWED'
  | 'VERSION_UNAVAILABLE'
  | 'PARAM_REQUIRED'
  | 'PARAM_TYPE'
  | 'PARAM_UNKNOWN'
  | 'TEMPLATE_SYNTAX'
  | 'UNKNOWN_PORT'
  | 'KIND_MISMATCH'
  | 'CYCLE'
  | 'EDGE_DANGLING'
  | 'INPUT_INVALID'
  | 'INPUT_UNCONNECTED'
  | 'REF_UNKNOWN_INPUT'
  | 'REF_UNKNOWN_STEP'
  | 'REF_NOT_UPSTREAM'
  | 'REF_UNKNOWN_PORT'
  | 'REF_UNKNOWN_PARAM'
  | 'REF_UNKNOWN'
  | 'REF_SCOPE'
  | 'UNKNOWN_KEY'
  | 'UNKNOWN_SITE'
  | 'POLICY_INVALID'
  | 'OUTPUT_INVALID';

export interface Issue {
  code: IssueCode;
  severity: 'error' | 'warning';
  message: string;
  hint?: string;
  /** Location in the document, for example `nodes[fill_1].params.target`. */
  path: string;
  node?: string;
  step?: string;
  edge?: string;
  param?: string;
  /** A primitive that would convert between the two kinds of a rejected wire. */
  adapter?: string;
}

export const RUN_FIELDS = ['id', 'started_at', 'date', 'time', 'workflow_id', 'workflow_name', 'workflow_revision', 'profile'] as const;
const GLOBAL_ROOTS = ['input', 'inputs', 'steps', 'params', 'item', 'index', 'run', 'sites', 'secrets'];

type Push = (issue: Omit<Issue, 'severity'> & { severity?: Issue['severity'] }) => void;

interface StepInfo {
  ports: Set<string>;
  upstream: boolean;
}

interface RefEnv {
  base: { path: string; node?: string; step?: string; param?: string };
  /** Declared workflow inputs; null where they cannot be read (inside a molecule). */
  inputs: Set<string> | null;
  steps: Map<string, StepInfo>;
  /** Declared molecule parameters; null at workflow level. */
  params: Set<string> | null;
  hasInput: boolean;
  selectors: SelectorRegistry | undefined;
  /** Word for a step in messages: "node" in a workflow, "step" in a molecule. */
  noun: string;
}

function checkRefs(refs: Ref[], locals: ReadonlySet<string>, env: RefEnv, push: Push): void {
  const at = env.base;
  for (const ref of refs) {
    const [root, a, b] = ref.path;
    const text = ref.path.join('.');
    switch (root) {
      case 'input':
        if (!env.hasInput) {
          push({
            ...at,
            code: 'INPUT_UNCONNECTED',
            message: `This ${env.noun} reads the incoming value, but nothing is connected to it.`,
            hint: 'Connect an earlier step to it, or replace {{input}} with a value.',
          });
        }
        break;
      case 'inputs':
        if (env.inputs === null) {
          push({ ...at, code: 'REF_SCOPE', message: `A molecule cannot read workflow inputs (${text}).`, hint: 'Declare a molecule parameter and read it as {{params.name}}.' });
        } else if (a !== undefined && !env.inputs.has(a)) {
          push({
            ...at,
            code: 'REF_UNKNOWN_INPUT',
            message: `The workflow has no input named "${a}".`,
            hint: env.inputs.size > 0 ? `Declared inputs: ${[...env.inputs].join(', ')}.` : 'Declare it under Inputs.',
          });
        }
        break;
      case 'steps': {
        if (a === undefined) break;
        const info = env.steps.get(a);
        if (!info) {
          push({ ...at, code: 'REF_UNKNOWN_STEP', message: `There is no ${env.noun} with the identifier "${a}".` });
        } else if (!info.upstream) {
          push({
            ...at,
            code: 'REF_NOT_UPSTREAM',
            message: `"${a}" does not run before this ${env.noun}, so its result is not available here.`,
            hint: env.noun === 'node' ? 'Connect them so that it runs first.' : 'Move this step below it.',
          });
        } else if (b !== undefined && !info.ports.has(b)) {
          push({ ...at, code: 'REF_UNKNOWN_PORT', message: `"${a}" has no output named "${b}".`, hint: `Its outputs: ${[...info.ports].join(', ') || 'none'}.` });
        }
        break;
      }
      case 'params':
        if (env.params === null) {
          push({ ...at, code: 'REF_SCOPE', message: `${text} can only be read inside a molecule.` });
        } else if (a !== undefined && !env.params.has(a)) {
          push({ ...at, code: 'REF_UNKNOWN_PARAM', message: `The molecule declares no parameter named "${a}".` });
        }
        break;
      case 'item':
      case 'index':
        if (!locals.has(root)) push({ ...at, code: 'REF_SCOPE', message: `${root} is only available in fields that work on one list entry at a time.` });
        break;
      case 'run':
        if (a !== undefined && !(RUN_FIELDS as readonly string[]).includes(a)) {
          push({ ...at, code: 'REF_UNKNOWN', message: `run has no field named "${a}".`, hint: `Available: ${RUN_FIELDS.join(', ')}.` });
        }
        break;
      case 'sites':
        if (a !== undefined && env.selectors && !env.selectors.sites[a]) {
          push({ ...at, code: 'UNKNOWN_SITE', message: `The selector registry has no site named "${a}".` });
        }
        break;
      case 'secrets':
        break;
      default:
        push({ ...at, code: 'REF_UNKNOWN', message: `"${root}" is not a name that can be read here.`, hint: `Available: ${GLOBAL_ROOTS.join(', ')}.` });
    }
  }
}

function checkTarget(value: string, env: RefEnv, push: Push): void {
  if (isTemplate(value)) return;
  const text = value.trim();
  if (!text.startsWith('@')) return;
  const parsed = parseTarget(text);
  if (parsed.kind !== 'key') {
    push({ ...env.base, code: 'UNKNOWN_KEY', message: `"${text}" is not a selector key.`, hint: 'Write keys as @site.key.' });
    return;
  }
  if (!env.selectors) return;
  const site = env.selectors.sites[parsed.site];
  if (!site) {
    push({ ...env.base, code: 'UNKNOWN_SITE', message: `The selector registry has no site named "${parsed.site}".` });
  } else if (!site.keys[parsed.key]) {
    const known = Object.keys(site.keys);
    push({
      ...env.base,
      code: 'UNKNOWN_KEY',
      message: `The site "${parsed.site}" has no key named "${parsed.key}".`,
      hint: known.length > 0 ? `Known keys: ${known.join(', ')}.` : 'Add it in the selector lab.',
    });
  }
}

/** Check a set of parameter values against their field descriptors. */
function checkParams(fields: Readonly<Record<string, Field>>, values: unknown, env: RefEnv, push: Push): Record<string, unknown> {
  const base = env.base;
  if (!isPlainObject(values)) {
    push({ ...base, path: `${base.path}.params`, code: 'SCHEMA', message: 'Parameters must be a set of name and value pairs.' });
    return {};
  }
  for (const name of Object.keys(values)) {
    if (!Object.prototype.hasOwnProperty.call(fields, name)) {
      push({ ...base, path: `${base.path}.params.${name}`, param: name, code: 'PARAM_UNKNOWN', message: `"${name}" is not a parameter of this ${env.noun}.`, hint: 'Remove it.' });
    }
  }
  const filled = applyDefaults(fields, values);
  for (const [name, f] of Object.entries(fields)) {
    const value = filled[name];
    const local: RefEnv = { ...env, base: { ...base, path: `${base.path}.params.${name}`, param: name } };
    const problem = checkStatic(f, value);
    if (problem) push({ ...local.base, code: problem.code, message: problem.message });
    if (isEmpty(value) || f.type === 'molecule' || f.type === 'bindings') continue;
    const locals = new Set(f.locals ?? []);
    if (f.type === 'expression') {
      if (typeof value !== 'string') continue;
      const bad = checkExpression(value);
      if (bad) push({ ...local.base, code: 'TEMPLATE_SYNTAX', message: `${f.label}: ${bad.message}` });
      else checkRefs(expressionRefs(value), locals, local, push);
      continue;
    }
    walkStrings(value, (text) => {
      if (!text.includes('{{')) return;
      const bad = checkTemplate(text);
      if (bad) push({ ...local.base, code: 'TEMPLATE_SYNTAX', message: `${f.label}: ${bad.message}` });
      else checkRefs(templateRefs(text), locals, local, push);
    });
    if (f.type === 'target' && typeof value === 'string') checkTarget(value, local, push);
  }
  return filled;
}

function checkPolicy(policy: Policy | undefined, base: RefEnv['base'], push: Push): void {
  if (policy === undefined) return;
  const bad = (field: string, message: string) => push({ ...base, path: `${base.path}.policy.${field}`, code: 'POLICY_INVALID', message });
  if (!isPlainObject(policy)) return bad('', 'The step policy must be a set of name and value pairs.');
  const int = (v: unknown, max: number) => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max);
  if (!int(policy.retries, 10)) bad('retries', 'Retries must be a whole number from 0 to 10.');
  if (!int(policy.retry_delay_ms, 600_000)) bad('retry_delay_ms', 'The retry delay must be between 0 and 600000 milliseconds.');
  if (!int(policy.timeout_ms, 86_400_000)) bad('timeout_ms', 'The time limit must be a whole number of milliseconds, 0 for no limit.');
  if (policy.on_error !== undefined && policy.on_error !== 'fail' && policy.on_error !== 'continue') bad('on_error', 'On error must be fail or continue.');
}

function checkVersion(atom: AtomSpec, version: unknown, base: RefEnv['base'], push: Push): void {
  if (version === undefined || version === atom.version) return;
  push({
    ...base,
    code: 'VERSION_UNAVAILABLE',
    message: `This step was built for version ${String(version)} of ${atom.id}, but the registry offers version ${atom.version}.`,
    hint: 'Re-add the step from the catalogue to adopt the current version.',
  });
}

/** Check a repeat step's molecule and the values bound to its parameters. */
function checkEach(filled: Record<string, unknown>, env: RefEnv, ctx: DocumentContext, push: Push, visiting: readonly string[]): void {
  const ref = filled.molecule;
  const base = env.base;
  if (typeof ref !== 'string' || ref === '') return;
  const target = ctx.molecules[ref];
  if (!target) {
    push({ ...base, path: `${base.path}.params.molecule`, param: 'molecule', code: 'UNKNOWN_MOLECULE', message: `There is no molecule with the identifier "${ref}".` });
    return;
  }
  if (visiting.includes(ref)) {
    push({ ...base, path: `${base.path}.params.molecule`, param: 'molecule', code: 'MOLECULE_RECURSION', message: `The molecule "${ref}" would repeat itself without end (${[...visiting, ref].join(' \u2192 ')}).` });
    return;
  }
  if (validateMoleculeInner(target, ctx, [...visiting, ref]).some((i) => i.severity === 'error')) {
    push({ ...base, path: `${base.path}.params.molecule`, param: 'molecule', code: 'MOLECULE_INVALID', message: `The molecule "${target.name}" has problems of its own.`, hint: 'Open it in the library to see them.' });
  }
  const fields = moleculeFields(target);
  const bindings = isPlainObject(filled.bindings) ? filled.bindings : {};
  const withLocals: Record<string, Field> = {};
  for (const [name, f] of Object.entries(fields)) withLocals[name] = { ...f, locals: ['item', 'index'] };
  const sub: RefEnv = { ...env, base: { ...base, path: `${base.path}.params.bindings`, param: 'bindings' } };
  const pushNested: Push = (issue) => push({ ...issue, path: issue.path.replace('.params.bindings.params.', '.params.bindings.'), param: 'bindings' });
  checkParams(withLocals, bindings, sub, pushNested);
}

// ───────────────────────────── molecule ─────────────────────────────

const PARAM_TYPES = ['string', 'text', 'number', 'boolean', 'enum', 'target', 'json'];

function validateMoleculeInner(mol: Molecule, ctx: DocumentContext, visiting: readonly string[]): Issue[] {
  const issues: Issue[] = [];
  const push: Push = (issue) => issues.push({ severity: 'error', ...issue });
  if (!isPlainObject(mol) || mol.schema !== 'datakiln.molecule/v1') {
    push({ path: 'schema', code: 'SCHEMA', message: 'This is not a molecule document (schema must be datakiln.molecule/v1).' });
    return issues;
  }
  if (typeof mol.id !== 'string' || !DOC_ID_PATTERN.test(mol.id)) push({ path: 'id', code: 'INVALID_ID', message: 'The molecule identifier must be lower-case letters, digits and hyphens.' });
  if (typeof mol.name !== 'string' || mol.name.trim() === '') push({ path: 'name', code: 'SCHEMA', message: 'The molecule needs a name.' });
  if (!Array.isArray(mol.params) || !Array.isArray(mol.steps) || !Array.isArray(mol.outputs)) {
    push({ path: '', code: 'SCHEMA', message: 'A molecule needs params, steps and outputs lists.' });
    return issues;
  }
  if (mol.input_kind !== undefined && !isKind(mol.input_kind)) push({ path: 'input_kind', code: 'SCHEMA', message: `"${String(mol.input_kind)}" is not a data kind.` });

  const paramNames = new Set<string>();
  mol.params.forEach((p, i) => {
    const path = `params[${i}]`;
    if (!isPlainObject(p) || typeof p.name !== 'string' || !ID_PATTERN.test(p.name)) {
      push({ path, code: 'INVALID_ID', message: 'A parameter name must start with a letter and use lower-case letters, digits and underscores.' });
      return;
    }
    if (paramNames.has(p.name)) push({ path, code: 'DUPLICATE_ID', message: `The parameter "${p.name}" is declared twice.` });
    paramNames.add(p.name);
    if (!PARAM_TYPES.includes(p.type)) push({ path, param: p.name, code: 'SCHEMA', message: `"${String(p.type)}" is not a parameter type.` });
    if (p.type === 'enum' && (!Array.isArray(p.options) || p.options.length === 0)) push({ path, param: p.name, code: 'SCHEMA', message: `The parameter "${p.name}" needs a list of options.` });
  });

  if (mol.steps.length === 0) push({ path: 'steps', code: 'EMPTY', message: 'This molecule has no steps yet.', hint: 'Add a step from the catalogue.' });

  const stepIds = new Map<string, number>();
  mol.steps.forEach((s, i) => {
    if (isPlainObject(s) && typeof s.id === 'string') {
      if (stepIds.has(s.id)) push({ path: `steps[${s.id}]`, step: s.id, code: 'DUPLICATE_ID', message: `Two steps share the identifier "${s.id}".` });
      else stepIds.set(s.id, i);
    }
  });

  mol.steps.forEach((s, i) => {
    if (!isPlainObject(s) || typeof s.id !== 'string') {
      push({ path: `steps[${i}]`, code: 'SCHEMA', message: 'A step needs an identifier, an atom and parameters.' });
      return;
    }
    const base = { path: `steps[${s.id}]`, step: s.id };
    if (!ID_PATTERN.test(s.id)) push({ ...base, code: 'INVALID_ID', message: `"${s.id}" is not a valid step identifier.` });
    const atom = getAtom(String(s.atom));
    if (!atom) {
      push({ ...base, code: 'UNKNOWN_ATOM', message: `There is no primitive named "${String(s.atom)}".` });
      return;
    }
    if (atom.id === 'flow.if') {
      push({ ...base, code: 'ATOM_NOT_ALLOWED', message: 'Branch cannot be used inside a molecule, because a molecule is a straight sequence.', hint: 'Give a step an "Only when" condition instead.' });
    }
    checkVersion(atom, s.atom_version, base, push);
    checkPolicy(s.policy, base, push);
    const steps = new Map<string, StepInfo>();
    for (const other of mol.steps) {
      if (!isPlainObject(other) || typeof other.id !== 'string' || other.id === s.id) continue;
      const otherAtom = getAtom(String(other.atom));
      steps.set(other.id, { ports: new Set(otherAtom?.outputs.map((p) => p.name) ?? []), upstream: (stepIds.get(other.id) ?? Infinity) < i });
    }
    const env: RefEnv = { base, inputs: null, steps, params: paramNames, hasInput: true, selectors: ctx.selectors, noun: 'step' };
    const filled = checkParams(atom.params, s.params ?? {}, env, push);
    if (atom.id === 'flow.each') checkEach(filled, env, ctx, push, visiting);
    if (s.when !== undefined && s.when !== '') {
      const local = { ...env, base: { ...base, path: `${base.path}.when`, param: 'when' } };
      const bad = typeof s.when === 'string' ? checkExpression(s.when) : { message: 'The condition must be text.', pos: 0 };
      if (bad) push({ ...local.base, code: 'TEMPLATE_SYNTAX', message: `Only when: ${bad.message}` });
      else checkRefs(expressionRefs(s.when), new Set(), local, push);
    }
    if (s.input_from !== undefined && s.input_from !== '') {
      const [from, port] = splitRef(String(s.input_from));
      const info = steps.get(from);
      const where = { ...base, path: `${base.path}.input_from`, param: 'input_from' };
      if (!info) push({ ...where, code: 'REF_UNKNOWN_STEP', message: `Input from: there is no step with the identifier "${from}".` });
      else if (!info.upstream) push({ ...where, code: 'REF_NOT_UPSTREAM', message: `Input from: "${from}" does not run before this step.` });
      else if (!info.ports.has(port)) push({ ...where, code: 'REF_UNKNOWN_PORT', message: `Input from: "${from}" has no output named "${port}".` });
    }
  });

  const outputNames = new Set<string>();
  mol.outputs.forEach((o, i) => {
    const path = `outputs[${i}]`;
    if (!isPlainObject(o) || typeof o.name !== 'string' || !ID_PATTERN.test(o.name)) {
      push({ path, code: 'OUTPUT_INVALID', message: 'An output name must start with a letter and use lower-case letters, digits and underscores.' });
      return;
    }
    if (outputNames.has(o.name)) push({ path, code: 'DUPLICATE_ID', message: `The output "${o.name}" is declared twice.` });
    outputNames.add(o.name);
    const [from, port] = splitRef(String(o.from ?? ''));
    const step = mol.steps.find((s) => isPlainObject(s) && s.id === from);
    const atom = step ? getAtom(String(step.atom)) : undefined;
    if (!step) push({ path, code: 'OUTPUT_INVALID', message: `The output "${o.name}" reads a step that does not exist ("${from}").` });
    else if (atom && !atom.outputs.some((p) => p.name === port)) push({ path, code: 'OUTPUT_INVALID', message: `The output "${o.name}" reads "${port}", which "${from}" does not produce.` });
    if (o.kind !== undefined && !isKind(o.kind)) push({ path, code: 'OUTPUT_INVALID', message: `"${String(o.kind)}" is not a data kind.` });
  });
  return issues;
}

export function validateMolecule(molecule: Molecule, ctx: DocumentContext): Issue[] {
  return validateMoleculeInner(molecule, ctx, isPlainObject(molecule) && typeof molecule.id === 'string' ? [molecule.id] : []);
}

// ───────────────────────────── workflow ─────────────────────────────

export function validateWorkflow(wf: Workflow, ctx: DocumentContext): Issue[] {
  const issues: Issue[] = [];
  const push: Push = (issue) => issues.push({ severity: 'error', ...issue });
  if (!isPlainObject(wf) || wf.schema !== 'datakiln.workflow/v1') {
    push({ path: 'schema', code: 'SCHEMA', message: 'This is not a workflow document (schema must be datakiln.workflow/v1).' });
    return issues;
  }
  if (typeof wf.id !== 'string' || !DOC_ID_PATTERN.test(wf.id)) push({ path: 'id', code: 'INVALID_ID', message: 'The workflow identifier must be lower-case letters, digits and hyphens.' });
  if (typeof wf.name !== 'string' || wf.name.trim() === '') push({ path: 'name', code: 'SCHEMA', message: 'The workflow needs a name.' });
  if (!Array.isArray(wf.nodes) || !Array.isArray(wf.edges) || !Array.isArray(wf.inputs)) {
    push({ path: '', code: 'SCHEMA', message: 'A workflow needs inputs, nodes and edges lists.' });
    return issues;
  }
  if (wf.settings !== undefined && !isPlainObject(wf.settings)) push({ path: 'settings', code: 'SCHEMA', message: 'Settings must be a set of name and value pairs.' });
  const profile = wf.settings?.profile;
  if (profile && ctx.selectors && !ctx.selectors.profiles[profile]) {
    push({ path: 'settings.profile', code: 'UNKNOWN_SITE', message: `The selector registry has no profile named "${profile}".` });
  }

  // Inputs.
  const inputNames = new Set<string>();
  wf.inputs.forEach((input, i) => {
    const path = `inputs[${i}]`;
    if (!isPlainObject(input) || typeof input.name !== 'string' || !ID_PATTERN.test(input.name)) {
      push({ path, code: 'INPUT_INVALID', message: 'An input name must start with a letter and use lower-case letters, digits and underscores.' });
      return;
    }
    if (inputNames.has(input.name)) push({ path, code: 'DUPLICATE_ID', message: `The input "${input.name}" is declared twice.` });
    inputNames.add(input.name);
    if (!isKind(input.kind)) push({ path, code: 'INPUT_INVALID', message: `The input "${input.name}" has an unknown data kind "${String(input.kind)}".` });
    if (Array.isArray(input.options) && input.options.length > 0 && typeof input.default === 'string' && input.default !== '' && !input.options.includes(input.default)) {
      push({ path, code: 'INPUT_INVALID', message: `The default of the input "${input.name}" is not one of its choices (${input.options.join(', ')}).` });
    }
  });

  if (wf.nodes.length === 0) push({ path: 'nodes', code: 'EMPTY', message: 'This workflow has no steps yet.', hint: 'Add a step from the catalogue.' });

  // Nodes: identity and shape.
  const shapes = new Map<string, ReturnType<typeof nodeShape>>();
  const order = new Map<string, number>();
  wf.nodes.forEach((node, i) => {
    if (!isPlainObject(node) || typeof node.id !== 'string') {
      push({ path: `nodes[${i}]`, code: 'SCHEMA', message: 'A node needs an identifier, a kind, a reference and parameters.' });
      return;
    }
    const base = { path: `nodes[${node.id}]`, node: node.id };
    if (!ID_PATTERN.test(node.id)) push({ ...base, code: 'INVALID_ID', message: `"${node.id}" is not a valid node identifier.`, hint: 'Start with a letter; use lower-case letters, digits and underscores.' });
    if (order.has(node.id)) {
      push({ ...base, code: 'DUPLICATE_ID', message: `Two nodes share the identifier "${node.id}".` });
      return;
    }
    order.set(node.id, i);
    if (node.kind !== 'atom' && node.kind !== 'molecule') {
      push({ ...base, code: 'SCHEMA', message: `A node must be an atom or a molecule, not "${String(node.kind)}".` });
      shapes.set(node.id, null);
      return;
    }
    const shape = nodeShape(node, ctx);
    shapes.set(node.id, shape);
    if (!shape) {
      push(
        node.kind === 'atom'
          ? { ...base, code: 'UNKNOWN_ATOM', message: `There is no primitive named "${node.ref}".`, hint: 'Replace this node with one from the catalogue.' }
          : { ...base, code: 'UNKNOWN_MOLECULE', message: `There is no molecule with the identifier "${node.ref}".`, hint: 'Restore it in the library, or replace this node.' },
      );
    }
  });

  // Edges.
  const edgeIds = new Set<string>();
  const incoming = new Map<string, { from: string; port: string }[]>();
  const forward = new Map<string, string[]>();
  for (const id of order.keys()) {
    incoming.set(id, []);
    forward.set(id, []);
  }
  wf.edges.forEach((edge, i) => {
    if (!isPlainObject(edge) || !isPlainObject(edge.from) || !isPlainObject(edge.to)) {
      push({ path: `edges[${i}]`, code: 'SCHEMA', message: 'A wire needs an identifier, a from end and a to end.' });
      return;
    }
    const base = { path: `edges[${edge.id}]`, edge: edge.id };
    if (typeof edge.id !== 'string' || edge.id === '') push({ ...base, path: `edges[${i}]`, code: 'INVALID_ID', message: 'A wire needs an identifier.' });
    else if (edgeIds.has(edge.id)) push({ ...base, code: 'DUPLICATE_ID', message: `Two wires share the identifier "${edge.id}".` });
    edgeIds.add(edge.id);
    const fromOk = order.has(edge.from.node);
    const toOk = order.has(edge.to.node);
    if (!fromOk || !toOk) {
      const missing = !fromOk ? edge.from.node : edge.to.node;
      push({ ...base, code: 'EDGE_DANGLING', message: `This wire is attached to "${String(missing)}", which does not exist.`, hint: 'Remove the wire.' });
      return;
    }
    if (edge.from.node === edge.to.node) {
      push({ ...base, node: edge.to.node, code: 'CYCLE', message: `"${edge.from.node}" is wired to itself.`, hint: 'Remove the wire.' });
      return;
    }
    const fromShape = shapes.get(edge.from.node);
    const toShape = shapes.get(edge.to.node);
    const out = fromShape?.outputs.find((p) => p.name === edge.from.port);
    const inp = toShape?.inputs.find((p) => p.name === edge.to.port);
    if (fromShape && !out) {
      push({ ...base, node: edge.from.node, code: 'UNKNOWN_PORT', message: `"${edge.from.node}" has no output named "${edge.from.port}".`, hint: `Its outputs: ${fromShape.outputs.map((p) => p.name).join(', ') || 'none'}.` });
    }
    if (toShape && !inp) {
      push({ ...base, node: edge.to.node, code: 'UNKNOWN_PORT', message: `"${edge.to.node}" has no input named "${edge.to.port}".`, hint: 'Wires end at the input named in.' });
    }
    if (out && inp && !isAssignable(out.kind, inp.kind)) {
      const adapter = suggestAdapter(out.kind, inp.kind);
      const adapterAtom = adapter ? getAtom(adapter) : undefined;
      push({
        ...base,
        node: edge.to.node,
        code: 'KIND_MISMATCH',
        message: `"${edge.from.node}.${out.name}" produces ${kindWord(out.kind)}, but "${edge.to.node}" accepts ${kindWord(inp.kind)}.`,
        hint: adapterAtom ? `Put ${adapterAtom.title} (${adapterAtom.id}) between them.` : 'Connect a different output, or read the value by reference in a parameter.',
        adapter: adapter ?? undefined,
      });
    }
    incoming.get(edge.to.node)!.push({ from: edge.from.node, port: edge.from.port });
    forward.get(edge.from.node)!.push(edge.to.node);
  });

  // Cycles.
  const cyclic = findCycleMembers([...order.keys()], forward, incoming);
  if (cyclic.length > 0) {
    push({ path: `nodes[${cyclic[0]}]`, node: cyclic[0], code: 'CYCLE', message: `These nodes form a loop: ${cyclic.join(' \u2192 ')}.`, hint: 'Remove one of the wires between them. To repeat steps, use Repeat with a molecule.' });
  }

  // Upstream sets for reference checks.
  const upstreamCache = new Map<string, Set<string>>();
  const upstreamOf = (id: string): Set<string> => {
    const cached = upstreamCache.get(id);
    if (cached) return cached;
    const seen = new Set<string>();
    const stack = [...(incoming.get(id) ?? []).map((e) => e.from)];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (seen.has(n) || n === id) continue;
      seen.add(n);
      for (const e of incoming.get(n) ?? []) stack.push(e.from);
    }
    upstreamCache.set(id, seen);
    return seen;
  };

  // Nodes: parameters.
  const moleculeIssues = new Map<string, boolean>();
  for (const node of wf.nodes) {
    if (!isPlainObject(node) || typeof node.id !== 'string') continue;
    const shape = shapes.get(node.id);
    if (!shape) continue;
    const base = { path: `nodes[${node.id}]`, node: node.id };
    if (shape.atom) checkVersion(shape.atom, node.version, base, push);
    if (shape.molecule) {
      const id = shape.molecule.id;
      if (!moleculeIssues.has(id)) moleculeIssues.set(id, validateMolecule(shape.molecule, ctx).some((i) => i.severity === 'error'));
      if (moleculeIssues.get(id)) push({ ...base, code: 'MOLECULE_INVALID', message: `The molecule "${shape.molecule.name}" has problems of its own.`, hint: 'Open it in the library to see them.' });
    }
    checkPolicy(node.policy, base, push);
    if (!isPlainObject(node.position) || typeof node.position.x !== 'number' || typeof node.position.y !== 'number') {
      push({ ...base, path: `${base.path}.position`, code: 'SCHEMA', message: 'A node needs a position with x and y.' });
    }
    const up = upstreamOf(node.id);
    const steps = new Map<string, StepInfo>();
    for (const [otherId, otherShape] of shapes) {
      if (otherId === node.id) continue;
      steps.set(otherId, { ports: new Set(otherShape?.outputs.map((p) => p.name) ?? []), upstream: up.has(otherId) });
    }
    const env: RefEnv = {
      base,
      inputs: inputNames,
      steps,
      params: null,
      hasInput: (incoming.get(node.id) ?? []).length > 0,
      selectors: ctx.selectors,
      noun: 'node',
    };
    const filled = checkParams(shape.fields, node.params ?? {}, env, push);
    if (shape.atom?.id === 'flow.each') checkEach(filled, env, ctx, push, []);
  }
  return issues;
}

function kindWord(kind: Kind): string {
  const label = KIND_LABEL[kind].toLowerCase();
  return /^[aeiou]/.test(label) ? `an ${label}` : kind === 'text' || kind === 'markdown' || kind === 'html' ? label : `a ${label}`;
}

/** Nodes that sit on a loop, in document order. Empty when the graph has none. */
function findCycleMembers(ids: string[], forward: Map<string, string[]>, incoming: Map<string, { from: string }[]>): string[] {
  const alive = new Set(ids);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...alive]) {
      const hasIn = (incoming.get(id) ?? []).some((e) => alive.has(e.from));
      const hasOut = (forward.get(id) ?? []).some((t) => alive.has(t));
      if (!hasIn || !hasOut) {
        alive.delete(id);
        changed = true;
      }
    }
  }
  return ids.filter((id) => alive.has(id));
}

// ───────────────────────────── selectors ─────────────────────────────

const SITE_ID = /^[a-z0-9_-]{1,40}$/;

export function validateSelectors(reg: SelectorRegistry): Issue[] {
  const issues: Issue[] = [];
  const push: Push = (issue) => issues.push({ severity: 'error', ...issue });
  if (!isPlainObject(reg) || reg.schema !== 'datakiln.selectors/v1') {
    push({ path: 'schema', code: 'SCHEMA', message: 'This is not a selector registry (schema must be datakiln.selectors/v1).' });
    return issues;
  }
  if (typeof reg.version !== 'number' || !Number.isInteger(reg.version) || reg.version < 0) push({ path: 'version', code: 'SCHEMA', message: 'The registry version must be a whole number.' });
  if (!isPlainObject(reg.sites) || !isPlainObject(reg.profiles)) {
    push({ path: '', code: 'SCHEMA', message: 'A selector registry needs sites and profiles.' });
    return issues;
  }
  for (const [siteId, site] of Object.entries(reg.sites)) {
    const path = `sites.${siteId}`;
    if (!SITE_ID.test(siteId)) push({ path, code: 'INVALID_ID', message: `"${siteId}" is not a valid site identifier.` });
    if (!isPlainObject(site) || typeof site.base_url !== 'string' || !/^https?:\/\/|^\{origin\}/.test(site.base_url)) {
      push({ path: `${path}.base_url`, code: 'SCHEMA', message: `The site "${siteId}" needs a base address that starts with http:// or https://.` });
      continue;
    }
    if (!isPlainObject(site.keys)) {
      push({ path: `${path}.keys`, code: 'SCHEMA', message: `The site "${siteId}" needs a keys section.` });
      continue;
    }
    for (const [keyId, key] of Object.entries(site.keys)) {
      const keyPath = `${path}.keys.${keyId}`;
      if (!SITE_ID.test(keyId)) push({ path: keyPath, code: 'INVALID_ID', message: `"${keyId}" is not a valid key name.` });
      if (!isPlainObject(key) || !Array.isArray(key.candidates) || key.candidates.length === 0 || key.candidates.some((c) => typeof c !== 'string' || c.trim() === '')) {
        push({ path: `${keyPath}.candidates`, code: 'SCHEMA', message: `The key "${siteId}.${keyId}" needs at least one alternative, and none may be empty.` });
      }
    }
  }
  for (const [profileId, profile] of Object.entries(reg.profiles)) {
    const path = `profiles.${profileId}`;
    if (!SITE_ID.test(profileId)) push({ path, code: 'INVALID_ID', message: `"${profileId}" is not a valid profile identifier.` });
    if (!isPlainObject(profile) || !isPlainObject(profile.sites)) {
      push({ path, code: 'SCHEMA', message: `The profile "${profileId}" needs a sites section.` });
      continue;
    }
    for (const [siteId, override] of Object.entries(profile.sites)) {
      const site = reg.sites[siteId];
      if (!site) {
        push({ path: `${path}.sites.${siteId}`, code: 'UNKNOWN_SITE', message: `The profile "${profileId}" overrides "${siteId}", which is not a registered site.` });
        continue;
      }
      for (const [keyId, candidates] of Object.entries(override.keys ?? {})) {
        if (!site.keys?.[keyId]) push({ path: `${path}.sites.${siteId}.keys.${keyId}`, code: 'UNKNOWN_KEY', message: `The profile "${profileId}" overrides "${siteId}.${keyId}", which is not a registered key.` });
        if (!Array.isArray(candidates) || candidates.some((c) => typeof c !== 'string' || c.trim() === '')) {
          push({ path: `${path}.sites.${siteId}.keys.${keyId}`, code: 'SCHEMA', message: `The override for "${siteId}.${keyId}" must be a list of selectors.` });
        }
      }
    }
  }
  return issues;
}

export function hasErrors(issues: readonly Issue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}
