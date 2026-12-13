/**
 * The three optional API clients, against recorded request and reply shapes. No network: fetch is replaced, and every
 * test checks the exact request the provider's documentation asks for and how its answer and errors are read.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askApi } from '../src/background/ai/providers';
import { AiError, type ApiConfig } from '../src/background/ai/types';

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
function reply(status: number, json: unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(json), { status });
    }),
  );
  return calls;
}
const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

const openai: ApiConfig = { provider: 'openai', key: 'sk-test-key-0123456789', model: 'gpt-5-mini' };
const gemini: ApiConfig = { provider: 'gemini', key: 'AIza-test-key-0123456789', model: 'gemini-4-hydrogen' };
const claude: ApiConfig = { provider: 'anthropic', key: 'sk-ant-test-0123456789', model: 'claude-opus-5-5' };

describe('OpenAI', () => {
  it('sends Chat Completions with the key as a bearer token and reasoning effort for reasoning models', async () => {
    const calls = reply(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    expect(await askApi('Q', signal(), openai, true)).toBe('{"ok":true}');
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${openai.key}`);
    expect(calls[0]!.body).toEqual({ model: 'gpt-5-mini', messages: [{ role: 'user', content: 'Q' }], reasoning_effort: 'medium' });
  });
  it('leaves reasoning out for models that do not take it, and maps a declined answer', async () => {
    const calls = reply(200, { choices: [{ message: { content: null, refusal: 'I cannot help with that.' } }] });
    await expect(askApi('Q', signal(), { ...openai, model: 'gpt-4o-mini' }, true)).rejects.toMatchObject({ code: 'refused' });
    expect(calls[0]!.body).not.toHaveProperty('reasoning_effort');
  });
});

describe('Gemini', () => {
  it('calls generateContent with the key header and thinkingLevel, and never reads thought parts as the answer', async () => {
    const calls = reply(200, {
      candidates: [{ content: { parts: [{ text: 'Reasoning about the CV', thought: true }, { text: '{"ok":' }, { text: 'true}' }] } }],
    });
    expect(await askApi('Q', signal(), gemini, true)).toBe('{"ok":true}');
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent');
    expect(calls[0]!.headers['x-goog-api-key']).toBe(gemini.key);
    expect(calls[0]!.body).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'Q' }] }],
      generationConfig: { thinkingConfig: { thinkingLevel: 'medium' } },
    });
  });
  it('uses thinkingBudget (never together with thinkingLevel) for Gemini 2.5', async () => {
    const calls = reply(200, { candidates: [{ content: { parts: [{ text: 'x' }] } }] });
    await askApi('Q', signal(), { ...gemini, model: 'gemini-2.5-pro' }, true);
    expect(calls[0]!.body.generationConfig).toEqual({ thinkingConfig: { thinkingBudget: -1 } });
    await askApi('Q', signal(), { ...gemini, model: 'gemini-2.5-flash' }, false);
    expect(calls[1]!.body).not.toHaveProperty('generationConfig');
  });
  it('sends earlier turns with Gemini’s own role name for the model', async () => {
    const calls = reply(200, { candidates: [{ content: { parts: [{ text: 'fixed' }] } }] });
    await askApi('Fix it', signal(), gemini, false, [
      { role: 'user', text: 'Q' },
      { role: 'assistant', text: 'broken' },
    ]);
    expect((calls[0]!.body.contents as { role: string }[]).map(c => c.role)).toEqual(['user', 'model', 'user']);
  });
  it('reports a blocked prompt and a safety stop as blocked, not as an empty answer', async () => {
    reply(200, { promptFeedback: { blockReason: 'SAFETY' } });
    await expect(askApi('Q', signal(), gemini)).rejects.toMatchObject({ code: 'blocked' });
    reply(200, { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] });
    await expect(askApi('Q', signal(), gemini)).rejects.toMatchObject({ code: 'blocked' });
  });
});

describe('Anthropic', () => {
  it('sends the Messages API request with the version, browser-access and fallback headers, and effort', async () => {
    const calls = reply(200, {
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: '{"ok":true}' },
      ],
      stop_reason: 'end_turn',
    });
    expect(await askApi('Q', signal(), claude, false)).toBe('{"ok":true}');
    const c = calls[0]!;
    expect(c.url).toBe('https://api.anthropic.com/v1/messages');
    expect(c.headers).toMatchObject({
      'x-api-key': claude.key,
      'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    });
    expect(c.body).toEqual({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      messages: [{ role: 'user', content: 'Q' }],
      output_config: { effort: 'low' },
      fallbacks: 'default',
    });
    // Removed on current models: sending them is a 400.
    expect(c.body).not.toHaveProperty('temperature');
    expect(c.body).not.toHaveProperty('thinking');
  });
  it('sends no fallback for a model without server-side fallback, and raises the effort for a thinking task', async () => {
    const calls = reply(200, { content: [{ type: 'text', text: 'x' }] });
    await askApi('Q', signal(), { ...claude, model: 'claude-haiku-5-5' }, true);
    expect(calls[0]!.headers).not.toHaveProperty('anthropic-beta');
    expect(calls[0]!.body).not.toHaveProperty('fallbacks');
    expect(calls[0]!.body.output_config).toEqual({ effort: 'medium' });
  });
  it('checks the stop reason before the content: a refusal is an error, not an empty answer', async () => {
    reply(200, { content: [], stop_reason: 'refusal', stop_details: { category: 'cyber' } });
    await expect(askApi('Q', signal(), claude)).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('cyber') });
  });
});

describe('errors are the same for every provider', () => {
  const cases: [number, string][] = [
    [401, 'auth'],
    [402, 'billing'],
    [403, 'permission'],
    [404, 'not_found'],
    [413, 'too_large'],
    [429, 'rate_limit'],
    [500, 'server'],
    [529, 'overloaded'],
    [400, 'bad_request'],
  ];
  for (const api of [openai, gemini, claude])
    it(`${api.provider}: HTTP statuses map to one set of codes, with the provider's own message kept`, async () => {
      for (const [status, code] of cases) {
        reply(status, { error: { message: `detail ${status}` } });
        const err = (await askApi('Q', signal(), api).catch(e => e)) as AiError;
        expect(err).toBeInstanceOf(AiError);
        expect(err.code).toBe(code);
        expect(err.status).toBe(status);
        expect(err.message).toContain(`detail ${status}`);
      }
    });
  it('a network failure says which host could not be reached; an abort stays an abort', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(askApi('Q', signal(), claude)).rejects.toMatchObject({
      code: 'network',
      message: expect.stringContaining('api.anthropic.com'),
    });
    const ctl = new AbortController();
    ctl.abort();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError')));
    await expect(askApi('Q', ctl.signal, gemini)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('a 429 reads as the wording the cooldown has always matched', async () => {
    const { GENUINE_LIMIT_ERROR } = await import('../src/background/ai');
    reply(429, {});
    const err = (await askApi('Q', signal(), gemini).catch(e => e)) as Error;
    expect(GENUINE_LIMIT_ERROR.test(err.message)).toBe(true);
  });
});
