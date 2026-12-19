/**
 * Side panel: jobs as journeys.
 *
 * Every job the person has met is drawn from one model (`shared/journey`), so a job looks the same on Home, in the
 * Jobs list, on its own screen and on the dashboard. A job's screen answers three questions in order: which job is
 * this, where do I stand with it, and what do I do next. Applying is always on offer; a referral is a step the person
 * can add before it, never a gate in front of it.
 */
import { node, icon, button, notify, ui, flags, rerender, ago, link, request, confirmPanelAction } from './core';
import { activeReferrals, referralProgress, REFERRAL_STEPS, type ReferralProgress } from '../shared/referral-progress';
import { personCard } from './people';
import { applyHome, latestApplyDetect, openApplicationFor, stopApplication } from './apply';
import {
  GROUPS,
  MILESTONES,
  STAGE_LABEL,
  groupOf,
  descriptionIds,
  jobKey,
  journeys,
  milestoneStates,
  readSelectedJob,
  referralLine,
  writeSelectedJob,
  guideStep,
  type GroupId,
  type JobJourney,
} from '../shared/journey';
import { pickable, searchesThisMonth, topPickEach, type NetworkContact, type NetworkState } from '../shared/network';
import type { ReferralJob } from '../shared/referral';
import { read } from '../storage/state';
import type { Detect } from '../background/apply';
import type { JourneyRequest, JourneyView } from '../background/journey-actions';

/* ---------- data ---------- */
export function panelJourneys(s: NetworkState): JobJourney[] {
  return journeys({ network: s, history: latestApplyDetect()?.history ?? [] });
}

async function journeyRequest(req: JourneyRequest): Promise<JourneyView> {
  const reply = (await chrome.runtime.sendMessage(req)) as { ok: boolean; data?: JourneyView; error?: string };
  if (!reply?.ok || !reply.data) throw new Error(reply?.error || 'The extension did not respond. Reload it and retry.');
  return reply.data;
}
const jobOf = (j: JobJourney) => ({ url: j.url, title: j.title, company: j.company, location: j.location });
async function journeyAct(req: JourneyRequest, done: string): Promise<void> {
  const view = await journeyRequest(req);
  rerender(view.network);
  notify('success', done);
  flags.spoke = true;
}

/* ---------- navigation to a job ---------- */
let previousTab: typeof ui.tab = 'home';
let go: (tab: typeof ui.tab) => void = () => undefined;
/** Set by the side panel shell so a job row can switch screens. */
export function bindNavigation(setTab: (tab: typeof ui.tab) => void): void {
  go = setTab;
}
export function openJob(key: string): void {
  if (ui.tab !== 'job') previousTab = ui.tab;
  writeSelectedJob(key);
  // The job's screen is built from the selection, so it is rebuilt rather than only shown.
  ui.tab = 'job';
  if (flags.last) rerender(flags.last);
  document.scrollingElement?.scrollTo({ top: 0 });
}
export function closeJob(): void {
  go(previousTab === 'job' ? 'home' : previousTab);
}

/* ---------- actions ---------- */
/*
 * "Apply now" keeps the person in the job list (13 Dec 2026). It used to fill at once and jump to Home, while the
 * person was still looking through jobs. Now it only opens the form, and the job's row opens in place on Jobs with
 * three choices: fill it, skip it and see the next job, or get a referral first. The other jobs stay below.
 */
let applying: { key: string; tabId?: number; opened: boolean } | undefined;
let lastShownKeys: string[] = [];
let landOn: string | undefined; // the row to scroll to after the next draw of the list
/** True while a job's application is open inside the Jobs list, so Home does not draw the same card. */
export const applyInJobs = (): boolean => !!applying;
export async function applyNow(j: JobJourney): Promise<void> {
  writeSelectedJob(j.key);
  const before = new Set((await chrome.tabs?.query({}).catch(() => []))?.map(t => t.id) ?? []);
  const d = await openApplicationFor(jobOf(j));
  applying = { key: j.key, ...(d.tabId !== null ? { tabId: d.tabId } : {}), opened: d.tabId !== null && !before.has(d.tabId) };
  flags.spoke = true;
  // The row must be in the list on screen: a search or filter that hides it is cleared.
  if (!matchesJobsView(j) || (jobsFilter !== 'all' && groupOf(j) !== jobsFilter)) {
    jobsView.q = '';
    jobsView.quick.clear();
    jobsFilter = 'all';
  }
  landOn = j.key;
  // Rebuilt, not only shown: the row has to open in place, and Jobs may already be the screen on show.
  ui.tab = 'referrals';
  if (flags.last) rerender(flags.last);
  else go('referrals');
}
/** Leaves this job for now: its form tab closes (if Apply opened it) and the next job in the list is shown. */
async function skipToNext(j: JobJourney): Promise<void> {
  const was = applying;
  applying = undefined;
  if (was?.tabId !== undefined) {
    await stopApplication(was.tabId);
    if (was.opened) await chrome.tabs?.remove(was.tabId).catch(() => undefined);
  }
  const at = lastShownKeys.indexOf(j.key);
  const next = lastShownKeys.slice(at + 1).find(k => k !== j.key) ?? lastShownKeys.find(k => k !== j.key);
  if (next) {
    writeSelectedJob(next);
    landOn = next;
  }
  flags.spoke = true;
  notify('info', `${j.title} stays under To decide. ${next ? 'Here is the next job.' : 'That was the last job in this list.'}`);
  if (flags.last) rerender(flags.last);
}
/** The open row's controls: the application card itself, then the two ways not to fill it now. */
function applyInline(j: JobJourney): HTMLElement {
  const box = node('div', '', 'jr-apply-inline');
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', `Applying to ${j.title} at ${j.company}`);
  box.append(
    node('p', `The application for ${j.company} is open in a new tab. Nothing is filled until you choose.`, 'jr-apply-inline-lead'),
    applyHome(),
  );
  const row = node('div', '', 'jr-apply-choices');
  row.append(button('Skip it, see the next job', () => skipToNext(j), 'btn sm', 'Skipping…'));
  if (!j.referral.asked)
    row.append(
      button(
        'Get a referral before applying',
        async () => {
          applying = undefined;
          await askReferral(j);
          notify('info', `Looking for people at ${j.company}. The form stays open in its tab for when someone agrees.`);
        },
        'btn sm',
        'Starting the referral search…',
      ),
    );
  box.append(row);
  return box;
}
const askReferral = (j: JobJourney): Promise<void> =>
  journeyAct(
    { kind: 'journey', action: 'askReferral', ...jobOf(j) },
    `Looking for people at ${j.company} who can refer you. Every message waits for your approval.`,
  );
const toggleSave = (j: JobJourney): Promise<void> =>
  j.saved
    ? journeyAct({ kind: 'journey', action: 'unsave', url: j.url }, 'Removed from saved jobs.')
    : journeyAct({ kind: 'journey', action: 'save', ...jobOf(j) }, `Saved. Find it under Jobs → To decide.`);
const markApplied = (j: JobJourney, applied: boolean): Promise<void> =>
  journeyAct(
    { kind: 'journey', action: 'applied', ...jobOf(j), applied },
    applied ? `Marked as applied: ${j.title}.` : 'No longer marked as applied.',
  );
/** "Not for me": the job leaves the list, is not offered again by later searches, and Undo brings it back. */
const setAside = (j: JobJourney): Promise<void> =>
  journeyAct({ kind: 'journey', action: 'dismiss', url: j.url }, `Set aside ${j.title}. You can undo this for 10 minutes.`);
export const setAsideRest = (n: number): Promise<void> =>
  journeyAct({ kind: 'journey', action: 'dismissRest' }, `Set aside ${n} ${n === 1 ? 'job' : 'jobs'}. You can undo this for 10 minutes.`);
const showApprovals = async (j: JobJourney): Promise<void> => {
  ui.filter = 'needs';
  ui.filterChosen = true;
  ui.search = j.company;
  go('people');
};

/* ---------- small parts ---------- */
const TONE: Record<JobJourney['stage'], string> = {
  new: 'neutral',
  saved: 'neutral',
  asking: 'info',
  talking: 'good',
  referred: 'good',
  applying: 'info',
  applied: 'done',
};
export function stageChip(j: JobJourney): HTMLElement {
  return node('span', STAGE_LABEL[j.stage], `jr-chip ${TONE[j.stage]}`);
}
function fitBadge(j: JobJourney): HTMLElement | null {
  if (typeof j.fit !== 'number') return null;
  const b = node('span', `${j.fit}% fit`, `jr-fit ${j.fit >= 75 ? 'high' : j.fit >= 55 ? 'mid' : 'low'}`);
  b.title = j.why ?? 'How well this job matches your CV and profile';
  return b;
}

/** The primary button for a job's next step, plus the alternatives that are always available. */
function actions(j: JobJourney, compact = false): HTMLElement {
  const row = node('div', '', compact ? 'jr-actions compact' : 'jr-actions');
  const primaryClass = compact ? 'btn sm primary' : 'btn primary';
  const secondary = compact ? 'btn sm' : 'btn';
  if (j.next.kind === 'pick') {
    row.append(
      button(
        j.next.label,
        async () => {
          openJob(j.key);
          flags.spoke = true;
        },
        primaryClass,
      ),
    );
    if (!compact && j.stage !== 'applied') row.append(button('Apply now', () => applyNow(j), secondary));
    return row;
  }
  if (j.next.kind === 'approve') {
    row.append(button(j.next.label, () => showApprovals(j), primaryClass, 'Showing who is waiting for your approval.'));
    if (!compact) row.append(button('Apply now', () => applyNow(j), secondary));
    return row;
  }
  if (j.stage === 'applied') {
    if (!compact) row.append(button('Not applied yet', () => markApplied(j, false), 'btn ghost'));
    return row;
  }
  row.append(button('Apply now', () => applyNow(j), primaryClass, 'Opening the application…'));
  if (!j.referral.asked) row.append(button('Ask for a referral', () => askReferral(j), secondary));
  if (!compact && !j.saved && j.stage === 'new') row.append(button('Save for later', () => toggleSave(j), 'btn ghost'));
  // Only jobs from a search can be set aside; saved jobs are unsaved on their own screen instead.
  if (j.stage === 'new' && j.fromSearch) row.append(button('Not for me', () => setAside(j), compact ? 'btn sm ghost' : 'btn ghost'));
  return row;
}

/* ---------- a job in a list ---------- */
export function journeyRow(j: JobJourney, opts: { actions?: boolean; selected?: boolean } = {}): HTMLElement {
  const row = node('article', '', `jr-row${opts.selected ? ' selected' : ''}`);
  row.dataset.job = j.key;
  const open = node('button', '', 'jr-open');
  open.type = 'button';
  open.setAttribute('aria-label', `Open ${j.title} at ${j.company}`);
  const head = node('div', '', 'jr-head');
  head.append(node('b', j.title, 'jr-title'));
  const fit = fitBadge(j);
  if (fit) head.append(fit);
  const meta = node('div', '', 'jr-meta');
  meta.append(stageChip(j), node('span', [j.company, j.location].filter(Boolean).join(' · ')));
  const why = node('p', j.next.why, 'jr-why');
  open.append(head, meta, why, icon('chevron'));
  open.addEventListener('click', () => openJob(j.key));
  row.append(open);
  // A direct way to the posting on every row, so the person can look at it without opening the job's screen first.
  const acts = opts.actions !== false ? actions(j, true) : node('div', '', 'jr-actions compact');
  if (j.url) {
    const view = link('View job ↗', j.url, 'linkish jr-view');
    view.title = `Open ${j.title} at ${j.company} in a new tab`;
    acts.append(view);
  }
  if (acts.childElementCount) row.append(acts);
  return row;
}

/* ---------- Home: what to do next ---------- */
export function upNext(list: JobJourney[]): HTMLElement | null {
  const due = list.filter(
    j => j.next.kind === 'approve' || (j.stage !== 'applied' && ['referred', 'talking', 'applying'].includes(j.stage)),
  );
  if (!due.length) return null;
  const box = node('section', '', 'jr-section');
  box.append(node('h2', `Up next (${due.length})`, 'section-title'));
  box.append(node('p', 'Jobs waiting on you, most important first.', 'jr-section-sub'));
  for (const j of due.slice(0, 3)) box.append(journeyRow(j));
  if (due.length > 3) {
    const more = node('button', `See all ${due.length} in Jobs`, 'linkish');
    more.type = 'button';
    more.addEventListener('click', () => go('referrals'));
    box.append(more);
  }
  return box;
}

/** Counts by group, each opening Jobs on that group: the whole search at a glance, in the person's words. */
export function journeySummary(list: JobJourney[]): HTMLElement | null {
  if (!list.length) return null;
  const bar = node('nav', '', 'jr-summary');
  bar.setAttribute('aria-label', 'Your jobs by stage');
  for (const g of GROUPS) {
    const n = list.filter(j => groupOf(j) === g.id).length;
    const b = node('button', '', `jr-summary-item${n ? '' : ' empty'}`);
    b.type = 'button';
    b.append(node('b', String(n)), node('span', g.label));
    b.addEventListener('click', () => {
      jobsFilter = g.id;
      go('referrals');
    });
    bar.append(b);
  }
  return bar;
}

/* ---------- Jobs tab ---------- */
let jobsFilter: GroupId | 'all' = 'all';
/** Opens Jobs on one group, for links like "Review all 30" on Home. */
export function showJobs(group: GroupId | 'all' = 'all'): void {
  jobsFilter = group;
  flags.spoke = true; // moving to a screen is its own answer; no "done" toast
  go('referrals');
}
/* Search, quick filters and sort for the Jobs tab. Module state, so they survive the panel's redraws. */
type QuickFilter = 'strong' | 'easy' | 'remote' | 'saved' | 'people' | 'pick' | 'finding';
const QUICK: [QuickFilter, string, (j: JobJourney) => boolean][] = [
  ['pick', 'Ready to pick', j => j.referral.picking],
  ['finding', 'Finding referrers', j => j.referral.searching],
  ['strong', 'Strong fit (75%+)', j => (j.fit ?? 0) >= 75],
  ['easy', 'Easy Apply', j => j.easyApply],
  ['remote', 'Remote', j => /\bremote\b/i.test(j.location)],
  ['saved', 'Saved', j => j.saved],
  ['people', 'People found', j => j.referral.people > 0],
];
type SortKey = 'next' | 'fit' | 'newest' | 'company';
const SORTS: [SortKey, string][] = [
  ['next', 'What to do next'],
  ['fit', 'Best fit'],
  ['newest', 'Newest'],
  ['company', 'Company A–Z'],
];
const jobsView = { q: '', quick: new Set<QuickFilter>(), sort: 'next' as SortKey };
/** True when the job matches the search words (all of them, in any order) and every quick filter that is on. */
export function matchesJobsView(j: JobJourney, view: { q: string; quick: Set<QuickFilter> } = jobsView): boolean {
  const hay = `${j.title} ${j.company} ${j.location} ${STAGE_LABEL[j.stage]}`.toLowerCase();
  const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.every(w => hay.includes(w))) return false;
  return QUICK.every(([id, , test]) => !view.quick.has(id) || test(j));
}
function sortJobs(list: JobJourney[], key: SortKey): JobJourney[] {
  if (key === 'next') return list;
  const by: Record<Exclude<SortKey, 'next'>, (a: JobJourney, b: JobJourney) => number> = {
    fit: (a, b) => (b.fit ?? -1) - (a.fit ?? -1),
    newest: (a, b) => (b.postedAt ?? b.touchedAt) - (a.postedAt ?? a.touchedAt),
    company: (a, b) => a.company.localeCompare(b.company) || a.title.localeCompare(b.title),
  };
  return [...list].sort(by[key]);
}

export function jobsList(
  s: NetworkState,
  extras: { chooser?: HTMLElement | null; referrals?: HTMLElement; saved?: HTMLElement },
): HTMLElement {
  const all = panelJourneys(s);
  const wrap = node('div', '', 'jr-jobs');
  const bar = node('div', '', 'filters');
  bar.setAttribute('role', 'tablist');

  // Search box and sort: built once, so typing is never interrupted by a redraw of the list below.
  const tools = node('div', '', 'jr-tools');
  const search = node('input', '', 'people-search jr-search') as HTMLInputElement;
  search.type = 'search';
  search.placeholder = 'Search role, company, city';
  search.setAttribute('aria-label', 'Search jobs');
  search.title = 'Search by role, company or place';
  search.value = jobsView.q;
  search.addEventListener('input', () => {
    jobsView.q = search.value;
    draw();
  });
  const sort = node('select', '', 'jr-sort') as HTMLSelectElement;
  sort.setAttribute('aria-label', 'Sort jobs');
  for (const [id, label] of SORTS) {
    const o = node('option', label) as HTMLOptionElement;
    o.value = id;
    sort.append(o);
  }
  sort.value = jobsView.sort;
  sort.addEventListener('change', () => {
    jobsView.sort = sort.value as SortKey;
    draw();
  });
  tools.append(search, sort);
  const quick = node('div', '', 'jr-quick');
  quick.setAttribute('aria-label', 'Filter jobs');
  for (const [id, label, test] of QUICK) {
    if (!all.some(test) && !jobsView.quick.has(id)) continue; // no chip that can only empty the list
    const b = node('button', label, 'chip-toggle');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(jobsView.quick.has(id)));
    b.addEventListener('click', () => {
      if (jobsView.quick.has(id)) jobsView.quick.delete(id);
      else jobsView.quick.add(id);
      b.setAttribute('aria-pressed', String(jobsView.quick.has(id)));
      draw();
    });
    quick.append(b);
  }
  const summary = node('div', '', 'jr-showing');

  const draw = (): void => {
    const filtering = !!jobsView.q.trim() || jobsView.quick.size > 0;
    const list = sortJobs(
      all.filter(j => matchesJobsView(j)),
      jobsView.sort,
    );
    drawBar(list);
    summary.replaceChildren();
    if (filtering && all.length) {
      summary.append(node('span', `Showing ${list.length} of ${all.length} jobs`));
      const clear = node('button', 'Clear', 'linkish');
      clear.type = 'button';
      clear.addEventListener('click', () => {
        jobsView.q = '';
        jobsView.quick.clear();
        search.value = '';
        for (const c of quick.querySelectorAll('button')) c.setAttribute('aria-pressed', 'false');
        draw();
      });
      summary.append(clear);
    }
    body.replaceChildren();
    const shown = list.filter(j => jobsFilter === 'all' || groupOf(j) === jobsFilter);
    if (!all.length) {
      const e = node('div', '', 'empty');
      e.append(
        node('b', 'No jobs yet'),
        node('span', 'Press “Find jobs” on Home, or open any job on LinkedIn and use Apply, Ask for a referral or Save there.'),
      );
      body.append(e);
      return;
    }
    if (!shown.length) {
      body.append(node('p', filtering ? 'No jobs match. Try fewer words or filters.' : 'Nothing here right now.', 'all-clear'));
      return;
    }
    // "Set aside N undecided" acts on every undecided job, so it is offered only when the whole list is in view.
    const rest = (inGroup: JobJourney[]): HTMLElement[] => (filtering ? [] : restControl(inGroup));
    if (jobsFilter === 'all') {
      for (const g of GROUPS) {
        const inGroup = shown.filter(j => groupOf(j) === g.id);
        if (!inGroup.length) continue;
        const sec = node('section', '', 'jr-group');
        sec.append(node('h3', `${g.label} · ${inGroup.length}`, 'jr-group-title'), node('p', g.hint, 'jr-section-sub'));
        if (g.id === 'new') sec.append(...rest(inGroup));
        for (const j of inGroup) sec.append(...rowWithApply(j));
        body.append(sec);
      }
    } else {
      if (jobsFilter === 'new') body.append(...rest(shown));
      for (const j of shown) body.append(...rowWithApply(j));
    }
    lastShownKeys = [...body.querySelectorAll<HTMLElement>('.jr-row')].map(r => r.dataset.job ?? '').filter(Boolean);
    if (landOn) {
      const key = landOn;
      landOn = undefined;
      requestAnimationFrame(() =>
        body.querySelector<HTMLElement>(`.jr-row[data-job="${CSS.escape(key)}"]`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
      );
    }
  };
  /** A job's row, and under it its open application while that job is being applied to. */
  const rowWithApply = (j: JobJourney): HTMLElement[] => {
    const open = applying?.key === j.key;
    const row = journeyRow(j, { selected: open || j.key === readSelectedJob(), actions: !open });
    if (open) row.classList.add('applying');
    return open ? [row, applyInline(j)] : [row];
  };
  /** The way out of a long list: everything from the search not acted on yet goes in one press, with Undo. */
  function restControl(inGroup: JobJourney[]): HTMLElement[] {
    const n = inGroup.filter(j => j.stage === 'new' && j.fromSearch).length;
    if (n < 2) return [];
    const box = node('div', '', 'jr-rest');
    box.append(
      node('span', 'Done picking? The ones you did not act on can go. Saved jobs stay.', 'jr-section-sub'),
      button(`Set aside ${n} undecided`, () => setAsideRest(n), 'btn sm ghost'),
    );
    return [box];
  }
  /** The group tabs, counted over what the search and filters leave. */
  function drawBar(list: JobJourney[]): void {
    bar.replaceChildren();
    const filters: [GroupId | 'all', string][] = [['all', 'All'], ...GROUPS.map(g => [g.id, g.label] as [GroupId, string])];
    for (const [id, label] of filters) {
      const n = id === 'all' ? list.length : list.filter(j => groupOf(j) === id).length;
      if (id !== 'all' && !n && jobsFilter !== id) continue;
      const b = node('button', `${label} ${n}`, 'filter');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(jobsFilter === id));
      b.addEventListener('click', () => {
        jobsFilter = id;
        draw();
      });
      bar.append(b);
    }
  }
  const body = node('div', '', 'jr-body');
  if (extras.chooser) wrap.append(extras.chooser);
  if (all.length) wrap.append(tools, quick, summary);
  wrap.append(bar, body);
  draw();
  if (extras.referrals) wrap.append(extras.referrals);
  if (extras.saved) wrap.append(extras.saved);
  return wrap;
}

/* ---------- one job ---------- */
function track(j: JobJourney): HTMLElement {
  const states = milestoneStates(j);
  const lines = [
    j.saved ? `Saved ${j.savedAt ? ago(j.savedAt) : ''}`.trim() : states[0] === 'skipped' ? 'Not needed' : 'Not saved',
    referralLine(j.referral),
    j.appliedAt ? `Applied ${ago(j.appliedAt)}` : j.queued ? 'In your apply queue' : 'Not yet',
  ];
  const ol = node('ol', '', 'jr-track');
  ol.setAttribute('aria-label', 'Where you are with this job');
  MILESTONES.forEach((label, i) => {
    // Saving is not a step towards the job, so it is not shown as one ("Save · Not needed" was on every job).
    if (label === 'Save') return;
    const li = node('li', '', states[i]!);
    const dot = node('i');
    if (states[i] === 'done') dot.append(icon('check'));
    else dot.textContent = String(i + 1);
    li.append(dot, node('b', label), node('span', lines[i]!));
    ol.append(li);
  });
  return ol;
}

/**
 * The full job description, closed until the person opens it (19 Dec 2026). It is read from what the search
 * already gathered, so opening it loads nothing from LinkedIn or any job site.
 */
function descriptionBlock(s: NetworkState, j: JobJourney): HTMLElement {
  const block = node('details', '', 'jr-block jr-description');
  block.append(node('summary', 'Job description', 'jr-block-title'));
  const body = node('div', 'Loading…', 'jr-description-text fine');
  block.append(body);
  const ids = descriptionIds(s, j);
  void read<Record<string, { text?: string }>>('job-descriptions')
    .catch(() => undefined)
    .then(cache => {
      const text = ids.map(id => cache?.[id]?.text?.trim()).find(Boolean);
      body.textContent = text || 'The description was not read for this job. Open the job page to see it.';
      body.className = text ? 'jr-description-text' : 'jr-description-text fine';
    });
  return block;
}

export function jobScreen(s: NetworkState): HTMLElement {
  const box = node('div', '', 'jr-detail');
  const list = panelJourneys(s);
  const j = list.find(x => x.key === readSelectedJob());
  const back = node('button', '', 'jr-back');
  back.type = 'button';
  back.append(icon('back'), node('span', 'Back'));
  back.addEventListener('click', closeJob);
  box.append(back);
  if (!j) {
    const e = node('div', '', 'empty');
    e.append(node('b', 'Pick a job'), node('span', 'Choose a job under Jobs to see where you stand with it.'));
    box.append(e);
    return box;
  }
  const head = node('header', '', 'jr-detail-head');
  head.append(
    node('p', 'Selected job', 'jr-eyebrow'),
    node('h1', j.title, 'jr-detail-title'),
    node('p', [j.company, j.location].filter(Boolean).join(' · '), 'jr-detail-sub'),
  );
  const tags = node('div', '', 'jr-meta');
  tags.append(stageChip(j));
  const fit = fitBadge(j);
  if (fit) tags.append(fit);
  if (j.easyApply) tags.append(node('span', 'Easy Apply', 'jr-chip neutral'));
  head.append(tags);
  box.append(head, track(j));

  const next = node('section', '', `jr-next ${j.next.kind}`);
  next.setAttribute('aria-live', 'polite');
  next.append(node('p', 'Next step', 'jr-eyebrow'), node('p', j.next.why, 'jr-next-why'), actions(j));
  box.append(next);

  if (j.why) {
    const why = node('section', '', 'jr-block');
    why.append(node('h2', 'Why it matches you', 'jr-block-title'), node('p', j.why));
    box.append(why);
  }
  box.append(descriptionBlock(s, j));

  // The referral search for this job, live, above the people it found.
  const refJob = (s.referralJobs ?? []).find(r => jobKey(r.url) === j.key && r.mode === 'referral');
  if (refJob) {
    const live = node('section', '', 'jr-block');
    live.append(
      node(
        'h2',
        // The card below names who agreed; the heading only says what this part of the page is.
        j.referral.champion
          ? 'Your referral'
          : refJob.picking
            ? 'Pick who to ask'
            : refJob.finishedAt === undefined
              ? 'Finding referrers'
              : 'Referrers at ' + j.company,
        'jr-block-title',
      ),
      referralCard(referralProgress(s, refJob), {
        inJob: true,
        people: s.contacts.filter(p => p.referralJob === refJob.url),
        startedAt: refJob.searchStartedAt,
        dailyInvites: s.settings?.dailyInvites ?? null,
        job: refJob,
        usage: searchesThisMonth(s),
      }),
    );
    box.append(live);
  }
  // People at the company, for this job: the referral half of the journey, with their own approve/outcome controls.
  // While the person picks, the pick list above is the list; the full cards come back once they have chosen.
  const people = node('details', '', 'jr-block jr-people');
  (people as HTMLDetailsElement).open = !refJob?.picking;
  people.append(node('summary', `All people at ${j.company} (${j.people.filter(x => x.state !== 'skipped').length})`, 'jr-block-title'));
  if (!j.people.length)
    people.append(
      node(
        'p',
        j.referral.asked
          ? j.referral.searching
            ? 'Looking for recruiters, the hiring team and people you know there…'
            : 'Nobody suitable was found yet.'
          : 'Nobody contacted. “Ask for a referral” finds recruiters, the hiring team and people you know there, and drafts each message for your approval.',
        'fine',
      ),
    );
  else {
    const order = (p: JobJourney['people'][number]): number =>
      p.outcome === 'referred' ? 0 : p.outcome === 'replied' ? 1 : p.state === 'review' ? 2 : p.state === 'attention' ? 3 : 4;
    for (const p of [...j.people].sort((a, b) => order(a) - order(b))) people.append(personCard(s, p));
  }
  box.append(people);

  box.append(applyHelp(j));

  const more = node('section', '', 'jr-block jr-links');
  more.append(link('Open the job posting ↗', j.url, 'linkish'));
  if (j.stage !== 'applied') more.append(button('I already applied', () => markApplied(j, true), 'linkish', 'Marked as applied.'));
  if (j.saved || j.stage === 'new') more.append(button(j.saved ? 'Remove from saved' : 'Save for later', () => toggleSave(j), 'linkish'));
  box.append(more);
  return box;
}

/** What applying with Referral Scout involves, said before the person starts, so the first fill is not a surprise. */
function applyHelp(j: JobJourney): HTMLElement {
  const d = node('details', '', 'jr-block jr-help');
  d.open = j.stage === 'referred' || j.stage === 'applying';
  d.append(node('summary', 'How applying works'));
  const steps: [string, string][] = [
    ['You press Apply', 'The application form opens in a new tab; nothing is filled until you choose.'],
    ['Referral Scout fills the form', 'From your CV and saved answers. Multi-page forms are followed page by page.'],
    ['You answer what only you know', 'Anything it is unsure of is asked here, in this panel, never guessed.'],
    ['Check the highlighted fields', 'Written answers are shown in full so you can edit, rewrite or shorten them.'],
    ['You press Submit', 'Referral Scout never submits. It marks the job applied when the site confirms.'],
  ];
  if (j.referral.champion) steps.push(['Tell ' + j.referral.champion, 'Let them know you applied, so they can put your name forward.']);
  const ol = node('ol', '', 'jr-steps');
  for (const [title, text] of steps) {
    const li = node('li');
    li.append(node('b', title), node('span', text));
    ol.append(li);
  }
  d.append(ol);
  return d;
}

/* ---------- Home: the application in this tab ---------- */
const GUIDE: { label: string; hint: string }[] = [
  { label: 'Open the application', hint: 'The job’s form is open in this tab.' },
  { label: 'Fill what is known', hint: 'From your CV and saved answers.' },
  { label: 'Answer what only you know', hint: 'Questions appear below. Nothing is guessed.' },
  { label: 'Check highlighted answers', hint: 'Edit anything that does not sound like you.' },
  { label: 'Press Submit yourself', hint: 'Referral Scout never submits.' },
];
/**
 * A five-step guide above the application card. It reads only what the card already knows (the fill session of the
 * active tab), so it can never disagree with it, and it names the job being applied for so the person always knows
 * which application they are looking at.
 */
export function applyGuide(d: Detect | null, list: JobJourney[]): HTMLElement | null {
  const s = d?.session;
  // The steps belong to a fill that is under way; before one starts, the card below already says what happens.
  if (!d || !s) return null;
  if (s && (s.stage === 'submitted' || s.stage === 'permission' || s.closed)) return null;
  const { now, questions, toCheck } = guideStep(s);
  const job = list.find(x => x.key === jobKey(s?.job?.url || d.url));
  const box = node('section', '', 'jr-guide');
  box.setAttribute('aria-label', 'Application steps');
  const title = s?.job?.title || job?.title;
  const company = s?.job?.company || job?.company;
  box.append(
    node('p', 'Applying to', 'jr-eyebrow'),
    node('h2', title ? `${title}${company ? ` · ${company}` : ''}` : 'This application', 'jr-guide-title'),
  );
  if (job?.referral.champion)
    box.append(
      node(
        'p',
        job.referral.referred
          ? `${job.referral.champion} agreed to refer you for this job. Mention them where the form asks how you heard about it.`
          : `${job.referral.champion} replied about this job.`,
        'jr-guide-note',
      ),
    );
  const ol = node('ol', '', 'jr-guide-steps');
  GUIDE.forEach((g, i) => {
    const state = !s ? (i === 0 ? 'now' : 'todo') : i < now ? 'done' : i === now ? 'now' : 'todo';
    const li = node('li', '', state);
    const dot = node('i');
    if (state === 'done') dot.append(icon('check'));
    else dot.textContent = String(i + 1);
    const extra =
      i === 2 && questions
        ? ` ${questions} waiting below.`
        : i === 3 && toCheck
          ? ` ${toCheck} to check.`
          : i === 1 && s?.stepCount
            ? ` Page ${s.stepCount}.`
            : '';
    const words = node('div');
    words.append(node('b', g.label), node('span', g.hint + extra));
    li.append(dot, words);
    ol.append(li);
  });
  box.append(ol);
  return box;
}

/* ---------- the LinkedIn job open in this tab ---------- */
/**
 * On a LinkedIn job page the panel used to show only the application card and hide everything else, so the person
 * could not see where this job stood (new, saved, asking, referred), who they know there, or reach the rest of their
 * jobs (12 Dec 2026). This card says where the job stands and offers every next step except Apply, which the
 * application card right below it already owns.
 */
export function thisJobCard(d: Detect | null, list: JobJourney[]): HTMLElement | null {
  const page = d?.pageJob;
  if (!page) return null;
  const j = list.find(x => x.key === jobKey(page.url));
  const box = node('section', '', 'card jr-this');
  box.setAttribute('aria-label', 'This job');
  const head = node('div', '', 'jr-head');
  head.append(node('b', j?.title || page.title, 'jr-title'));
  const fit = j ? fitBadge(j) : null;
  if (fit) head.append(fit);
  const meta = node('div', '', 'jr-meta');
  meta.append(
    j ? stageChip(j) : node('span', 'Not in your jobs yet', 'jr-chip neutral'),
    node('span', [j?.company || page.company, j?.location || page.location].filter(Boolean).join(' · ')),
  );
  box.append(node('p', 'This job', 'jr-eyebrow'), head, meta);
  const row = node('div', '', 'jr-actions compact');
  if (!j) {
    box.append(node('p', 'Apply below, or ask someone there for a referral first. Saving keeps it under Jobs.', 'jr-why'));
    const job = { url: page.url, title: page.title, company: page.company, location: page.location };
    row.append(
      button(
        'Ask for a referral',
        () =>
          journeyAct(
            { kind: 'journey', action: 'askReferral', ...job },
            `Looking for people at ${page.company} who can refer you. Every message waits for your approval.`,
          ),
        'btn sm',
      ),
      button(
        'Save for later',
        () => journeyAct({ kind: 'journey', action: 'save', ...job }, 'Saved. Find it under Jobs → To decide.'),
        'btn sm ghost',
      ),
    );
    box.append(row);
    return box;
  }
  box.append(node('p', j.referral.asked ? referralLine(j.referral) : j.next.why, 'jr-why'));
  if (j.next.kind === 'approve') row.append(button(j.next.label, () => showApprovals(j), 'btn sm primary'));
  if (j.referral.asked && j.referral.people)
    row.append(
      button(
        `See the ${j.referral.people} ${j.referral.people === 1 ? 'person' : 'people'}`,
        async () => {
          ui.filter = 'all';
          ui.filterChosen = true;
          ui.search = j.company;
          go('people');
        },
        'btn sm',
      ),
    );
  if (!j.referral.asked && j.stage !== 'applied') row.append(button('Ask for a referral', () => askReferral(j), 'btn sm'));
  if (!j.saved && j.stage === 'new') row.append(button('Save for later', () => toggleSave(j), 'btn sm ghost'));
  if (j.stage === 'new' && j.fromSearch) row.append(button('Not for me', () => setAside(j), 'btn sm ghost'));
  const more = node('button', 'Full details →', 'linkish');
  more.type = 'button';
  more.addEventListener('click', () => openJob(j.key));
  row.append(more);
  box.append(row);
  return box;
}

/* ---------- finding referrers: the search and outreach that follow an application ---------- */
/**
 * One referral search, live: what is happening now, how far it is, who was found and contacted, and the one thing
 * only the person can do (choose, approve, resume). Drawn from `referralProgress`, which reads the engine's own state.
 */
export function referralCard(
  p: ReferralProgress,
  opts: {
    inJob?: boolean;
    people?: NetworkContact[];
    startedAt?: number | undefined;
    dailyInvites?: number | null;
    job?: ReferralJob | undefined;
    usage?: number;
  } = {},
): HTMLElement {
  const box = node('article', '', `jr-ref ${p.phase}${p.needs ? ' needs' : ''}`);
  box.dataset.job = jobKey(p.url);
  if (!opts.inJob) {
    const head = node('div', '', 'jr-ref-head');
    head.append(node('b', p.company, 'jr-ref-company'), node('span', p.title, 'jr-ref-role'));
    if (p.applied)
      head.append(
        node('span', `Applied ${new Date(p.applied).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`, 'jr-chip done'),
      );
    box.append(head);
  }
  const now = node('p', '', 'jr-ref-now');
  const live = !['done', 'paused', 'decide', 'queued'].includes(p.phase) && !p.needs;
  if (live) now.append(node('span', '', 'jr-ref-pulse'));
  now.append(node('b', p.headline));
  now.setAttribute('aria-live', 'polite');
  box.append(now, node('p', p.detail, 'jr-ref-detail'));
  const bar = node('div', '', 'jr-ref-bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', `Referral search at ${p.company}`);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(p.percent));
  const fill = node('span');
  fill.style.width = `${p.percent}%`;
  bar.append(fill);
  box.append(bar);
  // On the job's screen the bar and the tally say where it stands; a second row of steps said it again.
  if (!opts.inJob) {
    const steps = node('ol', '', 'jr-ref-steps');
    REFERRAL_STEPS.forEach((label, i) => steps.append(node('li', label, `s-${p.steps[i]}`)));
    box.append(steps);
  }
  const c = p.counts;
  const tally = [
    c.found ? `${c.found} found` : '',
    c.invited ? `${c.invited} invited` : '',
    c.accepted ? `${c.accepted} accepted` : '',
    c.messaged ? `${c.messaged} messaged` : '',
    c.replied ? `${c.replied} replied` : '',
  ].filter(Boolean);
  if (tally.length) box.append(node('p', tally.join(' · '), 'jr-ref-tally'));
  const people = opts.people ?? [];
  // Every search of the run, on the job's own screen: done (with what it found), running now, or still to come.
  if (opts.inJob && opts.job?.planLabels?.length) box.append(searchSteps(opts.job, p.finishedAt === undefined, opts.usage));
  // While the search runs: who it has found so far, newest first, so it is never a black box.
  if (p.finishedAt === undefined && people.length) box.append(foundSoFar(people, opts.startedAt, opts.inJob ? 8 : 3));
  // The search is done: the person picks who to contact (on the job's own screen; Home leads there).
  if (p.needs === 'pick' && opts.inJob) box.append(pickList(p, people, opts.dailyInvites, opts.startedAt));
  // After picking, each person is listed once, with their state, under "All people" on the same screen.
  const row = node('div', '', 'jr-actions compact');
  const net = (req: Record<string, unknown>, done: string) => async (): Promise<void> => {
    rerender(await request({ kind: 'network', ...req } as never));
    notify('success', done);
    flags.spoke = true;
  };
  if (p.needs === 'decide')
    row.append(
      button(
        'Ask only them',
        net({ action: 'referralDecision', url: p.url, widen: false }, 'Asking only the people you know there.'),
        'btn sm primary',
      ),
      button(
        'Also look wider',
        net({ action: 'referralDecision', url: p.url, widen: true }, 'Also looking for recruiters and the hiring team.'),
        'btn sm',
      ),
    );
  if (p.needs === 'pick' && !opts.inJob)
    row.append(
      button(
        `Pick who to contact (${p.pickable})`,
        async () => {
          openJob(jobKey(p.url));
          flags.spoke = true;
        },
        'btn sm primary',
      ),
    );
  if (p.needs === 'approve')
    row.append(
      button(
        `Approve ${c.toApprove}`,
        async () => {
          ui.filter = 'needs';
          ui.filterChosen = true;
          ui.search = p.company;
          go('people');
        },
        'btn sm primary',
      ),
    );
  if (p.needs === 'resume')
    row.append(button('Resume', net({ action: 'resume' }, 'Resumed. The search carries on where it stopped.'), 'btn sm primary'));
  if (p.needs === 'attention')
    row.append(
      button(
        'See who needs you',
        async () => {
          ui.filter = 'needs';
          ui.filterChosen = true;
          ui.search = p.company;
          go('people');
        },
        'btn sm',
      ),
    );
  if (c.found && !opts.inJob && p.needs !== 'pick') {
    const see = node('button', `See the ${c.found === 1 ? 'person' : `${c.found} people`} →`, 'linkish');
    see.type = 'button';
    see.addEventListener('click', () => openJob(jobKey(p.url)));
    row.append(see);
  }
  // Not happy with who was found: search again for recruiters and senior managers only.
  if (p.canFindBetter && (p.finishedAt !== undefined || opts.inJob)) {
    const better = button(
      'Find better referrers',
      async () => {
        await net({ action: 'findBetterReferrers', url: p.url }, `Looking for recruiters and senior managers at ${p.company}.`)();
        // Taken to the job, where each search and who it finds is listed as it runs.
        if (!opts.inJob) openJob(jobKey(p.url));
      },
      p.finishedAt !== undefined && !p.needs ? 'btn sm' : 'btn sm ghost',
      'Starting…',
    );
    better.title = `Searches ${p.company} again for recruiters, HR and senior managers only. You then pick who to contact.`;
    row.append(better);
  }
  if (p.finishedAt === undefined && p.phase !== 'decide')
    row.append(
      button(
        'Stop',
        net({ action: 'skipCompany', url: p.url }, `Stopped searching at ${p.company}. People already found are kept.`),
        'btn sm ghost',
      ),
    );
  if (row.childElementCount) box.append(row);
  return box;
}

/** Opens the Jobs tab with one quick filter on, and only that one: "See all" from Home lands on the right list. */
export function showJobsFiltered(filter: QuickFilter): void {
  jobsView.quick = new Set([filter]);
  jobsView.q = '';
  showJobs('all');
}

/**
 * Home: one compact card for every referral search, however many jobs there are.
 *
 * Home answers "what needs me now", so it lists only searches waiting for the person to pick (at most three, oldest
 * first) and sums up the rest in one line each. The full live card, with every search and the pick list, lives on
 * the job's own screen; the Jobs tab filters "Ready to pick" and "Finding referrers" hold the complete lists.
 * Choices about people you already know are asked under "Your turn", so they are not repeated here.
 */
export function referralTracker(s: NetworkState): HTMLElement | null {
  const list = activeReferrals(s);
  if (!list.length) return null;
  const jobOf = (url: string) => (s.referralJobs ?? []).find(j => j.url === url);
  const picks = list.filter(p => p.needs === 'pick').sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
  const searching = list.filter(p => p.finishedAt === undefined && p.phase !== 'decide');
  const contacting = list.filter(p => p.finishedAt !== undefined && !p.needs && (p.counts.invited || p.counts.messaged));
  if (!picks.length && !searching.length && !contacting.length) return null;
  const box = node('section', '', 'jr-section jr-refs compact');
  box.append(node('h2', 'Finding referrers', 'section-title'));
  const sum = [
    picks.length ? `${picks.length} ready to pick` : '',
    searching.length ? `${searching.length} searching` : '',
    contacting.length ? `${contacting.length} contacting` : '',
  ].filter(Boolean);
  box.append(node('p', sum.join(' · '), 'jr-section-sub'));
  // Several jobs waiting for a pick: one press contacts the top person at each. The confirmation names every one of
  // them, and only those people are contacted (13 Dec 2026: eight jobs sat with people found and nobody contacted).
  const tops = topPickEach(s);
  if (tops.length >= 2) {
    const all = button(
      `Contact the top person at each (${tops.length})`,
      async () => {
        const names = tops.map(t => {
          const role = t.person.headline?.trim() ?? '';
          // The company only when the headline does not already say it ("Recruiter at Zepto (Zepto)").
          const at = role.toLowerCase().includes(t.job.company.toLowerCase().split(/\s+/)[0]!) ? '' : ` · ${t.job.company}`;
          return `${t.person.name}${role ? `, ${role}` : ''}${at}`;
        });
        const ok = await confirmPanelAction({
          title: `Contact ${tops.length} people?`,
          description: `One person at each job, the one ranked first there:\n\n${names.join('\n')}\n\nThey are contacted one at a time with your referral message. Everyone else found stays in the list.`,
          confirmLabel: `Contact ${tops.length}`,
          tone: 'primary',
        });
        if (!ok) {
          flags.spoke = true; // cancelled: no "done" message
          return;
        }
        rerender(
          await request({
            kind: 'network',
            action: 'pickTopEach',
            picks: tops.map(t => ({ job: t.job.url, person: t.person.url })),
          } as never),
        );
        notify('success', `Contacting ${tops.length} people, one at each company.`);
      },
      'btn block primary jr-top-each',
    );
    box.append(all);
  }

  const rows = node('ul', '', 'jr-refrows');
  const shown = picks.slice(0, 3);
  for (const p of shown) {
    const li = node('li', '', 'jr-refrow needs');
    const text = node('div', '', 'jr-refrow-text');
    text.append(
      node('b', p.company),
      node('span', `${p.pickable} ${p.pickable === 1 ? 'person' : 'people'} found for ${p.title}`, 'jr-refrow-sub'),
    );
    li.append(
      text,
      button(
        'Pick',
        async () => {
          openJob(jobKey(p.url));
          flags.spoke = true;
        },
        'btn sm primary',
      ),
    );
    li.title = `Pick who to contact at ${p.company}`;
    rows.append(li);
  }
  // Searches running: one line for all of them, naming the one LinkedIn is on now.
  if (searching.length) {
    const now = searching.find(p => !['queued', 'paused'].includes(p.phase)) ?? searching[0]!;
    const job = jobOf(now.url);
    const done = Math.max(job?.searchLog?.length ?? 0, job?.cursor ?? 0),
      total = job?.planLength ?? 0;
    const li = node('li', '', 'jr-refrow');
    const text = node('div', '', 'jr-refrow-text');
    const head = node('b', '');
    if (now.phase !== 'paused') head.append(node('span', '', 'jr-ref-pulse'));
    head.append(`Searching ${now.company}`);
    text.append(
      head,
      node(
        'span',
        [
          total ? `${Math.min(done, total)} of ${total} LinkedIn searches` : now.headline,
          searching.length > 1 ? `${searching.length - 1} more after it` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        'jr-refrow-sub',
      ),
    );
    const view = node('button', 'View', 'linkish');
    view.type = 'button';
    view.addEventListener('click', () => {
      openJob(jobKey(now.url));
      flags.spoke = true;
    });
    li.append(text, view);
    rows.append(li);
  }
  if (contacting.length) {
    const c = contacting.reduce(
      (n, p) => ({
        invited: n.invited + p.counts.invited,
        accepted: n.accepted + p.counts.accepted,
        replied: n.replied + p.counts.replied,
      }),
      { invited: 0, accepted: 0, replied: 0 },
    );
    const li = node('li', '', 'jr-refrow');
    const text = node('div', '', 'jr-refrow-text');
    text.append(
      node('b', `Contacting people at ${contacting.length} ${contacting.length === 1 ? 'company' : 'companies'}`),
      node(
        'span',
        [`${c.invited} invited`, c.accepted ? `${c.accepted} accepted` : '', c.replied ? `${c.replied} replied` : '']
          .filter(Boolean)
          .join(' · '),
        'jr-refrow-sub',
      ),
    );
    const view = node('button', 'People', 'linkish');
    view.type = 'button';
    view.addEventListener('click', () => {
      ui.filter = 'all';
      ui.filterChosen = true;
      ui.search = '';
      flags.spoke = true;
      go('people');
    });
    li.append(text, view);
    rows.append(li);
  }
  box.append(rows);
  const links = node('div', '', 'row wrap jr-refs-more');
  if (picks.length > shown.length) {
    const more = node('button', `All ${picks.length} ready to pick`, 'linkish');
    more.type = 'button';
    more.addEventListener('click', () => showJobsFiltered('pick'));
    links.append(more);
  }
  if (searching.length > 1) {
    const more = node('button', `All ${searching.length} searching`, 'linkish');
    more.type = 'button';
    more.addEventListener('click', () => showJobsFiltered('finding'));
    links.append(more);
  }
  if (links.childElementCount) box.append(links);
  return box;
}

/* ---------- the people a referral search found: live, to pick from, and being contacted ---------- */
const KIND: Record<string, string> = {
  recruiter: 'Recruiter',
  leader: 'Hiring team',
  founder: 'Founder',
  senior: 'Senior',
  peer: 'Same team',
  employee: 'Works there',
};
function personLine(p: NetworkContact, isNew: boolean): HTMLElement {
  const who = node('div', '', 'jr-pp-who');
  const name = link(p.name, p.url, 'jr-pp-name');
  name.title = 'Open their LinkedIn profile in a new tab';
  who.append(name);
  const chips = node('span', '', 'jr-pp-chips');
  if (p.category && KIND[p.category])
    chips.append(
      node(
        'span',
        KIND[p.category]!,
        `jr-pp-chip k-${['recruiter', 'leader', 'founder', 'senior'].includes(p.category) ? 'decides' : 'other'}`,
      ),
    );
  if (p.direct) chips.append(node('span', 'You know them', 'jr-pp-chip known'));
  if (/from your school/.test(p.reason)) chips.append(node('span', 'Alum', 'jr-pp-chip known'));
  if (isNew) chips.append(node('span', 'New', 'jr-pp-chip new'));
  who.append(chips);
  if (p.headline) who.append(node('span', p.headline, 'jr-pp-headline'));
  return who;
}
const byScore = (a: NetworkContact, b: NetworkContact): number => (b.score ?? 0) - (a.score ?? 0);

/** Who the running search has found so far: the strongest first, with the newest marked. */
function foundSoFar(people: NetworkContact[], startedAt: number | undefined, max: number): HTMLElement {
  const box = node('div', '', 'jr-pp');
  const fresh = people.filter(p => p.state !== 'skipped' && (!startedAt || p.addedAt >= startedAt)).sort(byScore);
  box.append(node('p', fresh.length ? `Found so far (${fresh.length})` : 'Nobody new found yet', 'jr-pp-title'));
  const ul = node('ul', '', 'jr-pp-list');
  for (const p of fresh.slice(0, max)) {
    const li = node('li');
    li.append(personLine(p, !!startedAt && p.addedAt >= startedAt));
    ul.append(li);
  }
  if (fresh.length) box.append(ul);
  if (fresh.length > max) box.append(node('p', `and ${fresh.length - max} more. You pick who to contact when the search ends.`, 'fine'));
  else if (fresh.length) box.append(node('p', 'You pick who to contact when the search ends.', 'fine'));
  return box;
}

/**
 * Everyone the search found, grouped by who can move an application, with Referral Scout's choice ticked. Nothing is
 * sent until Contact is pressed; then the picked people go out one at a time within the daily limits, with no second
 * approval each.
 */
function pickList(
  p: ReferralProgress,
  people: NetworkContact[],
  dailyInvites: number | null | undefined,
  startedAt: number | undefined,
): HTMLElement {
  const form = node('form', '', 'jr-pick');
  const open = people.filter(pickable).sort(byScore);
  const groups: [string, (x: NetworkContact) => boolean][] = [
    ['Recruiters and HR', x => x.category === 'recruiter'],
    ['Hiring team and senior people', x => ['leader', 'senior', 'founder'].includes(x.category ?? '')],
    ['People you know there', x => !!x.direct],
    ['Others who work there', () => true],
  ];
  const placed = new Set<NetworkContact>();
  const boxes: { el: HTMLInputElement; who: NetworkContact }[] = [];
  for (const [title, test] of groups) {
    const members = open.filter(x => !placed.has(x) && test(x));
    if (!members.length) continue;
    members.forEach(x => placed.add(x));
    const set = node('fieldset', '', 'jr-pick-group');
    set.append(node('legend', `${title} (${members.length})`));
    for (const who of members) {
      const row = node('label', '', 'jr-pick-row');
      const box = node('input') as HTMLInputElement;
      box.type = 'checkbox';
      box.checked = !!who.recommended;
      box.value = who.url;
      boxes.push({ el: box, who });
      row.append(
        box,
        personLine(who, !!startedAt && who.addedAt >= startedAt),
        node('span', who.direct ? 'Message' : 'Invite', 'jr-pick-how'),
      );
      set.append(row);
    }
    form.append(set);
  }
  const foot = node('div', '', 'jr-pick-foot');
  const summary = node('p', '', 'jr-pick-summary');
  const go = node('button', '', 'btn primary') as HTMLButtonElement;
  go.type = 'submit';
  const sync = (): void => {
    const on = boxes.filter(b => b.el.checked);
    const invites = on.filter(b => !b.who.direct).length,
      messages = on.length - invites;
    go.textContent = on.length ? `Contact ${on.length} ${on.length === 1 ? 'person' : 'people'}` : 'Pick at least one';
    go.disabled = !on.length;
    summary.textContent = on.length
      ? [
          invites ? `${invites} ${invites === 1 ? 'invitation' : 'invitations'}` : '',
          messages ? `${messages} ${messages === 1 ? 'message' : 'messages'} to people you know` : '',
        ]
          .filter(Boolean)
          .join(' and ') +
        `. Sent one at a time${dailyInvites ? `, at most ${dailyInvites} invitations a day` : ''}, with no second approval.`
      : 'Tick the people you want to contact.';
  };
  form.addEventListener('change', sync);
  const tools = node('div', '', 'jr-pick-tools');
  const quick = (label: string, pick: (x: NetworkContact) => boolean): HTMLButtonElement => {
    const b = node('button', label, 'linkish') as HTMLButtonElement;
    b.type = 'button';
    b.addEventListener('click', () => {
      for (const x of boxes) x.el.checked = pick(x.who);
      sync();
    });
    return b;
  };
  tools.append(
    quick('Suggested', x => !!x.recommended),
    quick('All recruiters and senior', x => ['recruiter', 'leader', 'senior', 'founder'].includes(x.category ?? '')),
    quick('None', () => false),
  );
  const skip = button(
    'Contact nobody',
    async () => {
      rerender(await request({ kind: 'network', action: 'pickReferrers', url: p.url, picks: [] } as never));
      notify('success', 'Nobody is contacted. They stay listed here.');
    },
    'btn sm ghost',
  );
  form.addEventListener('submit', event => {
    event.preventDefault();
    const picks = boxes.filter(b => b.el.checked).map(b => b.who.url);
    if (!picks.length || flags.busy) return;
    go.disabled = true;
    go.textContent = 'Starting…';
    void request({ kind: 'network', action: 'pickReferrers', url: p.url, picks } as never)
      .then(state => {
        rerender(state);
        notify('success', `Contacting ${picks.length} ${picks.length === 1 ? 'person' : 'people'} at ${p.company}.`);
        flags.spoke = true;
      })
      .catch((error: unknown) => {
        notify('error', error instanceof Error ? error.message : String(error));
        sync();
      });
  });
  const actions = node('div', '', 'row wrap');
  actions.append(go, skip);
  foot.append(tools, summary, actions);
  form.append(foot);
  sync();
  return form;
}

/** The searches of one run, in order: what each found, which one runs now, and which are still to come. */
function searchSteps(job: ReferralJob, running: boolean, usage?: number): HTMLElement {
  const labels = job.planLabels ?? [],
    log = new Map((job.searchLog ?? []).map(e => [e.step, e]));
  const wrap = node('details', '', 'jr-steps');
  const done = [...log.values()],
    unread = done.filter(e => e.failed).length,
    ran = done.length;
  (wrap as HTMLDetailsElement).open = running || unread > 0 || !done.some(e => e.added);
  wrap.append(
    node(
      'summary',
      running
        ? `${job.focus === 'deciders' ? 'Recruiter and senior manager searches' : 'Searches'}: ${Math.min(job.cursor, labels.length)} of ${labels.length} done`
        : `${ran} LinkedIn ${ran === 1 ? 'search' : 'searches'} run${unread ? `, ${unread} could not be read` : ''}${done.some(x => x.limited) ? ', then a LinkedIn notice' : ''}`,
      'jr-steps-title',
    ),
  );
  const ol = node('ol', '', 'jr-steps-list');
  labels.forEach((label, i) => {
    const e = log.get(i),
      by = e ? undefined : [...log.values()].find(x => x.step < i && i <= x.step + (x.skipped ?? (x.skippedNext ? 1 : 0))),
      skipped = !!by;
    const now = running && i === job.cursor;
    const li = node('li', '', `st-${e?.failed || e?.limited ? 'bad' : e || skipped ? 'done' : now ? 'now' : 'todo'}`);
    li.append(node('span', label[0]!.toUpperCase() + label.slice(1), 'jr-steps-label'));
    li.append(
      node(
        'span',
        e?.failed
          ? 'Could not be read'
          : e?.limited
            ? `LinkedIn showed a search-limit notice · ${e.seen} shown · ${e.added} new`
            : e
              ? `${e.seen} shown · ${e.added} new${e.listed ? ` · ${e.listed} already listed` : ''}`
              : skipped
                ? by!.failed
                  ? 'Skipped: the page before could not be read'
                  : 'Not needed: the page before had everyone'
                : now
                  ? 'Searching LinkedIn now…'
                  : running
                    ? 'Coming up'
                    : 'Not run',
        'jr-steps-note',
      ),
    );
    if (e?.failed) li.title = e.failed;
    ol.append(li);
  });
  wrap.append(ol);
  // A search that stopped on something LinkedIn showed: the tab is kept as it was, one click away.
  const last = [...done].sort((a, b) => b.at - a.at)[0];
  if (last && (last.failed || last.limited)) {
    const help = node('div', '', 'jr-steps-help');
    help.append(
      node(
        'p',
        last.limited
          ? `LinkedIn's search page showed a notice about a search limit. See it for yourself in the tab, as LinkedIn left it.`
          : `LinkedIn's page could not be read${last.failed ? ` (${last.failed.replace(/\.$/, '')})` : ''}. The tab is kept as it was, so you can see what LinkedIn showed.`,
        'fine',
      ),
    );
    const row = node('div', '', 'row wrap');
    row.append(
      button(
        'Open the LinkedIn tab',
        async () => {
          rerender(
            await request({ kind: 'network', action: 'showWorkTab', ...(last.tab !== undefined ? { tabId: last.tab } : {}) } as never),
          );
          flags.spoke = true;
        },
        'btn sm',
      ),
      button(
        'Done looking',
        async () => {
          rerender(
            await request({ kind: 'network', action: 'releaseWorkTab', ...(last.tab !== undefined ? { tabId: last.tab } : {}) } as never),
          );
          notify('success', 'The tab is free again for the next search.');
          flags.spoke = true;
        },
        'btn sm ghost',
      ),
    );
    help.append(row);
    wrap.append(help);
  }
  if (usage !== undefined)
    wrap.append(
      node(
        'p',
        `LinkedIn people searches made by Referral Scout this month: ${usage}. Each is one a person would type, and none is repeated for this job within 30 days.`,
        'fine',
      ),
    );
  return wrap;
}
