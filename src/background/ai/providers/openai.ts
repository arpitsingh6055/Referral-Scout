/** OpenAI's Chat Completions API, used only with the person's own key. */
import { AI_SITES } from '../../../shared/ai-sites';
import { AiError, type AiTurn, type ApiConfig } from '../types';
import { postJson } from './http';

/** Reasoning models take an effort level; other models do not accept the parameter. */
export const openAiReasons = (model: string): boolean => /^(o\d|gpt-5)/i.test(model);

export async function askOpenAi(
  prompt: string,
  signal: AbortSignal,
  api: ApiConfig,
  reasoning: boolean,
  history: AiTurn[] = [],
): Promise<string> {
  const json = (await postJson(
    'OpenAI API',
    `${AI_SITES.chatgpt.api.origin}/v1/chat/completions`,
    { authorization: `Bearer ${api.key}` },
    {
      model: api.model,
      messages: [...history.map(t => ({ role: t.role, content: t.text })), { role: 'user', content: prompt }],
      // "medium" is the balance of care and speed.
      ...(reasoning && openAiReasons(api.model) ? { reasoning_effort: 'medium' } : {}),
    },
    signal,
    j => String((j as { error?: { message?: string } }).error?.message ?? ''),
  )) as { choices?: { message?: { content?: unknown; refusal?: unknown }; finish_reason?: string }[] };
  const choice = json.choices?.[0];
  if (typeof choice?.message?.refusal === 'string' && choice.message.refusal)
    throw new AiError('refused', `The model declined to answer: ${choice.message.refusal}`.slice(0, 300));
  if (choice?.finish_reason === 'content_filter') throw new AiError('blocked', 'The request was blocked by OpenAI’s content filter.');
  const text = choice?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new AiError('empty', 'The OpenAI API returned no text.');
  return text;
}
