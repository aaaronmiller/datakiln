<script lang="ts">
  import Download from '@lucide/svelte/icons/download';
  import FileText from '@lucide/svelte/icons/file-text';
  import type { ArtifactRecord } from '@datakiln/schema';
  import { artifactUrl } from '#lib/api.ts';
  import { bytes } from '#lib/util/format.ts';

  type Props = { runId: string; artifacts: ArtifactRecord[]; selected?: string; onpick?: (artifact: ArtifactRecord) => void };
  let { runId, artifacts, selected, onpick }: Props = $props();
</script>

{#if artifacts.length === 0}
  <p class="none">No files yet. A step such as Export writes them.</p>
{:else}
  <ul class="files">
    {#each artifacts as artifact (artifact.path)}
      <li class:selected={selected === artifact.name} data-artifact={artifact.name}>
        {#if onpick}
          <button type="button" class="open" onclick={() => onpick(artifact)} aria-pressed={selected === artifact.name}>
            <FileText size={16} /><span class="name mono">{artifact.name}</span><span class="meta">{artifact.kind}, {bytes(artifact.bytes)}</span>
          </button>
        {:else}
          <a class="open" href="/runs/{runId}?file={encodeURIComponent(artifact.name)}">
            <FileText size={16} /><span class="name mono">{artifact.name}</span><span class="meta">{artifact.kind}, {bytes(artifact.bytes)}</span>
          </a>
        {/if}
        <a class="download" href={artifactUrl(runId, artifact, true)} download={artifact.name.split('/').at(-1)} aria-label="Download {artifact.name}" title="Download"><Download size={15} /></a>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .none {
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .files {
    container-type: inline-size;
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    border-radius: var(--r-2);
    transition: background-color var(--fast) var(--ease);
  }
  li:hover {
    background: var(--bg-2);
  }
  li.selected {
    background: var(--ember-soft);
    box-shadow: inset 2px 0 0 var(--ember);
  }
  .open {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--s-2);
    padding: 7px 8px;
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
    text-decoration: none;
  }
  .name {
    overflow: hidden;
    font-size: var(--text-sm);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    font-size: var(--text-xs);
    color: var(--ink-3);
    white-space: nowrap;
  }
  @container (max-width: 440px) {
    .open {
      grid-template-columns: auto minmax(0, 1fr);
      row-gap: 2px;
    }
    .meta {
      grid-column: 2;
    }
  }
  .download {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: var(--r-2);
    color: var(--ink-2);
  }
  .download:hover {
    color: var(--ember);
    background: var(--bg-3);
  }
</style>
