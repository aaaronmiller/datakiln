<script lang="ts">
  /**
   * The selector lab. Workflows name elements by key (`@site.key`); this is
   * where a key's alternatives are kept in order, tried against a real page,
   * and repaired when a site changes.
   */
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import Plus from '@lucide/svelte/icons/plus';
  import Save from '@lucide/svelte/icons/save';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import { type Issue, type SelectorRegistry, type SelectorStats, type SelectorTestResult, emptySelectors, siteBaseUrl, validateSelectors } from '@datakiln/schema';
  import { onMount } from 'svelte';
  import { beforeNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import { ApiProblem, api, describeProblem } from '#lib/api.ts';
  import Badge from '#lib/components/atoms/Badge.svelte';
  import Button from '#lib/components/atoms/Button.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import Switch from '#lib/components/atoms/Switch.svelte';
  import Dialog from '#lib/components/molecules/Dialog.svelte';
  import EmptyState from '#lib/components/molecules/EmptyState.svelte';
  import Field from '#lib/components/molecules/Field.svelte';
  import IssueList from '#lib/components/molecules/IssueList.svelte';
  import PageHeader from '#lib/components/molecules/PageHeader.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { toasts } from '#lib/state/toasts.svelte.ts';
  import { ago, plural } from '#lib/util/format.ts';

  let registry = $state<SelectorRegistry>(emptySelectors());
  let stats = $state<SelectorStats>({});
  let savedText = $state('');
  let loading = $state(true);
  let problem = $state<string | null>(null);
  let saving = $state(false);

  let siteId = $state('');
  let keyId = $state('');
  let profileId = $state('');

  let testUrl = $state('');
  let testSession = $state('');
  let testing = $state(false);
  let testResult = $state<SelectorTestResult | null>(null);
  let testProblem = $state<string | null>(null);

  let addSiteOpen = $state(false);
  let newSite = $state({ id: '', name: '', base_url: '' });
  let addKeyOpen = $state(false);
  let newKey = $state({ id: '', description: '', candidate: '' });

  // Nothing is unsaved until the registry has been read.
  const dirty = $derived(!loading && JSON.stringify(registry) !== savedText);
  const issues = $derived<Issue[]>(loading ? [] : validateSelectors(registry));
  const site = $derived(registry.sites[siteId]);
  const key = $derived(site?.keys[keyId]);
  const profile = $derived(profileId ? registry.profiles[profileId] : undefined);
  const override = $derived(profile?.sites[siteId]?.keys?.[keyId]);
  /** The alternatives a run would try for this key under the chosen profile. */
  const effective = $derived(override ?? key?.candidates ?? []);
  const keyStats = $derived(stats[`${siteId}.${keyId}`] ?? {});
  const origin = $derived(library.service?.origin ?? window.location.origin);
  const defaultUrl = $derived(siteBaseUrl(registry, profileId || undefined, siteId, origin) ?? site?.base_url ?? '');

  async function load(): Promise<void> {
    try {
      const result = await api.selectors();
      registry = result.registry;
      stats = result.stats;
      savedText = JSON.stringify(registry);
      problem = null;
      const wanted = (page.url.searchParams.get('key') ?? '').replace(/^@/, '');
      const [wantedSite, ...rest] = wanted.split('.');
      if (wantedSite && registry.sites[wantedSite]) {
        siteId = wantedSite;
        keyId = registry.sites[wantedSite]!.keys[rest.join('.')] ? rest.join('.') : (Object.keys(registry.sites[wantedSite]!.keys)[0] ?? '');
      } else if (!registry.sites[siteId]) {
        siteId = Object.keys(registry.sites)[0] ?? '';
        keyId = Object.keys(registry.sites[siteId]?.keys ?? {})[0] ?? '';
      }
      const url = page.url.searchParams.get('url');
      if (url) testUrl = url;
    } catch (err) {
      problem = describeProblem(err);
    } finally {
      loading = false;
    }
  }
  onMount(load);

  $effect(() => {
    void siteId;
    void keyId;
    testResult = null;
    testProblem = null;
  });

  async function save(force = false): Promise<void> {
    if (saving) return;
    saving = true;
    try {
      const result = await api.saveSelectors(registry, force);
      registry = result.registry;
      stats = result.stats;
      savedText = JSON.stringify(registry);
      library.selectors = result.registry;
      library.stats = result.stats;
      toasts.ok(`Saved selector set version ${registry.version}. Runs started from now on use it.`);
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'REVISION_CONFLICT') {
        if (confirm('The stored selectors are newer than the ones on screen. Overwrite them?')) {
          saving = false;
          await save(true);
          return;
        }
      } else toasts.bad(describeProblem(err));
    } finally {
      saving = false;
    }
  }

  function pick(nextSite: string, nextKey: string): void {
    siteId = nextSite;
    keyId = nextKey;
  }

  // ───────────── alternatives ─────────────

  /** The list being edited: the profile's own list when one exists, otherwise the key's. */
  function list(): string[] | undefined {
    return override ?? key?.candidates;
  }

  function setCandidate(index: number, value: string): void {
    const target = list();
    if (target) target[index] = value;
  }

  function moveCandidate(index: number, direction: 1 | -1): void {
    const target = list();
    const to = index + direction;
    if (!target || to < 0 || to >= target.length) return;
    [target[index], target[to]] = [target[to]!, target[index]!];
  }

  function removeCandidate(index: number): void {
    list()?.splice(index, 1);
  }

  function addCandidate(): void {
    list()?.push('');
  }

  function startOverride(): void {
    if (!profile || !key) return;
    const forSite = (profile.sites[siteId] ??= {});
    (forSite.keys ??= {})[keyId] = [...key.candidates];
  }

  function dropOverride(): void {
    const keys = profile?.sites[siteId]?.keys;
    if (keys) delete keys[keyId];
  }

  function promote(candidate: string): void {
    const target = list();
    if (!target) return;
    const at = target.indexOf(candidate);
    if (at > 0) {
      target.splice(at, 1);
      target.unshift(candidate);
    }
  }

  // ───────────── sites and keys ─────────────

  function addSite(event: SubmitEvent): void {
    event.preventDefault();
    const id = newSite.id.trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,40}$/.test(id) || registry.sites[id]) {
      toasts.bad(registry.sites[id] ? `A site called ${id} already exists.` : 'Use lower-case letters, digits, hyphens and underscores for the identifier.');
      return;
    }
    registry.sites[id] = { name: newSite.name.trim() || id, base_url: newSite.base_url.trim().replace(/\/+$/, ''), keys: {} };
    addSiteOpen = false;
    newSite = { id: '', name: '', base_url: '' };
    pick(id, '');
  }

  function addKey(event: SubmitEvent): void {
    event.preventDefault();
    const id = newKey.id.trim().toLowerCase();
    if (!site || !/^[a-z0-9_-]{1,60}$/.test(id) || site.keys[id]) {
      toasts.bad(site?.keys[id] ? `This site already has a key called ${id}.` : 'Use lower-case letters, digits, hyphens and underscores for the key.');
      return;
    }
    site.keys[id] = { description: newKey.description.trim(), candidates: newKey.candidate.trim() ? [newKey.candidate.trim()] : [] };
    addKeyOpen = false;
    newKey = { id: '', description: '', candidate: '' };
    keyId = id;
  }

  function removeKey(): void {
    if (!site || !key || !confirm(`Remove @${siteId}.${keyId}? Steps that use it will stop validating.`)) return;
    delete site.keys[keyId];
    for (const p of Object.values(registry.profiles)) delete p.sites[siteId]?.keys?.[keyId];
    keyId = Object.keys(site.keys)[0] ?? '';
  }

  function removeSite(): void {
    if (!site || !confirm(`Remove the site ${site.name} and its ${plural(Object.keys(site.keys).length, 'key')}?`)) return;
    delete registry.sites[siteId];
    for (const p of Object.values(registry.profiles)) delete p.sites[siteId];
    pick(Object.keys(registry.sites)[0] ?? '', '');
  }

  // ───────────── test ─────────────

  async function test(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const candidates = effective.map((c) => c.trim()).filter(Boolean);
    const url = (testUrl || defaultUrl).trim();
    if (testing || candidates.length === 0) return;
    testing = true;
    testProblem = null;
    testResult = null;
    try {
      const body: Parameters<typeof api.testSelectors>[0] = { url, candidates };
      if (profileId) body.profile = profileId;
      if (testSession.trim()) body.session = testSession.trim();
      testResult = await api.testSelectors(body);
    } catch (err) {
      testProblem = describeProblem(err);
    } finally {
      testing = false;
    }
  }

  function markVerified(): void {
    if (key) key.verified_at = new Date().toISOString();
  }

  beforeNavigate((navigation) => {
    if (dirty && !navigation.willUnload && !confirm('The selectors have unsaved changes. Leave without saving?')) navigation.cancel();
  });
</script>

<svelte:head><title>Selectors · DataKiln</title></svelte:head>
<svelte:window
  onbeforeunload={(e) => {
    if (dirty) e.preventDefault();
  }}
  onkeydown={(e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      void save();
    }
  }}
/>

<div class="page">
  <PageHeader eyebrow="Selector lab" title="Selectors" lede="Steps point at elements by key, such as @youtube.transcript_button. Each key holds alternatives in priority order, so a site redesign is repaired here once instead of in every workflow.">
    {#snippet actions()}
      <span class="mono dim version">version {registry.version}{dirty ? ' · unsaved changes' : ''}</span>
      <Button onclick={() => (addSiteOpen = true)}><Plus size={15} />Add site</Button>
      <Button variant="primary" onclick={() => save()} loading={saving} disabled={!dirty} title="Save (Ctrl+S)" data-save><Save size={15} />Save</Button>
    {/snippet}
  </PageHeader>

  {#if loading}
    <div class="center"><Spinner label="Reading the selectors" /></div>
  {:else if problem}
    <EmptyState title="The selectors could not be read">
      {problem}
      {#snippet actions()}<Button variant="primary" onclick={load}>Try again</Button>{/snippet}
    </EmptyState>
  {:else}
    {#if issues.length > 0}<div class="panel issues"><IssueList {issues} /></div>{/if}

    <div class="lab">
      <nav class="sites" aria-label="Sites and keys">
        {#each Object.entries(registry.sites) as [id, s] (id)}
          <div class="site" class:current={id === siteId}>
            <button type="button" class="site-name" aria-pressed={id === siteId && keyId === ''} onclick={() => pick(id, '')}>
              <span>{s.name}</span><span class="mono dim">{id}</span>
            </button>
            <ul>
              {#each Object.entries(s.keys) as [k, entry] (k)}
                {@const st = stats[`${id}.${k}`] ?? {}}
                {@const missedFirst = entry.candidates[0] !== undefined && (st[entry.candidates[0]]?.misses ?? 0) > (st[entry.candidates[0]]?.hits ?? 0)}
                <li>
                  <button type="button" aria-pressed={id === siteId && k === keyId} data-key="{id}.{k}" onclick={() => pick(id, k)}>
                    <span class="mono">{k}</span>
                    <span class="count" class:warn={missedFirst} title={missedFirst ? 'The first alternative has been missing more often than matching.' : `${entry.candidates.length} alternatives`}>{entry.candidates.length}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {:else}
          <p class="dim">No sites yet.</p>
        {/each}
      </nav>

      <div class="work">
        {#if site && key}
          <section class="panel" aria-label="Key @{siteId}.{keyId}">
            <header class="key-head">
              <div>
                <p class="eyebrow">{site.name}</p>
                <h2 class="mono">@{siteId}.{keyId}</h2>
              </div>
              <div class="key-acts">
                {#if key.verified_at}<Badge tone="ok" title={key.verified_at}>checked {ago(key.verified_at)}</Badge>{:else}<Badge tone="warn">never checked against the live site</Badge>{/if}
                <Button size="sm" variant="ghost" label="Remove this key" onclick={removeKey}><Trash2 size={15} /></Button>
              </div>
            </header>

            <Field label="What this element is" for="key-description">
              <input id="key-description" class="input" type="text" bind:value={key.description} />
            </Field>

            <div class="profile-row">
              <Field label="Editing the alternatives for" for="key-profile" help="A profile can replace a key's alternatives, for example to act on the practice pages.">
                <select id="key-profile" class="input" bind:value={profileId}>
                  <option value="">Live sites</option>
                  {#each Object.entries(registry.profiles) as [id, p] (id)}<option value={id}>{p.name}</option>{/each}
                </select>
              </Field>
              {#if profile}
                {#if override}
                  <Button size="sm" onclick={dropOverride}>Use the live alternatives instead</Button>
                {:else}
                  <Button size="sm" onclick={startOverride}>Give {profile.name} its own alternatives</Button>
                {/if}
              {/if}
            </div>

            <div class="alts">
              <div class="alts-head">
                <h3>Alternatives, tried in this order</h3>
                <Button size="sm" onclick={addCandidate} disabled={!!profile && !override}><Plus size={14} />Add alternative</Button>
              </div>
              {#if profile && !override}<p class="dim small">{profile.name} uses the live alternatives below. They are read-only here; switch to Live sites to edit them.</p>{/if}
              <ol>
                {#each effective as candidate, i (i)}
                  {@const st = keyStats[candidate]}
                  {@const result = testResult?.results.find((r) => r.candidate === candidate.trim())}
                  <li>
                    <span class="rank mono">{i + 1}</span>
                    <label class="sr-only" for="cand-{i}">Alternative {i + 1}</label>
                    <input id="cand-{i}" class="input mono" type="text" value={candidate} spellcheck="false" readonly={!!profile && !override} oninput={(e) => setCandidate(i, e.currentTarget.value)} placeholder="CSS, text=…, role=button[name=…] or xpath=…" />
                    <span class="stat mono" title={st ? `Last matched ${st.last_hit ? ago(st.last_hit) : 'never'}; last missed ${st.last_miss ? ago(st.last_miss) : 'never'}` : 'Not used by a run yet'}>
                      {#if st}<span class="hit">{st.hits} matched</span> · <span class:miss={st.misses > 0}>{st.misses} missed</span>{:else}unused{/if}
                    </span>
                    <span class="result mono">
                      {#if result}
                        {#if result.error}<span class="bad">invalid</span>
                        {:else if result.count === 0}<span class="bad">0 found</span>
                        {:else}<span class="ok">{result.count} found, {result.visible} visible</span>{/if}
                      {/if}
                    </span>
                    <span class="alt-acts">
                      <Button size="sm" variant="ghost" label="Try earlier" disabled={i === 0 || (!!profile && !override)} onclick={() => moveCandidate(i, -1)}><ArrowUp size={14} /></Button>
                      <Button size="sm" variant="ghost" label="Try later" disabled={i === effective.length - 1 || (!!profile && !override)} onclick={() => moveCandidate(i, 1)}><ArrowDown size={14} /></Button>
                      <Button size="sm" variant="ghost" label="Remove alternative {i + 1}" disabled={!!profile && !override} onclick={() => removeCandidate(i)}><X size={14} /></Button>
                    </span>
                  </li>
                {:else}
                  <li class="dim">No alternatives. A step that uses this key cannot find its element.</li>
                {/each}
              </ol>
            </div>

            <form class="test" onsubmit={test}>
              <h3>Try them on a page</h3>
              <p class="dim small">Opens the page in a browser run by this service and counts what each alternative finds. Nothing is clicked or typed.</p>
              <div class="test-row">
                <Field label="Page address" for="test-url">
                  <input id="test-url" class="input mono" type="url" bind:value={testUrl} placeholder={defaultUrl || 'https://'} spellcheck="false" />
                </Field>
                <Field label="Browser session" for="test-session">
                  <input id="test-session" class="input mono" type="text" bind:value={testSession} placeholder="fresh" spellcheck="false" />
                </Field>
                <Button type="submit" variant="primary" loading={testing} disabled={effective.filter((c) => c.trim()).length === 0} data-test><FlaskConical size={15} />Test</Button>
              </div>
              {#if testProblem}<p class="problem" role="alert">{testProblem}</p>{/if}
              {#if testResult}
                {@const winner = testResult.results.find((r) => !r.error && r.count > 0)}
                <div class="outcome" role="status">
                  <p>
                    Loaded <span class="mono">{testResult.url}</span>{testResult.title ? ` (“${testResult.title}”)` : ''}, status {testResult.status}.
                  </p>
                  {#if testResult.barrier}
                    <p class="problem">The page shows a barrier ({testResult.barrier.kind}): {testResult.barrier.detail}. Counts below describe the barrier page, not the page you wanted. Sign in through a named session and test again.</p>
                  {/if}
                  {#each testResult.results.filter((r) => r.error) as r (r.candidate)}<p class="problem mono">{r.candidate}: {r.error}</p>{/each}
                  {#if winner && !testResult.barrier}
                    <div class="outcome-acts">
                      {#if winner.candidate !== effective[0]?.trim() && !(profile && !override)}<Button size="sm" onclick={() => promote(effective.find((c) => c.trim() === winner.candidate) ?? winner.candidate)}>Move the first match to the top</Button>{/if}
                      {#if !profileId}<Button size="sm" onclick={markVerified}>Mark as checked today</Button>{/if}
                    </div>
                  {/if}
                </div>
              {/if}
            </form>

            <Field label="Note" for="key-note" help="Anything the next person repairing this key should know.">
              <input id="key-note" class="input" type="text" value={key.note ?? ''} oninput={(e) => (e.currentTarget.value ? (key.note = e.currentTarget.value) : delete key.note)} />
            </Field>
          </section>
        {:else if site}
          <section class="panel" aria-label="Site {site.name}">
            <header class="key-head">
              <div>
                <p class="eyebrow">Site</p>
                <h2>{site.name}</h2>
              </div>
              <div class="key-acts">
                <Button size="sm" onclick={() => (addKeyOpen = true)}><Plus size={14} />Add key</Button>
                <Button size="sm" variant="ghost" label="Remove this site" onclick={removeSite}><Trash2 size={15} /></Button>
              </div>
            </header>
            <Field label="Name" for="site-name"><input id="site-name" class="input" type="text" bind:value={site.name} /></Field>
            <Field label="Address" for="site-url" help="Steps read it as {'{{sites.' + siteId + '.base_url}}'}.">
              <input id="site-url" class="input mono" type="url" bind:value={site.base_url} spellcheck="false" />
            </Field>
            <Field label="Other addresses for the same site" for="site-aliases" help="One per line. A link to any of them is treated as a link to this site.">
              <textarea id="site-aliases" class="input mono" rows="2" value={(site.aliases ?? []).join('\n')} onchange={(e) => { const next = e.currentTarget.value.split('\n').map((t) => t.trim()).filter(Boolean); if (next.length > 0) site.aliases = next; else delete site.aliases; }}></textarea>
            </Field>
            <Switch checked={site.login_required === true} label="Needs a signed-in session" caption onchange={(v) => (v ? (site.login_required = true) : delete site.login_required)} />
            {#each Object.entries(registry.profiles) as [id, p] (id)}
              <Field label="Address under {p.name}" for="site-profile-{id}" help={'{origin} stands for this service’s own address.'}>
                <input id="site-profile-{id}" class="input mono" type="text" value={p.sites[siteId]?.base_url ?? ''} placeholder="same as live" spellcheck="false" onchange={(e) => { const v = e.currentTarget.value.trim(); const forSite = (p.sites[siteId] ??= {}); if (v) forSite.base_url = v; else delete forSite.base_url; }} />
              </Field>
            {/each}
            <p class="dim small">{plural(Object.keys(site.keys).length, 'key')}. Choose one on the left to edit its alternatives.</p>
          </section>
        {:else}
          <EmptyState title="No site selected">
            Add a site, then name the elements your workflows act on.
            {#snippet actions()}<Button variant="primary" onclick={() => (addSiteOpen = true)}><Plus size={15} />Add site</Button>{/snippet}
          </EmptyState>
        {/if}
      </div>
    </div>
  {/if}
</div>

<Dialog bind:open={addSiteOpen} title="Add a site">
  <form id="site-form" class="form" onsubmit={addSite}>
    <Field label="Identifier" for="new-site-id" help="Used in keys: @identifier.key." required><input id="new-site-id" class="input mono" type="text" bind:value={newSite.id} required pattern="[a-z0-9_-]+" spellcheck="false" /></Field>
    <Field label="Name" for="new-site-name"><input id="new-site-name" class="input" type="text" bind:value={newSite.name} /></Field>
    <Field label="Address" for="new-site-url"><input id="new-site-url" class="input mono" type="url" bind:value={newSite.base_url} placeholder="https://" spellcheck="false" /></Field>
  </form>
  {#snippet footer()}
    <Button onclick={() => (addSiteOpen = false)}>Cancel</Button>
    <Button variant="primary" type="submit" form="site-form">Add site</Button>
  {/snippet}
</Dialog>

<Dialog bind:open={addKeyOpen} title="Add a key to {site?.name ?? 'this site'}">
  <form id="key-form" class="form" onsubmit={addKey}>
    <Field label="Key" for="new-key-id" help="Steps will use @{siteId}.key." required><input id="new-key-id" class="input mono" type="text" bind:value={newKey.id} required pattern="[a-z0-9_-]+" spellcheck="false" /></Field>
    <Field label="What this element is" for="new-key-description"><input id="new-key-description" class="input" type="text" bind:value={newKey.description} /></Field>
    <Field label="First alternative" for="new-key-candidate"><input id="new-key-candidate" class="input mono" type="text" bind:value={newKey.candidate} spellcheck="false" /></Field>
  </form>
  {#snippet footer()}
    <Button onclick={() => (addKeyOpen = false)}>Cancel</Button>
    <Button variant="primary" type="submit" form="key-form">Add key</Button>
  {/snippet}
</Dialog>

<style>
  .page {
    display: grid;
    gap: var(--s-5);
    max-width: 1360px;
    margin: 0 auto;
    padding: var(--s-6) var(--s-6) var(--s-8);
  }
  .center {
    display: grid;
    place-items: center;
    padding: var(--s-8);
  }
  .version {
    align-self: center;
    font-size: var(--text-xs);
  }
  .issues {
    padding: var(--s-3) var(--s-4);
  }
  .lab {
    display: grid;
    grid-template-columns: 280px minmax(0, 1fr);
    gap: var(--s-5);
    align-items: start;
  }
  .sites {
    position: sticky;
    top: var(--s-4);
    display: grid;
    gap: var(--s-3);
    max-height: calc(100vh - var(--s-6));
    overflow: auto;
  }
  .site {
    border: 1px solid var(--line);
    border-radius: var(--r-3);
    background: var(--bg-1);
    overflow: hidden;
  }
  .site.current {
    border-color: var(--line-strong);
  }
  .site-name {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-2);
    width: 100%;
    padding: 10px 12px;
    border: 0;
    border-bottom: 1px solid var(--line);
    background: var(--bg-2);
    color: var(--ink);
    font-weight: 600;
    text-align: left;
  }
  .site-name .mono {
    font-size: var(--text-xs);
    font-weight: 400;
  }
  .site-name[aria-pressed='true'] {
    box-shadow: inset 3px 0 0 var(--ember);
  }
  .sites ul {
    display: grid;
    gap: 1px;
    margin: 0;
    padding: 4px;
    list-style: none;
  }
  .sites li button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-radius: var(--r-1);
    background: none;
    color: var(--ink-2);
    font-size: var(--text-sm);
    text-align: left;
  }
  .sites li button:hover {
    background: var(--bg-2);
    color: var(--ink);
  }
  .sites li button[aria-pressed='true'] {
    background: var(--ember-soft);
    color: var(--ember);
  }
  .sites li .mono {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    min-width: 20px;
    padding: 1px 6px;
    border-radius: var(--r-pill);
    background: var(--bg-3);
    font: 500 var(--text-xs) / 1.4 var(--font-mono);
    text-align: center;
    color: var(--ink-2);
  }
  .count.warn {
    background: color-mix(in oklch, var(--warn) 22%, transparent);
    color: var(--warn);
  }
  .work .panel {
    display: grid;
    gap: var(--s-4);
    padding: var(--s-5);
  }
  .key-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--s-3);
  }
  .key-head h2 {
    font-size: var(--text-xl);
    overflow-wrap: anywhere;
  }
  .key-acts {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .profile-row {
    display: grid;
    grid-template-columns: minmax(0, 320px) auto;
    align-items: center;
    gap: var(--s-4);
  }
  h3 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .small {
    font-size: var(--text-sm);
  }
  .alts {
    display: grid;
    gap: var(--s-2);
  }
  .alts-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .alts ol {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .alts li {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: var(--s-3);
  }
  .rank {
    color: var(--ink-3);
    font-size: var(--text-xs);
    text-align: right;
  }
  .stat,
  .result {
    font-size: var(--text-xs);
    color: var(--ink-3);
    white-space: nowrap;
  }
  .hit {
    color: var(--ink-2);
  }
  .miss {
    color: var(--warn);
  }
  .ok {
    color: var(--ok);
  }
  .bad {
    color: var(--bad);
  }
  .alt-acts {
    display: flex;
    gap: 2px;
  }
  .test {
    display: grid;
    gap: var(--s-3);
    padding: var(--s-4);
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-2);
    background: var(--bg-0);
  }
  .test-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 180px auto;
    gap: var(--s-3);
    align-items: end;
  }
  .outcome {
    display: grid;
    gap: var(--s-2);
    font-size: var(--text-sm);
    color: var(--ink-2);
  }
  .outcome .mono {
    overflow-wrap: anywhere;
  }
  .outcome-acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }
  .problem {
    padding: 8px 12px;
    border: 1px solid color-mix(in oklch, var(--bad) 55%, transparent);
    border-radius: var(--r-2);
    background: color-mix(in oklch, var(--bad) 10%, transparent);
    color: var(--ink);
  }
  .form {
    display: grid;
    gap: var(--s-4);
  }
  @media (max-width: 1100px) {
    .alts li {
      grid-template-columns: 22px minmax(0, 1fr) auto;
    }
    .stat,
    .result {
      grid-column: 2 / -1;
    }
  }
  @media (max-width: 900px) {
    .page {
      padding: var(--s-4);
    }
    .lab {
      grid-template-columns: minmax(0, 1fr);
    }
    .sites {
      position: static;
      max-height: 40vh;
    }
    .profile-row,
    .test-row {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
