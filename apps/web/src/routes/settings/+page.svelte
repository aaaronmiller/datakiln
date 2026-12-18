<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Minus from '@lucide/svelte/icons/minus';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Save from '@lucide/svelte/icons/save';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { type SessionInfo, type Settings, DEFAULT_SETTINGS } from '@datakiln/schema';
  import { onMount } from 'svelte';
  import { api, describeProblem } from '#lib/api.ts';
  import Badge from '#lib/components/atoms/Badge.svelte';
  import Button from '#lib/components/atoms/Button.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import Switch from '#lib/components/atoms/Switch.svelte';
  import Field from '#lib/components/molecules/Field.svelte';
  import PageHeader from '#lib/components/molecules/PageHeader.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { theme } from '#lib/state/theme.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { ago, plural } from '#lib/util/format.ts';

  let settings = $state<Settings>(structuredClone(DEFAULT_SETTINGS));
  let savedText = $state('');
  let loading = $state(true);
  let saving = $state(false);
  let sessions = $state<SessionInfo[]>([]);
  let sessionName = $state('');
  let sessionUrl = $state('');
  let opening = $state(false);
  let sessionProblem = $state<string | null>(null);
  let restoring = $state(false);

  const dirty = $derived(JSON.stringify(settings) !== savedText);
  const PROVIDERS: { id: 'gemini' | 'anthropic' | 'openai_compatible' | 'practice'; name: string; how: string }[] = [
    { id: 'gemini', name: 'Gemini', how: 'Set GEMINI_API_KEY (or GOOGLE_API_KEY) where the service starts.' },
    { id: 'anthropic', name: 'Claude', how: 'Set ANTHROPIC_API_KEY where the service starts.' },
    { id: 'openai_compatible', name: 'OpenAI-compatible', how: 'Set OPENAI_API_KEY, and OPENAI_BASE_URL for another host.' },
    { id: 'practice', name: 'Practice model', how: 'Built in. Deterministic answers, no key, nothing leaves this computer.' },
  ];

  async function load(): Promise<void> {
    try {
      [settings, sessions] = await Promise.all([api.settings(), api.sessions()]);
      savedText = JSON.stringify(settings);
    } catch (err) {
      toasts.bad(describeProblem(err));
    } finally {
      loading = false;
    }
  }
  onMount(load);

  async function save(event?: SubmitEvent): Promise<void> {
    event?.preventDefault();
    if (saving) return;
    saving = true;
    try {
      settings = await api.saveSettings(settings);
      savedText = JSON.stringify(settings);
      toasts.ok('Settings saved. They apply to runs started from now on.');
    } catch (err) {
      toasts.bad(describeProblem(err));
    } finally {
      saving = false;
    }
  }

  async function openSession(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const name = sessionName.trim().toLowerCase();
    if (opening) return;
    sessionProblem = name === '' ? 'Give the session a name first, for example google.' : /^[a-z0-9_-]+$/.test(name) ? null : 'Use lower-case letters, digits, hyphens and underscores only.';
    if (sessionProblem) {
      document.getElementById('session-name')?.focus();
      return;
    }
    opening = true;
    try {
      await api.openSession(name, sessionUrl.trim() || undefined);
      toasts.ok(`A browser window is open for the session "${name}". Sign in there, then close it here.`);
      sessions = await api.sessions();
    } catch (err) {
      toasts.bad(describeProblem(err));
    } finally {
      opening = false;
    }
  }

  async function closeSession(name: string): Promise<void> {
    try {
      await api.closeSession(name);
      sessions = await api.sessions();
      toasts.ok(`The session "${name}" is saved and closed.`);
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function deleteSession(name: string): Promise<void> {
    if (!confirm(`Delete the session "${name}"? Its sign-ins are forgotten.`)) return;
    try {
      await api.deleteSession(name);
      sessions = await api.sessions();
    } catch (err) {
      toasts.bad(describeProblem(err));
    }
  }

  async function restore(): Promise<void> {
    if (restoring) return;
    restoring = true;
    try {
      const result = await api.restoreExamples();
      await library.refresh();
      toasts.ok(`Restored ${plural(result.workflows.length, 'workflow')}, ${plural(result.molecules.length, 'molecule')}${result.selectors ? ' and the example selectors' : ''}.`, { label: 'Open workflows', href: '/workflows' });
    } catch (err) {
      toasts.bad(describeProblem(err));
    } finally {
      restoring = false;
    }
  }
</script>

<svelte:head><title>Settings · DataKiln</title></svelte:head>

<div class="page">
  <PageHeader eyebrow="Workbench" title="Settings" lede="Everything here is stored in the data folder on this computer." />

  {#if loading}
    <div class="center"><Spinner label="Reading the settings" /></div>
  {:else}
    <div class="grid">
      <form class="panel block" onsubmit={save} aria-labelledby="runs-title">
        <h2 id="runs-title">Runs</h2>
        <Field label="Notes folder" for="set-vault" help="When set, a Markdown file that a step exports with “copy to notes” is also written here, for example an Obsidian vault. Leave empty to keep files only with their run.">
          <input id="set-vault" class="input mono" type="text" bind:value={settings.vault_dir} placeholder="/Users/you/Notes/DataKiln" spellcheck="false" />
        </Field>
        <div class="pair">
          <Field label="Runs at once" for="set-concurrency" help="Runs that share a browser session always wait for each other.">
            <input id="set-concurrency" class="input" type="number" min="1" max="8" bind:value={settings.max_concurrent_runs} />
          </Field>
          <Field label="Step time limit (ms)" for="set-timeout" help="For steps and workflows that set none.">
            <input id="set-timeout" class="input" type="number" min="1000" step="1000" bind:value={settings.default_timeout_ms} />
          </Field>
        </div>
        <Field label="Default selector profile" for="set-profile" help="Used when neither the run nor the workflow chooses one.">
          <select id="set-profile" class="input" bind:value={settings.default_profile}>
            <option value="">Live sites</option>
            {#each library.profiles as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
          </select>
        </Field>

        <h3>Browser</h3>
        <Switch bind:checked={settings.browser.headless} label="Run without a visible window" caption />
        <div class="pair">
          <Field label="Browser to use" for="set-channel" help="Empty uses the bundled Chromium. “chrome” or “msedge” use the installed browser.">
            <input id="set-channel" class="input mono" type="text" bind:value={settings.browser.channel} placeholder="bundled Chromium" spellcheck="false" />
          </Field>
          <Field label="Slow each action by (ms)" for="set-slowmo" help="Useful while watching a run in a visible window.">
            <input id="set-slowmo" class="input" type="number" min="0" step="50" bind:value={settings.browser.slow_mo_ms} />
          </Field>
        </div>
        <div class="foot">
          <Button type="submit" variant="primary" loading={saving} disabled={!dirty} data-save><Save size={15} />Save settings</Button>
          {#if dirty}<span class="dim small">Unsaved changes</span>{/if}
        </div>
      </form>

      <section class="panel block" id="sessions" aria-labelledby="sessions-title">
        <h2 id="sessions-title">Browser sessions</h2>
        <p class="dim">A named session keeps cookies and sign-ins between runs. Sign in yourself, once, in a window this service opens; workflows then reuse the session. DataKiln never types passwords and never tries to get past a sign-in page or a human check.</p>
        {#if sessions.length > 0}
          <ul class="sessions">
            {#each sessions as s (s.name)}
              <li>
                <span class="mono name">{s.name}</span>
                {#if s.open}<Badge tone="ember">window open</Badge>{:else}<span class="dim small">used {ago(s.modified_at)}</span>{/if}
                <span class="row-acts">
                  {#if s.open}<Button size="sm" onclick={() => closeSession(s.name)}>Save and close</Button>{:else}<Button size="sm" onclick={() => ((sessionName = s.name), document.getElementById('session-url')?.focus())}>Sign in again</Button>{/if}
                  <Button size="sm" variant="ghost" label="Delete the session {s.name}" disabled={s.open} onclick={() => deleteSession(s.name)}><Trash2 size={15} /></Button>
                </span>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="dim small">No sessions yet. The Gemini example expects one called <span class="mono">google</span>.</p>
        {/if}
        <form class="open" onsubmit={openSession} novalidate>
          <Field label="Session name" for="session-name" error={sessionProblem ?? undefined}>
            <input id="session-name" class="input mono" type="text" bind:value={sessionName} placeholder="google" spellcheck="false" aria-invalid={!!sessionProblem} oninput={() => (sessionProblem = null)} />
          </Field>
          <Field label="Open at" for="session-url">
            <input id="session-url" class="input mono" type="url" bind:value={sessionUrl} placeholder="https://gemini.google.com/app" spellcheck="false" />
          </Field>
          <Button type="submit" loading={opening}><ExternalLink size={15} />Open a window to sign in</Button>
        </form>
        <p class="dim small">The window opens on the computer that runs the service, so this needs a display there.</p>
      </section>

      <section class="panel block" aria-labelledby="providers-title">
        <h2 id="providers-title">Model providers</h2>
        <p class="dim">Only steps of the kind “Ask model” call a provider. Keys are read from the environment of the service and are never stored in a workflow, a run record or this page.</p>
        <ul class="providers">
          {#each PROVIDERS as p (p.id)}
            {@const ready = library.service?.providers[p.id] === true}
            <li class:ready>
              <span class="mark">{#if ready}<Check size={13} />{:else}<Minus size={13} />{/if}</span>
              <span class="p-text"><span class="p-name">{p.name}</span><span class="dim small">{p.how}</span></span>
              <span class="mono small">{ready ? 'ready' : 'no key'}</span>
            </li>
          {/each}
        </ul>
        <h3>Credentials available to steps</h3>
        {#if (library.service?.secrets.length ?? 0) > 0}
          <p class="secrets">{#each library.service?.secrets ?? [] as name (name)}<code>{'{{secrets.' + name + '}}'}</code>{/each}</p>
        {:else}
          <p class="dim small">None. Start the service with a variable named <span class="mono">DATAKILN_SECRET_NAME</span> to offer <code>{'{{secrets.NAME}}'}</code> to steps. Values are masked in run records.</p>
        {/if}
      </section>

      <section class="panel block" id="examples" aria-labelledby="examples-title">
        <h2 id="examples-title">Included examples</h2>
        <p class="dim">Three workflows and two molecules, built only from the primitives in the library: read a video transcript and analyse it, run deep research on a topic, and chain the two. Restoring brings back any that were deleted and leaves your own edits alone.</p>
        <div class="foot">
          <Button onclick={restore} loading={restoring} data-restore><RotateCcw size={15} />Restore examples</Button>
          <Button href="/practice" target="_blank" rel="noopener"><ExternalLink size={15} />Practice pages</Button>
        </div>

        <h3>Appearance</h3>
        <div class="themes" role="group" aria-label="Theme">
          <button type="button" aria-pressed={theme.current === 'kiln'} onclick={() => theme.set('kiln')}><span class="swatch kiln"></span>Kiln <span class="dim small">dark</span></button>
          <button type="button" aria-pressed={theme.current === 'bisque'} onclick={() => theme.set('bisque')}><span class="swatch bisque"></span>Bisque <span class="dim small">light</span></button>
        </div>

        <h3>About</h3>
        {#if library.service}
          <dl class="about">
            <dt>Version</dt><dd class="mono">{library.service.name} {library.service.version}</dd>
            <dt>Primitives</dt><dd class="mono">{library.service.atoms} · registry {library.service.registry_hash.slice(0, 12)}{library.mismatch ? ' · differs from this page' : ''}</dd>
            <dt>Address</dt><dd class="mono">{library.service.origin}</dd>
            <dt>Reach</dt><dd>{library.service.loopback_only ? 'This computer only.' : 'Reachable from the network. Anyone who can reach it can run workflows.'}</dd>
            <dt>Data folder</dt><dd class="mono">{library.service.data_dir}</dd>
          </dl>
        {/if}
      </section>
    </div>
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: var(--s-5);
    max-width: 1240px;
    margin: 0 auto;
    padding: var(--s-6) var(--s-6) var(--s-8);
  }
  .center {
    display: grid;
    place-items: center;
    padding: var(--s-8);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--s-5);
    align-items: start;
  }
  .block {
    display: grid;
    gap: var(--s-4);
    padding: var(--s-5);
    scroll-margin-top: var(--s-4);
  }
  h2 {
    font-size: var(--text-xl);
  }
  h3 {
    margin-top: var(--s-2);
    padding-top: var(--s-4);
    border-top: 1px solid var(--line);
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s-3);
    align-items: start;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }
  .small {
    font-size: var(--text-sm);
  }
  .sessions,
  .providers {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .sessions li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: var(--s-3);
    min-height: 40px;
    padding: 2px 8px;
    border-radius: var(--r-2);
  }
  .sessions li:hover {
    background: var(--bg-2);
  }
  .name {
    font-weight: 600;
  }
  .row-acts {
    display: flex;
    gap: var(--s-2);
  }
  .open {
    display: grid;
    grid-template-columns: minmax(0, 0.7fr) minmax(0, 1.3fr);
    gap: var(--s-3);
    align-items: end;
    padding: var(--s-4);
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-2);
    background: var(--bg-0);
  }
  .open :global(.btn) {
    grid-column: 1 / -1;
    justify-self: start;
  }
  .providers li {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-3);
    padding: 8px 0;
    color: var(--ink-2);
  }
  .providers li + li {
    border-top: 1px solid var(--line);
  }
  .p-text {
    display: grid;
  }
  .p-name {
    font-weight: 600;
    color: var(--ink);
  }
  .mark {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--bg-3);
    color: var(--ink-3);
  }
  .ready .mark {
    background: color-mix(in oklch, var(--ok) 20%, transparent);
    color: var(--ok);
  }
  .ready .mono {
    color: var(--ok);
  }
  .secrets {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .themes {
    display: flex;
    gap: var(--s-2);
  }
  .themes button {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    height: 40px;
    padding: 0 14px 0 8px;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
    color: var(--ink);
    font-weight: 600;
    transition: border-color var(--fast) var(--ease);
  }
  .themes button:hover {
    border-color: var(--line-strong);
  }
  .themes button[aria-pressed='true'] {
    border-color: var(--ember);
    background: var(--ember-soft);
  }
  .swatch {
    width: 24px;
    height: 24px;
    border-radius: var(--r-1);
    border: 1px solid var(--line-strong);
  }
  .swatch.kiln {
    background: linear-gradient(135deg, oklch(0.19 0.012 55) 55%, oklch(0.72 0.17 48) 55%);
  }
  .swatch.bisque {
    background: linear-gradient(135deg, oklch(0.96 0.014 78) 55%, oklch(0.56 0.17 42) 55%);
  }
  .about {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 6px var(--s-4);
    margin: 0;
    font-size: var(--text-sm);
  }
  .about dt {
    color: var(--ink-3);
  }
  .about dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  @media (max-width: 980px) {
    .page {
      padding: var(--s-4);
    }
    .grid,
    .open {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
