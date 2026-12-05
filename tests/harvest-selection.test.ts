/**
 * Which descriptions the search gathers while the results page is open.
 *
 * The ranking pass reads the shortlist: the best-scoring job per company, across every page of every term. The
 * harvest used to take the first cards of a page in LinkedIn's order, which is a different set — several jobs
 * from one company where the shortlist keeps one, and nothing from any page after the budget ran out. The cache
 * then missed most of what ranking asked for and it re-read them a full page load at a time. These tests pin the
 * two rules that make the gathered set the set that gets used.
 */
import { describe, expect, it } from 'vitest';
import { MAX_COMPANIES, scoreJob, shortlist } from '../src/shared/jobsearch';

const roles = ['Product Management Intern'];
const terms = ['product management intern'];
const card = (id: string, title: string, company: string, insight = '') => ({ id, title, company, insight });

/** The selection the harvest now makes for one page: score order, one company at a time. */
function harvestPick(rows: ReturnType<typeof card>[], want: number, already = new Set<string>()): string[] {
  const key = (c: string) =>
    c
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const picked: string[] = [];
  const onPage = new Set<string>();
  for (const row of rows
    .map((row, at) => ({ row, at, score: scoreJob(row, roles, terms) }))
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .map(x => x.row)) {
    if (picked.length >= want) break;
    const k = key(row.company);
    if (k && (already.has(k) || onPage.has(k))) continue;
    if (k) onPage.add(k);
    picked.push(row.id);
  }
  return picked;
}

describe('what the search gathers while the page is open', () => {
  // A page as LinkedIn orders it: senior and off-target roles first, the genuine matches further down.
  const page = [
    card('1', 'Senior Product Manager', 'Alpha'),
    card('2', 'Director of Product', 'Beta'),
    card('3', 'Marketing Intern', 'Gamma'),
    card('4', 'Product Management Intern', 'Delta', '4 connections work here'),
    card('5', 'Product Management Intern', 'Delta'),
    card('6', 'Product Management Intern', 'Epsilon'),
    card('7', 'Product Intern', 'Zeta'),
  ];

  it('gathers the jobs the ranking pass will actually ask for, not the ones listed first', () => {
    const picked = harvestPick(page, 3);
    const wanted = shortlist(
      page.map(j => ({ ...j, url: `u/${j.id}`, location: 'India', term: terms[0]!, score: scoreJob(j, roles, terms), picked: false })),
    )
      .slice(0, 3)
      .map(j => j.id);
    expect(picked).toEqual(wanted);
    // Taking them in page order would have spent the whole budget on jobs the shortlist drops or ranks last.
    expect(picked).not.toEqual(['1', '2', '3']);
  });

  it('spends one slot per company, because the shortlist only keeps one job per company', () => {
    const picked = harvestPick(page, 4);
    expect(picked).toContain('4'); // Delta's better-scoring job, the one the shortlist keeps
    expect(picked).not.toContain('5'); // Delta's other job: gathering it would buy nothing
  });

  it('does not re-spend the budget on a company gathered earlier in the search', () => {
    const picked = harvestPick(page, 2, new Set(['delta']));
    expect(picked).not.toContain('4');
    expect(picked).not.toContain('5');
  });

  it('budgets exactly what the ranking pass can consume', () => {
    // shortlist returns at most MAX_COMPANIES * 2, and the ranking pass reads the shortlist. Gathering more
    // cannot be used; gathering fewer sends the ranking pass back to one page load per job.
    const many = Array.from({ length: 200 }, (_, i) => ({
      id: String(i),
      url: `u/${i}`,
      title: 'Product Management Intern',
      company: `Co${i}`,
      location: 'India',
      insight: '',
      term: terms[0]!,
      score: 50,
      picked: false,
    }));
    expect(shortlist(many)).toHaveLength(MAX_COMPANIES * 2);
  });
});

describe('carrying the budget across terms', () => {
  /*
   * A company is struck off the budget only once a description is actually held for it. Keying off "we have seen
   * this company" instead would deny a description to any company whose page ran out of per-page budget before
   * reaching it — and that company may be precisely the one the shortlist keeps.
   */
  const found = [
    { id: '10', company: 'Delta' },
    { id: '11', company: 'Epsilon' },
  ];
  const skipList = (cache: Record<string, unknown>) =>
    new Set(
      found
        .filter(f => cache[f.id])
        .map(f => f.company.toLowerCase())
        .filter(Boolean),
    );

  it('skips a company whose description is already held', () => {
    expect(skipList({ '10': { text: 'x' } }).has('delta')).toBe(true);
  });

  it('does not skip a company that was merely seen earlier without being gathered', () => {
    expect(skipList({ '10': { text: 'x' } }).has('epsilon')).toBe(false);
    expect(skipList({}).size).toBe(0);
  });
});
