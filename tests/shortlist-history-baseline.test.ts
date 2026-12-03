/*
 * Why discovery memory exists, kept as a regression guard.
 *
 * These tests pin the behaviour of `shortlist` itself, which is unchanged by the fix and must stay unchanged: it
 * reduces a list to one job per company and drops what is already being pursued, and that is all it does. It was
 * the only historical filter in the search path, and the assertions below are what that cost the person — the same
 * jobs offered again on every search.
 *
 * The fix does not alter these; it filters the candidates before they reach here (see tests/job-memory.test.ts).
 * If one of these ever starts failing, suppression has leaked into `shortlist`, where it would be keyed on pursuit
 * again and would also silently change what "already in progress" means for the referral pipeline.
 */
import { describe, expect, it } from 'vitest';
import { shortlist, sameJob, type FoundJob } from '../src/shared/jobsearch';

const job = (id: string, company: string, title = 'Product Manager', url = `https://www.linkedin.com/jobs/view/${id}/`): FoundJob => ({
  id,
  url,
  title,
  company,
  location: 'Bengaluru, Karnataka, India',
  insight: '',
  term: 'product management',
  score: 50,
  picked: false,
});

/*
 * network.ts:666 is the only place a historical record filters a search result:
 *     shortlist(search.found, [], s.referralJobs ?? [])
 * `alreadyPursued` is hardcoded empty, so the ONLY history consulted is `referralJobs` — the jobs the person
 * ticked in `pickJobs`. A job that was displayed and not ticked leaves no trace anywhere the search can read.
 */
describe('shortlist on its own cannot suppress across searches (pre-fix baseline, still true)', () => {
  it('a job presented in search 1 and not ticked comes straight back through shortlist in search 2', () => {
    const first = shortlist([job('1', 'Acme'), job('2', 'Globex'), job('3', 'Initech')], [], []);
    expect(first.map(j => j.id).sort()).toEqual(['1', '2', '3']);

    // Search 2 re-scrapes the same three plus a genuinely new one. `referralJobs` is empty because the person
    // looked at the list and ticked nothing — the common case.
    const second = shortlist([job('1', 'Acme'), job('2', 'Globex'), job('3', 'Initech'), job('4', 'Umbrella')], [], []);

    // Desired: ['4']. Actual today:
    expect(second.map(j => j.id).sort()).toEqual(['1', '2', '3', '4']);
  });

  it('Test C: a third search re-presents everything again — no cumulative memory at all', () => {
    const third = shortlist([job('1', 'Acme'), job('2', 'Globex'), job('3', 'Initech'), job('4', 'Umbrella'), job('5', 'Stark')], [], []);
    expect(third).toHaveLength(5); // desired: 1 (only '5')
  });

  it('suppression DOES work for ticked jobs, which is why the gap was easy to miss', () => {
    const pursued = [{ url: 'https://www.linkedin.com/jobs/view/1/', title: 'Product Manager', company: 'Acme' }];
    const second = shortlist([job('1', 'Acme'), job('4', 'Umbrella')], [], pursued);
    expect(second.map(j => j.id)).toEqual(['4']);
  });

  it('Test D: the same requisition under a tracking URL is NOT recognised as pursued', () => {
    const pursued = [{ url: 'https://www.linkedin.com/jobs/view/1/', title: 'Product Manager', company: 'Acme' }];
    // Same job id, different address — LinkedIn hands out `?refId=` and `currentJobId=` variants constantly.
    const tracked = job('1', 'Acme', 'Product Manager', 'https://www.linkedin.com/jobs/view/1/?refId=abc&trackingId=xyz');
    // sameJob() falls through to company+title, which happens to catch this one. But the URL arm itself does not:
    expect(tracked.url === pursued[0]!.url).toBe(false);
    expect(sameJob(tracked, pursued[0]!)).toBe(true); // rescued only by the company+title arm
    void shortlist([tracked], [], pursued);
  });

  it('Test F: two genuine requisitions with the same title at one employer collapse to one (false suppression)', () => {
    // `shortlist` keeps one job per company by design (it is a referral product), so the second requisition is
    // dropped inside a single run regardless of history.
    const list = shortlist([job('10', 'Acme', 'Product Manager'), job('11', 'Acme', 'Product Manager')], [], []);
    expect(list).toHaveLength(1);
  });

  it('Test G: the same title at one employer in two cities also collapses to one', () => {
    const blr = { ...job('20', 'Acme'), location: 'Bengaluru, India' };
    const bom = { ...job('21', 'Acme'), location: 'Mumbai, India' };
    const list = shortlist([blr, bom], [], []);
    expect(list).toHaveLength(1); // the Mumbai opening is never shown
  });

  it('sameJob suppresses a different requisition at the same employer once either is pursued', () => {
    const pursued = [{ url: 'https://www.linkedin.com/jobs/view/30/', title: 'Product Manager', company: 'Acme' }];
    const other = job('31', 'Acme', 'Product  Manager'); // same title, different requisition
    expect(sameJob(other, pursued[0]!)).toBe(true); // false suppression risk, per section 6
  });
});
