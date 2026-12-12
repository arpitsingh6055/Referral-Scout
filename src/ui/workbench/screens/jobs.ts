/**
 * Jobs — the discovered pool, with the reasoning behind every verdict (specification 8.3).
 *
 * The card shows the evidence before the score. A number tells the person nothing they can argue with; a list of
 * requirements with what in their profile answers each one lets them see that the match is wrong, fix their
 * profile, and get a better shortlist. That is the loop this screen exists to close.
 *
 * One wording rule is load-bearing: a requirement with nothing to match it reads "not found in your profile",
 * never "you lack this". The product does not know the difference, and the person does.
 */

import { canonicalCompany } from '../../../shared/domain/job';
import { opportunityWorkspace } from '../components/opportunity-workspace';
import { jobKey, writeSelectedJob } from '../../../shared/journey';
import {
  ago,
  button,
  card,
  copyLinkButton,
  div,
  el,
  emptyState,
  externalLink,
  icon,
  metric,
  paginateControls,
  pill,
  plural,
  searchBar,
  text,
} from '../dom';
import type { Ctx } from '../shell';
import type { JobRow } from '../../../background/workspace';

type Filter = 'strong' | 'possible' | 'blocked' | 'shortlisted' | 'all';
type SortBy = 'act' | 'fit' | 'newest' | 'company';

let filter: Filter = 'all';
let sortBy: SortBy = 'act';
let currentPage = 1;
const PAGE_SIZE = 50;
let userSelectedFilter = false;
let query = '';
let openJob: string | null = null;
/*
 * What the view state belongs to.
 *
 * Filter, sort, page, query and the open "Why?" panel live at module scope so they survive a redraw -- the shell
 * repolls every five seconds and rebuilds this screen each time, and losing the filter twelve times a minute
 * would be unusable. The cost is that they also survived things they should not: starting a new campaign or a new
 * search left the previous run's filter and search box in place, so the new results arrived pre-filtered by a word
 * typed against the old ones, with nothing on screen saying so. Keyed to the campaign and the search, the state
 * persists across redraws and resets when the thing it describes is replaced.
 */
let viewKey = '';
/** Set by the person when they ask to see results from a goal they have since changed. */
let showLeftovers = false;

const TIER_TONE: Record<string, 'green' | 'violet' | 'grey' | 'red'> = {
  strong: 'green',
  possible: 'violet',
  weak: 'grey',
  blocked: 'red',
};

const MATCH: Record<Filter, (j: JobRow) => boolean> = {
  strong: j => j.tier === 'strong',
  possible: j => j.tier === 'possible' || j.tier === 'weak',
  blocked: j => j.tier === 'blocked',
  shortlisted: j => j.judgement === 'shortlisted',
  all: () => true,
};

const WEEK = 7 * 24 * 60 * 60 * 1000;

/**
 * How worth acting on a job is, from what is actually known about it.
 *
 * "Best fit" is the obvious way to order this list and it does not work here: measured over the person's own
 * 301 discovered jobs, a fit score was present on 2% of rows and matched evidence on none, because a job can
 * only be scored once its description has been read. Ordering a list by a field that is almost always zero
 * leaves it in whatever order the tie-breaker happens to give, which is how a 68/100 role ended up below four
 * unscored ones. This ranks on what the board does tell us, which was measured at 44% coverage for a connection
 * to the employer, 36% for the apply route and 32% for the posting age.
 *
 * The weights say what the product is for. A way in beats everything, because a referral is the whole point. A
 * poster who is reading applications beats a fresher posting that nobody is watching. Anything already applied
 * for sinks, since re-reading it costs attention and returns nothing. Where a real fit score does exist it
 * leads, because a read description beats every proxy here.
 */
export function actScore(job: JobRow, now = Date.now()): number {
  if (job.tier === 'blocked') return -1000;
  let score = job.fitAssessed ? job.fit * 4 : 0;
  if (job.signals?.applied) score -= 400;
  if (job.judgement === 'rejected') score -= 400;
  if (job.networkHint) score += /connection/i.test(job.networkHint) ? 120 : 70;
  if (job.signals?.activelyReviewing) score += 90;
  if (job.signals?.earlyApplicant) score += 60;
  if (job.judgement === 'shortlisted') score += 50;
  if (job.applyType === 'easy-apply') score += 25;
  if (job.signals?.verified) score += 15;
  if (job.signals?.viewed) score -= 30; // already looked at it and did not act
  const age = job.postedAt ? now - job.postedAt : undefined;
  if (age !== undefined) {
    // A posting's age is the one hard deadline on this screen: an internship open two months is usually filled.
    if (age < WEEK) score += 80;
    else if (age < 4 * WEEK) score += 30;
    else score -= 60;
  }
  return score;
}

function row(job: JobRow, ctx: Ctx, queuedRefs: Set<string>, pinnedSet: Set<string>): HTMLElement {
  const met = job.evidence.filter(e => e.state === 'met').length;
  const inQueue = queuedRefs.has(job.id) || queuedRefs.has(job.url);
  const companyPinned = pinnedSet.has(canonicalCompany(job.company));
  return div('row row-queue', [
    div('row-title', [
      div('inline', [text('span', 'row-company', job.company), companyPinned ? pill('Pinned', 'violet') : null]),
      externalLink(job.title, job.url, 'cell-strong cell-link'),
      text(
        'div',
        'cell-muted',
        `${job.location || 'Location unknown'}${job.applyType && job.applyType !== 'unknown' ? ` · ${job.applyType}` : ''}${job.evidence.length ? ` · ${met}/${job.evidence.length} matched` : ''}`,
      ),
      job.aiWhy ? text('div', 'cell-muted', `Why: ${job.aiWhy}`) : null,
      /*
       * What LinkedIn's own card said. These carry the row when the fit score cannot: measured over the person's
       * own results, fit was present on 2% of rows and matched evidence on none, while the card supplied a
       * referral path on 44%, an apply route on 36% and a posting age on 32%. "Applied" is the one that has to
       * be impossible to miss -- offering back a job they already applied for is worse than showing nothing.
       */
      div('inline signals', [
        job.signals?.applied ? pill('You applied', 'blue') : null,
        job.signals?.activelyReviewing ? pill('Reviewing applicants', 'green') : null,
        job.signals?.earlyApplicant ? pill('Early applicant', 'green') : null,
        job.applyType === 'easy-apply' ? pill('Easy Apply', 'violet') : null,
        job.signals?.verified ? pill('Verified', 'grey') : null,
        job.signals?.viewed && !job.signals.applied ? pill('Seen', 'grey') : null,
        job.networkHint ? text('span', 'cell-muted', job.networkHint) : null,
      ]),
      job.alsoOn?.length
        ? div('inline also-on', [
            text('span', 'cell-muted', 'Also on'),
            ...job.alsoOn.map(a => externalLink(a.name, a.url, 'also-on-link')),
          ])
        : null,
    ]),
    div('col-hide', [pill(job.source.replace(/ Jobs$/, ''), /^LinkedIn/.test(job.source) ? 'grey' : 'blue')]),
    div('', [
      pill(
        job.tier === 'blocked' ? 'Not eligible' : !job.fitAssessed && job.fit === 0 ? 'Unscored' : `Fit ${job.fit}`,
        !job.fitAssessed && job.fit === 0 ? 'grey' : (TIER_TONE[job.tier] ?? 'grey'),
      ),
    ]),
    div('col-hide', [job.postedAt ? text('div', 'cell-muted', ago(job.postedAt)) : null]),
    div('inline', [
      inQueue
        ? pill('In queue', 'blue')
        : job.judgement === 'shortlisted'
          ? pill('Shortlisted', 'green')
          : job.judgement === 'rejected'
            ? pill('Dismissed', 'red')
            : null,
      !inQueue && job.tier !== 'blocked'
        ? button(
            job.judgement === 'shortlisted' ? 'Unshortlist' : 'Shortlist',
            job.judgement === 'shortlisted' ? 'btn btn-sm btn-ghost' : 'btn btn-sm',
            () =>
              ctx.run({
                kind: 'workspace',
                action: 'judgeJob',
                id: job.id,
                judgement: job.judgement === 'shortlisted' ? 'none' : 'shortlisted',
              }),
          )
        : null,
      // Acting on a job happens in one place, Home, with the job selected beside its next step.
      button('Apply or ask →', 'btn btn-sm btn-primary', () => {
        writeSelectedJob(jobKey(job.url));
        ctx.go('overview');
      }),
      button(openJob === job.id ? 'Hide' : 'Why?', 'btn btn-sm btn-ghost', () => {
        openJob = openJob === job.id ? null : job.id;
        ctx.redraw();
      }),
    ]),
  ]);
}

function companyOverflowMenu(companyName: string, pinned: boolean, panelUrl: string, ctx: Ctx): HTMLElement {
  const summary = el('summary', { class: 'btn btn-sm btn-ghost', ariaLabel: `More actions for ${companyName}` }, ['•••']);
  const menu = el('details', { class: 'overflow-menu' }, [
    summary,
    div('overflow-popover', [
      button(pinned ? 'Unpin company' : 'Boost priority (Pin)', 'btn btn-sm btn-ghost', () => {
        menu.open = false;
        void ctx.run({ kind: 'campaign', action: 'pinCompany', company: companyName, pinned: !pinned });
      }),
      button('Open on LinkedIn + Panel', 'btn btn-sm btn-ghost', () => {
        menu.open = false;
        ctx.openPanel(panelUrl);
      }),
    ]),
  ]);
  return menu;
}

function feedPostsCard(ctx: Ctx): HTMLElement | null {
  const posts = ctx.workspace?.feedPosts ?? [];
  if (!posts.length) return null;
  const rows = posts.map(post => {
    const copyPitchBtn = button('Copy pitch', 'btn btn-sm btn-primary', async () => {
      const value = post.pitch || post.subtitle || post.title;
      const ok = await navigator.clipboard
        ?.writeText(value)
        .then(() => true)
        .catch(() => false);
      ctx.inform(ok ? `Pitch copied for ${post.title}.` : 'Select and copy the pitch text.');
    });
    const outLink = post.email
      ? externalLink(`Email ${post.email}`, `mailto:${post.email}`, 'btn btn-sm')
      : post.applyUrl
        ? externalLink('Apply link', post.applyUrl, 'btn btn-sm')
        : post.authorProfile
          ? externalLink(`Open ${post.author || 'author'} DM`, post.authorProfile, 'btn btn-sm')
          : null;
    return div('company-group', [
      div('company-group-head', [
        div('row-title', [
          div('inline', [
            post.company ? text('span', 'row-company', post.company) : null,
            pill(post.applyMethodLabel || 'Feed Hiring Post', 'violet'),
            post.status && post.status !== 'saved' ? pill(post.status, 'green') : null,
            text('span', 'cell-muted', `Saved ${ago(post.savedAt)}`),
          ]),
          externalLink(post.title, post.url, 'cell-strong cell-link'),
          post.subtitle ? text('div', 'cell-muted', post.subtitle) : null,
        ]),
        div('inline', [
          copyPitchBtn,
          outLink,
          copyLinkButton(post.url, 'Copy post'),
          button('Remove', 'btn btn-sm btn-ghost', () => ctx.runNetwork({ kind: 'network', action: 'forget', url: post.url })),
        ]),
      ]),
      post.warning ? div('note note-amber', [text('strong', '', 'Author rule: '), post.warning]) : null,
      post.pitch ? div('note note-violet', [text('strong', '', 'Draft pitch: '), post.pitch]) : null,
    ]);
  });
  return card('Captured Feed Hiring Posts', {
    sub: 'Hiring posts saved from your LinkedIn feed — with author caveats, tailored pitches, and follow-up status.',
    body: rows,
  });
}

export function jobs(ctx: Ctx): HTMLElement {
  // Opening the list once is what ends "your turn" for a finished search, on the dashboard as in the side panel.
  if (ctx.workspace?.jobSearch?.unseen)
    void chrome.runtime?.sendMessage?.({ kind: 'network', action: 'seenJobSearch' })?.catch?.(() => undefined);
  /*
   * Only the jobs discovered for the goal the person holds now.
   *
   * The discovered pool is a store that outlives any one goal, and nothing scoped it. Changing the target from
   * "Product Management Intern" to "Founder's Office Intern" re-planned the search terms but left every earlier
   * result in the list: under a Founder's Office campaign, 41 of the 50 rows on screen were product, marketing,
   * design and engineering internships from the previous goal. A job carries the roles it was found under, so
   * the ones that belong to this goal can be told from the ones that do not.
   *
   * Jobs discovered before this was recorded have no roles at all. They are kept rather than hidden -- hiding
   * someone's existing pool on an upgrade is worse than showing it -- and simply cannot be attributed.
   */
  const pool = ctx.workspace?.jobs ?? [];
  const goals = ctx.view.campaign?.targetRoles ?? [];
  const forThisGoal = (j: JobRow): boolean => !j.forRoles?.length || j.forRoles.some(r => goals.includes(r));
  const leftovers = goals.length ? pool.filter(j => !forThisGoal(j)) : [];
  const nextKey = `${ctx.view.campaign?.id ?? ''}:${goals.join('|')}:${ctx.workspace?.jobSearch?.startedAt ?? 0}`;
  if (nextKey !== viewKey) {
    viewKey = nextKey;
    filter = 'all';
    sortBy = 'act';
    currentPage = 1;
    query = '';
    openJob = null;
    userSelectedFilter = false;
    showLeftovers = false;
  }
  /*
   * When every job came from an earlier goal, hiding them all left an empty screen saying the search "finished
   * without producing jobs", while Home counted the very same jobs as ready to review. Those jobs are shown, and the
   * note above the list says where they came from.
   */
  const onlyLeftovers = leftovers.length > 0 && leftovers.length === pool.length;
  const all = leftovers.length && !showLeftovers && !onlyLeftovers ? pool.filter(forThisGoal) : pool;
  const capturedCard = feedPostsCard(ctx);
  const contacts = ctx.workspace?.contacts ?? [];
  const queuedUrls = new Set(ctx.view.queue.flatMap(q => [q.jobId, q.url].filter((v): v is string => !!v)));
  const pinnedSet = new Set(ctx.view.campaign?.referral.pinnedCompanies ?? []);
  const contactsByCompany = new Map<string, number>();
  for (const c of contacts) {
    if (c.suppressed) continue;
    const key = canonicalCompany(c.company ?? '');
    if (key) contactsByCompany.set(key, (contactsByCompany.get(key) ?? 0) + 1);
  }
  if (!all.length) {
    userSelectedFilter = false;
    const page = div('stack');
    if (capturedCard) page.append(capturedCard);
    const search = ctx.workspace?.jobSearch;
    const linkedinConnected = !!ctx.workspace?.connections.linkedin;
    if (search?.status === 'finding') {
      page.append(
        div('banner banner-progress', [
          icon('search', 18),
          `Searching for jobs. ${search.found} jobs found; ${search.cursor} of ${search.totalTerms || 'several'} search titles checked. Referral Scout will then assess the results against your CV and LinkedIn background.`,
          button('Finish with current results', 'btn btn-sm', () => ctx.runNetwork({ kind: 'network', action: 'finishJobSearch' })),
        ]),
      );
    }
    page.append(
      emptyState({
        icon: linkedinConnected ? 'briefcase' : 'person',
        title:
          search?.status === 'choosing'
            ? 'No suitable jobs in this search'
            : linkedinConnected
              ? 'No jobs discovered yet'
              : 'Connect LinkedIn first',
        description:
          search?.status === 'choosing'
            ? 'The search finished without producing jobs to review. Try broadening the role or location in Campaign.'
            : linkedinConnected
              ? 'Start a LinkedIn Jobs search using the roles and location saved in Campaign. Referral Scout searches related titles, reads available descriptions and ranks them against your CV and LinkedIn background.'
              : 'Read your own LinkedIn profile in Profile & Answers first so Referral Scout can verify your session before searching LinkedIn Jobs.',
        action: linkedinConnected
          ? button(
              search?.status === 'finding' ? 'Search is running' : 'Find jobs',
              'btn btn-primary',
              () => ctx.runNetwork({ kind: 'network', action: 'findJobs' }),
              { disabled: search?.status === 'finding' },
            )
          : button('Open Profile & Answers', 'btn btn-primary', () => ctx.go('profile')),
      }),
    );
    return page;
  }

  /*
   * Counts are taken after the search box, not before it.
   *
   * They used to be counted over every discovered job while the list below showed only what the search box let
   * through, so the two disagreed openly: a tab reading "Possible 285" above a list reading "Showing 1-50 of 109".
   * A count is a promise about what clicking will show.
   */
  const queryOf = (): string => query.trim().toLowerCase();
  const matchesQuery = (j: JobRow): boolean => {
    const q = queryOf();
    return !q || `${j.title} ${j.company} ${j.location} ${j.source}`.toLowerCase().includes(q);
  };
  const countsFor = (pool: JobRow[]) => ({
    strong: pool.filter(MATCH.strong).length,
    possible: pool.filter(MATCH.possible).length,
    blocked: pool.filter(MATCH.blocked).length,
    shortlisted: pool.filter(MATCH.shortlisted).length,
    all: pool.length,
  });
  const totals = countsFor(all);
  const counts = countsFor(all.filter(matchesQuery));

  /*
   * The screen opens on the strong matches when there are any, which is the right default and was invisible:
   * one strong match in a pool of three hundred meant arriving at a one-row list with three hundred jobs
   * apparently gone, and nothing but the tab state to explain it. It says so now.
   */
  const autoFiltered = ctx.workspace?.jobSearch?.status === 'choosing' && counts.strong > 0 && !userSelectedFilter;
  if (autoFiltered) filter = 'strong';

  const page = div('stack');
  if (capturedCard) page.append(capturedCard);
  if (ctx.workspace?.jobSearch?.status === 'finding') {
    const search = ctx.workspace.jobSearch;
    const ranking = search.ranking;
    page.append(
      div('banner banner-progress', [
        icon('search', 18),
        div('', [
          text(
            'div',
            'rule-name',
            ranking
              ? `Assessing your fit: ${ranking.done} of ${ranking.total} job descriptions reviewed`
              : `Searching for jobs: ${search.found} jobs found across ${search.cursor} of ${search.totalTerms || 'several'} search titles`,
          ),
          text(
            'div',
            'cell-muted',
            'Referral Scout is using your saved CV and LinkedIn profile. You can keep using the dashboard while the search runs.',
          ),
        ]),
        button('Finish with current results', 'btn btn-sm', () => ctx.runNetwork({ kind: 'network', action: 'finishJobSearch' })),
      ]),
    );
  } else if (ctx.workspace?.jobSearch?.status === 'choosing') {
    page.append(
      div('banner banner-note', [
        icon('check', 18),
        counts.shortlisted > 0
          ? `${counts.shortlisted} role${counts.shortlisted === 1 ? '' : 's'} shortlisted. Review any remaining matches below or click Queue ${counts.shortlisted} shortlisted above to move to Applications.`
          : `Search complete: ${ctx.workspace.jobSearch.found} roles found. Review the strong matches below and shortlist the ones you want.`,
      ]),
    );
  }
  page.append(
    // The tiles describe everything discovered; the tabs below describe what the search box currently lets through.
    div('grid metrics', [
      metric('briefcase', 'Discovered', totals.all, 'across your sources'),
      metric('star', 'Strong matches', totals.strong, totals.strong ? 'worth applying for' : 'none yet', totals.strong > 0),
      metric('check', 'Shortlisted', totals.shortlisted, 'ready to queue'),
      metric('alert', 'Not eligible', totals.blocked, totals.blocked ? 'with reasons' : 'none'),
    ]),
  );

  const tabs = div('tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Job filters');
  const TAB_LABEL: [Filter, string][] = [
    ['strong', 'Strong'],
    ['possible', 'Possible'],
    ['shortlisted', 'Shortlisted'],
    ['blocked', 'Not eligible'],
    ['all', 'All'],
  ];
  const tabButtons = new Map<Filter, HTMLElement>();
  for (const [key, label] of TAB_LABEL) {
    const b = button(`${label} ${counts[key]}`, 'tab', () => {
      userSelectedFilter = true;
      filter = key;
      currentPage = 1;
      ctx.redraw();
    });
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(filter === key));
    tabButtons.set(key, b);
    tabs.append(b);
  }
  /** Typing redraws the rows without rebuilding the screen, so the counts above them have to be moved by hand. */
  const syncTabs = (): void => {
    const live = countsFor(all.filter(matchesQuery));
    for (const [key, label] of TAB_LABEL) {
      const b = tabButtons.get(key);
      if (!b) continue;
      b.textContent = `${label} ${live[key]}`;
      b.setAttribute('aria-selected', String(filter === key));
    }
  };

  const companyOrder = new Map<string, number>();
  const totalsByCompany = new Map<string, { topFit: number; shortlisted: number; roles: number }>();
  for (const j of all) {
    const key = canonicalCompany(j.company) || j.company.toLowerCase();
    const prev = totalsByCompany.get(key) ?? { topFit: 0, shortlisted: 0, roles: 0 };
    prev.roles += 1;
    prev.topFit = Math.max(prev.topFit, j.fit);
    if (j.judgement === 'shortlisted') prev.shortlisted += 1;
    totalsByCompany.set(key, prev);
  }
  [...totalsByCompany.entries()]
    .sort(
      ([ka, a], [kb, b]) =>
        Number(pinnedSet.has(kb)) - Number(pinnedSet.has(ka)) ||
        Number(b.shortlisted > 0) - Number(a.shortlisted > 0) ||
        b.topFit - a.topFit ||
        b.roles - a.roles,
    )
    .forEach(([key], idx) => companyOrder.set(key, idx + 1));

  const rowsHost = div('rows');
  const drawRows = (): void => {
    const shown = all
      .filter(MATCH[filter])
      .filter(matchesQuery)
      .sort((a, b) => {
        if (sortBy === 'company') return a.company.localeCompare(b.company) || b.fit - a.fit;
        if (sortBy === 'newest') return (b.postedAt ?? 0) - (a.postedAt ?? 0) || b.fit - a.fit;
        if (sortBy === 'act') return actScore(b) - actScore(a) || b.rank - a.rank;
        return Number(pinnedSet.has(canonicalCompany(b.company))) - Number(pinnedSet.has(canonicalCompany(a.company))) || b.rank - a.rank;
      });
    if (!shown.length) {
      // "No matching jobs" with a filter still applied reads as "the search found nothing", which is a different
      // and much more alarming thing. Name what is excluding them, and offer to undo it.
      const why = queryOf()
        ? `No jobs match “${query.trim()}” in this view.`
        : filter === 'all'
          ? 'No jobs in this view.'
          : `No jobs in this view. ${totals.all} discovered in total.`;
      rowsHost.replaceChildren(
        div('stack', [
          text('p', 'cell-muted', why),
          queryOf()
            ? button('Clear the filter', 'btn btn-sm', () => {
                query = '';
                currentPage = 1;
                ctx.redraw();
              })
            : filter !== 'all'
              ? button('Show all jobs', 'btn btn-sm', () => {
                  userSelectedFilter = true;
                  filter = 'all';
                  currentPage = 1;
                  ctx.redraw();
                })
              : null,
        ]),
      );
      syncTabs();
      return;
    }

    const totalPages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const paged = shown.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

    const groups = new Map<string, { key: string; name: string; items: JobRow[]; topFit: number }>();
    for (const j of paged) {
      const key = canonicalCompany(j.company) || j.company.toLowerCase();
      const prev = groups.get(key) ?? { key, name: j.company, items: [], topFit: 0 };
      prev.items.push(j);
      prev.topFit = Math.max(prev.topFit, j.fit);
      groups.set(key, prev);
    }

    /*
     * Company groups appear in the order the sort produced.
     *
     * The rows were sorted by the chosen sort, then grouped, and the groups were then re-sorted by `companyOrder`
     * -- a standing ranking of companies that owes nothing to the sort. So the control changed which jobs landed
     * on the page and never the order they were read in, and all three options looked identical: best fit, newest
     * and company name all came out in company-rank order. Ordering by where each group's best row landed keeps
     * the grouping, which is worth having, and lets the sort mean what it says. The #N badge still reports the
     * company's standing, which is a different question from how this list is ordered.
     */
    const groupPlace = new Map<string, number>();
    paged.forEach((j, at) => {
      const key = canonicalCompany(j.company) || j.company.toLowerCase();
      if (!groupPlace.has(key)) groupPlace.set(key, at);
    });
    const cards = [...groups.values()]
      .sort((a, b) => (groupPlace.get(a.key) ?? 0) - (groupPlace.get(b.key) ?? 0))
      .map(group => {
        const pinned = pinnedSet.has(group.key);
        const rankNum = companyOrder.get(group.key) ?? 1;
        const refs = contactsByCompany.get(group.key) ?? 0;
        const shortlistedCount = group.items.filter(j => j.judgement === 'shortlisted').length;
        const monogram = group.name.trim().charAt(0).toUpperCase() || 'C';
        const panelUrl = group.items[0]?.url || 'https://www.linkedin.com/jobs/';
        const hasScored = group.items.some(j => j.fitAssessed || j.fit > 0);
        const rationale = `Rank #${rankNum}: ${pinned ? 'Pinned priority, ' : ''}${shortlistedCount ? `${shortlistedCount} shortlisted, ` : ''}${hasScored ? `best fit ${group.topFit}/100` : 'unscored'} across ${plural(group.items.length, 'role')}`;
        const rankBadge = pill(
          hasScored ? `#${rankNum} · ${group.topFit}/100` : `#${rankNum} · Unscored`,
          !hasScored ? 'grey' : group.topFit >= 80 ? 'green' : 'violet',
        );
        rankBadge.title = rationale;

        const primaryCta =
          refs > 0
            ? button('Referrers →', 'btn btn-sm btn-primary', () => ctx.go('referrals'))
            : button('Side Panel →', 'btn btn-sm btn-primary', () => ctx.openPanel(panelUrl));

        return div('company-group', [
          div('company-group-head', [
            div('company-group-left', [
              div('company-monogram', [monogram]),
              div('row-title', [
                div('inline', [text('span', 'cell-strong', group.name), rankBadge, pinned ? pill('Pinned', 'violet') : null]),
                text(
                  'div',
                  'cell-muted',
                  `${plural(group.items.length, 'role')}${shortlistedCount ? ` · ${shortlistedCount} shortlisted` : ''} · ${refs ? plural(refs, 'referrer') : 'No referrers yet'}`,
                ),
              ]),
            ]),
            div('inline', [primaryCta, companyOverflowMenu(group.name, pinned, panelUrl, ctx)]),
          ]),
          div(
            'company-group-rows',
            group.items.map(j => row(j, ctx, queuedUrls, pinnedSet)),
          ),
        ]);
      });

    const pager = paginateControls(shown.length, currentPage, PAGE_SIZE, next => {
      currentPage = next;
      drawRows();
    });
    rowsHost.replaceChildren(...cards, ...(pager ? [pager] : []));
    syncTabs();
  };
  drawRows();
  const selected = openJob ? all.find(j => j.id === openJob) : undefined;

  const sortSelect = el('select', { class: 'btn btn-sm', 'aria-label': 'Sort jobs' }, [
    el('option', { value: 'act', text: 'Sort: Worth acting on' }),
    el('option', { value: 'fit', text: 'Sort: Best fit' }),
    el('option', { value: 'newest', text: 'Sort: Newest' }),
    el('option', { value: 'company', text: 'Sort: Company' }),
  ]) as HTMLSelectElement;
  sortSelect.value = sortBy;
  sortSelect.addEventListener('change', () => {
    sortBy = sortSelect.value as SortBy;
    currentPage = 1;
    drawRows();
  });

  const filterBar = div('filter-bar', [
    tabs,
    sortSelect,
    searchBar({
      placeholder: 'Filter by role, company, location…',
      value: query,
      ariaLabel: 'Filter discovered jobs',
      onInput: val => {
        query = val;
        currentPage = 1;
        drawRows();
      },
    }),
  ]);

  const exportCsv = (): void => {
    const header = ['Company', 'Title', 'Location', 'Fit', 'Status', 'URL'];
    const lines = [
      header.join(','),
      ...all.map(j =>
        [j.company, j.title, j.location, String(j.fit), j.judgement || 'discovered', j.url]
          .map(v => `"${String(v).replace(/"/g, '""')}"`)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `referral-scout-jobs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    ctx.inform(`Exported ${all.length} jobs to CSV.`);
  };

  /*
   * Say when the scores are missing, rather than printing "Unscored" 49 times and leaving the person to wonder.
   *
   * This screen exists to show the evidence behind a verdict, so a pool where almost nothing was scored is not a
   * neutral state to render quietly -- every row reads "Unscored · 0/1 matched" and the screen looks broken
   * because, for its own purpose, it is. The cause is upstream: a job can only be scored from its description,
   * and when those could not be read there is nothing to judge against. Naming it points at the fix (re-check,
   * which re-reads and re-scores) instead of leaving a wall of grey pills.
   */
  const unscored = all.filter(j => !j.fitAssessed && j.fit === 0).length;
  const mostlyUnscored = all.length >= 5 && unscored / all.length >= 0.5;
  const unscoredBanner = mostlyUnscored
    ? div('banner banner-warn', [
        icon('alert', 18),
        `${unscored} of ${all.length} jobs could not be scored, because their descriptions were not read. ` +
          `They are listed, but the fit and the matched requirements are unknown rather than low.`,
        button('Re-check against my profile', 'btn btn-sm', () => ctx.run({ kind: 'workspace', action: 'requalify' })),
      ])
    : null;

  const autoFilterNote =
    autoFiltered && counts.all > counts.strong
      ? div('banner', [
          icon('star', 18),
          `Showing the ${counts.strong} strongest ${counts.strong === 1 ? 'match' : 'matches'} of ${counts.all}. ` +
            `The rest are still here under the other tabs.`,
          button('Show all ' + counts.all, 'btn btn-sm', () => {
            userSelectedFilter = true;
            filter = 'all';
            currentPage = 1;
            ctx.redraw();
          }),
        ])
      : null;

  const leftoverNote = onlyLeftovers
    ? div('banner', [
        icon('search', 18),
        `These ${leftovers.length} ${leftovers.length === 1 ? 'job was' : 'jobs were'} found under an earlier goal${
          goals.length ? `, before this campaign became “${goals.join(', ')}”` : ''
        }. Find jobs to search for the current goal.`,
      ])
    : leftovers.length && !showLeftovers
      ? div('banner', [
          icon('search', 18),
          `${leftovers.length} ${leftovers.length === 1 ? 'job' : 'jobs'} found under an earlier goal ${
            goals.length ? `are not shown, because this campaign is now “${goals.join(', ')}”.` : 'are not shown.'
          }`,
          button('Show them too', 'btn btn-sm', () => {
            showLeftovers = true;
            ctx.redraw();
          }),
        ])
      : null;

  const list = card('Discovered jobs', {
    sub: 'Eligibility first, then how well your evidence matches. Click any title to open the posting.',
    link: div('inline', [
      button('Export CSV', 'btn-link', exportCsv),
      button('Re-check against my profile', 'btn-link', () => ctx.run({ kind: 'workspace', action: 'requalify' })),
    ]),
    body: [
      ...(leftoverNote ? [leftoverNote] : []),
      ...(autoFilterNote ? [autoFilterNote] : []),
      ...(unscoredBanner ? [unscoredBanner] : []),
      filterBar,
      rowsHost,
    ],
  });

  const side = selected
    ? opportunityWorkspace(selected, ctx, () => {
        openJob = null;
        ctx.redraw();
      })
    : card('Why a job is here', {
        body: [
          div('note note-violet', [
            text(
              'p',
              '',
              'Eligibility is a gate, not a low score. A role you cannot hold is never shown as a strong match, whatever the overlap looks like.',
            ),
          ]),
          div('note', [
            text(
              'p',
              '',
              'A requirement marked “not found” means it is not in your profile — not that you cannot do it. Adding it to your profile changes the shortlist.',
            ),
          ]),
          text('p', 'cell-muted', 'Pick “Why?” on any job to see its evidence.'),
        ],
      });

  page.append(div('grid split', [list, side]));

  if (
    ctx.workspace &&
    !ctx.workspace.connections.linkedin &&
    !ctx.workspace.cv.hasText &&
    !ctx.workspace.profile.skills.length &&
    !ctx.workspace.profile.employment.some(e => e.technologies.length) &&
    !ctx.workspace.profile.projects.some(p => p.skills.length)
  )
    page.append(
      div('banner banner-note', [
        icon('info', 18),
        'Your profile has limited structured skills evidence. Referral Scout will still use your LinkedIn/CV context for ChatGPT ranking when available; if ChatGPT cannot be reached, fit scores may remain unassessed rather than being invented.',
      ]),
    );
  return page;
}

export const jobsHeader = (ctx: Ctx): { title: string; sub: string; actions: HTMLElement[] } => {
  const shortlisted = (ctx.workspace?.jobs ?? []).filter(j => j.judgement === 'shortlisted').length;
  return {
    title: 'Jobs',
    sub: 'LinkedIn Jobs discovery, ranked against your CV and LinkedIn background. Each result shows why it matches and what is uncertain.',
    actions: [
      button(
        ctx.workspace?.jobSearch?.status === 'finding' ? 'Searching for jobs…' : 'Find jobs',
        'btn btn-primary',
        () => ctx.runNetwork({ kind: 'network', action: 'findJobs' }),
        { disabled: ctx.workspace?.jobSearch?.status === 'finding' },
      ),
      shortlisted
        ? button(`Queue ${shortlisted} shortlisted`, 'btn', async () => {
            await ctx.run({ kind: 'workspace', action: 'enqueueShortlisted' });
            ctx.go('applications');
          })
        : button('Open application queue', 'btn', () => ctx.go('applications')),
      button('Profile', 'btn', () => ctx.go('profile')),
    ],
  };
};

export const shortlistedCount = (rows: readonly JobRow[]): number => rows.filter(j => j.judgement === 'shortlisted').length;
export const describeTier = (tier: string): string =>
  tier === 'strong' ? 'Strong match' : tier === 'possible' ? 'Possible' : tier === 'blocked' ? 'Not eligible' : 'Weak match';
export const plurals = plural;
