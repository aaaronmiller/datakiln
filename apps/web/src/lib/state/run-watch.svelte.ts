/** Follows one run: the stored record first, then its events as they arrive. */
import { type RunEvent, type RunRecord, applyEvent } from '@datakiln/schema';
import { api, describeProblem, followRun } from '#lib/api.ts';

export class RunWatch {
  run = $state<RunRecord | null>(null);
  events = $state<RunEvent[]>([]);
  live = $state(false);
  status = $state<'loading' | 'ready' | 'missing' | 'error'>('loading');
  problem = $state('');
  private stop: (() => void) | null = null;
  private current = '';

  async open(id: string): Promise<void> {
    this.close();
    this.current = id;
    this.status = 'loading';
    try {
      const { run, live } = await api.run(id);
      if (this.current !== id) return;
      this.run = run;
      this.live = live;
      this.status = 'ready';
      if (live) this.follow(id);
      else this.events = await api.runEvents(id);
    } catch (err) {
      if (this.current !== id) return;
      this.status = (err as { status?: number }).status === 404 ? 'missing' : 'error';
      this.problem = describeProblem(err);
    }
  }

  private follow(id: string): void {
    const seen = new Set<number>();
    this.stop = followRun(
      id,
      (event) => {
        if (this.current !== id || !this.run || seen.has(event.seq)) return;
        seen.add(event.seq);
        applyEvent(this.run, event);
        this.events.push(event);
      },
      () => {
        if (this.current !== id) return;
        this.live = false;
        void api
          .run(id)
          .then((final) => {
            if (this.current === id) this.run = final.run;
          })
          .catch(() => undefined);
      },
    );
  }

  async cancel(): Promise<void> {
    if (this.run && this.live) await api.cancelRun(this.run.id);
  }

  close(): void {
    this.stop?.();
    this.stop = null;
    this.current = '';
    this.run = null;
    this.events = [];
    this.live = false;
  }
}
