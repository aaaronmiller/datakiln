import type { ArtifactRecord, AtomId, OutputsOf, ParamsOf, PlanStep, ResolvedTarget, RunEvent, Scope, SelectorRegistry } from '@datakiln/schema';
import type { Locator, Page } from 'playwright';

export interface ResolvedElement {
  locator: Locator;
  /** Number of elements the chosen alternative matches. */
  count: number;
  candidate: string;
  index: number;
  key: string | null;
}

export interface InputSource {
  step: string;
  port: string;
  value: unknown;
}

export interface BodyResult {
  outputs: Record<string, unknown>;
}

/** Everything a handler may touch. Handlers never reach around it. */
export interface StepContext {
  readonly step: PlanStep;
  readonly runId: string;
  /** The incoming value: the first live wire, or the previous step inside a molecule. */
  readonly input: unknown;
  /** Every live incoming wire, in wire order. */
  readonly sources: readonly InputSource[];
  readonly signal: AbortSignal;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly origin: string;
  readonly profile: string;
  readonly selectors: SelectorRegistry;
  readonly fetch: typeof fetch;

  /** Milliseconds left before the step's time limit; `fallback` when there is none. */
  remaining(fallback?: number): number;
  /** The run's page, opened on first use. */
  page(): Promise<Page>;
  /** Resolve a target to an element, trying each alternative in order until one matches. */
  locate(target: string, options?: { state?: 'attached' | 'visible'; optional?: boolean }): Promise<ResolvedElement | null>;
  resolveTarget(target: string): ResolvedTarget;
  /** Map an address through the active selector profile. */
  resolveUrl(url: string): string;
  /** Evaluate an expression with extra names in scope. */
  evaluate(expression: string, locals?: Record<string, unknown>): unknown;
  /** Render a template with extra names in scope. */
  render(template: unknown, locals?: Record<string, unknown>): unknown;
  scope(locals?: Record<string, unknown>): Scope;
  sleep(ms: number): Promise<void>;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  /** Write a file into the run's artifacts and record it. */
  writeArtifact(spec: ArtifactSpec): Promise<ArtifactRecord & { absolute_path: string }>;
  /** Run a molecule body once, as the repeat primitive does. */
  runBody(molecule: string, bindings: Record<string, unknown>, input: unknown, iteration: number): Promise<BodyResult>;
  /** Check that a path is inside a folder the run may read from, and return it resolved. */
  readablePath(path: string): string;
  emit(event: Record<string, unknown> & { type: RunEvent['type'] }): void;
  /** Remove credential values from text. */
  redact(text: string): string;
  /** Facts about the run, used in export metadata. */
  readonly run: Readonly<Record<string, unknown>>;
}

export interface ArtifactSpec {
  /** File name without folders. A numbered suffix is added if it exists. */
  name: string;
  kind: ArtifactRecord['kind'];
  content: string | Uint8Array;
  folder?: string;
  title?: string;
  toVault?: boolean;
  vaultFolder?: string;
}

export type Handler<K extends AtomId> = (params: ParamsOf<K>, ctx: StepContext) => Promise<OutputsOf<K>> | OutputsOf<K>;
export type HandlerTable = { [K in AtomId]: Handler<K> };
