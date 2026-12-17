/** Starts a real service on a free port with its own empty data folder. */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ArtifactRecord, RunEvent, RunRecord, RunRequest } from '@datakiln/schema';
import { type Service, startService } from '@datakiln/server';

export const ROOT = resolve(import.meta.dir, '../..');

export interface TestService extends Service {
  dataDir: string;
  api<T = unknown>(path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }): Promise<{ status: number; body: T }>;
  /** Start a run and wait for it to reach a final state. */
  run(request: RunRequest): Promise<RunRecord>;
  events(runId: string): Promise<RunEvent[]>;
  artifact(runId: string, artifact: ArtifactRecord): Promise<string>;
  dispose(): Promise<void>;
}

export async function startTestService(env: Record<string, string | undefined> = {}, options: { dataDir?: string; keep?: boolean } = {}): Promise<TestService> {
  const dataDir = options.dataDir ?? (await mkdtemp(join(tmpdir(), 'dk-data-')));
  const service = await startService({ port: 0, dataDir, libraryDir: join(ROOT, 'library'), webDir: join(ROOT, 'apps/web/build') }, { ...env });
  const api: TestService['api'] = async (path, init = {}) => {
    const response = await fetch(`${service.origin}/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: return the text.
    }
    return { status: response.status, body: body as never };
  };
  return {
    ...service,
    dataDir,
    api,
    async run(request) {
      const created = await api<{ run: RunRecord; error?: { message: string; issues?: unknown } }>('/runs', { body: request });
      if (created.status !== 202) throw new Error(`The run was not accepted (${created.status}): ${JSON.stringify(created.body)}`);
      return service.runs.wait(created.body.run.id);
    },
    async events(runId) {
      return (await api<RunEvent[]>(`/runs/${runId}/events`)).body;
    },
    artifact(runId, artifact) {
      return readFile(join(dataDir, 'runs', runId, artifact.path), 'utf8');
    },
    async dispose() {
      await service.stop();
      if (!options.keep) await rm(dataDir, { recursive: true, force: true });
    },
  };
}

/** A short account of why a run did not succeed, for assertion messages. */
export function explain(record: RunRecord): string {
  if (record.status === 'succeeded') return 'succeeded';
  const failed = record.steps.find((s) => s.status === 'failed');
  return `${record.status}: ${record.error?.code ?? ''} ${record.error?.message ?? ''}${failed ? ` (step ${failed.step}: ${JSON.stringify(failed.error)})` : ''}`;
}
