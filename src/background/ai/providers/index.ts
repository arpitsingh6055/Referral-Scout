/** One entry point for every API client: the router never needs to know which provider it is talking to. */
import type { AiTurn, ApiConfig } from '../types';
import { askAnthropic } from './anthropic';
import { askGemini } from './gemini';
import { askOpenAi, openAiReasons } from './openai';

export async function askApi(
  prompt: string,
  signal: AbortSignal,
  api: ApiConfig,
  reasoning = false,
  history: AiTurn[] = [],
): Promise<string> {
  const provider = api.provider ?? 'openai';
  if (provider === 'gemini') return askGemini(prompt, signal, api, reasoning, history);
  if (provider === 'anthropic') return askAnthropic(prompt, signal, api, reasoning, history);
  return askOpenAi(prompt, signal, api, reasoning, history);
}
/** Whether this key's model can be asked to reason harder. Gemini 3+ and current Claude models always can. */
export function apiReasons(api: ApiConfig): boolean {
  const provider = api.provider ?? 'openai';
  if (provider === 'openai') return openAiReasons(api.model);
  return true;
}
