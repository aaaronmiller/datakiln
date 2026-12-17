/**
 * Works out alternative selectors for one element. Loaded into the page before the picker.
 * Every selector returned matches the picked element and nothing else at the time it was picked.
 * The list is ordered from the one most likely to survive a redesign to the most literal.
 */
(() => {
  const escape = (text) => CSS.escape(text);
  const quote = (text) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  /** Identifiers and class names that look generated change between builds and make poor selectors. */
  const looksGenerated = (text) => /\d{4,}/.test(text) || /^[a-z]{1,3}-?[0-9a-f]{5,}$/i.test(text) || /^(css|sc|jsx|svelte|ng|ember|react)-/i.test(text) || /^:r[0-9a-z]+:?$/i.test(text) || text.length > 40;
  const only = (selector, element, root = document) => {
    try {
      const found = root.querySelectorAll(selector);
      return found.length === 1 && found[0] === element;
    } catch {
      return false;
    }
  };

  const STABLE_ATTRIBUTES = ['data-testid', 'data-test-id', 'data-test', 'data-qa', 'data-cy', 'aria-label', 'name', 'placeholder', 'title', 'alt', 'role', 'type', 'href'];

  /** Selectors that describe the element by itself: its identifier, a stable attribute, or its classes. */
  function own(element) {
    const tag = element.localName;
    const out = [];
    if (element.id && !looksGenerated(element.id)) out.push(`#${escape(element.id)}`);
    for (const name of STABLE_ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (!value || value.length > 80 || (name === 'href' && (value.length > 60 || /[?#]/.test(value)))) continue;
      out.push(`${tag}[${name}=${quote(value)}]`);
    }
    const classes = [...element.classList].filter((c) => !looksGenerated(c)).slice(0, 3);
    if (classes.length > 0) out.push(`${tag}.${classes.map(escape).join('.')}`);
    for (const c of classes) out.push(`${tag}.${escape(c)}`);
    return out;
  }

  /** The element's place among its siblings, for example `li:nth-of-type(3)`. */
  function step(element) {
    const tag = element.localName;
    const parent = element.parentElement;
    if (!parent) return tag;
    const same = [...parent.children].filter((c) => c.localName === tag);
    return same.length === 1 ? tag : `${tag}:nth-of-type(${same.indexOf(element) + 1})`;
  }

  /** A path of child steps from `from` (exclusive) down to the element. */
  function pathFrom(from, element) {
    const steps = [];
    for (let at = element; at && at !== from; at = at.parentElement) steps.unshift(step(at));
    return steps.join(' > ');
  }

  function candidatesFor(element) {
    const doc = element.ownerDocument;
    const found = [];
    const add = (selector) => {
      if (selector && !found.includes(selector) && only(selector, element, doc)) found.push(selector);
    };
    // 1. The element on its own.
    for (const selector of own(element)) add(selector);
    // 2. The element inside its nearest ancestor that can be named on its own.
    for (let ancestor = element.parentElement, depth = 0; ancestor && ancestor !== doc.documentElement && depth < 6; ancestor = ancestor.parentElement, depth++) {
      const anchor = own(ancestor).find((selector) => only(selector, ancestor, doc));
      if (!anchor) continue;
      for (const selector of own(element)) add(`${anchor} ${selector}`);
      add(`${anchor} ${element.localName}`);
      add(`${anchor} > ${pathFrom(ancestor, element)}`);
      if (found.length >= 5) break;
    }
    // 3. The literal position in the page. Always available, and the first to break.
    add(`body > ${pathFrom(doc.body, element)}`);
    add(`html > body > ${pathFrom(doc.body, element)}`);
    return found.slice(0, 6);
  }

  globalThis.DataKilnSelectors = { candidatesFor };
})();
