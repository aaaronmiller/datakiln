import type { RunRequest, WorkflowSummary } from '@datakiln/schema';

type Offered = Pick<WorkflowSummary, 'id' | 'name' | 'inputs'>;
export interface PageFacts {
  url?: string;
  title?: string;
  selection?: string;
  clipboard?: string;
}

export function describeSources(workflow: Offered): string;
export function fillFromPage(workflow: Offered, facts: PageFacts): { values: Record<string, unknown>; filled: string[] };
export function missingInputs(workflow: Offered, values: Record<string, unknown>): WorkflowSummary['inputs'];
export function inputsToSend(workflow: Offered, values: Record<string, unknown>): Record<string, unknown>;
export function runRequest(workflow: Offered, values: Record<string, unknown>): RunRequest;
