/** Flow primitives: branching, repetition, waiting and stopping. */
import type { Handler, HandlerTable } from '../context.ts';
import { KilnError, StepFailure } from '../errors.ts';
import { asList } from './util.ts';

type FlowHandlers = Pick<HandlerTable, Extract<keyof HandlerTable, `flow.${string}`>>;

/** Only the branch taken carries a value; steps wired to the other one are skipped. */
const branch: Handler<'flow.if'> = (p, ctx) => {
  const taken = ctx.evaluate(p.condition) ? 'true' : 'false';
  return { [taken]: ctx.input } as never;
};

const each: Handler<'flow.each'> = async (p, ctx) => {
  const list = asList(p.items);
  const entries = p.max_items > 0 ? list.slice(0, p.max_items) : list;
  if (entries.length < list.length) ctx.log('info', `Running ${entries.length} of ${list.length} entries (the maximum is ${p.max_items}).`);
  const results: unknown[] = [];
  for (let index = 0; index < entries.length; index++) {
    const item = entries[index];
    const bindings = (ctx.render(p.bindings ?? {}, { item, index }) ?? {}) as Record<string, unknown>;
    try {
      const { outputs } = await ctx.runBody(p.molecule, bindings, item, index);
      const names = Object.keys(outputs);
      results.push(names.length === 1 ? outputs[names[0] as string] : outputs);
    } catch (err) {
      const cancelled = ctx.signal.aborted || (err instanceof KilnError && err.code === 'CANCELLED');
      if (p.on_item_error !== 'skip' || cancelled || !(err instanceof StepFailure)) throw err;
      ctx.log('warn', `Entry ${index + 1} of ${entries.length} failed and was left out: ${err.error.message}`);
    }
  }
  return { items: results, count: results.length };
};

export const flowHandlers: FlowHandlers = {
  'flow.if': branch,
  'flow.each': each,
  'flow.delay': async (p, ctx) => {
    await ctx.sleep(p.ms);
    return { out: ctx.input };
  },
  'flow.fail': (p) => {
    throw new KilnError('STEP_FAILED', p.message || 'Stopped by the workflow.');
  },
};
