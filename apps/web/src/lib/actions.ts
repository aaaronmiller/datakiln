/** Actions shared by several screens. */
import { type Molecule, type Workflow, createMolecule, createWorkflow } from '@datakiln/schema';
import { goto } from '$app/navigation';
import { ApiProblem, api } from '#lib/api.ts';
import { library } from '#lib/state/library.svelte.ts';
import { toasts } from '#lib/state/toasts.svelte.ts';
import { slugId } from '#lib/util/format.ts';

function freeId(base: string, taken: (id: string) => boolean): string {
  const clean = slugId(base) || 'untitled';
  if (!taken(clean)) return clean;
  for (let n = 2; ; n++) if (!taken(`${clean}-${n}`)) return `${clean}-${n}`;
}

/** Create an empty workflow and open it in the assembler. */
export async function newWorkflow(name = 'Untitled workflow'): Promise<void> {
  try {
    const existing = new Set((await api.workflows()).map((w) => w.id));
    const { workflow } = await api.createWorkflow(createWorkflow(freeId(name, (id) => existing.has(id)), name));
    await goto(`/workflows/${workflow.id}`);
  } catch (err) {
    toasts.bad(err instanceof ApiProblem ? err.message : 'The workflow could not be created.');
  }
}

/** Create an empty molecule and open it in the molecule editor. */
export async function newMolecule(name = 'Untitled molecule'): Promise<void> {
  try {
    // The identifiers in use are asked of the service. What this page last loaded may be out of date,
    // or still on its way, and a name chosen from it would collide with a stored molecule.
    const existing = new Set((await api.molecules()).map((m) => m.id));
    const doc: Molecule = createMolecule(freeId(name, (id) => existing.has(id)), name);
    const { molecule } = await api.createMolecule(doc);
    await library.refreshMolecules();
    await goto(`/library/molecules/${molecule.id}`);
  } catch (err) {
    toasts.bad(err instanceof ApiProblem ? err.message : 'The molecule could not be created.');
  }
}

/** Read a file the operator chose and import it as a workflow. */
export async function importWorkflowFile(file: File): Promise<Workflow | null> {
  try {
    const parsed: unknown = JSON.parse(await file.text());
    const result = await api.importWorkflow(parsed);
    await library.refreshMolecules();
    const extra = result.molecules_imported.length > 0 ? ` with ${result.molecules_imported.length} molecule(s)` : '';
    toasts.ok(`Imported "${result.workflow.name}"${extra}.`, { label: 'Open', href: `/workflows/${result.workflow.id}` });
    return result.workflow;
  } catch (err) {
    toasts.bad(err instanceof SyntaxError ? 'That file is not valid JSON.' : err instanceof ApiProblem ? err.message : 'The file could not be imported.');
    return null;
  }
}

export function downloadJson(name: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
