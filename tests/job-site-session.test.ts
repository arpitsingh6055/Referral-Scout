/** Session detection for other job boards: a signed-in person must never be reported as signed out. */
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/background/network-browser', () => ({
  acquireWorkerSlot: async () => () => undefined,
  openWorkTab: async () => 99,
  closeWorkTab: async () => undefined,
}));
vi.mock('../src/storage/state', () => ({ read: async () => undefined }));

let store: Record<string, unknown>;
beforeEach(() => {
  store = {};
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => Object.assign(store, o),
      },
    },
    // Access was given to www.naukri.com only, as the site switch asks for; the sign-in cookie lives on ".naukri.com".
    permissions: { contains: async ({ origins }: { origins: string[] }) => origins.every(o => o.startsWith('https://www.')) },
    cookies: { getAll: async () => [] },
    tabs: {
      query: async () => [{ id: 7, status: 'complete', windowId: 1 }],
      get: async () => ({ status: 'complete' }),
    },
    scripting: {
      executeScript: async () => [{ result: { cards: [], signedIn: true, signedOut: false, blocked: false, pending: false } }],
    },
  };
  vi.resetModules();
});

it('reads the person’s open Naukri tab instead of trusting an empty cookie list it was never allowed to see', async () => {
  const { checkSession } = await import('../src/background/job-sites');
  const all = await checkSession('naukri');
  expect(all.naukri).toMatchObject({ session: 'signed-in', evidence: 'open-tab' });
});
