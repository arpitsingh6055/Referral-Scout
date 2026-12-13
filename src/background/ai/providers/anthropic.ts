/**
 * Anthropic's Messages API, used only with the person's own key.
 *
 * Plain HTTP rather than the SDK, like the other two clients: one dependency-free pattern for all three, inside a
 * Manifest V3 service worker whose bundle is checked at build time. Calls from a browser need the
 * `anthropic-dangerous-direct-browser-access` header; the key is the person's own and stays on their device.
 *
 * Current models think adaptively and cannot switch thinking off, so the only setting is the effort. Claude Opus 5.5,
 * Claude Sonnet 5.5 and the Fable models can decline a request; for those, Anthropic's server-side fallback is on, so
 * a declined request is answered by the model Anthropic picks for that kind of refusal.
 */
import { AI_SITES } from '../../../shared/ai-sites';
import { AiError, type AiTurn, type ApiConfig } from '../types';
import { postJson } from './http';

export const ANTHROPIC_VERSION = '2026-10-21';
const takesEffort = (model: string): boolean => /^claude-(opus|sonnet|haiku|fable|mythos)-(5|4-[5-8])/i.test(model);
const hasFallbacks = (model: string): boolean => /^claude-(opus-5(-5)?|sonnet-5-5|fable-5-[12])$/i.test(model);

interface AnthropicReply {
  content?: { type: string; text?: string }[];
  stop_reason?: string;
  stop_details?: { category?: string; explanation?: string } | null;
}

export async function askAnthropic(
  prompt: string,
  signal: AbortSignal,
  api: ApiConfig,
  reasoning: boolean,
  history: AiTurn[] = [],
): Promise<string> {
  const fallbacks = hasFallbacks(api.model);
  const json = (await postJson(
    'Anthropic API',
    `${AI_SITES.claude.api.origin}/v1/messages`,
    {
      'x-api-key': api.key,
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(fallbacks ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    {
      model: api.model,
      max_tokens: 16000,
      messages: [...history.map(t => ({ role: t.role, content: t.text })), { role: 'user', content: prompt }],
      ...(takesEffort(api.model) ? { output_config: { effort: reasoning ? 'medium' : 'low' } } : {}),
      ...(fallbacks ? { fallbacks: 'default' } : {}),
    },
    signal,
    j => String((j as { error?: { message?: string } }).error?.message ?? ''),
  )) as AnthropicReply;
  if (json.stop_reason === 'refusal') {
    const why = json.stop_details?.explanation || json.stop_details?.category || '';
    throw new AiError('refused', `Claude declined this request${why ? `: ${why}` : '.'}`.slice(0, 300));
  }
  const text = (json.content ?? [])
    .filter(b => b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join('');
  if (!text.trim()) throw new AiError('empty', `The Anthropic API returned no text${json.stop_reason ? ` (${json.stop_reason})` : ''}.`);
  return text;
}
