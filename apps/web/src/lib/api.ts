/** Typed client for the DataKiln service. Every screen talks to the service through here. */
import type {
  ArtifactRecord,
  Issue,
  Molecule,
  MoleculeSummary,
  Plan,
  PlanResponse,
  QueueState,
  RevisionInfo,
  RunEvent,
  RunRecord,
  RunRequest,
  RunSummary,
  SelectorRegistry,
  SelectorStats,
  SelectorTestRequest,
  SelectorTestResult,
  ServiceInfo,
  SessionInfo,
  Settings,
  Workflow,
  WorkflowBundle,
  WorkflowSummary,
} from '@datakiln/schema';

export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly hint?: string,
    readonly issues?: Issue[],
  ) {
    super(message);
    this.name = 'ApiProblem';
  }
}

const BASE = '/api/v1';

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiProblem(0, 'UNREACHABLE', 'The DataKiln service is not answering.', 'Start it with "bun run start" in the project folder.');
  }
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text === '' ? null : JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const err = (parsed as { error?: { code?: string; message?: string; hint?: string; issues?: Issue[] } } | null)?.error;
    throw new ApiProblem(response.status, err?.code ?? 'HTTP_ERROR', err?.message ?? `The service answered with status ${response.status}.`, err?.hint, err?.issues);
  }
  return parsed as T;
}

export const api = {
  health: () => request<ServiceInfo>('/health'),

  workflows: () => request<WorkflowSummary[]>('/workflows'),
  workflow: (id: string) => request<{ workflow: Workflow; issues: Issue[] }>(`/workflows/${id}`),
  createWorkflow: (document: Workflow) => request<{ workflow: Workflow; issues: Issue[] }>('/workflows', { body: document }),
  saveWorkflow: (document: Workflow, force = false) => request<{ workflow: Workflow; issues: Issue[] }>(`/workflows/${document.id}`, { method: 'PUT', body: { document, force } }),
  deleteWorkflow: (id: string) => request<{ deleted: string }>(`/workflows/${id}`, { method: 'DELETE' }),
  workflowRevisions: (id: string) => request<RevisionInfo[]>(`/workflows/${id}/revisions`),
  workflowRevision: (id: string, revision: number) => request<Workflow>(`/workflows/${id}/revisions/${revision}`),
  exportWorkflow: (id: string) => request<WorkflowBundle>(`/workflows/${id}/export`),
  importWorkflow: (bundle: unknown) => request<{ workflow: Workflow; issues: Issue[]; molecules_imported: string[]; molecules_kept: string[] }>('/workflows/import', { body: bundle }),
  planWorkflow: (document: Workflow) => request<PlanResponse>('/workflows/plan', { body: document }),

  molecules: () => request<MoleculeSummary[]>('/molecules'),
  moleculesFull: () => request<Molecule[]>('/molecules?full=1'),
  molecule: (id: string) => request<{ molecule: Molecule; issues: Issue[]; used_by: string[] }>(`/molecules/${id}`),
  createMolecule: (document: Molecule) => request<{ molecule: Molecule; issues: Issue[]; used_by: string[] }>('/molecules', { body: document }),
  saveMolecule: (document: Molecule, force = false) => request<{ molecule: Molecule; issues: Issue[]; used_by: string[] }>(`/molecules/${document.id}`, { method: 'PUT', body: { document, force } }),
  deleteMolecule: (id: string, force = false) => request<{ deleted: string }>(`/molecules/${id}${force ? '?force=1' : ''}`, { method: 'DELETE' }),
  restoreExamples: () => request<{ workflows: string[]; molecules: string[]; selectors: boolean }>('/library/restore', { method: 'POST' }),

  selectors: () => request<{ registry: SelectorRegistry; stats: SelectorStats; issues: Issue[] }>('/selectors'),
  saveSelectors: (registry: SelectorRegistry, force = false) => request<{ registry: SelectorRegistry; stats: SelectorStats; issues: Issue[] }>('/selectors', { method: 'PUT', body: { registry, force } }),
  testSelectors: (body: SelectorTestRequest) => request<SelectorTestResult>('/selectors/test', { body }),

  startRun: (body: RunRequest) => request<{ run: RunRecord; url: string }>('/runs', { body }),
  runs: (query: { workflow?: string; status?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (query.workflow) q.set('workflow', query.workflow);
    if (query.status) q.set('status', query.status);
    if (query.limit) q.set('limit', String(query.limit));
    const tail = q.toString();
    return request<RunSummary[]>(`/runs${tail ? `?${tail}` : ''}`);
  },
  run: (id: string) => request<{ run: RunRecord; summary: RunSummary; live: boolean }>(`/runs/${id}`),
  runPlan: (id: string) => request<Plan>(`/runs/${id}/plan`),
  runEvents: (id: string, after = 0) => request<RunEvent[]>(`/runs/${id}/events?after=${after}`),
  cancelRun: (id: string) => request<{ run: RunRecord; live: boolean }>(`/runs/${id}/cancel`, { method: 'POST' }),
  deleteRun: (id: string) => request<{ deleted: string }>(`/runs/${id}`, { method: 'DELETE' }),
  queue: () => request<QueueState>('/queue'),

  settings: () => request<Settings>('/settings'),
  saveSettings: (settings: Partial<Settings>) => request<Settings>('/settings', { method: 'PUT', body: settings }),
  sessions: () => request<SessionInfo[]>('/sessions'),
  openSession: (name: string, url?: string) => request<{ name: string; open: boolean }>(`/sessions/${name}/open`, { body: { url } }),
  closeSession: (name: string) => request<{ name: string; open: boolean }>(`/sessions/${name}/close`, { method: 'POST' }),
  deleteSession: (name: string) => request<{ deleted: string }>(`/sessions/${name}`, { method: 'DELETE' }),
};

export function artifactUrl(runId: string, artifact: Pick<ArtifactRecord, 'name'>, download = false): string {
  return `${BASE}/runs/${runId}/artifacts/${artifact.name.split('/').map(encodeURIComponent).join('/')}${download ? '?download=1' : ''}`;
}

export async function artifactText(runId: string, artifact: Pick<ArtifactRecord, 'name'>): Promise<string> {
  const response = await fetch(artifactUrl(runId, artifact));
  if (!response.ok) throw new ApiProblem(response.status, 'ARTIFACT_MISSING', 'That file could not be read.');
  return response.text();
}

/**
 * Follow a run's events. Earlier events are replayed first. Calls `onEnd` when
 * the run reaches a final state. Returns a function that stops following.
 */
export function followRun(runId: string, onEvent: (event: RunEvent) => void, onEnd: () => void): () => void {
  const source = new EventSource(`${BASE}/runs/${runId}/stream`);
  let closed = false;
  const stop = (): void => {
    if (closed) return;
    closed = true;
    source.close();
  };
  source.addEventListener('run', (message) => {
    try {
      onEvent(JSON.parse((message as MessageEvent<string>).data) as RunEvent);
    } catch {
      // A malformed line is skipped; the stored log remains the record.
    }
  });
  source.addEventListener('end', () => {
    stop();
    onEnd();
  });
  source.onerror = () => {
    // The browser reconnects by itself with the last event id while the stream is open.
    if (source.readyState === EventSource.CLOSED && !closed) {
      stop();
      onEnd();
    }
  };
  return stop;
}

export function describeProblem(err: unknown): string {
  if (err instanceof ApiProblem) return err.hint ? `${err.message} ${err.hint}` : err.message;
  return err instanceof Error ? err.message : String(err);
}
