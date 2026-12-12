/**
 * 12 Dec 2026: a classmate whose headline read "Dr Reddy's Laboratories (PPO) | SJMSOM IIT BOMBAY, MBA (2025-27)"
 * was messaged for a referral at Dr. Reddy's before anyone else: LinkedIn lists people with an offer under the
 * company, and messages to people you know went ahead of every invitation, recruiters included.
 */
import { expect, it } from 'vitest';
import { notJoinedYet, rankReferral } from '../src/shared/referral';
import { emptyNetwork, nextContact, releaseStuckMessages, sendQueue, type NetworkContact } from '../src/shared/network';

const dec2026 = new Date('2026-12-12T12:00:00Z');
const job = { company: "Dr. Reddy's Laboratories", title: 'Intern – DPEx' };

it('rules out people with an offer, incoming hires and students still in a course', () => {
  for (const h of [
    "Dr Reddy's Laboratories (PPO) | SJMSOM IIT BOMBAY, MBA (2025-27) | Destination Dr. Reddy's National Winner | CAT '24 - 99.44 ile",
    "Incoming Associate at Dr. Reddy's",
    "MBA candidate, IIM Ahmedabad (2025-2027) | Dr. Reddy's",
    "PGDM '27 | IMT Ghaziabad | Dr Reddy's",
    "Pre-placement offer from Dr. Reddy's | IIT Bombay",
  ])
    expect([h, notJoinedYet(h, dec2026)]).toEqual([h, true]);
  for (const h of [
    "Product Manager at Dr. Reddy's | IIM A 2019-21",
    "Senior Manager, Strategy at Dr. Reddy's | Executive MBA 2025-27",
    "Talent Acquisition at Dr. Reddy's",
    "Analyst at Dr. Reddy's | CAT '24 99.4 ile",
    'Associate | MBA 2024-26', // finished in the summer of 2026
  ])
    expect([h, notJoinedYet(h, dec2026)]).toEqual([h, false]);
  expect(rankReferral({ headline: "Dr Reddy's Laboratories (PPO) | SJMSOM IIT BOMBAY, MBA (2025-27)", degree: 1 }, job, true)).toBeNull();
  expect(rankReferral({ headline: "Campus recruiter, incoming hires at Dr. Reddy's", degree: 2 }, job, true)?.kind).toBe('recruiter');
});

const person = (slug: string, patch: Partial<NetworkContact>): NetworkContact => ({
  name: slug,
  url: `https://www.linkedin.com/in/${slug}/`,
  headline: '',
  location: '',
  about: '',
  state: 'found',
  reason: '',
  addedAt: 1,
  requestedAt: 0,
  checkedAt: 0,
  messagedAt: 0,
  message: '',
  ...patch,
});

it('contacts the recruiter before a message to someone you merely know there', () => {
  const s = {
    ...emptyNetwork(),
    contacts: [
      person('friend', { state: 'connected', direct: true, score: 1060, headline: "Analyst at Dr. Reddy's" }),
      person('recruiter', { state: 'shortlisted', score: 6000, headline: "Talent Acquisition at Dr. Reddy's" }),
      person('known-lead', { state: 'connected', direct: true, score: 6010, headline: 'Head of Product' }),
    ],
  };
  expect(sendQueue(s).map(p => p.name)).toEqual(['known-lead', 'recruiter', 'friend']);
  expect(nextContact(s)?.name).toBe('known-lead');
  expect(nextContact({ ...s, contacts: s.contacts.filter(p => p.name !== 'known-lead') })?.name).toBe('recruiter');
  // Someone who accepted an invitation is still followed up first.
  const accepted = person('accepted', { state: 'connected', requestedAt: 5, acceptedAt: 6, score: 100 });
  expect(nextContact({ ...s, contacts: [...s.contacts, accepted] }, 10 * 86400000)?.name).toBe('accepted');
});

it('sets aside anyone already queued who turns out to have only an offer, and leaves contacted people alone', () => {
  const ppo = "Dr Reddy's Laboratories (PPO) | SJMSOM IIT BOMBAY, MBA (2025-27)";
  const [queued, sent, other] = releaseStuckMessages([
    person('a', { state: 'connected', direct: true, referralJob: 'j', headline: ppo }),
    person('b', { state: 'messaged', direct: true, referralJob: 'j', headline: ppo, messagedAt: 3 }),
    person('c', { state: 'shortlisted', referralJob: 'j', headline: "Recruiter at Dr. Reddy's" }),
  ]);
  expect(queued).toMatchObject({ state: 'skipped' });
  expect(sent!.state).toBe('messaged');
  expect(other!.state).toBe('shortlisted');
});

it('a "Find better referrers" plan looks only for recruiters and senior people, and invites only them', async () => {
  const { referralPlan } = await import('../src/shared/referral');
  const { queueBest } = await import('../src/background/network');
  const plan = referralPlan({
    company: "Dr. Reddy's Laboratories",
    title: 'Product Intern',
    mode: 'referral',
    companyId: '1',
    focus: 'deciders',
  });
  expect(plan.map(p => p.label)).toEqual([
    "recruiters and HR at Dr. Reddy's Laboratories",
    "more recruiters and HR at Dr. Reddy's Laboratories",
    "senior product people at Dr. Reddy's Laboratories",
    "senior managers at Dr. Reddy's Laboratories",
    "more senior managers at Dr. Reddy's Laboratories",
  ]);
  expect(plan.every(p => !p.alum && p.network.includes('S'))).toBe(true);
  const url = 'j';
  const s = {
    ...emptyNetwork(),
    contacts: [
      person('asked', { referralJob: url, state: 'pending', requestedAt: 1, score: 2000 }),
      person('rec', { referralJob: url, score: 6000 }),
      person('director', { referralJob: url, score: 3020 }),
      person('peer', { referralJob: url, score: 2020 }),
    ],
  };
  queueBest(s, {
    url,
    title: 'Product Intern',
    company: 'X',
    location: '',
    mode: 'referral',
    addedAt: 1,
    cursor: 5,
    found: 3,
    focus: 'deciders',
    perCompany: 4,
  });
  expect(Object.fromEntries(s.contacts.map(p => [p.name, [p.state, !!p.recommended]]))).toEqual({
    asked: ['pending', false],
    rec: ['found', true],
    director: ['found', true],
    peer: ['found', false],
  });
});
