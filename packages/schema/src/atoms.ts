/**
 * The atom registry: the single list of primitives.
 *
 * The assembler draws its catalogue and inspector forms from this list, the
 * validator checks documents against it, and the executor's handler table is
 * typed against it, so a primitive cannot exist in one place and not another.
 * No entry is specific to a site: sites live in the selector registry.
 */
import { type FieldDef, type ResolveParams, field } from './fields.ts';
import type { Kind, Port } from './kinds.ts';
import { canonicalJson, fnv1a } from './text.ts';

export const FAMILIES = ['page', 'data', 'flow', 'ai', 'io'] as const;
export type Family = (typeof FAMILIES)[number];

export const FAMILY_LABEL: Record<Family, string> = {
  page: 'Page',
  data: 'Data',
  flow: 'Flow',
  ai: 'Model',
  io: 'Output',
};

export const FAMILY_SUMMARY: Record<Family, string> = {
  page: 'Act on the live page: open, click, type, wait, read.',
  data: 'Shape values between steps: match, tidy, split, join.',
  flow: 'Decide what runs: branch, repeat, pause, stop.',
  ai: 'Call a language model through its interface.',
  io: 'Leave the workbench: files, web requests, log lines.',
};

export type Capability = 'browser' | 'clipboard' | 'network' | 'model' | 'files' | 'control';

export interface AtomSpec<Id extends string = string, P = Readonly<Record<string, FieldDef>>, O extends readonly Port[] = readonly Port[]> {
  readonly id: Id;
  readonly version: number;
  readonly family: Family;
  /** Two-letter symbol shown on the element tile. */
  readonly symbol: string;
  /** Position in the periodic table. */
  readonly number: number;
  readonly title: string;
  readonly summary: string;
  readonly capabilities: readonly Capability[];
  readonly params: P;
  readonly inputs: readonly Port[];
  readonly outputs: O;
  /** The parameter shown on a node card as its one-line summary. */
  readonly primary?: string;
  /** Step time limit when the node sets none. 0 means no limit. */
  readonly default_timeout_ms?: number;
}

const atom = <const Id extends string, const P extends Readonly<Record<string, FieldDef<any, boolean>>>, const O extends readonly Port[]>(
  spec: AtomSpec<Id, P, O>,
): AtomSpec<Id, P, O> => spec;

const IN_ANY: readonly Port[] = [{ name: 'in', kind: 'any', description: 'Runs after the connected step and receives its value.' }];
const inOf = (kind: Kind, description: string): readonly Port[] => [{ name: 'in', kind, description }];

const TARGET_HELP = 'A selector key such as @site.key, or a selector written out. Separate alternatives with ||.';
const optional = field.boolean('Continue if not found', {
  default: false,
  help: 'When on, a missing element does not fail the step; the step reports found = false.',
  advanced: true,
});
const FROM_INPUT = '{{input}}';

export const ATOM_LIST = [
  // ───────────────────────────── page ─────────────────────────────
  atom({
    id: 'page.goto',
    version: 1,
    family: 'page',
    symbol: 'Go',
    number: 1,
    title: 'Open address',
    summary: 'Load an address in the run\u2019s page and wait for it to settle.',
    capabilities: ['browser', 'network'],
    primary: 'url',
    params: {
      url: field.string('Address', { required: true, placeholder: 'https://example.com or {{inputs.url}}', help: 'The address to open. Addresses under a registered site follow the active selector profile.' }),
      wait_until: field.oneOf('Wait until', ['load', 'domcontentloaded', 'networkidle', 'commit'], { default: 'load', advanced: true }),
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'url', kind: 'url', description: 'The address after any redirects.' },
      { name: 'title', kind: 'text', description: 'The page title.' },
      { name: 'status', kind: 'number', description: 'The response status.' },
    ],
  }),
  atom({
    id: 'page.click',
    version: 1,
    family: 'page',
    symbol: 'Ck',
    number: 2,
    title: 'Click',
    summary: 'Click an element.',
    capabilities: ['browser'],
    primary: 'target',
    params: {
      target: field.target('Element', { required: true, help: TARGET_HELP }),
      button: field.oneOf('Button', ['left', 'right', 'middle'], { default: 'left', advanced: true }),
      click_count: field.number('Clicks', { default: 1, min: 1, max: 3, advanced: true }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'out', kind: 'any', description: 'The incoming value, passed through.' },
      { name: 'found', kind: 'boolean', description: 'Whether the element was found and clicked.' },
    ],
  }),
  atom({
    id: 'page.fill',
    version: 1,
    family: 'page',
    symbol: 'Fi',
    number: 3,
    title: 'Fill',
    summary: 'Put text into a field or an editable region.',
    capabilities: ['browser'],
    primary: 'target',
    params: {
      target: field.target('Element', { required: true, help: TARGET_HELP }),
      value: field.text('Text', { default: FROM_INPUT, help: 'The text to enter. Defaults to the incoming value.' }),
      mode: field.oneOf('Method', ['fill', 'type', 'append'], {
        default: 'fill',
        help: 'fill replaces the content at once; type presses keys one by one; append adds to what is there.',
      }),
      delay_ms: field.number('Delay between keys (ms)', { default: 0, min: 0, max: 1000, advanced: true }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'out', kind: 'any', description: 'The incoming value, passed through.' },
      { name: 'found', kind: 'boolean', description: 'Whether the element was found and filled.' },
    ],
  }),
  atom({
    id: 'page.press',
    version: 1,
    family: 'page',
    symbol: 'Pr',
    number: 4,
    title: 'Press key',
    summary: 'Press a key or key combination, on an element or on the page.',
    capabilities: ['browser'],
    primary: 'key',
    params: {
      key: field.string('Key', { required: true, placeholder: 'Enter, Escape, Control+A', help: 'A key name or a combination joined with +.' }),
      target: field.target('Element', { help: `Leave empty to press on whatever has focus. ${TARGET_HELP}` }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'out', kind: 'any', description: 'The incoming value, passed through.' },
      { name: 'found', kind: 'boolean', description: 'Whether the element was found.' },
    ],
  }),
  atom({
    id: 'page.wait_for',
    version: 1,
    family: 'page',
    symbol: 'Wt',
    number: 5,
    title: 'Wait for',
    summary: 'Wait until an element reaches a state.',
    capabilities: ['browser'],
    primary: 'target',
    params: {
      target: field.target('Element', { required: true, help: TARGET_HELP }),
      state: field.oneOf('State', ['visible', 'hidden', 'attached', 'detached', 'enabled', 'stable'], {
        default: 'visible',
        help: 'stable waits until the element\u2019s text has stopped changing, which suits answers that arrive gradually.',
      }),
      stable_ms: field.number('Quiet time for stable (ms)', { default: 1500, min: 100, max: 60000, advanced: true }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'out', kind: 'any', description: 'The incoming value, passed through.' },
      { name: 'found', kind: 'boolean', description: 'Whether the state was reached.' },
      { name: 'elapsed_ms', kind: 'number', description: 'How long the wait took.' },
    ],
  }),
  atom({
    id: 'page.extract',
    version: 1,
    family: 'page',
    symbol: 'Ex',
    number: 6,
    title: 'Extract',
    summary: 'Read text, markup, Markdown, an attribute or a field value from the page.',
    capabilities: ['browser'],
    primary: 'target',
    params: {
      target: field.target('Element', { required: true, help: TARGET_HELP }),
      what: field.oneOf('Read', ['text', 'html', 'markdown', 'attribute', 'value'], { default: 'text' }),
      attribute: field.string('Attribute name', { placeholder: 'href', help: 'Used when Read is attribute.' }),
      all: field.boolean('Every match', { default: false, help: 'Read every matching element instead of the first.' }),
      separator: field.string('Separator', { default: '\n', help: 'Placed between matches in the text output when Every match is on.', advanced: true }),
      trim: field.boolean('Trim', { default: true, advanced: true }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'value', kind: 'text', description: 'What was read, as one text.' },
      { name: 'items', kind: 'list', description: 'What was read, one entry per matching element.' },
      { name: 'count', kind: 'number', description: 'How many elements matched.' },
    ],
  }),
  atom({
    id: 'page.copy',
    version: 1,
    family: 'page',
    symbol: 'Cp',
    number: 7,
    title: 'Copy via control',
    summary: 'Click a copy control on the page and capture what it places on the clipboard.',
    capabilities: ['browser', 'clipboard'],
    primary: 'target',
    params: {
      target: field.target('Copy control', { required: true, help: TARGET_HELP }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'value', kind: 'text', description: 'The copied text.' },
      { name: 'found', kind: 'boolean', description: 'Whether the control was found.' },
    ],
  }),
  atom({
    id: 'page.select',
    version: 1,
    family: 'page',
    symbol: 'Se',
    number: 8,
    title: 'Choose option',
    summary: 'Choose an option in a drop-down list.',
    capabilities: ['browser'],
    primary: 'option',
    params: {
      target: field.target('List', { required: true, help: TARGET_HELP }),
      option: field.string('Option', { required: true }),
      by: field.oneOf('Match by', ['label', 'value', 'index'], { default: 'label' }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'out', kind: 'any', description: 'The incoming value, passed through.' },
      { name: 'selected', kind: 'text', description: 'The value of the chosen option.' },
    ],
  }),
  atom({
    id: 'page.hover',
    version: 1,
    family: 'page',
    symbol: 'Hv',
    number: 9,
    title: 'Hover',
    summary: 'Move the pointer over an element.',
    capabilities: ['browser'],
    primary: 'target',
    params: { target: field.target('Element', { required: true, help: TARGET_HELP }), optional },
    inputs: IN_ANY,
    outputs: [
      { name: 'out', kind: 'any', description: 'The incoming value, passed through.' },
      { name: 'found', kind: 'boolean', description: 'Whether the element was found.' },
    ],
  }),
  atom({
    id: 'page.scroll',
    version: 1,
    family: 'page',
    symbol: 'Sc',
    number: 10,
    title: 'Scroll',
    summary: 'Scroll the page to an element, to an edge, or by a distance.',
    capabilities: ['browser'],
    primary: 'to',
    params: {
      to: field.oneOf('Scroll to', ['element', 'top', 'bottom', 'by'], { default: 'element' }),
      target: field.target('Element', { help: `Used when Scroll to is element. ${TARGET_HELP}` }),
      pixels: field.number('Distance (px)', { default: 600, min: -100000, max: 100000, help: 'Used when Scroll to is by.' }),
      optional,
    },
    inputs: IN_ANY,
    outputs: [{ name: 'out', kind: 'any', description: 'The incoming value, passed through.' }],
  }),
  atom({
    id: 'page.upload',
    version: 1,
    family: 'page',
    symbol: 'Up',
    number: 11,
    title: 'Attach file',
    summary: 'Attach a file to a file field.',
    capabilities: ['browser', 'files'],
    primary: 'path',
    params: {
      target: field.target('File field', { required: true, help: TARGET_HELP }),
      path: field.string('File', { required: true, help: 'A file in the uploads folder, or the path output of an earlier export step.' }),
    },
    inputs: IN_ANY,
    outputs: [{ name: 'out', kind: 'any', description: 'The incoming value, passed through.' }],
  }),
  atom({
    id: 'page.screenshot',
    version: 1,
    family: 'page',
    symbol: 'Sh',
    number: 12,
    title: 'Capture image',
    summary: 'Save an image of the page or of one element as an artifact.',
    capabilities: ['browser', 'files'],
    primary: 'name',
    params: {
      name: field.string('File name', { default: 'capture' }),
      target: field.target('Element', { help: `Leave empty to capture the page. ${TARGET_HELP}` }),
      full_page: field.boolean('Whole page', { default: false }),
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'artifact', kind: 'artifact', description: 'The saved image.' },
      { name: 'path', kind: 'text', description: 'Where the image was saved.' },
    ],
  }),
  atom({
    id: 'page.assert',
    version: 1,
    family: 'page',
    symbol: 'As',
    number: 13,
    title: 'Assert',
    summary: 'Fail the run unless an element is in the expected state.',
    capabilities: ['browser'],
    primary: 'target',
    params: {
      target: field.target('Element', { required: true, help: TARGET_HELP }),
      state: field.oneOf('Expect', ['visible', 'hidden', 'enabled', 'disabled', 'contains_text', 'count_at_least'], { default: 'visible' }),
      expected: field.string('Expected value', { help: 'The text for contains_text, or the number for count_at_least.' }),
      message: field.string('Failure message', { advanced: true }),
    },
    inputs: IN_ANY,
    outputs: [{ name: 'out', kind: 'any', description: 'The incoming value, passed through.' }],
  }),

  // ───────────────────────────── data ─────────────────────────────
  atom({
    id: 'data.value',
    version: 1,
    family: 'data',
    symbol: 'Va',
    number: 14,
    title: 'Value',
    summary: 'Provide a fixed value: text, a number, a list or a structured value.',
    capabilities: [],
    primary: 'value',
    params: { value: field.json('Value', { required: true, help: 'Text, or JSON for lists and structured values.' }) },
    inputs: IN_ANY,
    outputs: [{ name: 'value', kind: 'any', description: 'The value.' }],
  }),
  atom({
    id: 'data.template',
    version: 1,
    family: 'data',
    symbol: 'Tp',
    number: 15,
    title: 'Template',
    summary: 'Compose text from fixed wording and values from earlier steps.',
    capabilities: [],
    primary: 'template',
    params: { template: field.template('Template', { required: true, placeholder: 'Summarise this:\n\n{{input}}' }) },
    inputs: IN_ANY,
    outputs: [{ name: 'value', kind: 'text', description: 'The composed text.' }],
  }),
  atom({
    id: 'data.regex',
    version: 1,
    family: 'data',
    symbol: 'Rx',
    number: 16,
    title: 'Match pattern',
    summary: 'Find a pattern in text and return the match, every match, or whether it matched.',
    capabilities: [],
    primary: 'pattern',
    params: {
      text: field.text('Text', { default: FROM_INPUT }),
      pattern: field.string('Pattern', { required: true, placeholder: 'v=([\\w-]{11})', help: 'A regular expression.' }),
      flags: field.string('Flags', { default: '', placeholder: 'i', advanced: true }),
      group: field.number('Capture group', { default: 0, min: 0, max: 99, help: '0 returns the whole match.' }),
    },
    inputs: inOf('text', 'The text to search.'),
    outputs: [
      { name: 'value', kind: 'text', description: 'The first match, or empty text.' },
      { name: 'items', kind: 'list', description: 'Every match.' },
      { name: 'matched', kind: 'boolean', description: 'Whether the pattern matched.' },
    ],
  }),
  atom({
    id: 'data.replace',
    version: 1,
    family: 'data',
    symbol: 'Rp',
    number: 17,
    title: 'Replace',
    summary: 'Replace wording or a pattern in text.',
    capabilities: [],
    primary: 'find',
    params: {
      text: field.text('Text', { default: FROM_INPUT }),
      find: field.string('Find', { required: true }),
      replace_with: field.string('Replace with', { default: '' }),
      regex: field.boolean('Find is a pattern', { default: false }),
      flags: field.string('Flags', { default: 'g', advanced: true }),
    },
    inputs: inOf('text', 'The text to change.'),
    outputs: [{ name: 'value', kind: 'text', description: 'The changed text.' }],
  }),
  atom({
    id: 'data.clean',
    version: 1,
    family: 'data',
    symbol: 'Cl',
    number: 18,
    title: 'Tidy text',
    summary: 'Trim, collapse spacing, strip markup or time stamps, drop repeated lines, shorten.',
    capabilities: [],
    primary: 'text',
    params: {
      text: field.text('Text', { default: FROM_INPUT }),
      trim: field.boolean('Trim ends', { default: true }),
      collapse_whitespace: field.boolean('Collapse spacing', { default: true }),
      strip_html: field.boolean('Strip markup', { default: false }),
      strip_timestamps: field.boolean('Strip time stamps', { default: false, help: 'Removes markers such as 0:42 or [01:02:03].' }),
      dedupe_lines: field.boolean('Drop repeated lines', { default: false }),
      max_chars: field.number('Maximum length', { default: 0, min: 0, help: '0 keeps everything.' }),
    },
    inputs: inOf('text', 'The text to tidy.'),
    outputs: [{ name: 'value', kind: 'text', description: 'The tidied text.' }],
  }),
  atom({
    id: 'data.split',
    version: 1,
    family: 'data',
    symbol: 'Sp',
    number: 19,
    title: 'Split',
    summary: 'Split text into a list.',
    capabilities: [],
    primary: 'separator',
    params: {
      text: field.text('Text', { default: FROM_INPUT }),
      separator: field.string('Separator', { default: '\n' }),
      regex: field.boolean('Separator is a pattern', { default: false }),
      trim_items: field.boolean('Trim items', { default: true, advanced: true }),
      drop_empty: field.boolean('Drop empty items', { default: true, advanced: true }),
      limit: field.number('Keep at most', { default: 0, min: 0, help: '0 keeps every item.' }),
    },
    inputs: inOf('text', 'The text to split.'),
    outputs: [
      { name: 'items', kind: 'list', description: 'The pieces.' },
      { name: 'count', kind: 'number', description: 'How many pieces.' },
    ],
  }),
  atom({
    id: 'data.join',
    version: 1,
    family: 'data',
    symbol: 'Jn',
    number: 20,
    title: 'Join',
    summary: 'Join a list into one text.',
    capabilities: [],
    primary: 'separator',
    params: {
      items: field.json('List', { default: FROM_INPUT }),
      separator: field.string('Separator', { default: '\n' }),
      item_template: field.template('Item template', {
        default: '',
        deferred: true,
        locals: ['item', 'index'],
        placeholder: '{{index + 1}}. {{item}}',
        help: 'Optional. Shapes each entry before joining. Use {{item}} and {{index}}.',
      }),
    },
    inputs: inOf('list', 'The list to join.'),
    outputs: [{ name: 'value', kind: 'text', description: 'The joined text.' }],
  }),
  atom({
    id: 'data.parse_json',
    version: 1,
    family: 'data',
    symbol: 'Pj',
    number: 21,
    title: 'Parse structured text',
    summary: 'Turn JSON text into a structured value.',
    capabilities: [],
    primary: 'text',
    params: {
      text: field.text('Text', { default: FROM_INPUT }),
      lenient: field.boolean('Find JSON inside other text', { default: true, help: 'Accepts JSON wrapped in prose or a code fence.' }),
    },
    inputs: inOf('text', 'The text to parse.'),
    outputs: [{ name: 'value', kind: 'json', description: 'The structured value.' }],
  }),
  atom({
    id: 'data.to_text',
    version: 1,
    family: 'data',
    symbol: 'Tt',
    number: 22,
    title: 'To text',
    summary: 'Turn any value into text.',
    capabilities: [],
    primary: 'format',
    params: {
      value: field.json('Value', { default: FROM_INPUT }),
      format: field.oneOf('Format', ['auto', 'json', 'lines'], { default: 'auto' }),
    },
    inputs: IN_ANY,
    outputs: [{ name: 'value', kind: 'text', description: 'The text.' }],
  }),
  atom({
    id: 'data.eval',
    version: 1,
    family: 'data',
    symbol: 'Ev',
    number: 23,
    title: 'Compute',
    summary: 'Compute a value with an expression.',
    capabilities: [],
    primary: 'expression',
    params: {
      expression: field.expression('Expression', { required: true, placeholder: 'input.length > 0 ? input[0] : "none"' }),
    },
    inputs: IN_ANY,
    outputs: [{ name: 'value', kind: 'any', description: 'The result.' }],
  }),
  atom({
    id: 'data.filter',
    version: 1,
    family: 'data',
    symbol: 'Ft',
    number: 24,
    title: 'Filter list',
    summary: 'Keep the list entries for which a condition holds.',
    capabilities: [],
    primary: 'where',
    params: {
      items: field.json('List', { default: FROM_INPUT }),
      where: field.expression('Keep where', { required: true, locals: ['item', 'index'], placeholder: 'item.length > 20' }),
      limit: field.number('Keep at most', { default: 0, min: 0, help: '0 keeps every match.' }),
    },
    inputs: inOf('list', 'The list to filter.'),
    outputs: [
      { name: 'items', kind: 'list', description: 'The entries kept.' },
      { name: 'count', kind: 'number', description: 'How many were kept.' },
    ],
  }),
  atom({
    id: 'data.merge',
    version: 1,
    family: 'data',
    symbol: 'Mg',
    number: 25,
    title: 'Merge',
    summary: 'Gather the values of every incoming wire into one value.',
    capabilities: [],
    primary: 'mode',
    params: {
      mode: field.oneOf('Combine as', ['list', 'text', 'object'], {
        default: 'list',
        help: 'list keeps each value as an entry; text joins them; object keys each value by the step it came from.',
      }),
      separator: field.string('Separator for text', { default: '\n\n' }),
    },
    inputs: [{ name: 'in', kind: 'any', multiple: true, description: 'Every incoming wire is gathered, in wire order.' }],
    outputs: [{ name: 'value', kind: 'any', description: 'The combined value.' }],
  }),
  atom({
    id: 'data.html_to_markdown',
    version: 1,
    family: 'data',
    symbol: 'Md',
    number: 26,
    title: 'Markup to Markdown',
    summary: 'Convert page markup to Markdown.',
    capabilities: [],
    primary: 'html',
    params: { html: field.text('Markup', { default: FROM_INPUT }) },
    inputs: inOf('text', 'The markup to convert.'),
    outputs: [{ name: 'value', kind: 'markdown', description: 'The Markdown.' }],
  }),

  // ───────────────────────────── flow ─────────────────────────────
  atom({
    id: 'flow.if',
    version: 1,
    family: 'flow',
    symbol: 'If',
    number: 27,
    title: 'Branch',
    summary: 'Send the incoming value down one of two wires, depending on a condition.',
    capabilities: ['control'],
    primary: 'condition',
    params: { condition: field.expression('Condition', { required: true, placeholder: 'input.length > 0' }) },
    inputs: IN_ANY,
    outputs: [
      { name: 'true', kind: 'any', description: 'Carries the incoming value when the condition holds.' },
      { name: 'false', kind: 'any', description: 'Carries the incoming value when it does not.' },
    ],
  }),
  atom({
    id: 'flow.each',
    version: 1,
    family: 'flow',
    symbol: 'Ea',
    number: 28,
    title: 'Repeat',
    summary: 'Run a molecule once for every entry in a list and collect the results.',
    capabilities: ['control'],
    primary: 'molecule',
    default_timeout_ms: 0,
    params: {
      items: field.json('List', { default: FROM_INPUT }),
      molecule: field.molecule('Molecule', { required: true, help: 'The saved sequence to run for each entry. The entry arrives as its input.' }),
      bindings: field.bindings('Molecule parameters', { default: {}, locals: ['item', 'index'], help: 'Use {{item}} and {{index}} to pass the current entry.' }),
      max_items: field.number('Maximum entries', { default: 0, min: 0, help: '0 runs every entry.' }),
      on_item_error: field.oneOf('If an entry fails', ['fail', 'skip'], { default: 'fail', advanced: true }),
    },
    inputs: inOf('list', 'The list to repeat over.'),
    outputs: [
      { name: 'items', kind: 'list', description: 'The molecule\u2019s result for each entry, in order.' },
      { name: 'count', kind: 'number', description: 'How many entries ran.' },
    ],
  }),
  atom({
    id: 'flow.delay',
    version: 1,
    family: 'flow',
    symbol: 'Dl',
    number: 29,
    title: 'Pause',
    summary: 'Wait a fixed time.',
    capabilities: ['control'],
    primary: 'ms',
    default_timeout_ms: 0,
    params: { ms: field.number('Duration (ms)', { required: true, default: 1000, min: 0, max: 3_600_000 }) },
    inputs: IN_ANY,
    outputs: [{ name: 'out', kind: 'any', description: 'The incoming value, passed through.' }],
  }),
  atom({
    id: 'flow.fail',
    version: 1,
    family: 'flow',
    symbol: 'Fl',
    number: 30,
    title: 'Stop with error',
    summary: 'End the run as failed, with a message.',
    capabilities: ['control'],
    primary: 'message',
    params: { message: field.string('Message', { required: true, default: 'Stopped by the workflow.' }) },
    inputs: IN_ANY,
    outputs: [],
  }),

  // ───────────────────────────── ai ─────────────────────────────
  atom({
    id: 'ai.generate',
    version: 1,
    family: 'ai',
    symbol: 'Ai',
    number: 31,
    title: 'Ask model',
    summary: 'Send a prompt to a language model through its interface and return the answer.',
    capabilities: ['model', 'network'],
    primary: 'prompt',
    default_timeout_ms: 180_000,
    params: {
      provider: field.oneOf('Provider', ['gemini', 'anthropic', 'openai_compatible', 'practice'], {
        default: 'gemini',
        help: 'practice is the built-in practice model, which needs no key. Keys for the others are read from the environment.',
      }),
      model: field.string('Model', { default: '', help: 'Leave empty for the provider\u2019s default.' }),
      prompt: field.template('Prompt', { required: true, default: FROM_INPUT }),
      system: field.text('Instructions', { default: '' }),
      json: field.boolean('Expect JSON', { default: false, help: 'Ask for JSON and parse the answer into the json output.' }),
      temperature: field.number('Temperature', { min: 0, max: 2, advanced: true }),
      max_tokens: field.number('Maximum answer length (tokens)', { default: 16000, min: 1, max: 128_000, advanced: true, help: 'Counts the model\u2019s thinking as well as its answer.' }),
      base_url: field.string('Service address', { default: '', help: 'Only for openai_compatible services.', advanced: true }),
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'text', kind: 'text', description: 'The answer.' },
      { name: 'json', kind: 'json', description: 'The parsed answer when Expect JSON is on.' },
      { name: 'usage', kind: 'json', description: 'Token counts reported by the provider.' },
    ],
  }),

  // ───────────────────────────── io ─────────────────────────────
  atom({
    id: 'io.export',
    version: 1,
    family: 'io',
    symbol: 'Xp',
    number: 32,
    title: 'Export file',
    summary: 'Write content to a file in the run\u2019s artifacts, and optionally to the notes folder.',
    capabilities: ['files'],
    primary: 'name',
    params: {
      content: field.text('Content', { default: FROM_INPUT }),
      name: field.string('File name', { required: true, default: 'export', help: 'Without extension. A name that exists gets a numbered suffix.' }),
      format: field.oneOf('Format', ['md_yaml', 'md', 'txt', 'json', 'html'], { default: 'md_yaml', help: 'md_yaml is Markdown that begins with a metadata block.' }),
      title: field.string('Title', { default: '' }),
      tags: field.string('Tags', { default: '', placeholder: 'research, video', help: 'Separated by commas.' }),
      metadata: field.map('Extra metadata', { default: {} }),
      folder: field.string('Subfolder', { default: '', advanced: true }),
      to_vault: field.boolean('Also write to notes folder', { default: false }),
      vault_folder: field.string('Notes subfolder', { default: '', advanced: true }),
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'artifact', kind: 'artifact', description: 'The written file.' },
      { name: 'path', kind: 'text', description: 'Where the file was written.' },
    ],
  }),
  atom({
    id: 'io.http',
    version: 1,
    family: 'io',
    symbol: 'Ht',
    number: 33,
    title: 'Web request',
    summary: 'Make a web request and return the response.',
    capabilities: ['network'],
    primary: 'url',
    default_timeout_ms: 60_000,
    params: {
      method: field.oneOf('Method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], { default: 'GET' }),
      url: field.string('Address', { required: true }),
      headers: field.map('Headers', { default: {}, help: 'Use {{secrets.NAME}} for credentials; they are read from the environment.' }),
      body: field.text('Body', { default: '' }),
      response: field.oneOf('Read response as', ['auto', 'text', 'json'], { default: 'auto' }),
      fail_on_error_status: field.boolean('Fail on error status', { default: true, advanced: true }),
    },
    inputs: IN_ANY,
    outputs: [
      { name: 'body', kind: 'any', description: 'The response body.' },
      { name: 'status', kind: 'number', description: 'The response status.' },
      { name: 'headers', kind: 'json', description: 'The response headers.' },
    ],
  }),
  atom({
    id: 'io.log',
    version: 1,
    family: 'io',
    symbol: 'Lg',
    number: 34,
    title: 'Log',
    summary: 'Write a line to the run\u2019s event log.',
    capabilities: [],
    primary: 'message',
    params: {
      message: field.template('Message', { required: true, default: FROM_INPUT }),
      level: field.oneOf('Level', ['info', 'warn', 'error'], { default: 'info' }),
    },
    inputs: IN_ANY,
    outputs: [{ name: 'out', kind: 'any', description: 'The incoming value, passed through.' }],
  }),
] as const;

type AtomUnion = (typeof ATOM_LIST)[number];
export type AtomId = AtomUnion['id'];
export type AtomOf<K extends AtomId> = Extract<AtomUnion, { id: K }>;
export type ParamsOf<K extends AtomId> = ResolveParams<AtomOf<K>['params']>;
export type OutputNameOf<K extends AtomId> = AtomOf<K>['outputs'][number]['name'];
export type OutputsOf<K extends AtomId> = { [N in OutputNameOf<K>]?: unknown };

export const ATOMS: { readonly [K in AtomId]: AtomOf<K> } = Object.freeze(
  Object.fromEntries(ATOM_LIST.map((a) => [a.id, a])),
) as { readonly [K in AtomId]: AtomOf<K> };

export const ATOM_IDS: readonly AtomId[] = ATOM_LIST.map((a) => a.id);

export function isAtomId(value: unknown): value is AtomId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ATOMS, value);
}

export function getAtom(id: string): AtomSpec | undefined {
  return isAtomId(id) ? (ATOMS[id] as unknown as AtomSpec) : undefined;
}

export function atomsByFamily(family: Family): AtomSpec[] {
  return (ATOM_LIST as readonly AtomSpec[]).filter((a) => a.family === family);
}

/** Single primitives that convert one data kind to another, offered when a wire is rejected. */
export const ADAPTERS: readonly { from: Kind; to: Kind; atom: AtomId }[] = [
  { from: 'list', to: 'text', atom: 'data.join' },
  { from: 'json', to: 'text', atom: 'data.to_text' },
  { from: 'artifact', to: 'text', atom: 'data.to_text' },
  { from: 'text', to: 'list', atom: 'data.split' },
  { from: 'markdown', to: 'list', atom: 'data.split' },
  { from: 'text', to: 'json', atom: 'data.parse_json' },
  { from: 'html', to: 'markdown', atom: 'data.html_to_markdown' },
  { from: 'list', to: 'markdown', atom: 'data.join' },
  { from: 'json', to: 'markdown', atom: 'data.to_text' },
];

export function suggestAdapter(from: Kind, to: Kind): AtomId | null {
  return ADAPTERS.find((a) => a.from === from && a.to === to)?.atom ?? null;
}

/** The registry as plain data, for the HTTP surface and for hashing. */
export function registryDocument(): { schema: 'datakiln.registry/v1'; hash: string; atoms: AtomSpec[] } {
  const atoms = ATOM_LIST as readonly AtomSpec[];
  return { schema: 'datakiln.registry/v1', hash: registryHash(), atoms: [...atoms] };
}

let cachedHash: string | null = null;
export function registryHash(): string {
  cachedHash ??= fnv1a(canonicalJson(ATOM_LIST));
  return cachedHash;
}
