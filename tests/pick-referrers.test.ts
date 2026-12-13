/**
 * 12 Dec 2026: after a referral search the person could not see who had been found or who was about to be contacted.
 * Now the search ends in a pick list: everyone found, grouped by who can move an application, the suggestion ticked,
 * and nothing sent until Contact is pressed, which sends exactly the people ticked.
 */
import { expect, it, vi } from 'vitest';
import { emptyNetwork, type NetworkContact } from '../src/shared/network';
import { referralProgress } from '../src/shared/referral-progress';
import type { ReferralJob } from '../src/shared/referral';

document.body.innerHTML = '<main id="app"></main>';
const sent: Record<string, unknown>[] = [];
vi.stubGlobal('chrome', {
  runtime: {
    sendMessage: vi.fn(async (m: Record<string, unknown>) => {
      sent.push(m);
      return { ok: true, data: emptyNetwork() };
    }),
  },
});
const url = 'https://www.linkedin.com/jobs/view/4498550222/';
const job: ReferralJob = {
  url,
  title: 'Intern – DPEx',
  company: "Dr. Reddy's",
  location: '',
  mode: 'referral',
  addedAt: 1,
  cursor: 9,
  found: 4,
  finishedAt: 5,
  picking: true,
  searchStartedAt: 1,
};
const person = (slug: string, patch: Partial<NetworkContact>): NetworkContact => ({
  name: slug,
  url: `https://www.linkedin.com/in/${slug}/`,
  headline: `${slug} at Dr. Reddy's`,
  location: '',
  about: '',
  state: 'found',
  reason: '',
  addedAt: 2,
  requestedAt: 0,
  checkedAt: 0,
  messagedAt: 0,
  message: '',
  referralJob: url,
  ...patch,
});
const people = [
  person('recruiter', { category: 'recruiter', score: 6000, recommended: true }),
  person('head', { category: 'leader', score: 5950, recommended: true }),
  person('friend', { category: 'employee', score: 1060, direct: true }),
  person('peer', { category: 'peer', score: 2000 }),
];

it('lists everyone found by group, ticks the suggestion, and contacts exactly who is ticked', async () => {
  const { referralCard } = await import('../src/ui/journey-panel');
  const s = { ...emptyNetwork(), referralJobs: [job], contacts: people };
  const p = referralProgress(s, job);
  expect(p).toMatchObject({ phase: 'pick', needs: 'pick', pickable: 4, recommended: 2 });
  const card = referralCard(p, { inJob: true, people, dailyInvites: 20 });
  document.body.append(card);
  const groups = [...card.querySelectorAll('.jr-pick-group legend')].map(l => l.textContent);
  expect(groups).toEqual([
    'Recruiters and HR (1)',
    'Hiring team and senior people (1)',
    'People you know there (1)',
    'Others who work there (1)',
  ]);
  const boxes = [...card.querySelectorAll<HTMLInputElement>('.jr-pick input[type=checkbox]')];
  expect(boxes.filter(b => b.checked).map(b => b.value)).toEqual([people[0]!.url, people[1]!.url]);
  const go = card.querySelector<HTMLButtonElement>('.jr-pick button[type=submit]')!;
  expect(go.textContent).toBe('Contact 2 people');
  expect(card.querySelector('.jr-pick-summary')!.textContent).toBe(
    '2 invitations. Sent one at a time, at most 20 invitations a day, with no second approval.',
  );
  // Untick the head of team, tick the friend: a message to someone you know.
  boxes[1]!.click();
  boxes[2]!.click();
  expect(card.querySelector('.jr-pick-summary')!.textContent).toMatch(/^1 invitation and 1 message to people you know\./);
  go.click();
  await vi.waitFor(() => expect(sent.find(m => m.action === 'pickReferrers')).toBeTruthy());
  expect(sent.find(m => m.action === 'pickReferrers')).toMatchObject({ url, picks: [people[0]!.url, people[2]!.url] });
});

it('shows who the running search has found so far, and after the pick where each person is', async () => {
  const { referralCard } = await import('../src/ui/journey-panel');
  const { finishedAt: _f, picking: _p, ...base } = job;
  void _f;
  void _p;
  const running: ReferralJob = { ...base, cursor: 2, planLength: 9, infoTried: true, companyId: '1', strategyTried: true };
  const s = { ...emptyNetwork(), active: true, referralJobs: [running], contacts: people };
  const live = referralCard(referralProgress(s, running), { inJob: true, people, startedAt: 1 });
  expect(live.querySelector('.jr-pp-title')!.textContent).toBe('Found so far (4)');
  expect([...live.querySelectorAll('.jr-pp-name')].map(a => a.textContent)).toEqual(['recruiter', 'head', 'peer', 'friend']);
  const after = [
    person('recruiter', { category: 'recruiter', score: 6000, state: 'pending', requestedAt: 3, auto: true }),
    person('head', { category: 'leader', score: 5950, state: 'shortlisted', auto: true }),
    person('peer', { category: 'peer', score: 2000 }),
  ];
  const done: ReferralJob = { ...base, finishedAt: 5 };
  const card = referralCard(referralProgress({ ...s, referralJobs: [done], contacts: after }, done), { inJob: true, people: after });
  // After the pick each person is listed once, under "All people" on the job's screen, not again in this card.
  expect(card.textContent).not.toContain('Contacting');
  expect(card.querySelector('.jr-ref-tally')!.textContent).toContain('3 found');
});

it('lists each search of the run on the job: what it found, which could not be read, which runs now', async () => {
  const { referralCard } = await import('../src/ui/journey-panel');
  const { finishedAt: _f, picking: _p, ...base } = job;
  void _f;
  void _p;
  const running: ReferralJob = {
    ...base,
    focus: 'deciders',
    cursor: 2,
    planLength: 4,
    infoTried: true,
    companyId: '1',
    strategyTried: true,
    planLabels: ['recruiters and HR', 'more recruiters and HR', 'senior product people', 'senior managers'],
    searchLog: [
      { step: 0, label: 'recruiters and HR', seen: 10, added: 3, listed: 1, at: 1 },
      {
        step: 1,
        label: 'more recruiters and HR',
        seen: 0,
        added: 0,
        listed: 0,
        failed: 'LinkedIn search results could not be read.',
        at: 2,
      },
    ],
  };
  const s = { ...emptyNetwork(), active: true, referralJobs: [running], contacts: people };
  const card = referralCard(referralProgress(s, running), { inJob: true, people, job: running });
  expect(card.querySelector('.jr-steps-title')!.textContent).toBe('Recruiter and senior manager searches: 2 of 4 done');
  const rows = [...card.querySelectorAll('.jr-steps-list li')].map(li => [li.className, li.textContent]);
  expect(rows).toEqual([
    ['st-done', 'Recruiters and HR10 shown · 3 new · 1 already listed'],
    ['st-bad', 'More recruiters and HRCould not be read'],
    ['st-now', 'Senior product peopleSearching LinkedIn now…'],
    ['st-todo', 'Senior managersComing up'],
  ]);
});
