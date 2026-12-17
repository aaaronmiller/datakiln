<script lang="ts">
  import '../app.css';
  import { onMount, type Snippet } from 'svelte';
  import Toasts from '#lib/components/molecules/Toasts.svelte';
  import AppShell from '#lib/components/organisms/AppShell.svelte';
  import CommandPalette from '#lib/components/organisms/CommandPalette.svelte';
  import { library } from '#lib/state/library.svelte.ts';

  let { children }: { children: Snippet } = $props();
  let palette = $state(false);

  onMount(() => {
    void library.refresh();
  });
</script>

<svelte:head><title>DataKiln</title></svelte:head>

<AppShell onpalette={() => (palette = true)}>
  {@render children()}
</AppShell>
<CommandPalette bind:open={palette} />
<Toasts />
