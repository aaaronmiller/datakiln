/**
 * Works out what a run started from a page is given. Kept apart from the popup so the same rules
 * can be exercised without a browser window.
 */

/** Plain words for what fills an input, used in the workflow list. */
const SOURCE_WORDS = { url: 'page address', title: 'page title', selection: 'selected text', clipboard: 'clipboard' };

export function describeSources(workflow) {
  const words = [...new Set(workflow.inputs.map((input) => SOURCE_WORDS[input.source]).filter(Boolean))];
  return words.length === 0 ? '' : `Takes the ${words.join(', ').replace(/, ([^,]*)$/, ' and $1')}`;
}

const empty = (value) => value === undefined || value === null || value === '';

/**
 * The starting value of every input: what the page supplies when the input names a source and the
 * page has it, otherwise the input's own default.
 * `facts` holds `url`, `title`, `selection` and `clipboard` as text; a missing or empty fact supplies nothing.
 */
export function fillFromPage(workflow, facts) {
  const values = {};
  const filled = [];
  for (const input of workflow.inputs) {
    const fact = input.source ? facts[input.source] : undefined;
    if (!empty(fact) && (!input.options || input.options.includes(String(fact)))) {
      values[input.name] = String(fact);
      filled.push(input.name);
    } else if (input.default !== undefined) {
      values[input.name] = input.default;
    } else {
      values[input.name] = input.kind === 'boolean' ? false : '';
    }
  }
  return { values, filled };
}

/** The required inputs that still have no value. */
export function missingInputs(workflow, values) {
  return workflow.inputs.filter((input) => input.required && empty(values[input.name]));
}

/** The values as the service expects them: empty ones left out, numbers as numbers. */
export function inputsToSend(workflow, values) {
  const sent = {};
  for (const input of workflow.inputs) {
    const value = values[input.name];
    if (empty(value)) continue;
    if (input.kind === 'number') {
      const number = Number(value);
      if (!Number.isFinite(number)) throw new Error(`${input.label} must be a number.`);
      sent[input.name] = number;
    } else if (input.kind === 'boolean') {
      sent[input.name] = value === true || value === 'true';
    } else {
      sent[input.name] = value;
    }
  }
  return sent;
}

/** The request the extension sends to start a run. */
export function runRequest(workflow, values) {
  return { workflow_id: workflow.id, inputs: inputsToSend(workflow, values), trigger: 'extension' };
}
