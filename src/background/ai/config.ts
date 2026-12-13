/** Which AI service answers, and the optional API keys. Kept on this device only; keys are never shown or exported. */
import { read, write } from '../../storage/state';
import { AI_SITES, isAiService, type AiService, type ApiProvider } from '../../shared/ai-sites';
import type { ApiConfig } from './types';

export const AI_SERVICE_KEY = 'ai-service';
/** OpenAI's key keeps the storage name it always had, so keys saved by earlier versions keep working. */
const KEY_STORE: Record<ApiProvider, string> = { openai: 'llm-api', gemini: 'llm-api-gemini', anthropic: 'llm-api-anthropic' };

export async function aiService(): Promise<AiService> {
  const saved = await read<string>(AI_SERVICE_KEY).catch(() => undefined);
  return isAiService(saved) ? saved : 'chatgpt';
}
export async function saveAiService(service: AiService): Promise<void> {
  await write(AI_SERVICE_KEY, service);
}
export const providerFor = (service: AiService): ApiProvider => AI_SITES[service].api.provider;

export async function apiConfigFor(provider: ApiProvider): Promise<ApiConfig | null> {
  const saved = await read<{ key?: string; model?: string } | null>(KEY_STORE[provider]).catch(() => null);
  return saved && saved.key && saved.model ? { provider, key: saved.key, model: saved.model } : null;
}
/** The API key of the service in use, if the person saved one; without it the service's website is used. */
export async function apiConfig(): Promise<ApiConfig | null> {
  return apiConfigFor(providerFor(await aiService()));
}
/** Saves or removes a key. Without a provider it is the key of the service in use. */
export async function saveApiConfig(config: { key: string; model: string } | null, provider?: ApiProvider): Promise<void> {
  const p = provider ?? providerFor(await aiService());
  await write(KEY_STORE[p], config ? { key: config.key, model: config.model } : null);
}
/** Every saved key, for a full reset. */
export async function clearAllApiConfigs(): Promise<void> {
  for (const p of Object.keys(KEY_STORE) as ApiProvider[]) await write(KEY_STORE[p], null);
}
