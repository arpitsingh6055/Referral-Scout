/**
 * Persistent bottom FloatingProgressHUD (Problem 2: dual-mode visibility & 1-click jump-to-next).
 *
 * Dual-Mode Intelligence:
 * 1. Active Processing Mode: renders an animated progress ring + bar, exact tabular percentage,
 *    current micro-step copy, and estimated seconds remaining during CV parsing, ChatGPT reconciliation,
 *    LinkedIn capture, or job search ranking.
 * 2. Interactive Completion Mode: tracks real-time setup / review / profile completeness as items are
 *    completed (`tabular-nums`), transforms into a "100% Ready" CTA pill when finished, and scrolls to or
 *    routes directly to the next incomplete item on click.
 */

import { button, div, el, icon, text } from '../dom';
import type { CampaignView, WorkspaceView } from '../api';
import type { Route } from '../shell';
import {
  returnToWhereYouBelong,
  selectPrimaryProgressTask,
  resolveMacroJourney,
  type ActiveMissionState,
  type ProcessId,
  type ProgressTask,
} from '../../../shared/progress-store';

export interface ReviewProgressSnapshot {
  /** Current 1-based step inside GuidedReviewWorkspace (1..3). */
  step: number;
  totalSteps: number;
  /** Number of conflicts + additions left for the user to confirm in the active review flow. */
  remainingItems: number;
  /** True right after the user clicks Apply to celebrate completion. */
  justApproved: boolean;
}

export interface HudInput {
  route: Route;
  view: CampaignView;
  workspace: WorkspaceView | null;
  busyAction: string;
  busyMessage: string;
  cvProgress?: { active: boolean; percent: number; label: string; startedAt: number };
  reviewProgress?: ReviewProgressSnapshot | null;
  persistedTasks?: Partial<Record<ProcessId, ProgressTask>>;
  mission?: ActiveMissionState;
  busyStartedAt?: number;
  now?: number;
}

export interface HudState {
  mode: 'processing' | 'completion' | 'ready' | 'error';
  tone?: 'amber';
  percent: number;
  title: string;
  detail: string;
  etaText?: string;
  ctaLabel: string;
  targetRoute: Route;
  targetSelector?: string;
  retryTaskId?: ProcessId;
  inspectTabId?: number;
  inspectTabUrl?: string;
  command?: 'findJobs' | 'openPanel' | 'summonLinkedIn';
}

const AI_STAGE_PERCENT: [RegExp, number, number][] = [
  [/waiting for chatgpt/i, 12, 55],
  [/opening your chatgpt/i, 20, 48],
  [/preparing your profile analysis|sending your cv/i, 28, 42],
  [/thinking through|processing your source/i, 42, 34],
  [/preparing the reconciliation/i, 52, 28],
  [/sending the structured/i, 60, 24],
  [/waiting for chatgpt/i, 66, 20],
  [/received the request/i, 70, 18],
  [/analysing your documents/i, 78, 14],
  [/drafting your structured/i, 86, 9],
  [/validating every field/i, 92, 5],
  [/checking/i, 96, 3],
];

function estimateProcessProgress(busyAction: string, busyMessage: string, elapsedMs: number): { percent: number; etaSeconds: number } {
  if (busyAction === 'workspace:processProfileWithChatGPT') {
    for (const [pattern, pct, eta] of AI_STAGE_PERCENT) {
      if (pattern.test(busyMessage)) {
        const bonus = Math.min(4, Math.floor(elapsedMs / 8000));
        return { percent: Math.min(97, pct + bonus), etaSeconds: Math.max(2, eta - (Math.floor(elapsedMs / 1000) % 4)) };
      }
    }
    const pct = Math.min(90, 18 + Math.round(elapsedMs / 900));
    return { percent: pct, etaSeconds: Math.max(4, Math.round((100 - pct) * 0.45)) };
  }
  if (busyAction === 'network:import') {
    const pct = Math.min(92, 24 + Math.round(elapsedMs / 350));
    return { percent: pct, etaSeconds: Math.max(2, Math.round((100 - pct) * 0.2)) };
  }
  if (busyAction === 'workspace:approveAiProfileDraft') {
    return { percent: 84, etaSeconds: 3 };
  }
  const pct = Math.min(90, 32 + Math.round(elapsedMs / 400));
  return { percent: pct, etaSeconds: Math.max(2, Math.round((100 - pct) * 0.15)) };
}

/** Pure, deterministic HUD state calculator suitable for unit tests and live UI rendering. */
export function computeHudState(input: HudInput): HudState | null {
  const { route, view, workspace: w, busyAction, busyMessage, cvProgress, reviewProgress, persistedTasks } = input;
  const now = input.now ?? Date.now();

  /* 0. Rehydrated Cross-Context Background Task from chrome.storage.session */
  const rawPersisted = persistedTasks ? selectPrimaryProgressTask(persistedTasks, now) : null;
  const persisted =
    rawPersisted?.id === 'job_search' && rawPersisted.status === 'running' && w?.jobSearch && w.jobSearch.status !== 'finding'
      ? null
      : rawPersisted;
  if (persisted && (persisted.status === 'waiting' || persisted.needsIntervention) && !busyAction) {
    return {
      mode: 'completion',
      tone: 'amber',
      percent: persisted.percent,
      title: `Action Needed: ${persisted.label}`,
      detail: persisted.detail ?? 'Background worker paused for verification or login.',
      ctaLabel: persisted.ctaLabel ?? 'Inspect Tab →',
      targetRoute: (persisted.targetRoute as Route) || route,
      ...(persisted.tabId !== undefined ? { inspectTabId: persisted.tabId } : {}),
      ...(persisted.tabUrl ? { inspectTabUrl: persisted.tabUrl } : {}),
    };
  }
  if (persisted && persisted.status === 'running' && !busyAction && !cvProgress?.active) {
    return {
      mode: 'processing',
      percent: persisted.percent,
      title: persisted.backgroundTab ? `Working in background tab (${persisted.percent}%)…` : persisted.label,
      detail: persisted.detail ?? 'Running silently in background · stays synced across tabs',
      ...(persisted.etaSeconds ? { etaText: `~${persisted.etaSeconds}s left` } : {}),
      ctaLabel: persisted.tabId !== undefined ? 'Inspect Tab' : (persisted.ctaLabel ?? 'View step →'),
      targetRoute: (persisted.targetRoute as Route) || route,
      ...(persisted.tabId !== undefined ? { inspectTabId: persisted.tabId } : {}),
      ...(persisted.tabUrl ? { inspectTabUrl: persisted.tabUrl } : {}),
      ...(persisted.targetSelector ? { targetSelector: persisted.targetSelector } : {}),
    };
  }
  if (persisted && persisted.status === 'error' && !busyAction) {
    return {
      mode: 'error',
      percent: Math.min(85, Math.max(15, persisted.percent || 50)),
      title: persisted.label,
      detail: persisted.detail ?? 'Paused before finishing. Retry with 1 click.',
      ctaLabel: persisted.ctaLabel ?? 'Retry →',
      targetRoute: (persisted.targetRoute as Route) || 'profile',
      ...(persisted.targetSelector ? { targetSelector: persisted.targetSelector } : {}),
      retryTaskId: persisted.id,
    };
  }

  /* 1. Active Processing Mode */
  if (cvProgress?.active) {
    const elapsed = Math.max(0, (now - cvProgress.startedAt) / 1000);
    const pct = Math.max(8, Math.min(99, Math.round(cvProgress.percent)));
    const eta = pct >= 90 ? 1 : Math.max(2, Math.round(((100 - pct) / Math.max(10, pct)) * Math.max(1.5, elapsed)));
    return {
      mode: 'processing',
      percent: pct,
      title: cvProgress.label || 'Reading CV file…',
      detail: 'Preparing structured review next',
      etaText: `~${eta}s left`,
      ctaLabel: 'Viewing progress',
      targetRoute: route,
      targetSelector: '[data-hud-target="cv-review"]',
    };
  }

  if (busyAction) {
    const elapsedMs = input.busyStartedAt ? Math.max(0, now - input.busyStartedAt) : 1500;
    const { percent, etaSeconds } = estimateProcessProgress(busyAction, busyMessage, elapsedMs);
    return {
      mode: 'processing',
      percent,
      title: busyMessage || 'Working…',
      detail:
        busyAction === 'workspace:processProfileWithChatGPT'
          ? 'Guided diff review opens automatically when ready'
          : 'Stay on this tab — saves automatically',
      etaText: `~${etaSeconds}s left`,
      ctaLabel: 'Jump to step',
      targetRoute: route,
      ...(busyAction === 'workspace:processProfileWithChatGPT' ? { targetSelector: '[data-hud-target="cv-review"]' } : {}),
    };
  }

  if (w?.jobSearch?.status === 'finding') {
    const ranking = w.jobSearch.ranking;
    const elapsedMs = w.jobSearch.startedAt ? Math.max(0, now - w.jobSearch.startedAt) : 0;
    const pct = ranking?.total
      ? Math.max(8, Math.min(98, Math.round((ranking.done / ranking.total) * 100)))
      : w.jobSearch.totalTerms
        ? Math.max(8, Math.min(95, Math.round((w.jobSearch.cursor / w.jobSearch.totalTerms) * 100)))
        : Math.max(8, Math.min(50, Math.round(8 + elapsedMs / 800)));
    const remaining = ranking ? Math.max(0, ranking.total - ranking.done) : 0;
    const awayFromJobs = route !== 'jobs';
    return {
      mode: 'processing',
      percent: pct,
      title: ranking ? `Scoring job ${ranking.done} of ${ranking.total}…` : `Found ${w.jobSearch.found} matching roles…`,
      detail: awayFromJobs ? 'Active in Jobs tab — return anytime' : 'Matching listings against your CV & profile',
      ...(remaining ? { etaText: `~${Math.max(3, remaining * 2)}s left` } : {}),
      ctaLabel: awayFromJobs ? 'Return to Active Step →' : 'View jobs',
      targetRoute: 'jobs',
    };
  }

  /* 1b. Homing Beacon when user wanders off active flow to Settings / Profile / Answers */
  const homing = input.mission ? returnToWhereYouBelong(input.mission, route) : null;
  if (homing && homing.action !== 'none' && input.mission?.active) {
    return {
      mode: 'completion',
      percent: Math.max(15, Math.min(99, input.mission.percent || 50)),
      title: input.mission.stageLabel,
      detail: `${input.mission.liveSummary}${!input.mission.isSidePanelOpen ? ' · Side Panel closed' : ''}`,
      ctaLabel: homing.label,
      targetRoute: (homing.route as Route) || route,
      ...(homing.action === 'summon-linkedin'
        ? {
            command: 'summonLinkedIn' as const,
            ...(homing.tabId !== undefined ? { inspectTabId: homing.tabId } : {}),
            ...(homing.url ? { inspectTabUrl: homing.url } : {}),
          }
        : {}),
    };
  }

  if (!w) return null;

  /* 2. Active Guided AI Review Mode */
  if (w.aiProfileDraft && (route === 'profile' || route === 'welcome')) {
    const step = reviewProgress?.step ?? 1;
    const total = reviewProgress?.totalSteps ?? 3;
    const pct = step === 1 ? 35 : step === 2 ? 78 : 100;
    const conflictsLeft = w.aiProfileDraft.conflicts.length;
    return {
      mode: 'completion',
      percent: pct,
      title: `Stage 2 of 6 · CV Review (${step}/${total})`,
      detail:
        step === 1
          ? conflictsLeft
            ? `${conflictsLeft} source difference${conflictsLeft === 1 ? '' : 's'} highlighted below`
            : 'Confirm your AI-organized identity and summary in 1 click'
          : 'Next: Confirm & save profile to unlock campaign search',
      ctaLabel: route === 'welcome' ? 'Open Full Review →' : step === 1 ? 'Review Diffs ↓' : 'Confirm & Save →',
      targetRoute: 'profile',
      targetSelector: '[data-hud-target="cv-review"]',
    };
  }

  /* 3. Multi-Tier End-to-End 6-Stage Journey & Blocker State Machine */
  const hasProfileRecords = w.cv.imported || w.profile.employment.length > 0 || w.profile.education.length > 0;
  const missingRequiredIdentity =
    hasProfileRecords || w.connections.linkedin
      ? !w.profile.identity.fullName?.trim()
        ? 'fullName'
        : !w.profile.identity.email?.trim()
          ? 'email'
          : null
      : null;

  const journey = resolveMacroJourney({
    route,
    linkedinConnected: w.connections.linkedin,
    cvHasText: w.cv.hasText,
    cvImported: hasProfileRecords,
    hasAiDraft: !!w.aiProfileDraft,
    profileReviewStatus: w.reviewMeta?.status,
    pendingConflictsCount: w.aiProfileDraft?.conflicts.length ?? 0,
    missingRequiredIdentity,
    hasCampaign: !!view.campaign,
    // A finished search asks for the person only until its list has been looked at once (see `searchInbox`).
    jobSearchStatus: w.jobSearch?.status === 'choosing' && !w.jobSearch.unseen ? 'working' : w.jobSearch?.status,
    jobsCount: w.jobs.length,
    shortlistedCount: w.jobs.filter(j => j.judgement === 'shortlisted').length,
    queuedCount: (view.counts.queued ?? 0) + (view.counts.running ?? 0),
    submittedCount: view.counts.submitted ?? 0,
    inboxOpen: view.inboxCounts.open,
    inboxUrgent: view.inboxCounts.urgent,
    inboxPrompt: view.inbox[0]?.prompt,
    peopleCount: view.peopleIdentified,
  });

  return {
    mode: journey.mode,
    percent: journey.percent,
    title: journey.title,
    detail: journey.detail,
    ctaLabel: journey.ctaLabel,
    targetRoute: journey.targetRoute as Route,
    ...(journey.targetSelector ? { targetSelector: journey.targetSelector } : {}),
    ...(journey.command ? { command: journey.command } : {}),
  };
}

export interface FloatingHudController {
  element: HTMLElement;
  update: (state: HudState | null, onNavigate: (state: HudState) => void) => void;
}

const RING_RADIUS = 13;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function progressRing(percent: number, mode: HudState['mode']): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('class', `hud-ring${mode === 'processing' ? ' is-spinning' : ''}`);
  svg.setAttribute('aria-hidden', 'true');

  const track = document.createElementNS(NS, 'circle');
  track.setAttribute('cx', '16');
  track.setAttribute('cy', '16');
  track.setAttribute('r', String(RING_RADIUS));
  track.setAttribute('class', 'hud-ring-track');

  const fill = document.createElementNS(NS, 'circle');
  fill.setAttribute('cx', '16');
  fill.setAttribute('cy', '16');
  fill.setAttribute('r', String(RING_RADIUS));
  fill.setAttribute('class', 'hud-ring-fill');
  fill.setAttribute('stroke-dasharray', String(RING_CIRCUMFERENCE));
  const offset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, percent)) / 100);
  fill.setAttribute('stroke-dashoffset', offset.toFixed(2));

  svg.append(track, fill);
  return svg;
}

/** Mounts a persistent bottom FloatingProgressHUD container inside the shell. */
export function createFloatingHud(host: HTMLElement): FloatingHudController {
  let collapsed = false;
  let lastState: HudState | null = null;
  let lastHandler: ((state: HudState) => void) | null = null;

  const element = el('aside', {
    class: 'floating-hud',
    role: 'region',
    'aria-label': 'Overall progress and next step',
  });
  element.hidden = true;
  host.append(element);

  // Auto-collapse when the user focuses a form control so the HUD never obscures an input they are editing.
  host.ownerDocument?.addEventListener('focusin', e => {
    const t = e.target as Element | null;
    if (!collapsed && t && t.closest('.page') && t.matches('input, textarea, select')) {
      collapsed = true;
      paint();
    }
  });

  const paint = (): void => {
    if (!lastState) {
      element.hidden = true;
      element.replaceChildren();
      return;
    }
    const state = lastState;
    const onNavigate = lastHandler ?? (() => undefined);
    element.hidden = false;
    element.className = `floating-hud is-${state.mode}${state.tone === 'amber' ? ' is-amber' : ''}${collapsed ? ' is-collapsed' : ''}`;

    if (collapsed) {
      const chipLabel = state.mode === 'error' ? 'Paused · Retry' : `${state.percent}% · Next`;
      const existingChip = element.querySelector<HTMLButtonElement>('.hud-chip-expand');
      if (existingChip) {
        const ringFill = existingChip.querySelector<SVGCircleElement>('.hud-ring-fill');
        if (ringFill)
          ringFill.setAttribute(
            'stroke-dashoffset',
            (RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, state.percent)) / 100)).toFixed(2),
          );
        existingChip.setAttribute('aria-label', `${state.title}. Expand progress tracker.`);
        const textNode = [...existingChip.childNodes].find(n => n.nodeType === Node.TEXT_NODE);
        if (textNode) textNode.textContent = chipLabel;
        return;
      }
      const expandBtn = button(chipLabel, 'hud-chip-expand', () => {
        collapsed = false;
        paint();
      });
      expandBtn.prepend(progressRing(state.percent, state.mode));
      expandBtn.setAttribute('aria-expanded', 'false');
      expandBtn.setAttribute('aria-label', `${state.title}. Expand progress tracker.`);
      element.replaceChildren(expandBtn);
      return;
    }

    const existingBody = element.querySelector<HTMLElement>('.hud-inner');
    if (existingBody && !element.querySelector('.hud-chip-expand')) {
      const pctEl = existingBody.querySelector<HTMLElement>('.hud-pct');
      if (pctEl) pctEl.textContent = `${state.percent}%`;
      const ringEl = existingBody.querySelector<SVGCircleElement>('.hud-ring-fill');
      if (ringEl) {
        ringEl.setAttribute('stroke-dashoffset', (RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, state.percent)) / 100)).toFixed(2));
      }
      const ringSvg = existingBody.querySelector<SVGSVGElement>('.hud-ring');
      if (ringSvg) ringSvg.setAttribute('class', `hud-ring${state.mode === 'processing' ? ' is-spinning' : ''}`);
      const titleEl = existingBody.querySelector<HTMLElement>('.hud-title');
      if (titleEl) titleEl.textContent = state.title;
      const detailEl = existingBody.querySelector<HTMLElement>('.hud-detail');
      if (detailEl) {
        detailEl.className = state.mode === 'processing' ? 'hud-detail hud-ticker' : 'hud-detail';
        detailEl.textContent = state.detail;
      }
      const track = element.querySelector<HTMLElement>('.hud-progress-track');
      if (track) track.className = state.mode === 'processing' ? 'hud-progress-track is-running' : 'hud-progress-track';
      const fill = element.querySelector<HTMLElement>('.hud-progress-fill');
      if (fill) fill.style.width = `${state.percent}%`;
      const ctaEl = existingBody.querySelector<HTMLButtonElement>('.hud-actions .btn');
      if (ctaEl) {
        ctaEl.textContent = state.ctaLabel;
        ctaEl.onclick = () => onNavigate(state);
        return;
      }
    }

    const collapseBtn = button(
      '',
      'hud-minimize',
      () => {
        collapsed = true;
        paint();
      },
      { 'aria-label': 'Minimize progress pill', 'aria-expanded': 'true', 'data-allow-during-action': true },
    );
    collapseBtn.replaceChildren(icon('chevronDown', 14));

    const hasDirectAction =
      state.mode !== 'processing' || !!state.targetSelector || state.inspectTabId !== undefined || state.targetRoute === 'jobs';
    const ctaBtn = button(
      state.ctaLabel,
      `btn btn-sm ${state.mode === 'ready' || state.mode === 'error' || state.tone === 'amber' ? 'btn-primary' : 'hud-cta'}`,
      () => onNavigate(state),
      { 'data-allow-during-action': true },
    );
    if (state.mode === 'processing') {
      ctaBtn.disabled = !hasDirectAction;
    }

    const isProcessing = state.mode === 'processing';
    const copy = div('hud-copy', [
      div('hud-title-row', [
        isProcessing ? el('span', { class: 'hud-radar', 'aria-hidden': 'true' }) : null,
        text('span', 'hud-title', state.title),
        state.etaText ? text('span', 'hud-eta', state.etaText) : null,
      ]),
      text('div', isProcessing ? 'hud-detail hud-ticker' : 'hud-detail', state.detail),
    ]);

    const body = div('hud-inner', [
      div('hud-ring-wrap', [progressRing(state.percent, state.mode), text('span', 'hud-pct', `${state.percent}%`)]),
      copy,
      div('hud-actions', [hasDirectAction ? ctaBtn : null, collapseBtn]),
    ]);

    const bar = div(isProcessing ? 'hud-progress-track is-running' : 'hud-progress-track', [
      el('span', { class: 'hud-progress-fill', style: `width:${state.percent}%` }),
    ]);
    element.replaceChildren(body, bar);
  };

  return {
    element,
    update: (state, onNavigate) => {
      lastState = state;
      lastHandler = onNavigate;
      paint();
    },
  };
}
