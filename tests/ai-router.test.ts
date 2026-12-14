/**
 * The AI gateway: one `askAi` for every caller, whichever AI the person chose and however it is reached. The tabs and
 * the network are fakes; the saved tasks, settings and budget are the real ones in a fake IndexedDB.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askAi, aiService, apiConfig, registerAiMessages, saveAiService, saveApiConfig, type AskTraceInfo } from '../src/background/ai';
import { aiBudget } from '../src/background/ai-budget-store';
import { clearDatabase, closeDatabase, get, put } from '../src/storage/database';
import { write } from '../src/storage/state';

const signal = () => new AbortController().signal;
let executed = false;
let pingsBeforeDriver = 0;
const opened: string[] = [];
const tabs = { create: vi.fn(), get: vi.fn(), update: vi.fn(), remove: vi.fn(), sendMessage: vi.fn(), query: vi.fn() };
const executeScript = vi.fn();
let tabUrl = '';

beforeEach(() => {
  executed = false;
  pingsBeforeDriver = 0;
  opened.length = 0;
  tabUrl = '';
  tabs.create.mockReset().mockImplementation(async (o: { url?: string }) => {
    if (o?.url) opened.push(o.url);
    tabUrl = o?.url ?? tabUrl;
    return { id: 99 };
  });
  tabs.get.mockReset().mockImplementation(async (id: number) => ({ id, url: tabUrl, status: 'complete' }));
  tabs.update.mockReset().mockImplementation(async (_id: number, o: { url?: string }) => {
    if (o?.url) {
      opened.push(o.url);
      tabUrl = o.url;
    }
    return {};
  });
  tabs.remove.mockReset().mockResolvedValue(undefined);
  tabs.query.mockReset().mockResolvedValue([]);
  executeScript.mockReset().mockResolvedValue([]);
  tabs.sendMessage.mockReset().mockImplementation(async (_tab: number, m: { action?: string; kind: string; index?: number }) => {
    if (m.kind === 'network.ai.ping') {
      if (pingsBeforeDriver > 0 && !executeScript.mock.calls.length)
        throw new Error('Could not establish connection. Receiving end does not exist.');
      return { ok: true, ready: true, documentId: 'doc' };
    }
    if (m.action === 'status')
      return executed ? { state: 'response_extracted', text: '{"ok":true}', documentId: 'doc' } : { state: 'unknown' };
    if (m.action === 'begin') return { ok: true, documentId: 'doc' };
    if (m.action === 'part') return { ok: true, index: m.index, documentId: 'doc' };
    if (m.action === 'execute') {
      executed = true;
      return { ok: true, documentId: 'doc', state: 'running' };
    }
    return undefined;
  });
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', onMessage: { addListener: vi.fn() } },
    tabs,
    scripting: { executeScript },
    windows: {
      get: vi.fn().mockRejectedValue(new Error('gone')),
      getLastFocused: vi.fn().mockResolvedValue({ id: 5 }),
      update: vi.fn().mockResolvedValue({}),
      create: vi.fn(async (o: { url: string }) => ({ id: 1, tabs: [await tabs.create({ url: o.url })] })),
    },
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')));
});
afterEach(async () => {
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
});

it('uses the ChatGPT website by default, and a key saved by an earlier version still means the OpenAI API', async () => {
  expect(await aiService()).toBe('chatgpt');
  expect(await apiConfig()).toBeNull();
  await write('llm-api', { key: 'sk-legacy-0123456789abcdef', model: 'gpt-5-mini' });
  expect(await apiConfig()).toEqual({ provider: 'openai', key: 'sk-legacy-0123456789abcdef', model: 'gpt-5-mini' });
});

it('asks Claude on claude.ai when Claude is chosen and no key is saved, and saves the task as a Claude task', async () => {
  await saveAiService('claude');
  pingsBeforeDriver = 1; // the tab was opened before the site was allowed: no driver listening yet
  let trace: AskTraceInfo | undefined;
  const reply = await askAi('Return JSON', signal(), 'LEGACY', 'owner', '', { onTrace: t => (trace = t) });
  expect(reply).toBe('{"ok":true}');
  expect(opened[0]).toBe('https://claude.ai/new');
  expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 99 }, files: ['health.js'] });
  expect(fetch).not.toHaveBeenCalled();
  expect(trace).toMatchObject({ transport: 'claude-web', mode: 'claude-instant' });
});

it('asks Gemini on gemini.google.com when Gemini is chosen', async () => {
  await saveAiService('gemini');
  await askAi('Return JSON', signal(), 'LEGACY', 'owner');
  expect(opened[0]).toBe('https://gemini.google.com/app');
});

it('tells Gemini a task that should think is important, since Gemini always runs on Auto; quick tasks go as written', async () => {
  const { GEMINI_DEPTH } = await import('../src/background/ai/web-chat');
  await saveAiService('gemini');
  const sent = () =>
    tabs.sendMessage.mock.calls
      .map(c => c[1] as { action?: string; chunk?: string })
      .filter(m => m.action === 'part')
      .map(m => m.chunk)
      .join('');
  await askAi('Rank these jobs', signal(), 'RANK_JOBS', 'owner', '', { thinking: true });
  expect(sent()).toBe(`${GEMINI_DEPTH}\n\nRank these jobs`);
  tabs.sendMessage.mockClear();
  executed = false;
  await askAi('Quick one', signal(), 'LEGACY', 'owner');
  expect(sent()).toBe('Quick one');
});

it('uses the chosen AI’s own API only when its key is saved: an OpenAI key does not make Claude use OpenAI', async () => {
  await saveApiConfig({ key: 'sk-openai-0123456789abcdef', model: 'gpt-5-mini' }, 'openai');
  await saveAiService('claude');
  expect(await apiConfig()).toBeNull();
  await saveApiConfig({ key: 'sk-ant-0123456789abcdef', model: 'claude-opus-5-5' }, 'anthropic');
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ content: [{ type: 'text', text: '{"api":true}' }] }), { status: 200 }));
  let trace: AskTraceInfo | undefined;
  expect(await askAi('Q', signal(), 'LEGACY', 'o', '', { onTrace: t => (trace = t) })).toBe('{"api":true}');
  expect(vi.mocked(fetch).mock.calls[0]![0]).toBe('https://api.anthropic.com/v1/messages');
  expect(opened).toEqual([]);
  expect(trace).toMatchObject({ transport: 'api', model: 'anthropic:claude-opus-5-5' });
});

it('starts the cooldown on a rate limit from any API, by its code', async () => {
  await saveAiService('gemini');
  await saveApiConfig({ key: 'AIza-0123456789abcdef', model: 'gemini-4-hydrogen' }, 'gemini');
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Resource exhausted' } }), { status: 429 }));
  await expect(askAi('Q', signal(), 'RANK_JOBS', 'o')).rejects.toMatchObject({ code: 'rate_limit' });
  expect((await aiBudget()).cooldownUntil).toBeGreaterThan(Date.now());
});

it('a repair through an API carries the question and answer it repairs, since an API keeps no conversation', async () => {
  await saveApiConfig({ key: 'sk-openai-0123456789abcdef', model: 'gpt-5-mini' }, 'openai');
  vi.mocked(fetch)
    .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: 'broken' } }] }), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '{"fixed":1}' } }] }), { status: 200 }));
  await askAi('Build the dossier', signal(), 'BUILD_DOSSIER', 'me');
  const { aiJobId } = await import('../src/background/ai');
  const parent = await aiJobId('Build the dossier', 'BUILD_DOSSIER', 'me');
  expect(await get('meta', `ai-api-turn:${parent}`)).toBeTruthy();
  await askAi('Repair it', signal(), 'BUILD_DOSSIER', 'me', parent);
  const body = JSON.parse(String((vi.mocked(fetch).mock.calls[1]![1] as RequestInit).body)) as {
    messages: { role: string; content: string }[];
  };
  expect(body.messages).toEqual([
    { role: 'user', content: 'Build the dossier' },
    { role: 'assistant', content: 'broken' },
    { role: 'user', content: 'Repair it' },
  ]);
});

it('accepts task updates only from the site the task was sent to', async () => {
  registerAiMessages();
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0] as (
    m: unknown,
    s: chrome.runtime.MessageSender,
    r: (x: unknown) => void,
  ) => boolean;
  const id = 'c'.repeat(64);
  const job = {
    id,
    kind: 'LEGACY',
    owner: 'o',
    service: 'claude',
    tab: 99,
    prompt: 'Q',
    createdAt: 1,
    updatedAt: 1,
    stage: 'send_clicked',
    trace: [],
  };
  await put('meta', { id: `network-ai:${id}`, value: job });
  const event = { kind: 'network.ai.event', id, stage: 'response_extracted', documentId: 'doc', text: '{"forged":true}' };
  const tab = { id: 99 } as chrome.tabs.Tab;
  const ask = async (url: string): Promise<unknown> => {
    const respond = vi.fn();
    const handled = listener(event, { id: 'abc', frameId: 0, tab, url }, respond);
    if (!handled) return 'ignored';
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    return respond.mock.calls[0]![0];
  };
  expect(await ask('https://claude.ai.evil.test/')).toBe('ignored');
  expect(await ask('https://chatgpt.com/c/1')).toEqual({ ok: false }); // a real AI site, but not this task's
  expect(((await get('meta', `network-ai:${id}`)) as { value: { stage: string } }).value.stage).toBe('send_clicked');
  expect(await ask('https://claude.ai/chat/1')).toEqual({ ok: true });
  expect(((await get('meta', `network-ai:${id}`)) as { value: { result: string } }).value.result).toBe('{"forged":true}');
});
