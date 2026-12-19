/*
 * Proof that the PRODUCTION LinkedIn search path goes through the registered adapter and actually paginates.
 *
 * The unit tests in source-orchestration.test.ts exercise the adapter directly, which would pass just as well if
 * the production engine still had its own private scrape loop. These run the real engine tick and assert on the
 * URLs the browser layer was asked to open, which is the only evidence that the new path is the one in use.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSettings, emptyNetwork } from '../src/shared/network';
import { getNetwork, networkTick, updateNetwork } from '../src/background/network';
import { holdTab, networkCommand, networkTab, showHeldTab } from '../src/background/network-browser';
import { clearDatabase, closeDatabase } from '../src/storage/database';
import { LINKEDIN_PAGE_SIZE } from '../src/shared/jobsearch';

vi.mock('../src/background/network-ai', () => ({
  prepareInvitation: vi.fn().mockResolvedValue('note'),
  prepareIntroduction: vi.fn().mockResolvedValue('intro'),
  prepareDossier: vi.fn().mockResolvedValue('dossier'),
}));
vi.mock('../src/background/ai', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/background/ai')>()),
  askAi: vi.fn().mockRejectedValue(new Error('not available')),
  clearAiJobs: vi.fn(),
}));
vi.mock('../src/background/network-browser', () => ({
  closeWorkWindow: vi.fn().mockResolvedValue(undefined),
  networkCommand: vi.fn(),
  networkTab: vi.fn().mockResolvedValue(9),
  readyNetworkTab: vi.fn(),
  showWorkTab: vi.fn(),
  openWorkTab: vi.fn().mockResolvedValue(9),
  PARALLEL_PAGES: 2,
  readPagesInParallel: vi.fn(async () => new Map()),
  holdTab: vi.fn().mockResolvedValue(undefined),
  showHeldTab: vi.fn().mockResolvedValue(true),
}));

const me = { name: 'Arpit Singh', url: 'https://www.linkedin.com/in/arpit45/', headline: 'PGDM', location: 'India', about: '' };
const row = (id: string, company: string) => ({
  id,
  title: 'Operations Intern',
  company,
  location: 'Bengaluru',
  insight: '',
});
/**
 * Answers the page commands by action. Reading a page of results now also gathers that page's descriptions from
 * the split view, so a test that queued one reply per page would have its page-two reply eaten by the harvest.
 */
function respond(pages: Record<string, unknown>[][]): void {
  let page = 0;
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) => {
    const action = (cmd as { action?: string }).action;
    if (action === 'jobTexts') return ((cmd as { ids?: string[] }).ids ?? []).map(id => ({ id, text: `Description of ${id}.` }));
    if (action === 'jobs') return pages[page++] ?? [];
    return [];
  });
}

/** Every URL the engine asked the browser layer to open, in order. */
const opened = () => vi.mocked(networkTab).mock.calls.map(c => new URL(String(c[0])));
const startsOf = () => opened().map(u => u.searchParams.get('start'));

async function seed(settings: Partial<typeof defaultSettings> = {}) {
  return updateNetwork(() => ({
    ...emptyNetwork(),
    active: true,
    outreachRiskAckAt: 1,
    profile: me,
    ownerVerifiedAt: Date.now(),
    dossier: '',
    location: 'India',
    jobSearch: { status: 'finding' as const, cursor: 0, found: [], startedAt: 1 },
    // One term keeps the assertions about page offsets unambiguous.
    plan: {
      forRoles: 'Operations intern',
      terms: ['operations intern'],
      titles: { large: [], mid: [], small: [] },
      source: 'rules' as const,
      at: 1,
    },
    settings: { ...defaultSettings, roles: ['Operations intern'], ...settings },
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 9, 11, 0, 0));
  // The list read answers with a description per job, as a working results page does.
  vi.mocked(networkCommand)
    .mockReset()
    .mockImplementation(async (_tab, cmd) =>
      cmd.action === 'jobTexts' ? (cmd.ids ?? []).map(id => ({ id, text: `Description of ${id}.` })) : undefined,
    );
  vi.mocked(networkTab).mockReset().mockResolvedValue(9);
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
    alarms: { create: vi.fn() },
  });
});
afterEach(async () => {
  vi.useRealTimers();
  await closeDatabase();
  await clearDatabase().catch(() => undefined);
});

it('the production tick opens page 2 and page 3 of a search term, not page 1 alone', async () => {
  await seed({ jobPages: 3 });
  respond([[row('11', 'Stripe'), row('12', 'Lane')], [row('13', 'Zepto')], [row('14', 'Meesho')]]);
  await networkTick();

  // Three real navigations for one term: the first with no offset, then LinkedIn's own 25-per-page offsets.
  expect(startsOf()).toEqual([null, String(LINKEDIN_PAGE_SIZE), String(2 * LINKEDIN_PAGE_SIZE)]);
  const saved = await getNetwork();
  expect(saved.jobSearch!.found.map(j => j.id)).toEqual(['11', '12', '13', '14']);
  expect(saved.jobSearch!.cursor).toBe(1); // the term is finished and the tick advanced
});

it('honours the page setting, so one page is still one navigation', async () => {
  await seed({ jobPages: 1 });
  respond([[row('21', 'Stripe')]]);
  await networkTick();
  expect(startsOf()).toEqual([null]);
  expect((await getNetwork()).jobSearch!.found).toHaveLength(1);
});

it('stops paginating when LinkedIn serves the same page again', async () => {
  await seed({ jobPages: 4 });
  respond([[row('31', 'Stripe')], [row('31', 'Stripe')], [row('31', 'Stripe')], [row('31', 'Stripe')]]);
  await networkTick();
  expect(opened()).toHaveLength(2); // page 1, then page 2 recognised as the same listings
  expect((await getNetwork()).jobSearch!.found.map(j => j.id)).toEqual(['31']);
});

it('keeps the listings it read when a later page fails to open', async () => {
  await seed({ jobPages: 3 });
  let seen = 0;
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) => {
    const action = (cmd as { action?: string }).action;
    if (action === 'jobTexts') return [];
    if (seen++ === 0) return [row('41', 'Stripe'), row('42', 'Lane')];
    throw new Error('LinkedIn did not open job search.');
  });
  await networkTick();
  const saved = await getNetwork();
  expect(saved.jobSearch!.found.map(j => j.id)).toEqual(['41', '42']);
  expect(saved.jobSearch!.cursor).toBe(1);
});

it('names a failed term instead of reporting it as zero jobs found', async () => {
  await seed({ jobPages: 2 });
  vi.mocked(networkCommand).mockRejectedValue(new Error('LinkedIn did not open job search.'));
  await networkTick();
  const saved = await getNetwork();
  expect(saved.jobSearch!.found).toEqual([]);
  expect(saved.status).toContain('could not be read');
  expect(saved.status).not.toMatch(/0 listings read/);
  expect(saved.jobSearch!.cursor).toBe(1); // the search moves on rather than stalling
});

it('carries the promoted flag and LinkedIn insight through the adapter round trip', async () => {
  await seed({ jobPages: 1 });
  vi.mocked(networkCommand).mockResolvedValueOnce([{ ...row('51', 'Stripe'), insight: '3 connections work here', promoted: true }]);
  await networkTick();
  const found = (await getNetwork()).jobSearch!.found[0]!;
  expect(found.promoted).toBe(true);
  expect(found.insight).toBe('3 connections work here');
  expect(found.url).toBe('https://www.linkedin.com/jobs/view/51/');
  expect(found.term).toBe('operations intern');
  expect(typeof found.score).toBe('number');
});

it('an account-level problem still stops the search instead of being swallowed as a source failure', async () => {
  await seed({ jobPages: 2 });
  vi.mocked(networkCommand).mockRejectedValue(new Error('Your LinkedIn account needs verification before continuing.'));
  await networkTick();
  const saved = await getNetwork();
  // The engine's own error handling takes over: the run is not quietly reported as an empty term.
  expect(saved.jobSearch?.found ?? []).toEqual([]);
  expect(String(saved.status ?? '')).not.toMatch(/listings read/);
});

it('does not search the same term twice in one tick', async () => {
  await seed({ jobPages: 1 });
  respond([[row('61', 'Stripe')]]);
  await networkTick();
  // India resolves to a geoId, so the term stays the keywords and the place is a facet rather than text.
  expect(opened().map(u => u.searchParams.get('keywords'))).toEqual(['operations intern']);
  expect(opened().map(u => u.searchParams.get('geoId'))).toEqual(['102713980']);
  expect(vi.mocked(networkCommand).mock.calls.filter(c => (c[1] as { action?: string }).action === 'jobs')).toHaveLength(1);
});

it('gathers descriptions from the results page itself, instead of opening a tab per job', async () => {
  /*
   * The point of the change. Descriptions used to be fetched by the ranking pass, one full page load per job in
   * its own worker tab. They are now read from the split view while the list is already open, so the only
   * navigations in a search are its result pages.
   */
  await seed({ jobPages: 1 });
  const asked: string[][] = [];
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) => {
    const c = cmd as { action?: string; ids?: string[] };
    if (c.action === 'jobTexts') {
      asked.push(c.ids ?? []);
      return (c.ids ?? []).map(id => ({ id, text: `Full description for ${id}. Requires SQL.` }));
    }
    if (c.action === 'jobs') return [row('71', 'Stripe'), row('72', 'Lane'), row('73', 'Zepto')];
    return [];
  });
  await networkTick();

  // Every card on the page was read, in one command, on the page that was already open.
  expect(asked).toEqual([['71', '72', '73']]);
  // One navigation for the whole term: the results page. No per-job page loads.
  expect(opened()).toHaveLength(1);
});

it('a list that does not show its descriptions within 1.5 minutes stops the search and leaves the LinkedIn tab open', async () => {
  /*
   * The person's rule (19 Dec 2026): give the list read 1.5 minutes. Running over means something is wrong on the
   * page, most often a sign-out, so the tab is kept as it is, brought forward, and the person is told to check it.
   */
  await seed({ jobPages: 1 });
  vi.mocked(holdTab).mockClear();
  vi.mocked(showHeldTab).mockClear();
  let allowed = 0;
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd, _signal, allowMs) => {
    const c = cmd as { action?: string };
    if (c.action === 'jobTexts') {
      allowed = allowMs ?? 0;
      throw new Error('LinkedIn took too long to respond.');
    }
    if (c.action === 'jobs') return [row('81', 'Stripe'), row('82', 'Lane'), row('83', 'Zepto')];
    return [];
  });
  await networkTick();
  const saved = await getNetwork();
  expect(allowed).toBe(90_000);
  expect(vi.mocked(holdTab)).toHaveBeenCalledWith(9);
  expect(vi.mocked(showHeldTab)).toHaveBeenCalledWith(9);
  expect(saved.paused).toBeTruthy();
  expect(saved.status).toMatch(/LinkedIn tab is left open .*signed out/);
});

it('a results page where not one description shows (signed out) is treated the same way', async () => {
  await seed({ jobPages: 1 });
  vi.mocked(holdTab).mockClear();
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) => {
    const c = cmd as { action?: string; ids?: string[] };
    if (c.action === 'jobTexts') return (c.ids ?? []).map(id => ({ id, text: '' }));
    if (c.action === 'jobs') return [row('91', 'Stripe'), row('92', 'Lane'), row('93', 'Zepto')];
    return [];
  });
  await networkTick();
  expect(vi.mocked(holdTab)).toHaveBeenCalledWith(9);
  expect((await getNetwork()).paused).toBeTruthy();
});

it('reads every job on the results page, not one per company or a capped few', async () => {
  await seed({ jobPages: 1 });
  const asked: string[][] = [];
  const many = Array.from({ length: 30 }, (_, i) => row(String(900 + i), `Co${i}`));
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) => {
    const c = cmd as { action?: string; ids?: string[] };
    if (c.action === 'jobTexts') {
      asked.push(c.ids ?? []);
      return (c.ids ?? []).map(id => ({ id, text: `desc ${id}` }));
    }
    if (c.action === 'jobs') return many;
    return [];
  });
  await networkTick();
  // 15 Dec 2026: every listing's description is read while the list is open.
  expect(asked[0]!.length).toBe(30);
});
