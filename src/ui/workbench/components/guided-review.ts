/**
 * Where the CV stands, as one short card: being read, ready to check, or confirmed. Setup and the Profile page both show
 * it. Checking the details happens on a screen of its own (screens/review), so this card never holds a form.
 */

import { button, card, div, el, icon, pill, text } from '../dom';
import type { Ctx } from '../shell';
import type { WorkspaceView } from '../api';
import { isProfileApproved, isProfilePendingReview } from '../../../shared/domain/profile';
import { newIndexes, withoutRemoved } from '../../../shared/review-items';
import { getCachedProgressTasks } from '../../../shared/progress-store';

/* ---------- 3-step live bridge ---------- */
function liveBridgeStage(message: string, phase: 'cv' | 'ai'): number {
  if (phase === 'cv') return 1;
  if (/validating|checking|drafting your structured|completion/i.test(message)) return 3;
  if (/thinking|analysing|request sent|sending|reconciliation|processing/i.test(message)) return 2;
  return 1;
}

/*
 * A bar that fills while the CV is read or ChatGPT reviews it. Neither says how far along it is, so the bar moves on a
 * curve toward 100% that slows as it goes (most of the way by the usual time, never full until it is done), and the
 * time each phase started is kept across redraws so the bar never jumps back.
 */
const bridgeStarted: Partial<Record<'cv' | 'ai', number>> = {};
const BRIDGE_TYPICAL_MS = { cv: 4_000, ai: 35_000 };
export function bufferPercent(elapsedMs: number, typicalMs: number): number {
  return Math.min(97, Math.round(100 * (1 - Math.exp((-1.6 * Math.max(0, elapsedMs)) / typicalMs))));
}
let bufferTimer: ReturnType<typeof setInterval> | undefined;
function tickBuffers(): void {
  const bars = [...document.querySelectorAll<HTMLElement>('.buffer-fill[data-since]')];
  if (!bars.length) {
    clearInterval(bufferTimer);
    bufferTimer = undefined;
    return;
  }
  for (const bar of bars) {
    const pct = bufferPercent(Date.now() - Number(bar.dataset.since), Number(bar.dataset.typical));
    bar.style.width = `${pct}%`;
    const label = bar.parentElement?.nextElementSibling;
    if (label?.classList.contains('buffer-pct')) label.textContent = `${pct}%`;
  }
}
function bufferBar(phase: 'cv' | 'ai'): HTMLElement {
  const since = (bridgeStarted[phase] ??= Date.now());
  const pct = bufferPercent(Date.now() - since, BRIDGE_TYPICAL_MS[phase]);
  const fill = el('div', { class: 'buffer-fill', 'data-since': String(since), 'data-typical': String(BRIDGE_TYPICAL_MS[phase]) });
  fill.style.width = `${pct}%`;
  bufferTimer ??= setInterval(tickBuffers, 400);
  return div('buffer', [
    el('div', { class: 'buffer-track', role: 'progressbar', 'aria-label': phase === 'cv' ? 'Reading your CV' : 'AI review' }, [fill]),
    text('span', 'buffer-pct', `${pct}%`),
  ]);
}

function renderLiveBridge(phase: 'cv' | 'ai', message: string): HTMLElement {
  const activeStage = liveBridgeStage(message, phase);
  const stages = [
    { n: 1, title: 'Reading your CV and LinkedIn', detail: 'Roles, dates, degrees and skills, on this device' },
    { n: 2, title: 'Comparing the two', detail: 'Finding differences and clearer wording' },
    { n: 3, title: 'Getting it ready to check', detail: 'Marking anything that is missing' },
  ];

  return div('guided-bridge', [
    div('guided-bridge-head', [
      div('guided-spinner', [icon('clock', 16)]),
      div('', [
        text('div', 'guided-bridge-title', phase === 'cv' ? 'Reading your CV…' : 'Preparing your review…'),
        text('p', 'guided-bridge-sub', message || 'Nothing goes into your profile until you confirm.'),
      ]),
    ]),
    bufferBar(phase),
    div(
      'bridge-steps',
      stages.map(s => {
        const state = s.n < activeStage ? 'done' : s.n === activeStage ? 'active' : 'pending';
        return div(`bridge-step is-${state}`, [
          div('bridge-dot', [state === 'done' ? icon('check', 13) : String(s.n)]),
          div('bridge-copy', [text('div', 'bridge-step-title', s.title), text('p', 'bridge-step-detail', s.detail)]),
          pill(
            state === 'done' ? 'Done' : state === 'active' ? 'In progress' : 'Queued',
            state === 'done' ? 'green' : state === 'active' ? 'neutral' : 'grey',
          ),
        ]);
      }),
    ),
  ]);
}

/* ---------- where the CV stands ---------- */
export type CvStage = 'reading' | 'running' | 'none' | 'failed' | 'unread' | 'ready' | 'outdated' | 'confirmed';

export interface GuidedReviewOptions {
  /** Setup draws this inside its own CV card; the Profile page gets a card. */
  variant?: 'profile' | 'welcome';
  cvInputId?: string;
  cvLiveMessage?: string;
  aiError?: string;
  busyMessage?: string;
  /** Opens the screen where the details are checked. */
  onCheck?: () => void;
  /** Setup only: carry on with the next step and leave the CV for later. */
  onSkip?: () => void;
}

export function cvStage(ctx: Ctx, options: Pick<GuidedReviewOptions, 'cvLiveMessage' | 'aiError'> = {}): CvStage {
  const w = ctx.workspace!;
  if (options.cvLiveMessage) return 'reading';
  const elsewhere = getCachedProgressTasks().cv_ai_review?.status === 'running' && !w.aiProfileDraft && !options.aiError;
  if (ctx.busyAction === 'workspace:processProfileWithChatGPT' || elsewhere) return 'running';
  if (w.aiProfileDraft || isProfilePendingReview(w.reviewMeta?.status)) return 'ready';
  if (!w.cv.hasText) return 'none';
  if (options.aiError) return 'failed';
  if (!w.cv.imported) return 'unread';
  return isProfileApproved(w.reviewMeta?.status) && w.aiReviewMissing ? 'outdated' : 'confirmed';
}

/** "3 roles, 2 degrees, 1 project and 12 skills": everything the profile has or will have after confirming. */
export function contentsLine(w: WorkspaceView): string {
  const { profile: p, aiProfileDraft: read } = w;
  const d = read ? withoutRemoved(read, w.reviewMarks?.removed ?? []) : undefined;
  const saved = new Set(p.skills.map(s => s.skill.toLowerCase()));
  const count = (list: 'employment' | 'education' | 'projects'): number => p[list].length + (d ? newIndexes(p, d, list).length : 0);
  const parts = (
    [
      [count('employment'), 'role'],
      [count('education'), 'degree'],
      [count('projects'), 'project'],
      [p.skills.length + (d?.skills.filter(s => !saved.has(s.toLowerCase())).length ?? 0), 'skill'],
    ] as const
  )
    .filter(([n]) => n)
    .map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '');
}

/** What is really in the profile, by name: a count alone cannot show that something wrong went in. */
function receipt(w: WorkspaceView): HTMLElement | null {
  const p = w.profile;
  const some = (names: string[], most: number): string =>
    [...names.slice(0, most), ...(names.length > most ? [`and ${names.length - most} more`] : [])].join(', ');
  const rows = (
    [
      ['Experience', p.employment.map(e => [e.title, e.employer].filter(Boolean).join(' at ')), 4],
      ['Education', p.education.map(e => [e.qualification || e.level, e.institution].filter(Boolean).join(' at ')), 3],
      ['Projects', p.projects.map(e => e.name), 4],
      ['Skills', p.skills.map(s => s.skill), 12],
    ] as [string, string[], number][]
  ).filter(([, names]) => names.length);
  return rows.length
    ? el(
        'dl',
        { class: 'rv-facts' },
        rows.map(([label, names, most]) => div('rv-fact', [text('dt', '', label), text('dd', '', some(names, most))])),
      )
    : null;
}

/** The required details that neither the CV nor the profile has. Nothing else has to be filled in. */
export function missingRequired(w: WorkspaceView): ('fullName' | 'email')[] {
  return (['fullName', 'email'] as const).filter(key => !w.profile.identity[key]?.trim() && !w.aiProfileDraft?.identity[key].trim());
}

export const readCvWithAi = (ctx: Ctx, label: string, className: string): HTMLElement =>
  button(label, className, () => void ctx.run({ kind: 'workspace', action: 'processProfileWithChatGPT' }), {
    disabled: !!ctx.busyAction,
  });

export function guidedReviewWorkspace(ctx: Ctx, options: GuidedReviewOptions = {}): HTMLElement | null {
  const w = ctx.workspace;
  if (!w) return null;
  const stage = cvStage(ctx, options);
  const task = getCachedProgressTasks().cv_ai_review;
  if (stage !== 'reading') delete bridgeStarted.cv;
  if (stage !== 'running') delete bridgeStarted.ai;
  // A review already under way in another tab started when it did, not when this tab drew it.
  else if (task?.status === 'running' && typeof task.startedAt === 'number') bridgeStarted.ai ??= task.startedAt;

  const wrapper = el('section', { class: 'guided-review-host', 'data-hud-target': 'cv-review' });
  const show = (title: string, sub: string, body: (Node | null)[], link?: HTMLElement): HTMLElement => {
    wrapper.append(
      options.variant === 'welcome'
        ? div('cv-stage', [
            div('cv-stage-head', [div('', [text('h3', 'cv-stage-title', title), text('p', 'card-sub', sub)]), link ?? null]),
            ...body,
          ])
        : card(title, { sub, link, body }),
    );
    return wrapper;
  };
  const skip = options.onSkip ? button('Skip for now', 'btn btn-ghost', options.onSkip) : null;
  const check = (label: string, className: string): HTMLElement => button(label, className, options.onCheck ?? (() => ctx.go('review')));

  switch (stage) {
    case 'reading':
      return show('Reading your CV', 'This takes a few seconds.', [renderLiveBridge('cv', options.cvLiveMessage!)]);
    case 'running':
      return show(
        'Your CV is being read',
        'You can carry on with the other steps. Nothing is saved until you confirm.',
        [renderLiveBridge('ai', options.busyMessage || task?.detail || task?.label || 'Comparing your CV and LinkedIn…')],
        button('Open ChatGPT tab', 'btn btn-sm', () => ctx.openExternal('https://chatgpt.com/')),
      );
    case 'none':
      return options.variant === 'welcome'
        ? null
        : show('Add your CV', 'A PDF or DOCX. Your details are read from it, so you do not have to type them.', [
            options.cvInputId
              ? div('inline', [el('label', { class: 'btn btn-primary', for: options.cvInputId }, ['Upload CV'])])
              : text('p', 'cell-muted', 'Use Upload CV under Documents, below.'),
          ]);
    case 'failed':
      return show('Your CV could not be read this time', 'Nothing in your profile was changed. Check that ChatGPT is signed in.', [
        div('banner banner-error', [icon('alert', 18), el('span', { class: 'banner-copy' }, [options.aiError!])]),
        div('inline', [
          readCvWithAi(ctx, 'Try again', 'btn btn-primary'),
          button('Open ChatGPT', 'btn', () => ctx.openExternal('https://chatgpt.com/')),
          skip,
        ]),
      ]);
    case 'unread':
      return show(
        'Fill your profile from your CV',
        'AI reads your CV, you check the result, and application forms are filled from it. Takes about a minute.',
        [div('inline', [readCvWithAi(ctx, 'Read my CV with AI', 'btn btn-primary'), skip])],
      );
    case 'ready': {
      const missing = missingRequired(w);
      return show(
        'Your details are ready to check',
        [
          `Found: ${contentsLine(w) || 'your contact details'}.`,
          missing.length
            ? `Missing: your ${missing.map(m => (m === 'email' ? 'email' : 'full name')).join(' and ')}.`
            : 'Nothing is missing, so you only need to read it through.',
        ].join(' '),
        [div('inline', [check('Check my details', 'btn btn-primary'), skip])],
        pill('Your turn', 'amber'),
      );
    }
    case 'outdated':
      return show(
        'Your CV or LinkedIn is newer than your details',
        'Your confirmed details still work. Read the new version to add what changed.',
        [div('inline', [readCvWithAi(ctx, 'Read the new version', 'btn btn-primary'), check('See my details', 'btn'), skip])],
        pill('New version', 'amber'),
      );
    case 'confirmed':
      return show(
        'Your details are confirmed',
        `${[w.profile.identity.fullName, contentsLine(w)].filter(Boolean).join(': ')}. Used for matching jobs and filling forms.`,
        [receipt(w), div('inline', [check('See or change my details', 'btn'), readCvWithAi(ctx, 'Read my CV again', 'btn btn-ghost')])],
        pill('Confirmed', 'green'),
      );
  }
}
