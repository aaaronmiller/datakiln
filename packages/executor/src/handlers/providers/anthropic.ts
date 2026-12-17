/** Claude, through the official SDK. Credentials come from the environment only. */
import Anthropic from '@anthropic-ai/sdk';
import { KilnError } from '../../errors.ts';
import type { ProviderRequest, ProviderResult } from './types.ts';

export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5';

/** Models whose policy declines can be re-run on another model inside the same request. */
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);

const CREDENTIAL_HINT = 'Set ANTHROPIC_API_KEY in the environment the service runs in (or sign in with `ant auth login`), then restart it.';

function providerError(err: unknown): KilnError {
  if (err instanceof KilnError) return err;
  if (err instanceof Anthropic.AuthenticationError) return new KilnError('PROVIDER_ERROR', 'Anthropic rejected the credentials.', { hint: CREDENTIAL_HINT });
  if (err instanceof Anthropic.PermissionDeniedError) return new KilnError('PROVIDER_ERROR', `Anthropic refused access: ${err.message}`);
  if (err instanceof Anthropic.NotFoundError) return new KilnError('PROVIDER_ERROR', `Anthropic does not know this model: ${err.message}`, { hint: 'Check the model name on the step.' });
  if (err instanceof Anthropic.RateLimitError) return new KilnError('PROVIDER_ERROR', 'Anthropic is rate limiting this account.', { hint: 'Wait and run again, or give the step retries with a delay.' });
  if (err instanceof Anthropic.BadRequestError) return new KilnError('PROVIDER_ERROR', `Anthropic rejected the request: ${err.message}`);
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new KilnError('TIMEOUT', 'Anthropic did not answer in time.');
  if (err instanceof Anthropic.APIConnectionError) return new KilnError('PROVIDER_ERROR', `Could not reach Anthropic: ${err.message}`);
  if (err instanceof Anthropic.APIError) return new KilnError('PROVIDER_ERROR', `Anthropic answered with an error (${err.status ?? 'no status'}): ${err.message}`);
  if (err instanceof Anthropic.AnthropicError) return new KilnError('PROVIDER_ERROR', err.message, { hint: CREDENTIAL_HINT });
  return new KilnError('PROVIDER_ERROR', err instanceof Error ? err.message : String(err));
}

export async function generateAnthropic(req: ProviderRequest): Promise<ProviderResult> {
  const model = req.model || req.env.DATAKILN_ANTHROPIC_MODEL || ANTHROPIC_DEFAULT_MODEL;
  const instructions = [req.system, req.json ? 'Respond with a single valid JSON value and nothing else: no prose and no code fence.' : ''].filter(Boolean).join('\n\n');
  if (req.temperature !== undefined) req.log('info', 'Temperature is not sent to Anthropic models; current models do not accept it.');
  try {
    const client = new Anthropic({
      ...(req.env.ANTHROPIC_API_KEY ? { apiKey: req.env.ANTHROPIC_API_KEY } : {}),
      ...(req.env.ANTHROPIC_BASE_URL ? { baseURL: req.env.ANTHROPIC_BASE_URL } : {}),
      fetch: req.fetch,
      timeout: req.timeoutMs,
    });
    const fallback = FALLBACK_MODELS.has(model);
    const message = await client.beta.messages
      .stream(
        {
          model,
          max_tokens: req.maxTokens,
          messages: [{ role: 'user', content: req.prompt }],
          ...(instructions ? { system: instructions } : {}),
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal: req.signal },
      )
      .finalMessage();

    if (message.stop_reason === 'refusal') {
      const category = message.stop_details?.category;
      throw new KilnError('PROVIDER_ERROR', `The model declined this request${category ? ` (${category})` : ''}.`, { hint: 'Reword the prompt, or choose another model for this step.' });
    }
    if (message.stop_reason === 'max_tokens') req.log('warn', 'The answer reached the maximum length and was cut off. Raise the maximum on the step for a complete answer.');
    let text = '';
    for (const block of message.content) {
      if (block.type === 'text') text += block.text;
    }
    return {
      text,
      usage: { provider: 'anthropic', model: message.model, input_tokens: message.usage.input_tokens, output_tokens: message.usage.output_tokens, stop_reason: message.stop_reason ?? '' },
    };
  } catch (err) {
    throw providerError(err);
  }
}
