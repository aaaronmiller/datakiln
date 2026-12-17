/**
 * What every screen needs from the service: the molecules, the selector
 * registry and the service's own description. The primitive registry is not
 * fetched: the workbench imports the same schema package the executor uses,
 * and compares hashes so a mismatch is reported instead of ignored.
 */
import { type DocumentContext, type Molecule, type SelectorRegistry, type SelectorStats, type ServiceInfo, emptySelectors, registryHash } from '@datakiln/schema';
import { api } from '#lib/api.ts';

class Library {
  molecules = $state<Molecule[]>([]);
  selectors = $state<SelectorRegistry>(emptySelectors());
  stats = $state<SelectorStats>({});
  service = $state<ServiceInfo | null>(null);
  loaded = $state(false);
  error = $state<string | null>(null);

  /** The context that validation and plan derivation read, the same shape the service uses. */
  context: DocumentContext = $derived({ molecules: Object.fromEntries(this.molecules.map((m) => [m.id, m])), selectors: this.selectors });

  /** True when this page and the running service were built from different primitive registries. */
  mismatch = $derived(this.service !== null && this.service.registry_hash !== registryHash());

  profiles = $derived(Object.entries(this.selectors.profiles).map(([id, p]) => ({ id, name: p.name, description: p.description ?? '' })));

  async refresh(): Promise<void> {
    try {
      const [service, molecules, selectors] = await Promise.all([api.health(), api.moleculesFull(), api.selectors()]);
      this.service = service;
      this.molecules = molecules;
      this.selectors = selectors.registry;
      this.stats = selectors.stats;
      this.error = null;
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      this.loaded = true;
    }
  }

  async refreshMolecules(): Promise<void> {
    this.molecules = await api.moleculesFull();
  }

  molecule(id: string): Molecule | undefined {
    return this.molecules.find((m) => m.id === id);
  }

  /** Every `@site.key` target the registry offers. */
  targets = $derived(
    Object.entries(this.selectors.sites).flatMap(([siteId, site]) => Object.entries(site.keys).map(([keyId, key]) => ({ value: `@${siteId}.${keyId}`, site: site.name, description: key.description, candidates: key.candidates }))),
  );
}

export const library = new Library();
