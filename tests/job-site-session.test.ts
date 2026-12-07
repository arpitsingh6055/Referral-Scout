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

it('works on any site from where its own sign-in page sends the browser', async () => {
  const { signInPageEvidence } = await import('../src/background/job-sites');
  const { jobSite } = await import('../src/shared/job-sites');
  const c = (globalThis as unknown as { chrome: { tabs: { get: () => Promise<unknown> } } }).chrome;
  // Signed in: Indeed sends its sign-in page on to the account settings (measured, Dec 2026).
  c.tabs.get = async () => ({ status: 'complete', url: 'https://secure.indeed.com/settings/account' });
  expect(await signInPageEvidence(jobSite('indeed')!)).toBe('signed-in');
  // Signed out: the sign-in page stays put after it has loaded.
  c.tabs.get = async () => ({ status: 'complete', url: 'https://secure.indeed.com/auth?hl=en_IN&co=IN' });
  expect(await signInPageEvidence(jobSite('indeed')!)).toBe('signed-out');
}, 15000);

it('never calls a person signed out because a page shows a "Log in" link', async () => {
  const c = (globalThis as unknown as { chrome: Record<string, unknown> }).chrome;
  c.scripting = {
    executeScript: async () => [{ result: { cards: [], signedIn: false, signedOut: true, blocked: false, pending: false } }],
  };
  c.tabs = {
    query: async () => [{ id: 7, status: 'complete', windowId: 1 }],
    get: async () => ({ status: 'complete', url: 'https://www.naukri.com/mnjuser/homepage' }),
  };
  const { checkSession } = await import('../src/background/job-sites');
  expect((await checkSession('naukri')).naukri).toMatchObject({ session: 'signed-in', evidence: 'sign-in-page' });
});
