/**
 * 25 Dec 2026: a "product manager intern" search listed business analyst jobs level with product jobs, all at
 * "75% fit" with "The description asks for MBA/PGDM" as the only reason. No ChatGPT score was behind any of them:
 * a degree word in the description alone earned 75.
 */
import { describe, expect, it } from 'vitest';
import {
  orderFit,
  planPrompt,
  rankFromReply,
  rankingNote,
  rankPrompt,
  roleMatch,
  scoreJob,
  unscoredReason,
  type FoundJob,
} from '../src/shared/jobsearch';
import { journeys } from '../src/shared/journey';
import { emptyNetwork } from '../src/shared/network';

const ROLES = ['product manager intern'];
const SCREENSHOT = {
  amazon: 'Product Management Intern',
  dexterz: 'Business Analyst Intern',
  igen: 'BUSINESS ANALYST & GROWTH ANALYST INTERNSHIP at VIKSIT BHARAT WORLD and IGEN WORLD AI DIGITAL PLATFORMS (for MBA Students & Engineers)',
  yal: 'Entrepreneur-in-Residence (EIR) Intern – Growth & Strategy (Current IIM Students Only)',
};
const job = (id: string, title: string, over: Partial<FoundJob> = {}): FoundJob => ({
  id,
  url: `https://www.linkedin.com/jobs/view/${id}/`,
  title,
  company: `Co ${id}`,
  location: 'India',
  insight: '',
  term: '',
  score: 50,
  picked: false,
  forRoles: ROLES,
  ...over,
});

describe('how close a title is to the searched role', () => {
  it.each([
    [SCREENSHOT.amazon, ROLES, 'same'],
    ['Associate Product Manager Intern', ROLES, 'same'],
    ['APM Intern', ROLES, 'same'],
    ['Product Intern', ROLES, 'same'],
    ['Product Analyst Intern', ROLES, 'near'],
    ['Product Marketing Manager Intern', ROLES, 'near'],
    [SCREENSHOT.dexterz, ROLES, 'other'],
    [SCREENSHOT.igen, ROLES, 'other'],
    [SCREENSHOT.yal, ROLES, 'other'],
    ['Business Analyst Intern', ['Product manager intern', 'Business analyst intern'], 'same'],
    ['Business Analyst Intern', ['Strategy intern'], 'near'],
    ['Software Engineering Intern', ['Software Engineer'], 'same'],
    ["Founder's Office Intern", ['Founder’s Office internship'], 'same'],
    ['HR Intern', ['Human Resources Intern'], 'near'],
    ['Anything at all', ['Intern'], 'near'], // the search names no function, so nothing is "a different role"
  ])('%s for %j is %s', (title, roles, expected) => {
    expect(roleMatch(title, roles)).toBe(expected);
  });
  it('a different role never outscores the searched one, even when the plan searched for it and someone works there', () => {
    const terms = ['product manager intern', 'business analyst intern', 'strategy intern'];
    const pm = scoreJob({ title: SCREENSHOT.amazon, insight: '' }, ROLES, terms);
    // "Manager" in the name of an internship used to cost it 30 points as if it were a senior job.
    expect(scoreJob({ title: 'Product Manager Intern', insight: '' }, ROLES, terms)).toBeGreaterThanOrEqual(pm);
    for (const title of [SCREENSHOT.dexterz, SCREENSHOT.igen, SCREENSHOT.yal])
      expect(scoreJob({ title, insight: '10 connections work here' }, ROLES, terms)).toBeLessThan(pm);
  });
});

describe('a job ChatGPT did not score', () => {
  it('says how the title compares with the search, never only that a degree is asked for', () => {
    expect(unscoredReason(SCREENSHOT.amazon, ROLES, ['MBA/PGDM'])).toBe(
      'The title matches your search for product manager intern. The job also mentions your MBA/PGDM. Not scored by ChatGPT.',
    );
    expect(unscoredReason(SCREENSHOT.dexterz, ROLES, ['MBA/PGDM'])).toMatch(/^A different role from product manager intern\./);
  });
  it('is placed by its title: the searched role above a weak score, another role below it', () => {
    expect(orderFit(job('1', SCREENSHOT.amazon))).toBeGreaterThan(orderFit(job('2', 'x', { fit: 40, fitSource: 'chatgpt' })));
    expect(orderFit(job('3', SCREENSHOT.dexterz))).toBeLessThan(orderFit(job('2', 'x', { fit: 40, fitSource: 'chatgpt' })));
  });
  it('a list saved by an older version loses its made-up 75% and is put in order', () => {
    const old = { fit: 75, fitSource: 'specialization' as const, matched: ['MBA/PGDM'], why: 'The description asks for MBA/PGDM' };
    const network = {
      ...emptyNetwork(),
      jobSearch: {
        status: 'choosing' as const,
        cursor: 1,
        startedAt: 1,
        found: [job('2', SCREENSHOT.dexterz, old), job('3', SCREENSHOT.igen, old), job('1', SCREENSHOT.amazon, old)],
      },
    };
    const list = journeys({ network });
    expect(list[0]!.title).toBe(SCREENSHOT.amazon);
    for (const j of list) {
      expect(j.fit).toBeUndefined();
      expect(j.why).not.toBe(old.why);
    }
    expect(rankingNote(network.jobSearch)).toMatch(/ChatGPT did not score these jobs/);
  });
});

describe('the ChatGPT ranking', () => {
  it('holds a different role down whatever number came with it', () => {
    const { rank } = rankFromReply(
      {
        rank: [
          { id: '1', role: 'same', fit: 82, basis: 'experience', why: 'a' },
          { id: '2', role: 'near', fit: 90, basis: 'degree', why: 'b' },
          { id: '3', role: 'different', fit: 90, basis: 'degree', why: 'c' },
        ],
      },
      ['1', '2', '3'],
      [],
    );
    expect(['1', '2', '3'].map(id => rank.get(id)!.fit)).toEqual([82, 59, 30]);
  });
  it('one bad entry or a long reason no longer throws away every score', () => {
    const { remove, rank } = rankFromReply(
      {
        remove: [{ id: '4', why: 'w'.repeat(500) }, 'junk'],
        rank: [
          { id: '1', fit: '82%', basis: 'domain', why: 'x'.repeat(500), quals: ['q'.repeat(90)] },
          null,
          { id: '2', basis: 'domain', why: 'no number' },
          { id: '3', fit: 61, basis: 'domain', why: null, quals: null },
        ],
      },
      ['1', '2', '3', '4'],
      [],
    );
    expect(rank.get('1')!.fit).toBe(82);
    expect(rank.get('1')!.why.length).toBeLessThanOrEqual(200);
    expect(rank.has('2')).toBe(false); // no number is not a score of zero
    expect(rank.get('3')!.fit).toBe(61);
    expect(remove.has('4')).toBe(true);
  });
  it('asks which jobs are the searched role, and for a reason that is more than a degree', () => {
    const prompt = rankPrompt([job('1', 'PM Intern')], ROLES, 'India', 'internship', ['MBA/PGDM'], {});
    expect(prompt).toMatch(/"role": "same"\|"near"\|"different"/);
    expect(prompt).toMatch(/Never give the degree as the only reason/);
    expect(planPrompt(ROLES, 'India', '')).toMatch(/never a different job function/);
  });
});
