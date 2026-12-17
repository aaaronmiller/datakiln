<script lang="ts">
  /** Asks for what a run needs: the declared inputs, which sites to act on, and which browser session to use. */
  import Play from '@lucide/svelte/icons/play';
  import type { WorkflowInput, WorkflowSettings } from '@datakiln/schema';
  import { api } from '#lib/api.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import Switch from '#lib/components/atoms/Switch.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import Field from '#lib/components/molecules/Field.svelte';
  import { library } from '#lib/state/library.svelte.ts';

  type Start = { inputs: Record<string, unknown>; profile: string; session?: string };
  type Props = {
    open?: boolean;
    /** Used to remember the last values typed for this document. */
    docId: string;
    name: string;
    inputs: WorkflowInput[];
    settings: WorkflowSettings;
    onstart: (start: Start) => Promise<void>;
  };
  let { open = $bindable(false), docId, name, inputs, settings, onstart }: Props = $props();

  let values = $state<Record<string, unknown>>({});
  let profile = $state('');
  let session = $state('');
  let sessions = $state<string[]>([]);
  let busy = $state(false);
  let problem = $state<string | null>(null);

  const key = $derived(`datakiln.run.${docId}`);
  const missing = $derived(inputs.filter((i) => i.required && (values[i.name] === undefined || values[i.name] === '')).map((i) => i.label));
  const practice = $derived(library.profiles.find((p) => p.id === profile));

  function remembered(): { values?: Record<string, unknown>; profile?: string; session?: string } {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}') as ReturnType<typeof remembered>;
    } catch {
      return {};
    }
  }

  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      const last = remembered();
      const next: Record<string, unknown> = {};
      for (const input of inputs) {
        const stored = last.values?.[input.name];
        const usable = stored !== undefined && (!input.options || input.options.includes(String(stored)));
        next[input.name] = usable ? stored : (input.default ?? (input.kind === 'boolean' ? false : ''));
      }
      values = next;
      session = last.session ?? settings.session ?? '';
      profile = last.profile ?? settings.profile ?? '';
      problem = null;
      if (last.profile === undefined && settings.profile === undefined) {
        void api
          .settings()
          .then((s) => {
            if (open && profile === '') profile = s.default_profile;
          })
          .catch(() => undefined);
      }
      void api
        .sessions()
        .then((list) => (sessions = list.map((s) => s.name)))
        .catch(() => undefined);
    }
    wasOpen = open;
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (missing.length > 0 || busy) return;
    busy = true;
    problem = null;
    const sent: Record<string, unknown> = {};
    for (const input of inputs) {
      const value = values[input.name];
      if (value === '' || value === undefined) continue;
      sent[input.name] = input.kind === 'number' && typeof value === 'string' ? Number(value) : value;
    }
    try {
      localStorage.setItem(key, JSON.stringify({ values, profile, session }));
    } catch {
      // Remembering the last values is a convenience only.
    }
    try {
      // The session is always sent: an empty box means a fresh browser, even when the workflow names one.
      const start: Start = { inputs: sent, profile, session: session.trim() };
      await onstart(start);
      open = false;
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open title="Run {name}" description="The run uses the document as it is on screen.">
  <form id="run-form" class="form" onsubmit={submit}>
    {#each inputs as input (input.name)}
      <Field label={input.label} for="run-{input.name}" help={input.description} required={input.required}>
        {#if input.options && input.options.length > 0}
          <select id="run-{input.name}" class="input" name={input.name} bind:value={values[input.name]}>
            {#each input.options as option (option)}<option value={option}>{option}</option>{/each}
          </select>
        {:else if input.kind === 'boolean'}
          <Switch id="run-{input.name}" checked={values[input.name] === true} label={input.label} onchange={(v) => (values[input.name] = v)} />
        {:else if input.kind === 'number'}
          <input id="run-{input.name}" class="input" type="number" name={input.name} bind:value={values[input.name]} />
        {:else if input.multiline || input.kind === 'markdown' || input.kind === 'json' || input.kind === 'list'}
          <textarea id="run-{input.name}" class="input" rows="4" name={input.name} bind:value={values[input.name]}></textarea>
        {:else}
          <input id="run-{input.name}" class="input" type={input.kind === 'url' ? 'url' : 'text'} name={input.name} bind:value={values[input.name]} placeholder={input.kind === 'url' ? 'https://' : undefined} />
        {/if}
      </Field>
    {:else}
      <p class="dim">This workflow asks for no inputs.</p>
    {/each}

    <fieldset>
      <legend>Where page steps act</legend>
      <div class="choices">
        <label class:on={profile === ''}>
          <input type="radio" name="profile" value="" bind:group={profile} />
          <span class="choice-name">Live sites</span>
          <span class="choice-help">The real addresses and selectors.</span>
        </label>
        {#each library.profiles as p (p.id)}
          <label class:on={profile === p.id}>
            <input type="radio" name="profile" value={p.id} bind:group={profile} />
            <span class="choice-name">{p.name}</span>
            <span class="choice-help">{p.description || 'An alternative set of addresses and selectors.'}</span>
          </label>
        {/each}
      </div>
      {#if practice && practice.id === 'practice'}
        <p class="dim small">Practice pages are served by this service, need no sign-in and change nothing outside it. A model step still calls its provider unless its provider is set to practice.</p>
      {/if}
    </fieldset>

    <Field label="Browser session" for="run-session" help="A named session keeps its sign-ins between runs. Leave empty for a fresh one.">
      <input id="run-session" class="input mono" type="text" list="run-sessions" bind:value={session} spellcheck="false" autocomplete="off" />
      <datalist id="run-sessions">{#each sessions as s (s)}<option value={s}></option>{/each}</datalist>
    </Field>

    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  </form>

  {#snippet footer()}
    {#if missing.length > 0}<span class="dim small">Still needed: {missing.join(', ')}</span>{/if}
    <Button onclick={() => (open = false)}>Cancel</Button>
    <Button variant="primary" type="submit" form="run-form" loading={busy} disabled={missing.length > 0} data-run-start><Play size={15} />Start run</Button>
  {/snippet}
</Dialog>

<style>
  .form {
    display: grid;
    gap: var(--s-4);
  }
  fieldset {
    display: grid;
    gap: var(--s-2);
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0 0 6px;
    font-weight: 600;
    font-size: var(--text-sm);
  }
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: var(--s-2);
  }
  .choices label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px var(--s-2);
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
    cursor: pointer;
    transition:
      border-color var(--fast) var(--ease),
      background-color var(--fast) var(--ease);
  }
  .choices label:hover {
    border-color: var(--line-strong);
  }
  .choices label.on {
    border-color: var(--ember);
    background: var(--ember-soft);
  }
  .choices input {
    grid-row: span 2;
    align-self: start;
    margin-top: 3px;
    accent-color: var(--ember);
  }
  .choice-name {
    font-weight: 600;
  }
  .choice-help {
    font-size: var(--text-xs);
    color: var(--ink-2);
  }
  .small {
    font-size: var(--text-sm);
  }
  .problem {
    padding: 8px 12px;
    border: 1px solid color-mix(in oklch, var(--bad) 55%, transparent);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bad) 10%, transparent);
  }
</style>
