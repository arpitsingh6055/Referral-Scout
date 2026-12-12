/**
 * 12 Dec 2026: Home drew a full live card for each referral search (progress bar, five steps, people found), so with
 * ten or fifty jobs it became a wall of cards. Home now holds one compact summary: only the searches waiting for a
 * pick, at most three, one line for everything still searching, and links into the Jobs tab's filtered lists.
 */
import { expect, it, vi } from 'vitest';
import { emptyNetwork, type NetworkContact } from '../src/shared/network';
import type { ReferralJob } from '../src/shared/referral';

document.body.innerHTML = '<main id="app"></main>';
vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ ok: true, data: emptyNetwork() })) } });

const job = (n: number, patch: Partial<ReferralJob>): ReferralJob => ({
  url: `https://www.linkedin.com/jobs/view/90${n}/`,
  title: `Role ${n}`,
  company: `Company ${n}`,
  location: '',
  mode: 'referral',
  addedAt: n,
  cursor: 0,
  found: 0,
  ...patch,
});
const found = (n: number, slug: string): NetworkContact => ({
  name: slug,
  url: `https://www.linkedin.com/in/${slug}/`,
  headline: `Recruiter at Company ${n}`,
  location: '',
  about: '',
  state: 'found',
  reason: '',
  addedAt: 2,
  requestedAt: 0,
  checkedAt: 0,
  messagedAt: 0,
  message: '',
  referralJob: `https://www.linkedin.com/jobs/view/90${n}/`,
});

it('stays compact with many jobs: three to pick, one line for the searches, and links to the full lists', async () => {
  const { referralTracker } = await import('../src/ui/journey-panel');
  const picking = [1, 2, 3, 4, 5].map(n => job(n, { finishedAt: Date.now() - n * 60000, picking: true, cursor: 4 }));
  const running = [6, 7, 8].map(n =>
    job(n, { planLength: 4, searchLog: n === 6 ? [{ step: 0, label: 'x', seen: 3, added: 3, listed: 0, at: 1 }] : [] }),
  );
  const s = {
    ...emptyNetwork(),
    active: true,
    referralJobs: [...picking, ...running],
    contacts: [1, 2, 3, 4, 5].flatMap(n => [found(n, `a${n}`), found(n, `b${n}`)]),
  };
  const box = referralTracker(s)!;
  expect(box.querySelectorAll('.jr-ref')).toHaveLength(0); // no full live cards on Home
  expect(box.querySelector('.jr-section-sub')!.textContent).toBe('5 ready to pick · 3 searching');
  const picks = [...box.querySelectorAll('.jr-refrow.needs')];
  expect(picks).toHaveLength(3);
  // Oldest waiting first: Company 5 finished longest ago.
  expect(picks.map(r => r.querySelector('b')!.textContent)).toEqual(['Company 5', 'Company 4', 'Company 3']);
  expect(picks[0]!.textContent).toContain('2 people found for Role 5');
  const search = [...box.querySelectorAll('.jr-refrow:not(.needs)')];
  expect(search).toHaveLength(1);
  expect(search[0]!.textContent).toContain('Searching Company 6');
  expect(search[0]!.textContent).toContain('1 of 4 LinkedIn searches · 2 more after it');
  const links = [...box.querySelectorAll('.jr-refs-more button')].map(b => b.textContent);
  expect(links).toEqual(['All 5 ready to pick', 'All 3 searching']);
});

it('shows nothing on Home when no search is running, waiting for a pick, or contacting anyone', async () => {
  const { referralTracker } = await import('../src/ui/journey-panel');
  const s = { ...emptyNetwork(), referralJobs: [job(1, { finishedAt: Date.now(), cursor: 4 })], contacts: [] };
  expect(referralTracker(s)).toBeNull();
});

it('a job waiting for a pick says so in the Jobs list, with a button to the pick list', async () => {
  const { journeys } = await import('../src/shared/journey');
  const s = {
    ...emptyNetwork(),
    referralJobs: [job(1, { finishedAt: Date.now(), picking: true, cursor: 4, applied: Date.now() - 3600000 })],
    contacts: [found(1, 'a1'), found(1, 'b1')],
  };
  const j = journeys({ network: s }).find(x => x.company === 'Company 1')!;
  expect(j.next).toMatchObject({ kind: 'pick', label: 'Pick who to contact' });
  expect(j.next.why).toBe('2 people found at Company 1. Nothing is sent until you pick.');
});
