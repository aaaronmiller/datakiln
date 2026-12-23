/**
 * The assembler's working state: the document being edited, what is selected,
 * the undo history and the run being watched. Validation and the plan are
 * derived from the document with the same functions the service uses.
 */
import {
  type Issue,
  type Molecule,
  type Node,
  type NodeShape,
  type Policy,
  type RunEvent,
  type RunRecord,
  type RunRequest,
  type StepStatus,
  type Workflow,
  type WorkflowInput,
  RUN_FIELDS,
  ancestors,
  applyEvent,
  compileWorkflow,
  createNode,
  createWorkflow,
  fuseChain,
  isAssignable,
  isSimpleChain,
  nodeShape,
  nodeStates,
  renameNode,
  topologicalOrder,
  uniqueId,
  validateWorkflow,
  wouldCycle,
  wrapLayout,
} from '@datakiln/schema';
import { api, followRun } from '#lib/api.ts';
import type { RefOption } from '#lib/components/molecules/RefMenu.svelte';
import { library } from '#lib/state/library.svelte.ts';

export const NODE_W = 232;
export const NODE_H = 76;
export const PORT_GAP = 20;

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export class Editor {
  doc = $state<Workflow>(createWorkflow('untitled', 'Untitled'));
  private savedText = $state('');
  selection = $state<string[]>([]);
  selectedEdge = $state<string | null>(null);
  view = $state({ x: 48, y: 48, k: 1 });
  /** Parameter to bring into view in the inspector, set when an issue is chosen. */
  focusParam = $state<string | null>(null);

  run = $state<RunRecord | null>(null);
  runEvents = $state<RunEvent[]>([]);
  runLive = $state(false);
  private stopFollowing: (() => void) | null = null;

  private undoStack = $state<string[]>([]);
  private redoStack = $state<string[]>([]);
  private lastKey = '';
  private lastAt = 0;

  issues: Issue[] = $derived(validateWorkflow(this.doc, library.context));
  compiled = $derived(compileWorkflow(this.doc, library.context));
  errors = $derived(this.issues.filter((i) => i.severity === 'error').length);
  warnings = $derived(this.issues.filter((i) => i.severity === 'warning').length);
  dirty = $derived(JSON.stringify(this.doc) !== this.savedText);
  order = $derived(topologicalOrder(this.doc));
  chain = $derived(isSimpleChain(this.doc));
  states: Record<string, StepStatus> = $derived(this.run ? nodeStates(this.run.steps) : {});
  canUndo = $derived(this.undoStack.length > 0);
  canRedo = $derived(this.redoStack.length > 0);
  selected: Node | undefined = $derived(this.selection.length === 1 ? this.doc.nodes.find((n) => n.id === this.selection[0]) : undefined);

  load(workflow: Workflow): void {
    this.doc = plain(workflow);
    this.savedText = JSON.stringify(this.doc);
    this.selection = [];
    this.selectedEdge = null;
    this.undoStack = [];
    this.redoStack = [];
    this.detachRun();
  }

  /** Take the stored form of the document after a save, keeping selection and history. */
  markSaved(workflow: Workflow): void {
    this.doc.revision = workflow.revision;
    this.doc.updated_at = workflow.updated_at;
    this.doc.created_at = workflow.created_at;
    this.savedText = JSON.stringify(this.doc);
  }

  /** Put another version of the document on screen as an unsaved change, keeping the stored revision number. */
  replaceDocument(workflow: Workflow): void {
    this.record();
    this.doc = { ...plain(workflow), id: this.doc.id, revision: this.doc.revision };
    this.selection = [];
    this.selectedEdge = null;
  }

  shape(node: Pick<Node, 'kind' | 'ref'>): NodeShape | null {
    return nodeShape(node, library.context);
  }

  node(id: string): Node | undefined {
    return this.doc.nodes.find((n) => n.id === id);
  }

  issuesFor(nodeId: string): Issue[] {
    return this.issues.filter((i) => i.node === nodeId);
  }

  // ───────────── history ─────────────

  /** Remember the document before a change. Changes with the same key in quick succession count as one. */
  private record(key = ''): void {
    const now = Date.now();
    if (key !== '' && key === this.lastKey && now - this.lastAt < 900) {
      this.lastAt = now;
      return;
    }
    this.lastKey = key;
    this.lastAt = now;
    this.undoStack = [...this.undoStack.slice(-79), JSON.stringify(this.doc)];
    this.redoStack = [];
  }

  undo(): void {
    const previous = this.undoStack.at(-1);
    if (previous === undefined) return;
    this.redoStack = [...this.redoStack, JSON.stringify(this.doc)];
    this.undoStack = this.undoStack.slice(0, -1);
    this.restore(previous);
  }

  redo(): void {
    const next = this.redoStack.at(-1);
    if (next === undefined) return;
    this.undoStack = [...this.undoStack, JSON.stringify(this.doc)];
    this.redoStack = this.redoStack.slice(0, -1);
    this.restore(next);
  }

  private restore(text: string): void {
    this.doc = JSON.parse(text) as Workflow;
    this.lastKey = '';
    this.selection = this.selection.filter((id) => this.doc.nodes.some((n) => n.id === id));
    this.selectedEdge = null;
  }

  // ───────────── selection ─────────────

  select(id: string, additive = false): void {
    this.selectedEdge = null;
    if (!additive) this.selection = [id];
    else this.selection = this.selection.includes(id) ? this.selection.filter((s) => s !== id) : [...this.selection, id];
  }

  selectEdge(id: string): void {
    this.selection = [];
    this.selectedEdge = id;
  }

  clearSelection(): void {
    this.selection = [];
    this.selectedEdge = null;
  }

  /** Move the selection to the next or previous node in plan order. */
  step(direction: 1 | -1): void {
    if (this.order.length === 0) return;
    const at = this.selection.length === 1 ? this.order.indexOf(this.selection[0]!) : -1;
    const next = at === -1 ? (direction === 1 ? 0 : this.order.length - 1) : Math.min(this.order.length - 1, Math.max(0, at + direction));
    this.select(this.order[next]!);
  }

  // ───────────── nodes and wires ─────────────

  /**
   * Add a node. With one node selected, the new node is placed after it and
   * wired from its first output when the two kinds fit.
   */
  addNode(kind: Node['kind'], ref: string, at?: { x: number; y: number }): Node {
    this.record();
    const anchor = this.selected;
    let position = at;
    if (!position) {
      if (anchor) position = { x: anchor.position.x + NODE_W + 68, y: anchor.position.y };
      else if (this.doc.nodes.length > 0) {
        const last = this.doc.nodes.reduce((a, b) => (b.position.x > a.position.x ? b : a));
        position = { x: last.position.x + NODE_W + 68, y: last.position.y };
      } else position = { x: 80, y: 120 };
      while (this.doc.nodes.some((n) => Math.abs(n.position.x - position!.x) < 40 && Math.abs(n.position.y - position!.y) < 40)) position = { x: position.x, y: position.y + NODE_H + 54 };
    }
    const node = createNode(this.doc, kind, ref, { x: Math.round(position.x), y: Math.round(position.y) }, library.context);
    this.doc.nodes.push(node);
    if (anchor && !at) {
      const from = this.shape(anchor)?.outputs[0];
      const to = this.shape(node)?.inputs[0];
      if (from && to && isAssignable(from.kind, to.kind)) this.addEdge(anchor.id, from.name, node.id);
    }
    this.select(node.id);
    return node;
  }

  removeSelection(): void {
    if (this.selectedEdge) {
      this.disconnect(this.selectedEdge);
      return;
    }
    if (this.selection.length === 0) return;
    this.record();
    const gone = new Set(this.selection);
    this.doc.nodes = this.doc.nodes.filter((n) => !gone.has(n.id));
    this.doc.edges = this.doc.edges.filter((e) => !gone.has(e.from.node) && !gone.has(e.to.node));
    this.selection = [];
  }

  duplicateSelection(): void {
    const node = this.selected;
    if (!node) return;
    this.record();
    const copy: Node = { ...plain(node), id: uniqueId(node.id, this.doc.nodes.map((n) => n.id)), position: { x: node.position.x + 36, y: node.position.y + NODE_H + 40 } };
    this.doc.nodes.push(copy);
    this.select(copy.id);
  }

  private addEdge(from: string, port: string, to: string): void {
    const id = uniqueId('e', this.doc.edges.map((e) => e.id));
    this.doc.edges.push({ id, from: { node: from, port }, to: { node: to, port: 'in' } });
  }

  /** Wire an output to a node. Returns a reason when the wire is refused. */
  connect(from: string, port: string, to: string): string | null {
    if (from === to) return 'A step cannot feed itself.';
    if (this.doc.edges.some((e) => e.from.node === from && e.from.port === port && e.to.node === to)) return 'These two are already connected.';
    if (wouldCycle(this.doc, from, to)) return 'That wire would make a loop. Workflows run in one direction.';
    const target = this.node(to);
    const shape = target ? this.shape(target) : null;
    if (shape && shape.inputs.length === 0) return `${shape.title} takes no incoming value.`;
    this.record();
    // An input that takes one value has its old wire replaced.
    if (shape && !shape.inputs[0]?.multiple) this.doc.edges = this.doc.edges.filter((e) => e.to.node !== to);
    this.addEdge(from, port, to);
    return null;
  }

  disconnect(edgeId: string): void {
    this.record();
    this.doc.edges = this.doc.edges.filter((e) => e.id !== edgeId);
    if (this.selectedEdge === edgeId) this.selectedEdge = null;
  }

  setParam(nodeId: string, name: string, value: unknown): void {
    const node = this.node(nodeId);
    if (!node) return;
    this.record(`param:${nodeId}:${name}`);
    if (value === undefined) delete node.params[name];
    else node.params[name] = value;
  }

  patchNode(nodeId: string, patch: { label?: string; notes?: string; policy?: Policy }): void {
    const node = this.node(nodeId);
    if (!node) return;
    this.record(`node:${nodeId}:${Object.keys(patch).join(',')}`);
    if ('label' in patch) {
      if (patch.label) node.label = patch.label;
      else delete node.label;
    }
    if ('notes' in patch) {
      if (patch.notes) node.notes = patch.notes;
      else delete node.notes;
    }
    if ('policy' in patch) {
      const policy = Object.fromEntries(Object.entries(patch.policy ?? {}).filter(([, v]) => v !== undefined && v !== ''));
      if (Object.keys(policy).length > 0) node.policy = policy;
      else delete node.policy;
    }
  }

  rename(nodeId: string, to: string): string | null {
    const result = renameNode(plain(this.doc), nodeId, to);
    if (!result.ok) return result.message;
    this.record();
    this.doc = result.workflow;
    this.selection = this.selection.map((id) => (id === nodeId ? to : id));
    return null;
  }

  /** Called while dragging: remembers the starting state once. */
  beginMove(): void {
    this.record();
  }

  moveBy(ids: readonly string[], dx: number, dy: number): void {
    for (const node of this.doc.nodes) {
      if (ids.includes(node.id)) node.position = { x: Math.round(node.position.x + dx), y: Math.round(node.position.y + dy) };
    }
  }

  nudge(dx: number, dy: number): void {
    if (this.selection.length === 0) return;
    this.record('nudge');
    this.moveBy(this.selection, dx, dy);
  }

  /** Set the stored positions out in columns, leaving room for the height each node is drawn at. */
  tidy(size: (id: string) => { width: number; height: number }): void {
    this.record();
    const { boxes } = wrapLayout(this.doc, { width: Infinity, gapX: 68, gapY: 64, lane: 64, size });
    for (const node of this.doc.nodes) {
      const box = boxes[node.id];
      if (box) node.position = { x: 80 + box.x, y: 80 + box.y };
    }
  }

  /** In a workflow that is one straight list, move a step one place earlier or later. */
  moveStep(nodeId: string, direction: 1 | -1): boolean {
    if (!this.chain) return false;
    const order = [...this.order];
    const at = order.indexOf(nodeId);
    const swap = at + direction;
    if (at === -1 || swap < 0 || swap >= order.length) return false;
    this.record();
    [order[at], order[swap]] = [order[swap]!, order[at]!];
    const xs = this.doc.nodes.map((n) => n.position).sort((a, b) => a.x - b.x || a.y - b.y);
    this.doc.edges = [];
    order.forEach((id, i) => {
      const node = this.node(id)!;
      node.position = { ...xs[i]! };
      const previous = i > 0 ? this.node(order[i - 1]!) : undefined;
      const port = previous ? this.shape(previous)?.outputs[0]?.name : undefined;
      if (previous && port && (this.shape(node)?.inputs.length ?? 0) > 0) this.addEdge(previous.id, port, id);
    });
    this.doc.nodes = order.map((id) => this.node(id)!);
    return true;
  }

  // ───────────── workflow-level fields ─────────────

  patchMeta(patch: Partial<Pick<Workflow, 'name' | 'description' | 'tags'>>): void {
    this.record(`meta:${Object.keys(patch).join(',')}`);
    Object.assign(this.doc, patch);
  }

  patchSettings(patch: Workflow['settings']): void {
    this.record(`settings:${Object.keys(patch).join(',')}`);
    const next = { ...this.doc.settings, ...patch };
    for (const [k, v] of Object.entries(next)) if (v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v))) delete (next as Record<string, unknown>)[k];
    this.doc.settings = next;
  }

  addInput(): WorkflowInput {
    this.record();
    const name = uniqueId('input', this.doc.inputs.map((i) => i.name));
    const input: WorkflowInput = { name, label: 'New input', kind: 'text' };
    this.doc.inputs.push(input);
    return input;
  }

  patchInput(index: number, patch: Partial<WorkflowInput>): void {
    const input = this.doc.inputs[index];
    if (!input) return;
    this.record(`input:${index}:${Object.keys(patch).join(',')}`);
    Object.assign(input, patch);
    // A default typed into a text box is stored as the kind the input declares.
    if (typeof input.default === 'string') {
      const text = input.default.trim();
      if (input.kind === 'number' && text !== '' && Number.isFinite(Number(text))) input.default = Number(text);
      else if (input.kind === 'boolean' && (text === 'true' || text === 'false')) input.default = text === 'true';
    }
    for (const key of ['default', 'description', 'source', 'options'] as const) {
      const v = input[key];
      if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) delete input[key];
    }
    if (!input.required) delete input.required;
    if (!input.multiline) delete input.multiline;
  }

  removeInput(index: number): void {
    this.record();
    this.doc.inputs.splice(index, 1);
  }

  // ───────────── references ─────────────

  /** Everything a parameter of this node may refer to. */
  refsFor(nodeId: string): RefOption[] {
    const out: RefOption[] = [];
    const node = this.node(nodeId);
    if (node && (this.shape(node)?.inputs.length ?? 0) > 0) out.push({ ref: 'input', label: 'The value arriving on this step\u2019s wire', group: 'This step' });
    for (const input of this.doc.inputs) out.push({ ref: `inputs.${input.name}`, label: input.label, group: 'Workflow inputs' });
    const up = ancestors(this.doc, nodeId);
    for (const id of this.order) {
      if (!up.has(id)) continue;
      const other = this.node(id)!;
      const shape = this.shape(other);
      for (const port of shape?.outputs ?? []) out.push({ ref: `steps.${id}.${port.name}`, label: `${other.label ?? shape?.title ?? id}: ${port.description ?? port.name}`, group: 'Earlier steps' });
    }
    for (const [siteId, site] of Object.entries(library.selectors.sites)) out.push({ ref: `sites.${siteId}.base_url`, label: `Address of ${site.name} under the run\u2019s profile`, group: 'Sites' });
    for (const name of library.service?.secrets ?? []) out.push({ ref: `secrets.${name}`, label: 'A credential from the service\u2019s environment', group: 'Credentials' });
    for (const field of RUN_FIELDS) out.push({ ref: `run.${field}`, label: 'About this run', group: 'Run' });
    return out;
  }

  // ───────────── fuse ─────────────

  /** Turn the selected chain into a molecule. The caller stores the molecule, then applies the result. */
  fuse(options: { id: string; name: string; description?: string }): { ok: true; workflow: Workflow; molecule: Molecule; node: string } | { ok: false; message: string } {
    return fuseChain(plain(this.doc), this.selection, library.context, options);
  }

  applyFuse(workflow: Workflow, node: string): void {
    this.record();
    this.doc = workflow;
    this.select(node);
  }

  // ───────────── runs ─────────────

  async start(options: { inputs: Record<string, unknown>; profile: string; session?: string }): Promise<RunRecord> {
    const request: RunRequest = { inputs: options.inputs, profile: options.profile, trigger: 'workbench' };
    if (options.session !== undefined) request.session = options.session;
    if (this.dirty || this.doc.revision === 0) request.workflow = plain(this.doc);
    else request.workflow_id = this.doc.id;
    const { run } = await api.startRun(request);
    this.watch(run);
    return run;
  }

  watch(run: RunRecord): void {
    this.detachRun();
    this.run = run;
    this.runEvents = [];
    this.runLive = true;
    this.stopFollowing = followRun(
      run.id,
      (event) => {
        if (!this.run || this.run.id !== event.run_id) return;
        applyEvent(this.run, event);
        this.runEvents.push(event);
      },
      () => {
        this.runLive = false;
        void api
          .run(run.id)
          .then((final) => {
            if (this.run?.id === run.id) this.run = final.run;
          })
          .catch(() => undefined);
      },
    );
  }

  async cancel(): Promise<void> {
    if (this.run && this.runLive) await api.cancelRun(this.run.id);
  }

  detachRun(): void {
    this.stopFollowing?.();
    this.stopFollowing = null;
    this.run = null;
    this.runEvents = [];
    this.runLive = false;
  }
}

/** Where a node's ports sit, in canvas coordinates: beside its header, wherever it is drawn. */
export function inputPoint(box: { x: number; y: number }): { x: number; y: number } {
  return { x: box.x, y: box.y + NODE_H / 2 };
}

export function outputPoint(box: { x: number; y: number; width: number }, index: number, count: number): { x: number; y: number } {
  const top = box.y + NODE_H / 2 - ((count - 1) * PORT_GAP) / 2;
  return { x: box.x + box.width, y: top + index * PORT_GAP };
}

export function wirePath(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const bend = Math.max(48, Math.abs(b.x - a.x) * 0.45);
  return `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`;
}
