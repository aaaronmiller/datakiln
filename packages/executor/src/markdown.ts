/**
 * Markup to Markdown. One serializer serves two sources: markup text parsed
 * here, and a live page element copied into the same small tree.
 */

export type MdNode = string | { tag: string; attrs: Record<string, string>; children: MdNode[]; block?: boolean };

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);
const DROP = new Set(['script', 'style', 'noscript', 'template', 'head', 'svg', 'canvas', 'iframe', 'object', 'select', 'input', 'textarea']);
const BLOCK = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'html', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td',
  'tfoot', 'th', 'thead', 'tr', 'ul',
]);
const CLOSES: Record<string, readonly string[]> = {
  p: ['p'],
  li: ['li'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  tr: ['tr', 'td', 'th'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  thead: ['thead', 'tbody', 'tr', 'td', 'th'],
  tbody: ['thead', 'tbody', 'tr', 'td', 'th'],
  option: ['option'],
};
const BLOCK_CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', copy: '\u00a9', reg: '\u00ae',
  trade: '\u2122', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', bull: '\u2022', middot: '\u00b7', deg: '\u00b0', times: '\u00d7',
  rarr: '\u2192', larr: '\u2190', euro: '\u20ac', pound: '\u00a3',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

type Element = Exclude<MdNode, string>;

/** A forgiving markup parser: enough structure for conversion, no validation. */
export function parseHtml(html: string): Element {
  const root: Element = { tag: 'root', attrs: {}, children: [] };
  const stack: Element[] = [root];
  const top = () => stack[stack.length - 1]!;
  const closeUntil = (tags: readonly string[]) => {
    for (let i = stack.length - 1; i > 0; i--) {
      const tag = stack[i]!.tag;
      if (tags.includes(tag)) {
        stack.length = i;
        return;
      }
      if (tag === 'table' || tag === 'ul' || tag === 'ol' || tag === 'dl') return;
    }
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      top().children.push(decodeEntities(html.slice(i)));
      break;
    }
    if (lt > i) top().children.push(decodeEntities(html.slice(i, lt)));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = html.indexOf('>', lt);
      i = end === -1 ? html.length : end + 1;
      continue;
    }
    const closing = /^<\/([a-zA-Z][^\s>/]*)\s*>/.exec(html.slice(lt, lt + 80));
    if (closing) {
      const tag = closing[1]!.toLowerCase();
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s]!.tag === tag) {
          stack.length = s;
          break;
        }
      }
      i = lt + closing[0].length;
      continue;
    }
    const open = /^<([a-zA-Z][^\s>/]*)/.exec(html.slice(lt, lt + 80));
    if (!open) {
      top().children.push('<');
      i = lt + 1;
      continue;
    }
    const tag = open[1]!.toLowerCase();
    let j = lt + open[0].length;
    const attrs: Record<string, string> = {};
    let selfClosing = false;
    for (;;) {
      while (j < html.length && /\s/.test(html[j]!)) j++;
      if (j >= html.length) break;
      if (html[j] === '>') {
        j++;
        break;
      }
      if (html[j] === '/' && html[j + 1] === '>') {
        selfClosing = true;
        j += 2;
        break;
      }
      const name = /^[^\s=>/]+/.exec(html.slice(j, j + 200));
      if (!name) {
        j++;
        continue;
      }
      j += name[0].length;
      let value = '';
      while (j < html.length && /\s/.test(html[j]!)) j++;
      if (html[j] === '=') {
        j++;
        while (j < html.length && /\s/.test(html[j]!)) j++;
        const q = html[j];
        if (q === '"' || q === "'") {
          const end = html.indexOf(q, j + 1);
          value = html.slice(j + 1, end === -1 ? html.length : end);
          j = end === -1 ? html.length : end + 1;
        } else {
          const bare = /^[^\s>]+/.exec(html.slice(j, j + 2000));
          value = bare ? bare[0] : '';
          j += value.length;
        }
      }
      attrs[name[0].toLowerCase()] = decodeEntities(value);
    }
    if (CLOSES[tag]) closeUntil(CLOSES[tag]);
    if (BLOCK_CLOSES_P.has(tag)) closeUntil(['p']);
    const el: Element = { tag, attrs, children: [] };
    top().children.push(el);
    if (RAW.has(tag)) {
      const end = html.toLowerCase().indexOf(`</${tag}`, j);
      const stop = end === -1 ? html.length : end;
      el.children.push(html.slice(j, stop));
      const gt = html.indexOf('>', stop);
      i = gt === -1 ? html.length : gt + 1;
      continue;
    }
    if (!VOID.has(tag) && !selfClosing) stack.push(el);
    i = j;
  }
  return root;
}

function isBlock(node: Element): boolean {
  return node.block ?? (BLOCK.has(node.tag) || node.tag.includes('-') || node.tag === 'root');
}

function textOf(node: MdNode): string {
  return typeof node === 'string' ? node : DROP.has(node.tag) ? '' : node.children.map(textOf).join('');
}

function collapse(text: string): string {
  return text.replace(/[ \t\r\n\u00a0]+/g, ' ');
}

function inline(nodes: MdNode[], ctx: { pre?: boolean }): string {
  let out = '';
  for (const node of nodes) {
    if (typeof node === 'string') {
      out += ctx.pre ? node : collapse(node);
      continue;
    }
    if (DROP.has(node.tag) || node.attrs.hidden !== undefined || node.attrs['aria-hidden'] === 'true') continue;
    const inner = () => inline(node.children, ctx);
    switch (node.tag) {
      case 'br':
        out += '  \n';
        break;
      case 'strong':
      case 'b': {
        const t = inner().trim();
        out += t ? `**${t}**` : '';
        break;
      }
      case 'em':
      case 'i': {
        const t = inner().trim();
        out += t ? `*${t}*` : '';
        break;
      }
      case 'del':
      case 's':
      case 'strike': {
        const t = inner().trim();
        out += t ? `~~${t}~~` : '';
        break;
      }
      case 'code': {
        const t = textOf(node);
        out += t ? (t.includes('`') ? `\`\` ${t} \`\`` : `\`${t}\``) : '';
        break;
      }
      case 'a': {
        const t = inner().trim();
        const href = node.attrs.href ?? '';
        out += !t ? '' : href && !href.startsWith('javascript:') ? `[${t}](${href})` : t;
        break;
      }
      case 'img': {
        const src = node.attrs.src ?? '';
        out += src ? `![${node.attrs.alt ?? ''}](${src})` : (node.attrs.alt ?? '');
        break;
      }
      default:
        out += isBlock(node) ? ` ${blocks([node], 0).trim()} ` : inner();
    }
  }
  return out;
}

function tableToMarkdown(table: Element): string {
  const rows: Element[] = [];
  const collect = (el: Element) => {
    for (const child of el.children) {
      if (typeof child === 'string') continue;
      if (child.tag === 'tr') rows.push(child);
      else if (['thead', 'tbody', 'tfoot'].includes(child.tag)) collect(child);
    }
  };
  collect(table);
  const cells = rows.map((row) =>
    row.children
      .filter((c): c is Element => typeof c !== 'string' && (c.tag === 'td' || c.tag === 'th'))
      .map((c) => inline(c.children, {}).trim().replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')),
  );
  const width = Math.max(0, ...cells.map((r) => r.length));
  if (width === 0) return '';
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
  const [head, ...body] = cells;
  return [line(head!), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...body.map(line)].join('\n');
}

function listToMarkdown(list: Element, depth: number): string {
  const ordered = list.tag === 'ol';
  let n = Number.parseInt(list.attrs.start ?? '1', 10) || 1;
  const lines: string[] = [];
  for (const child of list.children) {
    if (typeof child === 'string' || child.tag !== 'li') continue;
    const marker = ordered ? `${n++}. ` : '- ';
    const nested = child.children.filter((c): c is Element => typeof c !== 'string' && (c.tag === 'ul' || c.tag === 'ol'));
    const own = child.children.filter((c) => typeof c === 'string' || !(c.tag === 'ul' || c.tag === 'ol'));
    const body = blocks(own, depth + 1).trim().replace(/\n{2,}/g, '\n\n');
    const pad = ' '.repeat(marker.length);
    lines.push(`${marker}${body.split('\n').map((l, i) => (i === 0 ? l : l ? pad + l : l)).join('\n')}`);
    for (const sub of nested) {
      lines.push(
        listToMarkdown(sub, depth + 1)
          .split('\n')
          .map((l) => (l ? pad + l : l))
          .join('\n'),
      );
    }
  }
  return lines.join('\n');
}

function blocks(nodes: MdNode[], depth: number): string {
  const out: string[] = [];
  let run: MdNode[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const text = inline(run, {}).replace(/ +\n/g, (m) => (m.startsWith('  ') ? '  \n' : '\n')).trim();
    if (text) out.push(text);
    run = [];
  };
  for (const node of nodes) {
    if (typeof node === 'string') {
      run.push(node);
      continue;
    }
    if (DROP.has(node.tag) || node.attrs.hidden !== undefined || node.attrs['aria-hidden'] === 'true') continue;
    if (!isBlock(node)) {
      run.push(node);
      continue;
    }
    flush();
    const tag = node.tag;
    if (/^h[1-6]$/.test(tag)) {
      const text = inline(node.children, {}).trim().replace(/\s*\n\s*/g, ' ');
      if (text) out.push(`${'#'.repeat(Number(tag[1]))} ${text}`);
    } else if (tag === 'p') {
      const text = inline(node.children, {}).trim();
      if (text) out.push(text);
    } else if (tag === 'hr') {
      out.push('---');
    } else if (tag === 'pre') {
      const code = node.children.find((c): c is Element => typeof c !== 'string' && c.tag === 'code');
      const lang = /(?:language|lang)-([\w+#-]+)/.exec(`${code?.attrs.class ?? ''} ${node.attrs.class ?? ''}`)?.[1] ?? '';
      const text = textOf(node).replace(/\n+$/, '');
      const fence = text.includes('```') ? '~~~~' : '```';
      out.push(`${fence}${lang}\n${text}\n${fence}`);
    } else if (tag === 'blockquote') {
      const inner = blocks(node.children, depth).trim();
      if (inner) out.push(inner.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'));
    } else if (tag === 'ul' || tag === 'ol') {
      const text = listToMarkdown(node, depth);
      if (text) out.push(text);
    } else if (tag === 'table') {
      const text = tableToMarkdown(node);
      if (text) out.push(text);
    } else {
      const inner = blocks(node.children, depth).trim();
      if (inner) out.push(inner);
    }
  }
  flush();
  return out.join('\n\n');
}

export function treeToMarkdown(root: MdNode): string {
  return blocks(typeof root === 'string' ? [root] : [root], 0)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToMarkdown(html: string): string {
  return treeToMarkdown(parseHtml(html));
}

/** Plain text of markup, with block boundaries kept as line breaks. */
export function htmlToText(html: string): string {
  const walk = (node: MdNode): string => {
    if (typeof node === 'string') return node;
    if (DROP.has(node.tag)) return '';
    if (node.tag === 'br') return '\n';
    const inner = node.children.map(walk).join('');
    return isBlock(node) ? `\n${inner}\n` : inner;
  };
  return walk(parseHtml(html))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Runs inside the page: copies an element into the tree the serializer reads,
 * leaving out what is not displayed. Kept as source text so it can be sent
 * to the page unchanged.
 */
export const DOM_TO_TREE = `(element) => {
  const KEEP = ['href', 'src', 'alt', 'start', 'class', 'hidden', 'aria-hidden'];
  const BLOCKY = /^(block|flex|grid|list-item|table|table-row|table-cell|flow-root)/;
  const walk = (node) => {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return null;
    const tag = node.tagName.toLowerCase();
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
    const attrs = {};
    for (const name of KEEP) {
      if (!node.hasAttribute(name)) continue;
      attrs[name] = name === 'href' || name === 'src' ? (node[name] || node.getAttribute(name)) : node.getAttribute(name);
    }
    const children = [];
    const source = node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes;
    for (const child of source) {
      const out = walk(child);
      if (out !== null) children.push(out);
    }
    const entry = { tag, attrs, children };
    if (tag.includes('-') || tag === 'span' || tag === 'div') entry.block = BLOCKY.test(style.display);
    return entry;
  };
  return walk(element);
}`;
