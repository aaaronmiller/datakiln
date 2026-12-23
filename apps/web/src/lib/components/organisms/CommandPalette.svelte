<script lang="ts">
  import Search from '@lucide/svelte/icons/search';
  import type { WorkflowSummary } from '@datakiln/schema';
  import { goto } from '$app/navigation';
  import { importWorkflowFile, newMolecule, newWorkflow } from '#lib/actions.ts';
  import { api } from '#lib/api.ts';
  import Kbd from '#lib/components/atoms/Kbd.svelte';
  import { library } from '#lib/state/library.svelte.ts';
  import { theme } from '#lib/state/theme.svelte.ts';

  let { open = $bindable(false) }: { open?: boolean } = $props();

  interface Entry {
    group: string;
    label: string;
    hint?: string;
    run: () => void | Promise<void>;
  }

  let el = $state<HTMLDialogElement>();
  let input = $state<HTMLInputElement>();
  let fileInput = $state<HTMLInputElement>();
  let query = $state('');
  let cursor = $state(0);
  let workflows = $state<WorkflowSummary[]>([]);
  /** True from the moment the list opens until the stored workflows have been read. */
  let loading = $state(false);
  let reads = 0;

  const SCREENS: [string, string][] = [
    ['Overview', '/'],
    ['Workflows', '/workflows'],
    ['Library of atoms and molecules', '/library'],
    ['Runs', '/runs'],
    ['Selectors', '/selectors'],
    ['Settings', '/settings'],
    ['Practice pages', '/practice'],
  ];

  const entries = $derived.by<Entry[]>(() => {
    const all: Entry[] = [
      { group: 'Actions', label: 'New workflow', hint: 'Create an empty workflow and open it', run: () => newWorkflow() },
      { group: 'Actions', label: 'New molecule', hint: 'Create an empty molecule and open it', run: () => newMolecule() },
      { group: 'Actions', label: 'Import a workflow file', run: () => fileInput?.click() },
      { group: 'Actions', label: theme.current === 'kiln' ? 'Switch to the light theme (Bisque)' : 'Switch to the dark theme (Kiln)', run: () => theme.toggle() },
      ...SCREENS.map(([label, href]) => ({ group: 'Screens', label, hint: href, run: () => (href === '/practice' ? void window.open(href, '_blank', 'noopener') : goto(href)) })),
      ...workflows.map((w) => ({ group: 'Workflows', label: w.name, hint: w.formula, run: () => goto(`/workflows/${w.id}`) })),
      ...library.molecules.map((m) => ({ group: 'Molecules', label: m.name, hint: m.id, run: () => goto(`/library/molecules/${m.id}`) })),
    ];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 0 ? all : all.filter((e) => words.every((w) => `${e.group} ${e.label} ${e.hint ?? ''}`.toLowerCase().includes(w)));
  });

  $effect(() => {
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      query = '';
      cursor = 0;
      // Only the newest read counts: an answer to an earlier opening must not replace a later one.
      const read = ++reads;
      loading = true;
      void api
        .workflows()
        .then((list) => {
          if (read === reads) workflows = list;
        })
        .catch(() => undefined)
        .finally(() => {
          if (read === reads) loading = false;
        });
      queueMicrotask(() => input?.focus());
    }
    if (!open && el.open) el.close();
  });

  $effect(() => {
    void query;
    cursor = 0;
  });

  async function choose(entry: Entry | undefined): Promise<void> {
    if (!entry) return;
    open = false;
    await entry.run();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      cursor = Math.min(entries.length - 1, cursor + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      cursor = Math.max(0, cursor - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void choose(entries[cursor]);
    }
    queueMicrotask(() => el?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      open = !open;
    }
  }}
/>

<input
  bind:this={fileInput}
  type="file"
  accept="application/json,.json"
  hidden
  onchange={async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (file) {
      const wf = await importWorkflowFile(file);
      if (wf) await goto(`/workflows/${wf.id}`);
    }
  }}
/>

<!-- A close is reported a frame later, by which time the list may have been opened again. -->
<dialog
  bind:this={el}
  aria-label="Command list"
  onclose={() => {
    if (!el?.open) open = false;
  }}
  onclick={(e) => {
    if (e.target === el) open = false;
  }}
>
  {#if open}
    <div class="box">
      <label class="search">
        <Search size={17} />
        <span class="sr-only">Search screens, workflows and actions</span>
        <input bind:this={input} bind:value={query} type="text" placeholder="Search screens, workflows and actions" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={entries[cursor] ? `palette-${cursor}` : undefined} autocomplete="off" {onkeydown} />
        <Kbd keys="Esc" />
      </label>
      <ul id="palette-list" role="listbox" aria-label="Results" aria-busy={loading}>
        {#each entries as entry, i (entry.group + entry.label + i)}
          {#if i === 0 || entries[i - 1]!.group !== entry.group}<li class="group" role="presentation">{entry.group}</li>{/if}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li id="palette-{i}" role="option" aria-selected={i === cursor} onclick={() => choose(entry)} onpointermove={() => (cursor = i)}>
            <span>{entry.label}</span>
            {#if entry.hint}<span class="hint">{entry.hint}</span>{/if}
          </li>
        {:else}
          <li class="none" role="presentation">{loading ? 'Reading the stored workflows…' : `Nothing matches “${query}”.`}</li>
        {/each}
      </ul>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(600px, calc(100vw - 32px));
    margin-top: 12vh;
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-3);
    background: var(--bg-1);
    color: var(--ink);
    box-shadow: var(--shadow-2);
    overflow: hidden;
  }
  dialog[open] {
    animation: rise var(--base) var(--ease);
  }
  dialog::backdrop {
    background: var(--backdrop);
    backdrop-filter: blur(3px);
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--s-3);
    padding: 0 var(--s-4);
    border-bottom: 1px solid var(--line);
    color: var(--ink-3);
  }
  .search:focus-within {
    box-shadow: inset 0 -2px 0 var(--ember);
  }
  .search input {
    flex: 1;
    height: 52px;
    border: 0;
    background: none;
    outline: none;
    font-size: var(--text-lg);
    color: var(--ink);
  }
  ul {
    max-height: 52vh;
    margin: 0;
    padding: 6px;
    overflow: auto;
    list-style: none;
  }
  li[role='option'] {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-4);
    padding: 8px 10px;
    border-radius: var(--r-2);
    cursor: pointer;
  }
  li[aria-selected='true'] {
    background: var(--ember-soft);
    box-shadow: inset 2px 0 0 var(--ember);
  }
  .hint {
    font: 400 var(--text-sm) / 1.2 var(--font-mono);
    color: var(--ink-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 55%;
  }
  .group {
    padding: 10px 10px 4px;
    font: 500 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  .none {
    padding: 18px 10px;
    color: var(--ink-3);
  }
</style>
