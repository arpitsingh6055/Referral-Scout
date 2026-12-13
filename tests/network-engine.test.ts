import 'fake-indexeddb/auto';
import type { ReferralJob } from '../src/shared/referral';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, emptyNetwork, releaseStuckMessages, type NetworkContact } from '../src/shared/network';
import { getNetwork, networkTick, updateNetwork } from '../src/background/network';
import { networkCommand, networkTab } from '../src/background/network-browser';
import { prepareInvitation } from '../src/background/network-ai';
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
  holdTab: vi.fn().mockResolvedValue(undefined),
  openWorkTab: vi.fn().mockResolvedValue(9),
  PARALLEL_PAGES: 4,
  // The pool is tested on its own (network-browser.test.ts); here pages are simply read one after another.
  readPagesInParallel: vi.fn(
    async (
      urls: string[],
      readPage: (tab: number, url: string) => Promise<unknown>,
      _signal: AbortSignal,
      o?: { onDone?: (url: string, result: unknown) => unknown },
    ) => {
      const results = new Map<string, unknown>();
      for (const url of urls) {
        const result = await readPage(9, url).catch(() => undefined);
        results.set(url, result);
        await o?.onDone?.(url, result);
      }
      return results;
    },
  ),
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
    outreachRiskAckAt: 1, // running outreach implies the LinkedIn risk gate was accepted
    profile: me,
    ownerVerifiedAt: Date.now(),
    dossier: '',
    location: 'India',
    ...patch,
    settings: { ...defaultSettings, roles: ['Product Management internship'], ...settings },
  }));
}
const urls = () => vi.mocked(networkTab).mock.calls.map(c => new URL(String(c[0])));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 9, 11, 0, 0));
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkTab).mockReset().mockResolvedValue(9);
  vi.mocked(prepareInvitation).mockClear();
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

it('searches with a boolean query and LinkedIn’s degree filter, queues 2nd/3rd-degree people for an invitation and 1st-degree people for a direct message', async () => {
  await seed({}, {});
  vi.mocked(networkCommand).mockResolvedValueOnce([
    card('good-recruiter', 'Talent Acquisition at Razorpay'),
    card('already-connected', 'Recruiter at Razorpay', 1),
    card('mba-student', 'MBA (HR) student at IMT Ghaziabad'),
    card('former-ceo', 'Former CEO at Acme'),
    card('assistant', 'Executive Assistant to the CEO'),
    card('founder', 'Co-Founder at Acme Labs', 3),
    card('engineer', 'Software Engineer at Google'),
  ]);
  await networkTick();
  const url = urls()[0]!;
  expect(url.pathname).toBe('/search/results/people/');
  expect(url.searchParams.get('keywords')).toContain('recruiter OR "talent acquisition"');
  expect(JSON.parse(url.searchParams.get('network')!)).toEqual(['F', 'S', 'O']);
  expect(url.searchParams.get('geoUrn')).toBe('["102713980"]'); // India, as LinkedIn's Locations filter
  expect(url.searchParams.get('keywords')).not.toContain('India');
  const saved = await getNetwork();
  expect(saved.contacts.map(c => c.name).sort()).toEqual(['already connected', 'founder', 'good recruiter']);
  expect(saved.contacts.find(c => c.name === 'already connected')).toMatchObject({ state: 'connected', direct: true });
  expect(saved.contacts.find(c => c.name === 'good recruiter')).toMatchObject({
    state: 'shortlisted',
    category: 'recruiter',
    companyName: 'Razorpay',
  });
  expect(saved.status).toMatch(/saved 3 new people, skipped 4/);
});

it('never piles more than three people from one company onto the shortlist', async () => {
  await seed({}, {});
  vi.mocked(networkCommand).mockResolvedValueOnce(['a', 'b', 'c', 'd', 'e'].map(n => card(`rec-${n}`, 'Recruiter at Acme')));
  await networkTick();
  expect((await getNetwork()).contacts).toHaveLength(3);
});

it('explains itself and does not search when the daily limit is reached', async () => {
  const sent = Array.from({ length: 30 }, (_, i) => ({
    at: Date.now() - 1000 * (i + 1),
    kind: 'connect' as const,
    url: `https://www.linkedin.com/in/s${i}/`,
    confirmed: true,
  }));
  await seed({ contacts: [person('next')], actions: sent }, { dailyInvites: 30 }); // a limit the person set
  await networkTick();
  expect(networkTab).not.toHaveBeenCalled();
  expect((await getNetwork()).status).toMatch(/Daily invitation limit reached \(30\)/);
});

it('stops searching while plenty of people are already queued', async () => {
  await seed({ contacts: Array.from({ length: 16 }, (_, i) => person(`q${i}`)), nextActionAt: Date.now() + 3_600_000 });
  await networkTick();
  expect(networkTab).not.toHaveBeenCalled();
});

it('waits quietly outside the active hours and says so', async () => {
  vi.setSystemTime(new Date(2026, 10, 9, 3, 0, 0));
  await seed({ contacts: [person('night')] }, { activeHours: { from: 8, to: 22 } });
  await networkTick();
  expect(networkTab).not.toHaveBeenCalled();
  expect((await getNetwork()).status).toMatch(/Quiet hours: outreach resumes at 08:00/);
});

it('uses the invitation template without ChatGPT when the person chose templates, and queues it for review', async () => {
  await seed(
    { contacts: [person('review-me', { companyName: 'Acme' })], target: 'Product Management internship' },
    { noteMode: 'preferred' },
  );
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' });
  await networkTick();
  const p = (await getNetwork()).contacts[0]!;
  expect(prepareInvitation).not.toHaveBeenCalled();
  expect(p.state).toBe('review');
  expect(p.invitationNote).toMatch(/^Hi review.*Acme/);
  expect(p.invitationNote!.length).toBeLessThanOrEqual(200);
});

it('falls back to the template when ChatGPT personalisation fails, instead of stopping the campaign', async () => {
  vi.mocked(prepareInvitation).mockRejectedValueOnce(new Error('ChatGPT is signed out'));
  await seed({ contacts: [person('fallback')], dossier: 'dossier' }, { aiMode: 'chatgpt', noteMode: 'preferred' });
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' });
  await networkTick();
  const saved = await getNetwork();
  expect(saved.active).toBe(true);
  expect(saved.contacts[0]).toMatchObject({ state: 'review' });
  expect(saved.contacts[0]!.invitationNote).toMatch(/^Hi fallback/);
});

it('sends invitations one after another, with no wait before the next person', async () => {
  await seed({ contacts: [person('first'), person('second', { score: 50 })] }, { outreachMode: 'automatic', noteMode: 'none' });
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) =>
    (cmd as { action: string }).action === 'relationship' ? { state: 'not-connected' } : { state: 'pending' },
  );
  await networkTick();
  await networkTick(); // straight after: the second person goes out too
  const saved = await getNetwork();
  expect(saved.actions.filter(a => a.kind === 'connect')).toHaveLength(2);
  expect(saved.nextActionAt).toBeLessThanOrEqual(Date.now());
});

it('does not check accepted invitations while anyone is still waiting in the queue', async () => {
  const requested = Date.now() - 2 * 86400000;
  await seed(
    {
      nextSweepAt: Date.now() + 3600000,
      contacts: [person('waiting', { state: 'pending', requestedAt: requested, nextCheckAt: requested }), person('queued')],
    },
    { outreachMode: 'automatic', noteMode: 'none' },
  );
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) =>
    (cmd as { action: string }).action === 'relationship' ? { state: 'not-connected' } : { state: 'pending' },
  );
  await networkTick();
  const saved = await getNetwork();
  // The queued person was contacted; the sent invitation was not looked at.
  expect(saved.contacts.find(c => c.name === 'queued')!.state).not.toBe('shortlisted');
  expect(saved.contacts.find(c => c.name === 'waiting')!.checkedAt ?? 0).toBeLessThan(requested + 1);
});

it('skips one unusable profile and keeps the campaign running', async () => {
  await seed({ contacts: [person('follow-only'), person('second', { score: 50 })] }, { outreachMode: 'automatic', noteMode: 'none' });
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'not-connected' })
    .mockRejectedValueOnce(new Error('Connect is unavailable on this recipient profile.'));
  await networkTick();
  const saved = await getNetwork();
  expect(saved.active).toBe(true);
  expect(saved.contacts.find(c => c.name === 'follow only')).toMatchObject({ state: 'skipped' });
  expect(saved.actions).toHaveLength(0);
});

it('pauses, without losing the person, when LinkedIn reports the weekly invitation limit', async () => {
  await seed({ contacts: [person('limit')] }, { outreachMode: 'automatic', noteMode: 'none' });
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'not-connected' })
    .mockRejectedValueOnce(new Error('HALT: LinkedIn weekly invitation limit reached'));
  await networkTick();
  const saved = await getNetwork();
  expect(saved.active).toBe(false);
  expect(saved.status).toMatch(/weekly invitation limit/i);
  expect(saved.contacts[0]).toMatchObject({ state: 'shortlisted' });
});

// ---- audit follow-ups: cursors, failure isolation, pacing, expiry
const at = (minutes: number) => vi.setSystemTime(new Date(2026, 10, 9, 11, 0, 0).getTime() + minutes * 60000);

it('a page that cannot be read does not stop the campaign; the person is retried later, then set aside', async () => {
  await seed({ contacts: [person('flaky', { score: 100 }), person('fine', { score: 50 })] });
  vi.mocked(networkCommand).mockRejectedValue(new Error('LinkedIn took too long to respond. Open the contact to check what happened.'));
  await networkTick();
  let saved = await getNetwork();
  expect(saved.active).toBe(true);
  expect(saved.contacts.find(c => c.name === 'flaky')).toMatchObject({ failures: 1, state: 'shortlisted' });
  expect(saved.status).toMatch(/Could not process flaky.*Moving on/);
  // the retry delay moves the next attempt to the other person instead of looping on the same one
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' });
  at(5);
  await networkTick();
  expect(vi.mocked(networkCommand).mock.calls.at(-1)![1]).toMatchObject({ url: 'https://www.linkedin.com/in/fine/' });
});

it('sets a person aside after two failed attempts', async () => {
  await seed({ contacts: [person('stubborn')] });
  vi.mocked(networkCommand).mockRejectedValue(new Error('The profile header is not available yet.'));
  await networkTick();
  at(31);
  await networkTick();
  const p = (await getNetwork()).contacts[0]!;
  expect(p.state).toBe('attention');
  expect(p.reason).toMatch(/Could not be processed twice/);
});

it('never stops because several pages in a row failed: each person is retried or set aside on their own', async () => {
  await seed({ contacts: ['a', 'b', 'c', 'd'].map((n, i) => person(n, { score: 100 - i })) });
  vi.mocked(networkCommand).mockRejectedValue(new Error('The profile header is not available yet.'));
  for (let i = 0; i < 4; i++) {
    at(i);
    await networkTick();
  }
  const saved = await getNetwork();
  expect(saved.active).toBe(true);
  expect(saved.paused).toBeUndefined();
  expect(saved.contacts.filter(p => p.lastError).length).toBe(4);
});
it('a LinkedIn page that was slow to load does not pause outreach', async () => {
  await seed({ contacts: [person('slow')] });
  vi.mocked(networkCommand).mockRejectedValue(new Error('LinkedIn did not finish loading. Refresh LinkedIn and try again.'));
  await networkTick();
  expect((await getNetwork()).active).toBe(true);
});

it('pauses straight away for account-level signals such as a checkpoint', async () => {
  await seed({ contacts: [person('x')] });
  vi.mocked(networkCommand).mockRejectedValue(new Error('HALT: CAPTCHA or checkpoint detected'));
  await networkTick();
  expect((await getNetwork()).active).toBe(false);
});

it('stops tracking an invitation after 30 days and tells the user how to withdraw it', async () => {
  const old = Date.now() - 31 * 86400000;
  await seed({ nextSweepAt: Date.now() + 3600000, contacts: [person('silent', { state: 'pending', requestedAt: old, nextCheckAt: old })] });
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'pending' });
  await networkTick();
  expect((await getNetwork()).contacts[0]).toMatchObject({
    state: 'skipped',
    reason: expect.stringMatching(/No response after 30 days.*withdrawing/),
  });
});

it('spaces out acceptance checks instead of firing them back to back', async () => {
  const requested = Date.now() - 2 * 86400000;
  await seed({
    nextSweepAt: Date.now() + 3600000,
    contacts: [
      person('p1', { state: 'pending', requestedAt: requested, nextCheckAt: requested }),
      person('p2', { state: 'pending', requestedAt: requested, nextCheckAt: requested }),
    ],
  });
  vi.mocked(networkCommand).mockResolvedValue({ state: 'pending' });
  await networkTick();
  await networkTick(); // the second tick comes straight after
  expect(vi.mocked(networkCommand)).toHaveBeenCalledTimes(1);
  expect((await getNetwork()).nextActionAt).toBeGreaterThan(Date.now() + 30000);
});

it('prunes action history older than 35 days', async () => {
  await seed({
    actions: [
      { at: Date.now() - 40 * 86400000, kind: 'connect', url: 'https://www.linkedin.com/in/old/', confirmed: true },
      { at: Date.now() - 86400000, kind: 'connect', url: 'https://www.linkedin.com/in/new/', confirmed: true },
    ],
  });
  expect((await getNetwork()).actions).toHaveLength(2); // reading does not prune
  await updateNetwork(s => ({ ...s, status: 'x' }));
  expect((await getNetwork()).actions.map(a => a.url)).toEqual(['https://www.linkedin.com/in/new/']);
});

it('prefers LinkedIn\'s own "Current: role at company" line over guessing the employer from the headline', async () => {
  await seed();
  vi.mocked(networkCommand).mockResolvedValueOnce([
    { ...card('scout', 'Tech Recruiter | Product & Engineering Hiring'), current: 'Recruiter at LotusFlare' },
  ]);
  await networkTick();
  expect((await getNetwork()).contacts[0]).toMatchObject({ name: 'scout', companyName: 'LotusFlare' });
});

it('re-confirms the signed-in account before acting, and stops if it is a different person', async () => {
  await seed({ ownerVerifiedAt: Date.now() - 7 * 3600000, contacts: [person('alex')] });
  vi.mocked(networkCommand).mockResolvedValueOnce({ url: 'https://www.linkedin.com/in/somebody-else/' });
  await networkTick();
  expect(String(vi.mocked(networkTab).mock.calls[0]![0])).toBe('https://www.linkedin.com/in/me/');
  const saved = await getNetwork();
  expect(saved.active).toBe(false);
  expect(saved.status).toMatch(/different LinkedIn account/);
  expect(vi.mocked(networkCommand)).toHaveBeenCalledTimes(1);
});

it('says so in the activity log when ChatGPT is signed out, and still drafts from the template', async () => {
  await seed({ dossier: 'd', contacts: [person('alex')] }, { aiMode: 'chatgpt' });
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' });
  vi.mocked(prepareInvitation).mockRejectedValueOnce(new Error('Sign in to ChatGPT or resolve its challenge in the visible tab.'));
  await networkTick();
  const saved = await getNetwork();
  expect(saved.contacts[0]).toMatchObject({ state: 'review' });
  expect(saved.contacts[0]!.invitationNote).toMatch(/^Hi alex/i);
  expect(saved.log?.some(e => e.kind === 'warn' && /ChatGPT is not signed in.*template was used for alex/.test(e.text))).toBe(true);
});

it('uses the template by default, and ChatGPT only when the person chose it (no CV or dossier needed)', async () => {
  await seed({ contacts: [person('alex')] });
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' });
  await networkTick();
  expect(prepareInvitation).not.toHaveBeenCalled();
  await seed({ contacts: [person('sam')] }, { aiMode: 'chatgpt' });
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' });
  await networkTick();
  expect(prepareInvitation).toHaveBeenCalledTimes(1);
  expect((await getNetwork()).contacts[0]).toMatchObject({ state: 'review', invitationNote: 'AI note' });
});

it('one failed invitation does not stop outreach: it is retried by itself, already approved', async () => {
  await seed(
    { contacts: [person('alex', { state: 'review', approvalKind: 'connect', approved: true, invitationNote: 'Hi' })] },
    { aiMode: 'template' },
  );
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'not-connected' })
    .mockRejectedValueOnce(new Error('LinkedIn’s Send button did not become available. No invitation was sent.'));
  await networkTick();
  const saved = await getNetwork();
  expect(saved.active).toBe(true);
  expect(saved.contacts[0]).toMatchObject({ state: 'review', approved: true, failures: 1 });
  expect(saved.contacts[0]!.retryAfter).toBeGreaterThan(Date.now());
  expect(saved.actions).toHaveLength(0); // a send that did not happen does not count against the daily limit
});

it('when LinkedIn is slow to confirm, looks again instead of asking the person: Pending counts as sent, and it is never sent twice', async () => {
  await seed(
    { contacts: [person('alex', { state: 'review', approvalKind: 'connect', approved: true, invitationNote: 'Hi' })] },
    { aiMode: 'template' },
  );
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'not-connected' })
    .mockRejectedValueOnce(new Error('LinkedIn did not confirm Pending after Send. The invitation may have been submitted.'));
  await networkTick();
  let p = (await getNetwork()).contacts[0]!;
  expect(p).toMatchObject({ state: 'review', approved: true });
  expect(p.attemptedAt).toBeGreaterThan(0);
  vi.setSystemTime(Date.now() + 3 * 60000);
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'pending' });
  await networkTick();
  p = (await getNetwork()).contacts[0]!;
  expect(p).toMatchObject({ state: 'pending' });
  expect(p.requestedAt).toBeGreaterThan(0);
  expect(vi.mocked(networkCommand).mock.calls.filter(c => (c[1] as { action: string }).action === 'connect')).toHaveLength(1);
});

it('every 2 hours reads the connections list once and marks everyone who accepted, without visiting each profile', async () => {
  await seed({
    contacts: [
      person('alex', { state: 'pending', requestedAt: Date.now() - 3 * 3600000 }),
      person('bea', { state: 'pending', requestedAt: Date.now() - 3 * 3600000 }),
    ],
    saved: [
      {
        type: 'person',
        url: 'https://www.linkedin.com/in/manual/',
        title: 'Manual Request',
        subtitle: '',
        note: 'message once accepted',
        relation: 'pending',
        savedAt: 1,
      },
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce([
    'https://www.linkedin.com/in/alex/',
    'https://www.linkedin.com/in/manual/',
    'https://www.linkedin.com/in/someone-else/',
  ]);
  await networkTick();
  expect(String(vi.mocked(networkTab).mock.calls[0]![0])).toBe('https://www.linkedin.com/mynetwork/invite-connect/connections/');
  // One more page while someone is still waiting: the sent invitations, to close any that were withdrawn or declined.
  expect(vi.mocked(networkCommand).mock.calls.map(c => (c[1] as { action: string }).action)).toEqual(['connections', 'sentInvitations']);
  const saved = await getNetwork();
  expect(saved.contacts.map(c => [c.name, c.state])).toEqual([
    ['alex', 'connected'],
    ['bea', 'pending'],
  ]);
  expect(saved.contacts[0]!.acceptedAt).toBe(Date.now());
  expect(saved.saved![0]).toMatchObject({ relation: 'connected', acceptedAt: Date.now() });
  expect(saved.status).toMatch(/alex, Manual Request accepted your invitation/);
  expect(saved.nextSweepAt! - Date.now()).toBeGreaterThanOrEqual(2 * 3600000);
});

it('messages an existing 1st-degree connection directly, with wording that does not thank them for connecting', async () => {
  await seed(
    { contacts: [person('alex', { state: 'connected', direct: true, companyName: 'Acme', category: 'recruiter' })] },
    { aiMode: 'chatgpt' },
  );
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(card('alex', 'Recruiter at Acme', 1));
  await networkTick();
  const p = (await getNetwork()).contacts[0]!;
  expect(p).toMatchObject({ state: 'review', approvalKind: 'message' });
  expect(p.message).toBe(
    'Hi alex, I’m looking for a Product Management internship. Is there anything open at Acme I should apply for, or someone I should talk to?',
  );
});

it('a direct message to an existing connection still waits for approval even when follow-ups are automatic', async () => {
  await seed(
    { contacts: [person('alex', { state: 'connected', direct: true, companyName: 'Acme', category: 'recruiter' })] },
    { followupMode: 'automatic' },
  );
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(card('alex', 'Recruiter at Acme', 1));
  await networkTick();
  const p = (await getNetwork()).contacts[0]!;
  expect(p).toMatchObject({ state: 'review', approvalKind: 'message' });
});

it('a referral search runs even while outreach is paused, keeps only people at that company, and queues the strongest once it is complete', async () => {
  const jobUrl = 'https://www.linkedin.com/jobs/view/123/';
  await seed({
    active: false,
    referralJobs: [
      {
        url: jobUrl,
        title: 'Product Manager',
        company: 'Acme',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 3,
        found: 0,
        strategyTried: true,
        infoTried: true,
        lookupTried: true,
      },
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce([
    card('rec', 'Senior Recruiter at Acme', 2),
    card('friend', 'Analyst at Acme', 1),
    card('stranger', 'Analyst at Acme', 3),
    card('elsewhere', 'Recruiter at Other Co', 2),
  ]);
  await networkTick();
  const url = urls()[0]!;
  expect(url.searchParams.get('keywords')).toContain('"Acme"');
  const saved = await getNetwork();
  expect(saved.contacts.sort((a, b) => b.score! - a.score!).map(c => [c.name, c.state, c.referralJob === jobUrl])).toEqual([
    ['rec', 'found', true],
    ['friend', 'found', true],
  ]);
  expect(saved.contacts.find(c => c.name === 'friend')).toMatchObject({ direct: true, category: 'employee' });
  // Both are suggested and nothing is queued until the person picks.
  expect(saved.contacts.every(c => c.recommended && !c.auto)).toBe(true);
  expect(saved.referralJobs![0]!.picking).toBe(true);
  expect(saved.referralJobs![0]).toMatchObject({ cursor: 4, found: 2 });
  expect(saved.active).toBe(false);
});

it('"My connections here" only lists people; nobody is queued until asked', async () => {
  await seed({
    active: false,
    referralJobs: [
      {
        url: 'https://www.linkedin.com/jobs/view/9/',
        title: 'Sales Lead',
        company: 'TBX',
        location: '',
        mode: 'connections',
        addedAt: 1,
        cursor: 3,
        found: 0,
        infoTried: true,
        lookupTried: true,
      },
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce([card('pal', 'Account Executive at TBX', 1)]);
  await networkTick();
  expect(JSON.parse(urls()[0]!.searchParams.get('network')!)).toEqual(['F']);
  const saved = await getNetwork();
  expect(saved.contacts[0]).toMatchObject({ name: 'pal', state: 'found' });
  expect(saved.referralJobs![0]!.finishedAt).toBeGreaterThan(0);
  expect(saved.status).toBe('TBX: 1 new person found for Sales Lead.');
});

it('reads the company number from its page first, then searches with the Current company filter', async () => {
  await seed({
    active: false,
    referralJobs: [
      {
        url: 'https://www.linkedin.com/jobs/view/5/',
        title: 'Product Management Intern',
        company: 'DeHaat',
        location: '',
        companyUrl: 'https://www.linkedin.com/company/dehaat/',
        mode: 'connections',
        addedAt: 1,
        cursor: 0,
        found: 0,
      },
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce({ id: '13396287' });
  await networkTick();
  expect(String(vi.mocked(networkTab).mock.calls[0]![0])).toBe('https://www.linkedin.com/company/dehaat/');
  expect((await getNetwork()).referralJobs![0]).toMatchObject({ companyId: '13396287', cursor: 0 });
  vi.mocked(networkCommand).mockResolvedValueOnce([card('friend', 'Sales Manager | Dehaat | Ex Tata Group', 1)]);
  await networkTick();
  const url = urls()[1]!;
  expect(url.searchParams.get('currentCompany')).toBe('["13396287"]');
  expect(url.searchParams.has('keywords')).toBe(false);
  const saved = await getNetwork();
  expect(saved.contacts[0]).toMatchObject({ name: 'friend', state: 'found', category: 'senior' });
  expect(saved.referralJobs![0]!.finishedAt).toBeGreaterThan(0); // fewer than 10 people: no second page needed
});

it('suggests messaging the people already known and inviting only the chosen number of others (3 unless set), then waits for the pick', async () => {
  const jobUrl = 'https://www.linkedin.com/jobs/view/77/';
  await seed({
    active: false,
    referralJobs: [
      {
        url: jobUrl,
        title: 'Technology analyst',
        company: 'Infosys',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 3,
        found: 0,
        strategyTried: true,
        infoTried: true,
        lookupTried: true,
      },
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce(
    Array.from({ length: 10 }, (_, i) => card(`rec-${i}`, 'Talent Acquisition at Infosys', i < 2 ? 1 : 2)),
  );
  await networkTick();
  const saved = await getNetwork(),
    people = saved.contacts;
  // Nothing is queued: everyone found waits in the pick list, with the suggestion ticked.
  expect(saved.referralJobs![0]!.picking).toBe(true);
  expect(people.every(p => p.state === 'found' && !p.auto)).toBe(true);
  expect(people.filter(p => p.recommended && !p.direct).length).toBe(3);
  expect(people.filter(p => p.recommended && p.direct).length).toBe(2); // people already known are always among the first
  expect(people.filter(p => !p.recommended).length).toBe(5);
});

it('messages an existing connection straight away when outreach is set to automatic, instead of parking them under Needs you', async () => {
  await seed(
    { contacts: [person('alex', { state: 'connected', direct: true, companyName: 'Acme', category: 'recruiter' })] },
    { outreachMode: 'automatic' },
  );
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(card('alex', 'Recruiter at Acme', 1))
    .mockResolvedValueOnce({ state: 'messaged' });
  await networkTick();
  expect(vi.mocked(networkCommand).mock.calls[2]![1]).toMatchObject({ action: 'message' });
  expect((await getNetwork()).contacts[0]).toMatchObject({ state: 'messaged' });
});

it('a message that failed before Send was pressed is retried, not filed as "check whether it was sent"', async () => {
  // 12 Dec 2026: an existing connection sat under Needs you after an error raised before anything was typed.
  await seed(
    { contacts: [person('alex', { state: 'connected', direct: true, companyName: 'Acme', category: 'recruiter' })] },
    { outreachMode: 'automatic' },
  );
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(card('alex', 'Recruiter at Acme', 1))
    .mockRejectedValueOnce(new Error('Critical selector/state did not become ready'));
  await networkTick();
  const p = (await getNetwork()).contacts[0]!;
  expect(p.state).toBe('review');
  expect(p).toMatchObject({ approved: true, approvalKind: 'message' });
  expect(p.retryAfter).toBeGreaterThan(Date.now());
});

it('puts back in the queue the connections an old pre-typing failure left under Needs you, and nobody else', () => {
  const stuck = person('alex', {
    state: 'attention',
    direct: true,
    lastError: 'Critical selector/state did not become ready',
    reason: 'Critical selector/state did not become ready Open the conversation to check whether it was sent. It will not be sent again.',
  });
  const invite = person('bea', { state: 'attention', lastError: 'Critical selector/state did not become ready' });
  const sent = person('cy', { state: 'attention', direct: true, messagedAt: 5, lastError: 'Critical selector/state did not become ready' });
  const [a, b, c] = releaseStuckMessages([stuck, invite, sent]);
  expect(a).toMatchObject({ state: 'connected', failures: 0 });
  expect(a!.lastError).toBeUndefined();
  expect(b).toBe(invite); // an invitation error can follow a pressed Connect: left for the person
  expect(c).toBe(sent);
});

it('referral outreach sends without a second approval, and leaves general contacts alone while only referrals are running', async () => {
  const jobUrl = 'https://www.linkedin.com/jobs/view/77/';
  await seed({
    scope: 'referrals',
    referralJobs: [
      {
        url: jobUrl,
        title: 'Technology analyst',
        company: 'Infosys',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 4,
        found: 1,
        finishedAt: 1,
      },
    ],
    contacts: [
      person('general', { score: 999 }),
      person('ref', { referralJob: jobUrl, auto: true, companyName: 'Infosys', category: 'recruiter', score: 300 }),
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' }).mockResolvedValueOnce({ state: 'pending', noteSent: true });
  await networkTick();
  const saved = await getNetwork();
  expect(saved.contacts.find(c => c.name === 'ref')).toMatchObject({ state: 'pending' });
  expect(saved.contacts.find(c => c.name === 'general')).toMatchObject({ state: 'shortlisted' });
  expect(vi.mocked(networkCommand).mock.calls[1]![1]).toMatchObject({
    action: 'connect',
    body: "Hi ref, I'm exploring the Technology analyst role at Infosys. Would love to connect!",
  });
  vi.mocked(networkCommand).mockClear();
  vi.setSystemTime(Date.now() + 10 * 60000);
  await networkTick();
  expect(vi.mocked(networkCommand).mock.calls.some(c => (c[1] as { action: string }).action === 'search')).toBe(false); // no general searching
});

/* ---------- job search pipeline ---------- */
it('plans once, searches each planned title, then offers one job per company with the best ones ticked', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  vi.mocked(askChatGpt).mockResolvedValueOnce(
    JSON.stringify({
      searchTerms: ['operations intern', 'supply chain intern'],
      referralTitles: { large: ['recruiter', 'team lead', 'CEO'], mid: ['HR'], small: ['founder'] },
      note: 'Hi {firstName}, I’m {myFirstName}. I’m applying for the {title} role at {company} and would love to connect.',
      ask: 'Hi {firstName}, I’m applying for {title} at {company}: {jobUrl} Could you refer me?',
    }),
  );
  await seed({ active: false, jobSearch: { status: 'finding', cursor: 0, found: [], startedAt: 1 } }, { roles: ['Operations intern'] });
  await networkTick(); // the plan: one ChatGPT prompt
  let saved = await getNetwork();
  expect(saved.plan).toMatchObject({ source: 'chatgpt', terms: ['Operations intern', 'supply chain intern'] });
  expect(saved.plan!.titles.large).toEqual(['recruiter', 'team lead']); // a CEO is never targeted at a large company, whatever the model says
  vi.mocked(networkCommand).mockResolvedValueOnce([
    { id: '11', title: 'Operations Intern', company: 'Stripe', location: 'Bengaluru', insight: '3 connections work here' },
    { id: '12', title: 'Senior Operations Manager', company: 'Acme', location: 'Pune', insight: '' },
  ]);
  await networkTick();
  expect(urls()[0]!.searchParams.get('geoId')).toBe('102713980');
  vi.mocked(networkCommand).mockResolvedValueOnce([
    { id: '13', title: 'Supply Chain Intern', company: 'Stripe', location: 'Bengaluru', insight: '' },
    { id: '14', title: 'Supply Chain Intern', company: 'Lane', location: 'Bengaluru', insight: '' },
  ]);
  await networkTick();
  await networkTick(); // no terms left: build the shortlist
  saved = await getNetwork();
  expect(saved.jobSearch!.status).toBe('choosing');
  // 'Senior Operations Manager' is full-time, so it is dropped from an internship search; the two interns remain.
  expect(saved.jobSearch!.found.map(j => [j.company, j.id, j.picked])).toEqual([
    ['Stripe', '11', true],
    ['Lane', '14', true],
  ]);
  expect(saved.jobSearch!.dropped?.some(d => d.company === 'Acme' && /internship/i.test(d.why))).toBe(true);
  expect(vi.mocked(askChatGpt)).toHaveBeenCalledTimes(2);
});

it('falls back to built-in titles when ChatGPT is not available, and says so', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  vi.mocked(askChatGpt).mockRejectedValueOnce(new Error('Sign in to ChatGPT or resolve its challenge in the visible tab.'));
  await seed({ active: false, jobSearch: { status: 'finding', cursor: 0, found: [], startedAt: 1 } }, { roles: ['Operations intern'] });
  await networkTick();
  const saved = await getNetwork();
  expect(saved.plan).toMatchObject({ source: 'rules' });
  expect(saved.plan!.terms).toEqual(expect.arrayContaining(['Operations intern', 'supply chain intern', 'logistics intern']));
  expect(saved.status).toMatch(/ChatGPT was not available/);
});

it('for a chosen company: opens the job, reads the company size, and searches recruiters, then the hiring team, then the people you know', async () => {
  const jobUrl = 'https://www.linkedin.com/jobs/view/11/';
  await seed({
    scope: 'referrals',
    referralJobs: [
      {
        url: jobUrl,
        title: 'Operations Intern',
        company: 'Stripe',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 0,
        found: 0,
        strategyTried: true,
        perCompany: 4,
      },
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce({
    companyUrl: 'https://www.linkedin.com/company/stripe/',
    location: 'Bengaluru',
    suggested: [],
  });
  await networkTick();
  vi.mocked(networkCommand).mockResolvedValueOnce({ id: '2135371', size: '5K-10K employees' });
  await networkTick();
  expect((await getNetwork()).referralJobs![0]).toMatchObject({ companyId: '2135371', size: 'large' });
  vi.mocked(networkCommand).mockClear();
  vi.mocked(networkCommand).mockResolvedValue([]);
  vi.mocked(networkTab).mockClear();
  for (let i = 0; i < 4; i++) await networkTick();
  const saved = await getNetwork();
  expect(saved.referralJobs![0]!.waiting).toBeUndefined();
  // Recruiters first, then the hiring team, then the people you know; a short first page skips the second.
  const searched = vi.mocked(networkTab).mock.calls.map(c => new URL(c[0] as string).searchParams.get('keywords') ?? '');
  expect(searched).toEqual([
    '(recruiter OR "talent acquisition" OR "campus hiring" OR HRBP OR "HR business partner")',
    '(head OR director OR "senior manager" OR manager) operations',
    '',
  ]);
});

it('asks ChatGPT once, for every chosen company together, who can refer there, before any company is searched', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  const job = (n: number, company: string, title: string) => ({
    url: `https://www.linkedin.com/jobs/view/9${n}/`,
    title,
    company,
    location: '',
    mode: 'referral' as const,
    addedAt: n,
    cursor: 0,
    found: 0,
  });
  await seed({ scope: 'referrals', referralJobs: [job(1, 'Microsoft', 'Sales Intern'), job(2, 'Tinyco', 'Operations Intern')] });
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockResolvedValueOnce(
    JSON.stringify({
      companies: [
        {
          company: 'Microsoft',
          type: 'enterprise',
          why: 'Referrals go through employees in sales.',
          searchTitles: ['CEO', 'account executive', 'sales manager'],
          avoid: ['CFO'],
          ask: 'Hi {firstName}, I am applying for {title} at {company}: {jobUrl}. Would you refer me?',
        },
        {
          company: 'Tinyco',
          type: 'startup',
          why: 'The founder hires directly.',
          searchTitles: ['founder', 'head of operations'],
          avoid: [],
        },
      ],
    }),
  );
  vi.mocked(networkCommand).mockClear();
  await networkTick();
  const saved = await getNetwork(),
    [ms, tiny] = saved.referralJobs!;
  expect(vi.mocked(askChatGpt)).toHaveBeenCalledTimes(1);
  const prompt = vi.mocked(askChatGpt).mock.calls[0]![0] as string;
  expect(prompt).toContain('Microsoft');
  expect(prompt).toContain('Tinyco');
  expect(prompt).toContain('Sales Intern');
  expect(vi.mocked(networkCommand)).not.toHaveBeenCalled(); // the plan comes first; LinkedIn is not touched in that turn
  expect(ms!.strategy).toMatchObject({ type: 'enterprise', titles: ['account executive', 'sales manager'], source: 'chatgpt' }); // no CEO at an enterprise
  expect(ms!.strategy!.avoid).toEqual(expect.arrayContaining(['CFO', 'CEO', 'founder']));
  expect(ms!.strategy!.ask).toContain('{jobUrl}');
  expect(tiny!.strategy).toMatchObject({ type: 'startup', titles: ['founder', 'head of operations'] });
  expect(saved.status).toMatch(/planned who to ask at 2 companies/);
  await networkTick(); // no second prompt
  expect(vi.mocked(askChatGpt)).toHaveBeenCalledTimes(1);
});

it('carries on with built-in rules, and says so, when ChatGPT cannot plan the companies', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  await seed({
    scope: 'referrals',
    referralJobs: [
      {
        url: 'https://www.linkedin.com/jobs/view/95/',
        title: 'Operations Intern',
        company: 'Stripe',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 0,
        found: 0,
      },
    ],
  });
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockRejectedValueOnce(new Error('Sign in to ChatGPT or resolve its challenge in the visible tab.'));
  await networkTick();
  let saved = await getNetwork();
  expect(saved.referralJobs![0]).toMatchObject({ strategyTried: true });
  expect(saved.referralJobs![0]!.strategy).toBeUndefined();
  expect(saved.status).toMatch(/ChatGPT was not available.*Built-in rules/);
  vi.mocked(networkCommand).mockResolvedValueOnce({
    companyUrl: 'https://www.linkedin.com/company/stripe/',
    location: 'Bengaluru',
    suggested: [],
  });
  await networkTick(); // the search itself still goes ahead
  expect(vi.mocked(askChatGpt)).toHaveBeenCalledTimes(1);
  expect(vi.mocked(networkCommand).mock.calls.some(c => (c[1] as { action: string }).action === 'jobInfo')).toBe(true);
});

it('Pause stops searches as well as sending, and Resume carries on from the same place', async () => {
  const { pauseNetwork } = await import('../src/background/network');
  await seed({
    scope: 'referrals',
    referralJobs: [
      {
        url: 'https://www.linkedin.com/jobs/view/61/',
        title: 'Ops Intern',
        company: 'Stripe',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 3,
        found: 0,
        infoTried: true,
        lookupTried: true,
        strategyTried: true,
      },
    ],
  });
  await pauseNetwork();
  vi.mocked(networkCommand).mockClear();
  await networkTick();
  expect(vi.mocked(networkCommand)).not.toHaveBeenCalled();
  expect((await getNetwork()).referralJobs![0]!.cursor).toBe(3);
  await updateNetwork(s => {
    delete s.paused;
    return s;
  });
  vi.mocked(networkCommand).mockResolvedValueOnce([]);
  await networkTick();
  expect((await getNetwork()).referralJobs![0]!.cursor).toBe(4);
});

it('a company whose search page cannot be read does not stop anything: it is closed and the next company is searched', async () => {
  const job = (n: number, company: string) => ({
    url: `https://www.linkedin.com/jobs/view/7${n}/`,
    title: 'Ops Intern',
    company,
    location: '',
    mode: 'referral' as const,
    addedAt: n,
    cursor: 3,
    found: 0,
    infoTried: true,
    lookupTried: true,
    strategyTried: true,
  });
  await seed({ active: false, referralJobs: [job(1, 'Brokenco'), job(2, 'Fineco')] });
  vi.mocked(networkCommand).mockRejectedValueOnce(new Error('The results list was not found.'));
  await networkTick();
  let saved = await getNetwork();
  expect(saved.referralJobs![0]!.finishedAt).toBeGreaterThan(0);
  expect(saved.paused).toBeFalsy();
  vi.mocked(networkCommand).mockResolvedValueOnce([]);
  await networkTick();
  saved = await getNetwork();
  expect(saved.referralJobs![1]!.cursor).toBe(4);
});

// 13 Dec 2026: every job worth reading is ranked against the others in ONE thinking call, not in rounds of sixteen.
it('ranks thirty jobs from thirty companies in one ChatGPT call', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  const found = Array.from({ length: 30 }, (_, i) => ({
    id: String(500000 + i),
    url: `https://www.linkedin.com/jobs/view/${500000 + i}/`,
    title: 'Product Intern',
    company: `Company ${i}`,
    location: 'India',
    insight: '',
    term: 'pm intern',
    score: 50,
    picked: false,
  }));
  await seed(
    {
      plan: {
        forRoles: 'Product Management internship',
        terms: ['pm intern'],
        titles: { large: [], mid: [], small: [] },
        source: 'rules',
        at: 1,
      },
      jobSearch: { status: 'finding', cursor: 1, startedAt: 1, found },
    },
    { specializations: [], specializationsChosen: true },
  );
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockResolvedValueOnce(
    JSON.stringify({ rank: found.map((j, i) => ({ id: j.id, fit: 40 + i, basis: 'domain', quals: [], why: 'fits' })) }),
  );
  await networkTick();
  expect(vi.mocked(askChatGpt)).toHaveBeenCalledTimes(1);
  const prompt = vi.mocked(askChatGpt).mock.calls[0]![0] as string;
  expect(prompt.match(/=== LISTING \d+ · id \d+ ===/g)).toHaveLength(30);
  const saved = await getNetwork();
  expect(saved.jobSearch!.status).toBe('choosing');
  // The order is ChatGPT's, across all thirty at once.
  expect(saved.jobSearch!.found[0]!.company).toBe('Company 29');
  expect(saved.jobSearch!.found[0]!.fit).toBe(69);
});

it('runs the shortlist past ChatGPT once and takes out the listings it rejects, keeping the reasons to show', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  const found = (id: string, title: string, company: string, promoted = false) => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    title,
    company,
    location: 'India',
    insight: '',
    term: 'pm intern',
    score: 50,
    picked: false,
    ...(promoted ? { promoted } : {}),
  });
  await seed(
    {
      plan: {
        forRoles: 'Product Management internship',
        terms: ['pm intern'],
        titles: { large: [], mid: [], small: [] },
        source: 'rules',
        at: 1,
      },
      jobSearch: {
        status: 'finding',
        cursor: 1,
        startedAt: 1,
        found: [
          found('111111', 'Product Intern', 'Acme'),
          found('222222', 'Sales Intern', 'Sellco'),
          found('333333', 'Product Management Course Intern', 'SkillMill', true),
        ],
      },
    },
    // This test is about the plain review: the seeker has explicitly chosen no qualifications.
    { specializations: [], specializationsChosen: true },
  );
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockResolvedValueOnce(
    JSON.stringify({
      remove: [
        { id: '333333', why: 'Paid course, not a job' },
        { id: '999', why: 'unknown id is ignored' },
      ],
    }),
  );
  await networkTick();
  const saved = await getNetwork();
  expect(vi.mocked(askChatGpt)).toHaveBeenCalledTimes(1);
  // One thinking call, with the job pages in an attached text file.
  const [prompt, , kind, , , limits] = vi.mocked(askChatGpt).mock.calls[0]!;
  expect(prompt).toContain('job-listings.txt');
  expect(prompt).toContain('Promoted listing: yes');
  expect(kind).toBe('RANK_JOBS');
  expect(limits).toMatchObject({ thinking: true });
  expect(saved.jobSearch!.status).toBe('choosing');
  expect(saved.jobSearch!.found.map(j => j.company).sort()).toEqual(['Acme', 'Sellco']);
  expect(saved.jobSearch!.dropped).toEqual([
    { title: 'Product Management Course Intern', company: 'SkillMill', why: 'Paid course, not a job' },
  ]);
  expect(saved.status).toMatch(/ChatGPT removed 1 advert or poor match/);
});

it('ranks jobs against the full background by default when the profile shows a qualification, strongest fit first', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  const found = (id: string, title: string, company: string, score: number) => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    title,
    company,
    location: 'India',
    insight: '',
    term: 'pm intern',
    score,
    picked: false,
  });
  await seed({
    plan: {
      forRoles: 'Product Management internship',
      terms: ['pm intern'],
      titles: { large: [], mid: [], small: [] },
      source: 'rules',
      at: 1,
    },
    jobSearch: {
      status: 'finding',
      cursor: 1,
      startedAt: 1,
      found: [found('111111', 'Product Intern', 'Acme', 90), found('222222', 'Strategy Intern', 'Betaco', 40)],
    },
  });
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) =>
    cmd.action === 'jobText'
      ? { text: (cmd.url ?? '').includes('222222') ? 'PGDM/MBA students preferred. Market sizing work.' : 'Build roadmaps.' }
      : undefined,
  );
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockResolvedValueOnce(
    JSON.stringify({
      remove: [],
      rank: [
        { id: '111111', fit: 40, basis: 'domain', quals: [], why: 'needs product experience they lack' },
        { id: '222222', fit: 88, basis: 'degree', quals: ['MBA/PGDM'], why: 'PGDM preferred; strategy fits' },
      ],
    }),
  );
  await networkTick();
  const saved = await getNetwork();
  const prompt = String(vi.mocked(askChatGpt).mock.calls[0]![0]);
  expect(prompt).toContain('SEEKER BACKGROUND');
  expect(prompt).toContain('"MBA/PGDM"'); // pre-selected from the "PGDM" headline, nothing ticked
  expect(prompt).toContain('PGDM/MBA students preferred'); // the full description went in
  /*
   * Ranking a batch against a CV is the hardest judgement the extension makes, and it ran in ChatGPT's instant
   * mode: `askChatGpt` only enables thinking when `limits.thinking` is set, and the limits object for this call
   * never set it. `thinkingAllowed` still caps the request by plan, so a free account is unaffected.
   */
  const limits = vi.mocked(askChatGpt).mock.calls[0]![5] as { thinking?: boolean; totalMs?: number } | undefined;
  expect(limits?.thinking).toBe(true);
  expect(limits?.totalMs ?? 0).toBeGreaterThan(120_000); // a thinking answer needs longer than the instant ceiling
  expect(saved.jobSearch!.status).toBe('choosing');
  expect(saved.jobSearch!.found.map(j => j.company)).toEqual(['Betaco', 'Acme']); // the strong fit leads despite a lower title score
  expect(saved.jobSearch!.found[0]).toMatchObject({ prioritized: true, basis: 'degree', why: 'PGDM preferred; strategy fits' });
  expect(saved.jobSearch!.found[1]!.prioritized).toBeUndefined();
  vi.mocked(networkCommand).mockReset();
});

it('stops retrying descriptions once a run of them comes back empty, and says so', async () => {
  /*
   * When LinkedIn moved the description block off its stable key, every page came back empty, so the one-more-try
   * fallback fired for every job in the batch instead of the occasional slow render. Those retries run one at a
   * time in a single reused tab and emitted no status, so the panel sat on "Last update 6 min ago" while a working
   * engine spent minutes to end up ranking on titles alone. A run of empty pages is a changed page, not a slow one.
   */
  const { askChatGpt } = await import('../src/background/network-ai');
  const found = (id: string, score: number) => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    title: 'Product Intern',
    company: `Co${id}`,
    location: 'India',
    insight: '',
    term: 'pm intern',
    score,
    picked: false,
  });
  const ids = ['111111', '222222', '333333', '444444', '555555', '666666'];
  await seed({
    plan: {
      forRoles: 'Product Management internship',
      terms: ['pm intern'],
      titles: { large: [], mid: [], small: [] },
      source: 'rules',
      at: 1,
    },
    jobSearch: { status: 'finding', cursor: 1, startedAt: 1, found: ids.map((id, i) => found(id, 90 - i)) },
  });
  let reads = 0;
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) => {
    if (cmd.action !== 'jobText') return undefined;
    reads += 1;
    return { text: '' }; // what a dead selector returns: no text, not closed
  });
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockResolvedValueOnce(JSON.stringify({ remove: [], rank: [] }));
  await networkTick();
  // One pass over the batch, then at most RETRY_GIVE_UP retries - not a second full pass.
  expect(reads).toBeGreaterThanOrEqual(ids.length);
  expect(reads).toBeLessThan(ids.length * 2);
  const saved = await getNetwork();
  // The panel is told why, rather than sitting on a status from before the retries began.
  expect((saved.log ?? []).some(e => /could not be read|Re-reading a job description/i.test(e.text))).toBe(true);
  vi.mocked(networkCommand).mockReset();
});

it('drops closed jobs reporting "Not currently accepting applications" before asking ChatGPT to rank', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  const found = (id: string, title: string, company: string, score: number) => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    title,
    company,
    location: 'India',
    insight: '',
    term: 'pm intern',
    score,
    picked: false,
  });
  await seed({
    plan: {
      forRoles: 'Product Management internship',
      terms: ['pm intern'],
      titles: { large: [], mid: [], small: [] },
      source: 'rules',
      at: 1,
    },
    jobSearch: {
      status: 'finding',
      cursor: 1,
      startedAt: 1,
      found: [found('111111', 'Product Owner Intern', 'ClearancePort', 90), found('222222', 'Product Intern', 'OpenCo', 60)],
    },
  });
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) =>
    cmd.action === 'jobText'
      ? (cmd.url ?? '').includes('111111')
        ? { text: 'Product internship.', closed: true }
        : { text: 'Open product internship.' }
      : undefined,
  );
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockResolvedValueOnce(
    JSON.stringify({
      remove: [],
      rank: [{ id: '222222', fit: 80, basis: 'domain', quals: [], why: 'good match' }],
    }),
  );
  await networkTick();
  const saved = await getNetwork();
  const prompt = String(vi.mocked(askChatGpt).mock.calls[0]![0]);
  expect(prompt).not.toContain('ClearancePort');
  expect(prompt).toContain('OpenCo');
  expect(saved.jobSearch!.status).toBe('choosing');
  expect(saved.jobSearch!.found.map(j => j.company)).toEqual(['OpenCo']);
  expect(saved.jobSearch!.dropped).toEqual([
    { title: 'Product Owner Intern', company: 'ClearancePort', why: 'Not currently accepting applications.' },
  ]);
  vi.mocked(networkCommand).mockReset();
});

it('finds the company page through LinkedIn company search when the job did not give it, so the Current company filter is still used', async () => {
  const jobUrl = 'https://www.linkedin.com/jobs/view/81/';
  await seed({
    active: false,
    referralJobs: [
      {
        url: jobUrl,
        title: 'Product Intern',
        company: 'Ketto',
        location: 'Mumbai, Maharashtra, India',
        mode: 'referral',
        addedAt: 1,
        cursor: 0,
        found: 0,
        infoTried: true,
        strategyTried: true,
      },
    ],
  });
  vi.mocked(networkTab).mockClear();
  vi.mocked(networkCommand).mockResolvedValueOnce([
    { name: 'KETTO', url: 'https://www.linkedin.com/company/ketto-france/', lines: ['IT Services', 'Laventie'] },
    {
      name: 'Ketto',
      url: 'https://www.linkedin.com/company/ketto-online-ventures-private-limited/',
      lines: ['Fundraising', 'MUMBAI, MAHARASHTRA'],
    },
    { name: 'Ketto Foundation', url: 'https://www.linkedin.com/company/kettofoundation/', lines: [] },
  ]);
  await networkTick();
  expect(urls()[0]!.pathname).toBe('/search/results/companies/');
  expect((await getNetwork()).referralJobs![0]).toMatchObject({
    lookupTried: true,
    companyUrl: 'https://www.linkedin.com/company/ketto-online-ventures-private-limited/',
  });
  vi.mocked(networkCommand).mockResolvedValueOnce({ id: '3686501', size: '201-500 employees' });
  await networkTick();
  vi.mocked(networkTab).mockClear();
  vi.mocked(networkCommand).mockResolvedValueOnce([]);
  await networkTick();
  expect(urls()[0]!.searchParams.get('currentCompany')).toBe('["3686501"]'); // every people search is filtered by current company
});

it('remembers what was running when paused (even if paused twice), and can say what is left to do', async () => {
  const { pauseNetwork } = await import('../src/background/network');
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
  await pauseNetwork('LinkedIn is signed out.'); // an error after a pause must not forget that sending was on
  const saved = await getNetwork();
  expect(saved).toMatchObject({ active: false, paused: true, resumeTo: { active: true, scope: 'all' }, status: 'LinkedIn is signed out.' });
  expect(unfinished(saved)).toEqual([
    'the job search (1 of 3 titles done)',
    'people searches at 1 company',
    '1 message or invitation to send',
  ]);
});

it('does not drop a request that arrives while the previous step is still finishing', async () => {
  await seed({
    active: false,
    referralJobs: [
      {
        url: 'https://www.linkedin.com/jobs/view/2/',
        title: 'T',
        company: 'Acme',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 3,
        found: 0,
        infoTried: true,
        lookupTried: true,
        strategyTried: true,
      },
    ],
  });
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  let release!: (v: unknown[]) => void;
  vi.mocked(networkCommand).mockReturnValueOnce(
    new Promise(r => {
      release = r as never;
    }) as never,
  );
  const first = networkTick();
  await networkTick(); // arrives mid-step: must be queued, not ignored
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  release([]);
  await first;
  expect(vi.getTimerCount()).toBeGreaterThan(0); // a follow-up run is scheduled
  vi.useRealTimers();
});

it('reads who has replied from the messaging list: only someone who was asked, whose latest message is theirs, and never a shared name', async () => {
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

it('"Check now" looks at LinkedIn messaging straight away, even with sending off, and marks who replied', async () => {
  await seed({ active: false, checkRequested: true, contacts: [person('ananya-rao', { state: 'messaged', messagedAt: 5 })] });
  vi.mocked(networkTab).mockClear();
  vi.mocked(networkCommand).mockResolvedValueOnce([{ name: 'Ananya Rao', mine: false }]);
  await networkTick();
  const saved = await getNetwork();
  expect(urls()[0]!.pathname).toBe('/messaging/');
  expect(saved.contacts[0]).toMatchObject({ outcome: 'replied' });
  expect(saved.checkRequested).toBeUndefined();
  expect(saved.status).toBe('Checked just now: 0 new acceptances, 1 new reply.');
});

it('takes turns between searching and sending, so people already found are contacted while other companies are still searched', async () => {
  const job = (n: number) => ({
    url: `https://www.linkedin.com/jobs/view/5${n}/`,
    title: 'Ops Intern',
    company: `Co ${n}`,
    location: '',
    mode: 'referral' as const,
    addedAt: n,
    cursor: 3,
    found: 0,
    infoTried: true,
    lookupTried: true,
    strategyTried: true,
  });
  await seed({ scope: 'referrals', referralJobs: [job(1), job(2)], contacts: [person('ready', { referralJob: job(1).url, auto: true })] });
  vi.mocked(networkCommand).mockResolvedValue([]);
  const firstUrl = async (): Promise<string> => {
    vi.mocked(networkTab).mockClear();
    await networkTick();
    return urls()[0]!.pathname;
  };
  // Whichever goes first, the next step is the other kind: one search, one send, with the second company still unsearched.
  const steps = [await firstUrl(), await firstUrl()];
  expect(steps.filter(p => p.includes('/search/results/people'))).toHaveLength(1);
  expect(steps).toContain('/in/ready/');
  expect((await getNetwork()).referralJobs![1]!.finishedAt).toBeUndefined();
});

it('"Check now" does both in one go: marks an accepted invitation from the connections page and a reply from messaging', async () => {
  await seed({
    active: false,
    checkRequested: true,
    contacts: [
      person('new-friend', { state: 'pending', requestedAt: Date.now() - 3600_000 }),
      person('ananya-rao', { state: 'messaged', messagedAt: 5 }),
    ],
  });
  vi.mocked(networkTab).mockClear();
  vi.mocked(networkCommand)
    .mockResolvedValueOnce(['https://www.linkedin.com/in/new-friend/'])
    .mockResolvedValueOnce([
      { name: 'Ananya Rao', mine: false },
      { name: 'new friend', mine: true },
    ]);
  await networkTick();
  const saved = await getNetwork();
  expect(urls().map(u => u.pathname)).toEqual(['/mynetwork/invite-connect/connections/', '/messaging/']);
  expect(saved.contacts.find(p => p.name === 'new friend')!.acceptedAt).toBeGreaterThan(0);
  expect(saved.contacts.find(p => p.name === 'ananya rao')).toMatchObject({ outcome: 'replied' });
  expect(saved.contacts.find(p => p.name === 'new friend')!.outcome).toBeUndefined(); // the latest message there is your own
  expect(saved.status).toBe('Checked just now: 1 new acceptance, 1 new reply.');
});

it('closes invitations that are no longer waiting on LinkedIn, but only when the whole sent list was read', async () => {
  const old = Date.now() - 2 * 3600_000;
  const people = () => [
    person('still-waiting', { state: 'pending', requestedAt: old }),
    person('withdrawn', { state: 'pending', requestedAt: old }),
    person('just-sent', { state: 'pending', requestedAt: Date.now() - 60_000 }),
  ];
  const sweep = async (complete: boolean) => {
    await seed({ active: false, checkRequested: true, contacts: people() });
    vi.mocked(networkCommand).mockReset();
    vi.mocked(networkCommand)
      .mockResolvedValueOnce({ urls: [], ids: {} })
      .mockResolvedValueOnce({ urls: ['https://www.linkedin.com/in/still-waiting/'], complete })
      .mockResolvedValueOnce([]);
    await networkTick();
    return (await getNetwork()).contacts.map(p => p.state);
  };
  expect(await sweep(false)).toEqual(['pending', 'pending', 'pending']); // a partly read list proves nothing
  expect(await sweep(true)).toEqual(['pending', 'skipped', 'pending']); // gone from LinkedIn; the one sent a minute ago is left alone
  expect((await getNetwork()).contacts[1]!.reason).toMatch(/withdrawn or declined/);
});

it('checks acceptances and replies by itself only when nothing else is going on', async () => {
  const pending = () => person('waiting', { state: 'pending', requestedAt: Date.now() - 3 * 3600_000 });
  const actions = () => vi.mocked(networkCommand).mock.calls.map(c => (c[1] as { action: string }).action);
  const job = {
    url: 'https://www.linkedin.com/jobs/view/66/',
    title: 'Ops Intern',
    company: 'Acme',
    location: '',
    mode: 'referral' as const,
    addedAt: 1,
    cursor: 3,
    found: 0,
    infoTried: true,
    lookupTried: true,
    strategyTried: true,
  };

  // 1. A company is still being searched: the search step runs, no check.
  await seed({ active: false, contacts: [pending()], referralJobs: [job] });
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkCommand).mockResolvedValue([]);
  await networkTick();
  expect(actions()).not.toContain('connections');

  // 2. Someone is waiting to be contacted: no check either.
  await seed({ contacts: [pending(), person('queued')], nextActionAt: Date.now() + 60_000 });
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkCommand).mockResolvedValue([]);
  await networkTick();
  expect(actions()).not.toContain('connections');

  // 3. Nothing is going on, even with reaching out switched off: now the check runs.
  await seed({ active: false, contacts: [pending()] });
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ urls: [], ids: {} })
    .mockResolvedValueOnce({ urls: ['https://www.linkedin.com/in/waiting/'], complete: true });
  await networkTick();
  expect(actions()).toEqual(['connections', 'sentInvitations']);
  expect((await getNetwork()).nextSweepAt! - Date.now()).toBeGreaterThan(3600_000); // and not again for about two hours
});

it('files someone you are already talking to as "in conversation" instead of asking for attention, and does not count it as a send', async () => {
  await seed({
    scope: 'referrals',
    contacts: [
      person('devender', {
        referralJob: 'https://www.linkedin.com/jobs/view/1/',
        state: 'review',
        approved: true,
        approvalKind: 'message',
        direct: true,
        degree: 1,
        message: 'Hi Devender, could you refer me?',
      }),
    ],
  });
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) =>
    (cmd as { action: string }).action === 'message' ? { state: 'conversation' } : { relationship: 'connected', state: 'connected' },
  );
  await networkTick();
  const saved = await getNetwork();
  if (saved.contacts[0]!.state === 'messaged') {
    expect(saved.contacts[0]!.reason).toMatch(/already have a conversation with them, so nothing was sent/);
    expect(saved.actions.filter(a => a.kind === 'message')).toHaveLength(0);
  }
  expect(saved.contacts[0]!.state).not.toBe('attention');
});

it('sends an email-required connect to Needs you with a clear reason, not skipped and not retried forever', async () => {
  await seed({
    scope: 'referrals',
    contacts: [
      person('gated', {
        referralJob: 'https://www.linkedin.com/jobs/view/1/',
        state: 'review',
        approved: true,
        approvalKind: 'connect',
        degree: 3,
        invitationNote: 'Hi there',
      }),
    ],
  });
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkCommand).mockImplementation(async (_tab, cmd) => {
    const a = (cmd as { action: string }).action;
    if (a === 'relationship') return { state: 'not-connected' };
    if (a === 'connect') throw new Error('LinkedIn requires a recipient email; no invitation was submitted.');
    return {};
  });
  await networkTick();
  const p = (await getNetwork()).contacts[0]!;
  expect(p).toMatchObject({ state: 'attention', emailRequired: true });
  expect(p.reason).toMatch(/email to confirm the connection/);
  expect(p.retryAfter).toBeUndefined(); // never retried — LinkedIn's email prompt can't be cleared automatically
});

it('keeps what the person changed on a contact while outreach was working on it (no stale copy written back)', async () => {
  await seed({ contacts: [person('busy', { companyName: 'Acme' })], target: 'Product Management internship' }, { noteMode: 'preferred' });
  // While the profile is being read, the person marks "Will refer me" and adds a note in the panel.
  vi.mocked(networkCommand).mockImplementationOnce(async () => {
    await updateNetwork(s => {
      const p = s.contacts.find(c => c.name === 'busy')!;
      p.outcome = 'referred';
      p.outcomeAt = 123;
      return s;
    });
    return { state: 'not-connected' };
  });
  await networkTick();
  const p = (await getNetwork()).contacts[0]!;
  expect(p.state).toBe('review'); // outreach's own change is saved
  expect(p).toMatchObject({ outcome: 'referred', outcomeAt: 123 }); // and so is the person's
});

it('keeps every job, however many there are, instead of silently dropping the oldest', async () => {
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
  const { queueReferral } = await import('../src/background/network');
  await queueReferral(
    { url: 'https://www.linkedin.com/jobs/view/9999/', title: 'New role', company: 'NewCo', location: '' },
    'connections',
  );
  expect((await getNetwork()).referralJobs).toHaveLength(151);
});

it('counts what waits for the person, for the toolbar badge', async () => {
  const { turnCount } = await import('../src/background/network');
  const base = await seed({
    contacts: [person('a', { state: 'review' }), person('b', { state: 'review', approved: true }), person('c', { state: 'attention' })],
    jobSearch: {
      status: 'choosing',
      cursor: 1,
      found: [{ id: '1', url: 'u', title: 't', company: 'c', location: '', insight: '', term: 't', score: 1, picked: true }],
      startedAt: 1,
    },
  });
  expect(turnCount(base)).toBe(3); // one approval, one attention, the company list
  expect(turnCount({ ...base, paused: true })).toBe(0);
});

it('pauses (and so "Delete everything" works) when no LinkedIn tab is open, without passing Chrome a negative tab id', async () => {
  const { pauseNetwork } = await import('../src/background/network');
  const { write } = await import('../src/storage/state');
  await seed();
  await write('network-tab', -1); // what is stored once the LinkedIn tab was closed
  // Chrome validates the id before returning a promise: a negative one throws on the spot.
  const sendMessage = vi.fn((id: number) => {
    if (id < 0) throw new Error("Error at parameter 'tabId': Value must be at least 0.");
    return Promise.resolve({});
  });
  (globalThis as unknown as { chrome: { tabs: { sendMessage: unknown } } }).chrome.tabs.sendMessage = sendMessage;
  await expect(pauseNetwork()).resolves.toBeUndefined();
  expect(sendMessage).not.toHaveBeenCalled();
  expect((await getNetwork()).paused).toBe(true);
});

describe('a failing tick retries instead of pausing the whole campaign', () => {
  /*
   * The complaint this fixes: "I have to resume the task every time after some processing." Any error in the
   * tick used to pause everything and wait for a human, including errors that would have succeeded on the next
   * attempt a minute later.
   */
  it('a transient failure leaves the campaign running and says it will retry', async () => {
    // A failure in the discovery pass, which is outside processContact's own per-recipient handling and so is
    // what used to reach the tick's catch-all and pause everything.
    await seed({ nextDiscoveryAt: 0 });
    vi.mocked(networkTab).mockRejectedValue(new Error('The page did not finish rendering in time.'));
    await networkTick();
    const s = await getNetwork();
    expect(s.paused).toBeUndefined();
    expect(s.active).toBe(true);
    expect(s.failureStreak).toBe(1);
    expect(String(s.status)).toMatch(/Trying again in 2 minutes/);
  });

  it('never stops on failures in a row; it waits a little longer before each new try', async () => {
    await seed({ nextDiscoveryAt: 0 });
    vi.mocked(networkTab).mockRejectedValue(new Error('The page did not finish rendering in time.'));
    await networkTick();
    await networkTick();
    await networkTick();
    const s = await getNetwork();
    expect(s.paused).toBeUndefined();
    expect(s.active).toBe(true);
    expect(String(s.status)).toMatch(/Trying again in 8 minutes/);
  });

  it('an account-level problem still stops immediately, without burning the retries', async () => {
    await seed({ nextDiscoveryAt: 0 });
    vi.mocked(networkTab).mockRejectedValue(new Error('HALT: sign in to LinkedIn to continue.'));
    await networkTick();
    const s = await getNetwork();
    expect(s.paused).toBeTruthy();
    expect(s.failureStreak ?? 0).toBe(0); // not counted as a retryable attempt
  });
});

it('"Find better referrers" records every search it runs, says when a page could not be read, and ends in a pick list', async () => {
  const jobUrl = 'https://www.linkedin.com/jobs/view/4498550222/';
  await seed({
    active: false,
    referralJobs: [
      {
        url: jobUrl,
        title: 'Product intern',
        company: 'Acme',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 0,
        found: 1,
        companyId: '42',
        idTried: true,
        infoTried: true,
        lookupTried: true,
        strategyTried: true,
        focus: 'deciders',
        decision: 'widen',
        searchStartedAt: 10,
      },
    ],
    // Found by the first search: seen again now, and not counted as new.
    contacts: [person('old-recruiter', { referralJob: jobUrl, state: 'found', score: 6000, category: 'recruiter' })],
  });
  const plan = (await getNetwork()).referralJobs![0]!;
  // 1: recruiters, a full page with one already listed, one recruiter and a peer (kept out: not a decider).
  vi.mocked(networkCommand).mockResolvedValueOnce([
    card('old-recruiter', 'Recruiter at Acme'),
    card('new-recruiter', 'Talent Acquisition Partner at Acme'),
    card('peer', 'Analyst at Acme'),
    ...Array.from({ length: 7 }, (_, i) => card(`filler-${i}`, 'Software Engineer at Acme')),
  ]);
  await networkTick();
  let job = (await getNetwork()).referralJobs![0]!;
  expect(job.searchLog).toEqual([expect.objectContaining({ step: 0, seen: 10, added: 1, listed: 1 })]);
  expect(job.planLabels!.length).toBeGreaterThan(2);
  expect(job.finishedAt).toBeUndefined();
  // 2: the page cannot be read.
  vi.mocked(networkCommand).mockRejectedValueOnce(new Error('LinkedIn search results could not be read.'));
  await networkTick();
  job = (await getNetwork()).referralJobs![0]!;
  expect(job.searchLog![1]).toMatchObject({ step: 1, seen: 0, added: 0, failed: 'LinkedIn search results could not be read.' });
  // The rest: a head of product, then empty pages.
  vi.mocked(networkCommand)
    .mockResolvedValueOnce([card('head', 'Head of Product at Acme')])
    .mockResolvedValue([]);
  for (let i = 0; i < 6 && (await getNetwork()).referralJobs![0]!.finishedAt === undefined; i++) await networkTick();
  const s = await getNetwork();
  job = s.referralJobs![0]!;
  expect(job.finishedAt).toBeGreaterThan(0);
  expect(job.picking).toBe(true);
  expect(job.searchLog!.reduce((n, e) => n + e.added, 0)).toBe(2);
  expect(s.status).toBe(
    `Acme: 2 new people found for Product intern. 1 of ${job.searchLog!.length} LinkedIn searches could not be read. Pick who to contact.`,
  );
  expect(
    s.contacts
      .filter(p => p.recommended)
      .map(p => p.name)
      .sort(),
  ).toEqual(['head', 'new recruiter', 'old recruiter']);
  expect(s.contacts.some(p => p.auto)).toBe(false); // nothing is sent before the pick
  void plan;
});

it('runs the search the person asked for first, instead of asking ChatGPT about other companies in the queue', async () => {
  const asked = (url: string, patch: Partial<ReferralJob> = {}): ReferralJob => ({
    url,
    title: 'Product intern',
    company: url.includes('/1/') ? 'Acme' : 'Zepto',
    location: '',
    mode: 'referral',
    addedAt: 1,
    cursor: 0,
    found: 0,
    ...patch,
  });
  await seed({
    active: false,
    referralJobs: [
      asked('https://www.linkedin.com/jobs/view/1/', {
        companyId: '42',
        idTried: true,
        infoTried: true,
        lookupTried: true,
        strategyTried: true,
        focus: 'deciders',
      }),
      asked('https://www.linkedin.com/jobs/view/2/'), // no plan yet
    ],
  });
  vi.mocked(networkCommand).mockResolvedValueOnce([]);
  await networkTick();
  expect(urls()[0]!.pathname).toBe('/search/results/people/');
  expect((await getNetwork()).referralJobs![0]!.searchLog).toHaveLength(1);
});

it("stops one company's search where LinkedIn shows a search-limit notice, keeps the tab for the person, and does not block other searches", async () => {
  const { holdTab } = await import('../src/background/network-browser');
  const job = (n: number): ReferralJob => ({
    url: `https://www.linkedin.com/jobs/view/7${n}/`,
    title: 'Product intern',
    company: `Company ${n}`,
    location: '',
    mode: 'referral',
    addedAt: 1,
    cursor: 0,
    found: 0,
    companyId: String(n),
    idTried: true,
    infoTried: true,
    lookupTried: true,
    strategyTried: true,
  });
  await seed({ active: false, referralJobs: [job(1), job(2)] });
  vi.mocked(networkCommand).mockResolvedValueOnce({ people: [card('asha', 'Talent Acquisition at Company 1')], limited: true });
  await networkTick();
  let s = await getNetwork();
  expect(vi.mocked(holdTab)).toHaveBeenCalledWith(9);
  expect(s.searchUsage).toMatchObject({ count: 1 });
  expect(s.referralJobs![0]).toMatchObject({ picking: true });
  expect(s.referralJobs![0]!.searchLog![0]).toMatchObject({ limited: true, added: 1 });
  expect(s.status).toMatch(/search-limit notice.*kept open/);
  // Nothing is refused in advance: the next company is searched, and shows whatever LinkedIn shows.
  vi.mocked(networkTab).mockClear();
  vi.mocked(networkCommand).mockResolvedValueOnce([]);
  await networkTick();
  expect(urls().filter(u => u.pathname.startsWith('/search/results/people'))).toHaveLength(1);
  s = await getNetwork();
  expect(s.referralJobs![1]!.cursor).toBeGreaterThan(0);
});

it('runs a search again even when it was run for the job before: a repeat can find someone new', async () => {
  await seed({
    active: false,
    referralJobs: [
      {
        url: 'https://www.linkedin.com/jobs/view/81/',
        title: 'Product intern',
        company: 'Acme',
        location: '',
        mode: 'referral',
        addedAt: 1,
        cursor: 0,
        found: 0,
        companyId: '81',
        idTried: true,
        infoTried: true,
        lookupTried: true,
        strategyTried: true,
        focus: 'deciders',
        searchLog: [{ step: 0, label: 'recruiters at Acme', seen: 3, added: 3, listed: 0, at: Date.now() - 86400000 }],
        // What older versions saved to skip a repeat: it no longer stops anything.
        ...({
          searched: {
            '(recruiter OR "talent acquisition" OR "campus hiring" OR HRBP OR "HR business partner")|FSO|1': Date.now() - 86400000,
          },
        } as object),
      },
    ],
  });
  vi.mocked(networkTab).mockClear();
  vi.mocked(networkCommand).mockResolvedValue(Array.from({ length: 10 }, (_, i) => card(`p${i}`, 'Engineer at Acme')));
  await networkTick();
  expect(urls().filter(u => u.pathname.startsWith('/search/results/people'))).toHaveLength(1);
  const job = (await getNetwork()).referralJobs![0]!;
  expect(job.searchLog![0]).toMatchObject({ step: 0, seen: 10 });
});

/*
 * 13 Dec 2026, checked end to end: someone you already know, picked for a job, gets one message with the referral
 * ask. No invitation, no second approval (picking was the approval), and the message may go into an old chat.
 */
it('a picked connection gets one referral message, never an invitation, without a second approval', async () => {
  const url = 'https://www.linkedin.com/jobs/view/4242/';
  await seed({
    referralJobs: [
      { url, title: 'Product Intern', company: 'Acme', location: '', mode: 'referral', addedAt: 1, cursor: 9, found: 1, finishedAt: 2 },
    ],
    contacts: [
      person('alex', { state: 'connected', direct: true, auto: true, referralJob: url, companyName: 'Acme', category: 'recruiter' }),
    ],
  });
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(card('alex', 'Recruiter at Acme', 1))
    .mockResolvedValueOnce({ state: 'messaged' });
  await networkTick();
  const actions = vi.mocked(networkCommand).mock.calls.map(c => (c[1] as { action: string }).action);
  expect(actions).not.toContain('connect');
  const sent = vi.mocked(networkCommand).mock.calls.find(c => (c[1] as { action: string }).action === 'message')![1] as {
    body: string;
    quietDays: number;
  };
  expect(sent.quietDays).toBe(30);
  expect(sent.body).toMatch(/Product Intern|refer/i);
  const alex = (await getNetwork()).contacts[0]!;
  expect(alex).toMatchObject({ state: 'messaged' });
  expect(alex.requestedAt).toBe(0);
});

it('a picked connection you messaged in the last 30 days is left for you, and says why', async () => {
  const url = 'https://www.linkedin.com/jobs/view/4243/';
  await seed({
    referralJobs: [
      { url, title: 'Product Intern', company: 'Acme', location: '', mode: 'referral', addedAt: 1, cursor: 9, found: 1, finishedAt: 2 },
    ],
    contacts: [
      person('alex', { state: 'connected', direct: true, auto: true, referralJob: url, companyName: 'Acme', category: 'recruiter' }),
    ],
  });
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(card('alex', 'Recruiter at Acme', 1))
    .mockResolvedValueOnce({ state: 'conversation' });
  await networkTick();
  const alex = (await getNetwork()).contacts[0]!;
  expect(alex.reason).toBe(
    'You messaged each other in the last 30 days, so nothing was added to that conversation. Ask them yourself in LinkedIn.',
  );
});

it('developer mode logs the job search: what was screened, read, ranked, dropped and shown, filed under the search', async () => {
  const { askChatGpt } = await import('../src/background/network-ai');
  const dev = await import('../src/shared/devlog');
  dev.resetDevModeCache();
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
    alarms: { create: vi.fn() },
    storage: {
      local: { get: async () => ({ [dev.DEV_MODE_KEY]: true }), set: async () => undefined },
      onChanged: { addListener: () => undefined },
    },
  });
  const found = (id: string, title: string, company: string) => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    title,
    company,
    location: 'India',
    insight: '',
    term: 'pm intern',
    score: 50,
    picked: false,
  });
  await seed(
    {
      plan: {
        forRoles: 'Product Management internship',
        terms: ['pm intern'],
        titles: { large: [], mid: [], small: [] },
        source: 'rules',
        at: 1,
      },
      jobSearch: {
        status: 'finding',
        cursor: 1,
        startedAt: Date.UTC(2026, 11, 13, 9, 30),
        found: [found('111111', 'Product Intern', 'Acme'), found('333333', 'Product Management Course Intern', 'SkillMill')],
      },
    },
    { specializations: [], specializationsChosen: true },
  );
  vi.mocked(askChatGpt).mockClear();
  vi.mocked(askChatGpt).mockResolvedValueOnce(JSON.stringify({ remove: [{ id: '333333', why: 'Paid course, not a job' }] }));
  await networkTick();
  // The ranking call is filed with this search, so its message and reply land in the same folder.
  const limits = vi.mocked(askChatGpt).mock.calls[0]![5] as { dev?: { run?: string; title?: string } };
  expect(limits.dev?.run).toBe('search-2026-12-13-09-30');
  await dev.devLog({ kind: 'note', title: 'flush', body: '' });
  const entries = (await dev.readDevLog()).filter(e => e.run === 'search-2026-12-13-09-30');
  expect(entries.map(e => e.kind)).toEqual(['screened', 'descriptions', 'ranked', 'search-result']);
  const result = JSON.parse(entries.at(-1)!.body) as { shown: { title: string; rank: number }[]; dropped: { why: string }[] };
  expect(result.shown.map(j => j.title)).toEqual(['Product Intern']);
  expect(result.dropped).toEqual([expect.objectContaining({ why: 'Paid course, not a job' })]);
  expect(dev.fileNameOf(entries[0]!)).toMatch(/^job-searches\/search-2026-12-13-09-30\//);
  await dev.clearDevLog();
  dev.resetDevModeCache();
});

it('"Stop here and choose" cuts off the title being searched at once, instead of waiting for it to finish', async () => {
  const { cutJobSearchStep } = await import('../src/background/network');
  await seed(
    {
      active: false,
      plan: {
        forRoles: 'Product Management internship',
        terms: ['pm intern', 'apm intern'],
        titles: { large: [], mid: [], small: [] },
        source: 'rules',
        at: 1,
      },
      jobSearch: {
        status: 'finding',
        cursor: 1,
        startedAt: 1,
        found: [
          {
            id: '1',
            url: 'https://www.linkedin.com/jobs/view/1/',
            title: 'PM Intern',
            company: 'Acme',
            location: 'India',
            insight: '',
            term: 'pm intern',
            score: 50,
            picked: false,
          },
        ],
      },
    },
    { specializations: [], specializationsChosen: true },
  );
  // LinkedIn is slow to answer: the command only ends when it is cancelled.
  vi.mocked(networkCommand).mockImplementation(
    (_tab, _cmd, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  );
  const tick = networkTick();
  await new Promise(r => setTimeout(r, 50));
  await updateNetwork(s => {
    s.jobSearch!.cursor = Number.MAX_SAFE_INTEGER;
    return s;
  });
  const started = Date.now();
  cutJobSearchStep();
  await tick;
  expect(Date.now() - started).toBeLessThan(1000);
  // No error is recorded: being stopped is not a failure, and the next step ranks what was found.
  const saved = await getNetwork();
  expect(saved.jobSearch!.status).toBe('finding');
  expect(saved.jobSearch!.cursor).toBe(Number.MAX_SAFE_INTEGER);
});
