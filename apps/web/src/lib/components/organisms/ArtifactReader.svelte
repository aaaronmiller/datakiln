<script lang="ts">
  /** Shows one file a run produced. Markdown is rendered, with its metadata set apart from the body. */
  import Download from '@lucide/svelte/icons/download';
  import type { ArtifactRecord } from '@datakiln/schema';
  import { artifactText, artifactUrl, describeProblem } from '#lib/api.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import Spinner from '#lib/components/atoms/Spinner.svelte';
  import { bytes } from '#lib/util/format.ts';
  import { renderMarkdown, splitFrontMatter } from '#lib/util/markdown.ts';

  let { runId, artifact }: { runId: string; artifact: ArtifactRecord } = $props();

  let text = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let raw = $state(false);

  const textual = $derived(artifact.kind === 'markdown' || artifact.kind === 'text' || artifact.kind === 'json' || artifact.kind === 'html');
  const parsed = $derived(artifact.kind === 'markdown' && text !== null ? splitFrontMatter(text) : null);
  const html = $derived(parsed ? renderMarkdown(parsed.body) : '');
  const pretty = $derived.by(() => {
    if (artifact.kind !== 'json' || text === null) return text ?? '';
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  });

  $effect(() => {
    const current = artifact;
    text = null;
    problem = null;
    raw = false;
    if (!textual) return;
    artifactText(runId, current)
      .then((body) => {
        if (artifact.path === current.path) text = body;
      })
      .catch((err) => {
        if (artifact.path === current.path) problem = describeProblem(err);
      });
  });
</script>

<article class="reader" aria-label="File {artifact.name}">
  <header>
    <div>
      <h3 class="mono">{artifact.name}</h3>
      <p class="dim">{artifact.kind} · {bytes(artifact.bytes)} · written by step <span class="mono">{artifact.step}</span>{artifact.vault_path ? ` · copied to ${artifact.vault_path}` : ''}</p>
    </div>
    <div class="acts" data-print="hide">
      {#if artifact.kind === 'markdown'}<Button size="sm" onclick={() => (raw = !raw)} aria-pressed={raw}>{raw ? 'Rendered' : 'Source'}</Button>{/if}
      <Button size="sm" href={artifactUrl(runId, artifact, true)} download={artifact.name.split('/').at(-1)}><Download size={14} />Download</Button>
    </div>
  </header>

  {#if problem}
    <p class="problem" role="alert">{problem}</p>
  {:else if artifact.kind === 'image'}
    <img src={artifactUrl(runId, artifact)} alt="Image captured by step {artifact.step}" />
  {:else if !textual}
    <p class="dim">This file has no preview. Download it to open it.</p>
  {:else if text === null}
    <div class="wait"><Spinner label="Reading the file" /></div>
  {:else if parsed && !raw}
    {#if parsed.meta.length > 0}
      <dl class="meta">
        {#each parsed.meta as [key, value], i (i)}
          <dt class="mono">{key}</dt>
          <dd>{value}</dd>
        {/each}
      </dl>
    {/if}
    <!-- The markup is produced by the Markdown renderer and passed through the sanitiser before it is inserted. -->
    <div class="prose">{@html html}</div>
  {:else}
    <pre class="mono">{artifact.kind === 'json' ? pretty : text}</pre>
  {/if}
</article>

<style>
  .reader {
    display: grid;
    gap: var(--s-4);
    min-width: 0;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--s-3);
    padding-bottom: var(--s-3);
    border-bottom: 1px solid var(--line);
  }
  h3 {
    font-size: var(--text-md);
    overflow-wrap: anywhere;
  }
  header p {
    margin-top: 4px;
    font-size: var(--text-xs);
  }
  .acts {
    display: flex;
    gap: var(--s-2);
  }
  .meta {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px var(--s-4);
    margin: 0;
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
    font-size: var(--text-sm);
  }
  .meta dt {
    color: var(--glaze);
  }
  .meta dd {
    margin: 0;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  pre {
    margin: 0;
    padding: var(--s-4);
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
    font-size: var(--text-sm);
    line-height: 1.6;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  img {
    max-width: 100%;
    border: 1px solid var(--line);
    border-radius: var(--r-2);
  }
  .wait {
    display: grid;
    place-items: center;
    padding: var(--s-6);
  }
  .problem {
    color: var(--bad);
  }
  .prose {
    max-width: 74ch;
    font-size: var(--text-md);
    line-height: 1.7;
    overflow-wrap: anywhere;
  }
  .prose :global(h1),
  .prose :global(h2),
  .prose :global(h3),
  .prose :global(h4) {
    margin: 1.6em 0 0.5em;
    line-height: 1.2;
    letter-spacing: -0.02em;
  }
  .prose :global(h1) {
    font-size: var(--text-2xl);
  }
  .prose :global(h2) {
    font-size: var(--text-xl);
  }
  .prose :global(h3) {
    font-size: var(--text-lg);
  }
  .prose :global(:first-child) {
    margin-top: 0;
  }
  .prose :global(p),
  .prose :global(ul),
  .prose :global(ol),
  .prose :global(blockquote),
  .prose :global(pre),
  .prose :global(table) {
    margin: 0 0 1em;
  }
  .prose :global(a) {
    color: var(--ember);
  }
  .prose :global(code) {
    padding: 1px 5px;
    border-radius: var(--r-1);
    background: var(--bg-3);
    font: 0.9em var(--font-mono);
  }
  .prose :global(pre) {
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
    overflow: auto;
  }
  .prose :global(pre code) {
    padding: 0;
    background: none;
  }
  .prose :global(blockquote) {
    padding-left: var(--s-4);
    border-left: 3px solid var(--glaze);
    color: var(--ink-2);
  }
  .prose :global(hr) {
    margin: 2em 0;
    border: 0;
    border-top: 1px solid var(--line-strong);
  }
  .prose :global(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }
  .prose :global(th),
  .prose :global(td) {
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
    text-align: left;
  }
  .prose :global(img) {
    max-width: 100%;
  }
</style>
