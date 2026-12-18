<script lang="ts">
  let { checked = $bindable(false), label, id, onchange, disabled = false, caption = false }: { checked?: boolean; label?: string; id?: string; onchange?: (value: boolean) => void; disabled?: boolean; caption?: boolean } = $props();
</script>

<button
  {id}
  type="button"
  role="switch"
  class="switch"
  aria-checked={checked}
  aria-label={label}
  {disabled}
  onclick={() => {
    checked = !checked;
    onchange?.(checked);
  }}
>
  <span class="knob"></span>
  {#if caption && label}<span class="caption" aria-hidden="true">{label}</span>{/if}
  <span class="state" aria-hidden="true">{checked ? 'Yes' : 'No'}</span>
</button>

<style>
  .switch {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink-2);
  }
  .knob {
    position: relative;
    flex: none;
    width: 34px;
    height: 20px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-pill);
    background: var(--bg-0);
    transition:
      background-color var(--fast) var(--ease),
      border-color var(--fast) var(--ease);
  }
  .knob::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--ink-3);
    transition:
      translate var(--fast) var(--ease),
      background-color var(--fast) var(--ease);
  }
  .switch[aria-checked='true'] .knob {
    background: var(--ember-soft);
    border-color: var(--ember);
  }
  .switch[aria-checked='true'] .knob::after {
    translate: 14px 0;
    background: var(--ember);
  }
  .switch:hover .knob {
    border-color: var(--ink-2);
  }
  .state {
    font: 500 var(--text-sm) / 1 var(--font-mono);
    min-width: 2.2em;
    text-align: left;
  }
  .caption {
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--ink);
    text-align: left;
  }
  .caption + .state {
    color: var(--ink-3);
  }
  .switch:disabled {
    opacity: 0.5;
  }
</style>
