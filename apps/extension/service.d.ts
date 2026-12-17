import type { WorkflowSummary } from '@datakiln/schema';

export const DEFAULT_ORIGIN: string;
export const PAGE_SOURCES: string[];
export function serviceOrigin(): Promise<string>;
export function normaliseOrigin(text: string): string | null;
export function call<T = unknown>(path: string, init?: { method?: string; body?: unknown }): Promise<T>;
export function acceptsPage(workflow: Pick<WorkflowSummary, 'inputs'>): boolean;
