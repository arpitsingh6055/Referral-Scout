/**
 * A state-matrix audit of the Jobs screen.
 *
 * Bugs on this screen have been found one complaint at a time. This renders it across the states it will
 * actually meet — empty, mid-search, all-unscored, all-blocked, stale goal, long pool, active filter — and
 * asserts what must hold in every one of them. Anything that fails here is a bug nobody had to notice.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { newCampaign } from '../src/shared/domain/campaign';
import { emptyProfile } from '../src/shared/domain/profile';
import type { Ctx } from '../src/ui/workbench/shell';
import { jobs } from '../src/ui/workbench/screens/jobs';

type JobRow = NonNullable<Ctx['workspace']>['jobs'][number];

const mk = (over: Partial<JobRow> & { id: string }): JobRow =>
  ({
    company: `Co${over.id}`,
    title: 'Intern',
    location: 'India',
    url: `https://www.linkedin.com/jobs/view/${over.id}/`,
    source: 'LinkedIn Jobs',
    applyType: 'unknown',
    fit: 0,
    fitAssessed: false,
    tier: 'possible',
    eligibility: 'eligible',
    freshness: 'fresh',
    evidence: [],
    checks: [],
    rejectionReasons: [],
    preferenceNotes: [],
    judgement: 'none',
    rank: 0,
    ...over,
  }) as JobRow;

function ctxOf(jobRows: JobRow[], opts: { status?: string; goals?: string[]; startedAt?: number } = {}): Ctx {
  const profile = emptyProfile();
  profile.identity.profileUrl = 'https://www.linkedin.com/in/example/';
  return {
    view: {
      campaign: newCampaign({ name: 'C', targetRoles: opts.goals ?? ['PM Intern'], location: 'India' }),
      counts: { total: 0, queued: 0, active: 0, needsYou: 0, uncertain: 0, submitted: 0, failed: 0 },
      inboxCounts: { total: 0, open: 0, high: 0 },
      queue: [],
      inbox: [],
      factSections: [],
      completeness: { complete: 0, total: 0, missing: [] },
      stages: [],
      events: [],
      workers: { active: 0, limit: 1 },
      peopleIdentified: 0,
      replies: 0,
    },
    workspace: {
      profile,
      conflicts: [],
      facts: [],
      learnedAnswers: [],
      feedPosts: [],
      contacts: [],
      connections: { linkedin: true },
      jobs: jobRows,
      jobSearch: { status: opts.status ?? 'choosing', cursor: 1, totalTerms: 2, found: jobRows.length, startedAt: opts.startedAt ?? 1 },
    },
    theme: 'dark',
    setTheme: vi.fn(),
    run: vi.fn(),
    runNetwork: vi.fn(),
    openExternal: vi.fn(),
    inform: vi.fn(),
    go: vi.fn(),
    openPanel: vi.fn(),
    redraw: vi.fn(),
    refresh: vi.fn(),
    fail: vi.fn(),
    busyAction: '',
  } as unknown as Ctx;
}

let seq = 100;
const fresh = (jobRows: JobRow[], opts: Parameters<typeof ctxOf>[1] = {}) => ctxOf(jobRows, { startedAt: seq++, ...opts });

const STATES: { name: string; ctx: () => Ctx }[] = [
  { name: 'empty pool', ctx: () => fresh([]) },
  { name: 'mid-search, nothing yet', ctx: () => fresh([], { status: 'finding' }) },
  { name: 'one unscored job', ctx: () => fresh([mk({ id: '1' })]) },
  { name: 'all unscored (the real pool)', ctx: () => fresh(Array.from({ length: 60 }, (_, i) => mk({ id: String(i) }))) },
  { name: 'all blocked', ctx: () => fresh(Array.from({ length: 5 }, (_, i) => mk({ id: String(i), tier: 'blocked' }))) },
  {
    name: 'all already applied',
    ctx: () => fresh(Array.from({ length: 5 }, (_, i) => mk({ id: String(i), signals: { applied: true } } as never))),
  },
  { name: 'mixed scored and unscored', ctx: () => fresh([mk({ id: '1', fit: 90, fitAssessed: true, tier: 'strong' }), mk({ id: '2' })]) },
  { name: 'pool larger than one page', ctx: () => fresh(Array.from({ length: 137 }, (_, i) => mk({ id: String(i) }))) },
  {
    name: 'every job from an abandoned goal',
    ctx: () => fresh([mk({ id: '1', forRoles: ['Old Goal'] } as never)], { goals: ['New Goal'] }),
  },
  { name: 'shortlisted only', ctx: () => fresh([mk({ id: '1', judgement: 'shortlisted' })]) },
  { name: 'missing optional fields', ctx: () => fresh([mk({ id: '1', location: '', title: '', company: '' })]) },
];

const txt = () => document.body.textContent ?? '';
const tabCount = (name: string) => {
  const t = [...document.querySelectorAll('[role="tab"]')].map(e => e.textContent ?? '').find(x => x.startsWith(name));
  return t ? Number(/(\d+)$/.exec(t)?.[1] ?? NaN) : undefined;
};
const rowCount = () => document.querySelectorAll('.row.row-queue').length;

beforeEach(() => document.body.replaceChildren());

it.each(STATES.map(s => [s.name, s] as const))('renders without throwing: %s', (_n, state) => {
  expect(() => document.body.replaceChildren(jobs(state.ctx()))).not.toThrow();
});

it.each(STATES.map(s => [s.name, s] as const))('never shows a placeholder value to the person: %s', (_n, state) => {
  document.body.replaceChildren(jobs(state.ctx()));
  expect(txt()).not.toMatch(/\bundefined\b|\bNaN\b|\bnull\b|\[object Object\]/);
});

it.each(STATES.map(s => [s.name, s] as const))('always tells the person what to do next: %s', (_n, state) => {
  document.body.replaceChildren(jobs(state.ctx()));
  const actionable = document.querySelectorAll('button, a[href]').length;
  expect(actionable).toBeGreaterThan(0);
});

it.each(STATES.map(s => [s.name, s] as const))('the selected tab promises exactly what the list shows: %s', (_n, state) => {
  // The count on the tab the person is looking at is a promise about the rows under it. The screen may open on
  // a filter it chose itself (it switches to Strong when there are strong matches), so the invariant is about
  // the SELECTED tab, not always "All".
  document.body.replaceChildren(jobs(state.ctx()));
  const selected = [...document.querySelectorAll('[role="tab"]')].find(t => t.getAttribute('aria-selected') === 'true');
  if (!selected) return; // empty pool renders an empty state, not tabs
  const promised = Number(/(\d+)$/.exec(selected.textContent ?? '')?.[1] ?? NaN);
  const pager = /Showing \d+–\d+ of (\d+)/.exec(txt());
  expect(pager ? Number(pager[1]) : rowCount()).toBe(promised);
});

const typeQuery = (value: string) => {
  const box = document.querySelector('.search-input') as HTMLInputElement;
  box.value = value;
  box.dispatchEvent(new Event('input'));
};

it('a filter typed into the search box never makes a tab count a lie', () => {
  /*
   * The bug this covers shipped: a tab reading "Possible 285" above a pager reading "Showing 1-50 of 109",
   * because the counts were taken over every discovered job while the list was taken after the search box.
   * It only appears once something is typed, which is why a state matrix without a typed query missed it.
   */
  const pool = [
    ...Array.from({ length: 30 }, (_, i) => mk({ id: `r${i}`, title: 'Remote Product Intern' })),
    ...Array.from({ length: 70 }, (_, i) => mk({ id: `o${i}`, title: 'Onsite Product Intern' })),
  ];
  document.body.replaceChildren(jobs(fresh(pool)));
  for (const q of ['remote', 'onsite', 'zzz-nothing', '']) {
    typeQuery(q);
    const selected = [...document.querySelectorAll('[role="tab"]')].find(t => t.getAttribute('aria-selected') === 'true')!;
    const promised = Number(/(\d+)$/.exec(selected.textContent ?? '')?.[1] ?? NaN);
    const pager = /Showing \d+–\d+ of (\d+)/.exec(txt());
    expect(pager ? Number(pager[1]) : rowCount()).toBe(promised);
  }
});

it('never lists a job belonging only to a goal the person has moved on from', () => {
  const ctx = fresh(
    [
      mk({ id: '1', company: 'OldGoalCo', forRoles: ['Product Management Intern'] } as never),
      mk({ id: '2', company: 'NewGoalCo', forRoles: ['Founder Office Intern'] } as never),
    ],
    { goals: ['Founder Office Intern'] },
  );
  document.body.replaceChildren(jobs(ctx));
  expect(txt()).toContain('NewGoalCo');
  expect(txt()).not.toContain('OldGoalCo');
  // and it must say so, rather than quietly dropping them
  expect(txt()).toMatch(/earlier goal/i);
});

it('the order on screen follows the chosen sort', () => {
  // The sort used to be applied to rows and then thrown away when they were grouped by company, so all three
  // options produced one fixed order. Ordering is checked here per option, not assumed from the control.
  // Both in one tier: the screen opens on "Strong" when strong matches exist, which would otherwise hide one
  // of them and make the sort unobservable.
  const pool = [
    mk({ id: '1', company: 'Zulu', fit: 90, fitAssessed: true, rank: 900, postedAt: 1_000 }),
    mk({ id: '2', company: 'Alpha', rank: 10, postedAt: 9_000_000_000 }),
  ];
  const firstCompany = () => document.querySelector('.company-group .cell-strong')?.textContent ?? '';
  const pick = (value: string) => {
    const sel = document.querySelector('select') as HTMLSelectElement;
    sel.value = value;
    sel.dispatchEvent(new Event('change'));
  };
  document.body.replaceChildren(jobs(fresh(pool)));
  pick('fit');
  expect(firstCompany()).toBe('Zulu'); // the scored one leads
  pick('newest');
  expect(firstCompany()).toBe('Alpha'); // the newer one leads
  pick('company');
  expect(firstCompany()).toBe('Alpha'); // alphabetical
});

it('a job already applied for is never offered as a fresh action', () => {
  document.body.replaceChildren(jobs(fresh([mk({ id: '1', signals: { applied: true } } as never)])));
  expect(txt()).toContain('You applied');
});

it('a blocked job is never counted as a strong match', () => {
  document.body.replaceChildren(jobs(fresh([mk({ id: '1', tier: 'blocked', fit: 95, fitAssessed: true })])));
  expect(tabCount('Strong')).toBe(0);
  expect(tabCount('Not eligible')).toBe(1);
});

it('every job in the pool is reachable through the All tab', () => {
  const pool = [
    mk({ id: '1', tier: 'strong', fit: 90, fitAssessed: true }),
    mk({ id: '2', tier: 'possible' }),
    mk({ id: '3', tier: 'weak' }),
    mk({ id: '4', tier: 'blocked' }),
    mk({ id: '5', judgement: 'shortlisted' }),
  ];
  document.body.replaceChildren(jobs(fresh(pool)));
  expect(tabCount('All')).toBe(pool.length);
  // and the buckets must partition it: nothing invisible in every tab
  const sum = (tabCount('Strong') ?? 0) + (tabCount('Possible') ?? 0) + (tabCount('Not eligible') ?? 0);
  expect(sum).toBe(pool.length);
});

it('switching filter never strands the person on a page that does not exist', async () => {
  document.body.replaceChildren(jobs(fresh(Array.from({ length: 137 }, (_, i) => mk({ id: String(i) })))));
  const next = [...document.querySelectorAll('button')].find(b => b.textContent === 'Next');
  expect(next).toBeTruthy();
  next!.click();
  await vi.waitFor(() => expect(txt()).toMatch(/Showing 51–100/));
  const ctx = fresh(Array.from({ length: 137 }, (_, i) => mk({ id: String(i) })));
  document.body.replaceChildren(jobs(ctx));
  const nextAgain = [...document.querySelectorAll('button')].find(b => b.textContent === 'Next')!;
  nextAgain.click();
  await vi.waitFor(() => expect(txt()).toMatch(/Showing 51–100/));
  const possible = [...document.querySelectorAll('[role="tab"]')].find(t => (t.textContent ?? '').startsWith('Possible'))!;
  (possible as HTMLElement).click();
  await vi.waitFor(() => expect(ctx.redraw).toHaveBeenCalled());
  // The shell redraws on a filter change; the person must land on page 1 of the new filter, not page 3 of it.
  document.body.replaceChildren(jobs(ctx));
  expect(txt()).toMatch(/Showing 1–50/);
});
