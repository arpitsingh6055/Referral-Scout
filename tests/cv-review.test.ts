import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDatabase, closeDatabase } from '../src/storage/database';
import { getProfile } from '../src/shared/persistence/campaign-store';
import { emptyProfile } from '../src/shared/domain/profile';
import type { AiProfileDraft } from '../src/shared/profile-draft';
import { chooseSide, differences, newIndexes, recall, remember, withoutRemoved, worthALook } from '../src/shared/review-items';
import { openReview, resetReviewSession, review, reviewHeader } from '../src/ui/workbench/screens/review';
import type { Ctx } from '../src/ui/workbench/shell';
import { newCampaign } from '../src/shared/domain/campaign';
import { registerWorkspaceMessages, type WorkspaceView } from '../src/background/workspace';
import { getNetwork, updateNetwork } from '../src/background/network';

function makeDraft(overrides: Partial<AiProfileDraft> = {}): AiProfileDraft {
  return {
    schemaVersion: 3,
    identity: {
      fullName: 'Arpit Singh',
      email: 'arpit@example.com',
      phone: '+91 9999999999',
      city: 'Delhi',
      state: '',
      country: 'India',
      profileUrl: 'https://www.linkedin.com/in/arpit/',
      ...(overrides.identity ?? {}),
    },
    education: overrides.education ?? [],
    employment: overrides.employment ?? [
      {
        employer: 'TBX',
        title: 'Product Intern',
        location: 'Gurugram',
        startDate: '2025-05',
        endDate: '2025-08',
        current: false,
        responsibilities: ['Built flows'],
        achievements: ['Grew activation 12%'],
        technologies: ['SQL'],
      },
    ],
    projects: overrides.projects ?? [],
    skills: overrides.skills ?? ['SQL'],
    narrative: overrides.narrative ?? { strengths: 'Analytics', careerGoal: 'PM' },
    conflicts: overrides.conflicts ?? [],
    missingInformation: overrides.missingInformation ?? [],
  };
}

function makeCtx(overrides: Partial<Ctx> = {}): Ctx {
  const baseProfile = emptyProfile();
  const base: Ctx = {
    view: {
      campaign: newCampaign({ name: 'PM Search', targetRoles: ['PM Intern'], location: 'India' }),
      counts: { total: 0, queued: 0, active: 0, needsYou: 0, uncertain: 0, submitted: 0, failed: 0 },
      inboxCounts: { total: 0, open: 0, high: 0 },
      queue: [],
      inbox: [],
      factSections: [],
      completeness: { complete: 1, total: 5, missing: [] },
      stages: [],
      events: [],
      workers: { active: 0, limit: 1 },
      peopleIdentified: 0,
      replies: 0,
    },
    workspace: {
      profile: baseProfile,
      conflicts: [],
      facts: [],
      factSections: [],
      completeness: { complete: 1, total: 5, missing: [] },
      jobs: [],
      contacts: [],
      connections: { linkedin: true, ai: false, gmail: false, cv: true },
      surface: 'panel',
      cv: { hasText: true, imported: false },
      aiProfileDraft: makeDraft(),
      usageReporting: false,
      outreachAutomatic: false,
      storage: { jobs: 0, applications: 0, contacts: 0, events: 0, facts: 0 },
    },
    theme: 'system',
    setTheme: vi.fn(),
    run: vi.fn().mockResolvedValue(undefined),
    runNetwork: vi.fn().mockResolvedValue(undefined),
    openExternal: vi.fn(),
    inform: vi.fn(),
    go: vi.fn(),
    openPanel: vi.fn(),
    redraw: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    fail: vi.fn(),
    busyAction: '',
    ...overrides,
  } as unknown as Ctx;
  return base;
}

beforeEach(async () => {
  await clearDatabase();
  resetReviewSession();
  document.body.innerHTML = '';
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await clearDatabase();
  closeDatabase();
  resetReviewSession();
  document.body.innerHTML = '';
});

describe('review-items', () => {
  it('differences() drops one-sided and equal values (including equivalent dates)', () => {
    const draft = makeDraft({
      conflicts: [
        { field: 'Phone', cvValue: '+91 9999999999', linkedinValue: '', resolution: 'CV preferred' },
        { field: 'Summary', cvValue: '', linkedinValue: 'PM Intern', resolution: 'LinkedIn only' },
        { field: 'Employer', cvValue: 'TBX', linkedinValue: ' tbx ', resolution: 'Equal' },
        { field: 'End date', cvValue: '2025-08', linkedinValue: 'Aug 2025', resolution: 'Equal month' },
        { field: 'End date', cvValue: '2025-08', linkedinValue: 'Jul 2025', resolution: 'CV preferred' },
      ],
    });
    const diffs = differences(draft);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({
      index: 4,
      field: 'End date',
      cv: '2025-08',
      linkedin: 'Jul 2025',
      using: 'cv',
      canChoose: true,
    });
  });

  it('a uniquely matched date can be chosen and "Jul 2025" is written as 2025-07, and LinkedIn then CV returns the original draft', () => {
    const draft = makeDraft({
      conflicts: [{ field: 'TBX end date', cvValue: '2025-08', linkedinValue: 'Jul 2025', resolution: 'CV preferred' }],
    });
    expect(differences(draft)).toEqual([
      { index: 0, field: 'TBX end date', cv: '2025-08', linkedin: 'Jul 2025', using: 'cv', canChoose: true },
    ]);

    const afterLinkedin = chooseSide(draft, 0, 'linkedin');
    expect(afterLinkedin.employment[0]!.endDate).toBe('2025-07');
    expect(differences(afterLinkedin)[0]?.using).toBe('linkedin');

    const backToCv = chooseSide(afterLinkedin, 0, 'cv');
    expect(backToCv).toEqual(draft);
  });

  it('an ambiguous value (same date in two roles) has canChoose false and chooseSide leaves the draft unchanged', () => {
    const draft = makeDraft({
      employment: [
        {
          employer: 'TBX',
          title: 'Product Intern',
          location: '',
          startDate: '2025-05',
          endDate: '2025-08',
          current: false,
          responsibilities: [],
          achievements: [],
          technologies: [],
        },
        {
          employer: 'Acme',
          title: 'Research Intern',
          location: '',
          startDate: '2025-06',
          endDate: '2025-08',
          current: false,
          responsibilities: [],
          achievements: [],
          technologies: [],
        },
      ],
      conflicts: [{ field: 'End date', cvValue: '2025-08', linkedinValue: 'Jul 2025', resolution: 'CV preferred' }],
    });

    const diffs = differences(draft);
    expect(diffs).toEqual([{ index: 0, field: 'End date', cv: '2025-08', linkedin: 'Jul 2025', using: null, canChoose: false }]);
    expect(chooseSide(draft, 0, 'linkedin')).toBe(draft);
  });

  it('"Mumbai" alone keeps the country, and choosing LinkedIn then CV returns the original draft', () => {
    const draft = makeDraft({
      identity: {
        fullName: 'Arpit Singh',
        email: 'arpit@example.com',
        phone: '',
        city: 'Delhi',
        state: '',
        country: 'India',
        profileUrl: '',
      },
      conflicts: [{ field: 'Location', cvValue: 'Delhi, India', linkedinValue: 'Mumbai', resolution: 'CV preferred' }],
    });

    const afterLinkedin = chooseSide(draft, 0, 'linkedin');
    expect(afterLinkedin.identity.city).toBe('Mumbai');
    expect(afterLinkedin.identity.country).toBe('India');
    expect(differences(afterLinkedin)[0]?.using).toBe('linkedin');

    const backToCv = chooseSide(afterLinkedin, 0, 'cv');
    expect(backToCv).toEqual(draft);
  });

  it('newIndexes hides entries already saved', () => {
    const profile = emptyProfile();
    profile.employment = [
      {
        id: 'job:1',
        employer: 'TBX',
        title: 'Product Intern',
        startDate: '2025-05',
        endDate: '2025-08',
        responsibilities: [],
        achievements: [],
        technologies: [],
        provenance: { source: 'cv', confidence: 0.9, capturedAt: Date.now() },
      },
    ];
    profile.education = [
      {
        id: 'edu:1',
        level: 'Masters',
        institution: 'IMT',
        qualification: 'PGDM',
        provenance: { source: 'cv', confidence: 0.9, capturedAt: Date.now() },
      },
    ];
    profile.projects = [
      {
        id: 'proj:1',
        name: 'Scout',
        skills: [],
        outcomes: [],
        links: [],
        provenance: { source: 'cv', confidence: 0.9, capturedAt: Date.now() },
      },
    ];

    const draft = makeDraft({
      employment: [
        {
          employer: ' tbx ',
          title: 'product intern',
          location: '',
          startDate: '2025-05',
          endDate: '2025-08',
          current: false,
          responsibilities: [],
          achievements: [],
          technologies: [],
        },
        {
          employer: 'Acme',
          title: 'PM Intern',
          location: '',
          startDate: '2025-09',
          endDate: '',
          current: true,
          responsibilities: [],
          achievements: [],
          technologies: [],
        },
      ],
      education: [
        { level: 'Masters', institution: 'imt', qualification: 'pgdm', field: '', startDate: '', endDate: '', grade: '', gradeScale: '' },
        { level: 'Bachelors', institution: 'DU', qualification: 'BSc', field: '', startDate: '', endDate: '', grade: '', gradeScale: '' },
      ],
      projects: [
        { name: 'scout', summary: 'Existing', role: '', skills: [], outcomes: [], links: [] },
        { name: 'Atlas', summary: 'New project', role: '', skills: [], outcomes: [], links: [] },
      ],
    });

    expect(newIndexes(profile, draft, 'employment')).toEqual([1]);
    expect(newIndexes(profile, draft, 'education')).toEqual([1]);
    expect(newIndexes(profile, draft, 'projects')).toEqual([1]);
  });
});

describe('review screen', () => {
  it('with name and email present the page says "Nothing is missing" and shows no text input except the skill box', () => {
    const ctx = makeCtx();
    document.body.replaceChildren(review(ctx));

    expect(document.body.textContent).toContain('Nothing is missing');
    const nonRadioInputs = [...document.querySelectorAll('input')].filter(el => el.type !== 'radio');
    expect(nonRadioInputs).toHaveLength(1);
    expect(nonRadioInputs[0]!.dataset.key).toBe('review-new-skill');
  });

  it('with email missing, pressing confirm sends nothing, marks the email field invalid, and after typing a valid email sends confirmProfileReview with that email', async () => {
    const ctx = makeCtx();
    ctx.workspace!.aiProfileDraft = makeDraft({
      identity: { fullName: 'Arpit Singh', email: '', phone: '', city: 'Delhi', state: '', country: 'India', profileUrl: '' },
    });
    document.body.replaceChildren(review(ctx));

    let confirmBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Add these 2 to my profile')!;
    confirmBtn.click();
    await new Promise(r => setTimeout(r, 0));

    expect(ctx.run).not.toHaveBeenCalled();
    let emailInput = document.querySelector<HTMLInputElement>('[data-key="review-missing-email"]')!;
    expect(emailInput.classList.contains('is-invalid')).toBe(true);
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    const reason = emailInput.closest('.field')!.querySelector<HTMLElement>('.field-error')!;
    expect(reason.hidden).toBe(false);
    expect(reason.textContent).toBe('Add your email, such as name@example.com.');

    document.body.replaceChildren(review(ctx));
    const redrawn = document.querySelector<HTMLInputElement>('[data-key="review-missing-email"]')!;
    expect(redrawn.closest('.field')!.querySelector('.field-error')!.textContent).toBe('Add your email, such as name@example.com.');
    document.body.replaceChildren(review(ctx));
    emailInput = document.querySelector<HTMLInputElement>('[data-key="review-missing-email"]')!;
    confirmBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Add these 2 to my profile')!;

    emailInput.value = 'arpit@example.com';
    emailInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(emailInput.classList.contains('is-invalid')).toBe(false);

    confirmBtn.click();
    await vi.waitFor(() =>
      expect(ctx.run).toHaveBeenCalledWith({
        kind: 'workspace',
        action: 'confirmProfileReview',
        email: 'arpit@example.com',
        marks: { removed: [], kept: [], recalled: [] },
      }),
    );
  });

  it('confirm with an entry still open sends nothing, keeps the entry and says why', async () => {
    const ctx = makeCtx();
    document.body.replaceChildren(review(ctx));

    const editBtn = [...document.querySelectorAll<HTMLButtonElement>('[data-review-section="contact"] button')].find(
      b => b.textContent === 'Edit',
    )!;
    editBtn.click();
    await vi.waitFor(() => expect(ctx.redraw).toHaveBeenCalled());
    document.body.replaceChildren(review(ctx));
    expect(document.querySelector('.rv-editor')).toBeTruthy();

    const confirmBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Add these 2 to my profile')!;
    confirmBtn.click();
    await new Promise(r => setTimeout(r, 0));

    expect(ctx.run).not.toHaveBeenCalled();
    // The dashboard redraws after every press: the reason has to be in the new page, not only the old one.
    document.body.replaceChildren(review(ctx));
    expect(document.querySelector('.rv-editor [role="alert"]')?.textContent).toBe('Save or cancel this entry first, then confirm.');
    expect(document.querySelector('.rv-editor')).toBeTruthy();
  });

  it('from setup (openReview(ctx, "welcome")) "Skip for now" and "Back to setup" call ctx.go("welcome") and send nothing', async () => {
    const ctx = makeCtx();
    openReview(ctx, 'welcome');
    expect(ctx.go).toHaveBeenCalledWith('review');
    (ctx.go as ReturnType<typeof vi.fn>).mockClear();

    const header = reviewHeader(ctx);
    document.body.replaceChildren(...header.actions, review(ctx));

    const backBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Back to setup')!;
    const skipBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Skip for now')!;
    expect(backBtn).toBeTruthy();
    expect(skipBtn).toBeTruthy();

    backBtn.click();
    await vi.waitFor(() => expect(ctx.go).toHaveBeenCalledTimes(1));
    skipBtn.click();
    await vi.waitFor(() => expect(ctx.go).toHaveBeenCalledTimes(2));

    expect(ctx.run).not.toHaveBeenCalled();
    expect(ctx.go).toHaveBeenCalledTimes(2);
    expect(ctx.go).toHaveBeenNthCalledWith(1, 'welcome');
    expect(ctx.go).toHaveBeenNthCalledWith(2, 'welcome');
  });

  it('when ctx.run resolves false after confirm, the person is NOT sent away', async () => {
    const ctx = makeCtx({ run: vi.fn().mockResolvedValue(false) });
    openReview(ctx, 'welcome');
    (ctx.go as ReturnType<typeof vi.fn>).mockClear();

    document.body.replaceChildren(review(ctx));
    const confirmBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Add these 2 and continue')!;
    confirmBtn.click();

    await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith(expect.objectContaining({ action: 'confirmProfileReview' })));
    expect(ctx.go).not.toHaveBeenCalled();
    expect(ctx.inform).not.toHaveBeenCalled();
  });
});

describe('crossing out', () => {
  const role = (title: string, achievements: string[] = []): AiProfileDraft['employment'][number] => ({
    employer: 'TBX',
    title,
    location: '',
    startDate: '',
    endDate: '',
    current: false,
    responsibilities: [],
    achievements,
    technologies: ['SQL', 'Figma'],
  });

  it('withoutRemoved() drops entries, single lines, skills and contact details by place', () => {
    const draft = makeDraft({ employment: [role('A', ['one', 'two']), role('B')], skills: ['SQL', 'Excel'] });
    const left = withoutRemoved(draft, [
      'employment:1',
      'employment:0:achievements:0',
      'skills:1',
      'identity:phone',
      'narrative:strengths',
    ]);
    expect(left.employment).toEqual([{ ...role('A'), achievements: ['two'] }]);
    expect(left.skills).toEqual(['SQL']);
    expect(left.identity.phone).toBe('');
    expect(left.narrative).toEqual({ strengths: '', careerGoal: 'PM' });
    expect(draft.employment).toHaveLength(2);
  });

  it('a removal is remembered for the next scan, but removing one of two copies is not', () => {
    const draft = makeDraft({ employment: [role('A'), role('A'), role('B')], skills: ['SQL', 'Excel'] });
    const notMine = remember(draft, ['employment:1', 'employment:2', 'skills:1']);
    const next = makeDraft({ employment: [role('b'), role('A')], skills: ['excel', 'SQL'] });
    expect(recall(next, notMine)).toEqual(['employment:0', 'skills:0']);
    // Put back and confirmed: no longer remembered.
    expect(recall(next, remember(next, [], notMine))).toEqual([]);
  });

  it('worthALook() flags words and figures that are in no source, and repeats, but not other forms of a word', () => {
    const draft = makeDraft({
      employment: [role('PM Intern', ['Grew activation 12%', 'Cut costs by 40%']), role('PM Intern')],
      skills: ['Data analysis', 'PowerBI', 'Kubernetes', 'C++', 'R'],
    });
    const source = 'TBX PM Intern. Grew activation by 12%. Analysed data in Power BI and C++. Read reports.';
    expect(worthALook(draft, source, emptyProfile())).toEqual([
      { key: 'employment:0:achievements:1', kind: 'number', about: '40%' },
      { key: 'employment:1', kind: 'twice', about: 'TBX' },
      { key: 'skills:2', kind: 'unwritten' },
      { key: 'skills:4', kind: 'unwritten' },
    ]);
  });

  it('a pressed item stays in place with Put back, the count follows, and what is confirmed carries it', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true, view: {} });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const ctx = makeCtx();
    const draw = (): void => document.body.replaceChildren(review(ctx));
    ctx.redraw = vi.fn(draw);
    draw();
    document.querySelector<HTMLButtonElement>('[aria-label="Remove SQL"]')!.click();
    expect(document.querySelector('.skill-chip.is-out')?.textContent).toContain('SQL');
    expect(document.querySelector('.rv-foot')!.textContent).toContain('1 left out');
    expect(sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'markReview', marks: { removed: ['skills:0'], kept: [], recalled: [] } }),
    );
    [...document.querySelectorAll('button')].find(b => b.textContent === 'Add this 1 to my profile')!.click();
    await vi.waitFor(() =>
      expect(ctx.run).toHaveBeenCalledWith({
        kind: 'workspace',
        action: 'confirmProfileReview',
        marks: { removed: ['skills:0'], kept: [], recalled: [] },
      }),
    );
  });
});

describe('background workspace message listener', () => {
  type RuntimeListener = (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => boolean | void;

  function setupMessageListener(): (req: unknown) => Promise<{ ok: boolean; view?: WorkspaceView; message?: string; error?: string }> {
    const listeners: RuntimeListener[] = [];
    const localBacking: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'ext-test-id',
        onMessage: { addListener: vi.fn((fn: RuntimeListener) => listeners.push(fn)) },
        sendMessage: vi.fn().mockResolvedValue(undefined),
        getURL: vi.fn((path: string) => `chrome-extension://ext-test-id/${path}`),
      },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: localBacking[key] })),
          set: vi.fn(async (patch: Record<string, unknown>) => Object.assign(localBacking, patch)),
          remove: vi.fn(async (key: string) => {
            delete localBacking[key];
          }),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      notifications: { create: vi.fn().mockResolvedValue(undefined) },
      action: {
        setBadgeText: vi.fn().mockResolvedValue(undefined),
        setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
        setTitle: vi.fn().mockResolvedValue(undefined),
      },
    });

    registerWorkspaceMessages();
    const sender: chrome.runtime.MessageSender = {
      id: 'ext-test-id',
      frameId: 0,
      url: 'chrome-extension://ext-test-id/workbench.html',
    };

    return req =>
      new Promise(resolve => {
        const listener = listeners[0]!;
        const asyncReply = listener(req, sender, response => resolve(response as never));
        if (asyncReply === false) {
          // Listener responded synchronously if it matched; keep timeout guard only if needed.
        }
      });
  }

  it('confirmProfileReview without any email rejects and leaves profile with no employment and draft still there; with email it saves records, approves review, clears draft, and sets aiReviewMissing false', async () => {
    const dispatch = setupMessageListener();
    const draftWithoutEmail = makeDraft({
      identity: { fullName: 'Arpit Singh', email: '', phone: '+91 9999999999', city: 'Delhi', state: '', country: 'India', profileUrl: '' },
    });

    await updateNetwork(s => ({
      ...s,
      cv: { name: 'cv.pdf', type: 'application/pdf', text: 'CV content', characterCount: 10, savedAt: Date.now() - 10_000 },
      dossier: JSON.stringify(draftWithoutEmail),
      dossierSavedAt: Date.now() - 5_000,
    }));

    const rejected = await dispatch({ kind: 'workspace', action: 'confirmProfileReview' });
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain('email');
    expect((await getProfile()).employment).toHaveLength(0);
    expect((await getNetwork()).dossier).toBe(JSON.stringify(draftWithoutEmail));

    const confirmed = await dispatch({ kind: 'workspace', action: 'confirmProfileReview', email: 'arpit@example.com' });
    expect(confirmed.ok).toBe(true);

    const savedProfile = await getProfile();
    expect(savedProfile.employment).toHaveLength(1);
    expect(savedProfile.employment[0]!.employer).toBe('TBX');
    expect(savedProfile.identity.fullName).toBe('Arpit Singh');
    expect(savedProfile.identity.email).toBe('arpit@example.com');
    expect(savedProfile.review?.status).toBe('approved');
    expect((await getNetwork()).dossier).toBe('');
    expect(confirmed.view?.aiReviewMissing).toBe(false);
  });

  it('what is crossed out is out of the dossier at once, can come back, is not saved, and is out of the next scan', async () => {
    const dispatch = setupMessageListener();
    const draft = makeDraft({ skills: ['SQL', 'Excel'] });
    await updateNetwork(s => ({ ...s, dossier: JSON.stringify(draft), dossierSavedAt: 5 }));
    const marks = (removed: string[]) => ({ removed, kept: [], recalled: [] });
    const mark = (removed: string[], scan = 5) => dispatch({ kind: 'workspace', action: 'markReview', scan, marks: marks(removed) });
    const skills = async (): Promise<string[]> => (JSON.parse((await getNetwork()).dossier!) as AiProfileDraft).skills;

    expect((await mark(['skills:0', 'skills:1'])).ok).toBe(true);
    expect(await skills()).toEqual([]);
    const back = await mark(['skills:1']);
    expect(await skills()).toEqual(['SQL']);
    expect(back.view?.aiProfileDraft?.skills).toEqual(['SQL', 'Excel']);
    expect(back.view?.reviewMarks).toEqual({ ...marks(['skills:1']), scan: 5 });
    expect((await mark([], 4)).ok).toBe(false);

    expect((await dispatch({ kind: 'workspace', action: 'confirmProfileReview', marks: marks(['skills:1', 'employment:0']) })).ok).toBe(
      true,
    );
    const profile = await getProfile();
    expect(profile.skills.map(s => s.skill)).toEqual(['SQL']);
    expect(profile.employment).toEqual([]);
    const after = await getNetwork();
    expect(after.reviewDraft).toBe('');
    expect(recall(draft, after.notMine!)).toEqual(['employment:0', 'skills:1']);
  });

  it('saveReviewDraft without a draft is refused', async () => {
    const dispatch = setupMessageListener();
    const res = await dispatch({ kind: 'workspace', action: 'saveReviewDraft', draft: makeDraft() });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('already confirmed or replaced');
    expect((await getNetwork()).dossier).toBeUndefined();
  });
});
