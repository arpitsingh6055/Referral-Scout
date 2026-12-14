/**
 * Home: every job the person has met, and the one thing to do next on each.
 *
 * A list on the left grouped by what the job is waiting for, and the selected job on the right, always visible, so
 * it is never unclear which job a button acts on. The selection is shared with the side panel: picking a job here
 * shows the same job there.
 *
 * Applying is the main path and is offered on every job that has not been applied to. Asking for a referral first,
 * and saving for later, are the two alternatives, and a job that went "save → ask for a referral → talk" ends with
 * Apply at the top, naming the person who agreed to refer.
 */

import {
  GROUPS,
  MILESTONES,
  STAGE_LABEL,
  groupOf,
  journeys,
  milestoneStates,
  readSelectedJob,
  referralLine,
  writeSelectedJob,
  type GroupId,
  type JobJourney,
} from '../../../shared/journey';
import type { JourneyRequest, JourneyView } from '../../../background/journey-actions';
import { ago, button, div, el, emptyState, icon, text } from '../dom';
import type { Ctx } from '../shell';
import { showLinkedinStep } from './welcome';

let filter: GroupId | 'all' = 'all';

const TONE: Record<JobJourney['stage'], string> = {
  new: 'grey',
  saved: 'grey',
  asking: 'violet',
  talking: 'green',
  referred: 'green',
  applying: 'violet',
  applied: 'blue',
};
const chip = (j: JobJourney): HTMLElement =>
  el('span', { class: TONE[j.stage] === 'violet' ? 'pill' : `pill pill-${TONE[j.stage]}` }, [STAGE_LABEL[j.stage]]);

async function journeyCall(ctx: Ctx, req: JourneyRequest, done: string): Promise<void> {
  const reply = (await chrome.runtime.sendMessage(req).catch(() => undefined)) as
    { ok?: boolean; data?: JourneyView; error?: string } | undefined;
  if (!reply?.ok) {
    ctx.fail(reply?.error ?? 'Referral Scout did not respond. Reload the extension and try again.');
    return;
  }
  ctx.inform(done);
  await ctx.refresh();
}
const jobOf = (j: JobJourney) => ({ url: j.url, title: j.title, company: j.company, location: j.location });

/**
 * Apply opens the side panel in the same click (the browser only allows that during the click itself), then opens
 * the job and starts filling it there, where the person follows each step.
 */
function applyButton(ctx: Ctx, j: JobJourney, primary = true, label = 'Apply now'): HTMLButtonElement {
  const b = el('button', { class: primary ? 'btn btn-primary' : 'btn', type: 'button' }, [label]);
  b.addEventListener('click', () => {
    writeSelectedJob(j.key);
    ctx.openPanel();
    b.disabled = true;
    b.textContent = 'Opening…';
    void (chrome.runtime.sendMessage({ kind: 'apply', action: 'startForJob', ...jobOf(j) }) as Promise<{ ok?: boolean; error?: string }>)
      .then(reply => {
        if (reply && reply.ok === false) ctx.fail(reply.error ?? 'The application could not be opened.');
        else ctx.inform(`Opening ${j.company}. Follow the steps in the side panel; nothing is submitted without you.`);
      })
      .catch(() => ctx.fail('The application could not be opened.'))
      .finally(() => {
        b.disabled = false;
        b.textContent = label;
      });
  });
  return b;
}

function nextActions(ctx: Ctx, j: JobJourney, compact: boolean): HTMLElement {
  const row = div(compact ? 'jh-actions compact' : 'jh-actions');
  if (j.next.kind === 'approve') {
    const review = el('button', { class: compact ? 'btn btn-sm btn-primary' : 'btn btn-primary', type: 'button' }, [j.next.label]);
    review.addEventListener('click', () => ctx.openPanel());
    row.append(review);
    if (!compact) row.append(applyButton(ctx, j, false));
    return row;
  }
  if (j.stage === 'applied') {
    if (!compact)
      row.append(
        button('Interviewing', 'btn btn-sm', () =>
          journeyCall(ctx, { kind: 'journey', action: 'outcome', ...jobOf(j), status: 'interviewing' }, 'Marked as interviewing.'),
        ),
        button('Offer', 'btn btn-sm', () =>
          journeyCall(ctx, { kind: 'journey', action: 'outcome', ...jobOf(j), status: 'offer' }, 'Congratulations. Marked as an offer.'),
        ),
        button('Not applied yet', 'btn btn-sm btn-ghost', () =>
          journeyCall(ctx, { kind: 'journey', action: 'applied', ...jobOf(j), applied: false }, 'No longer marked as applied.'),
        ),
      );
    return row;
  }
  const apply = applyButton(ctx, j);
  if (compact) apply.className = 'btn btn-sm btn-primary';
  row.append(apply);
  if (!j.referral.asked)
    row.append(
      button('Ask for a referral', compact ? 'btn btn-sm' : 'btn', () =>
        journeyCall(
          ctx,
          { kind: 'journey', action: 'askReferral', ...jobOf(j) },
          `Looking for people at ${j.company} who can refer you. Each message waits for your approval in the side panel.`,
        ),
      ),
    );
  if (!compact && j.stage === 'new')
    row.append(
      button('Save for later', 'btn btn-ghost', () =>
        journeyCall(ctx, { kind: 'journey', action: 'save', ...jobOf(j) }, `Saved ${j.title}.`),
      ),
    );
  return row;
}

function row(ctx: Ctx, j: JobJourney, selected: boolean): HTMLElement {
  const open = el(
    'button',
    { class: 'jh-open', type: 'button', 'aria-label': `Show ${j.title} at ${j.company}`, 'aria-pressed': String(selected) },
    [
      div('jh-row-head', [
        text('span', 'jh-row-title', j.title),
        typeof j.fit === 'number' ? text('span', `jh-fit ${j.fit >= 75 ? 'high' : j.fit >= 55 ? 'mid' : ''}`, `${j.fit}% fit`) : null,
      ]),
      div('jh-row-meta', [chip(j), text('span', '', [j.company, j.location].filter(Boolean).join(' · '))]),
      text('p', 'jh-row-why', j.next.why),
    ],
  );
  open.addEventListener('click', () => {
    writeSelectedJob(j.key);
    ctx.redraw();
  });
  return el('article', { class: selected ? 'jh-row is-selected' : 'jh-row', 'data-job': j.key }, [open, nextActions(ctx, j, true)]);
}

function track(j: JobJourney): HTMLElement {
  const states = milestoneStates(j);
  const lines = [
    j.saved ? `Saved${j.savedAt ? ` ${ago(j.savedAt)}` : ''}` : states[0] === 'skipped' ? 'Not needed' : 'Not saved',
    referralLine(j.referral),
    j.appliedAt ? `Applied ${ago(j.appliedAt)}` : j.queued ? 'In your apply queue' : 'Not yet',
  ];
  return el(
    'ol',
    { class: 'jh-track', 'aria-label': 'Where you are with this job' },
    MILESTONES.map((m, i) =>
      el('li', { class: states[i]! }, [
        el('i', {}, [states[i] === 'done' ? icon('check', 14) : String(i + 1)]),
        text('b', '', m),
        text('span', '', lines[i]!),
      ]),
    ),
  );
}

const PERSON_STATE: Record<string, string> = {
  found: 'Found',
  shortlisted: 'Queued',
  requesting: 'Inviting',
  pending: 'Invited, waiting',
  connected: 'Connected',
  messaging: 'Messaging',
  messaged: 'Messaged',
  attention: 'Needs a look',
  skipped: 'Skipped',
  review: 'Draft to approve',
};

function detail(ctx: Ctx, j: JobJourney | undefined): HTMLElement {
  if (!j)
    return div('card jh-detail', [
      emptyState({ icon: 'briefcase', title: 'Select a job', description: 'Pick a job on the left to see where you stand with it.' }),
    ]);
  const people = [...j.people].sort(
    (a, b) => Number(b.outcome === 'referred') - Number(a.outcome === 'referred') || Number(!!b.outcome) - Number(!!a.outcome),
  );
  return el('aside', { class: 'card jh-detail', 'aria-label': `Selected job: ${j.title} at ${j.company}` }, [
    text('div', 'jh-eyebrow', 'Selected job'),
    text('h2', 'jh-detail-title', j.title),
    text('p', 'jh-detail-sub', [j.company, j.location].filter(Boolean).join(' · ')),
    div('jh-row-meta', [
      chip(j),
      typeof j.fit === 'number' ? text('span', 'jh-fit high', `${j.fit}% fit`) : null,
      j.easyApply ? el('span', { class: 'pill pill-grey' }, ['Easy Apply']) : null,
    ]),
    track(j),
    el('section', { class: `jh-next jh-next-${j.next.kind}`, 'aria-live': 'polite' }, [
      text('div', 'jh-eyebrow', 'Next step'),
      text('p', 'jh-next-why', j.next.why),
      nextActions(ctx, j, false),
    ]),
    j.why ? div('jh-block', [text('h3', 'jh-block-title', 'Why it matches you'), text('p', '', j.why)]) : null,
    div('jh-block', [
      text('h3', 'jh-block-title', `People at ${j.company}`),
      people.length
        ? el(
            'ul',
            { class: 'jh-people' },
            people.map(p =>
              el('li', {}, [
                div('', [text('b', '', p.name), text('span', 'jh-muted', p.headline)]),
                el('span', { class: p.outcome === 'referred' || p.outcome === 'replied' ? 'pill pill-green' : 'pill pill-grey' }, [
                  p.outcome === 'referred' ? 'Will refer you' : p.outcome === 'replied' ? 'Replied' : (PERSON_STATE[p.state] ?? p.state),
                ]),
              ]),
            ),
          )
        : text(
            'p',
            'jh-muted',
            j.referral.asked
              ? 'Looking for recruiters, the hiring team and people you know there…'
              : 'Nobody contacted. “Ask for a referral” finds the right people and drafts each message for your approval.',
          ),
    ]),
    el('details', { class: 'jh-block jh-help', ...(j.stage === 'referred' || j.stage === 'applying' ? { open: true } : {}) }, [
      el('summary', {}, ['How applying works']),
      el(
        'ol',
        { class: 'jh-steps' },
        [
          ['Apply now', 'Opens the job, and the side panel beside it.'],
          ['Referral Scout fills the form', 'From your CV and saved answers, page by page.'],
          ['You answer what only you know', 'Questions appear in the side panel; nothing is guessed.'],
          ['Check the highlighted fields', 'Edit, rewrite or shorten any written answer.'],
          ['You press Submit', 'Nothing is ever submitted for you.'],
          ...(j.referral.champion ? [[`Tell ${j.referral.champion}`, 'So they can put your name forward.']] : []),
        ].map(([t, d]) => el('li', {}, [text('b', '', t!), text('span', 'jh-muted', d!)])),
      ),
    ]),
    div('jh-links', [
      el('a', { href: j.url, target: '_blank', rel: 'noopener noreferrer', class: 'btn-link' }, ['Open the job posting ↗']),
      j.stage !== 'applied'
        ? button('I already applied', 'btn-link', () =>
            journeyCall(ctx, { kind: 'journey', action: 'applied', ...jobOf(j), applied: true }, `Marked as applied: ${j.title}.`),
          )
        : null,
      j.saved
        ? button('Remove from saved', 'btn-link', () => journeyCall(ctx, { kind: 'journey', action: 'unsave', url: j.url }, 'Removed.'))
        : null,
    ]),
  ]);
}

/**
 * Reading the person's own LinkedIn profile comes first, always: searching, scoring and every message start from
 * it, and a person who skipped it was left with an error and no idea where to go. So until it is read, Home is
 * that one step, with the buttons to do it right here.
 */
export function linkedInFirst(ctx: Ctx): HTMLElement {
  const busy = ctx.busyAction === 'network:import';
  const card = div('card jh-linkedin-first', [
    text('div', 'jh-eyebrow', 'Step 1 · required'),
    text('h2', 'jh-first-title', 'Read your LinkedIn profile'),
    text(
      'p',
      'jh-first-sub',
      'Everything starts from your own profile: which jobs fit you, who can refer you, and what your messages say. Sign in to LinkedIn in this browser, then let Referral Scout read your profile. It takes about a minute.',
    ),
    el('ol', { class: 'jh-first-steps' }, [
      el('li', {}, ['Open LinkedIn and sign in to your own account.']),
      el('li', {}, ['Come back here and press “I’ve signed in — read my profile”.']),
    ]),
    div('inline', [
      button('Open LinkedIn to sign in', 'btn', () => ctx.openExternal('https://www.linkedin.com/login')),
      button(
        busy ? 'Reading your profile…' : 'I’ve signed in — read my profile',
        'btn btn-primary',
        () => ctx.runNetwork({ kind: 'network', action: 'import' }),
        { disabled: busy, 'aria-busy': busy, 'data-busy-label': 'Reading your profile…' },
      ),
    ]),
    text('p', 'field-help', 'Referral Scout never asks for or stores your password. Job search unlocks once your profile is read.'),
  ]);
  card.id = 'setup-linkedin';
  return card;
}

export function journeyHome(ctx: Ctx, data: JourneyView | null): HTMLElement {
  if (data && !data.network.profile) return linkedInFirst(ctx);
  const list = data ? journeys({ network: data.network, history: data.history }) : [];
  if (!list.length)
    return div('card', [
      emptyState({
        icon: 'briefcase',
        title: 'No jobs yet',
        description:
          'Find jobs to get a ranked list for your goal, or open any job on LinkedIn and use Apply, Ask for a referral or Save from the side panel.',
        action: button('Find jobs', 'btn btn-primary', () => ctx.runNetwork({ kind: 'network', action: 'findJobs' })),
      }),
    ]);
  let selectedKey = readSelectedJob();
  if (!list.some(j => j.key === selectedKey)) {
    selectedKey = list[0]!.key;
    writeSelectedJob(selectedKey);
  }
  const counts = new Map(GROUPS.map(g => [g.id, list.filter(j => groupOf(j) === g.id).length]));
  const tiles = el(
    'nav',
    { class: 'jh-tiles', 'aria-label': 'Your jobs by stage' },
    [['all', 'All jobs', list.length] as const, ...GROUPS.map(g => [g.id, g.label, counts.get(g.id) ?? 0] as const)].map(
      ([id, label, n]) => {
        const b = el('button', { class: 'jh-tile', type: 'button', 'aria-pressed': String(filter === id) }, [
          text('b', '', String(n)),
          text('span', '', label),
        ]);
        b.addEventListener('click', () => {
          filter = id;
          ctx.redraw();
        });
        return b;
      },
    ),
  );
  const groups = GROUPS.filter(g => filter === 'all' || g.id === filter)
    .map(g => {
      const items = list.filter(j => groupOf(j) === g.id);
      if (!items.length) return null;
      return el('section', { class: 'jh-group' }, [
        div('jh-group-head', [text('h2', 'jh-group-title', `${g.label} · ${items.length}`), text('span', 'jh-muted', g.hint)]),
        ...items.map(j => row(ctx, j, j.key === selectedKey)),
      ]);
    })
    .filter(Boolean) as HTMLElement[];
  return div('jh', [
    tiles,
    div('jh-split', [
      div('jh-list', groups.length ? groups : [text('p', 'jh-muted', 'Nothing here right now.')]),
      detail(
        ctx,
        list.find(j => j.key === selectedKey),
      ),
    ]),
  ]);
}

export const journeyHomeHeader = (ctx: Ctx): { title: string; sub: string; actions: HTMLElement[] } => ({
  title: 'Home',
  sub: 'Your jobs, where you stand with each, and the next step. Applying is always one click away.',
  actions: [
    !ctx.workspace?.connections?.linkedin
      ? // Not a dead button: it goes to the step where the profile is read.
        button('Read your LinkedIn profile to find jobs →', 'btn', () => showLinkedinStep(ctx))
      : ctx.workspace?.jobSearch?.status === 'finding'
        ? button('Searching for jobs…', 'btn', () => ctx.go('jobs'), { disabled: true })
        : button('Find more jobs', 'btn', () => ctx.runNetwork({ kind: 'network', action: 'findJobs' })),
  ],
});
