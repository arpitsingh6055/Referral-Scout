/**
 * Screen 01 — campaign command centre (specification 16.3).
 *
 * It answers one question: is my search progressing, and what needs me? The two pipelines are drawn as separate
 * progress, never as one combined bar, because an application queue that is three-quarters done says nothing
 * about outreach and a single bar would imply one is waiting for the other.
 */

import { canonicalCompany } from '../../../shared/domain/job';
import { ago, button, card, div, emptyState, externalLink, icon, metric, pill, plural, progress, text } from '../dom';
import type { Ctx } from '../shell';

function buildTodayPriorities(ctx: Ctx): HTMLElement | null {
  const actions = (ctx.view.actions ?? []).filter(a => a.status === 'open').slice(0, 5);
  if (!actions.length) return null;
  return card("Today's Priorities", {
    sub: 'Highest-impact moves across your applications, replies, and outreach.',
    link: button('Sync Gmail', 'btn btn-sm', () => ctx.run({ kind: 'campaign', action: 'gmailSync' })),
    body: [
      div(
        'action-feed',
        actions.map(a =>
          div('row row-compact', [
            div('row-title', [
              div('inline', [
                pill(
                  a.priorityScore >= 90 ? 'Urgent' : a.priorityScore >= 75 ? 'Action' : 'Next',
                  a.priorityScore >= 90 ? 'red' : a.priorityScore >= 75 ? 'amber' : 'violet',
                ),
                a.companyName ? text('span', 'row-company', a.companyName) : null,
              ]),
              text('div', 'cell-strong', a.title),
              text('div', 'cell-muted', a.reason),
            ]),
            div('inline', [
              button(a.ctaLabel, 'btn btn-sm btn-primary', () => {
                if (a.kind === 'outreach-approval' && a.outreachId) {
                  return ctx.run({ kind: 'campaign', action: 'approveOutreach', outreachId: a.outreachId });
                }
                if (a.kind === 'reply-needs-response' || a.kind === 'ambiguous-thread') {
                  ctx.go('people');
                  return;
                }
                if (a.kind === 'review-high-fit-jobs') {
                  ctx.go('jobs');
                  return;
                }
                ctx.go('needs-you');
              }),
              button('Snooze', 'btn btn-sm btn-ghost', () =>
                ctx.run({ kind: 'campaign', action: 'dismissAction', actionId: a.id, snoozeHours: 24 }),
              ),
            ]),
          ]),
        ),
      ),
    ],
  });
}

function buildCommandCenter(ctx: Ctx): HTMLElement | null {
  const jobs = ctx.workspace?.jobs ?? [];
  const contacts = ctx.workspace?.contacts ?? [];
  const queue = ctx.view.queue ?? [];
  if (!jobs.length && !queue.length) return null;

  const pinned = new Set(ctx.view.campaign?.referral.pinnedCompanies ?? []);
  const contactsByCompany = new Map<string, number>();
  for (const c of contacts) {
    if (c.suppressed) continue;
    const key = canonicalCompany(c.company ?? '');
    if (key) contactsByCompany.set(key, (contactsByCompany.get(key) ?? 0) + 1);
  }

  const queueUrls = new Set(queue.flatMap(q => [q.jobId, q.url].filter((v): v is string => !!v)));
  const companies = new Map<
    string,
    {
      key: string;
      name: string;
      roles: number;
      shortlisted: number;
      queued: number;
      topFit: number;
      hasScored: boolean;
      pinned: boolean;
      url?: string;
    }
  >();

  for (const j of jobs) {
    if (j.judgement === 'rejected') continue;
    const key = canonicalCompany(j.company) || j.company.toLowerCase();
    const prev = companies.get(key) ?? {
      key,
      name: j.company,
      roles: 0,
      shortlisted: 0,
      queued: 0,
      topFit: 0,
      hasScored: false,
      pinned: pinned.has(key),
      url: j.url,
    };
    prev.roles += 1;
    if (j.judgement === 'shortlisted') prev.shortlisted += 1;
    if (queueUrls.has(j.id) || queueUrls.has(j.url)) prev.queued += 1;
    if (j.fitAssessed || j.fit > 0) prev.hasScored = true;
    prev.topFit = Math.max(prev.topFit, j.fit);
    if (!prev.url && j.url) prev.url = j.url;
    companies.set(key, prev);
  }

  const ranked = [...companies.values()]
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        Number(b.shortlisted > 0) - Number(a.shortlisted > 0) ||
        Number(b.hasScored) - Number(a.hasScored) ||
        b.topFit - a.topFit,
    )
    .slice(0, 12);
  if (!ranked.length) return null;

  return card('Shortlisted & Target Companies', {
    sub: 'Launch LinkedIn with the Side Panel open, review matched roles, or queue applications in 1 click.',
    link: button('Side Panel on LinkedIn →', 'btn btn-sm btn-primary', () => ctx.openPanel('https://www.linkedin.com/jobs/')),
    body: [
      div(
        'rows',
        ranked.map((co, idx) => {
          const refs = contactsByCompany.get(co.key) ?? 0;
          const monogram = co.name.trim().charAt(0).toUpperCase() || 'C';
          const primaryBtn =
            co.shortlisted > 0 && co.queued < co.shortlisted
              ? button('Queue Roles', 'btn btn-sm btn-primary', () => ctx.run({ kind: 'workspace', action: 'enqueueShortlisted' }))
              : refs > 0
                ? button('View Referrers', 'btn btn-sm btn-primary', () => ctx.go('people'))
                : button('Find Referrers', 'btn btn-sm btn-primary', () => ctx.openPanel(co.url || 'https://www.linkedin.com/jobs/'));
          return div('company-cmd-row', [
            div('company-monogram', [monogram]),
            div('row-title', [
              div('inline', [
                externalLink(co.name, co.url, 'cell-strong cell-link'),
                pill(
                  co.hasScored || co.topFit > 0 ? `#${idx + 1} · ${co.topFit}/100` : `#${idx + 1} · Unscored`,
                  co.topFit >= 80 ? 'green' : co.hasScored || co.topFit > 0 ? 'violet' : 'grey',
                ),
                co.pinned ? pill('Pinned', 'violet') : null,
              ]),
              text(
                'div',
                'cell-muted',
                `${plural(co.roles, 'matched role')}${co.shortlisted ? ` · ${co.shortlisted} shortlisted` : ''} · ${refs ? `${plural(refs, 'referrer')}` : 'No referrers yet'}`,
              ),
            ]),
            div('inline', [
              primaryBtn,
              button(co.pinned ? 'Pinned ★' : 'Pin', co.pinned ? 'btn btn-sm' : 'btn btn-sm btn-ghost', () =>
                ctx.run({ kind: 'campaign', action: 'pinCompany', company: co.name, pinned: !co.pinned }),
              ),
            ]),
          ]);
        }),
      ),
    ],
  });
}

const statusPill = (
  status: string,
  needsYou: number,
  tasks?: Partial<Record<import('../../../shared/progress-store').ProcessId, import('../../../shared/progress-store').ProgressTask>>,
): HTMLElement => {
  const applyTask = tasks?.apply_autofill;
  if (applyTask?.status === 'waiting' || applyTask?.status === 'error') return pill('Needs you', 'amber');
  if (applyTask?.status === 'running') return pill('Active', 'green');
  return needsYou > 0 && status === 'running'
    ? pill('Active · needs you', 'amber')
    : status === 'running'
      ? pill('Active', 'green')
      : status === 'stopping'
        ? pill('Finishing current work', 'amber')
        : status === 'paused'
          ? pill('Paused', 'grey')
          : status === 'completed'
            ? pill('Completed', 'green')
            : pill('Ready to start', 'violet');
};

export function overview(ctx: Ctx): HTMLElement {
  const { campaign, counts, inbox, inboxCounts, queue, stages, events, peopleIdentified } = ctx.view;
  if (!campaign)
    return emptyState({
      icon: 'target',
      title: 'Set your target role once',
      description: 'Referral Scout will find the jobs, prepare your applications and line up the people who can refer you.',
      action: button('Create a campaign', 'btn btn-primary btn-lg', () => ctx.go('setup')),
    });

  const page = div('stack');
  const todayPriorities = buildTodayPriorities(ctx);
  if (todayPriorities) page.append(todayPriorities);
  const discovery = ctx.workspace?.jobSearch;
  const discoveredJobs = ctx.workspace?.jobs ?? [];

  if (discovery?.status === 'finding') {
    const pct = discovery.ranking
      ? `${discovery.ranking.done} of ${discovery.ranking.total} descriptions scored`
      : `Found ${discovery.found} matching roles (${discovery.cursor} of ${discovery.totalTerms || 'several'} searches done)`;
    page.append(
      div('handoff-bridge', [
        div('card-head', [
          div('', [
            text('h2', 'card-title', 'Searching for jobs in another tab'),
            text('p', 'card-sub', `${pct}. Keep using this dashboard—we’ll surface top matches here automatically.`),
          ]),
          pill('Live on LinkedIn', 'violet'),
        ]),
        div('handoff-rail', [
          div('launchpad-step is-done', [
            div('launchpad-step-head', [div('launchpad-dot', [icon('check', 13)]), pill('Done', 'green')]),
            text('div', 'rule-name', 'Search started'),
            text('p', 'rule-note', `${campaign.targetRoles[0]} in ${campaign.location}`),
          ]),
          div('launchpad-step is-active', [
            div('launchpad-step-head', [div('launchpad-dot', ['2']), pill('Running', 'violet')]),
            text('div', 'rule-name', 'Scoring against your CV'),
            text('p', 'rule-note', discovery.ranking ? 'Comparing requirements with your experience' : 'Reading LinkedIn search results'),
          ]),
          div('launchpad-step', [
            div('launchpad-step-head', [div('launchpad-dot', ['3']), pill('Next', 'grey')]),
            text('div', 'rule-name', 'Review & shortlist'),
            text('p', 'rule-note', 'Pick your favorite roles to apply & ask for referrals'),
          ]),
        ]),
        div('inline', [
          button('View Live Results →', 'btn btn-primary', () => ctx.go('jobs')),
          button(
            'Open LinkedIn Tab & Panel',
            'btn',
            () =>
              void chrome.runtime
                ?.sendMessage?.({ kind: 'surface', action: 'summon-workspace', surface: 'linkedin_tab' })
                ?.catch?.(() => ctx.openPanel('https://www.linkedin.com/jobs/')),
          ),
        ]),
      ]),
    );
  } else if (discovery?.unseen) {
    page.append(
      card('Your jobs are ready to review', {
        sub: `${discovery.undecided ?? discovery.found} results are scored and ready, best matches first. Apply to the ones you like; the rest can wait or be set aside.`,
        link: pill('Action needed', 'amber'),
        body: [button('Review Discovered Jobs →', 'btn btn-primary btn-lg', () => ctx.go('jobs'))],
      }),
    );
  } else if (counts.total === 0 && discoveredJobs.length === 0 && peopleIdentified === 0 && inbox.length === 0 && events.length === 0) {
    /* Replace cold empty wall of zeros with a guided 3-step Post-Setup Launchpad */
    const linkedinConnected = !!ctx.workspace?.connections.linkedin;
    page.append(
      div('launchpad-hero', [
        div('', [
          text('h2', 'launchpad-title', 'You’re all set to find your first roles.'),
          text(
            'p',
            'launchpad-sub',
            `Your search goal (${campaign.targetRoles.join(', ')} · ${campaign.location}) is ready. Kick off a LinkedIn search now—we’ll read listings and score them against your profile automatically.`,
          ),
        ]),
        div('launchpad-steps', [
          div('launchpad-step is-done', [
            div('launchpad-step-head', [div('launchpad-dot', [icon('check', 13)]), pill('Done', 'green')]),
            text('div', 'rule-name', '1. Search goal saved'),
            text('p', 'rule-note', `${campaign.employmentType} · ${campaign.location}`),
          ]),
          div('launchpad-step is-active', [
            div('launchpad-step-head', [div('launchpad-dot', ['2']), pill('Next step', 'violet')]),
            text('div', 'rule-name', '2. Find matching jobs'),
            text('p', 'rule-note', 'Opens LinkedIn quietly, checks descriptions, and ranks fits against your profile.'),
          ]),
          div('launchpad-step', [
            div('launchpad-step-head', [div('launchpad-dot', ['3']), pill('Up next', 'grey')]),
            text('div', 'rule-name', '3. Apply & request referrals'),
            text('p', 'rule-note', 'Approve top matches, autofill forms, and line up referrers at each company.'),
          ]),
        ]),
        div('inline', [
          linkedinConnected
            ? button('Find Jobs →', 'btn btn-primary btn-lg', () => ctx.runNetwork({ kind: 'network', action: 'findJobs' }), {
                'data-busy-label': 'Starting LinkedIn Search…',
                'data-progress': 'Opening LinkedIn Jobs search…',
              })
            : button('Connect LinkedIn First →', 'btn btn-primary btn-lg', () => ctx.go('profile')),
          button('Edit Search Goal', 'btn btn-ghost', () => ctx.go('setup')),
        ]),
      ]),
    );
    return page;
  }

  const shortlistedJobsCount = discoveredJobs.filter(j => j.judgement === 'shortlisted').length;
  const strongJobsCount = discoveredJobs.filter(j => j.tier === 'strong').length;
  page.append(
    div('grid metrics', [
      metric(
        'briefcase',
        'Shortlisted jobs',
        shortlistedJobsCount || counts.total,
        shortlistedJobsCount
          ? `${strongJobsCount} strong ${strongJobsCount === 1 ? 'match' : 'matches'}`
          : counts.queued
            ? `${counts.queued} waiting in the queue`
            : `${discoveredJobs.length} discovered`,
      ),
      metric(
        'list',
        'Applications',
        counts.submitted,
        counts.submitted ? `${counts.submitted} confirmed submitted` : 'none submitted yet',
        counts.submitted > 0,
      ),
      metric('people', 'People identified', peopleIdentified, peopleIdentified ? 'across this campaign' : 'none yet'),
      metric(
        'alert',
        'Needs you',
        inboxCounts.open,
        inboxCounts.blocked ? `${plural(inboxCounts.blocked, 'application')} waiting` : 'nothing waiting',
      ),
    ]),
  );

  // Three independent pipeline status cards (discovery, applications, referrals advance independently)
  const discoveryDone = discoveredJobs.length > 0 || stages[0]?.done;
  const applyDone = counts.submitted > 0;
  const applyActive = counts.running > 0 || counts.queued > 0;
  const referralDone = !!stages[3]?.done;
  const referralActive = peopleIdentified > 0 || (ctx.view.outreach?.length ?? 0) > 0;

  const statusCards = div('status-cards', [
    div('status-card', [
      div('between', [
        text('span', 'cell-strong', 'Discovery'),
        pill(discoveryDone ? 'Active' : 'Not started', discoveryDone ? 'green' : 'grey'),
      ]),
      text(
        'div',
        'cell-muted',
        discoveredJobs.length
          ? `${discoveredJobs.length} found · ${shortlistedJobsCount} shortlisted`
          : 'Search LinkedIn and your job sites for matching roles',
      ),
      button('View jobs →', 'btn-link', () => ctx.go('jobs')),
    ]),
    div('status-card', [
      div('between', [
        text('span', 'cell-strong', 'Applications'),
        pill(applyDone ? 'Submitted' : applyActive ? 'In progress' : 'Not started', applyDone ? 'green' : applyActive ? 'violet' : 'grey'),
      ]),
      text(
        'div',
        'cell-muted',
        counts.submitted
          ? `${counts.submitted} submitted · ${counts.queued + counts.running} in queue`
          : counts.queued + counts.running
            ? `${counts.queued + counts.running} queued to fill`
            : 'No applications queued yet',
      ),
      button('Open pipeline →', 'btn-link', () => ctx.go('applications')),
    ]),
    div('status-card', [
      div('between', [
        text('span', 'cell-strong', 'Referrals'),
        pill(referralDone ? 'Sent' : referralActive ? 'Ready' : 'Not started', referralDone ? 'green' : referralActive ? 'blue' : 'grey'),
      ]),
      text(
        'div',
        'cell-muted',
        peopleIdentified
          ? `${peopleIdentified} contacts${stages[3]?.detail ? ` · ${stages[3].detail}` : ''}`
          : 'Find people who can refer you',
      ),
      button('View people →', 'btn-link', () => ctx.go('people')),
    ]),
  ]);
  page.append(
    card('Tracks', {
      sub: 'Discovery, applications, and referrals advance independently.',
      body: [statusCards],
    }),
  );

  const cmdCenter = buildCommandCenter(ctx);
  if (cmdCenter) page.append(cmdCenter);

  const nextUp = queue.filter(q => q.state !== 'submitted' && q.state !== 'skipped').slice(0, 3);
  const interactiveRow = (rowEl: HTMLElement, target: 'applications' | 'needs-you'): HTMLElement => {
    rowEl.tabIndex = 0;
    rowEl.setAttribute('role', 'button');
    rowEl.addEventListener('click', () => ctx.go(target));
    rowEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        ctx.go(target);
      }
    });
    return rowEl;
  };
  const queueCard = card('Application queue', {
    sub: 'Jobs are processed automatically; exceptions move to Needs you.',
    link: button(`View all ${counts.total}`, 'btn-link', () => ctx.go('applications')),
    body: [
      nextUp.length
        ? div(
            'rows',
            nextUp.map(row =>
              interactiveRow(
                div('row row-compact row-clickable', [
                  div('row-title', [
                    text('div', 'row-company', row.company),
                    Object.assign(text('div', 'cell-strong', row.title), { title: row.title }),
                    Object.assign(text('div', 'cell-muted', `${row.stateLabel}${row.note ? ` · ${row.note}` : ''}`), {
                      title: `${row.stateLabel}${row.note ? ` · ${row.note}` : ''}`,
                    }),
                  ]),
                  progress(
                    row.percent,
                    row.progressLabel,
                    row.state === 'submitted' ? 'green' : row.state === 'needs-you' ? 'amber' : 'violet',
                  ),
                ]),
                'applications',
              ),
            ),
          )
        : text(
            'p',
            'cell-muted',
            'No applications are queued yet. Find jobs, review the matches and shortlist the roles you want to pursue.',
          ),
    ],
  });

  const needsCard = card('Needs you', {
    sub: inboxCounts.open ? 'Answer once; every waiting application carries on.' : undefined,
    link: inboxCounts.open ? button('Review', 'btn-link', () => ctx.go('needs-you')) : undefined,
    body: [
      inbox.length
        ? div(
            'rows',
            inbox
              .slice(0, 4)
              .map(item =>
                interactiveRow(
                  div('row row-compact row-clickable', [
                    div('row-title', [
                      Object.assign(text('div', 'cell-strong clamp', item.prompt), { title: item.prompt }),
                      text('div', 'cell-muted', `${item.kindLabel} · ${plural(item.affected.length, 'application')}`),
                    ]),
                    pill(item.kindLabel, item.kind === 'submission-uncertain' ? 'red' : item.kind === 'written-review' ? 'blue' : 'amber'),
                  ]),
                  'needs-you',
                ),
              ),
          )
        : text('p', 'cell-muted', 'Nothing is waiting on you.'),
    ],
  });

  const referralCard = card('Referral pipeline', {
    sub: 'One weekly budget, spent on the strongest contacts anywhere in the campaign.',
    link: button('View all', 'btn-link', () => ctx.go('referrals')),
    body: [
      peopleIdentified
        ? text(
            'p',
            'cell-muted',
            `${plural(peopleIdentified, 'person', 'people')} identified. ${plural(ctx.view.replies, 'reply', 'replies')} so far.`,
          )
        : text('p', 'cell-muted', 'No contacts identified yet.'),
    ],
  });

  page.append(div('grid thirds', [queueCard, referralCard, needsCard]));

  const confirmed = events.filter(e => e.confidence === 'verified').slice(0, 6);
  page.append(
    card('Latest confirmed outcomes', {
      sub: 'Only events with evidence behind them. Anything uncertain waits in Needs you.',
      link: button('Open activity', 'btn-link', () => ctx.go('activity')),
      body: [
        confirmed.length
          ? div(
              'rows',
              confirmed.map(e =>
                div('row row-compact', [
                  div('', [
                    text('div', 'cell-strong', `${e.company}${e.title ? ` · ${e.title}` : ''}`),
                    text('div', 'cell-muted', `${e.type.replace(/-/g, ' ')} · ${ago(e.occurredAt)}`),
                  ]),
                  pill(e.source, 'grey'),
                ]),
              ),
            )
          : text('p', 'cell-muted', 'Nothing confirmed yet.'),
      ],
    }),
  );

  return page;
}

export const overviewHeader = (ctx: Ctx): { title: string; sub: string; status?: HTMLElement; actions: HTMLElement[] } => {
  const c = ctx.view.campaign;
  if (!c) return { title: 'Referral Scout', sub: 'Set your target once and let the queues build themselves.', actions: [] };
  const running = c.status === 'running' || c.status === 'stopping';
  const discovered = ctx.workspace?.jobs ?? [];
  const shortlisted = discovered.filter(j => j.judgement === 'shortlisted').length;
  return {
    title: 'Overview',
    // The breadcrumb one line above already names the campaign; repeating it here printed it three times
    // within 80px, beside a second, different-sounding name for the same thing.
    sub: `${c.targetRoles.join(' · ')} — ${c.location}`,
    status: statusPill(c.status, ctx.view.inboxCounts.open, ctx.persistedTasks),
    actions: [
      running
        ? button('Pause application queue', 'btn', () => ctx.run({ kind: 'campaign', action: 'control', control: 'pause' }))
        : ctx.workspace?.jobSearch?.status === 'finding'
          ? button('Searching for jobs…', 'btn btn-primary', () => ctx.go('jobs'), { disabled: true })
          : ctx.workspace?.jobSearch?.status === 'choosing'
            ? button('Review discovered jobs', 'btn btn-primary', () => ctx.go('jobs'))
            : ctx.view.counts.queued === 0 && shortlisted > 0
              ? button(`Queue ${shortlisted} shortlisted`, 'btn btn-primary', async () => {
                  await ctx.run({ kind: 'workspace', action: 'enqueueShortlisted' });
                  ctx.go('applications');
                })
              : ctx.view.counts.queued === 0 && discovered.length > 0
                ? button(`Review ${discovered.length} jobs`, 'btn btn-primary', () => ctx.go('jobs'))
                : ctx.view.counts.queued === 0
                  ? button('Find jobs', 'btn btn-primary', () => ctx.runNetwork({ kind: 'network', action: 'findJobs' }))
                  : button('Start application queue', 'btn btn-primary', () =>
                      ctx.run({ kind: 'campaign', action: 'control', control: c.status === 'paused' ? 'resume' : 'start' }),
                    ),
      button('Side Panel on LinkedIn', 'btn', () => ctx.openPanel('https://www.linkedin.com/jobs/')),
    ],
  };
};
