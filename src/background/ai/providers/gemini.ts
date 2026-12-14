/**
 * Google's Gemini API (generateContent), used only with the person's own key.
 *
 * Checked against Google's documentation in December 2026: Gemini 3 and later models take `thinkingLevel` and cannot
 * switch thinking off; Gemini 2.5 models take `thinkingBudget` instead, and sending both is an error. The reply's
 * parts marked `thought` are summaries of the model's reasoning and are never part of the answer.
 */
import { AI_SITES } from '../../../shared/ai-sites';
import { AiError, type AiTurn, type ApiConfig } from '../types';
import { postJson } from './http';

const usesBudget = (model: string): boolean => /^gemini-(1|2)\./i.test(model);

export function geminiThinking(model: string, reasoning: boolean): Record<string, unknown> | undefined {
  if (usesBudget(model)) return reasoning ? { thinkingBudget: -1 } : undefined; // -1: the model decides how long
  return { thinkingLevel: reasoning ? 'medium' : 'low' };
}

interface GeminiReply {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

export async function askGemini(
  prompt: string,
  signal: AbortSignal,
  api: ApiConfig,
  reasoning: boolean,
  history: AiTurn[] = [],
): Promise<string> {
  const thinkingConfig = geminiThinking(api.model, reasoning);
  const json = (await postJson(
    'Gemini API',
    `${AI_SITES.gemini.api.origin}/v1beta/models/${encodeURIComponent(api.model)}:generateContent`,
    { 'x-goog-api-key': api.key },
    {
      contents: [
        ...history.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.text }] })),
        { role: 'user', parts: [{ text: prompt }] },
      ],
      ...(thinkingConfig ? { generationConfig: { thinkingConfig } } : {}),
    },
    signal,
    j => String((j as { error?: { message?: string } }).error?.message ?? ''),
  )) as GeminiReply;
  if (json.promptFeedback?.blockReason) throw new AiError('blocked', `Gemini blocked the request (${json.promptFeedback.blockReason}).`);
  const candidate = json.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter(p => !p.thought && typeof p.text === 'string')
    .map(p => p.text)
    .join('');
  if (!text.trim()) {
    const reason = candidate?.finishReason;
    if (reason && /SAFETY|BLOCKLIST|PROHIBITED|SPII|RECITATION/i.test(reason))
      throw new AiError('blocked', `Gemini stopped its answer (${reason}).`);
    throw new AiError('empty', `The Gemini API returned no text${reason ? ` (${reason})` : ''}.`);
  }
  return text;
}
