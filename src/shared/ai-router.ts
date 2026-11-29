/**
 * Gate 6 — Local-First AI Provider Router, Token/Cost Estimator, Key Masking & Consent Guard (v0.62.0).
 *
 * Supported providers:
 * - none: 100% offline deterministic rules & templates
 * - chrome-builtin: Chrome Prompt API (LanguageModel / ai.languageModel), feature-detected
 * - local-openai: Localhost OpenAI-compatible runtime (Ollama / LM Studio on 127.0.0.1 / localhost)
 * - openai-api: User-supplied OpenAI API key (requires optional origin permission & explicit data consent)
 * - gemini-api: User-supplied Google Gemini API key (requires optional origin permission & explicit data consent)
 * - anthropic-api: User-supplied Anthropic Claude API key (requires optional origin permission & explicit data consent)
 * - chatgpt-web: Optional visible chatgpt.com browser session fallback (requires explicit consent)
 */

export type AiProviderId = 'none' | 'chrome-builtin' | 'local-openai' | 'openai-api' | 'gemini-api' | 'anthropic-api' | 'chatgpt-web';

export interface AiConsentRecord {
  granted: boolean;
  provider: AiProviderId;
  grantedAt?: number;
  dataCategories: ('resume-text' | 'job-description' | 'form-labels' | 'message-context')[];
}

export interface AiProviderConfig {
  provider: AiProviderId;
  model: string;
  apiKey?: string;
  localBaseUrl?: string;
  consent?: AiConsentRecord;
}

export interface AiProviderDescriptor {
  id: AiProviderId;
  label: string;
  isLocal: boolean;
  requiresKey: boolean;
  defaultModel: string;
  suggestedModels: readonly string[];
  requiredOrigin?: string;
  privacySummary: string;
}

export const AI_PROVIDER_DESCRIPTORS: Record<AiProviderId, AiProviderDescriptor> = {
  none: {
    id: 'none',
    label: 'Offline Templates & Rules Only',
    isLocal: true,
    requiresKey: false,
    defaultModel: 'deterministic',
    suggestedModels: ['deterministic'],
    privacySummary: 'No text leaves your device. Uses Answer Bank rules and local reply templates.',
  },
  'chrome-builtin': {
    id: 'chrome-builtin',
    label: 'Chrome Built-in AI (Gemini Nano)',
    isLocal: true,
    requiresKey: false,
    defaultModel: 'prompt-api',
    suggestedModels: ['prompt-api'],
    privacySummary: 'Runs on-device via browser Prompt API when supported by your browser.',
  },
  'local-openai': {
    id: 'local-openai',
    label: 'Local AI Server (Ollama / LM Studio)',
    isLocal: true,
    requiresKey: false,
    defaultModel: 'llama3.2',
    suggestedModels: ['llama3.2', 'qwen2.5:7b', 'mistral'],
    requiredOrigin: 'http://127.0.0.1/*',
    privacySummary: 'Sends prompts only to your loopback local server (127.0.0.1 / localhost).',
  },
  'openai-api': {
    id: 'openai-api',
    label: 'OpenAI API (Bring Your Own Key)',
    isLocal: false,
    requiresKey: true,
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-5-mini'],
    requiredOrigin: 'https://api.openai.com/*',
    privacySummary: 'Sends only the active prompt context directly to api.openai.com using your API key.',
  },
  'gemini-api': {
    id: 'gemini-api',
    label: 'Google Gemini API (Bring Your Own Key)',
    isLocal: false,
    requiresKey: true,
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    requiredOrigin: 'https://generativelanguage.googleapis.com/*',
    privacySummary: 'Sends only the active prompt context directly to generativelanguage.googleapis.com using your key.',
  },
  'anthropic-api': {
    id: 'anthropic-api',
    label: 'Anthropic Claude API (Bring Your Own Key)',
    isLocal: false,
    requiresKey: true,
    defaultModel: 'claude-haiku-4-5',
    suggestedModels: ['claude-haiku-4-5', 'claude-sonnet-4-5'],
    requiredOrigin: 'https://api.anthropic.com/*',
    privacySummary: 'Sends only the active prompt context directly to api.anthropic.com using your key.',
  },
  'chatgpt-web': {
    id: 'chatgpt-web',
    label: 'ChatGPT Web Session (Optional Browser Tab)',
    isLocal: false,
    requiresKey: false,
    defaultModel: 'chatgpt-web',
    suggestedModels: ['chatgpt-web'],
    requiredOrigin: 'https://chatgpt.com/*',
    privacySummary: 'Uses your signed-in chatgpt.com browser tab after explicit consent. Never runs silently on blocked sites.',
  },
};

export function maskApiKey(key: string | undefined): string {
  const clean = (key ?? '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function validateApiKeyFormat(provider: AiProviderId, key: string): { ok: boolean; error?: string } {
  const clean = key.trim();
  if (!AI_PROVIDER_DESCRIPTORS[provider].requiresKey) return { ok: true };
  if (clean.length < 20) return { ok: false, error: 'API key looks too short (expected at least 20 characters).' };
  if (/\s/.test(clean)) return { ok: false, error: 'API key cannot contain spaces or line breaks.' };
  if (provider === 'openai-api' && !clean.startsWith('sk-')) {
    return { ok: false, error: 'OpenAI API keys normally start with "sk-". Check the key and try again.' };
  }
  if (provider === 'anthropic-api' && !clean.startsWith('sk-ant-')) {
    return { ok: false, error: 'Anthropic API keys normally start with "sk-ant-". Check the key and try again.' };
  }
  if (provider === 'gemini-api' && !/^AIza[0-9A-Za-z_-]{16,}$/.test(clean)) {
    return { ok: false, error: 'Gemini API keys normally start with "AIza". Check the key and try again.' };
  }
  return { ok: true };
}

export function validateLocalEndpointUrl(rawUrl: string): { ok: boolean; normalized?: string; error?: string } {
  const candidate = (rawUrl || 'http://127.0.0.1:11434/v1').trim().replace(/\/+$/, '');
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { ok: false, error: 'Local endpoint must use http:// or https://' };
    }
    const host = u.hostname.toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') {
      return { ok: false, error: 'For safety, local AI servers are restricted to localhost / 127.0.0.1 loopback addresses.' };
    }
    return { ok: true, normalized: u.toString().replace(/\/+$/, '') };
  } catch {
    return { ok: false, error: 'Invalid local server URL.' };
  }
}

export function estimateTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

export interface CostEstimate {
  inputTokens: number;
  estimatedOutputTokens: number;
  estimatedUsd: number;
  estimatedInr: number;
  isFreeLocal: boolean;
}

const RATE_PER_M_TOKENS_USD: Record<string, { in: number; out: number }> = {
  'gpt-4o-mini': { in: 0.15, out: 0.6 },
  'gpt-4.1-mini': { in: 0.4, out: 1.6 },
  'gpt-5-mini': { in: 0.25, out: 2.0 },
  'gemini-2.5-flash': { in: 0.15, out: 0.6 },
  'gemini-2.5-pro': { in: 1.25, out: 5.0 },
  'claude-haiku-4-5': { in: 0.8, out: 4.0 },
  'claude-sonnet-4-5': { in: 3.0, out: 15.0 },
};

export function estimateRequestCost(provider: AiProviderId, model: string, inputText: string, estimatedOutputTokens = 350): CostEstimate {
  const inputTokens = estimateTokens(inputText);
  if (AI_PROVIDER_DESCRIPTORS[provider].isLocal || provider === 'chatgpt-web') {
    return { inputTokens, estimatedOutputTokens, estimatedUsd: 0, estimatedInr: 0, isFreeLocal: true };
  }
  const rates = RATE_PER_M_TOKENS_USD[model] ?? { in: 0.5, out: 1.5 };
  const usd = (inputTokens / 1_000_000) * rates.in + (estimatedOutputTokens / 1_000_000) * rates.out;
  const roundedUsd = Math.round(usd * 100000) / 100000;
  const inr = Math.round(roundedUsd * 86 * 1000) / 1000;
  return { inputTokens, estimatedOutputTokens, estimatedUsd: roundedUsd, estimatedInr: inr, isFreeLocal: false };
}

export interface BuiltInAiAvailability {
  available: boolean;
  reason: string;
}

export async function detectChromeBuiltInAi(): Promise<BuiltInAiAvailability> {
  const g = globalThis as unknown as {
    LanguageModel?: { availability?: () => Promise<string>; create?: () => Promise<unknown> };
    ai?: { languageModel?: { capabilities?: () => Promise<{ available?: string }>; create?: () => Promise<unknown> } };
  };
  try {
    if (typeof g.LanguageModel?.availability === 'function') {
      const state = await g.LanguageModel.availability();
      const ok = state === 'available' || state === 'readily' || state === 'downloadable' || state === 'after-download';
      return { available: ok, reason: `Chrome LanguageModel API status: ${state}` };
    }
    if (typeof g.ai?.languageModel?.capabilities === 'function') {
      const caps = await g.ai.languageModel.capabilities();
      const avail = caps?.available ?? 'no';
      return { available: avail !== 'no', reason: `Chrome ai.languageModel status: ${avail}` };
    }
  } catch (e) {
    return { available: false, reason: e instanceof Error ? e.message : 'Built-in AI probe failed.' };
  }
  return { available: false, reason: 'Chrome Built-in Prompt API is not available in this browser.' };
}

export function sanitizeTextAgainstSecret(text: string, secret?: string): string {
  let clean = text;
  if (secret && secret.trim().length >= 8) {
    clean = clean.split(secret.trim()).join('[REDACTED_API_KEY]');
  }
  return clean.replace(/(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,})/g, '[REDACTED_API_KEY]');
}

export function assertCloudConsent(config: AiProviderConfig): void {
  const desc = AI_PROVIDER_DESCRIPTORS[config.provider];
  if (desc.isLocal) return;
  if (!config.consent?.granted || config.consent.provider !== config.provider) {
    throw new Error(`Data-transfer consent required before calling ${desc.label}. Review disclosure and grant consent in Settings.`);
  }
}

export interface AiCompletionResult {
  text: string;
  provider: AiProviderId;
  model: string;
  estimate: CostEstimate;
}

export async function invokeStructuredAiPrompt(
  config: AiProviderConfig,
  prompt: string,
  options: { signal?: AbortSignal; maxTokens?: number; systemPrompt?: string } = {},
): Promise<AiCompletionResult> {
  const maxTokens = options.maxTokens ?? 1200;
  const estimate = estimateRequestCost(config.provider, config.model, prompt, maxTokens);

  if (config.provider === 'none') {
    throw new Error('AI provider is set to offline rules only.');
  }

  assertCloudConsent(config);

  if (config.provider === 'chrome-builtin') {
    const g = globalThis as unknown as {
      LanguageModel?: {
        create: (opts?: Record<string, unknown>) => Promise<{ prompt: (q: string) => Promise<string>; destroy?: () => void }>;
      };
      ai?: {
        languageModel?: {
          create: (opts?: Record<string, unknown>) => Promise<{ prompt: (q: string) => Promise<string>; destroy?: () => void }>;
        };
      };
    };
    const factory = g.LanguageModel?.create ? g.LanguageModel : g.ai?.languageModel;
    if (!factory?.create) {
      throw new Error('Chrome Built-in AI is not available in this browser.');
    }
    const session = await factory.create(options.systemPrompt ? { systemPrompt: options.systemPrompt } : undefined);
    try {
      const text = await session.prompt(prompt);
      return { text: String(text).trim(), provider: 'chrome-builtin', model: 'chrome-prompt-api', estimate };
    } finally {
      session.destroy?.();
    }
  }

  if (config.provider === 'local-openai') {
    const ep = validateLocalEndpointUrl(config.localBaseUrl ?? 'http://127.0.0.1:11434/v1');
    if (!ep.ok || !ep.normalized) throw new Error(ep.error ?? 'Invalid local AI URL.');
    const endpoint = ep.normalized.endsWith('/chat/completions') ? ep.normalized : `${ep.normalized}/chat/completions`;
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.model || 'llama3.2',
        messages: [...(options.systemPrompt ? [{ role: 'system', content: options.systemPrompt }] : []), { role: 'user', content: prompt }],
        max_tokens: maxTokens,
        temperature: 0.3,
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!r.ok) throw new Error(`Local AI server returned HTTP ${r.status}. Ensure Ollama/LM Studio is running.`);
    const json = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    const text = json.choices?.[0]?.message?.content?.trim() ?? '';
    if (!text) throw new Error('Local AI server returned an empty reply.');
    return { text, provider: 'local-openai', model: config.model || 'llama3.2', estimate };
  }

  if (config.provider === 'openai-api') {
    const keyCheck = validateApiKeyFormat('openai-api', config.apiKey ?? '');
    if (!keyCheck.ok) throw new Error(keyCheck.error);
    const key = config.apiKey!.trim();
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: config.model || 'gpt-4o-mini',
        messages: [...(options.systemPrompt ? [{ role: 'system', content: options.systemPrompt }] : []), { role: 'user', content: prompt }],
        max_completion_tokens: maxTokens,
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!r.ok) {
      const body = sanitizeTextAgainstSecret(await r.text().catch(() => ''), key);
      throw new Error(`OpenAI API error (${r.status}): ${body.slice(0, 160)}`);
    }
    const json = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    const text = json.choices?.[0]?.message?.content?.trim() ?? '';
    if (!text) throw new Error('OpenAI API returned an empty response.');
    return { text, provider: 'openai-api', model: config.model || 'gpt-4o-mini', estimate };
  }

  if (config.provider === 'gemini-api') {
    const keyCheck = validateApiKeyFormat('gemini-api', config.apiKey ?? '');
    if (!keyCheck.ok) throw new Error(keyCheck.error);
    const key = config.apiKey!.trim();
    const model = config.model || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const combinedPrompt = options.systemPrompt ? `${options.systemPrompt}\n\n${prompt}` : prompt;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: combinedPrompt }] }],
        generationConfig: { maxOutputTokens: maxTokens, temperature: 0.3 },
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!r.ok) {
      const body = sanitizeTextAgainstSecret(await r.text().catch(() => ''), key);
      throw new Error(`Gemini API error (${r.status}): ${body.slice(0, 160)}`);
    }
    const json = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text =
      json.candidates?.[0]?.content?.parts
        ?.map(p => p.text ?? '')
        .join('')
        .trim() ?? '';
    if (!text) throw new Error('Gemini API returned an empty response.');
    return { text, provider: 'gemini-api', model, estimate };
  }

  if (config.provider === 'anthropic-api') {
    const keyCheck = validateApiKeyFormat('anthropic-api', config.apiKey ?? '');
    if (!keyCheck.ok) throw new Error(keyCheck.error);
    const key = config.apiKey!.trim();
    const model = config.model || 'claude-haiku-4-5';
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        ...(options.systemPrompt ? { system: options.systemPrompt } : {}),
        messages: [{ role: 'user', content: prompt }],
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!r.ok) {
      const body = sanitizeTextAgainstSecret(await r.text().catch(() => ''), key);
      throw new Error(`Anthropic API error (${r.status}): ${body.slice(0, 160)}`);
    }
    const json = (await r.json()) as { content?: { type?: string; text?: string }[] };
    const text =
      json.content
        ?.filter(b => b.type === 'text')
        .map(b => b.text ?? '')
        .join('')
        .trim() ?? '';
    if (!text) throw new Error('Anthropic API returned an empty response.');
    return { text, provider: 'anthropic-api', model, estimate };
  }

  throw new Error('chatgpt-web tasks must run through the ChatGPT browser session runner.');
}
