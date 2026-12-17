<script lang="ts">
  let { keys }: { keys: string } = $props();
</script>

<kbd>{keys}</kbd>

<style>
  kbd {
    display: inline-block;
    padding: 1px 5px;
    border: 1px solid var(--line-strong);
    border-bottom-width: 2px;
    border-radius: var(--r-1);
    background: var(--bg-0);
    color: var(--ink-2);
    font: 500 var(--text-xs) / 1.4 var(--font-mono);
    white-space: nowrap;
  }
</style>
