<script lang="ts">
  let { label = 'Loading' }: { label?: string } = $props();
</script>

<span class="spinner" role="status"><span class="ring" aria-hidden="true"></span><span class="sr-only">{label}</span></span>

<style>
  .spinner {
    display: inline-grid;
    place-items: center;
  }
  .ring {
    width: 18px;
    height: 18px;
    border: 2px solid var(--line-strong);
    border-top-color: var(--ember);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
</style>
