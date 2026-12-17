<script lang="ts">
  /**
   * The molecule editor. A molecule is one straight sequence of primitives with
   * declared parameters and named results, so it is edited as a list.
   */
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import Plus from '@lucide/svelte/icons/plus';
  import Save from '@lucide/svelte/icons/save';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import {
    type DocumentContext,
    type Field as FieldSpec,
    type Kind,
    type Molecule,
    type MoleculeStep,
    type ParamDecl,
    type ParamType,
    type Policy,
    ID_PATTERN,
    KINDS,
    KIND_LABEL,
    RUN_FIELDS,
    formula,
    getAtom,
    idBaseFor,
    moleculeFields,
    uniqueId,
    validateMolecule,
  } from '@datakiln/schema';
  import { onDestroy, tick } from 'svelte';
  import { beforeNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { ApiProblem, api, describeProblem } from '#lib/api.ts';
  import Badge from '#lib/components/atoms/Badge.svelte';
  import Button from '#lib/components/atoms/Button.svelte';
  import ElementTile from '#lib/components/atoms/ElementTile.svelte';
  import Formula from '#lib/components/atoms/Formula.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import StatusPill from '#lib/components/atoms/StatusPill.svelte';
  import Switch from '#lib/components/atoms/Switch.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import EmptyState from '#lib/components/molecules/EmptyState.svelte';
  import Field from '#lib/components/molecules/Field.svelte';
  import IssueList from '#lib/components/molecules/IssueList.svelte';
  import ParamControl from '#lib/components/molecules/ParamControl.svelte';
  import type { RefOption } from '#lib/components/molecules/RefMenu.svelte';
  import Catalogue from '#lib/components/organisms/Catalogue.svelte';
  import RunTimeline from '#lib/components/organisms/RunTimeline.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { RunWatch } from '#lib/state/run-watch.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { atomTile } from '#lib/util/chem.ts';
  import { brief, plural } from '#lib/util/format.ts';

  const PARAM_TYPES: { value: ParamType; label: string }[] = [
    { value: 'string', label: 'Short text' },
    { value: 'text', label: 'Text' },
    { value: 'number', label: 'Number' },
    { value: 'boolean', label: 'Yes or no' },
    { value: 'enum', label: 'One of a list' },
    { value: 'target', label: 'Element on the page' },
    { value: 'json', label: 'Structured value' },
  ];
  const NOT_IN_MOLECULES = { 'flow.if': 'A molecule is one straight sequence. Give a step a condition instead.' };

  let status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  let loadError = $state('');
  let doc = $state<Molecule>({ schema: 'datakiln.molecule/v1', id: '', name: '', description: '', tags: [], revision: 0, params: [], steps: [], outputs: [] });
  let savedText = $state('');
  let usedBy = $state<string[]>([]);
  let selected = $state<string | null>(null);
  let pane = $state<'add' | 'main' | 'inspect'>('main');
  let saving = $state(false);
  let conflictOpen = $state(false);
  let deleteOpen = $state(false);
  let idDraft = $state('');
  let idError = $state<string | null>(null);

  let tryOpen = $state(false);
  let tryParams = $state<Record<string, unknown>>({});
  let tryInput = $state('');
  let tryProfile = $state('');
  let trySession = $state('');
  let trying = $state(false);
  let tryProblem = $state<string | null>(null);
  const trial = new RunWatch();

  const id = $derived(page.params.id ?? '');
  const dirty = $derived(JSON.stringify(doc) !== savedText);
  const ctx = $derived<DocumentContext>({ ...library.context, molecules: { ...library.context.molecules, [doc.id]: doc } });
  const issues = $derived(status === 'ready' ? validateMolecule(doc, ctx) : []);
  const errors = $derived(issues.filter((i) => i.severity === 'error').length);
  const step = $derived(doc.steps.find((s) => s.id === selected));
  const stepIndex = $derived(step ? doc.steps.indexOf(step) : -1);
  const atom = $derived(step ? getAtom(step.atom) : undefined);
  const stepIssues = $derived(step ? issues.filter((i) => i.step === step.id) : []);
  const fields = $derived(Object.entries(atom?.params ?? {}) as [string, FieldSpec][]);
  const policy = $derived<Policy>(step?.policy ?? {});
  const bindingFields = $derived.by(() => {
    const ref = step?.params.molecule;
    const target = typeof ref === 'string' ? library.molecule(ref) : undefined;
    return target ? moleculeFields(target) : {};
  });
  const earlier = $derived(
    doc.steps.slice(0, Math.max(0, stepIndex)).flatMap((s) => (getAtom(s.atom)?.outputs ?? []).map((port) => ({ value: `${s.id}.${port.name}`, label: `${s.label ?? getAtom(s.atom)?.title ?? s.id} · ${port.name}` }))),
  );
  const allPorts = $derived(doc.steps.flatMap((s) => (getAtom(s.atom)?.outputs ?? []).map((port) => ({ value: `${s.id}.${port.name}`, label: `${s.label ?? getAtom(s.atom)?.title ?? s.id} · ${port.name}`, kind: port.kind }))));
  const refs = $derived.by<RefOption[]>(() => {
    const out: RefOption[] = [{ ref: 'input', label: stepIndex === 0 ? 'The value given to the molecule' : 'The result of the step before', group: 'This step' }];
    for (const p of doc.params) out.push({ ref: `params.${p.name}`, label: p.label || p.name, group: 'Molecule parameters' });
    for (const e of earlier) out.push({ ref: `steps.${e.value}`, label: e.label, group: 'Earlier steps' });
    for (const [siteId, site] of Object.entries(library.selectors.sites)) out.push({ ref: `sites.${siteId}.base_url`, label: `Address of ${site.name} under the run\u2019s profile`, group: 'Sites' });
    for (const name of library.service?.secrets ?? []) out.push({ ref: `secrets.${name}`, label: 'A credential from the service\u2019s environment', group: 'Credentials' });
    for (const f of RUN_FIELDS) out.push({ ref: `run.${f}`, label: 'About this run', group: 'Run' });
    return out;
  });

  $effect(() => {
    void load(id);
  });
  $effect(() => {
    idDraft = step?.id ?? '';
    idError = null;
  });
  onDestroy(() => trial.close());

  async function load(moleculeId: string): Promise<void> {
    status = 'loading';
    trial.close();
    try {
      if (!library.loaded) await library.refresh();
      const result = await api.molecule(moleculeId);
      doc = result.molecule;
      usedBy = result.used_by;
      savedText = JSON.stringify(doc);
      selected = null;
      status = 'ready';
    } catch (err) {
      status = err instanceof ApiProblem && err.status === 404 ? 'missing' : 'error';
      loadError = describeProblem(err);
    }
  }

  async function save(force = false): Promise<void> {
    if (saving || status !== 'ready') return;
    saving = true;
    try {
      const result = await api.saveMolecule(doc, force);
      doc.revision = result.molecule.revision;
      if (result.molecule.updated_at) doc.updated_at = result.molecule.updated_at;
      if (result.molecule.created_at) doc.created_at = result.molecule.created_at;
      savedText = JSON.stringify(doc);
      usedBy = result.used_by;
      conflictOpen = false;
      await library.refreshMolecules();
      toasts.ok(`Saved revision ${doc.revision}.${usedBy.length > 0 ? ` ${plural(usedBy.length, 'workflow')} will use it on the next run.` : ''}`);
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'REVISION_CONFLICT') conflictOpen = true;
      else toasts.bad(describeProblem(err));
    } finally {
      saving = false;
    }
  }

  async function remove(): Promise<void> {
    try {
      await api.deleteMolecule(doc.id, usedBy.length > 0);
      savedText = JSON.stringify(doc);
      await library.refreshMolecules();
      toasts.ok(`Deleted "${doc.name}".`);
      await goto('/library#molecules');
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  // ───────────── steps ─────────────

  function addStep(_kind: 'atom' | 'molecule', ref: string): void {
    const spec = getAtom(ref);
    if (!spec) return;
    const params: Record<string, unknown> = {};
    for (const [name, f] of Object.entries(spec.params as Record<string, FieldSpec>)) if (f.default !== undefined) params[name] = JSON.parse(JSON.stringify(f.default));
    const next: MoleculeStep = { id: uniqueId(idBaseFor(ref), doc.steps.map((s) => s.id)), atom: ref, atom_version: spec.version, params };
    const at = stepIndex === -1 ? doc.steps.length : stepIndex + 1;
    doc.steps.splice(at, 0, next);
    selected = next.id;
    pane = 'main';
  }

  function move(stepId: string, direction: 1 | -1): void {
    const at = doc.steps.findIndex((s) => s.id === stepId);
    const to = at + direction;
    if (at === -1 || to < 0 || to >= doc.steps.length) return;
    const [moved] = doc.steps.splice(at, 1);
    doc.steps.splice(to, 0, moved!);
    void tick().then(() => document.querySelector<HTMLElement>(`[data-step="${CSS.escape(stepId)}"] .row`)?.focus());
  }

  function removeStep(stepId: string): void {
    doc.steps = doc.steps.filter((s) => s.id !== stepId);
    if (selected === stepId) selected = null;
  }

  function setParam(name: string, value: unknown): void {
    if (!step) return;
    if (value === undefined) delete step.params[name];
    else step.params[name] = value;
  }

  function setPolicy(patch: Policy): void {
    if (!step) return;
    const next = Object.fromEntries(Object.entries({ ...policy, ...patch }).filter(([, v]) => v !== undefined)) as Policy;
    if (Object.keys(next).length > 0) step.policy = next;
    else delete step.policy;
  }

  /** Rename a step and every reference to it inside the molecule. */
  function renameStep(): void {
    if (!step) return;
    const from = step.id;
    const to = idDraft.trim();
    if (to === from) return;
    if (!ID_PATTERN.test(to)) {
      idError = 'Start with a letter; use lower-case letters, digits and underscores.';
      return;
    }
    if (doc.steps.some((s) => s.id === to)) {
      idError = `Another step is already called ${to}.`;
      return;
    }
    const pattern = new RegExp(`\\bsteps\\.${from}\\b`, 'g');
    const rewrite = (value: unknown): unknown => {
      if (typeof value === 'string') return value.replace(pattern, `steps.${to}`);
      if (Array.isArray(value)) return value.map(rewrite);
      if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v)]));
      return value;
    };
    for (const s of doc.steps) {
      s.params = rewrite(s.params) as Record<string, unknown>;
      if (s.when) s.when = rewrite(s.when) as string;
      if (s.input_from?.startsWith(`${from}.`)) s.input_from = `${to}${s.input_from.slice(from.length)}`;
    }
    for (const o of doc.outputs) if (o.from.startsWith(`${from}.`)) o.from = `${to}${o.from.slice(from.length)}`;
    step.id = to;
    selected = to;
    idError = null;
  }

  // ───────────── declared parameters and results ─────────────

  function addParam(): void {
    doc.params.push({ name: uniqueId('param', doc.params.map((p) => p.name)), label: 'New parameter', type: 'string' });
  }

  function patchParam(index: number, patch: Partial<ParamDecl>): void {
    const p = doc.params[index];
    if (!p) return;
    Object.assign(p, patch);
    if (!p.required) delete p.required;
    if (p.default === undefined || p.default === '') delete p.default;
    if (!p.help) delete p.help;
    if (p.type !== 'enum' || !p.options || p.options.length === 0) delete p.options;
  }

  function addOutput(): void {
    const last = allPorts.at(-1);
    doc.outputs.push({ name: uniqueId('result', doc.outputs.map((o) => o.name)), from: last?.value ?? '' });
  }

  // ───────────── trial run ─────────────

  function openTry(): void {
    if (errors > 0) {
      toasts.bad(`Fix ${plural(errors, 'error')} before trying the molecule.`);
      selected = null;
      return;
    }
    const next: Record<string, unknown> = {};
    for (const p of doc.params) next[p.name] = tryParams[p.name] ?? p.default ?? (p.type === 'boolean' ? false : '');
    tryParams = next;
    tryProblem = null;
    tryOpen = true;
  }

  async function startTry(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (trying) return;
    trying = true;
    tryProblem = null;
    const params: Record<string, unknown> = {};
    for (const p of doc.params) {
      const v = tryParams[p.name];
      if (v === '' || v === undefined) continue;
      params[p.name] = p.type === 'number' && typeof v === 'string' ? Number(v) : v;
    }
    try {
      const { run } = await api.startRun({ molecule: doc, params, input: tryInput === '' ? undefined : tryInput, profile: tryProfile, session: trySession.trim() || undefined, trigger: 'workbench' });
      tryOpen = false;
      await trial.open(run.id);
    } catch (err) {
      tryProblem = describeProblem(err);
    } finally {
      trying = false;
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (status !== 'ready' || document.querySelector('dialog[open]')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void save();
    }
  }

  function rowKey(stepId: string, event: KeyboardEvent): void {
    const at = doc.steps.findIndex((s) => s.id === stepId);
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      move(stepId, event.key === 'ArrowUp' ? -1 : 1);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const next = doc.steps[at + (event.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      selected = next.id;
      void tick().then(() => document.querySelector<HTMLElement>(`[data-step="${CSS.escape(next.id)}"] .row`)?.focus());
    } else if (event.key === 'Delete') {
      event.preventDefault();
      removeStep(stepId);
    }
  }

  beforeNavigate((navigation) => {
    if (status === 'ready' && dirty && !navigation.willUnload && !confirm('This molecule has unsaved changes. Leave without saving?')) navigation.cancel();
  });

  const num = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text));
</script>

<svelte:head><title>{status === 'ready' ? `${doc.name} · molecule` : 'Molecule'} · DataKiln</title></svelte:head>
<svelte:window
  {onkeydown}
  onbeforeunload={(e) => {
    if (status === 'ready' && dirty) e.preventDefault();
  }}
/>

{#if status === 'loading'}
  <div class="center"><Spinner label="Opening the molecule" /></div>
{:else if status !== 'ready'}
  <div class="center">
    <EmptyState title={status === 'missing' ? 'No molecule has this address' : 'The molecule could not be opened'}>
      {status === 'missing' ? 'It may have been deleted.' : loadError}
      {#snippet actions()}<Button href="/library#molecules" variant="primary">The library</Button>{/snippet}
    </EmptyState>
  </div>
{:else}
  <div class="editor" data-pane={pane}>
    <header class="top">
      <div class="lead">
        <Button href="/library#molecules" variant="ghost" size="sm" label="Back to the library"><ArrowLeft size={16} /></Button>
        <div class="title">
          <h1>{doc.name || 'Untitled molecule'}</h1>
          <p class="sub">
            <Formula value={formula(doc) || 'no steps'} max={14} />
            <span class="saved" class:dirty data-dirty={dirty}>{dirty ? 'Unsaved changes' : `Saved · revision ${doc.revision}`}</span>
          </p>
        </div>
      </div>
      <div class="acts">
        {#if usedBy.length > 0}<Badge title={usedBy.join(', ')}>used by {plural(usedBy.length, 'workflow')}</Badge>{/if}
        <Button variant="ghost" size="sm" label="Delete this molecule" onclick={() => (deleteOpen = true)}><Trash2 size={16} /></Button>
        <Button onclick={openTry} data-try><FlaskConical size={15} />Try it</Button>
        <Button variant="primary" onclick={() => save()} loading={saving} disabled={!dirty && doc.revision > 0} title="Save (Ctrl+S)" data-save><Save size={15} />Save</Button>
      </div>
    </header>

    <div class="col add"><Catalogue onadd={addStep} atomsOnly unavailable={NOT_IN_MOLECULES} /></div>

    <div class="col main">
      <div class="steps">
        {#if doc.steps.length === 0}
          <div class="empty">
            <p class="eyebrow">Empty molecule</p>
            <h2>Add the first primitive</h2>
            <p>Steps run top to bottom. Each one receives the result of the step before it.</p>
          </div>
        {:else}
          <p class="legend">Steps run top to bottom. Each receives the result of the one before unless it names another source. Alt with the arrow keys moves a step.</p>
          <ol aria-label="Steps of this molecule">
            {#each doc.steps as s, i (s.id)}
              {@const tile = atomTile(s.atom)}
              {@const spec = getAtom(s.atom)}
              {@const bad = issues.filter((x) => x.step === s.id && x.severity === 'error').length}
              <li data-step={s.id} class:selected={selected === s.id}>
                <button type="button" class="row" aria-pressed={selected === s.id} onclick={() => ((selected = s.id), (pane = 'inspect'))} onkeydown={(e) => rowKey(s.id, e)}>
                  <span class="n mono">{String(i + 1).padStart(2, '0')}</span>
                  <ElementTile symbol={tile.symbol} number={tile.number} family={tile.family} size="sm" />
                  <span class="text">
                    <span class="name">{s.label ?? spec?.title ?? s.atom}</span>
                    <span class="detail mono">{spec?.primary && s.params[spec.primary] !== undefined && s.params[spec.primary] !== '' ? brief(s.params[spec.primary], 80) : s.atom}</span>
                  </span>
                  <span class="marks">
                    {#if s.when}<Badge title="Runs only when: {s.when}">conditional</Badge>{/if}
                    {#if s.policy?.on_error === 'continue' || s.params.optional === true}<Badge>optional</Badge>{/if}
                    {#if bad > 0}<Badge tone="bad">{bad} to fix</Badge>{/if}
                  </span>
                  <span class="mono dim sid">{s.id}</span>
                </button>
                <span class="row-acts">
                  <Button size="sm" variant="ghost" label="Move earlier" disabled={i === 0} onclick={() => move(s.id, -1)}><ArrowUp size={14} /></Button>
                  <Button size="sm" variant="ghost" label="Move later" disabled={i === doc.steps.length - 1} onclick={() => move(s.id, 1)}><ArrowDown size={14} /></Button>
                  <Button size="sm" variant="ghost" label="Remove this step" onclick={() => removeStep(s.id)}><Trash2 size={14} /></Button>
                </span>
              </li>
            {/each}
          </ol>
        {/if}
      </div>

      <section class="below" aria-label="Issues and trial run">
        {#if trial.run}
          <div class="trial">
            <div class="trial-head">
              <h3>Trial run</h3>
              <StatusPill status={trial.run.status} />
              <span class="spacer"></span>
              {#if trial.live}<Button size="sm" variant="danger" onclick={() => trial.cancel()}>Cancel</Button>{/if}
              <Button size="sm" href="/runs/{trial.run.id}">Open run</Button>
              <Button size="sm" variant="ghost" label="Close the trial run" onclick={() => trial.close()}><X size={14} /></Button>
            </div>
            <RunTimeline run={trial.run} events={trial.events} />
          </div>
        {:else}
          <h3>Issues</h3>
          <IssueList
            {issues}
            onpick={(issue) => {
              selected = issue.step && doc.steps.some((s) => s.id === issue.step) ? issue.step : null;
              pane = 'inspect';
            }}
          />
        {/if}
      </section>
    </div>

    <aside class="col inspect" aria-label="Inspector">
      {#if step}
        {#key step.id}
          <div class="body">
            <header class="ins-head">
              <ElementTile {...atomTile(step.atom)} size="lg" />
              <div>
                <p class="eyebrow">Step {stepIndex + 1} of {doc.steps.length}</p>
                <h2>{atom?.title ?? step.atom}</h2>
                <p class="mono dim">{step.atom}</p>
              </div>
            </header>
            {#if atom}<p class="summary">{atom.summary}</p>{/if}
            {#if stepIssues.length > 0}<IssueList issues={stepIssues} />{/if}

            {#if fields.length > 0}
              <section>
                <h3>Parameters</h3>
                {#each fields.filter(([, f]) => !f.advanced) as [name, f] (name)}
                  <ParamControl id="mp-{step.id}-{name}" {name} field={f} value={step.params[name]} onchange={(v) => setParam(name, v)} {refs} molecules={library.molecules.filter((m) => m.id !== doc.id)} {bindingFields} targets={library.targets} error={stepIssues.find((x) => x.param === name && x.severity === 'error')?.message} />
                {/each}
                {#if fields.some(([, f]) => f.advanced)}
                  <details class="more">
                    <summary>More options</summary>
                    <div class="more-body">
                      {#each fields.filter(([, f]) => f.advanced) as [name, f] (name)}
                        <ParamControl id="mp-{step.id}-{name}" {name} field={f} value={step.params[name]} onchange={(v) => setParam(name, v)} {refs} molecules={library.molecules.filter((m) => m.id !== doc.id)} {bindingFields} targets={library.targets} error={stepIssues.find((x) => x.param === name && x.severity === 'error')?.message} />
                      {/each}
                    </div>
                  </details>
                {/if}
              </section>
            {/if}

            <section>
              <h3>Flow</h3>
              <Field label="Receives" for="step-from" help="By default a step receives the first result of the step before it.">
                <select id="step-from" class="input" value={step.input_from ?? ''} onchange={(e) => (e.currentTarget.value ? (step.input_from = e.currentTarget.value) : delete step.input_from)}>
                  <option value="">{stepIndex === 0 ? 'The value given to the molecule' : 'The step before'}</option>
                  {#each earlier as e (e.value)}<option value={e.value}>{e.label}</option>{/each}
                </select>
              </Field>
              <Field label="Run only when" for="step-when" help="An expression. The step is skipped when it is false. Leave empty to always run.">
                <input id="step-when" class="input mono" type="text" value={step.when ?? ''} placeholder="steps.title.found" spellcheck="false" onchange={(e) => (e.currentTarget.value.trim() ? (step.when = e.currentTarget.value.trim()) : delete step.when)} />
              </Field>
              <Field label="If this step fails" for="step-on-error">
                <select id="step-on-error" class="input" value={policy.on_error ?? 'fail'} onchange={(e) => setPolicy({ on_error: e.currentTarget.value === 'continue' ? 'continue' : undefined })}>
                  <option value="fail">Stop the run</option>
                  <option value="continue">Record the failure and carry on</option>
                </select>
              </Field>
              <div class="trio">
                <Field label="Retries" for="step-retries"><input id="step-retries" class="input" type="number" min="0" max="10" placeholder="0" value={policy.retries ?? ''} onchange={(e) => setPolicy({ retries: num(e.currentTarget.value) })} /></Field>
                <Field label="Wait between (ms)" for="step-retry-delay"><input id="step-retry-delay" class="input" type="number" min="0" step="250" placeholder="1000" value={policy.retry_delay_ms ?? ''} onchange={(e) => setPolicy({ retry_delay_ms: num(e.currentTarget.value) })} /></Field>
                <Field label="Time limit (ms)" for="step-timeout"><input id="step-timeout" class="input" type="number" min="0" step="1000" placeholder={String(atom?.default_timeout_ms ?? 30000)} value={policy.timeout_ms ?? ''} onchange={(e) => setPolicy({ timeout_ms: num(e.currentTarget.value) })} /></Field>
              </div>
            </section>

            <section>
              <h3>Step</h3>
              <Field label="Identifier" for="step-id" help="Other steps read this one as steps.identifier.port. Renaming updates them." error={idError ?? undefined}>
                <input id="step-id" class="input mono" type="text" bind:value={idDraft} spellcheck="false" onblur={renameStep} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), renameStep())} />
              </Field>
              <Field label="Label" for="step-label">
                <input id="step-label" class="input" type="text" value={step.label ?? ''} placeholder={atom?.title} oninput={(e) => (e.currentTarget.value ? (step.label = e.currentTarget.value) : delete step.label)} />
              </Field>
              <Button size="sm" onclick={() => (selected = null)}>Back to the molecule's own fields</Button>
            </section>
          </div>
        {/key}
      {:else}
        <div class="body">
          <header class="ins-head">
            <div>
              <p class="eyebrow">Molecule</p>
              <h2>{doc.name || 'Untitled molecule'}</h2>
              <p class="mono dim">{doc.id} · revision {doc.revision}</p>
            </div>
          </header>

          <section class="plain">
            <Field label="Name" for="mol-name"><input id="mol-name" class="input" type="text" bind:value={doc.name} /></Field>
            <Field label="Description" for="mol-description"><textarea id="mol-description" class="input" rows="2" bind:value={doc.description}></textarea></Field>
            <Field label="Site" for="mol-site" help="The site this molecule acts on, if it acts on one.">
              <select id="mol-site" class="input" value={doc.site ?? ''} onchange={(e) => (e.currentTarget.value ? (doc.site = e.currentTarget.value) : delete doc.site)}>
                <option value="">None</option>
                {#each Object.entries(library.selectors.sites) as [siteId, site] (siteId)}<option value={siteId}>{site.name}</option>{/each}
              </select>
            </Field>
            <Field label="Tags" for="mol-tags" help="Separate with commas.">
              <input id="mol-tags" class="input" type="text" value={doc.tags.join(', ')} onchange={(e) => (doc.tags = e.currentTarget.value.split(',').map((t) => t.trim()).filter(Boolean))} />
            </Field>
            <Field label="Accepts" for="mol-kind" help="The kind of value wired into the molecule. Its first step receives it.">
              <select id="mol-kind" class="input" value={doc.input_kind ?? 'any'} onchange={(e) => (e.currentTarget.value === 'any' ? delete doc.input_kind : (doc.input_kind = e.currentTarget.value as Kind))}>
                {#each KINDS.filter((k) => k !== 'artifact') as kind (kind)}<option value={kind}>{KIND_LABEL[kind]}</option>{/each}
              </select>
            </Field>
          </section>

          <section>
            <div class="section-head"><h3>Parameters</h3><Button size="sm" onclick={addParam}><Plus size={14} />Add</Button></div>
            <p class="dim small">Set on the node that uses the molecule. Steps read them as <code>{'{{params.name}}'}</code>.</p>
            <ul class="decls">
              {#each doc.params as p, i (i)}
                <li>
                  <details>
                    <summary><span class="mono">{p.name}</span><span class="dim">{PARAM_TYPES.find((t) => t.value === p.type)?.label}{p.required ? ', required' : ''}</span></summary>
                    <div class="decl-form">
                      <Field label="Identifier" for="dp-{i}-name"><input id="dp-{i}-name" class="input mono" type="text" value={p.name} spellcheck="false" onchange={(e) => patchParam(i, { name: e.currentTarget.value.trim() })} /></Field>
                      <Field label="Label" for="dp-{i}-label"><input id="dp-{i}-label" class="input" type="text" value={p.label} oninput={(e) => patchParam(i, { label: e.currentTarget.value })} /></Field>
                      <Field label="Type" for="dp-{i}-type">
                        <select id="dp-{i}-type" class="input" value={p.type} onchange={(e) => patchParam(i, { type: e.currentTarget.value as ParamType })}>
                          {#each PARAM_TYPES as t (t.value)}<option value={t.value}>{t.label}</option>{/each}
                        </select>
                      </Field>
                      {#if p.type === 'enum'}
                        <Field label="Choices" for="dp-{i}-options" help="One per line.">
                          <textarea id="dp-{i}-options" class="input mono" rows="3" value={(p.options ?? []).join('\n')} onchange={(e) => patchParam(i, { options: e.currentTarget.value.split('\n').map((t) => t.trim()).filter(Boolean) })}></textarea>
                        </Field>
                      {/if}
                      <Field label="Default" for="dp-{i}-default"><input id="dp-{i}-default" class="input" type="text" value={p.default === undefined ? '' : String(p.default)} oninput={(e) => patchParam(i, { default: e.currentTarget.value })} /></Field>
                      <Field label="Help text" for="dp-{i}-help"><input id="dp-{i}-help" class="input" type="text" value={p.help ?? ''} oninput={(e) => patchParam(i, { help: e.currentTarget.value })} /></Field>
                      <Switch checked={p.required === true} label="Required" caption onchange={(v) => patchParam(i, { required: v })} />
                      <Button size="sm" variant="danger" onclick={() => doc.params.splice(i, 1)}><Trash2 size={14} />Remove parameter</Button>
                    </div>
                  </details>
                </li>
              {:else}
                <li class="dim small">No parameters. The molecule always does the same thing.</li>
              {/each}
            </ul>
          </section>

          <section>
            <div class="section-head"><h3>Results</h3><Button size="sm" onclick={addOutput} disabled={allPorts.length === 0}><Plus size={14} />Add</Button></div>
            <p class="dim small">What the molecule hands to the next step in a workflow. With none named, it hands on the result of its last step as <code>out</code>.</p>
            <ul class="decls">
              {#each doc.outputs as o, i (i)}
                <li class="output">
                  <label class="sr-only" for="do-{i}-name">Result name</label>
                  <input id="do-{i}-name" class="input mono" type="text" value={o.name} spellcheck="false" onchange={(e) => (o.name = e.currentTarget.value.trim())} />
                  <label class="sr-only" for="do-{i}-from">Taken from</label>
                  <select id="do-{i}-from" class="input" value={o.from} onchange={(e) => (o.from = e.currentTarget.value)}>
                    {#if !allPorts.some((x) => x.value === o.from)}<option value={o.from}>{o.from || 'Choose…'} (missing)</option>{/if}
                    {#each allPorts as port (port.value)}<option value={port.value}>{port.label}</option>{/each}
                  </select>
                  <Button size="sm" variant="ghost" label="Remove the result {o.name}" onclick={() => doc.outputs.splice(i, 1)}><X size={14} /></Button>
                </li>
              {/each}
            </ul>
          </section>
        </div>
      {/if}
    </aside>

    <nav class="panes" aria-label="Panels">
      <button type="button" aria-pressed={pane === 'add'} onclick={() => (pane = 'add')}>Add</button>
      <button type="button" aria-pressed={pane === 'main'} onclick={() => (pane = 'main')}>Steps</button>
      <button type="button" aria-pressed={pane === 'inspect'} onclick={() => (pane = 'inspect')}>Inspect</button>
    </nav>
  </div>

  <Dialog bind:open={tryOpen} title="Try {doc.name}" description="Runs the molecule by itself, as it is on screen.">
    <form id="try-form" class="form" onsubmit={startTry}>
      {#each doc.params as p (p.name)}
        <Field label={p.label || p.name} for="try-{p.name}" help={p.help} required={p.required}>
          {#if p.type === 'enum' && p.options}
            <select id="try-{p.name}" class="input" bind:value={tryParams[p.name]}>{#each p.options as option (option)}<option value={option}>{option}</option>{/each}</select>
          {:else if p.type === 'boolean'}
            <Switch id="try-{p.name}" checked={tryParams[p.name] === true} label={p.label} onchange={(v) => (tryParams[p.name] = v)} />
          {:else if p.type === 'number'}
            <input id="try-{p.name}" class="input" type="number" bind:value={tryParams[p.name]} />
          {:else if p.type === 'text' || p.type === 'json'}
            <textarea id="try-{p.name}" class="input" rows="3" bind:value={tryParams[p.name]}></textarea>
          {:else}
            <input id="try-{p.name}" class="input" type="text" bind:value={tryParams[p.name]} />
          {/if}
        </Field>
      {/each}
      <Field label="Incoming value" for="try-input" help="What a wire would deliver to the first step. Leave empty for none.">
        <textarea id="try-input" class="input" rows="2" bind:value={tryInput}></textarea>
      </Field>
      <Field label="Where page steps act" for="try-profile">
        <select id="try-profile" class="input" bind:value={tryProfile}>
          <option value="">Live sites</option>
          {#each library.profiles as profile (profile.id)}<option value={profile.id}>{profile.name}</option>{/each}
        </select>
      </Field>
      <Field label="Browser session" for="try-session" help="Leave empty for a fresh one.">
        <input id="try-session" class="input mono" type="text" bind:value={trySession} spellcheck="false" />
      </Field>
      {#if tryProblem}<p class="problem" role="alert">{tryProblem}</p>{/if}
    </form>
    {#snippet footer()}
      <Button onclick={() => (tryOpen = false)}>Cancel</Button>
      <Button variant="primary" type="submit" form="try-form" loading={trying} data-try-start><FlaskConical size={15} />Start</Button>
    {/snippet}
  </Dialog>

  <Dialog bind:open={conflictOpen} title="The stored copy is newer" description="This molecule was saved elsewhere after you opened it.">
    <p>Overwriting stores your version as the next revision. The other version stays in the revision history.</p>
    {#snippet footer()}
      <Button onclick={() => (conflictOpen = false)}>Keep editing</Button>
      <Button onclick={() => ((conflictOpen = false), load(id))}>Discard mine and reload</Button>
      <Button variant="primary" onclick={() => save(true)} loading={saving}>Overwrite</Button>
    {/snippet}
  </Dialog>

  <Dialog bind:open={deleteOpen} title="Delete this molecule?">
    {#if usedBy.length > 0}
      <p>“{doc.name}” is used by {usedBy.join(', ')}. Those workflows will stop validating until the step is replaced.</p>
    {:else}
      <p>“{doc.name}” moves to the data folder’s <code>.trash</code>, where it can be recovered by hand.</p>
    {/if}
    {#snippet footer()}
      <Button onclick={() => (deleteOpen = false)}>Cancel</Button>
      <Button variant="danger" onclick={remove}><Trash2 size={15} />{usedBy.length > 0 ? 'Delete anyway' : 'Delete'}</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .center {
    display: grid;
    place-items: center;
    height: 100%;
    padding: var(--s-6);
  }
  .editor {
    display: grid;
    grid-template-columns: 272px minmax(0, 1fr) 372px;
    grid-template-rows: var(--topbar) minmax(0, 1fr);
    height: 100vh;
  }
  .top {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-4);
    padding: 0 var(--s-3);
    border-bottom: 1px solid var(--line);
    background: var(--bg-1);
  }
  .lead {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    min-width: 0;
  }
  .title {
    display: grid;
    min-width: 0;
  }
  h1 {
    overflow: hidden;
    font-size: var(--text-lg);
    line-height: 1.2;
    letter-spacing: -0.02em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    display: flex;
    align-items: baseline;
    gap: var(--s-3);
    overflow: hidden;
    white-space: nowrap;
  }
  .saved {
    font: 500 var(--text-xs) / 1 var(--font-mono);
    color: var(--ink-3);
  }
  .saved.dirty {
    color: var(--ember);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .col {
    min-width: 0;
    min-height: 0;
  }
  .col.add {
    border-right: 1px solid var(--line);
  }
  .col.inspect {
    border-left: 1px solid var(--line);
    background: var(--bg-1);
    overflow: auto;
  }
  .col.main {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
  }
  .steps {
    overflow: auto;
    padding: var(--s-5);
  }
  .legend {
    max-width: 820px;
    margin: 0 auto var(--s-3);
    font-size: var(--text-sm);
    color: var(--ink-3);
  }
  ol {
    display: grid;
    gap: 4px;
    max-width: 820px;
    margin: 0 auto;
    padding: 0;
    list-style: none;
  }
  ol li {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-1);
    transition: border-color var(--fast) var(--ease);
  }
  ol li:hover {
    border-color: var(--line-strong);
  }
  ol li.selected {
    border-color: var(--ember);
    background: color-mix(in oklch, var(--ember) 7%, var(--bg-1));
  }
  ol li + li::before {
    content: '';
    position: absolute;
    left: 44px;
    top: -6px;
    width: 2px;
    height: 6px;
    background: var(--line-strong);
  }
  .row {
    display: grid;
    grid-template-columns: 28px auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--s-3);
    padding: 8px 12px;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    text-align: left;
  }
  .n {
    color: var(--ink-3);
    font-size: var(--text-xs);
  }
  .text {
    display: grid;
    min-width: 0;
  }
  .name {
    overflow: hidden;
    font: 600 var(--text-md) / 1.25 var(--font-display);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .detail {
    overflow: hidden;
    font-size: var(--text-xs);
    color: var(--ink-2);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .marks {
    display: flex;
    gap: 4px;
  }
  .sid {
    font-size: var(--text-xs);
  }
  .row-acts {
    display: flex;
    gap: 2px;
    padding-right: 6px;
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: var(--s-2);
    padding: 14vh var(--s-5) 0;
    text-align: center;
  }
  .empty h2 {
    font-size: var(--text-2xl);
  }
  .empty p:last-child {
    max-width: 44ch;
    color: var(--ink-2);
  }
  .below {
    display: grid;
    gap: var(--s-2);
    max-height: 38vh;
    padding: var(--s-3) var(--s-5) var(--s-4);
    overflow: auto;
    border-top: 1px solid var(--line);
    background: var(--bg-1);
  }
  .trial {
    display: grid;
    gap: var(--s-3);
  }
  .trial-head {
    display: flex;
    align-items: center;
    gap: var(--s-3);
  }
  .spacer {
    flex: 1;
  }
  h3 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .body {
    display: grid;
    gap: var(--s-4);
    padding: var(--s-4);
  }
  .ins-head {
    display: flex;
    align-items: center;
    gap: var(--s-3);
  }
  .ins-head h2 {
    font-size: var(--text-xl);
    line-height: 1.15;
  }
  .summary {
    color: var(--ink-2);
  }
  .body section {
    display: grid;
    gap: var(--s-3);
    padding-top: var(--s-4);
    border-top: 1px solid var(--line);
  }
  .body section.plain {
    padding-top: 0;
    border-top: 0;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .small {
    font-size: var(--text-sm);
  }
  .more,
  .decls details {
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
  }
  .more summary,
  .decls summary {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-3);
    padding: 9px 12px;
    cursor: pointer;
    font-size: var(--text-sm);
  }
  .more[open] summary,
  .decls details[open] summary {
    border-bottom: 1px solid var(--line);
  }
  .more-body,
  .decl-form {
    display: grid;
    gap: var(--s-3);
    padding: var(--s-3);
  }
  .decls {
    display: grid;
    gap: var(--s-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .decls .output {
    display: grid;
    grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr) auto;
    gap: var(--s-2);
    align-items: center;
  }
  .trio {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--s-2);
    align-items: start;
  }
  .form {
    display: grid;
    gap: var(--s-4);
  }
  .problem {
    padding: 8px 12px;
    border: 1px solid color-mix(in oklch, var(--bad) 55%, transparent);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bad) 10%, transparent);
  }
  .panes {
    display: none;
  }
  @media (max-width: 1180px) {
    .editor {
      grid-template-columns: 232px minmax(0, 1fr) 320px;
    }
  }
  @media (max-width: 900px) {
    .editor {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr) auto;
      height: calc(100vh - 56px);
    }
    .top {
      flex-wrap: wrap;
      padding: var(--s-2);
    }
    .col {
      display: none;
      border: 0;
    }
    .editor[data-pane='add'] .col.add,
    .editor[data-pane='inspect'] .col.inspect {
      display: block;
    }
    .editor[data-pane='main'] .col.main {
      display: grid;
    }
    .sid,
    .marks {
      display: none;
    }
    .row {
      grid-template-columns: 24px auto minmax(0, 1fr);
    }
    .panes {
      display: flex;
      gap: 4px;
      padding: 6px;
      border-top: 1px solid var(--line);
      background: var(--bg-1);
    }
    .panes button {
      flex: 1;
      height: 44px;
      border: 0;
      border-radius: var(--r-1);
      background: none;
      color: var(--ink-2);
      font-weight: 600;
    }
    .panes button[aria-pressed='true'] {
      background: var(--bg-3);
      color: var(--ink);
    }
  }
</style>
