import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSettings, emptyNetwork, type NetworkContact } from '../src/shared/network';
import { getNetwork, mergeContact, networkTick, pauseNetwork, queueReferral, turnCount, updateNetwork } from '../src/background/network';
import { networkCommand, networkTab } from '../src/background/network-browser';
import { clearDatabase, closeDatabase } from '../src/storage/database';

vi.mock('../src/background/network-ai', () => ({
  askChatGpt: vi.fn().mockRejectedValue(new Error('not available')),
  clearAiJobs: vi.fn(),
  prepareInvitation: vi.fn().mockResolvedValue('AI note'),
  prepareIntroduction: vi.fn().mockResolvedValue('AI intro'),
  prepareDossier: vi.fn().mockResolvedValue('dossier'),
}));
vi.mock('../src/background/network-browser', () => ({
  closeWorkWindow: vi.fn().mockResolvedValue(undefined),
  networkCommand: vi.fn(),
  networkTab: vi.fn().mockResolvedValue(9),
  readyNetworkTab: vi.fn(),
  showWorkTab: vi.fn(),
  openWorkTab: vi.fn().mockResolvedValue(9),
  PARALLEL_PAGES: 4,
  readPagesInParallel: vi.fn(async () => new Map()),
}));

const me = { name: 'Arpit Singh', url: 'https://www.linkedin.com/in/arpit45/', headline: 'PGDM', location: 'India', about: '' };
const card = (slug: string, headline: string, degree = 2) => ({
  name: slug.replace(/-/g, ' '),
  url: `https://www.linkedin.com/in/${slug}/`,
  headline,
  location: 'Pune, Maharashtra, India',
  about: '',
  degree,
});
const person = (slug: string, patch: Partial<NetworkContact> = {}): NetworkContact => ({
  ...card(slug, 'Recruiter at Acme'),
  rawText: 'Recruiter at Acme',
  state: 'shortlisted',
  reason: 'Recruiting / people team',
  score: 100,
  addedAt: 1,
  checkedAt: 0,
  requestedAt: 0,
  messagedAt: 0,
  message: '',
  ...patch,
});
async function seed(patch: Partial<ReturnType<typeof emptyNetwork>> = {}, settings: Partial<typeof defaultSettings> = {}) {
  return updateNetwork(() => ({
    ...emptyNetwork(),
    active: true,
    profile: me,
    ownerVerifiedAt: Date.now(),
    dossier: '',
    location: 'India',
    ...patch,
    settings: { ...defaultSettings, roles: ['Product Management internship'], ...settings },
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 9, 11, 0, 0));
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkTab).mockReset().mockResolvedValue(9);
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
    alarms: { create: vi.fn() },
  });
});
afterEach(async () => {
  vi.useRealTimers();
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
});

it('enforces Gate 1 compliance in networkTick: pauses active LinkedIn search/outreach and preserves local history without browser automation', async () => {
  await seed({
    active: true,
    checkRequested: true,
    jobSearch: { status: 'finding', cursor: 1, found: [], startedAt: 1 },
    contacts: [person('queued'), person('pending', { state: 'pending', requestedAt: 1 })],
  });
  await networkTick();
  const saved = await getNetwork();
  expect(saved.active).toBe(false);
  expect(saved.paused).toBe(true);
  expect(saved.checkRequested).toBeUndefined();
  expect(saved.jobSearch?.status).toBe('choosing');
  expect(saved.contacts).toHaveLength(2);
  expect(networkTab).not.toHaveBeenCalled();
  expect(networkCommand).not.toHaveBeenCalled();
});

it('refuses queueReferral background searches under Gate 1 while keeping existing saved referralJobs intact', async () => {
  const jobs = Array.from({ length: 150 }, (_, i) => ({
    url: `https://www.linkedin.com/jobs/view/${1000 + i}/`,
    title: `Role ${i}`,
    company: `Company ${i}`,
    location: '',
    mode: 'referral' as const,
    addedAt: i,
    cursor: 0,
    found: 0,
    finishedAt: 1,
  }));
  await seed({ active: false, referralJobs: jobs });
  const res = await queueReferral(
    { url: 'https://www.linkedin.com/jobs/view/9999/', title: 'New role', company: 'NewCo', location: '' },
    'connections',
  );
  expect(res.ok).toBe(false);
  expect(res.message).toMatch(/Blocked under v0\.62\.0 LinkedIn compliance boundary/i);
  expect((await getNetwork()).referralJobs).toHaveLength(150);
  expect(networkTab).not.toHaveBeenCalled();
});

it('prunes action history older than 35 days', async () => {
  await seed({
    actions: [
      { at: Date.now() - 40 * 86400000, kind: 'connect', url: 'https://www.linkedin.com/in/old/', confirmed: true },
      { at: Date.now() - 86400000, kind: 'connect', url: 'https://www.linkedin.com/in/new/', confirmed: true },
    ],
  });
  expect((await getNetwork()).actions).toHaveLength(2);
  await updateNetwork(s => ({ ...s, status: 'x' }));
  expect((await getNetwork()).actions.map(a => a.url)).toEqual(['https://www.linkedin.com/in/new/']);
});

it('remembers what was running when paused (even if paused twice), and can say what is left to do', async () => {
  const { unfinished } = await import('../src/shared/network');
  await seed({
    scope: 'all',
    contacts: [person('queued')],
    plan: { forRoles: 'x', terms: ['a', 'b', 'c'], titles: { large: [], mid: [], small: [] }, source: 'rules', at: 1 },
    jobSearch: { status: 'finding', cursor: 1, found: [], startedAt: 1 },
    referralJobs: [
      {
        url: 'https://www.linkedin.com/jobs/view/1/',
        title: 'T',
        company: 'Acme',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 2,
        found: 0,
      },
    ],
  });
  await pauseNetwork();
  await pauseNetwork('Outreach paused by user.');
  const saved = await getNetwork();
  expect(saved).toMatchObject({
    active: false,
    paused: true,
    resumeTo: { active: true, scope: 'all' },
    status: 'Outreach paused by user.',
  });
  expect(unfinished(saved)).toEqual([
    'the job search (1 of 3 titles done)',
    'people searches at 1 company',
    '1 message or invitation to send',
  ]);
});

it('reads who has replied from user-supplied list: only someone who was asked, whose latest message is theirs, and never a shared name', async () => {
  const { repliesFrom } = await import('../src/shared/network');
  const asked = (slug: string) => person(slug, { state: 'messaged', messagedAt: 5 });
  const rows = [
    { name: 'Ananya Rao (She/Her)', mine: false },
    { name: 'rahul mehta', mine: true },
    { name: 'Sam Lee', mine: false },
    { name: 'A Stranger', mine: false },
  ];
  const twins = [asked('sam-lee'), { ...asked('sam-lee'), url: 'https://www.linkedin.com/in/sam-lee-2/' }];
  expect(repliesFrom(rows, [asked('ananya-rao'), asked('rahul-mehta'), ...twins])).toEqual(['https://www.linkedin.com/in/ananya-rao/']);
});

it('keeps what the person changed on a contact while background work ran (no stale copy written back)', () => {
  const before = person('busy', { companyName: 'Acme' });
  const stored = { ...before, outcome: 'referred' as const, outcomeAt: 123 };
  const worked = { ...before, state: 'review' as const, reason: 'Draft prepared' };
  const merged = mergeContact(stored, worked, before);
  expect(merged.state).toBe('review');
  expect(merged).toMatchObject({ outcome: 'referred', outcomeAt: 123 });
});

it('counts what waits for the person, for the toolbar badge', async () => {
  const base = await seed({
    contacts: [person('a', { state: 'review' }), person('b', { state: 'review', approved: true }), person('c', { state: 'attention' })],
    jobSearch: {
      status: 'choosing',
      cursor: 1,
      found: [{ id: '1', url: 'u', title: 't', company: 'c', location: '', insight: '', term: 't', score: 1, picked: true }],
      startedAt: 1,
    },
  });
  expect(turnCount(base)).toBe(3);
  expect(turnCount({ ...base, paused: true })).toBe(0);
});

it('pauses (and so "Delete everything" works) when no background tab is open, without passing Chrome a negative tab id', async () => {
  const { write } = await import('../src/storage/state');
  await seed();
  await write('network-tab', -1);
  const sendMessage = vi.fn((id: number) => {
    if (id < 0) throw new Error("Error at parameter 'tabId': Value must be at least 0.");
    return Promise.resolve({});
  });
  (globalThis as unknown as { chrome: { tabs: { sendMessage: unknown } } }).chrome.tabs.sendMessage = sendMessage;
  await expect(pauseNetwork()).resolves.toBeUndefined();
  expect(sendMessage).not.toHaveBeenCalled();
  expect((await getNetwork()).paused).toBe(true);
});
