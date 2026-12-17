<script lang="ts">
  import type { Snippet } from 'svelte';

  type Props = { label: string; for?: string; help?: string; error?: string; required?: boolean; children: Snippet; aside?: Snippet };
  let { label, for: htmlFor, help, error, required = false, children, aside }: Props = $props();
</script>

<div class="field" class:invalid={!!error}>
  <div class="head">
    <label for={htmlFor}>{label}{#if required}<span class="req" title="Required"> *</span>{/if}</label>
    {#if aside}<span class="aside">{@render aside()}</span>{/if}
  </div>
  {@render children()}
  {#if error}<p class="msg error" role="alert">{error}</p>{:else if help}<p class="msg">{help}</p>{/if}
</div>

<style>
  .field {
    display: grid;
    gap: 5px;
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    min-height: 20px;
  }
  label {
    font: 500 var(--text-sm) / 1.3 var(--font-body);
    color: var(--ink-2);
  }
  .req {
    color: var(--ember);
  }
  .aside {
    display: inline-flex;
    gap: 4px;
  }
  .msg {
    font-size: var(--text-sm);
    line-height: 1.4;
    color: var(--ink-3);
  }
  .error {
    color: var(--bad);
  }
</style>
