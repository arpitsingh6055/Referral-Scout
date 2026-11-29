/**
 * The handlers behind the side panel's buttons: what each one saves, what it refuses, and what it starts.
 * The engine step itself (networkTick) is replaced, so only the handler's own effect is checked.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSettings, emptyNetwork, type NetworkContact, type NetworkState } from '../src/shared/network';
import { getNetwork, networkTick, updateNetwork } from '../src/background/network';
import { clearDatabase, closeDatabase } from '../src/storage/database';

vi.mock('../src/background/network', async original => ({
  ...(await original<typeof import('../src/background/network')>()),
  networkTick: vi.fn().mockResolvedValue(undefined),
}));
const savedApi: { value: unknown } = { value: null };
vi.mock('../src/background/network-ai', () => ({
  askChatGpt: vi.fn().mockRejectedValue(new Error('not available')),
  clearAiJobs: vi.fn(),
  prepareInvitation: vi.fn(),
  prepareIntroduction: vi.fn(),
  prepareDossier: vi.fn(),
  apiConfig: vi.fn(async () => savedApi.value),
  saveApiConfig: vi.fn(async (v: unknown) => {
    savedApi.value = v;
  }),
  askApi: vi.fn().mockResolvedValue('OK'),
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
const person = (slug: string, patch: Partial<NetworkContact> = {}): NetworkContact => ({
  name: slug,
  url: `https://www.linkedin.com/in/${slug}/`,
  headline: 'Recruiter at Acme',
  location: '',
  about: '',
  rawText: '',
  state: 'shortlisted',
  reason: '',
  score: 1,
  addedAt: 1,
  checkedAt: 0,
  requestedAt: 0,
  messagedAt: 0,
  message: '',
  ...patch,
});
const job = (n: number, patch = {}) => ({
  url: `https://www.linkedin.com/jobs/view/${n}/`,
  title: 'Ops Intern',
  company: `Company ${n}`,
  location: '',
  mode: 'referral' as const,
  addedAt: n,
  cursor: 0,
  found: 0,
  ...patch,
});
type Reply = { ok: boolean; data?: NetworkState; error?: string };
let listener!: (input: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | void;

const seed = (patch: Partial<NetworkState> = {}) =>
  updateNetwork(() => ({
    ...emptyNetwork(),
    profile: me as never,
    ownerVerifiedAt: Date.now(),
    settings: { ...defaultSettings, roles: ['Ops intern'] },
    ...patch,
  }));
const send = (request: Record<string, unknown>, sender: Record<string, unknown> = { id: ID }) =>
  new Promise<Reply | 'ignored'>(resolve => {
    if (listener({ kind: 'network', ...request }, sender, r => resolve(r as Reply)) !== true) setTimeout(() => resolve('ignored'), 20);
  });
const ok = async (request: Record<string, unknown>): Promise<NetworkState> => {
  const r = (await send(request)) as Reply;
  expect(r.error).toBeUndefined();
  return r.data!;
};

beforeEach(async () => {
  savedApi.value = null;
  vi.mocked(networkTick).mockClear();
  vi.stubGlobal('chrome', {
    runtime: {
      id: ID,
      onMessage: {
        addListener: (fn: typeof listener) => {
          listener = fn;
        },
      },
    },
    tabs: { sendMessage: vi.fn().mockResolvedValue(undefined), query: vi.fn().mockResolvedValue([]) },
    sidePanel: {},
  });
  (await import('../src/background/network-messages')).registerNetworkMessages();
});
afterEach(async () => {
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
});

it('ignores a request that does not come from the extension itself', async () => {
  await seed();
  expect(await send({ action: 'pause' }, { id: 'someone-else' })).toBe('ignored');
  expect((await getNetwork()).paused).toBeFalsy();
});

it('pauses active outreach safely and blocks resume / findJobs / referralDecision LinkedIn automation under Gate 1', async () => {
  await seed({ active: true, scope: 'all', contacts: [person('queued')], referralJobs: [job(1)] });
  expect(await ok({ action: 'pause' })).toMatchObject({ active: false, paused: true, resumeTo: { active: true, scope: 'all' } });
  const resumed = (await send({ action: 'resume' })) as Reply;
  expect(resumed.ok).toBe(false);
  expect(resumed.error).toMatch(/disabled in Referral Scout v0\.62\.0/i);

  const searchAttempt = (await send({ action: 'findJobs' })) as Reply;
  expect(searchAttempt.ok).toBe(false);
  expect(searchAttempt.error).toMatch(/restricted in v0\.62\.0/i);
  expect((await getNetwork()).paused).toBe(true);

  const refAttempt = (await send({ action: 'referralDecision', url: job(1).url, widen: true })) as Reply;
  expect(refAttempt.ok).toBe(false);
  expect(refAttempt.error).toMatch(/disabled in Referral Scout v0\.62\.0/i);
  expect(networkTick).not.toHaveBeenCalled();
});

it('records what came of a request, clears it again, and marks a job as applied', async () => {
  await seed({ contacts: [person('a', { state: 'messaged', messagedAt: 5 })], referralJobs: [job(1)] });
  const marked = await ok({ action: 'outcome', url: person('a').url, outcome: 'referred' });
  expect(marked.contacts[0]).toMatchObject({ outcome: 'referred' });
  expect(marked.status).toMatch(/agreed to refer you/);
  expect((await ok({ action: 'outcome', url: person('a').url, outcome: null })).contacts[0]!.outcome).toBeUndefined();
  expect((await ok({ action: 'jobApplied', url: job(1).url, applied: true })).referralJobs![0]!.applied).toBeGreaterThan(0);
  expect((await ok({ action: 'jobApplied', url: job(1).url, applied: false })).referralJobs![0]!.applied).toBeUndefined();
  expect(await send({ action: 'outcome', url: 'https://www.linkedin.com/in/nobody/', outcome: 'replied' })).toMatchObject({
    ok: false,
    error: 'That person is no longer on your list.',
  });
});

it('saves an API key without ever putting it in the state the panel or an export sees, and removes it again', async () => {
  await seed();
  const key = 'sk-test-0123456789abcdefghijWXYZ';
  const saved = await ok({ action: 'saveApi', key, model: 'some-model' });
  expect(saved.api).toEqual({ model: 'some-model', ending: 'WXYZ' });
  expect(JSON.stringify(await ok({ action: 'export' }))).not.toContain(key);
  expect(JSON.stringify(await getNetwork())).not.toContain(key);
  expect((await ok({ action: 'testApi' })).status).toBe('The API key works with some-model.');
  expect((await ok({ action: 'clearApi' })).api).toBeUndefined();
  expect(savedApi.value).toBeNull();
  expect(await send({ action: 'testApi' })).toMatchObject({ ok: false, error: 'Save an API key and a model name first.' });
});

it('refuses a setting that is out of range in plain words instead of going silent', async () => {
  await seed();
  const r = (await send({
    action: 'save',
    target: 'Ops intern',
    location: 'India',
    template: 'Hi {firstName}, thanks for connecting!',
    settings: { ...defaultSettings, roles: ['Ops intern'], paceMinutes: 0.01 },
  })) as Reply;
  expect(r).toMatchObject({ ok: false });
  expect(r.error).toMatch(/^Not saved\. Please check: Seconds between sends/);
});

it('Skip stops a person for good, and Approve all approves every waiting draft at once', async () => {
  await seed({
    active: true,
    contacts: [
      person('a'),
      person('b', { state: 'review', approvalKind: 'connect', invitationNote: 'Hi' }),
      person('c', { state: 'review', approvalKind: 'connect', invitationNote: 'Hi' }),
    ],
  });
  expect((await ok({ action: 'skip', url: person('a').url })).contacts[0]).toMatchObject({ state: 'skipped' });
  expect((await ok({ action: 'approve', url: '*' })).contacts.filter(p => p.approved).map(p => p.name)).toEqual(['b', 'c']);
});

it('lets the person leave any stage: stop a job search with what was found, stop looking for people, stop one company', async () => {
  const found = [
    {
      id: '111111',
      url: 'https://www.linkedin.com/jobs/view/111111/',
      title: 'Ops Intern',
      company: 'Acme',
      location: '',
      insight: '',
      term: 'x',
      score: 5,
      picked: false,
    },
  ];
  await seed({ jobSearch: { status: 'finding', cursor: 1, found: [], startedAt: 1 } });
  expect(await send({ action: 'finishJobSearch' })).toMatchObject({
    ok: false,
    error: 'Nothing has been found yet. Wait for the first results, or stop the search.',
  });
  await updateNetwork(s => ({ ...s, jobSearch: { status: 'finding', cursor: 1, found, startedAt: 1 } }));
  expect((await ok({ action: 'finishJobSearch' })).jobSearch!.cursor).toBeGreaterThan(1000);

  await seed({
    active: false,
    referralJobs: [job(1), job(2, { waiting: true })],
    contacts: [person('a', { state: 'found', referralJob: job(1).url, degree: 2 })],
  });
  const stopped = await ok({ action: 'finishScans' });
  expect(stopped.referralJobs!.every(j => j.finishedAt! > 0 && !j.waiting)).toBe(true);
  expect(stopped.active).toBe(false);
  expect(stopped.status).toBe('Stopped searches at 2 companies. Existing records preserved.');

  await seed({ referralJobs: [job(1), job(2)] });
  const one = await ok({ action: 'skipCompany', url: job(1).url });
  expect(one.referralJobs![0]!.finishedAt).toBeGreaterThan(0);
  expect(one.referralJobs![1]!.finishedAt).toBeUndefined();
});

it('"Stop asking here" takes unsent people out of the queue and leaves anyone already asked alone', async () => {
  await seed({
    referralJobs: [job(1)],
    contacts: [
      person('queued', { referralJob: job(1).url, auto: true }),
      person('draft', { referralJob: job(1).url, state: 'review', approved: true }),
      person('asked', { referralJob: job(1).url, state: 'pending', requestedAt: 5 }),
      person('other', { referralJob: job(2).url }),
    ],
  });
  const after = await ok({ action: 'stopCompany', url: job(1).url });
  expect(after.contacts.map(p => p.state)).toEqual(['found', 'found', 'pending', 'shortlisted']);
  expect(after.status).toBe('Company 1: stopped. 2 people were taken out of the queue; anyone already asked is unchanged.');
});

it('blocks Check now and LinkedIn network.thread messages under Gate 1 compliance boundary', async () => {
  await seed();
  const checkReply = (await send({ action: 'checkNow' })) as Reply;
  expect(checkReply.ok).toBe(false);
  expect(checkReply.error).toMatch(/disabled in Referral Scout v0\.62\.0/i);
  expect(networkTick).not.toHaveBeenCalled();

  const page = {
    id: ID,
    frameId: 0,
    tab: { id: 4 },
    url: 'https://www.linkedin.com/messaging/thread/2-abc==/',
    origin: 'https://www.linkedin.com',
  };
  const threadReply = await new Promise<Record<string, unknown>>(resolve => {
    listener(
      {
        kind: 'network.thread',
        action: 'sync',
        id: 'ACoAAB-123456',
        name: 'Ananya Rao',
        messages: [{ mine: false, text: 'Sure, share your CV' }],
      },
      page,
      r => resolve(r as Record<string, unknown>),
    );
  });
  expect(threadReply).toMatchObject({ ours: false, restricted: true });
});

it('rejects LinkedIn pickJobs queue launch under Gate 1 without mutating saved referralJobs', async () => {
  const found = [
    {
      id: '700001',
      url: 'https://www.linkedin.com/jobs/view/700001/',
      title: 'Ops Intern',
      company: 'Company 1',
      location: '',
      insight: '',
      term: 'x',
      score: 5,
      picked: true,
    },
  ];
  await seed({ referralJobs: [job(1)], jobSearch: { status: 'choosing', cursor: 1, found, startedAt: 1 } });
  const reply = (await send({ action: 'pickJobs', ids: ['700001'], perCompany: 3 })) as Reply;
  expect(reply.ok).toBe(false);
  expect(reply.error).toMatch(/disabled in Referral Scout v0\.62\.0/i);
  expect((await getNetwork()).referralJobs).toHaveLength(1);
});

it('"Stop reaching out" turns sending off without pausing searches or emptying the queue', async () => {
  await seed({ active: true, scope: 'referrals', contacts: [person('queued', { referralJob: job(1).url })], referralJobs: [job(1)] });
  const after = await ok({ action: 'stopSending' });
  expect(after).toMatchObject({ active: false, status: 'Reaching out is stopped. The queue is kept; searches carry on.' });
  expect(after.paused).toBeFalsy();
  expect(after.contacts[0]!.state).toBe('shortlisted');
});

it('"Skip all" clears everyone who needed attention in one press', async () => {
  await seed({
    contacts: [person('a', { state: 'attention', reason: 'No Connect button.' }), person('b', { state: 'attention' }), person('c')],
  });
  const after = await ok({ action: 'skipAttention' });
  expect(after.contacts.map(p => p.state)).toEqual(['skipped', 'skipped', 'shortlisted']);
  expect(after.status).toBe('2 people skipped. Nothing more is sent to them.');
});

it('marking what happened takes the person out of "Needs you" and stops anything automatic for them', async () => {
  await seed({
    contacts: [person('digjay', { state: 'attention', requestedAt: 5, acceptedAt: 6, approvalKind: 'message', message: 'prepared' })],
  });
  const after = (await ok({ action: 'outcome', url: person('digjay').url, outcome: 'replied' })).contacts[0]!;
  expect(after).toMatchObject({
    state: 'messaged',
    outcome: 'replied',
    reason: 'You are in conversation with them. Nothing automatic is sent.',
  });
  expect(after.messagedAt).toBeGreaterThan(0);
});

it('does not count invitation notes alone as an active conversation when checking history manually', async () => {
  const note = 'Hi Digjay, I came across the Product Analyst Intern opening at Voy and would love to connect.';
  await seed({
    contacts: [
      person('digjay', { name: 'Digjay Johri', state: 'attention', requestedAt: 5, acceptedAt: 6, invitationNote: note }),
      person('charu', {
        name: 'Charu Garg',
        state: 'connected',
        requestedAt: 5,
        acceptedAt: 6,
        invitationNote: 'Hi Charu, I would love to connect.',
      }),
    ],
  });
  const page = {
    id: ID,
    frameId: 0,
    tab: { id: 4 },
    url: 'https://www.linkedin.com/messaging/thread/2-abc==/',
    origin: 'https://www.linkedin.com',
  };
  const reply = await new Promise<Record<string, unknown>>(resolve => {
    listener(
      { kind: 'network.thread', action: 'sync', id: 'ACoAAB-Digjay', name: 'Digjay Johri', messages: [{ mine: true, text: note }] },
      page,
      r => resolve(r as Record<string, unknown>),
    );
  });
  expect(reply).toMatchObject({ ours: false, restricted: true });
  const [digjay, charu] = (await getNetwork()).contacts;
  expect(digjay!.state).toBe('attention');
  expect(charu!.state).toBe('connected');
});

it('a bulk stop can be undone within ten minutes, and never undoes someone contacted since', async () => {
  await seed({
    referralJobs: [job(1)],
    contacts: [
      person('a', { referralJob: job(1).url, auto: true }),
      person('b', { referralJob: job(1).url, state: 'review', approved: true }),
    ],
  });
  const stopped = await ok({ action: 'stopCompany', url: job(1).url });
  expect(stopped.undo).toMatchObject({ label: 'Stopped asking at Company 1' });
  expect(stopped.contacts.map(p => p.state)).toEqual(['found', 'found']);
  await updateNetwork(s => {
    s.contacts[1]!.state = 'pending';
    return s;
  }); // contacted in the meantime
  const undone = await ok({ action: 'undo' });
  expect(undone.contacts.map(p => p.state)).toEqual(['shortlisted', 'pending']);
  expect(undone.referralJobs![0]!.finishedAt).toBeUndefined();
  expect(undone.undo).toBeUndefined();
  expect(await send({ action: 'undo' })).toMatchObject({ ok: false, error: 'There is nothing to undo any more.' });
});

it('"Try again" puts someone who needed attention back in the queue at the step they had reached', async () => {
  await seed({
    contacts: [person('fresh', { state: 'attention', failures: 2 }), person('accepted', { state: 'attention', acceptedAt: 5 })],
  });
  expect((await ok({ action: 'retry', url: person('fresh').url })).contacts[0]).toMatchObject({
    state: 'shortlisted',
    failures: 0,
    reason: 'Trying again.',
  });
  expect((await ok({ action: 'retry', url: person('accepted').url })).contacts[1]).toMatchObject({ state: 'connected' });
});

it('settings can be saved while reaching out is on', async () => {
  await seed({ active: true });
  const saved = await ok({
    action: 'save',
    target: 'Sales intern',
    location: 'India',
    template: 'Hi {firstName}, thanks for connecting!',
    settings: { ...defaultSettings, roles: ['Sales intern'] },
  });
  expect(saved).toMatchObject({ target: 'Sales intern', active: true });
});

it('lets the user opt in to usage reporting and revoke that choice independently', async () => {
  await seed();
  expect(await ok({ action: 'consent' })).toMatchObject({ usageConsent: true });
  const revoked = await ok({ action: 'revokeConsent' });
  expect(revoked.usageConsent).toBe(false);
  expect(revoked.usageConsentAt).toBeUndefined();
});
