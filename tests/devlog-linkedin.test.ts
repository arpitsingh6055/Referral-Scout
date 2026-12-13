import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';

/** Developer mode records each command the extension runs on a LinkedIn page, with the page and the result or error. */
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('logs a LinkedIn command with its page and result, and a failed one with its error', async () => {
  let reply: unknown;
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', onMessage: { addListener: vi.fn() } },
    storage: {
      local: { get: async () => ({ 'rs-dev-mode': true }), set: async () => undefined },
      onChanged: { addListener: () => undefined },
    },
    tabs: {
      get: async () => ({ url: 'https://www.linkedin.com/in/someone/' }),
      sendMessage: vi.fn(async (_tab: number, cmd: { requestId: string }) => ({ ...(reply as object), requestId: cmd.requestId })),
    },
  });
  const { networkCommand } = await import('../src/background/network-browser');
  const dev = await import('../src/shared/devlog');
  reply = { ok: true, data: { state: 'not-connected' } };
  await networkCommand(7, { action: 'relationship' } as never, new AbortController().signal);
  reply = { ok: false, error: 'Connect button not found' };
  await expect(networkCommand(7, { action: 'relationship' } as never, new AbortController().signal)).rejects.toThrow('Connect button');
  await dev.devLog({ kind: 'note', title: 'flush', body: '' });
  const entries = (await dev.readDevLog()).filter(e => e.kind === 'linkedin');
  expect(entries.map(e => e.title)).toEqual(['relationship', 'relationship · failed']);
  const ok = JSON.parse(entries[0]!.body) as { page: string; result: unknown; command: { action: string } };
  expect(ok.page).toBe('https://www.linkedin.com/in/someone/');
  expect(ok.result).toEqual({ state: 'not-connected' });
  expect(ok.command.action).toBe('relationship');
  expect(JSON.parse(entries[1]!.body).error).toBe('Connect button not found');
  expect(dev.fileNameOf(entries[0]!)).toMatch(/^linkedin-actions\//);
  await dev.clearDevLog();
});
