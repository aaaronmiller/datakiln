<script lang="ts">
  /**
   * One labelled control for one declared parameter. The control is chosen
   * from the parameter's type in the registry, so the inspector can never
   * offer a parameter the executor does not read.
   */
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import { type Field as FieldSpec, isPlainObject, isTemplate } from '@datakiln/schema';
  import Switch from '#lib/components/atoms/Switch.svelte';
  import Field from './Field.svelte';
  import ParamControl from './ParamControl.svelte';
  import RefMenu, { type RefOption } from './RefMenu.svelte';

  type Target = { value: string; site: string; description: string; candidates: string[] };
  type Props = {
    id: string;
    name: string;
    field: FieldSpec;
    value: unknown;
    onchange: (value: unknown) => void;
    refs?: RefOption[];
    molecules?: { id: string; name: string }[];
    /** For a parameter of type "bindings": the parameters of the chosen molecule. */
    bindingFields?: Record<string, FieldSpec>;
    targets?: Target[];
    error?: string;
  };

  let { id, name, field, value, onchange, refs = [], molecules = [], bindingFields = {}, targets = [], error }: Props = $props();

  const canTemplate = $derived(field.type === 'number' || field.type === 'boolean' || field.type === 'enum');
  let templated = $state(false);
  $effect(() => {
    if (canTemplate && isTemplate(value)) templated = true;
  });

  let control = $state<HTMLInputElement | HTMLTextAreaElement>();
  const asText = $derived(value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  const jsonError = $derived.by(() => {
    if (field.type !== 'json' || typeof value !== 'string') return undefined;
    const text = value.trim();
    if (text === '' || isTemplate(text) || !/^[[{]/.test(text)) return undefined;
    try {
      JSON.parse(text);
      return undefined;
    } catch (err) {
      return `This looks like JSON but does not parse: ${(err as Error).message}`;
    }
  });
  const target = $derived(field.type === 'target' && typeof value === 'string' && value.startsWith('@') ? targets.find((t) => t.value === value.trim()) : undefined);
  const mapRows = $derived(field.type === 'map' && isPlainObject(value) ? Object.entries(value).map(([k, v]) => [k, String(v ?? '')] as [string, string]) : []);
  const bindings = $derived(isPlainObject(value) ? value : {});

  function insert(ref: string): void {
    const token = field.type === 'expression' ? ref : `{{${ref}}}`;
    if (canTemplate) {
      templated = true;
      onchange(token);
      return;
    }
    const el = control;
    if (!el) {
      onchange(`${asText}${token}`);
      return;
    }
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const next = el.value.slice(0, start) + token + el.value.slice(end);
    onchange(field.type === 'json' ? parseLoose(next) : next);
    queueMicrotask(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  /** Text typed into a structured-value box becomes a value when it is JSON, and stays text otherwise. */
  function parseLoose(text: string): unknown {
    const t = text.trim();
    if (t === '' || isTemplate(t)) return text;
    if (/^[[{]/.test(t) || /^-?\d+(\.\d+)?$/.test(t) || t === 'true' || t === 'false' || t === 'null') {
      try {
        return JSON.parse(t);
      } catch {
        return text;
      }
    }
    return text;
  }

  function setMap(rows: [string, string][]): void {
    onchange(Object.fromEntries(rows));
  }
</script>

<div class="param" data-param={name}>
  <Field label={field.label} for={id} help={field.help} error={error ?? jsonError} required={field.required}>
    {#snippet aside()}
      {#if canTemplate}
        <button
          type="button"
          class="fx"
          class:on={templated}
          aria-pressed={templated}
          title={templated ? 'Use a fixed value' : 'Compute this value from a reference'}
          onclick={() => {
            templated = !templated;
            onchange(templated ? '' : field.default);
          }}>fx</button
        >
      {/if}
      {#if field.type !== 'molecule' && field.type !== 'map' && field.type !== 'bindings'}<RefMenu options={refs} onpick={insert} label="Insert a reference into {field.label}" />{/if}
    {/snippet}

    {#if canTemplate && templated}
      <input {id} class="input mono" type="text" value={asText} placeholder={'{{inputs.name}}'} aria-invalid={!!error} oninput={(e) => onchange(e.currentTarget.value)} bind:this={control} />
    {:else if field.type === 'boolean'}
      <Switch {id} checked={value === true} label={field.label} onchange={(v) => onchange(v)} />
    {:else if field.type === 'number'}
      <input
        {id}
        class="input"
        type="number"
        value={typeof value === 'number' ? value : ''}
        min={field.min}
        max={field.max}
        placeholder={field.placeholder}
        aria-invalid={!!error}
        oninput={(e) => onchange(e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value))}
      />
    {:else if field.type === 'enum'}
      <select {id} class="input" value={typeof value === 'string' ? value : ''} aria-invalid={!!error} onchange={(e) => onchange(e.currentTarget.value)}>
        {#if !field.options?.includes(String(value ?? ''))}<option value="" disabled>Choose…</option>{/if}
        {#each field.options ?? [] as option (option)}<option value={option}>{option}</option>{/each}
      </select>
    {:else if field.type === 'molecule'}
      <select {id} class="input" value={typeof value === 'string' ? value : ''} aria-invalid={!!error} onchange={(e) => onchange(e.currentTarget.value)}>
        <option value="" disabled>Choose a molecule…</option>
        {#each molecules as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
        {#if typeof value === 'string' && value !== '' && !molecules.some((m) => m.id === value)}<option {value}>{value} (missing)</option>{/if}
      </select>
    {:else if field.type === 'target'}
      <input
        {id}
        class="input mono"
        type="text"
        list="{id}-targets"
        value={asText}
        placeholder="@site.key or a selector"
        autocomplete="off"
        spellcheck="false"
        aria-invalid={!!error}
        oninput={(e) => onchange(e.currentTarget.value)}
        bind:this={control}
      />
      <datalist id="{id}-targets">
        {#each targets as t (t.value)}<option value={t.value}>{t.site}: {t.description}</option>{/each}
      </datalist>
      {#if target}
        <ol class="candidates" aria-label="Alternatives tried in order">
          {#each target.candidates as c, i (i)}<li><code>{c}</code></li>{/each}
        </ol>
      {:else if typeof value === 'string' && value.includes('||')}
        <p class="hint">{value.split('||').filter((s) => s.trim() !== '').length} alternatives, tried in order.</p>
      {/if}
    {:else if field.type === 'map'}
      <div class="map" {id}>
        {#each mapRows as [k, v], i (i)}
          <div class="row">
            <input class="input mono" type="text" aria-label="{field.label} name {i + 1}" value={k} placeholder="name" oninput={(e) => setMap(mapRows.map((r, j) => (j === i ? [e.currentTarget.value, r[1]] : r)))} />
            <input class="input" type="text" aria-label="{field.label} value {i + 1}" value={v} placeholder="value" oninput={(e) => setMap(mapRows.map((r, j) => (j === i ? [r[0], e.currentTarget.value] : r)))} />
            <button type="button" class="mini" aria-label="Remove {k || 'entry'}" onclick={() => setMap(mapRows.filter((_, j) => j !== i))}><X size={14} /></button>
          </div>
        {/each}
        <button type="button" class="add" onclick={() => setMap([...mapRows, [mapRows.some((r) => r[0] === '') ? `name_${mapRows.length + 1}` : '', '']])}><Plus size={13} /> Add an entry</button>
      </div>
    {:else if field.type === 'bindings'}
      <div class="bindings" {id}>
        {#each Object.entries(bindingFields) as [key, sub] (key)}
          <ParamControl id="{id}-{key}" name="{name}.{key}" field={{ ...sub, type: sub.type === 'number' || sub.type === 'boolean' || sub.type === 'enum' ? 'string' : sub.type }} value={bindings[key]} onchange={(v) => onchange({ ...bindings, [key]: v })} {refs} {targets} />
        {:else}
          <p class="hint">Choose a molecule first. Its parameters appear here.</p>
        {/each}
      </div>
    {:else if field.type === 'text' || field.type === 'template' || field.type === 'json'}
      <textarea
        {id}
        class="input"
        class:mono={field.type === 'json'}
        rows={field.type === 'template' ? 5 : 3}
        value={asText}
        placeholder={field.placeholder}
        spellcheck={field.type === 'json' ? 'false' : undefined}
        aria-invalid={!!(error ?? jsonError)}
        oninput={(e) => onchange(field.type === 'json' ? parseLoose(e.currentTarget.value) : e.currentTarget.value)}
        bind:this={control}
      ></textarea>
    {:else}
      <input
        {id}
        class="input"
        class:mono={field.type === 'expression'}
        type="text"
        value={asText}
        placeholder={field.placeholder}
        spellcheck={field.type === 'expression' ? 'false' : undefined}
        aria-invalid={!!error}
        oninput={(e) => onchange(e.currentTarget.value)}
        bind:this={control}
      />
    {/if}
  </Field>
</div>

<style>
  .param {
    min-width: 0;
  }
  .fx {
    height: 20px;
    padding: 0 6px;
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-2);
    color: var(--ink-3);
    font: 500 italic var(--text-xs) / 1 var(--font-mono);
    transition:
      color var(--fast) var(--ease),
      border-color var(--fast) var(--ease);
  }
  .fx:hover,
  .fx.on {
    color: var(--glaze);
    border-color: var(--glaze);
  }
  .candidates {
    margin: 0;
    padding: 0 0 0 20px;
    font-size: var(--text-xs);
    color: var(--ink-3);
  }
  .candidates code {
    overflow-wrap: anywhere;
    color: var(--ink-2);
  }
  .hint {
    font-size: var(--text-sm);
    color: var(--ink-3);
  }
  .map,
  .bindings {
    display: grid;
    gap: 6px;
  }
  .bindings {
    padding: var(--s-3);
    border: 1px dashed var(--line);
    border-radius: var(--r-2);
    gap: var(--s-3);
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) 28px;
    gap: 4px;
  }
  .mini {
    display: grid;
    place-items: center;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: none;
    color: var(--ink-3);
  }
  .mini:hover {
    color: var(--bad);
    border-color: var(--bad);
  }
  .add {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    justify-self: start;
    padding: 4px 8px;
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-2);
    background: none;
    color: var(--ink-2);
    font-size: var(--text-sm);
  }
  .add:hover {
    border-color: var(--ember);
    color: var(--ember);
  }
</style>
