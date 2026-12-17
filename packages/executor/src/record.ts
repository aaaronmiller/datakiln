/**
 * Writes a run to disk: the plan it executed, every event in order, and the
 * final record. The files are the durable account of what a run did.
 */
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Plan, RunEvent, RunRecord } from '@datakiln/schema';
import type { RunResult } from './run.ts';

let counter = 0;

/** Replace a JSON file in one step, so a reader never sees half of it. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.${counter++}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temp, path);
}

export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export class RunRecorder {
  private queue: Promise<void> = Promise.resolve();
  private readonly eventsPath: string;

  constructor(
    readonly runDir: string,
    public record: RunRecord,
  ) {
    this.eventsPath = join(runDir, 'events.jsonl');
  }

  /** Create the run folder and write the plan and the opening record. */
  async open(plan: Plan): Promise<void> {
    await mkdir(join(this.runDir, 'artifacts'), { recursive: true });
    await writeJsonAtomic(join(this.runDir, 'plan.json'), plan);
    await writeFile(this.eventsPath, '', { flag: 'a' });
    await this.save();
  }

  /** Append one event. Calls keep their order. */
  event = (event: RunEvent): void => {
    if (event.type === 'run.started') {
      this.record.status = 'running';
      this.record.started_at = event.ts;
      this.queue = this.queue.then(() => this.save()).catch(() => undefined);
    }
    const line = `${JSON.stringify(event)}\n`;
    this.queue = this.queue.then(() => appendFile(this.eventsPath, line)).catch(() => undefined);
  };

  /** Record a state that is not the result of running, such as "interrupted". */
  async mark(patch: Partial<RunRecord>): Promise<void> {
    Object.assign(this.record, patch);
    await this.queue;
    await this.save();
  }

  /** Write the final record and the artifact index. */
  async close(result: RunResult): Promise<RunRecord> {
    await this.queue;
    Object.assign(this.record, {
      status: result.status,
      profile: result.profile,
      session: result.session,
      selectors_version: result.selectors_version,
      started_at: result.started_at,
      finished_at: result.finished_at,
      duration_ms: result.duration_ms,
      steps: result.steps,
      artifacts: result.artifacts,
    });
    if (result.error) this.record.error = result.error;
    else delete this.record.error;
    await writeJsonAtomic(join(this.runDir, 'artifacts', 'index.json'), { run_id: this.record.id, artifacts: result.artifacts });
    await this.save();
    return this.record;
  }

  private save(): Promise<void> {
    return writeJsonAtomic(join(this.runDir, 'run.json'), this.record);
  }
}

/** Read a run's events back, optionally only those after a sequence number. */
export async function readEvents(runDir: string, after = 0): Promise<RunEvent[]> {
  let text: string;
  try {
    text = await readFile(join(runDir, 'events.jsonl'), 'utf8');
  } catch {
    return [];
  }
  const events: RunEvent[] = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    try {
      const event = JSON.parse(line) as RunEvent;
      if (event.seq > after) events.push(event);
    } catch {
      // A torn last line from an interrupted write is ignored.
    }
  }
  return events;
}
