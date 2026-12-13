/**
 * The one door to every AI model: ChatGPT, Gemini or Claude, through the person's own signed-in website by default,
 * or through that provider's API when they saved their own key.
 *
 * Every feature calls `askAi` and nothing else. The router here does what is the same for every model: the budget and
 * its cooldown, the developer log, the trace, the health note the panel warns with, and the choice of transport. What
 * differs lives behind it: `web-chat.ts` (+ the page drivers in src/content/ai-sites.ts) for the websites, and one
 * client per provider in `providers/`. A new model is a new driver or client, never a change to a caller.
 */
import { inlineAttachment } from '../../shared/attachment';
import { devLog, splitSent } from '../../shared/devlog';
import { write as writeState } from '../../storage/state';
import { get, put } from '../../storage/database';
import { type AiPriority, budgetLine, mayAsk, recordCall, recordLimitHit, recordSuccess, thinkingAllowed } from '../../shared/ai-budget';
import { aiBudget, saveAiBudget } from '../ai-budget-store';
import { AI_SITES } from '../../shared/ai-sites';
import { aiService, apiConfig } from './config';
import { apiReasons, askApi } from './providers';
import { aiJobId, askWeb } from './web-chat';
import { AiError, type AiJobKind, type AiTurn, type AskLimits, type AskTraceInfo } from './types';

export * from './types';
export {
  aiService,
  saveAiService,
  apiConfig,
  apiConfigFor,
  saveApiConfig,
  clearAllApiConfigs,
  providerFor,
  AI_SERVICE_KEY,
} from './config';
export { askApi } from './providers';
export {
  aiJobId,
  clearAiJobs,
  closeTaskTab,
  invalidateAiJob,
  pruneAiJobs,
  recoverDossier,
  recoverLatestAiReply,
  registerAiMessages,
  type AiStage,
} from './web-chat';

/** Whether the last AI task could be sent and read back, so the panel can warn before the next one fails. */
export const AI_HEALTH_KEY = 'ai-health';
export interface AiHealth {
  ok: boolean;
  at: number;
  error?: string;
}
const PAGE_TROUBLE =
  /cannot be verified|composer|message box|send button|hydration|handshake|content script|prompt part|not visible|did not start the DOM task/i;
/** Only a genuine usage-limit banner on the site or an HTTP 429 from an API may start a cooldown. */
export const GENUINE_LIMIT_ERROR =
  /(ChatGPT|Gemini|Claude) reports a usage limit|you['’]?ve reached.*limit|usage cap reached|rate limit.*reached|too many requests|rate or spending limit|\b429\b/i;

/**
 * Whether this task can really have thinking mode, rather than whether it asked for one.
 *
 * The budget layer refuses thinking mode on the plans that do not include it, and that refusal used to happen
 * after the panel had already told the person their essay was being reasoned about. Callers ask here first so what
 * they display is what will happen.
 */
export async function thinkingAvailable(kind: AiJobKind = 'LEGACY'): Promise<boolean> {
  const api = await apiConfig();
  // Through an API, reasoning is a parameter rather than a button on a page, and only some models take it.
  if (api) return apiReasons(api);
  const budget = await aiBudget();
  return thinkingAllowed(budget.tier, kind, true);
}

/**
 * APIs keep no conversation, so a repair asked "in the same conversation" (the profile summary's format repair) is
 * sent with the question and answer it repairs. Only those are kept, under the question's task id.
 */
const turnKey = (id: string) => `ai-api-turn:${id}`;
async function historyFor(parentId: string): Promise<AiTurn[]> {
  if (!parentId) return [];
  const saved = (await get('meta', turnKey(parentId)).catch(() => undefined)) as
    { value?: { prompt?: string; reply?: string } } | undefined;
  const v = saved?.value;
  return v?.prompt && v.reply
    ? [
        { role: 'user', text: v.prompt },
        { role: 'assistant', text: v.reply },
      ]
    : [];
}

/**
 * Asks the AI the person chose. `kind`, `owner` and `parentId` name the task, so the same question is never sent
 * twice and a repair goes to the conversation it repairs; `limits` holds the waits, thinking and priority.
 */
export async function askAi(
  prompt: string,
  signal: AbortSignal,
  kind: AiJobKind = 'LEGACY',
  owner = '',
  parentId = '',
  limits?: AskLimits,
): Promise<string> {
  // Interactive user clicks and the one-off profile dossier bypass internal background-automation caps;
  // only background automation spends from the rolling background budget (and only when a response succeeds).
  const budget = await aiBudget();
  const priority: AiPriority = limits?.priority ?? (kind === 'BUILD_DOSSIER' ? 'interactive' : 'background');
  const verdict = mayAsk(budget, Date.now(), priority);
  if (!verdict.ok) throw new Error(budgetLine(budget));
  const cappedThinking = limits && limits.thinking !== undefined ? thinkingAllowed(budget.tier, kind, limits.thinking) : !!limits?.thinking;
  const capped = limits && limits.thinking !== undefined ? { ...limits, thinking: cappedThinking } : limits;
  const startedAt = Date.now();
  const service = await aiService().catch(() => 'chatgpt' as const);
  const api = await apiConfig().catch(() => null);
  const transport: AskTraceInfo['transport'] = api ? 'api' : `${service}-web`;
  const model = api ? `${api.provider}:${api.model}` : `${service}-web:${budget.tier}`;
  const mode: AskTraceInfo['mode'] = api
    ? cappedThinking && apiReasons(api)
      ? 'api-reasoning'
      : 'api-standard'
    : cappedThinking
      ? `${service}-thinking`
      : `${service}-instant`;
  // Developer mode: exactly what goes to the AI, the typed words and the attached file apart, before it is sent.
  const what = limits?.dev?.title ?? kind;
  const devTags = { run: limits?.dev?.run, step: limits?.dev?.step };
  const sent = splitSent(prompt);
  void devLog({
    kind: 'sent',
    title: `${what} · ${mode}`,
    ext: 'txt',
    ...devTags,
    body: () =>
      `JOB KIND: ${kind}\nOWNER: ${owner || '-'}\nTRANSPORT: ${transport} (${model})\nMODE: ${mode}${limits?.thinking && !cappedThinking ? ' (thinking was asked for but this plan does not allow it)' : ''}\nCHARACTERS: ${prompt.length}${sent.file ? ` (message ${sent.words.length}, attached file "${sent.file.name}" ${sent.file.text.length})` : ''}\n\n----- MESSAGE -----\n${sent.words}`,
  });
  if (sent.file) void devLog({ kind: 'sent-file', title: `${what} · ${sent.file.name}`, ext: 'txt', ...devTags, body: sent.file.text });
  const trace = (rawResponse: string, error?: string): void =>
    limits?.onTrace?.({
      transport,
      model,
      mode,
      thinking: cappedThinking,
      promptChars: prompt.length,
      estimatedTokens: Math.ceil(prompt.length / 4),
      rawResponse,
      durationMs: Date.now() - startedAt,
      ...(error !== undefined ? { error } : {}),
    });
  try {
    let text: string;
    if (api) {
      // An API has no message box to attach a file to: the page capture goes inline.
      const question = inlineAttachment(prompt);
      text = await askApi(question, signal, api, !!capped?.thinking, await historyFor(parentId));
      if (kind === 'BUILD_DOSSIER') {
        const id = await aiJobId(prompt, kind, owner, parentId);
        await put('meta', { id: turnKey(id), value: { prompt: question, reply: text, at: Date.now() } }).catch(() => undefined);
      }
    } else text = await askWeb(prompt, signal, kind, owner, parentId, capped, service);
    void devLog({
      kind: 'reply',
      title: `${what} · ${Math.round((Date.now() - startedAt) / 100) / 10}s`,
      ext: 'txt',
      ...devTags,
      body: text,
    });
    trace(text);
    const updated = priority === 'background' ? recordSuccess(recordCall(budget)) : recordSuccess(budget);
    await saveAiBudget(updated);
    await writeState(AI_HEALTH_KEY, { ok: true, at: Date.now() } satisfies AiHealth).catch(() => undefined);
    return text;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    void devLog({
      kind: 'reply',
      title: `${what} · failed`,
      ext: 'txt',
      ...devTags,
      body: `NO REPLY after ${Date.now() - startedAt} ms: ${message}`,
    });
    trace('', message);
    // Failed, aborted, or timed-out runs must NOT burn background quota; only a genuine limit sets a cooldown.
    if ((e instanceof AiError && e.code === 'rate_limit') || GENUINE_LIMIT_ERROR.test(message)) await saveAiBudget(recordLimitHit(budget));
    // Only failures that point at the chat page itself, not a slow answer or a sign-in.
    if (!api && PAGE_TROUBLE.test(message))
      await writeState(AI_HEALTH_KEY, { ok: false, at: Date.now(), error: message.slice(0, 300) } satisfies AiHealth).catch(
        () => undefined,
      );
    throw e;
  }
}

/** The name of the AI in use, for messages the person reads. */
export async function aiName(): Promise<string> {
  return AI_SITES[await aiService().catch(() => 'chatgpt' as const)].name;
}
