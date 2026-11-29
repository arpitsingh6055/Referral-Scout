import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aiJobId, askChatGpt, invalidateAiJob, recoverLatestAiReply } from '../src/background/network-ai';
import { aiBudget, resetAiBudgetState, saveAiBudget } from '../src/background/ai-budget-store';
import { emptyBudget, recordCall } from '../src/shared/ai-budget';
import { put } from '../src/storage/database';
import { clearDatabase, closeDatabase } from '../src/storage/database';

const PROMPT = 'Return ONLY one JSON object.';
const OWNER = 'https://www.linkedin.com/in/student/';
const KIND = 'BUILD_DOSSIER' as const;

async function seed(stage: string, trace: string[], tab = 7): Promise<string> {
  const id = await aiJobId(PROMPT, KIND, OWNER);
  const job = {
    id,
    kind: KIND,
    owner: OWNER,
    tab,
    prompt: PROMPT,
    createdAt: 1,
    updatedAt: 1,
    stage,
    error: 'The complete prompt did not survive ChatGPT hydration. It was NOT sent.',
    trace: trace.map((s, i) => ({ at: i, stage: s })),
  };
  await put('meta', { id: `network-ai:${id}`, value: job });
  return id;
}

let executed = false;
const tabs = { create: vi.fn(), get: vi.fn(), update: vi.fn(), remove: vi.fn(), sendMessage: vi.fn() };

beforeEach(() => {
  executed = false;
  tabs.create.mockReset().mockResolvedValue({ id: 99 });
  tabs.get.mockReset().mockImplementation(async (id: number) => ({ id, url: 'https://chatgpt.com/' }));
  tabs.update.mockReset().mockResolvedValue({});
  tabs.remove.mockReset().mockResolvedValue(undefined);
  tabs.sendMessage.mockReset().mockImplementation(async (_tab: number, m: { action?: string; kind: string; index?: number }) => {
    if (m.kind === 'network.ai.ping') return { ok: true, ready: true, documentId: 'doc' };
    if (m.action === 'status')
      return executed ? { state: 'response_extracted', text: '{"schemaVersion":2}', documentId: 'doc' } : { state: 'unknown' };
    if (m.action === 'begin') return { ok: true, documentId: 'doc' };
    if (m.action === 'part') return { ok: true, index: m.index, documentId: 'doc' };
    if (m.action === 'execute') {
      executed = true;
      return { ok: true, documentId: 'doc', state: 'running' };
    }
    return undefined;
  });
  // The work window is opened once; its first tab is counted through the same tabs.create mock.
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', onMessage: { addListener: vi.fn() } },
    tabs,
    windows: { get: vi.fn().mockRejectedValue(new Error('gone')), create: vi.fn(async () => ({ id: 1, tabs: [await tabs.create()] })) },
  });
});
afterEach(async () => {
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
});

it('retries a task that failed before anything was sent, in a fresh tab, instead of replaying the old error forever', async () => {
  await seed('failed', ['queued', 'tab_opened', 'current_document_ready', 'prompt_inserted']);
  const reply = await askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER);
  expect(reply).toBe('{"schemaVersion":2}');
  expect(tabs.create).toHaveBeenCalledTimes(1); // fresh tab, so the old content-script record cannot interfere
  expect(tabs.remove).toHaveBeenCalledWith(7); // the stale tab with the unsent draft is closed
});

it('never resends a task whose message may already have been submitted', async () => {
  await seed('failed', ['queued', 'tab_opened', 'send_clicked']);
  await expect(askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER)).rejects.toThrow(/Recover reply/i);
  expect(tabs.create).not.toHaveBeenCalled();
  const sent = tabs.sendMessage.mock.calls.map(c => (c[1] as { action?: string }).action);
  expect(sent).toEqual(['status']); // it only looked; it never began or executed a new submission
});

it('recovers a reply that is already on screen when the send could not be verified', async () => {
  await seed('uncertain', ['queued', 'tab_opened', 'send_clicked']);
  tabs.sendMessage
    .mockReset()
    .mockImplementation(async (_t: number, m: { action?: string }) =>
      m.action === 'status' ? { state: 'unknown', foundUserTurn: true, replyText: '{"schemaVersion":2}', documentId: 'doc' } : undefined,
    );
  await expect(askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER)).resolves.toBe('{"schemaVersion":2}');
  expect(tabs.create).not.toHaveBeenCalled();
});

it('does not mistake a reused, emptied tab for a signed-out ChatGPT: it opens ChatGPT again and carries on', async () => {
  // Live case, 23 Nov 2026: the task's old tab had become the work window's empty spare (about:blank), and the task
  // stopped with "Open ChatGPT in the signed-in account" although ChatGPT was signed in.
  await seed('queued', ['queued', 'tab_opened']);
  tabs.get.mockImplementation(async (id: number) => (id === 7 ? { id, url: 'about:blank' } : { id, url: 'https://chatgpt.com/' }));
  const reply = await askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER);
  expect(reply).toBe('{"schemaVersion":2}');
  expect(tabs.create).toHaveBeenCalled(); // ChatGPT opened in a usable tab
});

it('waits while a reused tab is still loading ChatGPT, instead of failing on its old address', async () => {
  await seed('queued', ['queued']);
  let calls = 0;
  tabs.get.mockImplementation(async (id: number) =>
    ++calls < 3 ? { id, url: 'about:blank', pendingUrl: 'https://chatgpt.com/' } : { id, url: 'https://chatgpt.com/' },
  );
  await expect(askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER)).resolves.toBe('{"schemaVersion":2}');
});

it('says plainly when ChatGPT really asks to sign in', async () => {
  await seed('queued', ['queued']);
  tabs.get.mockImplementation(async (id: number) => ({ id, url: 'https://auth.openai.com/log-in' }));
  await expect(askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER)).rejects.toThrow(/sign in/i);
});

it('recovers a finished reply when the ChatGPT tab refreshed mid-job (state is submitted with replyText)', async () => {
  await seed('queued', ['queued']);
  tabs.sendMessage.mockImplementation(async (_tab: number, m: { action?: string; kind: string; index?: number }) => {
    if (m.kind === 'network.ai.ping') return { ok: true, ready: true, documentId: 'doc' };
    if (m.action === 'status')
      return executed
        ? { state: 'submitted', foundUserTurn: true, replyText: '{"schemaVersion":3}', documentId: 'doc-after-refresh' }
        : { state: 'unknown' };
    if (m.action === 'begin') return { ok: true, documentId: 'doc' };
    if (m.action === 'part') return { ok: true, index: m.index, documentId: 'doc' };
    if (m.action === 'execute') {
      executed = true;
      return { ok: true, documentId: 'doc', state: 'running' };
    }
    return undefined;
  });
  await expect(askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER)).resolves.toBe('{"schemaVersion":3}');
});

it('invalidates a cached malformed job so retrying sends a fresh request instead of replaying broken JSON', async () => {
  const id = await aiJobId(PROMPT, KIND, OWNER);
  await put('meta', {
    id: `network-ai:${id}`,
    value: {
      id,
      kind: KIND,
      owner: OWNER,
      tab: 7,
      prompt: PROMPT,
      createdAt: 1,
      updatedAt: 1,
      stage: 'response_extracted',
      result: '{broken',
      trace: [],
    },
  });
  // Before invalidation, cached broken result is returned.
  await expect(askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER)).resolves.toBe('{broken');
  // Live tab recovery sees no finished reply, then invalidation clears the poisoned cache.
  await expect(recoverLatestAiReply(PROMPT, KIND, OWNER)).resolves.toBeNull();
  await invalidateAiJob(PROMPT, KIND, OWNER);
  await expect(askChatGpt(PROMPT, new AbortController().signal, KIND, OWNER)).resolves.toBe('{"schemaVersion":2}');
});

it('runs interactive Draft Reply clicks immediately even when the background auto-AI budget is exhausted', async () => {
  let full = emptyBudget('free');
  const now = Date.now();
  for (let i = 0; i < 8; i++) full = recordCall(full, now - 1000 + i);
  await saveAiBudget(full);

  // Background calls are blocked cleanly with an extension-limit message.
  await expect(
    askChatGpt('Background job ranking', new AbortController().signal, 'LEGACY', OWNER, '', { priority: 'background' }),
  ).rejects.toThrow(/Extension auto-AI limit reached/);

  // Explicit interactive reply draft bypasses the background cap and leaves background calls count untouched.
  await expect(
    askChatGpt('Draft LinkedIn reply', new AbortController().signal, 'LEGACY', OWNER, '', {
      startMs: 40_000,
      totalMs: 120_000,
      priority: 'interactive',
    }),
  ).resolves.toBe('{"schemaVersion":2}');
  expect((await aiBudget()).calls).toHaveLength(8);
});

it('does not burn daily background quota or set a cooldown when a ChatGPT tab fails to sign in or times out', async () => {
  await saveAiBudget(emptyBudget('free'));
  await seed('queued', ['queued']);
  tabs.get.mockImplementation(async (id: number) => ({ id, url: 'https://auth.openai.com/log-in' }));
  await expect(
    askChatGpt(PROMPT, new AbortController().signal, 'WRITE_INVITATION_NOTE', OWNER, '', { priority: 'background' }),
  ).rejects.toThrow(/sign in/i);
  const after = await aiBudget();
  expect(after.calls).toHaveLength(0);
  expect(after.cooldownUntil).toBeUndefined();
});

it('starts a cooldown only on genuine rate-limit errors and clears it cleanly when reset', async () => {
  await saveAiBudget(emptyBudget('free'));
  await seed('queued', ['queued']);
  tabs.sendMessage.mockImplementation(async (_tab: number, m: { action?: string; kind: string }) => {
    if (m.kind === 'network.ai.ping') return { ok: true, ready: true, documentId: 'doc' };
    if (m.action === 'begin') return { ok: true, documentId: 'doc' };
    if (m.action === 'part') return { ok: true, index: 0, documentId: 'doc' };
    if (m.action === 'execute') return { ok: true, documentId: 'doc', state: 'running' };
    if (m.action === 'status') return { state: 'failed', error: 'ChatGPT reports a usage limit. No retry was sent.' };
    return undefined;
  });
  await expect(
    askChatGpt(PROMPT, new AbortController().signal, 'WRITE_INVITATION_NOTE', OWNER, '', { priority: 'background' }),
  ).rejects.toThrow(/usage limit/i);
  const cooled = await aiBudget();
  expect(cooled.cooldownUntil).toBeGreaterThan(Date.now());
  expect(cooled.calls).toHaveLength(0);

  const cleared = await resetAiBudgetState();
  expect(cleared.cooldownUntil).toBeUndefined();
  expect(cleared.strikes).toBe(0);
});
