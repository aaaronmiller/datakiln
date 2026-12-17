/**
 * The implementation table. Its type demands exactly one implementation per
 * primitive in the registry, so the two cannot drift apart: a primitive without
 * an implementation, or an implementation without a registry entry, does not
 * compile. `assertHandlersComplete` repeats the check when the service starts.
 */
import type { HandlerTable } from '../context.ts';
import { aiHandlers } from './ai.ts';
import { dataHandlers } from './data.ts';
import { flowHandlers } from './flow.ts';
import { ioHandlers } from './io.ts';
import { pageHandlers } from './page.ts';

export const handlers: HandlerTable = {
  ...pageHandlers,
  ...dataHandlers,
  ...flowHandlers,
  ...aiHandlers,
  ...ioHandlers,
};
