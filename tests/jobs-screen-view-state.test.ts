/**
 * The Jobs screen's view state: what the sort does, what the counts promise, and what survives a new search.
 *
 * Every case here was taken from a real capture of the screen. In it the sort control was set but the list came
 * out in company-rank order regardless, a tab read "Possible 285" above a pager reading "Showing 1-50 of 109",
 * a search box still held the word "remote" from an earlier look, and 49 of 50 rows read "Unscored · 0/1 matched"
 * with nothing on the page explaining why.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { newCampaign } from '../src/shared/domain/campaign';
import { emptyProfile } from '../src/shared/domain/profile';
import type { Ctx } from '../src/ui/workbench/shell';
import { jobs } from '../src/ui/workbench/screens/jobs';

type JobRow = NonNullable<Ctx['workspace']>['jobs'][number];

const job = (over: Partial<JobRow> & { id: string; company: string }): JobRow =>
  ({
    title: `${over.company} role`,
    location: 'India',
    url: `https://www.linkedin.com/jobs/view/${over.id}/`,
    source: 'LinkedIn Jobs',
    applyType: 'easy-apply',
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

function makeCtx(jobRows: JobRow[], startedAt = 1, targetRoles = ['PM Intern']): Ctx {
  const profile = emptyProfile();
  profile.identity.profileUrl = 'https://www.linkedin.com/in/example/';
  return {
    view: {
      campaign: newCampaign({ name: 'PM Search', targetRoles, location: 'India' }),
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
      jobSearch: { status: 'choosing', cursor: 1, totalTerms: 1, found: jobRows.length, startedAt },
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

const draw = (ctx: Ctx) => document.body.replaceChildren(jobs(ctx));
const tabText = (name: string) =>
  [...document.querySelectorAll('[role="tab"]')].map(t => t.textContent ?? '').find(t => t.startsWith(name)) ?? '';
const companyOrder = () => [...document.querySelectorAll('.company-group .cell-strong')].map(e => e.textContent ?? '');
const searchValue = () => (document.querySelector('.search-input') as HTMLInputElement | null)?.value ?? '';

beforeEach(() => document.body.replaceChildren());

it('orders the list by the chosen sort rather than by a standing company rank', () => {
  // Alpha is unscored and Zulu scores 68. Under "best fit" the scored company must lead, whatever its standing.
  const ctx = makeCtx([
    job({ id: '1', company: 'Alpha', rank: 10 }),
    job({ id: '2', company: 'Zulu', fit: 68, fitAssessed: true, rank: 680 }),
  ]);
  draw(ctx);
  expect(companyOrder()[0]).toBe('Zulu');

  const sort = document.querySelector('select') as HTMLSelectElement;
  sort.value = 'company';
  sort.dispatchEvent(new Event('change'));
  // The control has to change the order on screen, not merely which jobs reach the page.
  expect(companyOrder()[0]).toBe('Alpha');
});

it('counts what clicking a tab will actually show, once the search box is applied', () => {
  const ctx = makeCtx([
    job({ id: '1', company: 'Remote Works', title: 'PM Intern remote' }),
    job({ id: '2', company: 'Onsite Co', title: 'PM Intern' }),
    job({ id: '3', company: 'Onsite Two', title: 'PM Intern' }),
  ]);
  draw(ctx);
  expect(tabText('All')).toBe('All 3');

  const box = document.querySelector('.search-input') as HTMLInputElement;
  box.value = 'remote';
  box.dispatchEvent(new Event('input'));
  expect(tabText('All')).toBe('All 1');

  /*
   * And it must still agree after the shell's five-second poll rebuilds the screen. That rebuild is what produced
   * the capture: the tabs were recomputed over every discovered job while the search box, and so the list under
   * them, stayed filtered -- "Possible 285" sitting above "Showing 1-50 of 109".
   */
  draw(ctx);
  expect(searchValue()).toBe('remote');
  expect(tabText('All')).toBe('All 1');
  expect(document.body.textContent).toContain('Remote Works');
  expect(document.body.textContent).not.toContain('Onsite Co');
});

it('starts a new search clean instead of inheriting the last one’s filter', () => {
  const ctx = makeCtx([job({ id: '1', company: 'Alpha' }), job({ id: '2', company: 'Beta' })]);
  draw(ctx);
  const box = document.querySelector('.search-input') as HTMLInputElement;
  box.value = 'alpha';
  box.dispatchEvent(new Event('input'));
  expect(searchValue()).toBe('alpha');

  // A redraw of the same search keeps what the person typed...
  draw(ctx);
  expect(searchValue()).toBe('alpha');

  // ...but a new search must not arrive pre-filtered by a word typed against the previous results.
  const next = makeCtx([job({ id: '9', company: 'Gamma' })], 2);
  draw(next);
  expect(searchValue()).toBe('');
  expect(document.body.textContent).toContain('Gamma');
});

it('says why nothing is listed, and offers the way out', () => {
  const ctx = makeCtx([job({ id: '1', company: 'Alpha' })]);
  draw(ctx);
  const box = document.querySelector('.search-input') as HTMLInputElement;
  box.value = 'nothingmatchesthis';
  box.dispatchEvent(new Event('input'));
  expect(document.body.textContent).toContain('nothingmatchesthis');
  expect([...document.querySelectorAll('button')].some(b => b.textContent === 'Clear the filter')).toBe(true);
});

it('explains a pool it could not score, rather than printing “Unscored” down the page', () => {
  const many = Array.from({ length: 10 }, (_, i) => job({ id: String(i), company: `Co${i}` }));
  draw(makeCtx(many));
  expect(document.body.textContent).toContain('could not be scored');
  expect(document.body.textContent).toContain('unknown rather than low');

  // A scored pool says nothing of the kind.
  const scored = many.map(j => ({ ...j, fit: 70, fitAssessed: true }));
  draw(makeCtx(scored, 3));
  expect(document.body.textContent).not.toContain('could not be scored');
});

import { actScore } from '../src/ui/workbench/screens/jobs';

const WEEK = 7 * 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 5);

it('ranks on what the board actually tells us, not on a fit score that is almost never there', () => {
  /*
   * Measured over the real pool: fit present on 2% of rows, matched evidence on 0%, while the card supplied a
   * connection to the employer on 44%, an apply route on 36% and a posting age on 32%. Ordering by fit leaves
   * the list in tie-breaker order, which is how a 68/100 role came out below four unscored ones.
   */
  const plain = job({ id: 'a', company: 'Plain' });
  const wayIn = job({ id: 'b', company: 'WayIn', networkHint: '4 connections work here' } as never);
  const reviewing = job({ id: 'c', company: 'Reviewing', signals: { activelyReviewing: true } } as never);
  const applied = job({ id: 'd', company: 'Applied', signals: { applied: true } } as never);
  const stale = job({ id: 'e', company: 'Stale', postedAt: now - 10 * WEEK } as never);
  const fresh = job({ id: 'f', company: 'Fresh', postedAt: now - 1 * 86_400_000 } as never);

  // A way in is the point of the product, so it outranks everything else the card can say.
  expect(actScore(wayIn, now)).toBeGreaterThan(actScore(reviewing, now));
  expect(actScore(reviewing, now)).toBeGreaterThan(actScore(plain, now));
  // Something already applied for must never be presented as an opportunity again.
  expect(actScore(applied, now)).toBeLessThan(actScore(plain, now));
  // Age is the one hard deadline on the screen.
  expect(actScore(fresh, now)).toBeGreaterThan(actScore(stale, now));
  // A read description still beats every proxy.
  const scored = job({ id: 'g', company: 'Scored', fit: 85, fitAssessed: true } as never);
  expect(actScore(scored, now)).toBeGreaterThan(actScore(wayIn, now));
  // An ineligible role is never "worth acting on", whatever else is true of it.
  const blocked = job({ id: 'h', company: 'Blocked', tier: 'blocked', networkHint: '9 connections work here' } as never);
  expect(actScore(blocked, now)).toBeLessThan(actScore(applied, now));
});

it('puts the actionable job first by default, and shows what the card said', () => {
  const ctx = makeCtx([
    job({ id: '1', company: 'Nothing' }),
    job({ id: '2', company: 'Pathway', networkHint: '4 connections work here', signals: { activelyReviewing: true } } as never),
  ]);
  draw(ctx);
  expect(companyOrder()[0]).toBe('Pathway');
  expect(document.body.textContent).toContain('Reviewing applicants');
  expect(document.body.textContent).toContain('4 connections work here');
});

it('marks a job the person already applied for instead of offering it back', () => {
  draw(makeCtx([job({ id: '1', company: 'Acme', signals: { applied: true } } as never)]));
  expect(document.body.textContent).toContain('You applied');
});

it('shows the jobs found for the goal you hold now, not the one you abandoned', async () => {
  /*
   * Taken from a real capture: the campaign header read "Founder's Office" while 41 of the 50 rows below it were
   * product, marketing, design and engineering internships left over from an earlier "Product Management Intern"
   * goal. Changing the target re-plans the search terms; it did nothing to the pool already discovered.
   */
  const ctx = makeCtx(
    [
      job({ id: '1', company: 'OldCo', title: 'Software Engineer Intern', forRoles: ['PM Intern'] } as never),
      job({ id: '2', company: 'NewCo', title: 'Chief of Staff Intern', forRoles: ["Founder's Office Intern"] } as never),
    ],
    1,
    ["Founder's Office Intern"],
  );
  draw(ctx);
  expect(document.body.textContent).toContain('NewCo');
  expect(document.body.textContent).not.toContain('OldCo');
  // Held back, not deleted, and the person is told why and in how many cases.
  expect(document.body.textContent).toContain('found under an earlier goal');
  expect(tabText('All')).toBe('All 1');

  const showBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Show them too');
  expect(showBtn).toBeTruthy();
  showBtn!.click();
  // The shared button helper runs its handler in a microtask, so the click has not taken effect on return.
  await vi.waitFor(() => expect(ctx.redraw).toHaveBeenCalled());
  draw(ctx);
  expect(document.body.textContent).toContain('OldCo');
});

it('keeps a job that answers both the old goal and the new one', () => {
  const ctx = makeCtx([job({ id: '1', company: 'Both', forRoles: ['PM Intern', "Founder's Office Intern"] } as never)], 1, [
    "Founder's Office Intern",
  ]);
  draw(ctx);
  expect(document.body.textContent).toContain('Both');
  expect(document.body.textContent).not.toContain('found under an earlier goal');
});

it('keeps jobs discovered before roles were recorded, rather than hiding someone’s pool on an upgrade', () => {
  const ctx = makeCtx([job({ id: '1', company: 'Legacy' })], 1, ["Founder's Office Intern"]);
  draw(ctx);
  expect(document.body.textContent).toContain('Legacy');
});

it('resets the view when the goal changes, not only when a new search starts', () => {
  const ctx = makeCtx([job({ id: '1', company: 'Alpha' })], 1, ['PM Intern']);
  draw(ctx);
  const box = document.querySelector('.search-input') as HTMLInputElement;
  box.value = 'alpha';
  box.dispatchEvent(new Event('input'));
  expect(searchValue()).toBe('alpha');
  // Same campaign and same search, different goal: the old goal's filter must not carry over.
  draw(makeCtx([job({ id: '1', company: 'Alpha' })], 1, ["Founder's Office Intern"]));
  expect(searchValue()).toBe('');
});
