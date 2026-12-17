/** The model primitive. Every provider sits behind the same request and answer. */
import type { Handler, HandlerTable } from '../context.ts';
import { KilnError } from '../errors.ts';
import { practiceAnswer } from '../practice.ts';
import { generateAnthropic } from './providers/anthropic.ts';
import { generateGemini, generateOpenAiCompatible } from './providers/http.ts';
import type { Provider } from './providers/types.ts';
import { parseJson } from './util.ts';

const practice: Provider = async (req) => {
  const answer = practiceAnswer(req.prompt, { system: req.system, json: req.json });
  return { text: answer.text, usage: { provider: 'practice', model: 'practice', ...answer.usage, stop_reason: 'end' } };
};

const PROVIDERS: Record<'gemini' | 'anthropic' | 'openai_compatible' | 'practice', Provider> = {
  gemini: generateGemini,
  anthropic: generateAnthropic,
  openai_compatible: generateOpenAiCompatible,
  practice,
};

const generate: Handler<'ai.generate'> = async (p, ctx) => {
  const prompt = (p.prompt ?? '').trim();
  if (prompt === '') throw new KilnError('PARAM_INVALID', 'The prompt is empty.', { hint: 'Wire a value into this step, or write the prompt on it.' });
  const result = await PROVIDERS[p.provider]({
    model: (p.model ?? '').trim(),
    prompt,
    system: p.system ?? '',
    json: p.json,
    temperature: p.temperature,
    maxTokens: p.max_tokens,
    baseUrl: (p.base_url ?? '').trim(),
    env: ctx.env,
    fetch: ctx.fetch,
    signal: ctx.signal,
    timeoutMs: Math.max(1000, ctx.remaining(180_000) - 500),
    log: ctx.log,
  });
  let json: unknown = null;
  if (p.json) {
    const parsed = parseJson(result.text, true);
    if (!parsed.ok) throw new KilnError('STEP_FAILED', `The model was asked for JSON, but its answer could not be read as JSON: ${parsed.message}`, { hint: 'Give the step a retry, or state the wanted shape in the prompt.' });
    json = parsed.value;
  }
  return { text: result.text, json, usage: result.usage };
};

export const aiHandlers: Pick<HandlerTable, 'ai.generate'> = { 'ai.generate': generate };
