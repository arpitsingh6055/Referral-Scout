/**
 * After applying, the referral search and the outreach that follows are shown phase by phase (12 Dec 2026). Each
 * phase is named only from the state the engine itself checks, so the panel can never claim work that is not happening.
 */
import { expect, it } from 'vitest';
import { emptyNetwork, type NetworkContact } from '../src/shared/network';
import type { ReferralJob } from '../src/shared/referral';
import { activeReferrals, referralProgress } from '../src/shared/referral-progress';
import { journeys } from '../src/shared/journey';

const url = 'https://www.linkedin.com/jobs/view/4490552162/';
const job = (patch: Partial<ReferralJob> = {}): ReferralJob => ({
  url,
  title: 'Product Intern',
  company: 'IDfy',
  location: 'Mumbai',
  mode: 'referral',
  addedAt: 1,
  cursor: 0,
  found: 0,
  applied: 1_700_000_000_000,
  ...patch,
});
const person = (slug: string, patch: Partial<NetworkContact> = {}): NetworkContact => ({
  name: slug,
  url: `https://www.linkedin.com/in/${slug}/`,
  headline: 'PM at IDfy',
  location: '',
  about: '',
  state: 'found',
  reason: '',
  addedAt: 1,
  requestedAt: 0,
  checkedAt: 0,
  messagedAt: 0,
  message: '',
  referralJob: url,
  ...patch,
});
const net = (j: ReferralJob, contacts: NetworkContact[] = [], patch = {}) => ({
  ...emptyNetwork(),
  active: true,
  referralJobs: [j],
  contacts,
  ...patch,
});

it('names each phase of the search from the engine state, in order', () => {
  expect(referralProgress(net(job()), job()).phase).toBe('reading');
  const read = job({ infoTried: true });
  expect(referralProgress(net(read), read).phase).toBe('company');
  const found = job({ infoTried: true, companyId: '123' });
  expect(referralProgress(net(found), found).phase).toBe('planning');
  const planned = job({ infoTried: true, companyId: '123', strategyTried: true, cursor: 2, planLength: 8 });
  const p = referralProgress(net(planned, [person('a'), person('b')]), planned);
  expect(p.phase).toBe('searching');
  expect(p.headline).toBe('Searching LinkedIn: step 3 of 8');
  expect(p.detail).toContain('2 people found so far');
  expect(p.steps).toEqual(['now', 'todo', 'todo', 'todo', 'todo']);
  expect(p.percent).toBe(13); // 2 of 8 searches is a quarter of the first half
});

it('says when it is paused, waiting its turn, or needs the person to choose', () => {
  const j = job({ infoTried: true });
  expect(referralProgress(net(j, [], { active: false, paused: true }), j)).toMatchObject({ phase: 'paused', needs: 'resume' });
  const first = { ...j, url: 'https://www.linkedin.com/jobs/view/1/', company: 'Acme' };
  const s = { ...net(j), referralJobs: [first, j] };
  expect(referralProgress(s, j)).toMatchObject({
    phase: 'queued',
    ahead: 1,
    detail: '1 company ahead. Companies are searched one at a time.',
  });
  const w = job({ waiting: true, known: 2 });
  expect(referralProgress(net(w), w)).toMatchObject({ phase: 'decide', needs: 'decide', headline: 'You already know 2 people at IDfy' });
});

it('follows outreach after the search: lined up, approval, invited, accepted, replied', () => {
  const done = job({ finishedAt: 5, infoTried: true, companyId: '1', planLength: 6, cursor: 6 });
  const lined = referralProgress(net(done, [person('a', { state: 'shortlisted', auto: true }), person('b')]), done);
  expect(lined).toMatchObject({ phase: 'reaching', headline: 'Reaching out to 1 person' });
  expect(lined.steps).toEqual(['done', 'done', 'now', 'todo', 'todo']);
  const approve = referralProgress(net(done, [person('a', { state: 'review' })]), done);
  expect(approve).toMatchObject({ phase: 'reaching', needs: 'approve', headline: '1 message to approve' });
  const sent = referralProgress(
    net(done, [
      person('a', { state: 'pending', requestedAt: 9 }),
      person('b', { state: 'messaged', requestedAt: 9, acceptedAt: 10, messagedAt: 11 }),
    ]),
    done,
  );
  expect(sent).toMatchObject({ phase: 'done', headline: 'Waiting for answers' });
  expect(sent.counts).toMatchObject({ invited: 2, accepted: 1, messaged: 1, replied: 0 });
  expect(sent.steps).toEqual(['done', 'done', 'done', 'done', 'now']);
  const yes = referralProgress(net(done, [person('a', { state: 'messaged', requestedAt: 9, messagedAt: 11, outcome: 'referred' })]), done);
  expect(yes.headline).toBe('a will refer you');
  expect(yes.percent).toBe(100);
});

it('keeps a finished search on Home while invitations are unanswered, and drops it once settled and old', () => {
  const old = job({ finishedAt: 1 });
  expect(activeReferrals(net(old, [person('a', { state: 'pending', requestedAt: 2 })]), 10 * 86400000)).toHaveLength(1);
  expect(
    activeReferrals(net(old, [person('a', { state: 'messaged', requestedAt: 2, messagedAt: 3, outcome: 'replied' })]), 10 * 86400000),
  ).toHaveLength(0);
  expect(activeReferrals(net(job()), 10)).toHaveLength(1);
});

it('an applied job still shows drafts waiting for approval as its next step', () => {
  const j = job({ finishedAt: 5 });
  const [journey] = journeys({
    network: { ...net(j, [person('a', { state: 'review' })]) },
    history: [{ title: j.title, company: j.company, url, at: 2 }],
  });
  expect(journey!.stage).toBe('applied');
  expect(journey!.next).toMatchObject({ kind: 'approve', label: 'Approve 1 message' });
  const searching = journeys({ network: net(job()), history: [{ title: 'Product Intern', company: 'IDfy', url, at: 2 }] })[0]!;
  expect(searching.next.why).toBe('You applied. Finding people at IDfy who can refer you.');
});
