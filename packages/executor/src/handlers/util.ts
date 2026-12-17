/** Small helpers shared by the primitive implementations. */

/** A safe file name stem from free text. */
export function fileStem(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 120);
  return cleaned || fallback;
}

/** Let a separator typed as \n, \t or \r mean the character it names. */
export function separatorOf(text: string): string {
  return text.replace(/\\(n|t|r|\\)/g, (_all, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : '\\'));
}

/** Read any value as a list. Text becomes its non-empty lines. */
export function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined || value === '') return [];
  if (typeof value === 'string') {
    const text = value.trim();
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Not JSON; fall through to lines.
      }
    }
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '');
  }
  return [value];
}

/** Find the end of the JSON value that starts at `start`, honouring strings. */
function balancedEnd(text: string, start: number): number {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Parse JSON, optionally finding it inside prose or a code fence. */
export function parseJson(text: string, lenient: boolean): { ok: true; value: unknown } | { ok: false; message: string } {
  const source = text.trim();
  let firstError = 'The text is empty.';
  if (source !== '') {
    try {
      return { ok: true, value: JSON.parse(source) };
    } catch (err) {
      firstError = (err as Error).message;
    }
  }
  if (!lenient) return { ok: false, message: firstError };

  const fences = source.matchAll(/```(?:json|JSON)?\s*\n?([\s\S]*?)```/g);
  for (const fence of fences) {
    try {
      return { ok: true, value: JSON.parse((fence[1] ?? '').trim()) };
    } catch {
      // Try the next fence.
    }
  }
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch !== '{' && ch !== '[') continue;
    const end = balancedEnd(source, i);
    if (end === -1) continue;
    try {
      return { ok: true, value: JSON.parse(source.slice(i, end + 1)) };
    } catch {
      // Keep scanning for a later candidate.
    }
  }
  return { ok: false, message: 'No JSON value was found in the text.' };
}
