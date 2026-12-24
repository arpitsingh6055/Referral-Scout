/**
 * The workbench shell: responsive sidebar rail, mobile slide-over drawer, breadcrumb header,
 * skeleton boot loader, unified action runner, and live background synchronization.
 */

import './tokens.css';
import './app.css';
import { remember, screenChanged, settle, showScreen, slideMark } from '../motion';
import { createToaster } from '../toast';
import * as api from './api';
import { send, sendNetwork, sendWorkspace, view, workspace, type CampaignView, type Request, type WorkspaceView } from './api';
import { describeTier, snapshot, type GovernorSnapshot } from '../../background/memory-governor';
import { isProfileApproved, isProfilePendingReview } from '../../shared/domain/profile';
import type { NetworkRequest } from '../../shared/network';
import { aiSwitchControl, askAiSiteAccess } from '../ai-switch';
import {
  button,
  div,
  el,
  icon,
  pageSkeleton,
  preserveViewportState,
  restoreForm,
  shouldSkipRenderWhileEditing,
  snapshotForm,
  text,
} from './dom';
import { computeHudState, createFloatingHud, type HudState } from './components/floating-hud';
import {
  clearProgressTask,
  getCachedActiveMission,
  getCachedProgressTasks,
  publishProgressTask,
  readActiveMission,
  readProgressTasks,
  returnToWhereYouBelong,
  subscribeActiveMission,
  subscribeProgressTasks,
  type ActiveMissionState,
  type ProcessId,
  type ProgressTask,
} from '../../shared/progress-store';
import { overview, overviewHeader } from './screens/overview';
import { applications, applicationsHeader } from './screens/applications';
import { needsYou, needsYouHeader } from './screens/needs-you';
import { referrals, referralsHeader } from './screens/referrals';
import { activity, activityHeader } from './screens/activity';
import { setup, setupHeader } from './screens/setup';
import { jobs, jobsHeader } from './screens/jobs';
import { people, peopleHeader } from './screens/people';
import { profile, profileHeader } from './screens/profile';
import { resetReviewSession, review, reviewHeader, reviewOrigin } from './screens/review';
import { answers, answersHeader } from './screens/answers';
import { settings, settingsHeader } from './screens/settings';
import { welcome, welcomeHeader } from './screens/welcome';
import { journeyHome, journeyHomeHeader } from './screens/journey-home';
import { SELECTED_JOB_KEY } from '../../shared/journey';
import type { JourneyView } from '../../background/journey-actions';

export type Theme = 'system' | 'light' | 'dark';
const THEME_KEY = 'rs-theme';

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private windows can refuse storage.
  }
}

export function currentTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // Fall through to system default.
  }
  return 'system';
}

export type Route =
  | 'overview'
  | 'applications'
  | 'referrals'
  | 'jobs'
  | 'people'
  | 'activity'
  | 'needs-you'
  | 'profile'
  | 'answers'
  | 'setup'
  | 'settings'
  | 'review'
  | 'welcome';

export interface Ctx {
  view: CampaignView;
  workspace: WorkspaceView | null;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Resolves to false when it did not go through; the reason is already on screen. */
  run: (request: Request) => Promise<boolean | void>;
  runNetwork: (request: NetworkRequest) => Promise<void>;
  openExternal: (url: string) => void;
  inform: (message: string) => void;
  go: (route: Route) => void;
  openPanel: (url?: string) => void;
  redraw: () => void;
  refresh: () => Promise<void>;
  fail: (message: string) => void;
  busyAction: string;
  busyMessage?: string;
  cvLiveMessage?: string;
  aiError?: string;
  persistedTasks?: Partial<Record<ProcessId, ProgressTask>>;
}

const EXTRA_ROUTES: Route[] = ['welcome', 'review', 'referrals', 'activity', 'answers', 'setup'];

const NAV: { route: Route; label: string; icon: string; section: 'Workspace' | 'Candidate' | 'System' }[] = [
  { route: 'overview', label: 'Home', icon: 'home', section: 'Workspace' },
  { route: 'jobs', label: 'Jobs', icon: 'briefcase', section: 'Workspace' },
  { route: 'people', label: 'People', icon: 'people', section: 'Workspace' },
  { route: 'applications', label: 'Applications', icon: 'list', section: 'Workspace' },
  { route: 'needs-you', label: 'Needs you', icon: 'bell', section: 'Workspace' },
  { route: 'profile', label: 'Profile and answers', icon: 'person', section: 'Candidate' },
  { route: 'settings', label: 'Settings', icon: 'gear', section: 'System' },
];

let current: Route = 'overview';
/** Every job as one journey (shared/journey), read from the same records the side panel uses. */
let journeyData: JourneyView | null = null;
async function loadJourney(): Promise<JourneyView | null> {
  const reply = (await chrome.runtime.sendMessage({ kind: 'journey', action: 'view' }).catch(() => undefined)) as
    { ok?: boolean; data?: JourneyView } | undefined;
  if (reply?.ok && reply.data) journeyData = reply.data;
  return journeyData;
}
let state: CampaignView | null = null;
let shop: WorkspaceView | null = null;
let error = '';
let note = '';
let busyAction = '';
let busyMessage = '';
let busyStartedAt = 0;
let aiError = '';
let cvProgress = { active: false, percent: 0, label: '', startedAt: 0 };
let persistedTasks: Partial<Record<ProcessId, ProgressTask>> = getCachedProgressTasks();
let cachedMission: ActiveMissionState = getCachedActiveMission();
let drawn = '';
let deferred: { view: CampaignView; workspace: WorkspaceView | null } | null = null;
let lastSyncFloatingHud: (() => void) | null = null;
let mobileDrawerOpen = false;
let cachedWindowId: number | undefined;
let cachedLinkedInTabId: number | undefined;
let fallbackPopoverEl: HTMLElement | null = null;

function primeSurfaceCache(): void {
  try {
    const c = (globalThis as { chrome?: typeof chrome }).chrome;
    void c?.windows
      ?.getCurrent?.()
      ?.then?.(w => {
        if (w?.id !== undefined) cachedWindowId = w.id;
      })
      ?.catch?.(() => undefined);
    void c?.tabs
      ?.query?.({ url: ['https://www.linkedin.com/*', 'https://linkedin.com/*'] })
      ?.then?.(tabs => {
        const hit = tabs.find(t => t.id !== undefined);
        if (hit?.id !== undefined) cachedLinkedInTabId = hit.id;
      })
      ?.catch?.(() => undefined);
    c?.tabs?.onUpdated?.addListener?.((tabId, _info, tab) => {
      if (tab.url && /^https:\/\/(www\.)?linkedin\.com\//i.test(tab.url)) {
        cachedLinkedInTabId = tabId;
      }
    });
    c?.tabs?.onRemoved?.addListener?.(tabId => {
      if (cachedLinkedInTabId === tabId) cachedLinkedInTabId = undefined;
    });
  } catch {
    // Ignore outside extension runtime.
  }
}

primeSurfaceCache();

function showSidePanelFallbackPopover(url?: string): void {
  fallbackPopoverEl?.remove();
  const targetUrl = url || 'https://www.linkedin.com/jobs/';
  const pop = el('div', {
    class: 'sidepanel-fallback-popover',
    role: 'alertdialog',
    'aria-label': 'Side panel could not open',
  });
  const closeBtn = button('×', 'btn btn-ghost btn-sm', () => {
    pop.remove();
    if (fallbackPopoverEl === pop) fallbackPopoverEl = null;
  });
  closeBtn.setAttribute('aria-label', 'Dismiss notice');
  const focusBtn = button('Go to the LinkedIn tab', 'btn btn-sm btn-primary', () => {
    void chrome.runtime
      ?.sendMessage?.({ kind: 'surface', action: 'focus-linkedin-tab', url: targetUrl, tabId: cachedLinkedInTabId })
      ?.catch?.(() => undefined);
    pop.remove();
    if (fallbackPopoverEl === pop) fallbackPopoverEl = null;
  });
  pop.append(
    div('sidepanel-fallback-head', [text('strong', '', 'Open the side panel from the toolbar'), closeBtn]),
    text(
      'p',
      'sidepanel-fallback-body',
      'The browser did not let this page open it. Click the Referral Scout icon in the toolbar; pinning it keeps it in view.',
    ),
    div('sidepanel-fallback-actions', [focusBtn]),
  );
  document.body.append(pop);
  fallbackPopoverEl = pop;
}

/**
 * Invokes `chrome.sidePanel.open()` synchronously on line 1 of a user click handler (zero `await` before it)
 * so Chromium and Microsoft Edge preserve the userGesture token, then focuses the LinkedIn tab.
 */
function summonSidePanelWithGesture(url?: string): void {
  const c = (globalThis as { chrome?: typeof chrome }).chrome;
  const sidePanel = c?.sidePanel;
  const targetWinId = cachedWindowId ?? c?.windows?.WINDOW_ID_CURRENT;

  if (sidePanel?.open && targetWinId !== undefined) {
    try {
      void sidePanel.setOptions?.({ path: 'sidepanel.html', enabled: true })?.catch?.(() => undefined);
      const openPromise = sidePanel.open({ windowId: targetWinId });
      if (url) {
        void c?.runtime
          ?.sendMessage?.({ kind: 'surface', action: 'focus-linkedin-tab', url, tabId: cachedLinkedInTabId })
          ?.catch?.(() => undefined);
      }
      void Promise.resolve(openPromise).catch(() => {
        showSidePanelFallbackPopover(url);
      });
      return;
    } catch {
      showSidePanelFallbackPopover(url);
      return;
    }
  }

  void c?.runtime
    ?.sendMessage?.(url ? { kind: 'surface', action: 'open-linkedin-panel', url } : { kind: 'surface', action: 'open-panel' })
    ?.then?.((res: unknown) => {
      const reply = res as { opened?: boolean } | undefined;
      if (reply && reply.opened === false) {
        showSidePanelFallbackPopover(url);
      }
    })
    ?.catch?.(() => {
      showSidePanelFallbackPopover(url);
    });
}

const root = document.getElementById('app')!;
const floatingToasts = createToaster(document.body);
const floatingHud = createFloatingHud(document.body);

const resetToWelcome = (push = false): void => {
  try {
    localStorage.clear();
  } catch {
    // Ignore storage restrictions.
  }
  persistedTasks = {};
  cachedMission = getCachedActiveMission();
  resetReviewSession();
  current = 'welcome';
  mobileDrawerOpen = false;
  if (push) history.pushState({ route: 'welcome' }, '', '#welcome');
  else history.replaceState({ route: 'welcome' }, '', '#welcome');
  window.scrollTo({ top: 0 });
};

function rail(ctx: Ctx): { aside: HTMLElement; backdrop: HTMLElement } {
  const nav = el('nav', { class: 'nav', 'aria-label': 'Sections' });
  const items = ctx.view.campaign
    ? NAV
    : [
        { route: 'welcome' as const, label: 'Get started', icon: 'check', section: 'Workspace' as const },
        { route: 'profile' as const, label: 'Profile and answers', icon: 'person', section: 'Candidate' as const },
        { route: 'setup' as const, label: 'Campaign', icon: 'target', section: 'System' as const },
        { route: 'settings' as const, label: 'Settings', icon: 'gear', section: 'System' as const },
      ];

  let lastSection = '';
  for (const item of items) {
    if (ctx.view.campaign && item.section !== lastSection) {
      lastSection = item.section;
      nav.append(text('div', 'nav-section', item.section));
    }
    const b = button(
      item.label,
      'nav-item',
      () => {
        mobileDrawerOpen = false;
        ctx.go(item.route);
      },
      { 'data-allow-during-action': true },
    );
    b.prepend(icon(item.icon, 17));
    const place = current !== 'review' ? current : ctx.view.campaign ? 'profile' : 'welcome';
    if (place === item.route) b.setAttribute('aria-current', 'page');
    if (item.route === 'needs-you' && ctx.view.inboxCounts.open)
      b.append(el('span', { class: 'nav-badge' }, [String(ctx.view.inboxCounts.open)]));
    if (item.route === 'profile' && isProfilePendingReview(ctx.workspace?.reviewMeta?.status))
      b.append(el('span', { class: 'nav-badge nav-badge-draft' }, ['Check']));
    else if (item.route === 'profile' && isProfileApproved(ctx.workspace?.reviewMeta?.status))
      b.append(el('span', { class: 'nav-badge nav-badge-ready', 'aria-label': 'Confirmed' }, ['✓']));
    nav.append(b);
  }

  const c = ctx.view.campaign;
  const running = c?.status === 'running' || c?.status === 'stopping';
  const done = ctx.view.counts.total ? Math.round((ctx.view.counts.submitted / ctx.view.counts.total) * 100) : 0;

  const themes: [Theme, string][] = [
    ['system', 'Auto'],
    ['light', 'Light'],
    ['dark', 'Dark'],
  ];
  const themeRow = div('rail-theme');
  themeRow.setAttribute('role', 'group');
  themeRow.setAttribute('aria-label', 'Appearance');
  for (const [value, label] of themes) {
    const b = button(label, 'rail-theme-btn', () => ctx.setTheme(value), { 'data-allow-during-action': true });
    if (ctx.theme === value) b.setAttribute('aria-pressed', 'true');
    themeRow.append(b);
  }

  // Which AI answers, on every page of the dashboard: one tap, not a trip into Settings.
  const aiRow = div('rail-ai', [
    text('div', 'rail-ai-label', 'AI'),
    aiSwitchControl(
      ctx.workspace?.aiService ?? 'chatgpt',
      service => {
        void askAiSiteAccess(service).then(refused =>
          refused ? ctx.fail(refused) : ctx.run({ kind: 'workspace', action: 'setAiService', service }),
        );
      },
      { group: 'rail-theme', button: 'rail-theme-btn' },
    ),
  ]);
  for (const b of aiRow.querySelectorAll('button')) b.setAttribute('data-allow-during-action', 'true');

  const closeBtn = button(
    '',
    'btn btn-ghost btn-sm btn-icon rail-close',
    () => {
      mobileDrawerOpen = false;
      render(true);
    },
    { 'aria-label': 'Close navigation menu', 'data-allow-during-action': true },
  );
  closeBtn.replaceChildren(icon('close', 17));

  const railTask = Object.values(ctx.persistedTasks ?? {}).find(
    t => t && (t.status === 'running' || t.status === 'waiting' || t.status === 'error'),
  );
  const taskRunning = running || railTask?.status === 'running' || cachedMission.active;
  const taskWaiting = ctx.view.inboxCounts.open > 0 || railTask?.status === 'waiting';
  const taskPaused = c?.status === 'paused' || railTask?.status === 'error';

  const aside = el('aside', { class: mobileDrawerOpen ? 'rail is-open' : 'rail' }, [
    div('rail-top', [div('brand', [div('brand-mark', ['RS']), div('', [text('div', 'brand-name', 'Referral Scout'), null])]), closeBtn]),
    nav,
    c
      ? div(taskRunning ? 'rail-foot is-running' : 'rail-foot', [
          div('rail-foot-label', [
            el('span', {
              class: taskRunning ? 'dot dot-running' : taskWaiting ? 'dot dot-attention' : taskPaused ? 'dot dot-paused' : 'dot dot-ready',
            }),
            taskRunning
              ? 'Working now'
              : taskWaiting
                ? 'Needs you'
                : taskPaused
                  ? 'Paused'
                  : c.status === 'completed'
                    ? 'Completed'
                    : 'Ready to start',
          ]),
          text('div', 'rail-foot-name', c.name),
          text(
            'div',
            'rail-foot-meta',
            // `employmentType` is stored as 'any' when the person did not narrow it; the raw enum meant nothing
            // on screen, so that case is left out rather than printed.
            [
              c.location,
              c.employmentType === 'any' ? '' : c.employmentType,
              `${c.sources.length} source${c.sources.length === 1 ? '' : 's'}`,
            ]
              .filter(Boolean)
              .join(' · '),
          ),
          // A bar sitting at 0% with no label says nothing the card does not already say, and reads as broken.
          // It appears once there is something to show, and then says what it is measuring.
          ...(done > 0
            ? [
                el(
                  'div',
                  {
                    class: 'rail-bar',
                    role: 'progressbar',
                    'aria-valuenow': String(done),
                    'aria-valuemin': '0',
                    'aria-valuemax': '100',
                    'aria-label': `${done}% of this campaign's applications submitted`,
                  },
                  [el('span', { style: `width:${done}%` })],
                ),
              ]
            : []),
        ])
      : div('rail-foot', [
          text('div', 'rail-foot-label', 'Setup in progress'),
          text(
            'div',
            'rail-foot-meta',
            ctx.workspace?.connections.linkedin ? `Signed in: ${ctx.workspace.linkedinProfileName || 'LinkedIn'}` : 'Ready when you are.',
          ),
        ]),
    aiRow,
    themeRow,
  ]);

  const backdrop = div(mobileDrawerOpen ? 'rail-backdrop is-open' : 'rail-backdrop');
  backdrop.addEventListener('click', () => {
    mobileDrawerOpen = false;
    render(true);
  });

  return { aside, backdrop };
}

interface Header {
  title: string;
  sub: string;
  status?: HTMLElement;
  actions?: HTMLElement[];
}

function screenFor(ctx: Ctx): { header: Header; body: HTMLElement } {
  switch (current) {
    case 'applications':
      return { header: applicationsHeader(), body: applications(ctx) };
    case 'needs-you':
      return { header: needsYouHeader(ctx), body: needsYou(ctx) };
    case 'referrals':
      return { header: referralsHeader(ctx), body: referrals(ctx) };
    case 'activity':
      return { header: activityHeader(ctx), body: activity(ctx) };
    case 'setup':
      return { header: setupHeader(), body: setup(ctx) };
    case 'jobs':
      return { header: jobsHeader(ctx), body: jobs(ctx) };
    case 'people':
      return { header: peopleHeader(ctx), body: people(ctx) };
    case 'profile':
      return { header: profileHeader(ctx), body: profile(ctx) };
    case 'answers':
      return { header: answersHeader(ctx), body: answers(ctx) };
    case 'settings':
      return { header: settingsHeader(), body: settings(ctx) };
    case 'review':
      return { header: reviewHeader(ctx), body: review(ctx) };
    case 'welcome':
      return { header: welcomeHeader(), body: welcome(ctx) };
    default: {
      if (!ctx.view.campaign) return { header: overviewHeader(ctx), body: overview(ctx) };
      // Home leads with the person's jobs. The campaign's own numbers are still here, one click down.
      const more = el('details', { class: 'card jh-campaign' }, [el('summary', {}, ['Campaign details and automation']), overview(ctx)]);
      return { header: journeyHomeHeader(ctx), body: div('stack', [journeyHome(ctx, journeyData), more]) };
    }
  }
}

const signature = (): string =>
  JSON.stringify([
    current,
    error,
    note,
    busyAction,
    busyMessage,
    aiError,
    cvProgress.active,
    cvProgress.label,
    mobileDrawerOpen,
    state,
    shop,
    journeyData,
  ]);

function actionProgress(action: string): string {
  const labels: Record<string, string> = {
    save: 'Saving your campaign preferences…',
    create: 'Creating your campaign…',
    update: 'Updating your campaign…',
    rules: 'Saving your automation rules…',
    preferences: 'Saving your preferences…',
    eligibility: 'Saving your eligibility details…',
    identity: 'Saving your identity and contact details…',
    education: 'Saving education record…',
    employment: 'Saving work experience and re-checking jobs…',
    project: 'Saving project and re-checking jobs…',
    skills: 'Saving skills and re-checking jobs…',
    removeRecord: 'Removing record and re-checking jobs…',
    saveFact: 'Saving answer to your profile…',
    applyStudentDefaults: 'Filling the usual student answers…',
    clearFact: 'Clearing answer from your saved answers…',
    clearLearnedAnswer: 'Removing learned answer…',
    pinCompany: 'Updating company priority…',
    judgeJob: 'Updating your job shortlist decision…',
    requalify: 'Re-checking discovered jobs against your profile…',
    enqueueShortlisted: 'Adding shortlisted jobs to your application queue…',
    suppressContact: 'Marking contact as do-not-contact…',
    surface: 'Updating default toolbar surface…',
    testAi: 'Checking your AI connection…',
    setAiService: 'Switching the AI service…',
    testApi: 'Testing your API key…',
    saveApi: 'Saving your API key…',
    clearApi: 'Removing your API key…',
    deleteCv: 'Deleting your CV from this device…',
    processProfileWithChatGPT: 'Asking ChatGPT to read your CV and LinkedIn… Nothing goes into your profile until you confirm.',
    saveReviewDraft: 'Saving your change…',
    confirmProfileReview: 'Saving your confirmed details…',
    start: 'Starting the application queue…',
    control: 'Updating application queue state…',
    enqueue: 'Adding job to the application queue…',
    retry: 'Putting application back in the queue…',
    skip: 'Skipping application…',
    confirm: 'Recording your submission confirmation…',
    resolve: 'Saving your answer and resuming affected applications…',
    findJobs: 'Starting LinkedIn Jobs search and preparing related role titles…',
    finishJobSearch: 'Finishing the current search and preparing the jobs for review…',
    pause: 'Pausing the workflow…',
    clear: 'Deleting all local data from this device…',
  };
  return labels[action] ?? 'Working…';
}

let memorySnap: GovernorSnapshot | null = null;
let memoryCheckedAt = 0;

function memoryPressureKey(snap: GovernorSnapshot | null): string {
  if (!snap || snap.source === 'unavailable') return '';
  return snap.tier === 'critical' || snap.tier === 'constrained' ? `${snap.tier}:${snap.ceiling}` : '';
}

/**
 * Renders a compact Memory-Saver status pill in the header when background throttling (`constrained` or `critical`)
 * is active, linking to Settings so slower pacing feels intentional rather than stalled.
 */
export function memorySaverPill(snap: GovernorSnapshot | null, onClick: () => void): HTMLElement | null {
  if (!snap || snap.source === 'unavailable') return null;
  if (snap.tier !== 'critical' && snap.tier !== 'constrained') return null;
  const label = snap.tier === 'critical' ? 'Slowed down: low memory' : 'Slowed down to save memory';
  const tone = snap.tier === 'critical' ? 'pill pill-red' : 'pill pill-amber';
  return button(label, tone, onClick, {
    title: `${describeTier(snap)} Click to view memory details in Settings.`,
    'aria-label': `${label}. Click to open Settings.`,
    'data-allow-during-action': true,
  });
}

function syncMemorySnap(): void {
  // Nothing to show while the tab is in the background, and this is a feature whose whole point is not paying
  // for work nobody asked for.
  if (document.visibilityState !== 'visible') return;
  const now = Date.now();
  if (now - memoryCheckedAt < 10_000) return;
  memoryCheckedAt = now;
  void snapshot()
    .then(next => {
      const prevKey = memoryPressureKey(memorySnap);
      const nextKey = memoryPressureKey(next);
      memorySnap = next;
      if (prevKey !== nextKey && !shouldSkipRenderWhileEditing(root)) render(true);
    })
    .catch(() => undefined);
}

/** The screen on the page now, to tell a change of screen from a redraw. */
let onPage: Route | '' = '';

function render(force = false): void {
  if (!state) return;
  syncMemorySnap();
  const next = signature();
  if (!force && next === drawn) return;
  drawn = next;

  const snap = snapshotForm(root);
  const ctx: Ctx = {
    view: state,
    workspace: shop,
    theme: currentTheme(),
    setTheme: theme => {
      applyTheme(theme);
      floatingToasts.show('info', `Theme: ${theme === 'system' ? 'Auto' : theme === 'light' ? 'Light' : 'Dark'}`);
      render(true);
    },
    run: async request => {
      const isPriorityClear = request.kind === 'workspace' && request.action === 'clear';
      if (busyAction && !isPriorityClear) {
        floatingToasts.show('info', 'Another task is still finishing.');
        return false;
      }
      let worked = true;
      busyAction = `${request.kind}:${request.action}`;
      busyMessage = actionProgress(request.action);
      busyStartedAt = Date.now();
      if (request.action === 'processProfileWithChatGPT') aiError = '';
      note = '';
      error = '';
      render(true);
      try {
        if (request.kind === 'workspace') {
          shop = await sendWorkspace(request);
          note = api.lastMessage;
        } else state = await send(request);
        if (isPriorityClear) {
          resetToWelcome(true);
          floatingToasts.show('success', 'All local data deleted.');
          try {
            state = await view();
            shop = await workspace().catch(() => shop);
          } catch {
            // Keep cleared empty state.
          }
        } else {
          const [a, b] = await Promise.all([view(), workspace().catch(() => shop)]);
          state = a;
          shop = b;
        }
        if (request.action === 'processProfileWithChatGPT') aiError = '';
        error = '';
      } catch (e) {
        worked = false;
        error = e instanceof Error ? e.message : 'Something went wrong.';
        if (request.action === 'processProfileWithChatGPT') aiError = error;
      } finally {
        busyAction = '';
        busyMessage = '';
        busyStartedAt = 0;
      }
      render(true);
      return worked;
    },
    runNetwork: async request => {
      const isLightweightPref = request.action === 'consent' || request.action === 'revokeConsent';
      if (busyAction && !isLightweightPref) {
        floatingToasts.show('info', 'Another task is still finishing.');
        return;
      }
      if (!isLightweightPref) {
        busyAction = `network:${request.action}`;
        busyStartedAt = Date.now();
        busyMessage =
          request.action === 'import'
            ? 'Reading your LinkedIn profile… Keep this dashboard open. Referral Scout is saving it as source evidence; ChatGPT will reconcile it with your CV before anything enters Profile and answers.'
            : actionProgress(request.action);
        note = '';
        error = '';
        render(true);
      }
      try {
        const result = await sendNetwork(request);
        if (request.action === 'import') {
          if (!result.profile || !result.profileCapturedAt) {
            throw new Error(
              'LinkedIn did not return a verified profile. Check that you are signed in to the correct account, then try again.',
            );
          }
        } else if (request.action === 'findJobs') {
          note = 'Searching for jobs in background…';
          void publishProgressTask({
            id: 'job_search',
            status: 'running',
            percent: 16,
            label: 'Searching for jobs…',
            detail: 'Scanning your target roles in a background LinkedIn tab',
            ctaLabel: 'View jobs',
            targetRoute: 'jobs',
            etaSeconds: 30,
          });
        } else {
          note =
            request.action === 'consent'
              ? 'Optional usage counting is enabled.'
              : request.action === 'revokeConsent'
                ? 'Optional usage counting is disabled.'
                : result.status || 'Connection preference saved.';
        }
        const [a, b] = await Promise.all([
          view().catch(() => state!),
          workspace()
            .then(value => ({ value, failed: false as const }))
            .catch(() => ({ value: shop, failed: true as const })),
        ]);
        state = a;
        shop = b.value;
        if (request.action === 'import') {
          note = b.failed
            ? `${result.profile!.name || 'LinkedIn'} saved · Reopen Profile to run AI review.`
            : `${result.profile!.name || 'LinkedIn'} saved · Add CV next.`;
        }
        error = '';
        if (isLightweightPref) floatingToasts.show('success', note);
      } catch (e) {
        error = e instanceof Error ? e.message : 'Something went wrong.';
      } finally {
        if (!isLightweightPref) {
          busyAction = '';
          busyMessage = '';
          busyStartedAt = 0;
        }
      }
      render(true);
    },
    openExternal: url => {
      try {
        const parsed = new URL(url);
        if (!['https:'].includes(parsed.protocol)) throw new Error('Only secure links can be opened.');
        void chrome.tabs.create({ url: parsed.toString(), active: true }).catch(() => {
          error = 'The page could not be opened. Check your browser settings and try again.';
          render(true);
        });
      } catch (e) {
        error = e instanceof Error ? e.message : 'This link could not be opened.';
        render(true);
      }
    },
    inform: message => {
      note = message;
      error = '';
      floatingToasts.show('success', message);
      render(true);
    },
    openPanel: (url?: string) => {
      summonSidePanelWithGesture(url);
    },
    go: route => {
      mobileDrawerOpen = false;
      if (route === current) {
        render(true);
        return;
      }
      current = route;
      error = '';
      note = '';
      history.pushState({ route }, '', `#${route}`);
      render(true);
      window.scrollTo({ top: 0 });
    },
    redraw: () => render(true),
    refresh: async () => {
      try {
        await loadJourney();
        const [a, b] = await Promise.all([view(), workspace().catch(() => shop)]);
        state = a;
        shop = b;
        error = '';
      } catch (e) {
        error = e instanceof Error ? e.message : 'Something went wrong.';
      }
      render(true);
    },
    fail: message => {
      error = message;
      floatingToasts.show('error', message);
      render(true);
    },
    busyAction,
    persistedTasks,
    ...(busyMessage ? { busyMessage } : {}),
    ...(cvProgress.active ? { cvLiveMessage: cvProgress.label } : {}),
    ...(aiError ? { aiError } : {}),
  };

  const syncFloatingHud = (): void => {
    if (!state) {
      floatingHud.update(null, () => undefined);
      return;
    }
    const hudState = computeHudState({
      route: current,
      view: state,
      workspace: shop,
      busyAction,
      busyMessage,
      busyStartedAt,
      persistedTasks,
      mission: cachedMission,
      ...(cvProgress.active ? { cvProgress } : {}),
    });
    const navigateHud = (target: HudState): void => {
      if (target.command === 'summonLinkedIn') {
        summonSidePanelWithGesture(target.inspectTabUrl || 'https://www.linkedin.com/jobs/');
        return;
      }
      if (target.inspectTabId !== undefined || target.inspectTabUrl) {
        void chrome.runtime
          .sendMessage({
            kind: 'surface',
            action: 'focus-tab',
            ...(target.inspectTabId !== undefined ? { tabId: target.inspectTabId } : {}),
            ...(target.inspectTabUrl ? { url: target.inspectTabUrl } : {}),
          })
          .catch(() => {
            if (target.inspectTabUrl) ctx.openExternal(target.inspectTabUrl);
          });
        return;
      }
      if (target.mode === 'error' && target.retryTaskId) {
        void clearProgressTask(target.retryTaskId);
        if (target.retryTaskId === 'cv_ai_review') {
          if (!['review', 'welcome', 'profile'].includes(current)) ctx.go('review');
          void ctx.run({ kind: 'workspace', action: 'processProfileWithChatGPT' });
          return;
        }
        if (target.retryTaskId === 'linkedin_import') {
          if (current !== 'profile') ctx.go('profile');
          void ctx.runNetwork({ kind: 'network', action: 'import' });
          return;
        }
      }
      if (target.command === 'findJobs') {
        if (current !== 'jobs') ctx.go('jobs');
        void ctx.runNetwork({ kind: 'network', action: 'findJobs' });
        return;
      }
      if (target.command === 'openPanel' || (target.mode === 'ready' && target.targetRoute === 'overview' && !shop?.jobs.length)) {
        ctx.openPanel();
        return;
      }
      const focusSelector = (): void => {
        if (!target.targetSelector) return;
        const node = root.querySelector<HTMLElement>(target.targetSelector);
        if (!node) return;
        node.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        node.classList.remove('is-hud-spotlight');
        void node.offsetWidth;
        node.classList.add('is-hud-spotlight');
        setTimeout(() => node.classList.remove('is-hud-spotlight'), 1400);
        const focusEl = node.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), label.btn');
        focusEl?.focus({ preventScroll: true });
      };
      if (target.targetRoute !== current) {
        ctx.go(target.targetRoute);
        requestAnimationFrame(focusSelector);
      } else {
        focusSelector();
      }
    };
    // Setup shows its own route with the same next step on it, so the bar only appears there for running work. The
    // review, and the card on the Profile page that opens it, already say what the bar would.
    const said = current === 'welcome' || current === 'review' || (current === 'profile' && hudState?.targetRoute === 'review');
    floatingHud.update(said && hudState?.mode !== 'processing' ? null : hudState, navigateHud);
  };

  const { header, body } = screenFor(ctx);
  document.title = `${header.title} · Referral Scout`;

  const memoryBadge = memorySaverPill(memorySnap, () => ctx.go('settings'));
  const head = div('page-head', [
    div('', [text('h1', 'page-title', header.title), text('p', 'page-sub', header.sub)]),
    div('page-actions', [memoryBadge, header.status, ...(header.actions ?? [])].filter(Boolean) as HTMLElement[]),
  ]);

  const dismissBanner = (kind: 'error' | 'note'): HTMLButtonElement =>
    button(
      '×',
      'banner-dismiss',
      () => {
        if (kind === 'error') error = '';
        else note = '';
        render(true);
      },
      { 'aria-label': kind === 'error' ? 'Dismiss error' : 'Dismiss notice', 'data-allow-during-action': true },
    );

  const crumbItems: (Node | string)[] = [];
  if (current === 'review') {
    const from = reviewOrigin(ctx);
    const up = el('button', { class: 'crumb-link', type: 'button' }, [from === 'welcome' ? 'Setup' : 'Profile and answers']);
    up.addEventListener('click', () => ctx.go(from));
    crumbItems.push(up, icon('chevronRight', 13), text('span', 'crumb-current', header.title));
  } else if (state.campaign) {
    const campBtn = el('button', { class: 'crumb-link', type: 'button' }, [state.campaign.name]);
    campBtn.addEventListener('click', () => ctx.go('overview'));
    crumbItems.push(campBtn, icon('chevronRight', 13), text('span', 'crumb-current', header.title));
  } else {
    crumbItems.push(text('span', 'crumb-current', header.title));
  }

  const homing = returnToWhereYouBelong(cachedMission, current);
  const jobSearchRunningAway = shop?.jobSearch?.status === 'finding' && current !== 'jobs';
  // Nothing pulls the person out of the CV check half way: its own bar says how to go on or leave.
  const showMissionBar = current !== 'review' && (homing.action !== 'none' || jobSearchRunningAway);
  const missionBar = showMissionBar
    ? el('div', { class: 'mission-bar', role: 'region', 'aria-label': 'Work in progress' }, [
        div('mission-bar-copy', [
          el('span', { class: 'dot dot-running' }),
          div('', [
            text(
              'div',
              'cell-strong',
              jobSearchRunningAway ? `Searching for jobs, ${shop?.jobSearch?.found ?? 0} found so far` : cachedMission.stageLabel,
            ),
            text('div', 'cell-muted', jobSearchRunningAway ? 'Running in the LinkedIn tab' : cachedMission.liveSummary),
          ]),
        ]),
        div('inline', [
          (homing.route && homing.route !== current) || jobSearchRunningAway
            ? button(jobSearchRunningAway ? 'Go to Jobs' : homing.label, 'btn btn-sm', () =>
                ctx.go((jobSearchRunningAway ? 'jobs' : homing.route) as Route),
              )
            : null,
          !cachedMission.isSidePanelOpen || cachedMission.recommendedSurface !== 'workbench' || jobSearchRunningAway
            ? button(
                'Go to the LinkedIn tab',
                'btn btn-sm',
                () =>
                  void chrome.runtime
                    .sendMessage({ kind: 'surface', action: 'summon-workspace', surface: 'linkedin_tab' })
                    .catch(() => ctx.openPanel(cachedMission.activeTabUrl || 'https://www.linkedin.com/jobs/')),
              )
            : null,
        ]),
      ])
    : null;

  const page = el('main', { class: 'page' }, [
    div('crumb', crumbItems),
    missionBar,
    head,
    busyMessage
      ? el('div', { class: 'banner banner-progress', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, [
          icon('clock', 18),
          text('span', 'progress-copy', busyMessage),
        ])
      : null,
    error
      ? el('div', { class: 'banner banner-error', role: 'alert' }, [
          icon('alert', 18),
          el('span', { class: 'banner-copy' }, [error]),
          dismissBanner('error'),
        ])
      : null,
    note ? div('banner banner-note', [icon('check', 18), el('span', { class: 'banner-copy' }, [note]), dismissBanner('note')]) : null,
    body,
  ]);

  const menuBtn = button(
    '',
    'btn btn-ghost btn-sm btn-icon',
    () => {
      mobileDrawerOpen = true;
      render(true);
    },
    { 'aria-label': 'Open navigation menu', 'aria-expanded': String(mobileDrawerOpen), 'data-allow-during-action': true },
  );
  menuBtn.replaceChildren(icon('menu', 18));

  const mobileBar = el('header', { class: 'mobile-bar' }, [
    menuBtn,
    div('brand-mark', ['RS']),
    text('span', 'mobile-bar-title', header.title),
    header.status ? header.status.cloneNode(true) : null,
  ]);

  const { aside, backdrop } = rail(ctx);
  lastSyncFloatingHud = syncFloatingHud;
  // The progress card used to float over the bottom-right corner of every screen, on top of buttons and inputs. It
  // now sits in the page under the heading, where it reads as part of the screen and covers nothing.
  const hudEl = document.querySelector<HTMLElement>('aside.floating-hud');
  const sameScreen = onPage === current;
  const before = sameScreen ? remember(root) : null;
  if (onPage && !sameScreen) screenChanged(0, 8);
  onPage = current;
  preserveViewportState(root, () => {
    root.replaceChildren(div('app', [aside, backdrop, div('page-wrap', [mobileBar, page])]));
  });
  if (hudEl) {
    hudEl.classList.add('is-docked');
    head.after(hudEl);
  }
  restoreForm(root, snap);
  syncFloatingHud();
  // One status line at the top, not two: the docked progress card and the mission bar said the same thing ("Waiting on
  // Your Pick (78%)", "Return to Active Step") one above the other (13 Dec 2026). The card has the progress, so it
  // stays; the bar only shows when the card does not.
  if (missionBar && hudEl && !hudEl.hidden && hudEl.isConnected) missionBar.remove();
  slideMark(aside.querySelector<HTMLElement>('.nav-item[aria-current]'));
  showScreen(page);
  settle(root, before);
}

const routeFor = (hash: string): Route | undefined => {
  const value = hash.replace(/^#/, '') as Route;
  return NAV.some(n => n.route === value) || EXTRA_ROUTES.includes(value) ? value : undefined;
};

function routeFromHash(): void {
  const route = routeFor(location.hash);
  if (!route || route === current) return;
  current = route;
  error = '';
  render(true);
  window.scrollTo({ top: 0 });
}

function flushDeferred(): void {
  if (!deferred || shouldSkipRenderWhileEditing(root)) return;
  state = deferred.view;
  shop = deferred.workspace;
  deferred = null;
  render();
}

export async function mount(): Promise<void> {
  applyTheme(currentTheme());
  const hash = routeFor(location.hash);
  if (hash) current = hash;
  root.replaceChildren(div('page', [pageSkeleton()]));
  try {
    const [a, b, tasks, mission] = await Promise.all([
      view(),
      workspace().catch((e: unknown) => {
        error = `Your profile and jobs could not be loaded: ${e instanceof Error ? e.message : 'unknown error'}`;
        return null;
      }),
      readProgressTasks().catch(() => ({})),
      readActiveMission().catch(() => getCachedActiveMission()),
      loadJourney(),
    ]);
    state = a;
    shop = b;
    persistedTasks = tasks;
    cachedMission = mission;
  } catch (e) {
    root.replaceChildren(
      div('page', [
        div('banner banner-error', [
          icon('alert', 18),
          el('span', { class: 'banner-copy' }, [
            e instanceof Error ? e.message : 'Referral Scout could not connect to its background service.',
          ]),
          button('Try again', 'btn btn-sm', () => void mount(), { 'data-allow-during-action': true }),
        ]),
      ]),
    );
    return;
  }
  if (!state.campaign && !location.hash) current = 'welcome';
  render(true);

  const poll = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    void Promise.all([view(), workspace().catch(() => shop), loadJourney()])
      .then(([a, b]) => {
        if (shouldSkipRenderWhileEditing(root)) {
          deferred = { view: a, workspace: b };
          return;
        }
        if (state?.campaign && !a.campaign && !['welcome', 'review', 'profile', 'setup', 'settings'].includes(current)) resetToWelcome();
        state = a;
        shop = b;
        if (busyAction === 'generic') return;
        render();
      })
      .catch(() => undefined);
  }, 5000);
  addEventListener('pagehide', () => clearInterval(poll), { once: true });

  root.addEventListener('focusout', () => setTimeout(flushDeferred, 150));

  addEventListener('keydown', e => {
    if (e.key === 'Escape' && mobileDrawerOpen) {
      mobileDrawerOpen = false;
      render(true);
    }
  });

  addEventListener('storage', e => {
    if (e.key === THEME_KEY) {
      applyTheme(currentTheme());
      render(true);
    }
    // A job picked in the side panel is the selected job here too.
    if (e.key === SELECTED_JOB_KEY) render(true);
  });

  const replaceTransientBanner = (kind: 'progress' | 'error', message: string): void => {
    const page = root.querySelector<HTMLElement>('.page');
    const head = page?.querySelector('.page-head');
    if (!page || !head) return;
    page.querySelectorAll('.banner-progress, .banner-error, .banner-note').forEach(node => node.remove());
    const banner =
      kind === 'progress'
        ? el('div', { class: 'banner banner-progress', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, [
            icon('clock', 18),
            text('span', 'progress-copy', message),
          ])
        : div('banner banner-error', [icon('alert', 18), el('span', { class: 'banner-copy' }, [message])]);
    head.after(banner);
  };

  addEventListener('referral-scout-action-start', event => {
    if (busyAction) return;
    busyAction = 'generic';
    busyMessage = (event as CustomEvent<string>).detail || 'Working…';
    busyStartedAt = Date.now();
    note = '';
    error = '';
    replaceTransientBanner('progress', busyMessage);
  });
  addEventListener('referral-scout-action-end', () => {
    if (busyAction === 'generic') {
      busyAction = '';
      busyMessage = '';
      busyStartedAt = 0;
    }
    render(true);
  });

  addEventListener('referral-scout-cv-progress', event => {
    const detail = (event as CustomEvent<{ active?: boolean; percent?: number; label?: string }>).detail;
    if (!detail) return;
    const was = cvProgress;
    cvProgress = {
      active: !!detail.active,
      percent: detail.percent ?? 0,
      label: detail.label ?? '',
      startedAt: detail.active ? (cvProgress.active ? cvProgress.startedAt : Date.now()) : 0,
    };
    if (state) lastSyncFloatingHud?.();
    /*
     * The page shows the reading at once, in place of the Upload button: it used to keep showing "Upload CV" for the
     * few seconds the file was read, then jump to Review (13 Dec 2026). When reading ends, the page is redrawn by the
     * refresh that follows, so the upload box does not flash back in between.
     */
    if (state && cvProgress.active && (!was.active || was.label !== cvProgress.label)) render(true);
    // Reading ended and nothing else redrew the page (the refresh after it failed): the reading view is taken down.
    else if (state && was.active && !cvProgress.active)
      setTimeout(() => {
        if (!cvProgress.active) render(true);
      }, 1500);
  });

  addEventListener('referral-scout-review-change', () => {
    if (state) render(true);
  });

  subscribeProgressTasks(tasks => {
    persistedTasks = tasks;
    if (state) lastSyncFloatingHud?.();
  });

  subscribeActiveMission(mission => {
    cachedMission = mission;
    if (state) lastSyncFloatingHud?.();
  });

  addEventListener('referral-scout-action-error', event => {
    if (busyAction && busyAction !== 'generic') return;
    const message = (event as CustomEvent<string>).detail;
    error = typeof message === 'string' && message ? message : 'That action could not be completed. Please try again.';
    busyAction = '';
    busyMessage = '';
    busyStartedAt = 0;
    replaceTransientBanner('error', error);
  });

  chrome.runtime?.onMessage?.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') return false;
    const payload = message as { kind?: unknown; scope?: unknown; message?: unknown; tone?: unknown; title?: unknown };
    if (payload.kind === 'ui.cleared') {
      deferred = null;
      error = '';
      aiError = '';
      busyAction = '';
      busyMessage = '';
      busyStartedAt = 0;
      cvProgress = { active: false, percent: 0, label: '', startedAt: 0 };
      resetReviewSession();
      note = 'All local data was deleted from this device.';
      resetToWelcome();
      sendResponse({ shown: document.visibilityState === 'visible' });
      void Promise.all([view(), workspace().catch(() => null)])
        .then(([a, b]) => {
          state = a;
          shop = b;
          render(true);
        })
        .catch(() => undefined);
      return false;
    }
    if (payload.kind === 'ui.profileSynced') {
      void Promise.all([view(), workspace().catch(() => shop)])
        .then(([a, b]) => {
          state = a;
          shop = b;
          render(true);
        })
        .catch(() => undefined);
      sendResponse({ shown: document.visibilityState === 'visible' });
      return false;
    }
    if (payload.kind === 'ui.toast' && typeof payload.message === 'string') {
      floatingToasts.show(
        payload.tone === 'error' ? 'error' : payload.tone === 'info' ? 'info' : 'success',
        `${typeof payload.title === 'string' ? `${payload.title}: ` : ''}${payload.message}`,
      );
      sendResponse({ shown: document.visibilityState === 'visible' });
      return false;
    }
    if (
      payload.kind !== 'ui.progress' ||
      !['network-import', 'profile-ai'].includes(String(payload.scope)) ||
      typeof payload.message !== 'string'
    )
      return false;
    if (payload.scope === 'network-import' && busyAction !== 'network:import') return false;
    if (payload.scope === 'profile-ai' && busyAction !== 'workspace:processProfileWithChatGPT') return false;
    busyMessage = payload.message;
    const copy = root.querySelector<HTMLElement>('.banner-progress .progress-copy');
    if (copy) copy.textContent = busyMessage;
    else replaceTransientBanner('progress', busyMessage);
    if (state) lastSyncFloatingHud?.();
    sendResponse({ shown: document.visibilityState === 'visible' });
    return false;
  });

  addEventListener('popstate', routeFromHash);
  addEventListener('hashchange', routeFromHash);
}
