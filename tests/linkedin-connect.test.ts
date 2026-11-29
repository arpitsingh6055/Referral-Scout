// @vitest-environment-options { "url": "https://www.linkedin.com/in/alex/" }
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const URL_ = 'https://www.linkedin.com/in/alex/';
let listener!: (input: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | void;

beforeEach(async () => {
  vi.resetModules();
  delete (globalThis as { __referralScoutNetworkV1?: boolean }).__referralScoutNetworkV1;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'abc',
      getURL: (p: string) => `chrome-extension://abc/${p}`,
      onMessage: {
        addListener: (fn: typeof listener) => {
          listener = fn;
        },
      },
      sendMessage: vi.fn(),
    },
  });
  await import('../src/content/network');
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('rejects automated LinkedIn connect commands under Gate 1 v0.62.0 compliance boundary', async () => {
  const cmd = {
    kind: 'network.page',
    requestId: crypto.randomUUID(),
    deadline: Date.now() + 60000,
    action: 'connect',
    url: URL_,
    intentId: crypto.randomUUID(),
    body: 'Hi Alex',
    noteMode: 'preferred',
  };
  const reply = await new Promise<{ ok: boolean; error?: string }>(resolve =>
    listener(cmd, { id: 'abc', url: 'chrome-extension://abc/service-worker.js', origin: 'chrome-extension://abc' }, resolve as never),
  );
  expect(reply.ok).toBe(false);
  expect(reply.error).toMatch(/disabled in Referral Scout v0\.62\.0/i);
});

it('rejects LinkedIn relationship DOM scraping commands cleanly', async () => {
  const cmd = {
    kind: 'network.page',
    requestId: crypto.randomUUID(),
    deadline: Date.now() + 60000,
    action: 'relationship',
    url: URL_,
  };
  const reply = await new Promise<{ ok: boolean; error?: string }>(resolve =>
    listener(cmd, { id: 'abc', url: 'chrome-extension://abc/service-worker.js', origin: 'chrome-extension://abc' }, resolve as never),
  );
  expect(reply.ok).toBe(false);
  expect(reply.error).toMatch(/disabled in Referral Scout v0\.62\.0/i);
});

it('reports restricted status on network.ping without inspecting DOM', async () => {
  const reply = await new Promise<{ ok: boolean; restricted?: boolean; error?: string }>(resolve =>
    listener(
      { kind: 'network.ping' },
      { id: 'abc', url: 'chrome-extension://abc/service-worker.js', origin: 'chrome-extension://abc' },
      resolve as never,
    ),
  );
  expect(reply.ok).toBe(false);
  expect(reply.restricted).toBe(true);
});
