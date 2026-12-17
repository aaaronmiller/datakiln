/**
 * Providers reached over plain HTTP: Google's Gemini API and any service that
 * speaks the chat-completions format (local model servers, gateways).
 */
import { KilnError } from '../../errors.ts';
import type { ProviderRequest, ProviderResult } from './types.ts';

export const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';

async function postJson(req: ProviderRequest, url: string, headers: Record<string, string>, body: unknown, who: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await req.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: req.signal });
  } catch (err) {
    if (req.signal.aborted) throw new KilnError('TIMEOUT', `${who} did not answer in time.`);
    throw new KilnError('PROVIDER_ERROR', `Could not reach ${who}: ${(err as Error).message}`);
  }
  const raw = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    if (response.ok) throw new KilnError('PROVIDER_ERROR', `${who} sent an answer that is not JSON.`);
  }
  if (!response.ok) {
    const detail = (parsed.error as { message?: string } | undefined)?.message ?? raw.slice(0, 300);
    const hint =
      response.status === 401 || response.status === 403
        ? 'Check the API key in the environment the service runs in.'
        : response.status === 404
          ? 'Check the model name and the service address on the step.'
          : response.status === 429
            ? 'Wait and run again, or give the step retries with a delay.'
            : undefined;
    throw new KilnError('PROVIDER_ERROR', `${who} answered with status ${response.status}: ${detail}`, { hint });
  }
  return parsed;
}

export async function generateGemini(req: ProviderRequest): Promise<ProviderResult> {
  const key = req.env.GEMINI_API_KEY || req.env.GOOGLE_API_KEY;
  if (!key) {
    throw new KilnError('PROVIDER_ERROR', 'No Gemini API key is configured.', {
      hint: 'Set GEMINI_API_KEY in the environment the service runs in and restart it, or choose the practice provider.',
    });
  }
  const model = req.model || req.env.DATAKILN_GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  const base = (req.baseUrl || req.env.DATAKILN_GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const generationConfig: Record<string, unknown> = { maxOutputTokens: req.maxTokens };
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.json) generationConfig.responseMimeType = 'application/json';
  const body: Record<string, unknown> = { contents: [{ role: 'user', parts: [{ text: req.prompt }] }], generationConfig };
  if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };

  const data = await postJson(req, `${base}/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, body, 'Gemini');
  const candidates = (data.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] | undefined) ?? [];
  const first = candidates[0];
  if (!first) {
    const reason = (data.promptFeedback as { blockReason?: string } | undefined)?.blockReason;
    throw new KilnError('PROVIDER_ERROR', reason ? `Gemini declined the prompt (${reason}).` : 'Gemini returned no answer.');
  }
  const text = (first.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('');
  if (first.finishReason === 'MAX_TOKENS') req.log('warn', 'The answer reached the maximum length and was cut off. Raise the maximum on the step for a complete answer.');
  if (text === '' && first.finishReason && first.finishReason !== 'STOP') throw new KilnError('PROVIDER_ERROR', `Gemini stopped without an answer (${first.finishReason}).`);
  const usage = (data.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number } | undefined) ?? {};
  return {
    text,
    usage: { provider: 'gemini', model, input_tokens: usage.promptTokenCount ?? 0, output_tokens: usage.candidatesTokenCount ?? 0, stop_reason: first.finishReason ?? '' },
  };
}

export async function generateOpenAiCompatible(req: ProviderRequest): Promise<ProviderResult> {
  const base = (req.baseUrl || req.env.DATAKILN_OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = req.model || req.env.DATAKILN_OPENAI_MODEL || '';
  if (!model) throw new KilnError('PARAM_INVALID', 'Choose a model for this step.', { hint: 'Services in the chat-completions format have no common default model.' });
  const key = req.env.DATAKILN_OPENAI_API_KEY || req.env.OPENAI_API_KEY;
  const messages: { role: string; content: string }[] = [];
  if (req.system) messages.push({ role: 'system', content: req.system });
  messages.push({ role: 'user', content: req.prompt });
  const body: Record<string, unknown> = { model, messages, max_tokens: req.maxTokens };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.json) body.response_format = { type: 'json_object' };

  const data = await postJson(req, `${base}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, body, 'The model service');
  const choice = (data.choices as { message?: { content?: string | null }; finish_reason?: string }[] | undefined)?.[0];
  if (!choice) throw new KilnError('PROVIDER_ERROR', 'The model service returned no answer.');
  if (choice.finish_reason === 'length') req.log('warn', 'The answer reached the maximum length and was cut off. Raise the maximum on the step for a complete answer.');
  const usage = (data.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined) ?? {};
  return {
    text: choice.message?.content ?? '',
    usage: {
      provider: 'openai_compatible',
      model: typeof data.model === 'string' ? data.model : model,
      input_tokens: usage.prompt_tokens ?? 0,
      output_tokens: usage.completion_tokens ?? 0,
      stop_reason: choice.finish_reason ?? '',
    },
  };
}
