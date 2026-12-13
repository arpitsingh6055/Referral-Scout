import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  DAY,
  defaultSettings,
  defaultTemplate,
  dueReminders,
  staleRequests,
  emptyNetwork,
  introduction,
  nextContact,
  profileUrl,
  relevance,
  suggestedTarget,
  type NetworkContact,
  type NetworkState,
} from '../src/shared/network';
import { getNetwork, updateNetwork, processContact, recoverNetwork, pauseNetwork, networkTick } from '../src/background/network';
import { networkCommand, networkTab } from '../src/background/network-browser';
import { clearDatabase, closeDatabase } from '../src/storage/database';
import { registerNetworkMessages } from '../src/background/network-messages';
import { prepareDossier } from '../src/background/network-ai';
vi.mock('../src/background/network-ai', () => ({
  prepareInvitation: vi.fn().mockResolvedValue('Hi Alex, would love to connect.'),
  prepareIntroduction: vi.fn().mockResolvedValue('Hi Alex, thanks for connecting. Could we discuss product opportunities?'),
  prepareDossier: vi.fn().mockResolvedValue('Saved profile'),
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
}));
const profile = {
  name: 'Example Student',
  url: 'https://www.linkedin.com/in/student/',
  headline: 'Product analyst',
  location: 'India',
  about: '',
};
function contact(patch: Partial<NetworkContact> = {}): NetworkContact {
  return {
    name: 'Alex Example',
    url: 'https://www.linkedin.com/in/alex/',
    headline: 'Founder at Example',
    rawText: 'Founder at Example',
    location: 'India',
    about: '',
    state: 'shortlisted',
    reason: 'Founder',
    addedAt: 1,
    checkedAt: 0,
    requestedAt: 0,
    messagedAt: 0,
    message: '',
    ...patch,
  };
}
async function state(p = contact()): Promise<NetworkState> {
  return updateNetwork(() => ({
    ...emptyNetwork(),
    active: true,
    profile,
    outreachRiskAckAt: 1, // running outreach implies the LinkedIn risk gate was accepted
    ownerVerifiedAt: Date.now(),
    dossier: 'Profile dossier',
    settings: { ...defaultSettings, roles: ['Product Management'], outreachMode: 'automatic', followupMode: 'automatic', noteMode: 'none' },
    contacts: [p],
  }));
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 9, 11, 0, 0));
  vi.clearAllMocks();
  vi.mocked(prepareDossier).mockReset().mockResolvedValue('Saved profile');
  vi.mocked(networkCommand).mockReset();
  vi.mocked(networkTab).mockReset().mockResolvedValue(9);
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
  });
});
afterEach(async () => {
  vi.useRealTimers();
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
});
it('prioritizes pending checks only after 24 hours and does not retry uncertain contacts', () => {
  const s = {
    ...emptyNetwork(),
    contacts: [
      contact({ state: 'attention' }),
      contact({ url: 'https://www.linkedin.com/in/pending/', state: 'pending', requestedAt: 100, checkedAt: 100 }),
    ],
  };
  expect(nextContact(s, DAY + 99)).toBeUndefined();
  expect(nextContact(s, DAY + 100)?.state).toBe('pending');
  expect(introduction({ ...s, target: 'design' }, { name: 'Alex Example' })).toContain('Alex!');
});
it('records the request intent before acting and tracks a confirmed invitation', async () => {
  const s = await state(),
    p = s.contacts[0]!;
  vi.mocked(networkCommand).mockImplementation(async (_, cmd) => {
    if (cmd.action === 'relationship') return { state: 'not-connected' };
    const stored = await getNetwork();
    expect(stored.intent?.kind).toBe('connect');
    expect(stored.contacts[0]?.state).toBe('requesting');
    return { state: 'pending' };
  });
  await processContact(s, p, new AbortController().signal);
  const stored = await getNetwork();
  expect(stored.contacts[0]?.state).toBe('pending');
  expect(stored.contacts[0]?.requestedAt).toBeGreaterThan(0);
  expect(stored.intent).toBeNull();
});
it('sends one introduction only after a tracked invitation becomes first-degree', async () => {
  const s = await state(contact({ state: 'pending', requestedAt: 1 }));
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(contact())
    .mockResolvedValueOnce({ state: 'messaged' });
  await processContact(s, s.contacts[0]!, new AbortController().signal);
  expect((await getNetwork()).contacts[0]?.state).toBe('messaged');
  expect(vi.mocked(networkCommand).mock.calls[2]?.[1]).toMatchObject({ action: 'message', url: contact().url });
  expect(nextContact(await getNetwork())).toBeUndefined();
});
it.each(['connected', 'pending'])('does not adopt pre-existing %s relationships', async relation => {
  const s = await state();
  vi.mocked(networkCommand).mockResolvedValue({ state: relation });
  await processContact(s, s.contacts[0]!, new AbortController().signal);
  expect((await getNetwork()).contacts[0]?.state).toBe('skipped');
  expect(networkCommand).toHaveBeenCalledTimes(1);
});
it('looks at the chat again after an uncertain message, instead of handing the person an error', async () => {
  const s = await state(contact({ state: 'pending', requestedAt: 1 }));
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(contact())
    .mockImplementationOnce(async () => {
      // The page claims the intent just before it presses Send; then the reply is lost.
      await updateNetwork(c => ({ ...c, intent: c.intent && { ...c.intent, claimed: true } }));
      throw new Error('Response lost');
    });
  await processContact(s, s.contacts[0]!, new AbortController().signal);
  const stored = await getNetwork();
  expect(stored.active).toBe(true);
  // Not "Needs you": checked again by itself, and the page never types into a chat that already holds the message.
  expect(stored.contacts[0]).toMatchObject({ state: 'review', approved: true, approvalKind: 'message' });
  expect(stored.contacts[0]?.reason).toMatch(/Checking the chat again in 2 minutes; it will never be sent twice/);
  expect(stored.contacts[0]?.retryAfter).toBeGreaterThan(Date.now());
  vi.mocked(networkCommand).mockResolvedValue([]);
  await networkTick();
  // Nothing more before the wait is over.
  expect(vi.mocked(networkCommand).mock.calls.filter(c => (c[1] as { action: string }).action === 'message')).toHaveLength(1);
});
it('a message that failed before Send was pressed is retried instead of set aside as uncertain', async () => {
  const s = await state(contact({ state: 'pending', requestedAt: 1 }));
  vi.mocked(networkCommand)
    .mockResolvedValueOnce({ state: 'connected' })
    .mockResolvedValueOnce(contact())
    .mockRejectedValueOnce(new Error('Response lost')); // never claimed: Send was not pressed
  await processContact(s, s.contacts[0]!, new AbortController().signal);
  expect((await getNetwork()).contacts[0]?.state).not.toBe('attention');
});
it('recovers interrupted actions into attention and respects a concurrent pause', async () => {
  await state(contact({ state: 'messaging' }));
  await recoverNetwork();
  expect((await getNetwork()).contacts[0]?.state).toBe('attention');
  const s = await state();
  vi.mocked(networkCommand).mockImplementation(async () => {
    await pauseNetwork();
    return { state: 'not-connected' };
  });
  await expect(processContact(s, s.contacts[0]!, new AbortController().signal)).rejects.toThrow('paused');
  expect(networkCommand).toHaveBeenCalledTimes(1);
  expect((await getNetwork()).active).toBe(false);
});
it('does not invent a hard-coded five-per-day invitation cap', async () => {
  await state();
  await updateNetwork(s => ({
    ...s,
    actions: Array.from({ length: 5 }, () => ({ kind: 'connect', at: Date.now(), url: contact().url, confirmed: true })),
  }));
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'unknown' });
  await networkTick();
  expect(networkTab).toHaveBeenCalled();
});
it('keeps checking pending invitations when invitation and message limits are reached', () => {
  const s = {
    ...emptyNetwork(),
    settings: { ...defaultSettings, dailyMessages: 5 },
    contacts: [contact({ state: 'connected' }), contact({ state: 'pending', requestedAt: 1, checkedAt: 0 })],
    actions: Array.from({ length: 5 }, () => ({ kind: 'message' as const, at: Date.now(), url: contact().url })),
  };
  expect(nextContact(s)?.state).toBe('pending');
  s.contacts[1]!.checkedAt = Date.now();
  s.contacts.push(contact());
  expect(nextContact(s)?.state).toBe('shortlisted');
});
it('authorizes an action once, for the exact tab/profile, and revokes it on pause', async () => {
  const id = crypto.randomUUID();
  await state();
  await updateNetwork(s => ({
    ...s,
    intent: { id, tabId: 9, url: contact().url, kind: 'message', at: Date.now(), body: 'Hello', revision: s.revision, claimed: false },
  }));
  registerNetworkMessages();
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0];
  const sender = {
    id: 'abc',
    frameId: 0,
    url: contact().url,
    origin: 'https://www.linkedin.com',
    tab: { id: 9 },
  } as chrome.runtime.MessageSender;
  const ask = (claim: boolean, who = sender) =>
    new Promise(resolve => {
      listener({ kind: 'network.authorize', id, claim }, who, resolve);
    });
  expect(await ask(true, { ...sender, tab: { id: 10 } as chrome.tabs.Tab })).toEqual({ allowed: false });
  expect(await ask(true)).toEqual({ allowed: true });
  expect(await ask(true)).toEqual({ allowed: false });
  expect(await ask(false)).toEqual({ allowed: true });
  await pauseNetwork();
  expect(await ask(false)).toEqual({ allowed: false });
});

it('rejects look-alike profile addresses and judges relevance from the headline', () => {
  for (const url of [
    'https://linkedin.com.evil.test/in/x/',
    'https://person@linkedin.com/in/x/',
    'https://linkedin.com/in/x/detail/',
    'http://linkedin.com/in/x/',
  ])
    expect(profileUrl(url)).toBeNull();
  expect(suggestedTarget(profile.headline)).toBe('Product Management');
  expect(relevance('Founder at Example', 'Product Management')).toContain('Founder');
  expect(relevance('Senior Product Manager', 'Product Management')).toContain('team leader');
  expect(relevance('Software intern', 'Product Management')).toBeNull();
});

it('finds the signed-in person through linkedin.com/in/me/ without requiring usage-reporting opt-in', async () => {
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', getURL: (p: string) => `chrome-extension://abc/${p}`, onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn() },
  });
  vi.mocked(networkCommand).mockResolvedValueOnce({ url: profile.url }).mockResolvedValueOnce(profile);
  registerNetworkMessages();
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0];
  await updateNetwork(s => ({ ...s, usageConsent: false })); // profile reading remains available with reporting turned off
  const reply = await new Promise(resolve =>
    listener(
      { kind: 'network', action: 'import' },
      { id: 'abc', url: 'chrome-extension://abc/sidepanel.html', origin: 'chrome-extension://abc' },
      resolve,
    ),
  );
  expect(reply).toMatchObject({ ok: true, data: { profile } });
  expect(networkTab).toHaveBeenCalledWith('https://www.linkedin.com/in/me/', expect.any(AbortSignal));
  expect(prepareDossier).not.toHaveBeenCalled();
  expect(networkCommand).toHaveBeenLastCalledWith(9, { action: 'profile', url: profile.url }, expect.any(AbortSignal));
  expect((await getNetwork()).ownerVerifiedAt).toBe(Date.now());
});

function networkUi() {
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', getURL: (p: string) => `chrome-extension://abc/${p}`, onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn() },
    alarms: { create: vi.fn().mockResolvedValue(undefined) },
  });
  registerNetworkMessages();
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0];
  return (request: object) =>
    new Promise<any>(resolve =>
      listener(
        { kind: 'network', ...request },
        { id: 'abc', url: 'chrome-extension://abc/sidepanel.html', origin: 'chrome-extension://abc' },
        resolve,
      ),
    );
}

it('saves an original CV without opening ChatGPT and invalidates old processing', async () => {
  await updateNetwork(s => ({ ...s, profile, dossier: 'Old profile', dossierSavedAt: 1 }));
  const ask = networkUi();
  const reply = await ask({ action: 'saveCv', name: 'cv.pdf', type: 'application/pdf', text: 'CV TEXT' });
  expect(reply.ok).toBe(true);
  expect(prepareDossier).not.toHaveBeenCalled();
  expect(await getNetwork()).toMatchObject({ cv: { name: 'cv.pdf', text: 'CV TEXT' }, dossier: '' });
  expect((await getNetwork()).dossierSavedAt).toBe(0);
});

it('allows saving a CV offline before LinkedIn is connected', async () => {
  await updateNetwork(s => ({ ...s, profile: null }));
  const ask = networkUi();
  const reply = await ask({ action: 'saveCv', name: 'offline-cv.pdf', type: 'application/pdf', text: 'Offline CV text' });
  expect(reply.ok).toBe(true);
  expect(await getNetwork()).toMatchObject({ profile: null, cv: { name: 'offline-cv.pdf', text: 'Offline CV text' } });
});

it.each([
  null,
  { name: 'cv.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', text: 'Sample CV text' },
])('processes on explicit click with optional CV %j and saves the answer', async cv => {
  await updateNetwork(s => ({ ...s, profile, cv }));
  const reply = await networkUi()({ action: 'analyze' });
  expect(reply.ok).toBe(true);
  expect(prepareDossier).toHaveBeenCalledWith(
    expect.objectContaining({ profile, cv: cv ? expect.objectContaining(cv) : null }),
    expect.any(AbortSignal),
  );
  expect(await getNetwork()).toMatchObject({ dossier: 'Saved profile', active: false });
  expect((await getNetwork()).dossierSavedAt).toBeGreaterThan(0);
});

const REAL_SHAPED_REPLY = JSON.stringify({
  schemaVersion: 2,
  name: 'Arpit Singh',
  headline: 'PGDM',
  summary: 's',
  targetRoleStrengths: [{ detail: 'd', source: 'cv' }],
  experience: [{ detail: 'Oracle', source: 'both' }],
  education: [],
  projects: [],
  skills: [],
  certifications: [],
  achievements: [],
  otherFacts: [],
  missingInformation: [{ detail: 'No CGPA supplied.' }],
  conflicts: [{ detail: 'Start date differs.', source: 'both' }],
});

it('saves a pasted ChatGPT reply, including the object-style conflicts ChatGPT really returns', async () => {
  await updateNetwork(s => ({ ...s, profile }));
  const reply = await networkUi()({ action: 'importDossier', text: REAL_SHAPED_REPLY });
  expect(reply.ok).toBe(true);
  const saved = await getNetwork();
  expect(saved.dossier).toContain('Arpit Singh');
  expect(saved.dossierSavedAt).toBeGreaterThan(0);
  expect(saved.status).toMatch(/saved/i);
});

it('rejects a pasted reply that is not the dossier JSON and saves nothing', async () => {
  await updateNetwork(s => ({ ...s, profile }));
  const reply = await networkUi()({ action: 'importDossier', text: 'Sure! Here is a nice summary of the candidate.' });
  expect(reply.ok).toBe(false);
  expect((await getNetwork()).dossier ?? '').toBe('');
});

it('starts for a user whose saved settings pre-date aiMode, without a dossier step', async () => {
  const legacy = {
    roles: ['Product Management internship'],
    searchMode: 'both',
    outreachMode: 'review',
    noteMode: 'preferred',
    followupMode: 'review',
    paceMinutes: 2,
    dailyInvites: null,
    dailyMessages: null,
    maxPending: null,
    companyAllowlist: [],
    companyExclusions: [],
    workMode: 'any',
    employmentType: 'any',
  };
  await updateNetwork(s => ({ ...s, profile, dossier: '', outreachRiskAckAt: 1, settings: legacy as never }));
  const reply = await networkUi()({ action: 'start' });
  expect(reply.ok).toBe(true);
  expect(prepareDossier).not.toHaveBeenCalled();
  expect((await getNetwork()).active).toBe(true);
});

it('remembers a person from a LinkedIn page, keeps the note, and notices when a pending request was accepted', async () => {
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', getURL: (p: string) => `chrome-extension://abc/${p}`, onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn() },
  });
  registerNetworkMessages();
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0];
  const url = 'https://www.linkedin.com/in/alex/';
  const page = (action: string, item: object, sender: object = { id: 'abc', tab: { id: 4 }, frameId: 0, url }) =>
    new Promise<any>(resolve =>
      listener(
        { kind: 'network.remember', action, item: { type: 'person', url, title: 'Alex Example', subtitle: 'Recruiter at Acme', ...item } },
        sender as never,
        resolve,
      ),
    );
  expect((await page('get', { relation: 'pending' })).saved).toBeNull();
  expect((await page('save', { relation: 'pending', note: 'Message once accepted' })).saved).toMatchObject({
    title: 'Alex Example',
    note: 'Message once accepted',
    relation: 'pending',
  });
  expect((await page('get', { relation: 'connected' })).saved).toMatchObject({ relation: 'connected', note: 'Message once accepted' });
  const saved = await getNetwork();
  expect(saved.saved).toHaveLength(1);
  expect(saved.saved![0]!.acceptedAt).toBe(Date.now());
  expect(saved.status).toMatch(/Alex Example accepted your connection request\. Your note: Message once accepted/);
  // A page that is not LinkedIn, or an address that is not a profile, cannot write anything.
  expect((await page('save', {}, { id: 'abc', tab: { id: 4 }, frameId: 0, url: 'https://evil.example/in/alex/' })).saved).toBeNull();
  await page('remove', {});
  expect((await getNetwork()).saved).toEqual([]);
});

it('tracks a saved job through applied, sets a reminder for the morning of the day, and lists old requests', async () => {
  const send = networkUi();
  const job = {
    type: 'job' as const,
    url: 'https://www.linkedin.com/jobs/view/123/',
    title: 'APM Intern',
    subtitle: 'Acme',
    note: '',
    savedAt: Date.now(),
  };
  const oldAsk = {
    type: 'person' as const,
    url: 'https://www.linkedin.com/in/old/',
    title: 'Old Request',
    subtitle: '',
    note: '',
    relation: 'pending' as const,
    savedAt: Date.now() - 25 * DAY,
  };
  await updateNetwork(s => ({
    ...s,
    profile,
    saved: [job, oldAsk],
    contacts: [
      contact({ state: 'pending', requestedAt: Date.now() - 22 * DAY }),
      contact({ url: 'https://www.linkedin.com/in/fresh/', state: 'pending', requestedAt: Date.now() - DAY }),
    ],
  }));
  expect((await send({ action: 'updateSaved', url: job.url, status: 'applied', remindDays: 5, note: 'Follow up with recruiter' })).ok).toBe(
    true,
  );
  const saved = (await getNetwork()).saved!.find(i => i.url === job.url)!;
  expect(saved).toMatchObject({ status: 'applied', statusAt: Date.now(), note: 'Follow up with recruiter' });
  const due = new Date(saved.remindAt!);
  expect([due.getHours(), Math.round((saved.remindAt! - Date.now()) / DAY)]).toEqual([8, 5]);
  expect(dueReminders(await getNetwork())).toHaveLength(0);
  expect(dueReminders(await getNetwork(), Date.now() + 6 * DAY).map(i => i.title)).toEqual(['APM Intern']);
  expect(staleRequests(await getNetwork()).map(r => r.name)).toEqual(['Old Request', 'Alex Example']); // oldest first; the 1-day-old request is not listed
  await send({ action: 'updateSaved', url: job.url, remindDays: null });
  expect((await getNetwork()).saved!.find(i => i.url === job.url)!.remindAt).toBeUndefined();
});

it('lets the person reword a draft or go back to their template, and refuses an invitation note over 200 characters', async () => {
  const send = networkUi();
  await updateNetwork(s => ({
    ...s,
    profile,
    target: 'Product Management',
    contacts: [contact({ state: 'review', approvalKind: 'connect', invitationNote: 'old', category: 'founder', companyName: 'Example' })],
  }));
  expect((await send({ action: 'editDraft', url: contact().url, text: 'Hi Alex, my own words.' })).ok).toBe(true);
  expect((await getNetwork()).contacts[0]!.invitationNote).toBe('Hi Alex, my own words.');
  expect(await send({ action: 'editDraft', url: contact().url, text: 'x'.repeat(201) })).toMatchObject({
    ok: false,
    error: expect.stringMatching(/200 characters/),
  });
  await send({ action: 'templateDraft', url: contact().url });
  expect((await getNetwork()).contacts[0]!.invitationNote).toMatch(
    /^Hi Alex, I’m looking for Product Management roles\. Would love to connect\.$/,
  );
});

it('approving never waits for outreach: it queues at once, even while a LinkedIn step holds the tab, and can be cancelled', async () => {
  const send = networkUi();
  const { acquire } = await import('../src/background/lease');
  expect(await acquire('a-running-outreach-step')).toBe(true); // outreach is busy in the LinkedIn tab
  const a = contact({ state: 'review', approvalKind: 'connect', invitationNote: 'Hi Alex' });
  const b = contact({
    url: 'https://www.linkedin.com/in/bea/',
    name: 'Bea Example',
    state: 'review',
    approvalKind: 'connect',
    invitationNote: 'Hi Bea',
  });
  await updateNetwork(s => ({
    ...s,
    profile,
    active: true,
    ownerVerifiedAt: Date.now(),
    nextActionAt: Date.now() + 600000,
    contacts: [a, b],
  }));
  expect((await send({ action: 'approve', url: a.url })).ok).toBe(true);
  expect((await send({ action: 'editDraft', url: b.url, text: 'Hi Bea, reworded.' })).ok).toBe(true); // editing is not blocked either
  let saved = await getNetwork();
  expect(saved.contacts.map(p => [p.state, !!p.approved])).toEqual([
    ['review', true],
    ['review', false],
  ]);
  expect(nextContact({ ...saved, nextActionAt: 0 })!.url).toBe(a.url); // approved messages go first
  expect((await send({ action: 'unapprove', url: a.url })).ok).toBe(true);
  expect((await send({ action: 'approve', url: '*' })).ok).toBe(true);
  saved = await getNetwork();
  expect(saved.contacts.every(p => p.approved)).toBe(true);
  expect(saved.status).toMatch(/2 messages approved/);
});

it('sends an approved invitation on the next turn and clears the approval', async () => {
  const p = contact({ state: 'review', approvalKind: 'connect', approved: true, invitationNote: 'Hi Alex' });
  await updateNetwork(s => ({
    ...s,
    profile,
    active: true,
    outreachRiskAckAt: 1,
    ownerVerifiedAt: Date.now(),
    settings: { ...defaultSettings, roles: ['Product Management'], aiMode: 'template', activeHours: null },
    contacts: [p],
  }));
  vi.mocked(networkCommand).mockResolvedValueOnce({ state: 'not-connected' }).mockResolvedValueOnce({ state: 'pending', noteSent: true });
  await networkTick();
  const done = (await getNetwork()).contacts[0]!;
  expect(done).toMatchObject({ state: 'pending' });
  expect(done.approved).toBeUndefined();
  expect(vi.mocked(networkCommand).mock.calls[1]![1]).toMatchObject({ action: 'connect', body: 'Hi Alex' });
});

it('has no wait between sends, and still loads settings saved with the old gap', async () => {
  const send = networkUi();
  await updateNetwork(s => ({ ...s, profile }));
  const base = { action: 'save', target: 'Product Management', location: 'India', template: 'Hi {firstName}, thanks for connecting!' };
  expect('paceMinutes' in defaultSettings).toBe(false);
  expect((await send({ ...base, settings: { ...defaultSettings, paceMinutes: 2 } })).ok).toBe(true);
});

it('saves the default message template (it uses {question}), and names an unknown placeholder in plain words', async () => {
  // 12 Dec 2026: every save, and so "Find more jobs", failed with "Only {firstName} and {target} are supported".
  const send = networkUi();
  await updateNetwork(s => ({ ...s, profile }));
  const base = { action: 'save', target: 'Product Management', location: 'India', settings: defaultSettings };
  expect((await send({ ...base, template: defaultTemplate })).ok).toBe(true);
  expect((await send({ ...base, template: 'Hi {firstName}, {ask} at {company}. {myFirstName}' })).ok).toBe(true);
  const bad = await send({ ...base, template: 'Hi {firstName}, I saw {role} at {company}' });
  expect(bad.ok).toBe(false);
  expect(bad.error).toMatch(/uses \{role\}, which is not filled in/);
});

it('refuses to start outreach until the LinkedIn account risk has been accepted', async () => {
  await updateNetwork(s => ({ ...s, profile, ownerVerifiedAt: Date.now(), dossier: 'd' }));
  const reply = await networkUi()({ action: 'start' });
  expect(reply.ok).toBe(false);
  expect(reply.error ?? '').toMatch(/restricted/i);
  expect((await getNetwork()).active).toBeFalsy();

  await networkUi()({ action: 'acknowledgeOutreachRisk' });
  expect((await getNetwork()).outreachRiskAckAt).toBeGreaterThan(0);
  expect((await networkUi()({ action: 'start' })).ok).toBe(true);
});

it('does not send anything when a draft approved earlier predates the risk acknowledgement', async () => {
  const p = contact({ state: 'review', approvalKind: 'connect', approved: true, invitationNote: 'Hi Alex' });
  await updateNetwork(s => ({
    ...s,
    profile,
    active: true,
    ownerVerifiedAt: Date.now(),
    settings: { ...defaultSettings, roles: ['Product Management'], aiMode: 'template', activeHours: null },
    contacts: [p],
  }));
  const s = await getNetwork();
  await processContact(s, s.contacts[0]!, new AbortController().signal, true);
  expect(networkCommand).not.toHaveBeenCalled();
  const after = await getNetwork();
  expect(after.paused).toBe(true);
  expect(after.status).toMatch(/restricted/i);
});
