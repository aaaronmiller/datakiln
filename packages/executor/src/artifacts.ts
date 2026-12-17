/**
 * Artifact writing. Every file a run produces goes through here, so the
 * confinement and never-overwrite rules have one implementation.
 */
import { existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ArtifactRecord } from '@datakiln/schema';
import type { ArtifactSpec } from './context.ts';
import { KilnError } from './errors.ts';

/** True when `target` is `root` or lies beneath it. */
export function isInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function confined(root: string, folder: string, name: string, what: string): string {
  if (name.trim() === '') throw new KilnError('EXPORT_REFUSED', 'The file name is empty.');
  if (isAbsolute(name) || isAbsolute(folder)) throw new KilnError('EXPORT_REFUSED', `The ${what} must be relative, not an absolute path.`);
  const target = resolve(root, folder, name);
  if (!isInside(root, target) || target === resolve(root)) {
    throw new KilnError('EXPORT_REFUSED', `"${join(folder, name)}" would be written outside the ${what}. Nothing was written.`, {
      hint: 'Remove ".." and leading slashes from the file name and folder.',
    });
  }
  return target;
}

/** Pick a free path: `name.md`, then `name-2.md`, `name-3.md`, and so on. */
function freePath(path: string, reserved: ReadonlySet<string>): string {
  if (!existsSync(path) && !reserved.has(path)) return path;
  const ext = extname(path);
  const stem = path.slice(0, path.length - ext.length);
  for (let n = 2; ; n++) {
    const candidate = `${stem}-${n}${ext}`;
    if (!existsSync(candidate) && !reserved.has(candidate)) return candidate;
  }
}

export class ArtifactStore {
  readonly root: string;
  private readonly reserved: Set<string>;

  constructor(
    readonly runDir: string,
    private readonly vaultDir?: string,
  ) {
    this.root = join(runDir, 'artifacts');
    this.reserved = new Set([join(this.root, 'index.json')]);
  }

  async write(spec: ArtifactSpec, step: string, now: Date): Promise<ArtifactRecord & { absolute_path: string }> {
    const target = freePath(confined(this.root, spec.folder ?? '', spec.name, 'run\u2019s artifact area'), this.reserved);
    let vaultTarget: string | undefined;
    if (spec.toVault) {
      if (!this.vaultDir) throw new KilnError('EXPORT_REFUSED', 'This step writes to the notes folder, but no notes folder is configured.', { hint: 'Set one in Settings, or turn off "Also write to notes folder".' });
      vaultTarget = freePath(confined(this.vaultDir, spec.vaultFolder ?? '', spec.name, 'notes folder'), new Set());
    }
    this.reserved.add(target);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, spec.content, { flag: 'wx' });
    if (vaultTarget) {
      await mkdir(dirname(vaultTarget), { recursive: true });
      await writeFile(vaultTarget, spec.content, { flag: 'wx' });
    }
    const size = (await stat(target)).size;
    const record: ArtifactRecord & { absolute_path: string } = {
      name: relative(this.root, target).split(sep).join('/'),
      kind: spec.kind,
      bytes: size,
      step,
      path: relative(this.runDir, target).split(sep).join('/'),
      created_at: now.toISOString(),
      absolute_path: target,
    };
    if (spec.title) record.title = spec.title;
    if (vaultTarget) record.vault_path = vaultTarget;
    return record;
  }
}
