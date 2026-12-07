/** Jobs and Saved screens: the company shortlist, one card per job, and remembered people and jobs. */
import { board, outcomeLabels, wasAsked } from './pipeline';
import { nextStep } from './next-step';
import {
  type NetworkState,
  type NetworkContact,
  dueReminders,
  staleRequests,
  jobStatuses,
  type JobStatus,
  type SavedItem,
  SAFE,
} from '../shared/network';
import { referralAsk, referralNote, referralPlan } from '../shared/referral';
import { fill, type FoundJob, type JobSearch } from '../shared/jobsearch';
import { seenLabels, seenSentence } from '../shared/domain/job-memory';
import { canonicalCompany, canonicalJobUrl } from '../shared/domain/job';
import { resolveJobApplyStatus, STRATEGY_ORDER_LABELS, type StrategyOrder } from '../shared/apply-status';
import { node, link, button, act, kit, accordion, flags, ui, stateLabels, confirmPanelAction } from './core';
import { latestApplyDetect, startApplyForJob } from './apply';
import { personCard } from './people';

/* People and jobs remembered with the button on LinkedIn pages: reminders, job progress and old requests. */
export const jobLabels: Record<JobStatus, string> = {
  saved: 'Saved',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  rejected: 'Rejected',
};
export const dayLabel = (t: number): string => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export function savedCard(item: SavedItem, due: boolean): HTMLElement {
  const card = node('article', '', due ? 'person due' : 'person'),
    info = node('div');
  info.append(link(item.title, item.url, 'person-name'), node('p', item.subtitle, 'muted small clamp'));
  card.append(info);
  const badges = node('div', '', 'meta');
  const relation: Record<string, string> = { pending: 'Request pending', connected: 'Connected', 'not-connected': 'Not connected' };
  if (item.type === 'post') {
    badges.append(node('span', `Feed · ${item.applyMethodLabel || 'Hiring Post'}`, 'badge review'));
    if (item.company) badges.append(node('span', item.company, 'chip'));
    if (item.author) badges.append(node('span', `by ${item.author}`, 'chip'));
  }
  if ((item.type === 'job' || item.type === 'post') && item.status && item.status !== 'saved')
    badges.append(
      node(
        'span',
        `${jobLabels[item.status]} ${dayLabel(item.statusAt ?? item.savedAt)}`,
        `badge ${item.status === 'rejected' ? '' : item.status === 'applied' ? 'review' : 'connected'}`,
      ),
    );
  if (item.acceptedAt) badges.append(node('span', `Accepted ${dayLabel(item.acceptedAt)}`, 'badge connected'));
  else if (item.type === 'person' && item.relation && relation[item.relation])
    badges.append(node('span', relation[item.relation]!, item.relation === 'pending' ? 'badge review' : 'badge'));
  if (item.remindAt)
    badges.append(node('span', due ? 'Reminder due' : `Reminder ${dayLabel(item.remindAt)}`, due ? 'badge attention' : 'chip'));
  badges.append(node('span', `Saved ${dayLabel(item.savedAt)}`, 'chip'));
  card.append(badges);
  if (item.warning) {
    const warn = node('div', `⚠ Author rule: ${item.warning}`, 'reason');
    warn.style.cssText =
      'background:#fef3c7;border:1px solid #f59e0b;color:#92400e;border-radius:8px;padding:7px 9px;font-weight:600;margin:6px 0';
    card.append(warn);
  }
  if (item.note) card.append(node('p', item.note, 'reason'));
  const update = (patch: object, done: string) => act({ kind: 'network', action: 'updateSaved', url: item.url, ...patch }, done);
  const controls = node('div', '', 'saved-controls');
  const pick = (label: string, options: [string, string][], value: string, onPick: (v: string) => Promise<void>): void => {
    const wrap = node('label', '', 'mini'),
      select = node('select');
    wrap.append(node('span', label), select);
    for (const [v, text] of options) {
      const o = node('option', text);
      o.value = v;
      select.append(o);
    }
    select.value = value;
    select.addEventListener('change', () => {
      void onPick(select.value);
    });
    controls.append(wrap);
  };
  if (item.type === 'job' || item.type === 'post')
    pick(
      'Progress',
      jobStatuses.map(st => [st, jobLabels[st]] as [string, string]),
      item.status ?? 'saved',
      v => update({ status: v }, `${item.title}: marked ${jobLabels[v as JobStatus].toLowerCase()}.`),
    );
  pick(
    'Remind me',
    [
      ['', item.remindAt ? `On ${dayLabel(item.remindAt)}` : 'No reminder'],
      ['1', 'Tomorrow'],
      ['3', 'In 3 days'],
      ['5', 'In 5 days'],
      ['7', 'In a week'],
      ['14', 'In 2 weeks'],
      ...(item.remindAt ? [['off', 'Turn off'] as [string, string]] : []),
    ],
    '',
    v =>
      v === ''
        ? Promise.resolve()
        : update({ remindDays: v === 'off' ? null : Number(v) }, v === 'off' ? 'Reminder turned off.' : `Reminder set for ${item.title}.`),
  );
  card.append(controls);
  const noteBox = node('details', '', 'inline'),
    noteEdit = node('textarea', '', 'draft');
  noteEdit.value = item.note;
  noteEdit.rows = 2;
  noteEdit.maxLength = 300;
  noteEdit.placeholder = 'Why are you keeping this? What do you want to do next?';
  noteEdit.addEventListener('input', () => {
    flags.dirty = true;
  });
  noteBox.append(
    node('summary', item.note ? 'Edit note' : 'Add a note'),
    noteEdit,
    button('Save note', () => update({ note: noteEdit.value }, 'Note saved.'), 'btn sm'),
  );
  const actions = node('div', '', 'person-actions');
  if (item.type === 'post') {
    if (item.pitch) {
      const pitchBox = node('textarea', '', 'draft');
      pitchBox.value = item.pitch;
      pitchBox.rows = 3;
      pitchBox.setAttribute('aria-label', `Draft pitch for ${item.title}`);
      card.append(pitchBox);
      actions.append(
        button(
          'Copy pitch',
          async () => {
            await navigator.clipboard?.writeText(pitchBox.value).catch(() => undefined);
          },
          'btn sm primary',
        ),
      );
    }
    if (item.email) actions.append(link(`Email ${item.email}`, `mailto:${item.email}`, 'btn sm'));
    else if (item.applyUrl) actions.append(link('Open apply link', item.applyUrl, 'btn sm'));
    else if (item.authorProfile) actions.append(link(`Message ${item.author || 'Author'}`, item.authorProfile, 'btn sm'));
  }
  if (due) actions.append(button('Done', () => update({ remindDays: null }, 'Reminder cleared.'), 'btn sm primary'));
  actions.append(
    button(
      'Forget',
      async () => {
        if (
          await confirmPanelAction({
            title: `Remove ${item.title} from Saved?`,
            description: 'Any saved reminder and personal notes for this item will be cleared.',
            confirmLabel: 'Forget',
            tone: 'danger',
          })
        )
          await act({ kind: 'network', action: 'forget', url: item.url }, `${item.title} removed from Saved.`);
      },
      'btn sm ghost danger',
    ),
  );
  card.append(noteBox, actions);
  return card;
}
export function buildSaved(s: NetworkState): HTMLElement {
  const panel = node('div'),
    items = s.saved ?? [],
    due = dueReminders(s),
    stale = staleRequests(s);
  const section = (title: string, help: string): void => {
    panel.append(node('h2', title, 'section-title'));
    if (help) panel.append(node('p', help, 'field-help section-help'));
  };
  if (due.length) {
    section(`Due now (${due.length})`, 'You asked to be reminded about these.');
    for (const item of due) panel.append(savedCard(item, true));
  }
  if (stale.length) {
    section(
      `Requests unanswered for over 3 weeks (${stale.length})`,
      'They are unlikely to be accepted now and count against LinkedIn’s limit on pending invitations. Withdraw them on LinkedIn’s own page.',
    );
    const box = node('article', '', 'person');
    for (const r of stale) {
      const row = node('p', '', 'stale-row');
      row.append(link(r.name, r.url, 'person-name'), node('span', `sent ${dayLabel(r.since)}`, 'muted small'));
      box.append(row);
    }
    box.append(link('Open my sent invitations on LinkedIn', 'https://www.linkedin.com/mynetwork/invitation-manager/sent/', 'btn sm'));
    panel.append(box);
  }
  if (!items.length) {
    const e = node('div', '', 'empty');
    e.append(
      node('b', 'Nothing remembered yet'),
      node(
        'span',
        'Save real hiring posts directly from your LinkedIn feed or “Remember” a profile/job. Copy tailored pitches, respect author caveats, and track follow-ups here.',
      ),
    );
    panel.append(e);
    return panel;
  }
  for (const [type, heading] of [
    ['post', 'Feed hiring posts'],
    ['job', 'Jobs'],
    ['person', 'People'],
  ] as const) {
    const group = items.filter(i => i.type === type && !due.includes(i));
    if (!group.length) continue;
    const counts =
      type === 'job'
        ? jobStatuses
            .map(st => [st, group.filter(i => (i.status ?? 'saved') === st).length] as const)
            .filter(([, n]) => n)
            .map(([st, n]) => `${n} ${jobLabels[st].toLowerCase()}`)
            .join(' · ')
        : '';
    section(`${heading} (${group.length})`, counts);
    for (const item of group) panel.append(savedCard(item, false));
  }
  return panel;
}
/* Referrals: one card per job, with the people who can help in order of how much their word counts. */
/* The shortlist: one job per company, best first, the top ones ticked. The person confirms; nothing is contacted before that. */
export const chosen = new Map<string, boolean>();
export let perCompanyChoice = 3;

export function syncChosenFromExternal(
  match: { jobId?: string; canonicalUrl?: string; company?: string; picked: boolean },
  found: readonly FoundJob[],
): void {
  const targetCanon = match.canonicalUrl ? (canonicalJobUrl(match.canonicalUrl) ?? match.canonicalUrl) : '';
  const targetCompany = match.company ? canonicalCompany(match.company) : '';
  let matchedByUrl = false;
  for (const j of found) {
    const fCanon = canonicalJobUrl(j.url) ?? j.url;
    if ((match.jobId && j.id === match.jobId) || (targetCanon && fCanon === targetCanon)) {
      chosen.set(j.id, match.picked);
      matchedByUrl = true;
    }
  }
  if (!matchedByUrl && targetCompany) {
    for (const j of found) {
      if (canonicalCompany(j.company) === targetCompany) chosen.set(j.id, match.picked);
    }
  }
}

/* ---------- discovery memory: what was held back, and why ---------- */
/** Re-runs the search with history included. Opt-in, one run at a time; it never becomes the default. */
const includeSeenButton = (): HTMLElement =>
  button(
    'Search again including jobs you have seen',
    () => act({ kind: 'network', action: 'findJobs', includeSeen: true }, 'Searching again, including jobs you have already been shown.'),
    'btn sm ghost',
  );

/** The held-back listings, folded away. Shown rather than silently dropped, so suppression can be audited. */
function heldBackPanel(search: JobSearch): HTMLElement | null {
  const held = search.heldBack ?? [];
  if (!held.length) return null;
  const d = accordion(
    'held-back',
    `Previously shown: ${held.length} ${held.length === 1 ? 'opportunity' : 'opportunities'} not repeated here`,
  );
  for (const h of held) {
    const row = node('p', '', 'field-help');
    row.append(node('span', seenLabels[h.verdict], 'chip'), node('span', ` ${h.title} · ${h.company} — ${h.why} `));
    row.append(link('View job ↗', h.url, 'job-open'));
    d.body.append(row);
  }
  d.body.append(includeSeenButton());
  return d.box;
}

/**
 * UI state 2 of section 10: everything that matched has been judged before. Rendered in place of the chooser, which
 * would otherwise show nothing at all and leave the person thinking the search broke.
 */
export function allSeenPanel(search: JobSearch): HTMLElement {
  const card = node('section', '', 'card');
  const summary = search.seen;
  card.append(
    node('p', 'Step 2 of 5 · nothing new', 'eyebrow'),
    node('h2', 'No new opportunities this time', 'card-title'),
    node('p', summary ? seenSentence(summary, 0) : 'Everything this search found has already been shown to you.', 'card-sub'),
    node(
      'p',
      'Your discovery history is kept, so nothing has been lost. Widen your target roles or location in Settings, or look back over what was found before.',
      'field-help',
    ),
  );
  const held = heldBackPanel(search);
  if (held) card.append(held);
  else card.append(includeSeenButton());
  card.append(button('Close this list', () => act({ kind: 'network', action: 'cancelJobSearch' }, 'List closed.'), 'btn sm ghost'));
  return card;
}

export function jobChooser(search: JobSearch): HTMLElement {
  const card = node('section', '', 'card'),
    list = node('div', '', 'job-list');
  const isOn = (id: string, fallback: boolean): boolean => chosen.get(id) ?? fallback;
  const go = button(
    '',
    async () => {
      const ids = search.found
        .filter(j => isOn(j.id, j.picked))
        .map(j => j.id)
        .slice(0, 20);
      if (!ids.length) throw new Error('Tick at least one company.');
      ui.tab = 'home'; // back to Home, where the search for people is shown step by step
      await act(
        { kind: 'network', action: 'pickJobs', ids, perCompany: perCompanyChoice },
        `${ids.length} ${ids.length === 1 ? 'company' : 'companies'} chosen. Finding who can refer you.`,
      );
      chosen.clear();
    },
    'btn primary block savebar',
  );
  const count = (): void => {
    const n = search.found.filter(j => isOn(j.id, j.picked)).length;
    go.textContent = n ? `Find referrers at ${n} ${n === 1 ? 'company' : 'companies'}` : 'Tick at least one company';
    go.disabled = !n || n > 20;
    // Say plainly what this choice means in invitations, and warn when it is more than a careful day's worth.
    const total = n * perCompanyChoice;
    caution.hidden = n <= SAFE.companies && total <= SAFE.daily;
    caution.textContent = `${n} companies × ${perCompanyChoice} people is up to ${total} invitations. LinkedIn does not allow automated activity and flags accounts that send many invitations quickly, so these go out slowly, within your daily limit, over several days. ${SAFE.companies} companies at a time is the careful choice.`;
  };
  const caution = node('p', '', 'callout');
  card.append(
    node('p', 'Step 2 of 5 · your turn', 'eyebrow'),
    node(
      'h2',
      search.seen && !search.seen.includeSeen && search.seen.suppressed ? 'New opportunities' : 'Shortlist your jobs',
      'card-title',
    ),
    node(
      'p',
      'One job per company, best match first. Keep the ones you want to pursue for referrals and applying; skip the rest.',
      'card-sub',
    ),
  );
  if (search.seen) card.append(node('p', seenSentence(search.seen, search.found.length), 'callout'));
  const triageBar = node('div', '', 'triage-bar');
  triageBar.append(
    button(
      'Keep top matches',
      async () => {
        search.found.forEach((j, idx) => chosen.set(j.id, idx < 10 && (!!j.prioritized || j.score > 0)));
        list.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((b, idx) => {
          const j = search.found[idx];
          if (j) b.checked = chosen.get(j.id) ?? false;
        });
        count();
      },
      'btn sm',
    ),
    button(
      'Clear all',
      async () => {
        search.found.forEach(j => chosen.set(j.id, false));
        list.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach(b => {
          b.checked = false;
        });
        count();
      },
      'btn sm ghost',
    ),
  );
  card.append(triageBar);
  for (const job of search.found) {
    const row = node('label', '', 'job-row'),
      box = node('input'),
      text = node('div');
    box.type = 'checkbox';
    box.checked = isOn(job.id, job.picked);
    box.addEventListener('change', () => {
      chosen.set(job.id, box.checked);
      flags.dirty = true;
      count();
    });
    text.append(link(job.title, job.url, 'job-title'), node('span', `${job.company} · ${job.location}`, 'muted small'));
    if (job.prioritized)
      text.append(
        node(
          'span',
          job.basis === 'degree' && job.matched?.length
            ? `Matches your qualification: ${job.matched.join(', ')}`
            : job.basis === 'experience'
              ? 'Fits your experience'
              : job.matched?.length
                ? `Fits your field: ${job.matched.join(', ')}`
                : 'Fits your background',
          'badge attention',
        ),
      );
    // The reason behind the ranking, so it can be checked rather than taken on trust.
    if (job.prioritized && job.why) text.append(node('span', job.why, 'muted small'));
    // Flagged rather than hidden: on a job card's evidence a second real requisition at one employer is
    // indistinguishable from a duplicate, and the person is the one who can tell them apart.
    if (job.seen === 'possible-duplicate')
      text.append(node('span', `${seenLabels['possible-duplicate']} — check it is not one you have already seen`, 'badge review'));
    if (job.insight) text.append(node('span', job.insight, 'badge connected'));
    // Where it came from, when that is not LinkedIn, and every other board the same vacancy turned up on.
    if (job.source && job.source !== 'linkedin') text.append(node('span', `via ${job.sourceName ?? job.source}`, 'badge'));
    if (job.alsoOn?.length) text.append(node('span', `Also on ${job.alsoOn.map(a => a.name).join(', ')}`, 'muted small'));
    if (job.promoted) text.append(node('span', 'Promoted by the employer', 'badge'));
    row.append(box, text, link('View job ↗', job.url, 'job-open'));
    list.append(row);
  }
  const per = node('label', '', 'mini'),
    select = node('select');
  per.append(node('span', 'Invitations per company'), select);
  for (const n of [3, 4, 5]) {
    const o = node('option', `${n} people`);
    o.value = String(n);
    select.append(o);
  }
  select.value = String(perCompanyChoice);
  select.addEventListener('change', () => {
    perCompanyChoice = Number(select.value);
    count();
  });
  count();
  if (search.dropped?.length) {
    const d = node('details', '', 'inline');
    d.append(
      node(
        'summary',
        `ChatGPT removed ${search.dropped.length} ${search.dropped.length === 1 ? 'listing' : 'listings'} (adverts or poor matches)`,
      ),
    );
    for (const x of search.dropped) d.append(node('p', `${x.title} · ${x.company}: ${x.why}`, 'field-help'));
    card.append(d);
  }
  const held = heldBackPanel(search);
  if (held) card.append(held);
  card.append(
    list,
    per,
    node(
      'p',
      'People you already know at a company are messaged on top of this number. LinkedIn allows roughly 100 invitations a week, so fewer, better-chosen people go further.',
      'field-help',
    ),
    go,
    button('Close this list', () => act({ kind: 'network', action: 'cancelJobSearch' }, 'List closed.'), 'btn sm ghost'),
  );
  go.before(caution);
  return card;
}
export function buildReferrals(s: NetworkState): HTMLElement {
  const panel = node('div'),
    jobs = s.referralJobs ?? [],
    search = s.jobSearch;
  if (search?.status === 'finding')
    panel.append(
      node(
        'p',
        search.ranking
          ? `Reading and ranking job descriptions against your qualifications: ${search.ranking.done} of ${search.ranking.total}. Use \u201cChoose now\u201d on Home to stop early.`
          : s.plan
            ? `Searching for jobs: title ${Math.min(search.cursor + 1, s.plan.terms.length)} of ${s.plan.terms.length}. ${search.found.length} jobs read so far.`
            : 'Planning the search…',
        'callout',
      ),
    );
  const choosing = !!search && search.status !== 'finding' && search.found.length > 0;
  if (choosing) panel.append(jobChooser(search!));
  // Nothing new, but something was held back: say so. An empty panel here is what makes suppression look like a bug.
  else if (search && search.status === 'choosing' && (search.seen?.suppressed ?? 0) > 0) panel.append(allSeenPanel(search));
  // While companies are being chosen, everything already in progress is folded away below the list.
  const rest =
      choosing && jobs.length ? accordion('progress', `Already in progress: ${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}`) : null,
    target = rest ? rest.body : panel;
  if (rest) panel.append(rest.box);
  const applyDetect = latestApplyDetect();
  const applyHistory = applyDetect?.history ?? [];
  const applySession = applyDetect?.session ?? null;
  const pipeline = board(s, kit, applyHistory);
  if (pipeline) target.append(pipeline);

  // Recommended workflow order (referral-first by default, user-overridable)
  if (jobs.length) {
    const order: StrategyOrder = s.strategyOrder ?? 'referral-first';
    const orderBox = node('div', '', 'card strategy-bar');
    const orderRow = node('div', '', 'strategy-row');
    const orderSelect = node('select');
    for (const [val, meta] of Object.entries(STRATEGY_ORDER_LABELS) as [StrategyOrder, { label: string; hint: string }][]) {
      const o = node('option', meta.label);
      o.value = val;
      orderSelect.append(o);
    }
    orderSelect.value = order;
    orderSelect.setAttribute('aria-label', 'Application and referral order');
    orderSelect.addEventListener('change', () => {
      void act({ kind: 'network', action: 'setStrategyOrder', order: orderSelect.value as StrategyOrder });
    });
    orderRow.append(node('span', 'Order', 'eyebrow'), orderSelect);
    orderBox.append(orderRow, node('p', STRATEGY_ORDER_LABELS[order].hint, 'muted small'));
    target.append(orderBox);
  }

  // Queue status is unified on the campaign runner (see top Campaign card).
  if ((s.applyQueue ?? []).length) {
    const qBox = node('section', '', 'card queue-bar');
    qBox.append(
      node('b', 'Applications are managed in the Campaign Queue'),
      node('p', 'Your queued applications run automatically in the background and pause whenever something needs you.', 'muted small'),
    );
    target.append(qBox);
  }
  if (s.plan) {
    const d = node('details', '', 'inline');
    d.append(
      node('summary', `Search plan (${s.plan.source === 'chatgpt' ? 'from ChatGPT' : 'built-in'})`),
      node('p', `Job titles searched: ${s.plan.terms.join(', ')}`, 'field-help'),
      node('p', `Large companies: ${s.plan.titles.large.join(', ')}`, 'field-help'),
      node('p', `Mid-size: ${s.plan.titles.mid.join(', ')}`, 'field-help'),
      node('p', `Small: ${s.plan.titles.small.join(', ')}`, 'field-help'),
    );
    panel.append(d);
  }
  if (!jobs.length && !search) {
    const e = node('div', '', 'empty');
    e.append(
      node('b', 'No jobs yet'),
      node(
        'span',
        'Press “Find jobs and referrals” on Home to search LinkedIn and your signed-in job sites for your target roles. Or open any job on LinkedIn and use “Ask for referrals” or “My connections here” at the bottom left of the page.',
      ),
    );
    panel.append(e);
    return panel;
  }
  // The whole funnel in one line, so progress is visible without opening every company.
  if (jobs.length) {
    const tied = s.contacts.filter(p => !!p.referralJob),
      invited = tied.filter(p => !!p.requestedAt || ['pending', 'connected', 'messaged'].includes(p.state)).length,
      waitingOnYou = tied.filter(p => p.state === 'review' && !p.approved).length,
      applied = jobs.filter(j => !!j.applied).length;
    panel.append(
      node(
        'p',
        `${jobs.length} ${jobs.length === 1 ? 'company' : 'companies'} · ${tied.length} people found · ${invited} invited · ${applied} applied${waitingOnYou ? ` · ${waitingOnYou} waiting for your approval` : ''}`,
        'callout',
      ),
    );
  }
  for (const job of jobs) {
    // One person is tied to one job; for a second job at the same company they are still shown, so nobody looks missing.
    const sameCompany = new Set(jobs.filter(j => j.company.toLowerCase() === job.company.toLowerCase()).map(j => j.url));
    const people = s.contacts
      .filter(p => !!p.referralJob && sameCompany.has(p.referralJob))
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const { box, body } = accordion(
      `ref:${job.url}`,
      `${job.title} · ${job.company}`,
      job.finishedAt ? String(people.length) : 'searching…',
    );
    const applyStatus = resolveJobApplyStatus(job, { history: applyHistory, session: applySession });
    const meta = node('div', '', 'meta');
    meta.append(
      link('View job ↗', job.url, 'job-open'),
      node('span', job.mode === 'referral' ? 'Referrals' : 'Listing only', 'chip'),
      ...(job.sourceName ? [node('span', `via ${job.sourceName}`, 'badge')] : []),
      node(
        'span',
        `Apply: ${applyStatus.label}`,
        `badge ${applyStatus.stage === 'applied' || applyStatus.stage === 'submitted' ? 'connected' : applyStatus.stage === 'needs-review' || applyStatus.stage === 'filling' ? 'review' : applyStatus.stage === 'failed' ? 'attention' : ''}`,
      ),
    );
    const steps = referralPlan(job).length;
    if (!job.finishedAt)
      meta.append(
        node(
          'span',
          job.companyUrl && !job.companyId && !job.idTried
            ? 'Finding the company…'
            : `Searching: step ${Math.min(job.cursor + 1, steps)} of ${steps}`,
          'badge review',
        ),
      );
    const first = people.filter(p => p.degree === 1).length;
    if (people.length) meta.append(node('span', `${first} you know · ${people.length - first} to invite`, 'chip'));
    body.append(meta, node('p', nextStep(job, people, applyStatus.stage), 'next-step'));
    if (job.sizeText)
      meta.append(
        node(
          'span',
          `${job.sizeText}${job.size ? ` · ${job.size === 'large' ? 'large: recruiters, HR, team leads' : job.size === 'small' ? 'small: founders, heads' : 'mid-size'}` : ''}`,
          'chip',
        ),
      );
    if (job.strategy) {
      const kind: Record<string, string> = {
        enterprise: 'Large company',
        mid: 'Mid-size company',
        scaleup: 'Scale-up',
        startup: 'Startup',
      };
      const plan = node('details', '', 'inline');
      plan.append(
        node('summary', `${kind[job.strategy.type]}: who to ask (${job.strategy.source === 'chatgpt' ? 'ChatGPT' : 'built-in'})`),
        node('p', job.strategy.why, 'field-help'),
        node('p', `Asking: recruiters and HR, ${job.strategy.titles.join(', ')}`, 'field-help'),
      );
      if (job.strategy.avoid.length) plan.append(node('p', `Not asking strangers who are: ${job.strategy.avoid.join(', ')}`, 'field-help'));
      body.append(plan);
    } else if (job.mode === 'referral' && !job.strategyTried && !job.finishedAt)
      body.append(node('p', 'Waiting for ChatGPT’s plan for this company…', 'field-help'));
    if (job.error)
      body.append(
        node(
          'p',
          `This company was closed early: LinkedIn pages could not be read (${job.error}). People found before that are listed.`,
          'callout',
        ),
      );
    if (job.waiting) {
      // The one question per company: people already known may be enough.
      const ask = node('div', '', 'callout');
      ask.append(
        node(
          'span',
          `You already know ${job.known ?? 'some'} ${job.known === 1 ? 'person' : 'people'} here. Ask only them, or also look for people whose referral carries more weight?`,
        ),
        button(
          'Ask only them',
          () =>
            act(
              { kind: 'network', action: 'referralDecision', url: job.url, widen: false },
              `${job.company}: messaging the people you know.`,
            ),
          'btn sm primary',
        ),
        button(
          'Also find stronger',
          () =>
            act(
              { kind: 'network', action: 'referralDecision', url: job.url, widen: true },
              `${job.company}: looking for stronger referrers too.`,
            ),
          'btn sm',
        ),
      );
      body.append(ask);
    }
    if (job.mode === 'connections' && job.finishedAt && people.some(p => p.state === 'found'))
      body.append(
        node(
          'p',
          'Nobody has been contacted. Press “Ask for a referral” on the people you want to approach; the strongest are at the top.',
          'field-help',
        ),
      );
    if (job.mode === 'referral' && job.finishedAt && people.length)
      body.append(
        node(
          'p',
          `People you already know here get a message. The strongest ${job.decision === 'known' ? 0 : (job.perCompany ?? 3)} others get an invitation. Sends are a few seconds apart and within your daily limits; everyone else is listed below with a button.`,
          'field-help',
        ),
      );
    if (job.mode === 'referral' && !s.active && people.some(p => ['shortlisted', 'connected'].includes(p.state)))
      body.append(node('p', 'Outreach is paused, so nothing is being sent. Press “Resume sending” on Home to continue.', 'field-help'));
    if (!people.length)
      body.append(
        node(
          'p',
          job.finishedAt
            ? job.mode === 'connections'
              ? 'You have no 1st-degree connections at this company. On the job page, press “Ask for referrals” to find its recruiters, the team and people you share connections with.'
              : 'Nobody suitable was found at this company.'
            : 'Results appear here as each search finishes.',
          'muted small',
        ),
      );
    if (job.mode === 'referral' && s.profile) {
      // What goes out in your name at this company, before it goes: the exact wording, with a sample name.
      const me = s.profile.name,
        sample = { name: 'Priya Sharma', category: 'recruiter' },
        words = { firstName: 'Priya', myFirstName: me.split(/\s+/)[0] ?? me, title: job.title, company: job.company, jobUrl: job.url },
        wording = {
          note: job.strategy?.note ?? s.plan?.note,
          ask: job.strategy?.ask ?? s.plan?.ask,
          followUp: job.strategy?.followUp ?? s.plan?.followUp,
        };
      const preview = node('details', '', 'inline');
      preview.append(node('summary', 'Preview what will be sent'));
      for (const [label, text] of [
        [
          'Connection note, to people you do not know yet',
          wording.note ? fill(wording.note, words) : referralNote(job, sample, me, 200, s.profile.headline),
        ],
        [
          'Message to people you already know',
          wording.ask ? fill(wording.ask, words) : referralAsk(job, sample, me, false, s.profile.headline),
        ],
        [
          'Follow-up once someone accepts',
          wording.followUp ? fill(wording.followUp, words) : referralAsk(job, sample, me, true, s.profile.headline),
        ],
      ] as const)
        preview.append(node('p', label, 'field-help'), node('div', text, 'bubble'));
      preview.append(
        node(
          'p',
          'Shown for a sample person called Priya; each person gets their own name. To change the wording for one person, open their line below.',
          'field-help',
        ),
      );
      body.append(preview);
    }
    // People in the order that matters: who answered, who was asked, who is queued, who was only found.
    const groups: [string, (p: NetworkContact) => boolean][] = [
      ['Replied', p => !!p.outcome],
      ['Needs you', p => p.state === 'attention' || (p.state === 'review' && !p.approved)],
      ['Asked, waiting for an answer', p => wasAsked(p)],
      ['In the queue', p => ['shortlisted', 'review', 'requesting', 'messaging', 'connected'].includes(p.state)],
      ['Found, not contacted', p => p.state === 'found'],
      ['Skipped', p => p.state === 'skipped'],
    ];
    const placed = new Set<string>();
    for (const [label, test] of groups) {
      const members = people.filter(p => !placed.has(p.url) && test(p));
      if (!members.length) continue;
      body.append(node('h3', `${label} (${members.length})`, 'group-title'));
      for (const p of members) {
        placed.add(p.url);
        const row = node('details', '', 'person-row'),
          summary = node('summary'),
          who = node('span', '', 'person-row-who');
        // The name opens their LinkedIn profile in a new tab; the rest of the row opens the details below.
        const name = link(p.name, p.url, 'person-row-name');
        name.title = `Open ${p.name}'s LinkedIn profile`;
        name.addEventListener('click', e => e.stopPropagation());
        who.append(name, node('span', p.headline, 'muted small'));
        summary.append(
          who,
          node('span', p.outcome ? outcomeLabels[p.outcome] : stateLabels[p.state], `badge ${p.outcome ? 'connected' : p.state}`),
        );
        row.open = label === 'Needs you';
        row.append(summary, personCard(s, p));
        body.append(row);
      }
    }
    const control = node('div', '', 'person-actions');
    if (job.finishedAt === undefined)
      control.append(button('Stop searching here', () => act({ kind: 'network', action: 'skipCompany', url: job.url }), 'btn sm'));
    if (people.some(p => ['shortlisted', 'review'].includes(p.state)))
      control.append(
        button('Stop asking here', () => act({ kind: 'network', action: 'stopCompany', url: job.url }), 'btn sm ghost danger'),
      );
    if (control.childElementCount) body.append(control);
    const applyActions = node('div', '', 'person-actions');
    const isQueued = (s.applyQueue ?? []).includes(job.url);
    if (applyStatus.stage !== 'applied' && applyStatus.stage !== 'submitted') {
      const applyLabel =
        applyStatus.stage === 'needs-review' ? 'Resume review' : applyStatus.stage === 'failed' ? 'Retry fill' : 'Apply now';
      applyActions.append(
        button(
          applyLabel,
          async () => {
            await act(
              { kind: 'network', action: 'queueJobsForApply', urls: [job.url] },
              `${job.company}: added to top of application queue.`,
            );
            await startApplyForJob({ url: job.url, title: job.title, company: job.company, location: job.location });
          },
          'btn sm primary',
          'Opening…',
        ),
        button(
          isQueued ? 'Queued ✓' : 'Queue',
          () =>
            act(
              isQueued
                ? { kind: 'network', action: 'dequeueJobForApply', url: job.url }
                : { kind: 'network', action: 'queueJobsForApply', urls: [job.url] },
              isQueued ? `${job.company}: removed from queue.` : `${job.company}: added to application queue.`,
            ),
          `btn sm${isQueued ? ' choice on' : ''}`,
        ),
      );
    }
    applyActions.append(
      button(
        applyStatus.stage === 'applied' ? 'Applied ✓ (undo)' : 'Mark applied',
        () => act({ kind: 'network', action: 'jobApplied', url: job.url, applied: applyStatus.stage !== 'applied' }),
        applyStatus.stage === 'applied' ? 'btn sm' : 'btn sm ghost',
      ),
    );
    body.append(applyActions);
    body.append(
      button(
        'Remove this job',
        async () => {
          if (
            await confirmPanelAction({
              title: `Remove ${job.title} at ${job.company}?`,
              description: 'Removes this job from Referrals. People already contacted remain on your People list.',
              confirmLabel: 'Remove job',
              tone: 'danger',
            })
          )
            await act({ kind: 'network', action: 'removeReferralJob', url: job.url }, 'Job removed from Referrals.');
        },
        'btn sm ghost danger',
      ),
    );
    target.append(box);
  }
  return panel;
}
