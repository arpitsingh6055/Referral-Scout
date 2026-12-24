import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newCampaign } from '../src/shared/domain/campaign';
import { emptyProfile } from '../src/shared/domain/profile';
import type { Ctx } from '../src/ui/workbench/shell';
import { overview, overviewHeader } from '../src/ui/workbench/screens/overview';
import { jobs } from '../src/ui/workbench/screens/jobs';
import { needsYou } from '../src/ui/workbench/screens/needs-you';
import { referrals } from '../src/ui/workbench/screens/referrals';
import { people } from '../src/ui/workbench/screens/people';
import { answers } from '../src/ui/workbench/screens/answers';
import { profile } from '../src/ui/workbench/screens/profile';
import { welcome } from '../src/ui/workbench/screens/welcome';
import { journeyHome, journeyHomeHeader } from '../src/ui/workbench/screens/journey-home';
import { emptyNetwork } from '../src/shared/network';
import { settings } from '../src/ui/workbench/screens/settings';
import { applications } from '../src/ui/workbench/screens/applications';
import { activity } from '../src/ui/workbench/screens/activity';
import { setup } from '../src/ui/workbench/screens/setup';
import { confirmModal, field, pageSkeleton, setFieldError } from '../src/ui/workbench/dom';
import { computeHudState, createFloatingHud } from '../src/ui/workbench/components/floating-hud';
import { guidedReviewWorkspace } from '../src/ui/workbench/components/guided-review';
import { resetReviewSession, review } from '../src/ui/workbench/screens/review';
import {
  clearActiveMission,
  clearAllProgressTasks,
  publishActiveMission,
  publishProgressTask,
  readActiveMission,
  readProgressTasks,
  resolveMacroJourney,
  returnToWhereYouBelong,
  selectPrimaryProgressTask,
} from '../src/shared/progress-store';
import { computePanelHudState, createSidePanelHud } from '../src/ui/side-panel/floating-hud';

function makeCtx(overrides: Partial<Ctx> = {}): Ctx {
  const baseProfile = emptyProfile();
  baseProfile.identity.profileUrl = 'https://www.linkedin.com/in/example/';
  baseProfile.identity.portfolioLinks = ['https://github.com/example'];
  baseProfile.narrative = { strengths: 'Product analytics & SQL', careerGoal: 'PM internship' };
  const base: Ctx = {
    view: {
      campaign: newCampaign({ name: 'PM Search', targetRoles: ['PM Intern'], location: 'India' }),
      counts: { total: 0, queued: 0, active: 0, needsYou: 0, uncertain: 0, submitted: 0, failed: 0 },
      inboxCounts: { total: 0, open: 0, high: 0 },
      queue: [],
      inbox: [],
      factSections: [{ section: 'identity', label: 'Personal', filled: 1, total: 2, status: 'needs-review' }],
      completeness: { complete: 1, total: 5, missing: ['Email'] },
      stages: [],
      events: [],
      workers: { active: 0, limit: 1 },
      peopleIdentified: 0,
      replies: 0,
    },
    workspace: {
      profile: baseProfile,
      conflicts: [],
      facts: [
        {
          key: 'full_name',
          label: 'Full name',
          section: 'identity',
          value: '',
          status: 'empty',
          scope: 'global',
          selfDeclared: false,
          type: 'text',
        },
      ],
      factSections: [{ section: 'identity', label: 'Personal', filled: 1, total: 2, status: 'needs-review' }],
      completeness: { complete: 1, total: 5, missing: ['Email'] },
      jobs: [],
      contacts: [],
      connections: { linkedin: true, ai: false, gmail: false, cv: false },
      surface: 'panel',
      cv: { hasText: false, imported: false },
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

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('overviewHeader suggests queueing shortlisted jobs or reviewing discovered jobs before re-searching', () => {
  const ctx = makeCtx();
  ctx.workspace!.jobs = [
    {
      id: 'job:1',
      company: 'Acme',
      title: 'PM Intern',
      location: 'India',
      url: 'https://www.linkedin.com/jobs/view/1/',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 85,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'none',
      rank: 85,
    },
  ];
  expect(overviewHeader(ctx).actions[0]!.textContent).toBe('Review 1 jobs');

  ctx.workspace!.jobs[0]!.judgement = 'shortlisted';
  expect(overviewHeader(ctx).actions[0]!.textContent).toBe('Queue 1 shortlisted');

  ctx.view.inbox = [
    {
      id: 'exc-1',
      kind: 'reusable-fact',
      kindLabel: 'Fact needed',
      prompt: 'Expected stipend?',
      resolution: 'answer',
      affected: [{ applicationId: 'app-1', company: 'Acme', title: 'PM Intern' }],
      createdAt: Date.now(),
    },
  ];
  ctx.view.inboxCounts.open = 1;
  document.body.append(overview(ctx));
  const clickable = document.querySelector<HTMLElement>('.row-clickable');
  expect(clickable).toBeTruthy();
  clickable!.click();
  expect(ctx.go).toHaveBeenCalledWith('needs-you');
});

it('Home cannot be skipped past an unread LinkedIn profile: it is the one step shown, with the button to read it', async () => {
  const ctx = makeCtx();
  ctx.workspace!.connections.linkedin = false;
  ctx.runNetwork = vi.fn(async () => undefined) as Ctx['runNetwork'];
  document.body.replaceChildren(journeyHome(ctx, { network: { ...emptyNetwork(), profile: null } as never, history: [] }));
  expect(document.body.textContent).toContain('Read your LinkedIn profile');
  expect(document.body.textContent).not.toContain('No jobs yet');
  [...document.querySelectorAll('button')].find(b => b.textContent?.toLowerCase().includes('read my profile'))!.click();
  await vi.waitFor(() => expect(ctx.runNetwork).toHaveBeenCalledWith({ kind: 'network', action: 'import' }));
  // Not a dead "Find more jobs": the header button goes to the step where the profile is read.
  const find = journeyHomeHeader(ctx).actions[0] as HTMLButtonElement;
  expect(find.textContent).toContain('Read your LinkedIn profile');
  expect(find.disabled).toBe(false);
  find.click();
  await vi.waitFor(() => expect(ctx.go).toHaveBeenCalledWith('welcome'));
});

it('setup counts reading LinkedIn as required and will not create a campaign before it', async () => {
  const ctx = makeCtx({ view: { ...makeCtx().view, campaign: null } as Ctx['view'] });
  ctx.workspace!.connections.linkedin = false;
  document.body.replaceChildren(welcome(ctx));
  // LinkedIn is still ahead on the route and not marked optional, so it is one of the required steps.
  const step = [...document.querySelectorAll('.route-stop')].find(e => e.textContent?.includes('Connect LinkedIn'))!;
  expect(step.classList.contains('is-done')).toBe(false);
  expect(step.textContent).not.toContain('Optional');
  [...document.querySelectorAll('button')].find(b => b.textContent === 'Save search goal')!.click();
  await vi.waitFor(() => expect(ctx.fail).toHaveBeenCalledWith(expect.stringContaining('Read your LinkedIn profile first')));
});

it('jobs screen guides disconnected users to Profile and answers and flags queued/dismissed jobs cleanly', async () => {
  const ctx = makeCtx();
  ctx.workspace!.connections.linkedin = false;
  document.body.replaceChildren(jobs(ctx));
  expect(document.body.textContent).toContain('Connect LinkedIn first');
  const openProfile = [...document.querySelectorAll('button')].find(b => b.textContent === 'Open Profile and answers');
  expect(openProfile).toBeTruthy();

  ctx.workspace!.connections.linkedin = true;
  ctx.workspace!.jobs = [
    {
      id: 'job:1',
      company: 'Acme',
      title: 'PM Intern',
      location: 'India',
      url: 'https://www.linkedin.com/jobs/view/1/',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 85,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'rejected',
      rank: 85,
    },
  ];
  ctx.view.queue = [
    {
      id: 'app:1',
      jobId: 'job:1',
      url: 'https://www.linkedin.com/jobs/view/1/',
      company: 'Acme',
      title: 'PM Intern',
      ats: '',
      source: 'LinkedIn Jobs',
      route: 'easy-apply',
      fit: 85,
      state: 'queued',
      stateLabel: 'Queued',
      note: '',
      percent: 10,
      progressLabel: 'Queued',
      updatedAt: Date.now(),
      canRetry: true,
      blocked: 0,
    },
  ];
  document.body.replaceChildren(jobs(ctx));
  expect(document.body.textContent).toContain('In queue');
  const why = [...document.querySelectorAll('button')].find(b => b.textContent === 'Why?')!;
  why.click();
  await vi.waitFor(() => expect(ctx.redraw).toHaveBeenCalled());
  document.body.replaceChildren(jobs(ctx));
  expect([...document.querySelectorAll('button')].find(b => b.textContent === 'View in queue')).toBeTruthy();
  expect([...document.querySelectorAll('button')].find(b => b.textContent === 'Restore job')).toBeTruthy();
});

it('needsYou and answers validate empty saves and support Enter-to-save', async () => {
  const ctx = makeCtx();
  ctx.view.inbox = [
    {
      id: 'exc-1',
      kind: 'reusable-fact',
      kindLabel: 'Fact needed',
      prompt: 'Notice period?',
      resolution: 'answer',
      affected: [{ applicationId: 'app-1', company: 'Acme', title: 'PM Intern' }],
      createdAt: Date.now(),
    },
  ];
  document.body.replaceChildren(needsYou(ctx));
  const inputEl = document.querySelector<HTMLInputElement>('input[aria-label="Notice period?"]')!;
  const saveBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Save')!;
  saveBtn.click();
  await vi.waitFor(() => expect(ctx.fail).toHaveBeenCalledWith('Enter an answer before saving.'));

  inputEl.value = 'Immediate';
  inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() =>
    expect(ctx.run).toHaveBeenCalledWith({
      kind: 'campaign',
      action: 'resolve',
      exceptionId: 'exc-1',
      value: 'Immediate',
      applyTo: ['app-1'],
      saveToBank: true,
      then: 'resume',
    }),
  );

  document.body.replaceChildren(answers(ctx));
  const factInput = document.querySelector<HTMLInputElement>('input[aria-label="Full name"]')!;
  factInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(ctx.fail).toHaveBeenCalledWith('Enter a value before saving, or choose Clear to remove it.');
});

it('profile screen exposes profileUrl, portfolioLinks, and narrative summary', async () => {
  const ctx = makeCtx();
  document.body.replaceChildren(profile(ctx));
  expect(document.body.textContent).toContain('AI Career Summary');
  expect(document.body.textContent).toContain('Product analytics & SQL');
  expect(document.querySelector<HTMLInputElement>('input[data-k="linkedin-profile-url"]')?.value).toBe(
    'https://www.linkedin.com/in/example/',
  );
  expect(document.querySelector<HTMLInputElement>('input[data-k="portfolio-or-github-links-comma-separated"]')?.value).toBe(
    'https://github.com/example',
  );
  const saveIdentity = [...document.querySelectorAll('button')].find(b => b.textContent === 'Save')!;
  saveIdentity.click();
  await vi.waitFor(() =>
    expect(ctx.run).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'workspace',
        action: 'identity',
        identity: expect.objectContaining({
          profileUrl: 'https://www.linkedin.com/in/example/',
          portfolioLinks: ['https://github.com/example'],
        }),
      }),
    ),
  );
});

it('withHint points to chatgpt.com instead of legacy menus, and campaign card re-enables button on failure', async () => {
  document.body.innerHTML = '<main id="app"></main>';
  const { withHint } = await import('../src/ui/core');
  const { renderCampaignCard } = await import('../src/ui/side-panel/campaign-card');
  expect(withHint('Reply cannot be verified.')).toContain('chatgpt.com');
  expect(withHint('Reply cannot be verified.')).not.toContain('Personalise with ChatGPT');

  const campaignView = makeCtx().view;
  campaignView.counts.queued = 2;
  const host = document.createElement('div');
  document.body.append(host);
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: vi.fn(async (req: { action?: string }) =>
        req.action === 'control' ? { ok: false, error: 'Background unavailable' } : { ok: true, view: campaignView },
      ),
    },
  });
  await renderCampaignCard(host, true);
  const btn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Start application queue')!;
  btn.click();
  await vi.waitFor(() => expect(btn.disabled).toBe(false));
  expect(document.body.textContent).toContain('Background unavailable');
});

it('design system primitives support skeletons, Esc modal dismissal, inline field errors, and jobs live search', async () => {
  const sk = pageSkeleton();
  expect(sk.getAttribute('aria-busy')).toBe('true');
  expect(sk.querySelectorAll('.skeleton').length).toBeGreaterThanOrEqual(4);

  const input = document.createElement('input');
  input.className = 'input';
  const wrapped = field('Target role', input);
  document.body.replaceChildren(wrapped);
  setFieldError(input, 'Required field');
  expect(input.classList.contains('is-invalid')).toBe(true);
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(wrapped.querySelector('.field-error')?.textContent).toBe('Required field');
  setFieldError(input);
  expect(input.classList.contains('is-invalid')).toBe(false);
  expect(wrapped.querySelector<HTMLElement>('.field-error')?.hidden).toBe(true);

  const modalPromise = confirmModal({
    title: 'Delete CV',
    description: 'Remove parsed CV text?',
    confirmLabel: 'Delete',
    tone: 'danger',
  });
  expect(document.querySelector('[role="dialog"][aria-modal="true"]')).toBeTruthy();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(await modalPromise).toBe(false);
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  const ctx = makeCtx();
  ctx.workspace!.jobs = [
    {
      id: 'job:1',
      url: 'https://www.linkedin.com/jobs/view/1/',
      company: 'Acme',
      title: 'PM Intern',
      location: 'India',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 88,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'shortlisted',
      rank: 88,
    },
    {
      id: 'job:2',
      url: 'https://www.linkedin.com/jobs/view/2/',
      company: 'Beta',
      title: 'Design Fellow',
      location: 'India',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 79,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'shortlisted',
      rank: 79,
    },
  ];
  document.body.replaceChildren(jobs(ctx));
  const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  search.value = 'Beta';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  const rowsText = document.querySelector('.rows')?.textContent ?? '';
  expect(rowsText).toContain('Design Fellow');
  expect(rowsText).not.toContain('PM Intern');
});

it('FloatingProgressHUD tracks active processing, setup completeness, ready state, and collapse toggle', async () => {
  const ctx = makeCtx();
  const processing = computeHudState({
    route: 'profile',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: 'workspace:processProfileWithChatGPT',
    busyMessage: 'ChatGPT is drafting your structured profile…',
    busyStartedAt: 1000,
    now: 5000,
  })!;
  expect(processing.mode).toBe('processing');
  expect(processing.percent).toBeGreaterThanOrEqual(80);
  expect(processing.etaText).toMatch(/^~\d+s left$/);

  const partial = computeHudState({
    route: 'welcome',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
  })!;
  expect(partial.mode).toBe('completion');
  // The bar names the next step; it does not claim a percentage of setup nobody can check.
  expect(partial.title).toBe('Your CV is not added yet');
  expect(partial.ctaLabel).toBe('Upload CV');

  ctx.workspace!.connections.linkedin = true;
  ctx.workspace!.cv.hasText = true;
  ctx.workspace!.cv.imported = true;
  ctx.workspace!.completeness = { complete: 5, total: 5, missing: [] };
  const missingIdHud = computeHudState({
    route: 'profile',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
  })!;
  expect(missingIdHud.ctaLabel).toBe('Add your full name');
  expect(missingIdHud.targetSelector).toBe('[data-hud-target="identity"]');

  ctx.workspace!.profile.identity.fullName = 'Arpit Singh';
  ctx.workspace!.profile.identity.email = 'a@b.com';
  const ready = computeHudState({
    route: 'profile',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
  })!;
  expect(ready.mode).toBe('ready');
  expect(ready.percent).toBe(100);
  expect(ready.ctaLabel).toBe('Find jobs');

  const host = document.createElement('div');
  const hud = createFloatingHud(host);
  const onJump = vi.fn();
  hud.update(ready, onJump);
  expect(host.textContent).toContain(ready.title);
  expect(host.textContent).not.toContain('%');
  host.querySelector<HTMLButtonElement>('.hud-minimize')!.click();
  await vi.waitFor(() => expect(host.querySelector('.hud-chip-expand')?.getAttribute('aria-expanded')).toBe('false'));
  host.querySelector<HTMLButtonElement>('.hud-chip-expand')!.click();
  const cta = await vi.waitFor(() => {
    const b = [...host.querySelectorAll('button')].find(btn => btn.textContent?.includes('Find jobs'));
    if (!b) throw new Error('waiting for expanded HUD CTA');
    return b;
  });
  cta.click();
  await vi.waitFor(() => expect(onJump).toHaveBeenCalledWith(ready));
});

it('GuidedReviewWorkspace walks through live bridge, Before/After diffs, and 1-click approve flow', async () => {
  resetReviewSession();
  const ctx = makeCtx();
  ctx.workspace!.connections.linkedin = true;
  ctx.workspace!.cv.hasText = true;
  ctx.workspace!.cv.imported = false;
  ctx.workspace!.cvName = 'Arpit_CV.pdf';

  const pre = guidedReviewWorkspace(ctx)!;
  expect(pre.textContent).toContain('Read my CV with AI');
  const readBtn = [...pre.querySelectorAll('button')].find(b => b.textContent === 'Read my CV with AI')!;
  readBtn.click();
  await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith({ kind: 'workspace', action: 'processProfileWithChatGPT' }));

  ctx.busyAction = 'workspace:processProfileWithChatGPT';
  const bridge = guidedReviewWorkspace(ctx, { busyMessage: 'ChatGPT is drafting your structured profile…' })!;
  expect(bridge.textContent).toContain('Preparing your review…');
  expect(bridge.querySelectorAll('.bridge-step').length).toBe(3);

  ctx.busyAction = '';
  ctx.workspace!.aiProfileDraft = {
    schemaVersion: 3,
    identity: { fullName: 'Arpit Singh', email: 'a@b.com', phone: '', city: 'Delhi', state: '', country: 'India', profileUrl: '' },
    education: [
      {
        level: 'Masters',
        institution: 'IMT',
        qualification: 'PGDM',
        field: 'Marketing',
        startDate: '2026-06',
        endDate: '2028-04',
        grade: '8.4',
        gradeScale: '10',
      },
    ],
    employment: [
      {
        employer: 'TBX',
        title: 'Product Intern',
        location: 'Gurugram',
        startDate: '2025-05',
        endDate: '2025-08',
        current: false,
        responsibilities: ['Led onboarding'],
        achievements: ['Grew activation 12%'],
        technologies: ['SQL'],
      },
    ],
    projects: [],
    skills: ['SQL', 'Figma'],
    narrative: { strengths: 'Analytics', careerGoal: 'PM' },
    conflicts: [{ field: 'Location', cvValue: 'Delhi, India', linkedinValue: 'Mumbai', resolution: 'CV preferred' }],
    missingInformation: [],
  };

  const onCheckReady = vi.fn();
  document.body.replaceChildren(guidedReviewWorkspace(ctx, { onCheck: onCheckReady })!);
  expect(document.body.textContent).toContain('Your details are ready to check');
  expect(document.body.textContent).toContain('Your turn');
  const checkReadyBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Check my details')!;
  checkReadyBtn.click();
  await vi.waitFor(() => expect(onCheckReady).toHaveBeenCalledTimes(1));

  document.body.replaceChildren(review(ctx));
  const diffRadios = [...document.querySelectorAll<HTMLInputElement>('fieldset.rv-diff input[type="radio"][name="rv-diff-0"]')];
  expect(diffRadios).toHaveLength(2);
  expect(diffRadios[0]!.checked).toBe(true);
  expect(diffRadios[1]!.checked).toBe(false);
  expect(diffRadios[0]!.closest('label')?.textContent).toContain('Delhi, India');
  expect(diffRadios[1]!.closest('label')?.textContent).toContain('Mumbai');

  diffRadios[1]!.checked = true;
  diffRadios[1]!.dispatchEvent(new Event('change', { bubbles: true }));
  await vi.waitFor(() =>
    expect(ctx.run).toHaveBeenCalledWith({
      kind: 'workspace',
      action: 'saveReviewDraft',
      draft: expect.objectContaining({
        identity: expect.objectContaining({ city: 'Mumbai', country: 'India' }),
      }),
      marks: { removed: [], kept: [], recalled: [] },
    }),
  );

  expect(document.body.textContent).toContain('Nothing is missing');
  expect(document.body.textContent).toContain('Arpit Singh');
  expect(document.body.textContent).toContain('a@b.com');
  const confirmBtn = [...document.querySelectorAll('button')].find(b =>
    /^(Confirm my details|Add (this|these) \d+ to my profile)$/.test(b.textContent ?? ''),
  )!;
  confirmBtn.click();
  await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith(expect.objectContaining({ action: 'confirmProfileReview' })));
  await vi.waitFor(() => expect(ctx.go).toHaveBeenCalledWith('profile'));
  expect(ctx.inform).toHaveBeenCalledWith(expect.stringMatching(/^Added to your profile: /));

  delete ctx.workspace!.aiProfileDraft;
  ctx.workspace!.cv.imported = true;
  ctx.workspace!.profile.identity.fullName = 'Arpit Singh';
  ctx.workspace!.profile.identity.email = 'a@b.com';
  const onCheckConfirmed = vi.fn();
  document.body.replaceChildren(guidedReviewWorkspace(ctx, { onCheck: onCheckConfirmed })!);
  expect(document.body.textContent).toContain('Your details are confirmed');
  expect(document.body.textContent).toContain('Confirmed');
  expect(document.body.textContent).toContain('Arpit Singh');
  const seeDetailsBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'See or change my details')!;
  seeDetailsBtn.click();
  await vi.waitFor(() => expect(onCheckConfirmed).toHaveBeenCalledTimes(1));
  expect(ctx.run).not.toHaveBeenCalledWith({ kind: 'workspace', action: 'reopenProfileReview' });
});

it('progress-store rehydrates chrome.storage.local and SidePanel HUD prioritizes active jobs', async () => {
  await clearAllProgressTasks();
  const backing: Record<string, unknown> = {};
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: backing[key] })),
        set: vi.fn(async (patch: Record<string, unknown>) => Object.assign(backing, patch)),
        remove: vi.fn(async (key: string) => {
          delete backing[key];
        }),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  });

  await publishProgressTask({
    id: 'cv_ai_review',
    status: 'running',
    percent: 62,
    label: 'ChatGPT is analysing your documents…',
    etaSeconds: 18,
    targetRoute: 'profile',
  });
  // Monotonic guard preserves higher %, preventing accidental regression on unordered events.
  await publishProgressTask({
    id: 'cv_ai_review',
    status: 'running',
    percent: 45,
    label: 'ChatGPT is drafting your structured profile…',
  });

  const rehydrated = await readProgressTasks();
  const primary = selectPrimaryProgressTask(rehydrated)!;
  expect(primary.percent).toBeGreaterThanOrEqual(62);

  const ctx = makeCtx();
  const panelState = computePanelHudState({
    network: null,
    campaign: ctx.view,
    persistedTasks: rehydrated,
  })!;
  expect(panelState.mode).toBe('processing');
  expect(panelState.percent).toBeGreaterThanOrEqual(62);

  const host = document.createElement('div');
  const spHud = createSidePanelHud(host);
  spHud.update(panelState, vi.fn());
  expect(host.querySelector('.sp-hud-pct')?.textContent).toBe('62%');
  host.querySelector<HTMLButtonElement>('.sp-hud-min')!.click();
  expect(host.querySelector('.sp-hud-chip')?.textContent).toContain('62%');

  await clearAllProgressTasks();
  expect(Object.keys(await readProgressTasks())).toHaveLength(0);
});

it('overview renders guided Launchpad instead of empty zeros and shows LinkedIn cross-tab handoff when searching', () => {
  const ctx = makeCtx();
  expect(overviewHeader(ctx).status?.textContent).toBe('Ready to start');

  document.body.replaceChildren(overview(ctx));
  expect(document.body.textContent).toContain('You’re all set to find your first roles.');
  expect(document.body.textContent).toContain('Find jobs');
  expect(document.body.textContent).not.toContain('two engines run independently');

  ctx.workspace!.jobSearch = { status: 'finding', cursor: 1, totalTerms: 4, found: 3 };
  document.body.replaceChildren(overview(ctx));
  expect(document.body.textContent).toContain('Searching for jobs in another tab');
  expect(document.body.textContent).toContain('Open LinkedIn');
});

it('referrals, jobs, people and HUD surface company rank breakdowns, pin boosts and urgent Needs you jumps', async () => {
  const ctx = makeCtx();
  ctx.workspace!.jobs = [
    {
      id: 'job:acme',
      company: 'Acme Pvt Ltd',
      title: 'Product Intern',
      location: 'Bengaluru',
      url: 'https://www.linkedin.com/jobs/view/11/',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 92,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'shortlisted',
      rank: 92,
    },
  ];
  ctx.workspace!.contacts = [
    {
      id: 'c:1',
      name: 'Neha Rao',
      company: 'Acme',
      role: 'Talent Partner',
      relationship: 'alumni',
      category: 'recruiter',
      confidence: 0.9,
      channel: 'email',
      email: 'neha@acme.com',
      emailConfidence: 'verified',
      profileUrl: 'https://linkedin.com/in/neha',
    },
  ];

  document.body.replaceChildren(referrals(ctx));
  expect(document.body.textContent).toContain('Company order');
  expect(document.body.textContent).toContain('Role fit 92/100');
  const pinRefBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Pin company')!;
  pinRefBtn.click();
  await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith({ kind: 'campaign', action: 'pinCompany', company: 'Acme', pinned: true }));

  ctx.view.campaign!.referral.pinnedCompanies = ['acme'];
  document.body.replaceChildren(jobs(ctx));
  const jobSearchInput = document.querySelector<HTMLInputElement>('input[type="search"]');
  if (jobSearchInput && jobSearchInput.value) {
    jobSearchInput.value = '';
    jobSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
  }
  expect(document.body.textContent).toContain('Pinned');

  document.body.replaceChildren(people(ctx));
  expect(document.body.textContent).toContain('Unpin');

  ctx.view.inboxCounts = { open: 1, urgent: 1, facts: 0, reviews: 0, blocked: 1 };
  ctx.view.inbox = [
    {
      id: 'exc:sec',
      kind: 'security',
      kindLabel: 'Security check',
      prompt: 'Complete verification challenge on the open tab.',
      resolution: 'open-tab',
      affected: [{ applicationId: 'app:9', company: 'Acme', title: 'Product Intern' }],
      createdAt: Date.now(),
    },
  ];
  const hudState = computeHudState({
    route: 'overview',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
  })!;
  expect(hudState.mode).toBe('error');
  expect(hudState.ctaLabel).toBe('Answer now');
  expect(hudState.targetRoute).toBe('needs-you');

  ctx.workspace!.jobSearch = { status: 'choosing', cursor: 2, totalTerms: 2, found: 1, undecided: 1, unseen: true };
  document.body.replaceChildren(needsYou(ctx));
  expect(document.body.textContent).toContain('Referral Scout never solves security checks');
  expect(document.body.textContent).toContain('Your search found 1 jobs. Best matches are at the top.');
  expect([...document.querySelectorAll('button')].find(b => b.textContent === 'Skip')).toBeTruthy();
});

it('resolveMacroJourney transitions cleanly across all 6 stages and GuidedReview supports conflict-free fast path', async () => {
  const s1 = resolveMacroJourney({
    route: 'welcome',
    linkedinConnected: false,
    cvHasText: false,
    cvImported: false,
    hasAiDraft: false,
    pendingConflictsCount: 0,
    missingRequiredIdentity: null,
    hasCampaign: false,
    jobsCount: 0,
    shortlistedCount: 0,
    queuedCount: 0,
    submittedCount: 0,
    inboxOpen: 0,
    inboxUrgent: 0,
    peopleCount: 0,
  });
  expect(s1.stage).toBe(1);
  expect(s1.ctaLabel).toBe('Connect LinkedIn');

  const s3 = resolveMacroJourney({
    route: 'profile',
    linkedinConnected: true,
    cvHasText: true,
    cvImported: true,
    hasAiDraft: false,
    pendingConflictsCount: 0,
    missingRequiredIdentity: null,
    hasCampaign: false,
    jobsCount: 0,
    shortlistedCount: 0,
    queuedCount: 0,
    submittedCount: 0,
    inboxOpen: 0,
    inboxUrgent: 0,
    peopleCount: 0,
  });
  expect(s3.stage).toBe(3);
  expect(s3.ctaLabel).toBe('Set your search goal');

  const s6 = resolveMacroJourney({
    route: 'applications',
    linkedinConnected: true,
    cvHasText: true,
    cvImported: true,
    hasAiDraft: false,
    pendingConflictsCount: 0,
    missingRequiredIdentity: null,
    hasCampaign: true,
    jobsCount: 4,
    shortlistedCount: 2,
    queuedCount: 2,
    submittedCount: 1,
    inboxOpen: 0,
    inboxUrgent: 0,
    peopleCount: 3,
  });
  expect(s6.stage).toBe(6);
  expect(s6.ctaLabel).toBe('Open referrals');

  resetReviewSession();
  const ctx = makeCtx();
  ctx.workspace!.connections.linkedin = true;
  ctx.workspace!.cv.hasText = true;
  ctx.workspace!.aiProfileDraft = {
    schemaVersion: 3,
    identity: { fullName: 'Arpit Singh', email: 'a@b.com', phone: '', city: 'Delhi', state: '', country: 'India', profileUrl: '' },
    education: [],
    employment: [],
    projects: [],
    skills: ['SQL'],
    narrative: { strengths: 'Product analytics', careerGoal: 'PM' },
    conflicts: [],
    missingInformation: ['Expected CTC'],
    structuredMissing: [
      {
        id: 'gap:ctc',
        rawText: 'Expected CTC',
        shortLabel: 'Expected Compensation / Stipend',
        helperQuestion: 'Add expected CTC or monthly stipend',
        inputPlaceholder: 'e.g., 25000',
        targetSection: 'facts',
        factKey: 'expected_ctc',
        suggestedAction: 'inline-fact',
      },
    ],
  };
  document.body.replaceChildren(guidedReviewWorkspace(ctx)!);
  expect(document.body.textContent).toContain('Your details are ready to check');
  expect(document.body.textContent).toContain('Nothing is missing');

  document.body.replaceChildren(review(ctx));
  expect(document.body.textContent).toContain('Nothing is missing');
  expect(document.querySelectorAll('.rv-diff')).toHaveLength(0);
  expect(document.querySelector('details.review-details')).toBeTruthy();
  const fastBtn = [...document.querySelectorAll('button')].find(b => /Confirm my details|to my profile/.test(b.textContent ?? ''))!;
  fastBtn.click();
  await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith(expect.objectContaining({ action: 'confirmProfileReview' })));
});

it('Answer Bank renders 3-tier layout, Student Smart-Fill preset, 1-click pill presets, and learned answers accordion', async () => {
  const ctx = makeCtx();
  ctx.workspace!.facts = [
    {
      key: 'full_name',
      label: 'Full name',
      section: 'identity',
      value: 'Arpit Singh',
      status: 'verified',
      scope: 'global',
      selfDeclared: false,
      type: 'text',
    },
    {
      key: 'work_authorization',
      label: 'Work authorisation',
      section: 'eligibility',
      value: '',
      status: 'empty',
      scope: 'country',
      selfDeclared: false,
      type: 'choice',
    },
    {
      key: 'notice_period',
      label: 'Notice period',
      section: 'work',
      value: '',
      status: 'empty',
      scope: 'global',
      selfDeclared: false,
      type: 'duration',
    },
    {
      key: 'start_date',
      label: 'Earliest start date',
      section: 'work',
      value: '',
      status: 'empty',
      scope: 'global',
      selfDeclared: false,
      type: 'date',
    },
    {
      key: 'relocate',
      label: 'Willing to relocate',
      section: 'preferences',
      value: '',
      status: 'empty',
      scope: 'job',
      selfDeclared: false,
      type: 'choice',
    },
    {
      key: 'expected_ctc',
      label: 'Expected CTC / stipend',
      section: 'work',
      value: '',
      status: 'empty',
      scope: 'campaign',
      selfDeclared: false,
      type: 'money',
    },
    {
      key: 'current_ctc',
      label: 'Current CTC / salary',
      section: 'work',
      value: '',
      status: 'empty',
      scope: 'global',
      selfDeclared: false,
      type: 'money',
    },
  ];
  ctx.workspace!.learnedAnswers = [{ label: 'how did you hear about us', value: 'LinkedIn' }];

  document.body.replaceChildren(answers(ctx));
  expect(document.body.textContent).toContain('You don’t need to fill everything now.');
  expect(document.body.textContent).toContain('Student');
  expect(document.body.textContent).toContain('how did you hear about us');

  const applyDefaultsBtn = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('Fill the usual student answers'))!;
  applyDefaultsBtn.click();
  await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith({ kind: 'workspace', action: 'applyStudentDefaults' }));

  const immediateChip = [...document.querySelectorAll<HTMLButtonElement>('button.preset-chip')].find(b => b.textContent === 'Immediate')!;
  immediateChip.click();
  await vi.waitFor(() =>
    expect(ctx.run).toHaveBeenCalledWith({ kind: 'workspace', action: 'saveFact', key: 'notice_period', value: 'Immediate' }),
  );

  const forgetBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Forget')!;
  forgetBtn.click();
  await vi.waitFor(() =>
    expect(ctx.run).toHaveBeenCalledWith({ kind: 'workspace', action: 'clearLearnedAnswer', label: 'how did you hear about us' }),
  );
});

it('overview Command Center & jobs company grouping launch Side Panel on LinkedIn in 1 click', async () => {
  const ctx = makeCtx();
  ctx.workspace!.jobs = [
    {
      id: 'job:1',
      url: 'https://www.linkedin.com/jobs/view/101/',
      company: 'Stripe',
      title: 'Product Intern',
      location: 'Remote',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 92,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'shortlisted',
      rank: 92,
    },
    {
      id: 'job:2',
      url: 'https://www.linkedin.com/jobs/view/102/',
      company: 'Figma',
      title: 'Design Intern',
      location: 'Bengaluru',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 78,
      fitAssessed: true,
      tier: 'possible',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'none',
      rank: 78,
    },
  ];
  ctx.view.queue = [
    {
      id: 'app:1',
      jobId: 'job:1',
      url: 'https://www.linkedin.com/jobs/view/101/',
      company: 'Stripe',
      title: 'Product Intern',
      ats: '',
      source: 'LinkedIn Jobs',
      route: 'easy-apply',
      fit: 92,
      state: 'queued',
      stateLabel: 'Queued',
      note: '',
      percent: 10,
      progressLabel: 'Queued',
      updatedAt: Date.now(),
      canRetry: true,
      blocked: 0,
    },
  ];

  const header = overviewHeader(ctx);
  expect(header.actions.some(a => a.textContent === 'Open LinkedIn')).toBe(true);

  document.body.replaceChildren(overview(ctx));
  expect(document.body.textContent).toContain('Shortlisted and target companies');
  expect(document.body.textContent).toContain('#1 · 92/100');
  const launchBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Open LinkedIn')!;
  launchBtn.click();
  await vi.waitFor(() => expect(ctx.openPanel).toHaveBeenCalledWith('https://www.linkedin.com/jobs/'));

  document.body.replaceChildren(jobs(ctx));
  const groups = document.querySelectorAll('.company-group');
  expect(groups.length).toBe(2);
  expect(document.querySelector('.company-group-head .company-monogram')?.textContent).toBe('S');

  const panelBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Open in side panel')!;
  panelBtn.click();
  await vi.waitFor(() => expect(ctx.openPanel).toHaveBeenCalledWith('https://www.linkedin.com/jobs/view/101/'));

  const pinOverflowBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Boost priority (Pin)')!;
  pinOverflowBtn.click();
  await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith({ kind: 'campaign', action: 'pinCompany', company: 'Stripe', pinned: true }));
});

it('FloatingProgressHUD shows silent background tab status and amber Inspect Tab escalation when paused', () => {
  const ctx = makeCtx();
  const runningBg = computeHudState({
    route: 'overview',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
    persistedTasks: {
      cv_ai_review: {
        id: 'cv_ai_review',
        status: 'running',
        percent: 65,
        label: 'Reconciling profile with ChatGPT',
        detail: 'Extracting skills and career summary',
        backgroundTab: true,
        tabId: 42,
        tabUrl: 'https://chatgpt.com/',
        startedAt: Date.now() - 5000,
        updatedAt: Date.now(),
      },
    },
  });
  expect(runningBg?.mode).toBe('processing');
  expect(runningBg?.title).toBe('Reconciling profile with ChatGPT');
  expect(runningBg?.detail).toBe('Extracting skills and career summary');
  expect(runningBg?.percent).toBe(65);
  expect(runningBg?.inspectTabId).toBe(42);

  const intervened = computeHudState({
    route: 'overview',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
    persistedTasks: {
      cv_ai_review: {
        id: 'cv_ai_review',
        status: 'waiting',
        percent: 40,
        label: 'Verify ChatGPT Tab',
        detail: 'ChatGPT is asking you to sign in.',
        ctaLabel: 'Open that tab',
        backgroundTab: true,
        needsIntervention: true,
        tabId: 42,
        tabUrl: 'https://chatgpt.com/',
        startedAt: Date.now() - 8000,
        updatedAt: Date.now(),
      },
    },
  });
  expect(intervened?.tone).toBe('amber');
  expect(intervened?.title).toBe('Needs you: Verify ChatGPT Tab');
  expect(intervened?.ctaLabel).toBe('Open that tab');
  expect(intervened?.inspectTabId).toBe(42);
});

it('resumable Draft review exposes expandable editable sections, filtered merge notes, Finalize CTA, and HUD Draft sync', async () => {
  resetReviewSession();
  const ctx = makeCtx();
  ctx.workspace!.connections.linkedin = true;
  ctx.workspace!.cv = { hasText: true, imported: true };
  ctx.workspace!.profile.identity.fullName = 'Arpit Singh';
  ctx.workspace!.profile.identity.email = 'arpit@imt.ac.in';
  ctx.workspace!.profile.employment = [
    {
      id: 'emp-1',
      employer: 'TBX',
      title: 'Product Intern',
      startDate: '2026-05',
      endDate: '2026-07',
      responsibilities: [],
      achievements: ['Grew conversion 14%'],
      technologies: ['SQL'],
      provenance: { source: 'model', confidence: 0.6, capturedAt: Date.now() },
    },
  ];
  ctx.workspace!.profile.skills = [
    { id: 'sk-1', skill: 'SQL', evidenceRefs: [], provenance: { source: 'model', confidence: 0.6, capturedAt: Date.now() } },
  ];
  ctx.workspace!.reviewMeta = {
    status: 'pending_review',
    draftSavedAt: Date.now(),
    mergeNotes: ['Email & contact details verified from your CV'],
    pendingPrompts: [
      {
        id: 'gap:1',
        rawText: 'The TBX Internship entry does not list metrics.',
        shortLabel: 'TBX · Metrics',
        helperQuestion: 'Add outcomes for TBX (optional)',
        inputPlaceholder: 'e.g., Built APIs (+20% speed)',
        targetSection: 'employment',
        targetHint: 'TBX',
        suggestedAction: 'edit-section',
      },
    ],
  };

  // HUD highlights Pending Review across every screen until approved.
  const draftHud = computeHudState({
    route: 'jobs',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
  });
  expect(draftHud?.title).toBe('Check the details read from your CV');
  expect(draftHud?.ctaLabel).toBe('Check my details');
  expect(draftHud?.targetRoute).toBe('review');

  // Short card on Profile/Setup summarizes what is ready; full review screen exposes sections & Edit buttons.
  const onCheckDraft = vi.fn();
  document.body.replaceChildren(guidedReviewWorkspace(ctx, { onCheck: onCheckDraft })!);
  expect(document.body.textContent).toContain('Your details are ready to check');
  expect(document.body.textContent).toContain('1 role and 1 skill');
  const checkDraftBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Check my details')!;
  checkDraftBtn.click();
  await vi.waitFor(() => expect(onCheckDraft).toHaveBeenCalledTimes(1));

  document.body.replaceChildren(review(ctx));
  expect(document.body.textContent).toContain('Nothing is missing');
  expect(document.body.textContent).toContain('Product Intern, TBX');
  expect(document.querySelector('[data-review-section="employment"]')).toBeTruthy();
  const contactSection = document.querySelector<HTMLElement>('[data-review-section="contact"]')!;
  expect(contactSection).toBeTruthy();

  // Clicking Edit on contact section opens inline editor and saves edited identity cleanly.
  const editContactBtn = [...contactSection.querySelectorAll('button')].find(b => b.textContent === 'Edit')!;
  editContactBtn.click();
  await vi.waitFor(() => expect(ctx.redraw).toHaveBeenCalled());
  document.body.replaceChildren(review(ctx));
  const inlineInput = document.querySelector<HTMLInputElement>('[data-key="review-contact-fullName"]')!;
  expect(inlineInput).toBeTruthy();
  inlineInput.value = 'Arpit Kumar Singh';
  inlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await vi.waitFor(() =>
    expect(ctx.run).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'workspace',
        action: 'identity',
        identity: expect.objectContaining({ fullName: 'Arpit Kumar Singh' }),
      }),
    ),
  );

  document.body.replaceChildren(review(ctx));
  const confirmBtn = [...document.querySelectorAll('button')].find(b =>
    /^(Confirm my details|Add (this|these) \d+ to my profile)$/.test(b.textContent ?? ''),
  )!;
  confirmBtn.click();
  await vi.waitFor(() => expect(ctx.run).toHaveBeenCalledWith(expect.objectContaining({ action: 'confirmProfileReview' })));

  // Confirmed profile card offers "See or change my details" and never sends reopenProfileReview.
  ctx.workspace!.reviewMeta.status = 'approved';
  ctx.workspace!.reviewMeta.pendingPrompts = [];
  const onCheckConfirmed = vi.fn();
  document.body.replaceChildren(guidedReviewWorkspace(ctx, { onCheck: onCheckConfirmed })!);
  expect(document.body.textContent).toContain('Your details are confirmed');
  expect(document.body.textContent).toContain('Confirmed');
  const seeBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'See or change my details')!;
  seeBtn.click();
  await vi.waitFor(() => expect(onCheckConfirmed).toHaveBeenCalledTimes(1));
  expect(ctx.run).not.toHaveBeenCalledWith({ kind: 'workspace', action: 'reopenProfileReview' });
});

it('Cross-surface homing beacon & in-page Shadow DOM Re-Entry Pill sync Side Panel state and active route', async () => {
  await clearActiveMission();
  const mission = await publishActiveMission({
    currentStage: 'job_search',
    activeRoute: 'jobs',
    stageLabel: 'Searching for jobs',
    liveSummary: '12 roles found',
    percent: 45,
    active: true,
    pendingBlockerCount: 0,
    recommendedSurface: 'linkedin_tab',
    activeTabId: 88,
    activeTabUrl: 'https://www.linkedin.com/jobs/',
    isSidePanelOpen: false,
  });
  expect((await readActiveMission()).activeTabId).toBe(88);

  // Wandering onto Settings produces Return to Active Step -> jobs.
  expect(returnToWhereYouBelong(mission, 'settings')).toEqual({
    action: 'navigate-route',
    label: 'Go to Jobs',
    route: 'jobs',
  });

  // Viewing active route while Side Panel is closed prompts 1-click Side Panel on LinkedIn.
  expect(returnToWhereYouBelong(mission, 'jobs')).toMatchObject({
    action: 'summon-linkedin',
    label: 'Open the side panel on LinkedIn',
    tabId: 88,
  });

  const ctx = makeCtx();
  const hudOnSettings = computeHudState({
    route: 'settings',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
    mission,
  });
  expect(hudOnSettings?.ctaLabel).toBe('Go to Jobs');
  expect(hudOnSettings?.targetRoute).toBe('jobs');

  // Verify open-panel/wayfinding state transitions safely in DOM.
  const { renderWayfinding } = await import('../src/content/floating-hud');
  renderWayfinding(mission);
  renderWayfinding({ ...mission, isSidePanelOpen: true });
});

it('Master Interactive Controls Sweep: welcome CV id, settings export/theme, jobs/people external links, and every screen renders interactively', async () => {
  const ctx = makeCtx();
  ctx.workspace!.cv = { hasText: true, imported: false };
  ctx.workspace!.cvName = 'arpit-cv.pdf';
  ctx.workspace!.jobs = [
    {
      id: 'job:10',
      company: 'Razorpay',
      title: 'PM Intern',
      location: 'Bengaluru',
      url: 'https://www.linkedin.com/jobs/view/10/',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 85,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'shortlisted',
      rank: 85,
    },
  ];
  ctx.workspace!.contacts = [
    {
      id: 'contact:1',
      name: 'Neha Rao',
      role: 'PM at Razorpay',
      company: 'Razorpay',
      relationship: 'alumni',
      category: 'hiring-manager',
      confidence: 0.9,
      channel: 'linkedin',
      emailConfidence: 'unverified',
      profileUrl: 'https://www.linkedin.com/in/neha-rao/',
    },
  ];

  // 1. Welcome screen: CV file input keeps #welcome-cv-file id wired to Replace CV label.
  document.body.replaceChildren(welcome(ctx));
  const cvInput = document.getElementById('welcome-cv-file') as HTMLInputElement | null;
  expect(cvInput?.type).toBe('file');
  const replaceLabel = document.querySelector<HTMLLabelElement>('label[for="welcome-cv-file"]');
  expect(replaceLabel).toBeTruthy();

  // 2. Settings: Export backup invokes download + ctx.inform, Open Side Panel, and Save Privacy work cleanly.
  vi.stubGlobal('chrome', {
    runtime: {
      sendMessage: vi.fn().mockResolvedValue({ ok: true, view: { json: '{"version":1}' } }),
    },
  });
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() });
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  document.body.replaceChildren(settings(ctx));
  const exportBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export a backup')!;
  exportBtn.click();
  await vi.waitFor(() => expect(ctx.inform).toHaveBeenCalledWith('Backup downloaded.'));
  anchorClick.mockRestore();

  const openSidePanelBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Open side panel now')!;
  openSidePanelBtn.click();
  await vi.waitFor(() => expect(ctx.openPanel).toHaveBeenCalledTimes(1));

  const privacyBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Save privacy choice')!;
  privacyBtn.click();
  await vi.waitFor(() => expect(ctx.runNetwork).toHaveBeenCalled());

  // 3. Jobs & People: external links route through ctx.openExternal rather than raw window.open.
  document.body.replaceChildren(jobs(ctx));
  const whyBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Why?')!;
  whyBtn.click();
  await vi.waitFor(() => expect(ctx.redraw).toHaveBeenCalled());
  document.body.replaceChildren(jobs(ctx));
  const openPostingBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Open posting')!;
  openPostingBtn.click();
  await vi.waitFor(() => expect(ctx.openExternal).toHaveBeenCalledWith('https://www.linkedin.com/jobs/view/10/'));

  document.body.replaceChildren(people(ctx));
  const contactsTab = [...document.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(b =>
    b.textContent?.startsWith('Contacts'),
  );
  if (contactsTab && contactsTab.getAttribute('aria-selected') !== 'true') {
    contactsTab.click();
    await new Promise(r => setTimeout(r, 10));
    document.body.replaceChildren(people(ctx));
  }
  const peopleSearch = document.querySelector<HTMLInputElement>('input[aria-label="Search people"]');
  if (peopleSearch && peopleSearch.value) {
    peopleSearch.value = '';
    peopleSearch.dispatchEvent(new Event('input', { bubbles: true }));
  }
  expect(document.body.textContent).toContain('Neha Rao');
  const personLink = document.querySelector<HTMLAnchorElement>('a[href="https://www.linkedin.com/in/neha-rao/"]');
  expect(personLink).toBeTruthy();
  expect(personLink?.getAttribute('target')).toBe('_blank');
  expect(personLink?.getAttribute('rel')).toBe('noopener noreferrer');

  // 4. Smoke render all remaining screens without throwing.
  for (const renderScreen of [overview, referrals, applications, needsYou, answers, activity, setup, profile]) {
    document.body.replaceChildren(renderScreen(ctx));
    expect(document.body.childElementCount).toBeGreaterThan(0);
  }
});

it('HUD advances smoothly instead of freezing at 22% and clears stale job_search tasks when choosing', () => {
  const ctx = makeCtx();
  const baseNow = 1_700_000_000_000;
  ctx.workspace!.jobSearch = {
    status: 'finding',
    cursor: 0,
    totalTerms: 0,
    found: 2,
    startedAt: baseNow - 20_000,
  };
  const early = computeHudState({
    route: 'jobs',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
    now: baseNow - 20_000,
  })!;
  const later = computeHudState({
    route: 'jobs',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
    now: baseNow,
  })!;
  expect(early.percent).toBe(8);
  expect(later.percent).toBeGreaterThan(22);

  // Stale persisted job_search running task must not trap HUD once status is choosing.
  ctx.workspace!.jobSearch = { status: 'choosing', cursor: 2, totalTerms: 2, found: 5 };
  const afterFinish = computeHudState({
    route: 'jobs',
    view: ctx.view,
    workspace: ctx.workspace,
    busyAction: '',
    busyMessage: '',
    persistedTasks: {
      job_search: {
        id: 'job_search',
        status: 'running',
        percent: 22,
        label: 'Searching jobs…',
        startedAt: baseNow - 30_000,
        updatedAt: baseNow - 10_000,
      },
    },
    now: baseNow,
  })!;
  expect(afterFinish.mode).not.toBe('processing');
});

it('jobs screen defaults to Strong matches post-scan and removes redundant per-company Queue shortlisted button', () => {
  const ctx = makeCtx();
  ctx.workspace!.jobSearch = { status: 'choosing', cursor: 2, totalTerms: 2, found: 2 };
  ctx.workspace!.jobs = [
    {
      id: 'job:1',
      company: 'Acme',
      title: 'PM Intern',
      location: 'Remote',
      url: 'https://www.linkedin.com/jobs/view/101/',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 92,
      fitAssessed: true,
      tier: 'strong',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'shortlisted',
      rank: 92,
    },
    {
      id: 'job:2',
      company: 'Beta',
      title: 'Ops Intern',
      location: 'Remote',
      url: 'https://www.linkedin.com/jobs/view/102/',
      source: 'LinkedIn Jobs',
      applyType: 'easy-apply',
      fit: 65,
      fitAssessed: true,
      tier: 'possible',
      eligibility: 'eligible',
      freshness: 'fresh',
      evidence: [],
      checks: [],
      rejectionReasons: [],
      preferenceNotes: [],
      judgement: 'none',
      rank: 65,
    },
  ];
  document.body.replaceChildren(jobs(ctx));
  const strongTab = [...document.querySelectorAll('[role="tab"]')].find(t => t.textContent?.startsWith('Strong'));
  expect(strongTab?.getAttribute('aria-selected')).toBe('true');
  const buttons = [...document.querySelectorAll('button')].map(b => b.textContent);
  expect(buttons).not.toContain('Queue shortlisted');
  expect(document.body.textContent).toContain('1 role shortlisted');
});

it('on-page HUD says to refresh the page, not "Extension context invalidated", after the extension is reloaded', async () => {
  const { sendHudAction, STALE } = await import('../src/content/floating-hud');
  // A reloaded extension leaves old pages with a runtime that has no id and throws on every message.
  vi.stubGlobal('chrome', {
    runtime: {
      id: undefined,
      sendMessage: () => {
        throw new Error('Extension context invalidated.');
      },
    },
  });
  expect(await sendHudAction('x')).toEqual({ ok: false, error: STALE });
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext',
      sendMessage: () => Promise.reject(new Error('Extension context invalidated.')),
    },
  });
  expect(await sendHudAction('x')).toEqual({ ok: false, error: STALE });
  expect(STALE).toMatch(/Refresh this page/);
  vi.unstubAllGlobals();
});

it('content floating-hud expands Shadow-DOM Quick-Control Drawer immediately on toggle without blocking on sidePanel.open', async () => {
  const { renderWayfinding, toggleQuickControlDrawer } = await import('../src/content/floating-hud');
  const mission = {
    currentStage: 'job_search',
    activeRoute: 'jobs',
    stageLabel: 'Searching for jobs',
    liveSummary: '18 roles found',
    percent: 54,
    active: true,
    pendingBlockerCount: 0,
    recommendedSurface: 'linkedin_tab' as const,
    activeTabId: 88,
    activeTabUrl: 'https://www.linkedin.com/jobs/',
    isSidePanelOpen: false,
    updatedAt: Date.now(),
  };
  renderWayfinding(mission);
  const host = document.querySelector('referral-scout-hud') as HTMLElement | null;
  expect(host).toBeTruthy();
  expect(host?.dataset.rsDrawerOpen).toBe('false');

  toggleQuickControlDrawer(true);
  expect(host?.dataset.rsDrawerOpen).toBe('true');

  toggleQuickControlDrawer(false);
  expect(host?.dataset.rsDrawerOpen).toBe('false');
});

it('aligns screen titles with nav labels, replaces linear stepper with independent track cards, removes worker jargon, and auto-collapses HUD on input focus', async () => {
  const { overview } = await import('../src/ui/workbench/screens/overview');
  const { applications, applicationsHeader } = await import('../src/ui/workbench/screens/applications');
  const { needsYou, needsYouHeader } = await import('../src/ui/workbench/screens/needs-you');
  const { profileHeader } = await import('../src/ui/workbench/screens/profile');
  const { createFloatingHud } = await import('../src/ui/workbench/components/floating-hud');

  const ctx = makeCtx();
  ctx.view.counts.total = 1;
  expect(applicationsHeader().title).toBe('Applications');
  expect(needsYouHeader(ctx).title).toBe('Needs you');
  expect(profileHeader(ctx).title).toBe('Profile and answers');

  const ov = overview(ctx);
  expect(ov.querySelectorAll('.status-card').length).toBe(3);
  expect(ov.querySelector('.stages')).toBeNull();

  const appEl = applications(ctx);
  expect(appEl.textContent).not.toMatch(/worker slot|Active workers|Claiming eligible jobs/i);

  ctx.view.inbox = [
    {
      id: 'ex-1',
      kind: 'submission-uncertain',
      kindLabel: 'Needs confirmation',
      prompt: 'Did your application to Acme go through?',
      resolution: 'confirm',
      createdAt: 1,
      affected: [{ applicationId: 'a1', company: 'Acme', title: 'PM Intern' }],
    },
  ];
  const nyEl = needsYou(ctx);
  expect(nyEl.querySelector('.inbox-item-head .pill')?.className).toContain('pill-amber');
  expect(nyEl.querySelector('.inbox-item .note-amber')).toBeNull();

  document.body.innerHTML = '<div class="page"><input id="city-input" type="text" /></div><div id="hud-host"></div>';
  const hud = createFloatingHud(document.getElementById('hud-host')!);
  hud.update(
    {
      mode: 'processing',
      percent: 42,
      title: 'Filling application',
      detail: 'Acme · PM Intern',
      ctaLabel: 'View',
      targetRoute: 'overview',
    },
    () => undefined,
  );
  expect(document.querySelector('.floating-hud')?.classList.contains('is-collapsed')).toBe(false);
  document.getElementById('city-input')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(document.querySelector('.floating-hud')?.classList.contains('is-collapsed')).toBe(true);
});

it('shows Memory-Saver pill only under constrained or critical pressure and navigates to Settings', async () => {
  const { memorySaverPill } = await import('../src/ui/workbench/shell');
  const goSettings = vi.fn();
  const base = {
    ceiling: 2,
    capacityBytes: 8 * 1024 * 1024 * 1024,
    availableBytes: 4 * 1024 * 1024 * 1024,
    smoothedBytes: 4 * 1024 * 1024 * 1024,
    sampledAt: 1000,
    source: 'api' as const,
    staggerMultiplier: 1,
    paceMultiplier: 1,
  };
  expect(memorySaverPill({ ...base, tier: 'balanced' }, goSettings)).toBeNull();
  expect(memorySaverPill({ ...base, tier: 'performance' }, goSettings)).toBeNull();
  expect(memorySaverPill({ ...base, tier: 'critical', source: 'unavailable' }, goSettings)).toBeNull();

  const paced = memorySaverPill({ ...base, tier: 'constrained', ceiling: 1 }, goSettings);
  expect(paced?.textContent).toBe('Slowed down to save memory');
  expect(paced?.className).toContain('pill-amber');

  const low = memorySaverPill({ ...base, tier: 'critical', ceiling: 1 }, goSettings);
  expect(low?.textContent).toBe('Slowed down: low memory');
  expect(low?.className).toContain('pill-red');
  low?.click();
  await Promise.resolve();
  expect(goSettings).toHaveBeenCalledTimes(1);
});

it('exposes AI pacing limit and Reset count actions in Settings', async () => {
  const ctx = makeCtx();
  ctx.workspace!.aiTier = 'free';
  ctx.workspace!.aiUsage = { used: 8, allowed: 8, remaining: 0, cooldownActive: true, cooldownMinutes: 170 };
  const el = settings(ctx);
  expect(el.textContent).toContain('Automatic AI questions');
  expect(el.textContent).toContain('cooldown 170 min left');

  const limitInput = el.querySelector<HTMLInputElement>('input[aria-label="Background auto-AI limit"]')!;
  limitInput.value = '25';
  const saveBtn = [...el.querySelectorAll('button')].find(b => b.textContent?.includes('Save limit'))!;
  saveBtn.click();
  await new Promise(r => setTimeout(r, 0));
  expect(ctx.run).toHaveBeenCalledWith({ kind: 'workspace', action: 'setCustomAiLimit', limit: 25 });

  const resetBtn = [...el.querySelectorAll('button')].find(b => b.textContent?.includes('Reset count'))!;
  resetBtn.click();
  await new Promise(r => setTimeout(r, 0));
  expect(ctx.run).toHaveBeenCalledWith({ kind: 'workspace', action: 'resetAiCooldown' });
});

it('exposes CV upload on both Welcome and Profile screens even when LinkedIn is disconnected (offline store reviewer walkthrough)', () => {
  const ctx = makeCtx();
  ctx.workspace!.connections.linkedin = false;
  ctx.workspace!.connections.cv = false;
  ctx.workspace!.cv = { hasText: false, imported: false };

  document.body.replaceChildren(welcome(ctx));
  const welcomeInput = document.getElementById('welcome-cv-file') as HTMLInputElement | null;
  expect(welcomeInput?.type).toBe('file');
  expect(document.querySelector('label[for="welcome-cv-file"]')?.textContent).toContain('Upload CV');

  document.body.replaceChildren(profile(ctx));
  const profileInput = document.getElementById('profile-cv-file') as HTMLInputElement | null;
  expect(profileInput?.type).toBe('file');
  const profileLabels = [...document.querySelectorAll('label[for="profile-cv-file"]')].map(el => el.textContent ?? '');
  expect(profileLabels.length).toBeGreaterThanOrEqual(2);
  expect(profileLabels.some(t => /Upload.*CV/i.test(t))).toBe(true);
});

it('renders job application URL input on Pipeline empty state and dispatches campaign enqueue', async () => {
  const ctx = makeCtx();
  document.body.replaceChildren(applications(ctx));
  const urlInput = document.querySelector<HTMLInputElement>('input[aria-label="Link to the application"]');
  expect(urlInput).toBeTruthy();
  urlInput!.value = 'https://boards.greenhouse.io/acme/jobs/12345';
  const addBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Add to queue');
  expect(addBtn).toBeTruthy();
  addBtn!.click();
  await new Promise(r => setTimeout(r, 0));
  expect(ctx.run).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'campaign',
      action: 'enqueue',
      jobs: [expect.objectContaining({ url: 'https://boards.greenhouse.io/acme/jobs/12345', company: 'boards.greenhouse.io' })],
    }),
  );
});

it('caps error progress below 100% in floating HUD and surfaces active-tab paused state in Needs you inbox', () => {
  const state = computeHudState({
    route: 'overview',
    view: makeCtx().view,
    workspace: null,
    busyAction: '',
    busyMessage: '',
    persistedTasks: {
      linkedin_import: {
        id: 'linkedin_import',
        status: 'error',
        percent: 100,
        label: 'LinkedIn profile import paused',
        detail: 'Sign in required',
        targetRoute: 'profile',
        startedAt: Date.now(),
        updatedAt: Date.now(),
      },
    },
  });
  expect(state?.percent).toBeLessThanOrEqual(85);

  const ctx = makeCtx({
    persistedTasks: {
      apply_autofill: {
        id: 'apply_autofill',
        status: 'waiting',
        percent: 75,
        label: 'Required field needs attention on this step',
        targetRoute: 'overview',
        tabId: 42,
        tabUrl: 'http://127.0.0.1:4100/workday',
        startedAt: Date.now(),
        updatedAt: Date.now(),
      },
    },
  });
  document.body.replaceChildren(needsYou(ctx));
  expect(document.body.textContent).not.toContain('Nothing is waiting on you');
  expect(document.body.textContent).toContain('Required field needs attention on this step');
});

it('side panel HUD shows a waiting choice as a count, never as a made-up percentage; new jobs are not repeated there', () => {
  const network = {
    profile: { url: 'https://www.linkedin.com/in/x/', name: 'X', headline: '', location: '', about: '', rawText: '' },
    targetSet: true,
    contacts: [],
    jobSearch: {
      status: 'choosing',
      cursor: 1,
      startedAt: 1,
      found: [
        { id: '1', url: 'https://www.linkedin.com/jobs/view/1/', title: 'A', company: 'A' },
        { id: 'naukri:2', url: 'https://www.naukri.com/job-listings-2', title: 'B', company: 'B' },
      ],
    },
  } as unknown as Parameters<typeof computePanelHudState>[0]['network'];
  // New jobs are announced on Home's search card and counted on the Jobs tab, not on this bar too.
  expect(computePanelHudState({ network, campaign: null, persistedTasks: {} })).toBeNull();
  const waiting = {
    ...network,
    jobSearch: undefined,
    referralJobs: [1, 2].map(i => ({
      url: `https://www.linkedin.com/jobs/view/${i}/`,
      title: 'A',
      company: 'A',
      location: '',
      mode: 'referral',
      addedAt: 1,
      cursor: 0,
      found: 0,
      waiting: true,
    })),
  } as unknown as typeof network;
  const state = computePanelHudState({ network: waiting, campaign: null, persistedTasks: {} })!;
  expect(state).toMatchObject({ count: 2, title: '2 search questions', action: { kind: 'tab-home-turn' } });
  const host = document.createElement('div');
  createSidePanelHud(host).update(state, vi.fn());
  expect(host.querySelector('.sp-hud-count')?.textContent).toBe('2');
  expect(host.querySelector('.sp-hud-pct')).toBeNull();
  expect(host.querySelector('.sp-hud-bar')).toBeNull();
  expect(host.textContent).not.toMatch(/%/);
});

it('each Referrals card names one next step', async () => {
  const { nextStep } = await import('../src/ui/next-step');
  expect(nextStep({}, [{ state: 'review' }], '')).toMatch(/approve 1 note/);
  expect(nextStep({}, [], '')).toMatch(/being found/);
  expect(nextStep({ finishedAt: 1 }, [{ state: 'connected' }], '')).toMatch(/Apply now/);
  expect(nextStep({ finishedAt: 1 }, [{ state: 'pending' }], 'applied')).toBe('Waiting for 1 person to accept.');
  expect(nextStep({ finishedAt: 1 }, [], '')).toMatch(/apply directly/);
});
