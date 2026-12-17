<script lang="ts">
  /**
   * The inspector for whatever is selected. A step's controls are generated
   * from the declared parameters of its primitive or molecule, so the form and
   * the executor can never disagree about what a step accepts.
   */
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Copy from '@lucide/svelte/icons/copy';
  import CopyPlus from '@lucide/svelte/icons/copy-plus';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import { type Field as FieldSpec, type Policy, KIND_LABEL, chainOrder, isAssignable, moleculeFields, wouldCycle } from '@datakiln/schema';
  import type { Editor } from '#lib/assembler/editor.svelte.ts';
  import Badge from '#lib/components/atoms/Badge.svelte';
  import Button from '#lib/components/atoms/Button.svelte';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import Field from '#lib/components/molecules/Field.svelte';
  import IssueList from '#lib/components/molecules/IssueList.svelte';
  import ParamControl from '#lib/components/molecules/ParamControl.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { nodeTile } from '#lib/util/chem.ts';
  import WorkflowPanel from './WorkflowPanel.svelte';

  let { editor, onfuse }: { editor: Editor; onfuse: () => void } = $props();

  let root = $state<HTMLElement>();
  let idDraft = $state('');
  let idError = $state<string | null>(null);

  const node = $derived(editor.selected);
  const shape = $derived(node ? editor.shape(node) : null);
  const tile = $derived(node ? nodeTile(node, library.context) : null);
  const issues = $derived(node ? editor.issuesFor(node.id) : []);
  const refs = $derived(node ? editor.refsFor(node.id) : []);
  const fields = $derived(Object.entries(shape?.fields ?? {}) as [string, FieldSpec][]);
  const main = $derived(fields.filter(([, f]) => !f.advanced));
  const advanced = $derived(fields.filter(([, f]) => f.advanced));
  const advancedSet = $derived(advanced.filter(([name, f]) => node && node.params[name] !== undefined && JSON.stringify(node.params[name]) !== JSON.stringify(f.default)).length);
  const moleculeOptions = $derived(library.molecules.map((m) => ({ id: m.id, name: m.name })));
  const bindingFields = $derived.by(() => {
    const id = node?.params.molecule;
    const molecule = typeof id === 'string' ? library.molecule(id) : undefined;
    return molecule ? moleculeFields(molecule) : {};
  });
  const incoming = $derived(node ? editor.doc.edges.filter((e) => e.to.node === node.id) : []);
  const sources = $derived.by(() => {
    if (!node || !shape || shape.inputs.length === 0) return [];
    const accepts = shape.inputs[0]!.kind;
    return editor.order
      .filter((id) => id !== node.id && !wouldCycle(editor.doc, id, node.id))
      .flatMap((id) => {
        const other = editor.node(id)!;
        const otherShape = editor.shape(other);
        return (otherShape?.outputs ?? [])
          .filter((port) => !incoming.some((e) => e.from.node === id && e.from.port === port.name))
          .map((port) => ({ value: `${id}\u0000${port.name}`, label: `${other.label ?? otherShape?.title ?? id} (${id}) · ${port.name}`, fits: isAssignable(port.kind, accepts) }));
      });
  });
  const policy = $derived<Policy>(node?.policy ?? {});
  const edge = $derived(editor.selectedEdge ? editor.doc.edges.find((e) => e.id === editor.selectedEdge) : undefined);
  const chain = $derived(editor.selection.length > 1 ? chainOrder(editor.doc, editor.selection) : null);

  $effect(() => {
    idDraft = node?.id ?? '';
    idError = null;
  });

  $effect(() => {
    const name = editor.focusParam;
    if (!name || !root) return;
    queueMicrotask(() => {
      const host = root?.querySelector<HTMLElement>(`[data-param="${CSS.escape(name)}"]`);
      if (host) {
        host.closest('details')?.setAttribute('open', '');
        host.scrollIntoView({ block: 'center' });
        host.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
      }
      editor.focusParam = null;
    });
  });

  /** Move focus to the first control, for keyboard users arriving from the canvas. */
  export function focusFirst(): void {
    queueMicrotask(() => root?.querySelector<HTMLElement>('[data-param] input, [data-param] textarea, [data-param] select, [data-param] button, input, select')?.focus());
  }

  function commitId(): void {
    if (!node || idDraft === node.id) return;
    idError = editor.rename(node.id, idDraft.trim());
  }

  function setPolicy(patch: Policy): void {
    if (node) editor.patchNode(node.id, { policy: { ...policy, ...patch } });
  }

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      toasts.info(`Copied ${text}`);
    } catch {
      toasts.bad('The clipboard is not available here.');
    }
  }

  const num = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text));
</script>

<aside class="inspector" bind:this={root} aria-label="Inspector">
  {#if node && tile}
    {#key node.id}
      <div class="body" data-inspect={node.id}>
        <header>
          <ElementTile symbol={tile.symbol} number={tile.number} family={tile.family} size="lg" />
          <div class="head-text">
            <p class="eyebrow">{node.kind === 'molecule' ? 'Molecule' : 'Primitive'}</p>
            <h2>{shape?.title ?? node.ref}</h2>
            <p class="mono dim">{node.ref}{node.version ? ` · v${node.version}` : ''}</p>
          </div>
        </header>
        {#if shape?.atom}<p class="summary">{shape.atom.summary}</p>{/if}
        {#if shape?.molecule}
          <p class="summary">{shape.molecule.description || 'A saved sequence of primitives.'}</p>
          <Button size="sm" href="/library/molecules/{shape.molecule.id}"><FlaskConical size={14} />Open this molecule</Button>
        {/if}
        {#if !shape}
          <p class="summary bad">{node.kind === 'atom' ? 'This primitive is not in the registry, so the step cannot run.' : 'This molecule is not in the library. Restore it or remove the step.'}</p>
        {/if}

        {#if issues.length > 0}
          <section>
            <h3>To fix on this step</h3>
            <IssueList {issues} onpick={(issue) => (editor.focusParam = issue.param ?? null)} />
          </section>
        {/if}

        {#if fields.length > 0}
          <section class="params">
            <h3>{node.kind === 'molecule' ? 'Molecule parameters' : 'Parameters'}</h3>
            {#each main as [name, field] (name)}
              <ParamControl
                id="p-{node.id}-{name}"
                {name}
                {field}
                value={node.params[name]}
                onchange={(v) => editor.setParam(node.id, name, v)}
                {refs}
                molecules={moleculeOptions}
                {bindingFields}
                targets={library.targets}
                error={issues.find((i) => i.param === name && i.severity === 'error')?.message}
              />
            {/each}
            {#if advanced.length > 0}
              <details class="more" open={advanced.some(([name]) => issues.some((i) => i.param === name))}>
                <summary>More options{#if advancedSet > 0}<Badge tone="ember">{advancedSet} changed</Badge>{/if}</summary>
                <div class="more-body">
                  {#each advanced as [name, field] (name)}
                    <ParamControl
                      id="p-{node.id}-{name}"
                      {name}
                      {field}
                      value={node.params[name]}
                      onchange={(v) => editor.setParam(node.id, name, v)}
                      {refs}
                      molecules={moleculeOptions}
                      {bindingFields}
                      targets={library.targets}
                      error={issues.find((i) => i.param === name && i.severity === 'error')?.message}
                    />
                  {/each}
                </div>
              </details>
            {/if}
          </section>
        {/if}

        {#if shape}
          <section>
            <h3>Wiring</h3>
            {#if shape.inputs.length === 0}
              <p class="dim small">This step takes no incoming value. It runs when the workflow starts unless a wire orders it later.</p>
            {:else}
              <p class="label">Receives <Badge>{KIND_LABEL[shape.inputs[0]!.kind]}</Badge></p>
              <ul class="wires">
                {#each incoming as e (e.id)}
                  {@const from = editor.node(e.from.node)}
                  <li>
                    <button type="button" class="link" onclick={() => editor.select(e.from.node)}>{from?.label ?? editor.shape(from ?? { kind: 'atom', ref: '' })?.title ?? e.from.node}</button>
                    <span class="mono dim">{e.from.node}.{e.from.port}</span>
                    <Button size="sm" variant="ghost" label="Remove the wire from {e.from.node}" onclick={() => editor.disconnect(e.id)}><X size={14} /></Button>
                  </li>
                {:else}
                  <li class="dim small">Nothing is wired in. The step starts with an empty value.</li>
                {/each}
              </ul>
              {#if sources.length > 0}
                <label class="sr-only" for="wire-from-{node.id}">Wire from another step</label>
                <select
                  id="wire-from-{node.id}"
                  class="input"
                  data-wire-from
                  value=""
                  onchange={(e) => {
                    const [from, port] = e.currentTarget.value.split('\u0000');
                    e.currentTarget.value = '';
                    if (!from || !port) return;
                    const refusal = editor.connect(from, port, node.id);
                    if (refusal) toasts.bad(refusal);
                  }}
                >
                  <option value="">{shape.inputs[0]!.multiple ? 'Add a wire from…' : incoming.length > 0 ? 'Replace the wire with…' : 'Wire from…'}</option>
                  {#each sources as source (source.value)}<option value={source.value}>{source.label}{source.fits ? '' : ' (kind differs)'}</option>{/each}
                </select>
              {/if}
            {/if}

            <p class="label">Produces</p>
            <ul class="outputs">
              {#each shape.outputs as port (port.name)}
                <li>
                  <span class="port-head"><span class="mono">{port.name}</span><Badge>{KIND_LABEL[port.kind]}</Badge></span>
                  {#if port.description}<span class="dim small">{port.description}</span>{/if}
                  <button type="button" class="ref mono" title="Copy this reference" onclick={() => copy(`{{steps.${node.id}.${port.name}}}`)}><Copy size={12} />{`{{steps.${node.id}.${port.name}}}`}</button>
                </li>
              {:else}
                <li class="dim small">Nothing. This step ends a path.</li>
              {/each}
            </ul>
          </section>
        {/if}

        <section>
          <h3>Step</h3>
          <Field label="Identifier" for="node-id" help="Other steps refer to this one by it. Renaming updates those references." error={idError ?? undefined}>
            <input
              id="node-id"
              class="input mono"
              type="text"
              bind:value={idDraft}
              spellcheck="false"
              aria-invalid={!!idError}
              onblur={commitId}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitId();
                }
              }}
            />
          </Field>
          <Field label="Label" for="node-label" help="Shown on the card and in run records.">
            <input id="node-label" class="input" type="text" value={node.label ?? ''} placeholder={shape?.title} oninput={(e) => editor.patchNode(node.id, { label: e.currentTarget.value })} />
          </Field>
          <Field label="If this step fails" for="node-on-error">
            <select id="node-on-error" class="input" value={policy.on_error ?? 'fail'} onchange={(e) => setPolicy({ on_error: e.currentTarget.value === 'continue' ? 'continue' : undefined })}>
              <option value="fail">Stop the run</option>
              <option value="continue">Record the failure and carry on</option>
            </select>
          </Field>
          <div class="trio">
            <Field label="Retries" for="node-retries">
              <input id="node-retries" class="input" type="number" min="0" max="10" placeholder="0" value={policy.retries ?? ''} onchange={(e) => setPolicy({ retries: num(e.currentTarget.value) })} />
            </Field>
            <Field label="Wait between (ms)" for="node-retry-delay">
              <input id="node-retry-delay" class="input" type="number" min="0" step="250" placeholder="1000" value={policy.retry_delay_ms ?? ''} onchange={(e) => setPolicy({ retry_delay_ms: num(e.currentTarget.value) })} />
            </Field>
            <Field label="Time limit (ms)" for="node-timeout">
              <input id="node-timeout" class="input" type="number" min="0" step="1000" placeholder={String(shape?.atom?.default_timeout_ms ?? 30000)} value={policy.timeout_ms ?? ''} onchange={(e) => setPolicy({ timeout_ms: num(e.currentTarget.value) })} />
            </Field>
          </div>
          <Field label="Notes" for="node-notes">
            <textarea id="node-notes" class="input" rows="2" value={node.notes ?? ''} oninput={(e) => editor.patchNode(node.id, { notes: e.currentTarget.value })}></textarea>
          </Field>
        </section>

        <footer>
          <Button size="sm" onclick={() => editor.duplicateSelection()}><CopyPlus size={14} />Duplicate</Button>
          <Button size="sm" variant="danger" onclick={() => editor.removeSelection()}><Trash2 size={14} />Remove step</Button>
        </footer>
      </div>
    {/key}
  {:else if editor.selection.length > 1}
    <div class="body">
      <header>
        <div class="head-text">
          <p class="eyebrow">Selection</p>
          <h2>{editor.selection.length} steps</h2>
        </div>
      </header>
      {#if chain?.ok}
        <p class="summary">These steps form one straight sequence. Fuse them into a molecule to reuse the sequence in other workflows.</p>
        <ol class="chain">
          {#each chain.order as id (id)}
            {@const n = editor.node(id)}
            {#if n}<li><ElementTile {...nodeTile(n, library.context)} size="xs" /><span>{n.label ?? editor.shape(n)?.title ?? id}</span></li>{/if}
          {/each}
        </ol>
        <Button variant="primary" onclick={onfuse}><FlaskConical size={15} />Fuse into a molecule</Button>
      {:else}
        <p class="summary">{chain?.message ?? 'Select the steps of one straight sequence to fuse them.'}</p>
      {/if}
      <footer>
        <Button size="sm" variant="danger" onclick={() => editor.removeSelection()}><Trash2 size={14} />Remove {editor.selection.length} steps</Button>
      </footer>
    </div>
  {:else if edge}
    {@const from = editor.node(edge.from.node)}
    {@const to = editor.node(edge.to.node)}
    <div class="body">
      <header>
        <div class="head-text">
          <p class="eyebrow">Wire</p>
          <h2>Carries a value and sets the order</h2>
        </div>
      </header>
      <p class="route">
        <button type="button" class="link" onclick={() => editor.select(edge.from.node)}>{from?.label ?? edge.from.node}</button>
        <span class="mono dim">{edge.from.port}</span>
        <ArrowRight size={15} />
        <button type="button" class="link" onclick={() => editor.select(edge.to.node)}>{to?.label ?? edge.to.node}</button>
      </p>
      <IssueList issues={editor.issues.filter((i) => i.edge === edge.id)} />
      <footer>
        <Button size="sm" variant="danger" onclick={() => editor.disconnect(edge.id)}><Trash2 size={14} />Remove wire</Button>
      </footer>
    </div>
  {:else}
    <WorkflowPanel {editor} />
  {/if}
</aside>

<style>
  .inspector {
    height: 100%;
    overflow: auto;
    background: var(--bg-1);
  }
  .body {
    display: grid;
    gap: var(--s-4);
    padding: var(--s-4);
    animation: rise var(--base) var(--ease);
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--s-3);
  }
  .head-text {
    display: grid;
    gap: 3px;
    min-width: 0;
  }
  h2 {
    font-size: var(--text-xl);
    line-height: 1.15;
  }
  .summary {
    color: var(--ink-2);
  }
  .summary.bad {
    color: var(--bad);
  }
  section {
    display: grid;
    gap: var(--s-3);
    padding-top: var(--s-4);
    border-top: 1px solid var(--line);
  }
  h3 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .more {
    border: 1px solid var(--line);
    border-radius: var(--r-2);
  }
  .more summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    cursor: pointer;
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .more[open] summary {
    border-bottom: 1px solid var(--line);
  }
  .more-body {
    display: grid;
    gap: var(--s-3);
    padding: var(--s-3);
  }
  .label {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .small {
    font-size: var(--text-sm);
  }
  .wires,
  .outputs,
  .chain {
    display: grid;
    gap: var(--s-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .wires li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--text-sm);
  }
  .outputs li {
    display: grid;
    gap: 3px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
  }
  .port-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
  }
  .ref {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    justify-self: start;
    max-width: 100%;
    padding: 2px 6px;
    border: 0;
    border-radius: var(--r-1);
    background: var(--glaze-soft);
    color: var(--glaze);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
    text-align: left;
  }
  .ref:hover {
    background: color-mix(in oklch, var(--glaze) 26%, transparent);
  }
  .link {
    overflow: hidden;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ember);
    font-weight: 600;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .link:hover {
    text-decoration: underline;
  }
  .trio {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--s-2);
    align-items: start;
  }
  .chain li {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    font-size: var(--text-sm);
  }
  .route {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2);
  }
  footer {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
    padding-top: var(--s-4);
    border-top: 1px solid var(--line);
  }
</style>
