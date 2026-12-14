/**
 * A finished job search is an inbox, not a gate (Dec 2026).
 *
 * Before: one search, and the product was stuck. Home showed only "See the new jobs", the pill read "Your turn"
 * forever, nothing on a job said "not for me", and pressing Find jobs again started from an empty list, so every
 * job not yet decided on disappeared and discovery memory kept it out of all later searches as "already shown".
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSettings, emptyNetwork, type NetworkState } from '../src/shared/network';
import type { FoundJob } from '../src/shared/jobsearch';
import { searchInbox, undecidedFound } from '../src/shared/journey';
import { getNetwork, networkTick, turnCount, updateNetwork } from '../src/background/network';
import { clearDatabase, closeDatabase } from '../src/storage/database';

vi.mock('../src/background/network', async original => ({
  ...(await original<typeof import('../src/background/network')>()),
  networkTick: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../src/background/ai', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/background/ai')>()),
  askAi: vi.fn().mockRejectedValue(new Error('not available')),
  clearAiJobs: vi.fn(),
  apiConfig: vi.fn(async () => null),
  saveApiConfig: vi.fn(),
  askApi: vi.fn(),
}));
vi.mock('../src/background/usage', () => ({ pingUsage: vi.fn().mockResolvedValue(undefined), USAGE_ENDPOINT: '' }));
vi.mock('../src/background/network-browser', () => ({
  closeWorkWindow: vi.fn().mockResolvedValue(undefined),
  networkCommand: vi.fn(),
  networkTab: vi.fn().mockResolvedValue(9),
  readyNetworkTab: vi.fn(),
  showWorkTab: vi.fn(),
  openWorkTab: vi.fn().mockResolvedValue(9),
}));

const ID = 'ext-id';
const me = { name: 'Arpit Singh', url: 'https://www.linkedin.com/in/arpit45/', headline: 'PGDM', location: 'India', about: '' };
const found = (n: number, patch: Partial<FoundJob> = {}): FoundJob => ({
  id: String(n),
  url: `https://www.linkedin.com/jobs/view/${n}/`,
  title: `Product Intern ${n}`,
  company: `Company ${n}`,
  location: 'India',
  insight: '',
  term: 'product intern',
  score: 5,
  picked: false,
  ...patch,
});
const search = (jobs: FoundJob[], patch = {}): NonNullable<NetworkState['jobSearch']> => ({
  status: 'choosing',
  cursor: 1,
  found: jobs,
  startedAt: 1,
  finishedAt: 2,
  ...patch,
});
type Reply = { ok: boolean; data?: unknown; error?: string };
const listeners: ((input: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | void)[] = [];
const send = (request: Record<string, unknown>) =>
  new Promise<Reply>(resolve => {
    for (const l of listeners) if (l(request, { id: ID }, r => resolve(r as Reply)) === true) return;
    resolve({ ok: false, error: 'ignored' });
  });
const ok = async (request: Record<string, unknown>) => {
  const r = await send(request);
  expect(r.error).toBeUndefined();
  return r;
};
const seed = (patch: Partial<NetworkState> = {}) =>
  updateNetwork(() => ({
    ...emptyNetwork(),
    profile: me as never,
    ownerVerifiedAt: Date.now(),
    outreachRiskAckAt: 1,
    settings: { ...defaultSettings, roles: ['Product intern'] },
    ...patch,
  }));

beforeEach(async () => {
  listeners.length = 0;
  vi.mocked(networkTick).mockClear();
  vi.stubGlobal('chrome', {
    runtime: { id: ID, onMessage: { addListener: (fn: (typeof listeners)[number]) => listeners.push(fn) } },
    tabs: { sendMessage: vi.fn().mockResolvedValue(undefined), query: vi.fn().mockResolvedValue([]) },
    sidePanel: {},
  });
  (await import('../src/background/network-messages')).registerNetworkMessages();
  (await import('../src/background/journey-actions')).registerJourneyMessages();
});
afterEach(async () => {
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
});

it('counts only jobs not acted on as undecided: applied, saved, queued and asked-about ones are decided', () => {
  const network = {
    ...emptyNetwork(),
    jobSearch: search([found(1), found(2), found(3), found(4), found(5, { signals: { applied: true } as never })]),
    saved: [
      {
        type: 'job' as const,
        url: found(2).url,
        title: 'x',
        subtitle: 'Company 2',
        company: 'Company 2',
        note: '',
        savedAt: 1,
        status: 'saved' as const,
      },
    ],
    applyQueue: [found(3).url],
    referralJobs: [
      { url: found(4).url, title: 'x', company: 'Company 4', location: '', mode: 'referral' as const, addedAt: 1, cursor: 0, found: 0 },
    ],
  };
  expect(undecidedFound(network).map(f => f.id)).toEqual(['1']);
  expect(searchInbox(network)).toMatchObject({ found: 5, undecided: 1, unseen: true });
});

it('is "your turn" only until the list has been looked at once', async () => {
  await seed({ jobSearch: search([found(1), found(2)]) });
  expect(turnCount(await getNetwork())).toBe(1);
  await ok({ kind: 'network', action: 'seenJobSearch' });
  const s = await getNetwork();
  expect(s.jobSearch!.seenAt).toBeGreaterThan(0);
  expect(searchInbox(s)).toMatchObject({ undecided: 2, unseen: false });
  expect(turnCount(s)).toBe(0);
});

it('"Not for me" takes one job off the list, and Undo puts it back', async () => {
  await seed({ jobSearch: search([found(1), found(2), found(3)]) });
  await ok({ kind: 'journey', action: 'dismiss', url: found(2).url });
  let s = await getNetwork();
  expect(s.jobSearch!.found.map(f => f.id)).toEqual(['1', '3']);
  expect(s.undo).toMatchObject({ label: 'Set aside Product Intern 2 at Company 2' });
  await ok({ kind: 'network', action: 'undo' });
  s = await getNetwork();
  expect(s.jobSearch!.found.map(f => f.id).sort()).toEqual(['1', '2', '3']);
});

it('"Set aside the rest" clears only undecided jobs, keeping saved and applied ones', async () => {
  await seed({
    jobSearch: search([found(1), found(2), found(3)]),
    saved: [
      { type: 'job', url: found(2).url, title: 'x', subtitle: 'Company 2', company: 'Company 2', note: '', savedAt: 1, status: 'saved' },
    ],
  });
  await ok({ kind: 'journey', action: 'dismissRest' });
  const s = await getNetwork();
  expect(s.jobSearch!.found.map(f => f.id)).toEqual(['2']);
  expect(searchInbox(s)).toMatchObject({ undecided: 0, unseen: false });
  expect(s.undo?.found?.map(f => f.id).sort()).toEqual(['1', '3']);
});

it('a new search keeps the undecided jobs of the last one, and cancelling it gives them back', async () => {
  await seed({ jobSearch: search([found(1), found(2)]), applyQueue: [found(2).url] });
  await ok({ kind: 'network', action: 'findJobs' });
  let s = await getNetwork();
  expect(s.jobSearch).toMatchObject({ status: 'finding', found: [] });
  // Job 2 is queued to apply, so it is decided and lives on elsewhere; job 1 is the one that would have been lost.
  expect(s.jobSearch!.carried!.map(f => f.id)).toEqual(['1']);
  await ok({ kind: 'network', action: 'cancelJobSearch' });
  s = await getNetwork();
  expect(s.jobSearch).toMatchObject({ status: 'choosing' });
  expect(s.jobSearch!.found.map(f => f.id)).toEqual(['1']);
  expect(s.status).toMatch(/1 undecided job is still under Jobs/);
});
