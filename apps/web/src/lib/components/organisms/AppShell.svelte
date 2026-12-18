<script lang="ts">
  import Atom from '@lucide/svelte/icons/atom';
  import Command from '@lucide/svelte/icons/command';
  import Crosshair from '@lucide/svelte/icons/crosshair';
  import History from '@lucide/svelte/icons/history';
  import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
  import Moon from '@lucide/svelte/icons/moon';
  import Settings from '@lucide/svelte/icons/settings';
  import Sun from '@lucide/svelte/icons/sun';
  import Workflow from '@lucide/svelte/icons/workflow';
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { library } from '#lib/state/library.svelte.ts';
  import { theme } from '#lib/state/theme.svelte.ts';

  let { children, onpalette }: { children: Snippet; onpalette: () => void } = $props();

  const NAV = [
    { href: '/', label: 'Overview', icon: LayoutDashboard },
    { href: '/workflows', label: 'Workflows', icon: Workflow },
    { href: '/library', label: 'Library', icon: Atom },
    { href: '/runs', label: 'Runs', icon: History },
    { href: '/selectors', label: 'Selectors', icon: Crosshair },
    { href: '/settings', label: 'Settings', icon: Settings },
  ];
  const path = $derived(page.url.pathname);
  const active = (href: string): boolean => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));
</script>

<a class="skip" href="#main">Skip to content</a>
<div class="shell">
  <nav class="rail" aria-label="Screens" data-print="hide">
    <a class="brand" href="/" aria-label="DataKiln overview">
      <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">
        <path d="M6 26V14a10 10 0 0 1 20 0v12Z" fill="none" stroke="var(--ember)" stroke-width="2" stroke-linejoin="round" />
        <path d="M12 26v-6a4 4 0 0 1 8 0v6" fill="var(--ember)" />
        <circle cx="16" cy="10.5" r="1.7" fill="var(--glaze)" />
      </svg>
    </a>
    <ul>
      {#each NAV as item (item.href)}
        {@const Icon = item.icon}
        <li>
          <a href={item.href} class:active={active(item.href)} aria-current={active(item.href) ? 'page' : undefined}>
            <Icon size={19} strokeWidth={1.8} />
            <span>{item.label}</span>
          </a>
        </li>
      {/each}
    </ul>
    <div class="foot">
      <button type="button" class="palette" onclick={onpalette} title="Search screens, workflows and actions (Ctrl+K)" aria-label="Open the command list">
        <Command size={17} strokeWidth={1.8} />
        <span>Ctrl K</span>
      </button>
      <button type="button" onclick={() => theme.toggle()} aria-label={theme.current === 'kiln' ? 'Switch to the light theme' : 'Switch to the dark theme'} title={theme.current === 'kiln' ? 'Light theme' : 'Dark theme'}>
        {#if theme.current === 'kiln'}<Sun size={17} strokeWidth={1.8} />{:else}<Moon size={17} strokeWidth={1.8} />{/if}
        <span>{theme.current === 'kiln' ? 'Bisque' : 'Kiln'}</span>
      </button>
      <span class="service" class:down={!!library.error} title={library.error ?? (library.service ? `Service ${library.service.version} at ${library.service.origin}` : 'Connecting')}>
        <i></i>{library.error ? 'Offline' : 'Ready'}
      </span>
    </div>
  </nav>
  <main id="main" tabindex="-1">
    {#if library.error}
      <div class="banner bad" role="alert">The DataKiln service is not answering ({library.error}). Start it with <code>bun run start</code>, then reload.</div>
    {:else if library.mismatch}
      <div class="banner" role="alert">This page and the running service were built from different primitive registries. Rebuild the workbench with <code>bun run build</code> and restart the service.</div>
    {/if}
    {@render children()}
  </main>
</div>

<style>
  .skip {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 200;
    padding: 8px 12px;
    border-radius: var(--r-2);
    background: var(--ember);
    color: var(--on-ember);
    translate: 0 -200%;
  }
  .skip:focus {
    translate: 0;
  }
  .shell {
    display: grid;
    grid-template-columns: var(--rail) minmax(0, 1fr);
    height: 100vh;
  }
  .rail {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--s-4);
    padding: var(--s-3) 0 var(--s-3);
    border-right: 1px solid var(--line);
    background:
      radial-gradient(120px 220px at 50% 104%, var(--ember-soft), transparent 70%),
      var(--bg-1);
  }
  .brand {
    display: grid;
    place-items: center;
    height: 44px;
  }
  .brand svg {
    transition: filter var(--base) var(--ease);
  }
  .brand:hover svg {
    filter: drop-shadow(0 0 8px var(--ember));
  }
  ul {
    flex: 1;
    display: grid;
    align-content: start;
    gap: 2px;
    margin: 0;
    padding: 0 6px;
    list-style: none;
  }
  li a,
  .foot button {
    position: relative;
    display: grid;
    justify-items: center;
    gap: 4px;
    width: 100%;
    padding: 9px 2px 7px;
    border: 0;
    border-radius: var(--r-2);
    background: none;
    color: var(--ink-3);
    font: 500 0.625rem / 1 var(--font-mono);
    letter-spacing: 0.06em;
    text-decoration: none;
    text-transform: uppercase;
    transition:
      color var(--fast) var(--ease),
      background-color var(--fast) var(--ease);
  }
  li a:hover,
  .foot button:hover {
    color: var(--ink);
    background: var(--bg-2);
  }
  li a.active {
    color: var(--ember);
    background: var(--ember-soft);
  }
  li a.active::before {
    content: '';
    position: absolute;
    left: -6px;
    top: 9px;
    bottom: 9px;
    width: 3px;
    border-radius: 0 3px 3px 0;
    background: var(--ember);
  }
  .foot {
    display: grid;
    gap: 2px;
    padding: 0 6px;
  }
  .service {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding-top: 8px;
    font: 500 0.625rem / 1 var(--font-mono);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  .service i {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ok);
    box-shadow: 0 0 8px var(--ok);
  }
  .service.down i {
    background: var(--bad);
    box-shadow: none;
  }
  main {
    min-width: 0;
    height: 100vh;
    overflow: auto;
    outline: none;
  }
  .banner {
    padding: 10px var(--s-5);
    border-bottom: 1px solid var(--warn);
    background: color-mix(in oklch, var(--warn) 12%, var(--bg-0));
    color: var(--ink);
  }
  .banner.bad {
    border-color: var(--bad);
    background: color-mix(in oklch, var(--bad) 12%, var(--bg-0));
  }
  @media (max-width: 720px) {
    .shell {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr) auto;
    }
    .rail {
      grid-row: 2;
      flex-direction: row;
      align-items: center;
      padding: 4px 6px;
      border-right: 0;
      border-top: 1px solid var(--line);
      gap: 0;
    }
    .brand,
    .foot .service,
    .foot button span {
      display: none;
    }
    .rail {
      min-width: 0;
      overflow: hidden;
    }
    ul {
      display: flex;
      min-width: 0;
      padding: 0;
    }
    ul li {
      flex: 1 1 0;
      min-width: 0;
    }
    li a {
      padding: 8px 0 6px;
      overflow: hidden;
      font-size: 0.5625rem;
      letter-spacing: 0;
    }
    .foot .palette {
      display: none;
    }
    li a.active::before {
      display: none;
    }
    .foot {
      display: flex;
      padding: 0;
    }
    .foot button {
      width: 44px;
      min-height: 44px;
    }
    main {
      height: auto;
      min-height: 0;
    }
  }
  @media print {
    .shell {
      display: block;
      height: auto;
    }
    main {
      height: auto;
      overflow: visible;
    }
  }
</style>
