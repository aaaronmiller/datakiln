<script lang="ts">
  /** Fields that belong to the workflow as a whole: its name, the inputs it asks for and its run settings. */
  import Plus from '@lucide/svelte/icons/plus';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { KINDS, KIND_LABEL, type InputSource, type Kind } from '@datakiln/schema';
  import { onMount } from 'svelte';
  import { api } from '#lib/api.ts';
  import type { Editor } from '#lib/assembler/editor.svelte.ts';
  import Button from '#lib/components/atoms/Button.svelte';
  import Switch from '#lib/components/atoms/Switch.svelte';
  import Field from '#lib/components/molecules/Field.svelte';
  import { library } from '#lib/state/library.svelte.ts';

  let { editor }: { editor: Editor } = $props();

  let sessions = $state<string[]>([]);
  let opened = $state<number | null>(null);

  onMount(() => {
    void api
      .sessions()
      .then((list) => (sessions = list.map((s) => s.name)))
      .catch(() => undefined);
  });

  const SOURCES: { value: InputSource | ''; label: string }[] = [
    { value: '', label: 'Nothing (typed by the operator)' },
    { value: 'url', label: 'The address of the current tab' },
    { value: 'selection', label: 'The text selected on the page' },
    { value: 'clipboard', label: 'The clipboard' },
    { value: 'title', label: 'The title of the current tab' },
  ];

  const number = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text));
</script>

<div class="panel-body">
  <header>
    <p class="eyebrow">Workflow</p>
    <h2>{editor.doc.name || 'Untitled'}</h2>
    <p class="dim mono">{editor.doc.id} · revision {editor.doc.revision}</p>
  </header>

  <section>
    <Field label="Name" for="wf-name">
      <input id="wf-name" class="input" type="text" value={editor.doc.name} oninput={(e) => editor.patchMeta({ name: e.currentTarget.value })} />
    </Field>
    <Field label="Description" for="wf-description" help="Shown in the workflow list and in the browser extension.">
      <textarea id="wf-description" class="input" rows="3" value={editor.doc.description} oninput={(e) => editor.patchMeta({ description: e.currentTarget.value })}></textarea>
    </Field>
    <Field label="Tags" for="wf-tags" help="Separate with commas.">
      <input
        id="wf-tags"
        class="input"
        type="text"
        value={editor.doc.tags.join(', ')}
        onchange={(e) =>
          editor.patchMeta({
            tags: e.currentTarget.value
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
          })}
      />
    </Field>
  </section>

  <section>
    <div class="section-head">
      <h3>Inputs</h3>
      <Button
        size="sm"
        onclick={() => {
          editor.addInput();
          opened = editor.doc.inputs.length - 1;
        }}><Plus size={14} />Add input</Button
      >
    </div>
    <p class="dim small">Asked for when a run starts. Steps read them as <code>{'{{inputs.name}}'}</code>.</p>

    {#if editor.doc.inputs.length === 0}
      <p class="none">This workflow asks for nothing.</p>
    {/if}

    <ul class="inputs">
      {#each editor.doc.inputs as input, i (i)}
        <li>
          <details open={opened === i} ontoggle={(e) => (opened = e.currentTarget.open ? i : opened === i ? null : opened)} data-input={input.name}>
            <summary>
              <span class="mono">{input.name}</span>
              <span class="dim">{KIND_LABEL[input.kind]}{input.required ? ', required' : ''}</span>
            </summary>
            <div class="input-form">
              <Field label="Identifier" for="in-{i}-name" help="Lower-case letters, digits and underscores." error={editor.issues.find((x) => x.path.startsWith(`inputs[${i}]`) && x.severity === 'error')?.message}>
                <input id="in-{i}-name" class="input mono" type="text" value={input.name} onchange={(e) => editor.patchInput(i, { name: e.currentTarget.value.trim() })} spellcheck="false" />
              </Field>
              <Field label="Label" for="in-{i}-label">
                <input id="in-{i}-label" class="input" type="text" value={input.label} oninput={(e) => editor.patchInput(i, { label: e.currentTarget.value })} />
              </Field>
              <Field label="Kind" for="in-{i}-kind">
                <select id="in-{i}-kind" class="input" value={input.kind} onchange={(e) => editor.patchInput(i, { kind: e.currentTarget.value as Kind })}>
                  {#each KINDS.filter((k) => k !== 'artifact') as kind (kind)}<option value={kind}>{KIND_LABEL[kind]}</option>{/each}
                </select>
              </Field>
              <Field label="Default" for="in-{i}-default" help="Used when the run gives no value.">
                <input id="in-{i}-default" class="input" type="text" value={input.default === undefined ? '' : String(input.default)} oninput={(e) => editor.patchInput(i, { default: e.currentTarget.value })} />
              </Field>
              <Field label="Choices" for="in-{i}-options" help="One per line. When present the run dialog offers a list.">
                <textarea
                  id="in-{i}-options"
                  class="input mono"
                  rows="3"
                  value={(input.options ?? []).join('\n')}
                  onchange={(e) =>
                    editor.patchInput(i, {
                      options: e.currentTarget.value
                        .split('\n')
                        .map((t) => t.trim())
                        .filter(Boolean),
                    })}
                ></textarea>
              </Field>
              <Field label="Help text" for="in-{i}-description">
                <input id="in-{i}-description" class="input" type="text" value={input.description ?? ''} oninput={(e) => editor.patchInput(i, { description: e.currentTarget.value })} />
              </Field>
              <Field label="The browser extension fills this with" for="in-{i}-source">
                <select id="in-{i}-source" class="input" value={input.source ?? ''} onchange={(e) => editor.patchInput(i, { source: (e.currentTarget.value || undefined) as InputSource | undefined })}>
                  {#each SOURCES as source (source.value)}<option value={source.value}>{source.label}</option>{/each}
                </select>
              </Field>
              <div class="switches">
                <Switch checked={input.required === true} label="Required" caption onchange={(v) => editor.patchInput(i, { required: v })} />
                <Switch checked={input.multiline === true} label="Several lines" caption onchange={(v) => editor.patchInput(i, { multiline: v })} />
              </div>
              <Button size="sm" variant="danger" onclick={() => editor.removeInput(i)}><Trash2 size={14} />Remove input</Button>
            </div>
          </details>
        </li>
      {/each}
    </ul>
  </section>

  <section>
    <h3>Run settings</h3>
    <Field label="Selector profile" for="wf-profile" help="Which set of addresses and selectors page steps use. A run can choose another.">
      <select id="wf-profile" class="input" value={editor.doc.settings.profile ?? ''} onchange={(e) => editor.patchSettings({ profile: e.currentTarget.value })}>
        <option value="">Service default</option>
        {#each library.profiles as profile (profile.id)}<option value={profile.id}>{profile.name}</option>{/each}
      </select>
    </Field>
    <Field label="Browser session" for="wf-session" help="A named session keeps its sign-ins between runs. Leave empty for a fresh one each time.">
      <input id="wf-session" class="input mono" type="text" list="wf-sessions" value={editor.doc.settings.session ?? ''} onchange={(e) => editor.patchSettings({ session: e.currentTarget.value.trim() })} spellcheck="false" />
      <datalist id="wf-sessions">{#each sessions as name (name)}<option value={name}></option>{/each}</datalist>
    </Field>
    <div class="pair">
      <Field label="Step time limit (ms)" for="wf-timeout" help="For steps that set none.">
        <input id="wf-timeout" class="input" type="number" min="0" step="1000" placeholder="30000" value={editor.doc.settings.default_timeout_ms ?? ''} onchange={(e) => editor.patchSettings({ default_timeout_ms: number(e.currentTarget.value) })} />
      </Field>
      <Field label="Pause after page steps (ms)" for="wf-delay">
        <input id="wf-delay" class="input" type="number" min="0" step="100" placeholder="0" value={editor.doc.settings.step_delay_ms ?? ''} onchange={(e) => editor.patchSettings({ step_delay_ms: number(e.currentTarget.value) })} />
      </Field>
    </div>
  </section>
</div>

<style>
  .panel-body {
    display: grid;
    gap: var(--s-5);
    padding: var(--s-4);
  }
  header {
    display: grid;
    gap: 4px;
  }
  h2 {
    font-size: var(--text-xl);
  }
  section {
    display: grid;
    gap: var(--s-3);
  }
  h3 {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .small {
    font-size: var(--text-sm);
  }
  .none {
    color: var(--ink-3);
    font-size: var(--text-sm);
  }
  .inputs {
    display: grid;
    gap: var(--s-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  details {
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    background: var(--bg-0);
  }
  summary {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-3);
    padding: 9px 12px;
    cursor: pointer;
    font-size: var(--text-sm);
  }
  details[open] summary {
    border-bottom: 1px solid var(--line);
  }
  .input-form {
    display: grid;
    gap: var(--s-3);
    padding: var(--s-3);
  }
  .switches {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-4);
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s-3);
    align-items: start;
  }
</style>
