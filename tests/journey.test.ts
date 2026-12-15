import { describe, expect, it } from 'vitest';
import { groupOf, guideStep, jobKey, journeys, milestoneStates, referralLine } from '../src/shared/journey';
import type { NetworkContact } from '../src/shared/network';

const NOW = 1_800_000_000_000;
const found = (id: number, company: string, extra: Record<string, unknown> = {}) => ({
  id: String(id),
  url: `https://www.linkedin.com/jobs/view/${id}/`,
  title: `Product Intern ${id}`,
  company,
  location: 'Bengaluru',
  insight: '',
  term: 'pm',
  score: 50,
  picked: true,
  ...extra,
});
const person = (name: string, job: string, extra: Partial<NetworkContact> = {}): NetworkContact =>
  ({
    name,
    url: `https://www.linkedin.com/in/${name}/`,
    headline: '',
    location: '',
    about: '',
    rawText: '',
    state: 'pending',
    reason: '',
    addedAt: NOW,
    requestedAt: NOW,
    checkedAt: 0,
    messagedAt: 0,
    message: '',
    referralJob: job,
    ...extra,
  }) as NetworkContact;

describe('jobKey', () => {
  it('keeps Google Jobs listings apart: each is google.com/search with its own htidocid', () => {
    const a = 'https://www.google.com/search?ibp=htl;jobs&q=Product%20Internship&htidocid=KCQfoYvdye7xzesDAAAAAA%3D%3D&hl=en';
    const b = 'https://www.google.com/search?ibp=htl;jobs&q=Product%20Management&htidocid=Ivd17acKkSdBZW54AAAAAA%3D%3D&hl=en';
    expect(jobKey(a)).not.toBe(jobKey(b));
    expect(jobKey(a)).toBe(jobKey(a.replace('&hl=en', '')));
  });
  it('treats the two LinkedIn address shapes of one job as the same job', () => {
    expect(jobKey('https://www.linkedin.com/jobs/view/123/')).toBe(jobKey('https://www.linkedin.com/jobs/search/?currentJobId=123&k=pm'));
  });
  it('ignores query strings and trailing slashes on company sites', () => {
    expect(jobKey('https://boards.greenhouse.io/acme/jobs/9?gh_src=x')).toBe(jobKey('https://boards.greenhouse.io/acme/jobs/9/'));
  });
});

describe('journeys', () => {
  it('merges one job found by search, saved and asked about into a single entry', () => {
    const url = 'https://www.linkedin.com/jobs/view/1/';
    const list = journeys({
      network: {
        contacts: [person('a', url, { state: 'review' })],
        jobSearch: { status: 'choosing', cursor: 0, found: [found(1, 'Razorpay', { fit: 80 })], startedAt: NOW },
        saved: [{ type: 'job', url, title: 'Product Intern 1', subtitle: 'Razorpay · Bengaluru', note: '', savedAt: NOW }],
        referralJobs: [
          { url, title: 'Product Intern 1', company: 'Razorpay', location: '', mode: 'referral', addedAt: NOW, cursor: 0, found: 1 },
        ],
        applyQueue: [],
      },
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ saved: true, fit: 80, stage: 'asking' });
    expect(list[0]!.next.kind).toBe('approve');
  });

  it('follows save → referral → apply: a referral agreed puts Apply first', () => {
    const url = 'https://www.linkedin.com/jobs/view/2/';
    const net = {
      contacts: [person('priya', url, { state: 'messaged', outcome: 'referred', outcomeAt: NOW })],
      saved: [{ type: 'job' as const, url, title: 'APM Intern', subtitle: 'Zepto · Mumbai', note: '', savedAt: NOW - 10 }],
      referralJobs: [
        {
          url,
          title: 'APM Intern',
          company: 'Zepto',
          location: 'Mumbai',
          mode: 'referral' as const,
          addedAt: NOW,
          cursor: 3,
          found: 1,
          finishedAt: NOW,
        },
      ],
      applyQueue: [],
    };
    const [j] = journeys({ network: net });
    expect(j!.stage).toBe('referred');
    expect(j!.next).toMatchObject({ kind: 'apply', label: 'Apply now' });
    expect(j!.next.why).toContain('priya');
    expect(milestoneStates(j!)).toEqual(['done', 'done', 'now']);
    expect(groupOf(j!)).toBe('act');

    // …and once the application is sent, it is applied, whatever the referral state.
    const [after] = journeys({ network: net, history: [{ title: 'APM Intern', company: 'Zepto', url, at: NOW + 1 }] });
    expect(after!.stage).toBe('applied');
    expect(milestoneStates(after!)).toEqual(['done', 'done', 'done']);
  });

  it('never locks applying behind a referral', () => {
    const url = 'https://www.linkedin.com/jobs/view/3/';
    const [j] = journeys({
      network: {
        contacts: [person('k', url, { state: 'pending' })],
        referralJobs: [
          { url, title: 'PM', company: 'PhonePe', location: '', mode: 'referral', addedAt: NOW, cursor: 3, found: 1, finishedAt: NOW },
        ],
      },
    });
    expect(j!.stage).toBe('asking');
    expect(j!.next.label).toBe('Apply now');
  });

  it('applies straight from a search result, skipping save and referral', () => {
    const [j] = journeys({
      network: { contacts: [], jobSearch: { status: 'choosing', cursor: 0, found: [found(4, 'Loop')], startedAt: NOW } },
      history: [{ title: 'x', company: 'Loop', url: 'https://www.linkedin.com/jobs/search/?currentJobId=4', at: NOW }],
    });
    expect(j!.stage).toBe('applied');
    expect(milestoneStates(j!)).toEqual(['skipped', 'skipped', 'done']);
  });

  it('puts what only the person can unblock first', () => {
    const a = 'https://www.linkedin.com/jobs/view/5/';
    const list = journeys({
      network: {
        contacts: [person('r', a, { outcome: 'replied' })],
        jobSearch: { status: 'choosing', cursor: 0, found: [found(6, 'Meesho', { fit: 99 }), found(5, 'Swiggy')], startedAt: NOW },
      },
    });
    expect(list.map(j => j.company)).toEqual(['Swiggy', 'Meesho']);
    expect(list[0]!.stage).toBe('talking');
  });

  it('leaves closed listings out', () => {
    expect(
      journeys({
        network: { contacts: [], jobSearch: { status: 'choosing', cursor: 0, found: [found(7, 'X', { closed: true })], startedAt: NOW } },
      }),
    ).toHaveLength(0);
  });
});

describe('referralLine', () => {
  it('names the person who agreed', () => {
    expect(
      referralLine({
        asked: true,
        searching: false,
        picking: false,
        people: 3,
        toApprove: 0,
        waiting: 1,
        replied: 1,
        referred: 1,
        declined: 0,
        champion: 'Priya',
      }),
    ).toBe('Priya will refer you');
  });
  it('says plainly when nothing was asked', () => {
    expect(
      referralLine({
        asked: false,
        searching: false,
        picking: false,
        people: 0,
        toApprove: 0,
        waiting: 0,
        replied: 0,
        referred: 0,
        declined: 0,
      }),
    ).toBe('Not asked');
  });
});

describe('guideStep', () => {
  const base = { stage: 'review', ask: [], leftForYou: [], filled: [{ ok: true, confidence: 'high' }], hasNext: false, hasSubmit: true };
  it('starts at opening the application before any fill', () => expect(guideStep(null).now).toBe(0));
  it('is on filling while the page is being read or ChatGPT is writing', () =>
    expect(guideStep({ ...base, stage: 'thinking' }).now).toBe(1));
  it('asks the person before anything is checked', () =>
    expect(guideStep({ ...base, ask: [{}], filled: [{ ok: false, confidence: 'low' }] })).toEqual({ now: 2, questions: 1, toCheck: 1 }));
  it('points at the fields to check next', () => expect(guideStep({ ...base, filled: [{ ok: true, confidence: 'low' }] }).now).toBe(3));
  it('only says "press Submit" on the last page', () => {
    expect(guideStep(base).now).toBe(4);
    expect(guideStep({ ...base, hasNext: true }).now).toBe(1);
  });
});
