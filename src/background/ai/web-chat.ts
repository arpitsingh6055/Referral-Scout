/**
 * The website transport: a question typed into the person's own signed-in AI chat (ChatGPT, Gemini or Claude) in a
 * background tab, and the answer read back from the page. Every question is a durable task, saved at each step, so a
 * lost message or a restarted worker never sends the same question twice. The page side is `src/content/network-ai.ts`
 * with one driver per site in `src/content/ai-sites.ts`.
 *
 * Only `askAi` (./index.ts) calls into this file.
 */
import { z } from 'zod';
import { all, put, remove } from '../../storage/database';
import { read } from '../../storage/state';
import { closeWorkTab, openManagedTab, releaseBackgroundGuard, type ManagedTabHandle } from '../network-browser';
import { publishProgressTask } from '../../shared/progress-store';
import { validatedDossier } from '../../shared/dossier';
import { AI_SITES, aiServiceForUrl, type AiService } from '../../shared/ai-sites';
import { chatGptMode } from '../chatgpt-mode';
import type { AiJobKind, AskLimits } from './types';

export type AiStage =
  | 'queued'
  | 'tab_opened'
  | 'current_document_ready'
  | 'temporary_chat_verified'
  | 'temporary_chat_skipped'
  | 'thinking_verified'
  | 'thinking_skipped'
  | 'thinking_unverified'
  | 'composer_stable'
  | 'file_attached'
  | 'file_inlined'
  | 'prompt_inserted'
  | 'insertion_verified'
  | 'send_clicked'
  | 'user_turn_verified'
  | 'assistant_streaming'
  | 'completion_verified'
  | 'response_extracted'
  | 'failed'
  | 'uncertain';
export interface AiJob {
  id: string;
  kind: AiJobKind;
  owner: string;
  /** The website the question went to. Tasks saved before Gemini and Claude existed went to ChatGPT. */
  service?: AiService;
  tab?: number;
  documentId?: string;
  createdAt: number;
  updatedAt: number;
  stage: AiStage;
  prompt: string;
  /** Ask the site to think before answering (ChatGPT's "Think" switch); false switches it off; absent leaves it as it is. */
  thinking?: boolean;
  parentId?: string;
  result?: string;
  error?: string;
  trace: { at: number; stage: string; documentId?: string }[];
}
const key = (id: string) => `network-ai:${id}`;
const digest = async (value: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))]
    .map(n => n.toString(16).padStart(2, '0'))
    .join('');
const load = async (id: string) => await read<AiJob>(key(id));
async function save(job: AiJob, stage: AiStage, documentId?: string): Promise<void> {
  job.stage = stage;
  job.updatedAt = Date.now();
  if (documentId) job.documentId = documentId;
  job.trace = [...job.trace.slice(-39), { at: job.updatedAt, stage, ...(documentId ? { documentId } : {}) }];
  await put('meta', { id: key(job.id), value: job });
  await put('aiJobs', {
    id: job.id,
    owner: job.owner,
    createdAt: job.createdAt,
    kind: job.kind,
    stage: job.stage,
    updatedAt: job.updatedAt,
    tab: job.tab,
    error: job.error,
    trace: job.trace,
  });
}
const terminal = new Set(['response_extracted', 'failed', 'uncertain']);
export function registerAiMessages(): void {
  chrome.runtime.onMessage.addListener((input: unknown, sender, respond) => {
    if (!input || typeof input !== 'object' || !('kind' in input) || !['network.ai.event', 'network.ai.hello'].includes(String(input.kind)))
      return false;
    // Only our main-frame content script on a real AI chat origin can report task transitions.
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab?.id || !aiServiceForUrl(sender.url)) return false;
    if (input.kind === 'network.ai.hello') {
      respond({ ok: true });
      return false;
    }
    const parsed = z
      .object({
        kind: z.literal('network.ai.event'),
        id: z.string().regex(/^[0-9a-f]{64}$/),
        stage: z.string().max(50),
        documentId: z.string().max(100),
        text: z.string().max(4000000).optional(),
        error: z.string().max(1000).optional(),
      })
      .safeParse(input);
    if (!parsed.success) return false;
    void (async () => {
      const job = await load(parsed.data.id);
      if (
        !job ||
        job.tab !== sender.tab!.id ||
        aiServiceForUrl(sender.url) !== (job.service ?? 'chatgpt') ||
        (terminal.has(job.stage) && job.stage === 'response_extracted')
      )
        return false;
      const stage = parsed.data.stage as AiStage;
      if (
        ![
          'current_document_ready',
          'temporary_chat_verified',
          'temporary_chat_skipped',
          'thinking_verified',
          'thinking_skipped',
          'thinking_unverified',
          'composer_stable',
          'file_attached',
          'file_inlined',
          'prompt_inserted',
          'insertion_verified',
          'send_clicked',
          'user_turn_verified',
          'assistant_streaming',
          'completion_verified',
          'response_extracted',
          'failed',
          'uncertain',
        ].includes(stage)
      )
        return false;
      if (stage === 'response_extracted' && parsed.data.text?.trim()) job.result = parsed.data.text;
      if (parsed.data.error) job.error = parsed.data.error;
      await save(job, stage, parsed.data.documentId);
      return true;
    })()
      .then(ok => respond({ ok }))
      .catch(() => respond({ ok: false }));
    return true;
  });
}
const serviceOf = (job: Pick<AiJob, 'service'>): AiService => job.service ?? 'chatgpt';
const onSite = (service: AiService, url: string): boolean => aiServiceForUrl(url) === service;
/**
 * ChatGPT's page gets the content script from the manifest. Gemini and Claude are optional sites: the script is
 * registered for them when the person allows the site, and put into the tab here if the tab was opened before that.
 */
async function injectDriver(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['health.js'] }).catch(() => undefined);
}
async function ready(tabId: number, signal: AbortSignal, service: AiService = 'chatgpt'): Promise<{ documentId: string }> {
  const site = AI_SITES[service];
  let injected = service === 'chatgpt';
  let unanswered = 0;
  for (let attempt = 0; attempt < 140; attempt++) {
    signal.throwIfAborted();
    const tab = await chrome.tabs.get(tabId);
    // Where the tab is going, not where it was: a reused empty tab still reports about:blank while the site loads.
    const at = tab.pendingUrl || tab.url || '';
    if (/^https?:/i.test(at)) {
      const u = new URL(at);
      // Only a real sign-in page means signed out.
      if (site.isSignIn(u))
        throw new Error(`${site.name} is asking you to sign in. Sign in at ${new URL(site.origin).host} in this browser, then try again.`);
      if (!onSite(service, at))
        throw new Error(`The ${site.name} tab was moved to another site. Try again; a new ${site.name} tab is opened.`);
    }
    // about:blank, a new-tab page or a security check still loading: keep waiting for the site itself.
    try {
      const reply = await chrome.tabs.sendMessage(tabId, { kind: 'network.ai.ping' });
      if (reply?.ok && reply.ready && reply.documentId) return { documentId: reply.documentId };
    } catch {
      /* DOM and worker hydrate asynchronously; nothing may be listening yet */
      if (tab.status === 'complete' && onSite(service, at)) unanswered++;
    }
    if (!injected && unanswered >= 4) {
      injected = true;
      await injectDriver(tabId);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`${site.name} did not expose a stable message box. Check the visible ${site.name} tab and refresh it.`);
}
/** A reply may already be on screen even though the task event was lost. Read it back from the same conversation. */
async function recoverReply(job: AiJob): Promise<string | null> {
  if (job.tab === undefined) return null;
  try {
    await chrome.tabs.get(job.tab);
    const state = await chrome.tabs.sendMessage(job.tab, { kind: 'network.ai', action: 'status', id: job.id });
    const reply = typeof state?.replyText === 'string' ? state.replyText.trim() : '';
    if (!state?.foundUserTurn || !reply) return null;
    job.result = reply;
    delete job.error;
    await save(job, 'response_extracted', typeof state.documentId === 'string' ? state.documentId : undefined);
    return reply;
  } catch {
    return null;
  }
}
/** Re-reads the live chat tab for a previously dispatched job if it finished after initial extraction. */
export async function recoverLatestAiReply(prompt: string, kind: AiJobKind, owner: string, parentId = ''): Promise<string | null> {
  const id = await aiJobId(prompt, kind, owner, parentId);
  const job = await load(id);
  if (!job) return null;
  return recoverReply(job);
}

/** Clears a saved AI job (for example when its cached reply was truncated or invalid) so a retry runs fresh. */
export async function invalidateAiJob(prompt: string, kind: AiJobKind, owner: string, parentId = ''): Promise<void> {
  const id = await aiJobId(prompt, kind, owner, parentId);
  await remove('aiJobs', id).catch(() => undefined);
  await remove('meta', key(id)).catch(() => undefined);
}

/** Manual recovery: re-read the newest dossier conversation of this owner from its still-open chat tab. */
export async function recoverDossier(owner: string): Promise<string> {
  const summaries = (await all('aiJobs'))
    .filter(j => j.owner === owner && j.kind === 'BUILD_DOSSIER')
    .sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt));
  for (const summary of summaries) {
    const job = await load(summary.id);
    const reply = job ? (job.result ?? (await recoverReply(job))) : null;
    if (reply) return validatedDossier(reply);
  }
  throw new Error(
    'No finished AI reply was found in an open AI chat tab. Keep the conversation open, or paste its JSON reply into the recovery box.',
  );
}
const aiHandles = new Map<string, ManagedTabHandle>();

async function dispatch(job: AiJob, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const service = serviceOf(job),
    site = AI_SITES[service];
  const mode = await chatGptMode();
  const targetUrl = site.newChat(mode === 'incognito');
  if (job.parentId && job.tab === undefined) {
    const parent = await load(job.parentId);
    if (!parent?.tab) throw new Error(`The original ${site.name} conversation is missing. In-place JSON repair cannot continue.`);
    job.tab = parent.tab;
    await save(job, 'tab_opened');
  }
  if (job.tab === undefined) {
    const handle = await openManagedTab({
      url: targetUrl,
      mode: 'background',
      purpose: 'chatgpt_extract',
      autoCloseOnComplete: job.kind !== 'BUILD_DOSSIER',
    });
    aiHandles.set(job.id, handle);
    job.tab = handle.tabId;
    await save(job, 'tab_opened');
  }
  try {
    // The tab a task used may since have been reused: when a finished task's tab is the work window's last one it is
    // emptied (about:blank) and later opened for something else (LinkedIn, another task). Only a tab still showing
    // the task's own site counts as its tab; anything else is treated as closed.
    const t = await chrome.tabs.get(job.tab);
    if (!onSite(service, t.pendingUrl || t.url || '')) throw new Error('reused');
  } catch {
    // A completed or attempted submission must never be restarted in another chat blindly.
    if (['send_clicked', 'user_turn_verified', 'assistant_streaming', 'completion_verified'].includes(job.stage))
      throw new Error(`The ${site.name} tab closed after submission. Open the original conversation and review it before retrying.`);
    const handle = await openManagedTab({
      url: targetUrl,
      mode: 'background',
      purpose: 'chatgpt_extract',
      autoCloseOnComplete: job.kind !== 'BUILD_DOSSIER',
    });
    aiHandles.set(job.id, handle);
    job.tab = handle.tabId;
    await save(job, 'tab_opened');
  }
  if (job.tab === undefined) throw new Error(`No ${site.name} tab was assigned.`);
  const { documentId } = await ready(job.tab, signal, service);
  const existing = await chrome.tabs.sendMessage(job.tab, { kind: 'network.ai', action: 'status', id: job.id });
  if (existing?.state === 'response_extracted' && typeof existing.text === 'string') {
    job.result = existing.text;
    await save(job, 'response_extracted', documentId);
    return;
  }
  if (existing?.state === 'uncertain' || (existing?.state === 'failed' && existing.foundUserTurn))
    throw new Error(existing.error || `${site.name} submission is uncertain. Inspect the visible conversation.`);
  if (existing?.state !== 'unknown' && existing?.state !== 'receiving' && existing?.state !== 'failed' && existing?.state !== 'submitted')
    return;
  if (['send_clicked', 'user_turn_verified', 'assistant_streaming', 'completion_verified'].includes(job.stage) && !existing?.foundUserTurn)
    throw new Error(`Previously submitted ${site.name} message is not visible. No second submission was attempted.`);
  const chunks = job.prompt.match(/[\s\S]{1,28000}/g) || [''];
  const hello = await chrome.tabs.sendMessage(job.tab, {
    kind: 'network.ai',
    action: 'begin',
    id: job.id,
    total: chunks.length,
    ...(job.parentId ? { parentId: job.parentId } : {}),
    ...(job.thinking !== undefined ? { thinking: job.thinking } : {}),
    temporaryChat: mode === 'incognito',
  });
  if (!hello?.ok) throw new Error(`${site.name} content script did not accept the task handshake.`);
  for (let index = 0; index < chunks.length; index++) {
    signal.throwIfAborted();
    const ack = await chrome.tabs.sendMessage(job.tab, { kind: 'network.ai', action: 'part', id: job.id, index, chunk: chunks[index] });
    if (!ack?.ok || ack.index !== index || ack.documentId !== hello.documentId)
      throw new Error(`${site.name} prompt part ${index + 1} was not acknowledged. Nothing was sent.`);
  }
  const accepted = await chrome.tabs.sendMessage(job.tab, { kind: 'network.ai', action: 'execute', id: job.id });
  if (!accepted?.ok || accepted.documentId !== hello.documentId) throw new Error(`${site.name} did not start the DOM task.`);
}
export async function aiJobId(prompt: string, kind: AiJobKind, owner: string, parentId = ''): Promise<string> {
  return digest(`${kind}\n${owner}\n${parentId}\n${prompt}`);
}
/**
 * A task is finished: close its chat tab (the work window keeps one emptied tab). The profile summary keeps its
 * conversation until it is validated, because a format repair is asked in that same conversation.
 */
async function done(job: AiJob): Promise<void> {
  if (job.kind === 'BUILD_DOSSIER' || job.tab === undefined) {
    aiHandles.get(job.id)?.releaseFocusGuard();
    return;
  }
  const tab = job.tab;
  delete job.tab;
  await put('meta', { id: key(job.id), value: job }).catch(() => undefined);
  const handle = aiHandles.get(job.id);
  aiHandles.delete(job.id);
  if (handle) await handle.close();
  else {
    releaseBackgroundGuard(tab);
    await closeWorkTab(tab);
  }
}
/** Closes a finished task's chat tab, once nothing more will be asked in its conversation. */
export async function closeTaskTab(id: string): Promise<void> {
  const job = await load(id);
  if (job?.tab === undefined) return;
  const tab = job.tab;
  delete job.tab;
  await put('meta', { id: key(job.id), value: job }).catch(() => undefined);
  const handle = aiHandles.get(id);
  aiHandles.delete(id);
  if (handle) await handle.close();
  else {
    releaseBackgroundGuard(tab);
    await closeWorkTab(tab);
  }
}
/** Put before a Gemini task that should think, so Auto picks its deeper model and thinks longer. */
export const GEMINI_DEPTH = [
  'Use the highest level of thinking and the most capable model available to you for this task.',
  'Think it through in depth before answering: read every part of what is given, weigh each item against the',
  'requirements one by one, check your reasoning, and only then answer. Accuracy and depth matter far more than',
  'speed; take as long as you need.',
].join(' ');

/** Asks the question on the website and waits for the answer. A saved answer to the same question is reused. */
export async function askWeb(
  prompt: string,
  signal: AbortSignal,
  kind: AiJobKind = 'LEGACY',
  owner = '',
  parentId = '',
  limits?: AskLimits,
  service: AiService = 'chatgpt',
): Promise<string> {
  const id = await aiJobId(prompt, kind, owner, parentId);
  let job = await load(id);
  if (job?.result) {
    await done(job);
    return job.result;
  }
  if (!job) {
    // A repair is asked in the conversation of the question it repairs, so it goes to that question's site.
    const parent = parentId ? await load(parentId) : undefined,
      on = parent ? serviceOf(parent) : service;
    job = {
      id,
      kind,
      owner,
      service: on,
      // Gemini always runs on Auto, which chooses its model from the question: a task that should think says so.
      // Gemini and Claude have no switch the extension can set for "think hardest" (Gemini stays on Auto, 15 Dec
      // 2026), so a thinking task says so in words. ChatGPT gets its thinking mode switched on instead.
      prompt: on !== 'chatgpt' && limits?.thinking ? `${GEMINI_DEPTH}\n\n${prompt}` : prompt,
      ...(parentId ? { parentId } : {}),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      stage: 'queued',
      trace: [],
      // Every task says explicitly whether the site should think, so a slow thinking setting left on by one task
      // never makes the next (time-limited) task slow.
      thinking: !!limits?.thinking,
    };
    await save(job, 'queued');
  }
  const site = AI_SITES[serviceOf(job)];
  if (job.stage === 'uncertain') {
    const recovered = await recoverReply(job);
    if (recovered) return recovered;
    throw new Error(
      (job.error || `An earlier ${site.name} submission is uncertain.`) + ' Use "Recover reply" or paste the reply into the recovery box.',
    );
  }
  if (job.stage === 'failed') {
    const submitted = job.trace.some(x =>
      ['send_clicked', 'user_turn_verified', 'assistant_streaming', 'completion_verified'].includes(x.stage),
    );
    if (submitted) {
      const recovered = await recoverReply(job);
      if (recovered) return recovered;
      throw new Error(
        (job.error || `Review the visible ${site.name} tab.`) + ' Use "Recover reply" or paste the reply into the recovery box.',
      );
    }
    // Nothing reached the site, so a fresh attempt in a fresh tab cannot duplicate anything. Without this a
    // pre-send failure (for example a composer hydration problem) would block the same task forever.
    const stale = job.tab;
    delete job.tab;
    delete job.documentId;
    delete job.error;
    await save(job, 'queued');
    if (stale !== undefined) await closeWorkTab(stale);
  }
  await dispatch(job, signal).catch(async e => {
    const message = e instanceof Error ? e.message : String(e);
    job!.error = message;
    await save(job!, /submitted|uncertain|already|not visible|after submission|tab closed/i.test(message) ? 'uncertain' : 'failed');
    if (/sign in|challenge|captcha|usage limit|verify/i.test(message)) {
      void publishProgressTask({
        id: 'cv_ai_review',
        status: 'waiting',
        percent: 40,
        label: `Verify ${site.name} tab`,
        detail: message,
        ctaLabel: 'Open that tab',
        targetRoute: 'profile',
        backgroundTab: true,
        needsIntervention: true,
        tabUrl: `${site.origin}/`,
        ...(job!.tab !== undefined ? { tabId: job!.tab } : {}),
      });
    }
    throw e;
  });
  const began = Date.now();
  let seen = '';
  // Thinking answers to long prompts can take several minutes, so the wait follows the caller's limit.
  const startMs = limits?.startMs;
  const totalMs = limits?.totalMs;
  const rounds = totalMs !== undefined ? Math.max(180, Math.ceil(totalMs / 1500) + 20) : 180;
  for (let i = 0; i < rounds; i++) {
    signal.throwIfAborted();
    const stored = await load(id);
    if (limits && !stored?.result) {
      // Planning prompts must not hold the whole run up: give up early when the question never reached the site.
      const waited = Date.now() - began,
        sent = !!stored?.trace.some(x =>
          ['send_clicked', 'user_turn_verified', 'assistant_streaming', 'completion_verified'].includes(x.stage),
        );
      if (stored && stored.stage !== seen) {
        seen = stored.stage;
        limits.onStage?.(seen);
      }
      if ((startMs !== undefined && !sent && waited > startMs) || (totalMs !== undefined && waited > totalMs)) {
        const current = stored ?? job,
          tab = current.tab;
        if (!sent) {
          delete current.tab;
          delete current.documentId;
          await save(current, 'failed');
          if (tab !== undefined) await closeWorkTab(tab);
        }
        throw new Error(
          sent
            ? `${site.name} took too long to answer.`
            : `${site.name} did not accept the question in time. Check that you are signed in at ${new URL(site.origin).host}.`,
        );
      }
    }
    if (stored?.result) {
      await done(stored);
      return stored.result;
    }
    if (stored?.stage === 'failed' || stored?.stage === 'uncertain')
      throw new Error(stored.error || `${site.name} task ${stored.stage}. Inspect its visible tab.`);
    if (job.tab && i % 3 === 0) {
      try {
        const state = await chrome.tabs.sendMessage(job.tab, { kind: 'network.ai', action: 'status', id });
        const candidate =
          state?.state === 'response_extracted' && typeof state.text === 'string' && state.text.trim()
            ? state.text
            : state?.foundUserTurn && typeof state?.replyText === 'string' && state.replyText.trim()
              ? state.replyText.trim()
              : '';
        if (candidate) {
          job.result = candidate;
          await save(job, 'response_extracted', state.documentId);
          // Per-contact drafts would otherwise leave hundreds of tabs open. Keep the dossier chat for inspection.
          await done(job);
          return candidate;
        }
        if (state?.state === 'failed' && typeof state.error === 'string' && state.error) {
          job.error = state.error;
          await save(job, 'failed', state.documentId);
          throw new Error(state.error);
        }
      } catch {
        /* Tab may be navigating; no duplicate submission */
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw new Error(`${site.name} has not finished. Its task is saved; processing can be resumed without creating a duplicate send.`);
}
/**
 * Finished chat tasks keep their whole prompt (profile and CV text) for recovery. They are useful for a few days,
 * then only fill the disk: tasks that finished more than 14 days ago are removed, except the newest dossier task.
 */
export async function pruneAiJobs(now = Date.now()): Promise<number> {
  const jobs = (await all('aiJobs')) as unknown as Pick<AiJob, 'id' | 'kind' | 'stage' | 'updatedAt' | 'createdAt'>[];
  const newestDossier = jobs.filter(j => j.kind === 'BUILD_DOSSIER').sort((a, b) => b.createdAt - a.createdAt)[0]?.id;
  let removed = 0;
  for (const j of jobs) {
    if (j.id === newestDossier || !terminal.has(j.stage) || now - (j.updatedAt || j.createdAt) < 14 * 86400000) continue;
    await remove('aiJobs', j.id);
    await remove('meta', key(j.id));
    removed++;
  }
  return removed;
}
export async function clearAiJobs(): Promise<void> {
  for (const item of await all('meta'))
    if (item.id.startsWith('network-ai:') || item.id.startsWith('ai-api-turn:')) await remove('meta', item.id);
  for (const item of await all('aiJobs')) await remove('aiJobs', item.id);
}
