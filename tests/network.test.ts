import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  DAY,
  defaultSettings,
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
import { getNetwork, updateNetwork, recoverNetwork, pauseNetwork, networkTick, mergeContact } from '../src/background/network';
import { networkCommand, networkTab } from '../src/background/network-browser';
import { clearDatabase, closeDatabase } from '../src/storage/database';
import { registerNetworkMessages } from '../src/background/network-messages';
import { prepareDossier } from '../src/background/network-ai';
vi.mock('../src/background/network-ai', () => ({
  askChatGpt: vi.fn().mockRejectedValue(new Error('not available')),
  clearAiJobs: vi.fn(),
  prepareInvitation: vi.fn().mockResolvedValue('Hi Alex, would love to connect.'),
  prepareIntroduction: vi.fn().mockResolvedValue('Hi Alex, thanks for connecting. Could we discuss product opportunities?'),
  prepareDossier: vi.fn().mockResolvedValue('Saved profile'),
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
  expect(introduction({ ...s, target: 'design' }, { name: 'Alex Example' })).toContain('Hi Alex');
});
it('halts active legacy LinkedIn loops cleanly via networkTick without opening LinkedIn tabs or sending requests', async () => {
  const p1 = contact({ state: 'pending', requestedAt: 1 });
  const p2 = contact({
    url: 'https://www.linkedin.com/in/review-user/',
    state: 'review',
    approvalKind: 'connect',
    approved: true,
    invitationNote: 'Hi',
  });
  await state(p1);
  await updateNetwork(s => ({ ...s, contacts: [p1, p2], checkRequested: true }));
  await networkTick();
  const stored = await getNetwork();
  expect(stored.active).toBe(false);
  expect(stored.paused).toBe(true);
  expect(stored.checkRequested).toBeUndefined();
  expect(stored.contacts).toHaveLength(2);
  expect(networkTab).not.toHaveBeenCalled();
  expect(networkCommand).not.toHaveBeenCalled();
});

it('recovers interrupted actions into review/attention and respects a concurrent pause without retrying LinkedIn', async () => {
  await state(contact({ state: 'messaging' }));
  await recoverNetwork();
  expect((await getNetwork()).contacts[0]?.state).toBe('attention');
  await pauseNetwork();
  expect((await getNetwork()).active).toBe(false);
  expect(networkCommand).not.toHaveBeenCalled();
});

it('merges concurrent manual edits cleanly with mergeContact', () => {
  const before = contact({ reason: 'Initial' });
  const stored = { ...before, outcome: 'referred' as const, outcomeAt: 500 };
  const worked = { ...before, reason: 'Updated manually' };
  const merged = mergeContact(stored, worked, before);
  expect(merged.outcome).toBe('referred');
  expect(merged.outcomeAt).toBe(500);
  expect(merged.reason).toBe('Updated manually');
});

it('refuses network.authorize under Gate 1 compliance boundary', async () => {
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
  expect(await ask(true)).toMatchObject({ allowed: false });
  expect(await ask(false)).toMatchObject({ allowed: false });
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

it('refuses LinkedIn profile DOM import under Gate 1 compliance boundary without scraping tabs', async () => {
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', getURL: (p: string) => `chrome-extension://abc/${p}`, onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn() },
  });
  registerNetworkMessages();
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0];
  const reply = await new Promise(resolve =>
    listener(
      { kind: 'network', action: 'import' },
      { id: 'abc', url: 'chrome-extension://abc/sidepanel.html', origin: 'chrome-extension://abc' },
      resolve,
    ),
  );
  expect(reply).toMatchObject({ ok: false });
  expect(networkTab).not.toHaveBeenCalled();
  expect(prepareDossier).not.toHaveBeenCalled();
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

it('refuses LinkedIn outreach start under Gate 1 without activating outreach', async () => {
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
  await updateNetwork(s => ({ ...s, profile, dossier: '', settings: legacy as never }));
  const reply = await networkUi()({ action: 'start' });
  expect(reply.ok).toBe(false);
  expect(prepareDossier).not.toHaveBeenCalled();
  expect((await getNetwork()).active).toBe(false);
});

it('refuses automatic LinkedIn remember writes from content scripts under Gate 1', async () => {
  vi.stubGlobal('chrome', {
    runtime: { id: 'abc', getURL: (p: string) => `chrome-extension://abc/${p}`, onMessage: { addListener: vi.fn() } },
    tabs: { sendMessage: vi.fn() },
  });
  registerNetworkMessages();
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0];
  const url = 'https://www.linkedin.com/in/alex/';
  const page = (action: string, item: object) =>
    new Promise<any>(resolve =>
      listener(
        { kind: 'network.remember', action, item: { type: 'person', url, title: 'Alex Example', subtitle: 'Recruiter at Acme', ...item } },
        { id: 'abc', tab: { id: 4 } as chrome.tabs.Tab, frameId: 0, url },
        resolve,
      ),
    );
  expect((await page('save', { relation: 'pending', note: 'Manual note' })).saved).toBeNull();
  expect((await getNetwork()).saved ?? []).toEqual([]);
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
    /^Hi Alex, I’m Example, exploring Product Management opportunities\. .*what you’re building at Example\.$/,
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
  expect(saved.status).toMatch(/2 drafts approved/);
});

it('keeps approved invitations strictly manual and never sends via networkTick', async () => {
  const p = contact({ state: 'review', approvalKind: 'connect', approved: true, invitationNote: 'Hi Alex' });
  await updateNetwork(s => ({
    ...s,
    profile,
    active: true,
    ownerVerifiedAt: Date.now(),
    settings: { ...defaultSettings, roles: ['Product Management'], aiMode: 'template', activeHours: null },
    contacts: [p],
  }));
  await networkTick();
  const stateAfter = await getNetwork();
  expect(stateAfter.active).toBe(false);
  expect(stateAfter.contacts[0]).toMatchObject({ state: 'review', approved: true });
  expect(networkCommand).not.toHaveBeenCalled();
});

it('saves a short gap between sends, and explains a rejected setting instead of going silent', async () => {
  const send = networkUi();
  await updateNetwork(s => ({ ...s, profile }));
  const base = { action: 'save', target: 'Product Management', location: 'India', template: 'Hi {firstName}, thanks for connecting!' };
  expect((await send({ ...base, settings: { ...defaultSettings, paceMinutes: 10 / 60 } })).ok).toBe(true);
  expect((await getNetwork()).settings!.paceMinutes).toBeCloseTo(10 / 60);
  expect(await send({ ...base, settings: { ...defaultSettings, paceMinutes: 0 } })).toEqual({
    ok: false,
    error: 'Not saved. Please check: Seconds between sends (5 or more).',
  });
});
