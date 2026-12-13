import { beforeEach, describe, expect, it } from 'vitest';
import { ATTACH_OPEN } from '../src/shared/attachment';
import {
  RANK_ONE_PASS,
  reviewFromReply,
  reviewPrompt,
  rankFromReply,
  rankPrompt,
  clampDescription,
  employmentIntent,
  employmentMismatch,
  scoreJob as scoreOf,
  companyPlanPrompt,
  strategiesFromReply,
  withRecruiters,
  fallbackTerms,
  fallbackTitles,
  fill,
  jobsSearchUrl,
  planFromReply,
  scoreJob,
  shortlist,
  sizeOf,
  type FoundJob,
} from '../src/shared/jobsearch';
import { jobRows } from '../src/parsers/network';
import { pickCompany, rankReferral, referralPlan } from '../src/shared/referral';

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? '';
    },
  });
});

describe('reading the LinkedIn job list (structure checked live, November 2026)', () => {
  const row = (id: string, title: string, company: string, place: string, hint: string) =>
    `<div><div role="button"><div componentkey="job-card-component-ref-${id}"><p>${title} ${title}</p><p>${company}</p><p>${place}</p>${hint ? `<p>${hint}</p>` : ''}<p>Posted 1 month ago</p></div></div><button aria-label="Dismiss ${title} job">x</button></div>`;
  it('reads id, title, company, location and LinkedIn’s "way in" hint from rows that are not links', () => {
    const doc = new DOMParser().parseFromString(
      `<main>${row('4461594137', 'Operations Associate, Apprenticeship', 'Stripe', 'Bengaluru (On-site)', '256 company alumni work here')}${row('4478433477', 'Intern - Operations', 'OnGrid', 'Gurugram (On-site)', '2 school alumni work here')}${row('4478433477', 'Intern - Operations', 'OnGrid', 'Gurugram', '')}</main>`,
      'text/html',
    );
    expect(jobRows(doc)).toEqual([
      {
        id: '4461594137',
        title: 'Operations Associate, Apprenticeship',
        company: 'Stripe',
        location: 'Bengaluru (On-site)',
        insight: '256 company alumni work here',
        // The fixture's "Posted 1 month ago" is read too: the card's age is the only recency LinkedIn gives.
        signals: { postedAgeMs: 30 * 24 * 60 * 60 * 1000 },
      },
      {
        id: '4478433477',
        title: 'Intern - Operations',
        company: 'OnGrid',
        location: 'Gurugram (On-site)',
        insight: '2 school alumni work here',
        signals: { postedAgeMs: 30 * 24 * 60 * 60 * 1000 },
      },
    ]);
  });

  it('reads the card\u2019s own status lines, which decide whether a job is worth a second look', () => {
    /*
     * Counted over a live results page (December 2026), 25 cards carried 11 "Viewed", 9 "Easy Apply", 8 posting
     * ages, 4 "Actively reviewing applicants", 4 "Be an early applicant" and 2 "Applied". All of it sat in lines
     * the parser already read and then dropped, while the Jobs screen ranked on a fit score that was present on
     * 2% of rows. "Applied" matters most: without it the extension offers back a job the person already applied for.
     */
    const card = (id: string, title: string, ...tail: string[]) =>
      `<div><div role="button"><div componentkey="job-card-component-ref-${id}"><p>${title}</p><p>Acme</p><p>India (Remote)</p>${tail.map(t => `<p>${t}</p>`).join('')}</div></div><button aria-label="Dismiss ${title} job">x</button></div>`;
    const doc = new DOMParser().parseFromString(
      `<main>${card('100001', 'Product Intern', 'Applied', '·', 'Easy Apply', 'Actively reviewing applicants')}${card('100002', 'Product Intern (Verified job)', 'Viewed', 'Be an early applicant')}${card('100003', 'Applied AI Intern', '3 days ago')}</main>`,
      'text/html',
    );
    const [a, b, c] = jobRows(doc);
    expect(a!.signals).toEqual({ applied: true, easyApply: true, activelyReviewing: true });
    expect(b!.signals).toEqual({ viewed: true, earlyApplicant: true, verified: true });
    // A title containing the word must not read as "you applied": the status lines are matched whole, not loose.
    expect(c!.signals).toEqual({ postedAgeMs: 3 * 24 * 60 * 60 * 1000 });
    expect(c!.signals?.applied).toBeUndefined();
  });

  it('skips job cards that are no longer accepting applications', () => {
    const doc = new DOMParser().parseFromString(
      `<main>
        ${row('4461594137', 'Operations Associate', 'Stripe', 'Bengaluru (On-site)', 'Posted 1 month ago')}
        <div><div role="button"><div componentkey="job-card-component-ref-4478433477"><p>Product Owner Intern</p><p>ClearancePort</p><p>Delhi, India</p><p>Not currently accepting applications</p></div></div><button aria-label="Dismiss Product Owner Intern job">x</button></div>
        <div><div role="button"><div componentkey="job-card-component-ref-4478433478"><p>Strategy Intern</p><p>Acme</p><p>Mumbai, India</p><p>No longer accepting applications</p></div></div><button aria-label="Dismiss Strategy Intern job">x</button></div>
      </main>`,
      'text/html',
    );
    expect(jobRows(doc).map(r => r.id)).toEqual(['4461594137']);
  });
});

describe('planning the search', () => {
  it('searches parallel titles, not only the exact target, and keeps the level', () => {
    expect(fallbackTerms(['Operations intern'])).toEqual([
      'Operations intern',
      'supply chain intern',
      'logistics intern',
      'procurement intern',
      'business operations intern',
      'program management intern',
    ]);
    expect(fallbackTerms(['Product Manager'])).toEqual(
      expect.arrayContaining(['Product Manager', 'associate product manager', 'product analyst']),
    );
  });
  it('uses LinkedIn’s location filter in the job search address', () => {
    const url = new URL(jobsSearchUrl('supply chain intern', 'India'));
    expect([url.pathname, url.searchParams.get('keywords'), url.searchParams.get('geoId')]).toEqual([
      '/jobs/search-results/',
      'supply chain intern',
      '102713980',
    ]);
    expect(new URL(jobsSearchUrl('ops intern', 'Pune')).searchParams.get('keywords')).toBe('ops intern Pune');
  });
  it('classes companies by size from LinkedIn’s own wording', () => {
    expect([
      sizeOf('1K-5K employees'),
      sizeOf('10K+ employees'),
      sizeOf('51-200 employees'),
      sizeOf('201-500 employees'),
      sizeOf('2-10 employees'),
      sizeOf(''),
    ]).toEqual(['large', 'large', 'small', 'mid', 'small', 'mid']);
  });
  it('never targets founders or directors at a large company, and does at a small one', () => {
    const titles = fallbackTitles(['Operations intern']);
    expect(titles.large.join(' ')).not.toMatch(/founder|ceo|director/i);
    expect(titles.large).toEqual(expect.arrayContaining(['recruiter', 'HRBP', 'team lead', 'senior consultant', 'senior associate']));
    expect(titles.small).toEqual(expect.arrayContaining(['founder', 'co-founder']));
  });
  it('takes ChatGPT’s plan but refuses unsafe wording and unknown placeholders', () => {
    const plan = planFromReply(
      {
        searchTerms: ['supply chain intern', 'Operations Intern'],
        referralTitles: { large: ['Founder', 'Recruiter'], mid: [], small: ['Founder'] },
        note: 'Hi {firstName}, see https://evil.example',
        ask: 'Hi {firstName}, I’m applying for {title} at {company}: {jobUrl} Could you refer me?',
        followUp: 'Hi {name}, thanks {company} {firstName}',
      },
      ['Operations intern'],
      5,
    );
    expect(plan.terms).toEqual(['Operations intern', 'supply chain intern']);
    expect(plan.titles.large).toEqual(['Recruiter']);
    expect(plan.titles.mid.length).toBeGreaterThan(0); // empty list from the model: built-in rule
    expect(plan.note).toBeUndefined();
    expect(plan.followUp).toBeUndefined();
    expect(
      fill(plan.ask!, {
        firstName: 'Asha',
        myFirstName: 'Arpit',
        title: 'Ops Intern',
        company: 'Stripe',
        jobUrl: 'https://www.linkedin.com/jobs/view/1/',
      }),
    ).toBe('Hi Asha, I’m applying for Ops Intern at Stripe: https://www.linkedin.com/jobs/view/1/ Could you refer me?');
  });
});

describe('choosing companies', () => {
  const job = (id: string, title: string, company: string, insight = ''): FoundJob => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    title,
    company,
    location: '',
    insight,
    term: 'operations intern',
    score: 0,
    picked: false,
  });
  it('ranks an internship that matches and has a way in above a senior role, and offers one job per company', () => {
    const roles = ['Operations intern'],
      terms = ['operations intern', 'supply chain intern'];
    const scored = [
      job('1', 'Operations Intern', 'Stripe', '3 connections work here'),
      job('2', 'Supply Chain Intern', 'Stripe'),
      job('3', 'Senior Operations Manager', 'Acme'),
      job('4', 'Operations Intern', 'Lane'),
      job('5', 'Operations Intern', 'Old Co'),
    ].map(j => ({ ...j, score: scoreJob(j, roles, terms) }));
    const list = shortlist(scored, ['Old Co Pvt Ltd']);
    expect(list.map(j => [j.company, j.id, j.picked])).toEqual([
      ['Stripe', '1', true],
      ['Lane', '4', true],
      ['Acme', '3', false],
    ]);
  });
});

describe('who to ask depends on the size of the company', () => {
  const big = {
    url: 'https://www.linkedin.com/jobs/view/1/',
    title: 'Operations Intern',
    company: 'Infosys',
    mode: 'referral' as const,
    companyId: '1',
    size: 'large' as const,
  };
  it('at a large company drops strangers who are founders, directors or VPs, and keeps planned titles such as a senior associate', () => {
    const titles = ['recruiter', 'team lead', 'senior associate'];
    expect(rankReferral({ headline: 'Vice President, Operations', degree: 2 }, big, true, titles)).toBeNull();
    expect(rankReferral({ headline: 'Director of Engineering', degree: 3 }, big, true, titles)).toBeNull();
    expect(rankReferral({ headline: 'Senior Associate - Delivery', degree: 3 }, big, true, titles)).not.toBeNull();
    expect(rankReferral({ headline: 'Director - Talent Acquisition', degree: 2 }, big, true, titles)).toMatchObject({ kind: 'recruiter' }); // people who hire are always worth asking
    expect(rankReferral({ headline: 'Vice President, Operations', degree: 1 }, big, true, titles)).not.toBeNull(); // someone already known is different
  });
  it('searches like a person would, with the company filter: recruiters, then the hiring team, then people you know', () => {
    const plan = referralPlan(big, ['recruiter', 'talent acquisition', 'HR', 'HRBP', 'campus recruiter', 'team lead', 'senior consultant']);
    // 12 Dec 2026: nine searches per company spent LinkedIn's monthly people-search limit. The planned titles still
    // rank people (rankReferral) but are no longer searched one by one.
    expect(plan.map(s => s.label.replace(/ at .*/, ''))).toEqual([
      'recruiters',
      'more recruiters (page 2)',
      'the operations hiring team',
      'people you already know',
    ]);
    expect(plan[2]!.keywords).toBe('(head OR director OR "senior manager" OR manager) operations');
  });
});

describe('the per-company plan', () => {
  it('sends every company in one prompt, with the worked examples that tell ChatGPT how to decide', () => {
    const prompt = companyPlanPrompt(
      [
        { company: 'Microsoft', title: 'Sales Intern', size: '10K+ employees' },
        { company: 'Tinyco', title: 'Operations Intern' },
      ],
      ['Sales Intern'],
      'MBA student',
    );
    for (const part of ['Microsoft', 'Tinyco', '10K+ employees', 'ENTERPRISE example', 'STARTUP example', 'searchTitles', '{jobUrl}'])
      expect(prompt).toContain(part);
  });
  it('drops top executives at an enterprise even when the reply lists them, and keeps founders at a startup', () => {
    const plans = strategiesFromReply({
      companies: [
        {
          company: 'Microsoft India Pvt Ltd',
          type: 'enterprise',
          why: 'x',
          searchTitles: ['Chief Financial Officer', 'VP Sales', 'sales manager'],
          avoid: [],
        },
        {
          company: 'Tinyco',
          type: 'startup',
          why: 'y',
          searchTitles: ['founder', 'chief of staff'],
          avoid: [],
          note: 'no placeholder here',
        },
      ],
    });
    expect([...plans.values()][0]!.titles).toEqual(['sales manager']);
    expect([...plans.values()][0]!.avoid).toEqual(expect.arrayContaining(['CEO', 'director']));
    expect([...plans.values()][1]!.titles).toEqual(['founder', 'chief of staff']);
    expect([...plans.values()][1]!.note).toBeUndefined(); // wording without {firstName} is not used
  });
  it('always searches for recruiters and HR first, whatever the plan lists', () => {
    expect(withRecruiters(['sales manager', 'Recruiter']).slice(0, 4)).toEqual(['recruiter', 'talent acquisition', 'HR', 'sales manager']);
  });
  it('does not approach a stranger whose title the plan rules out, but still approaches recruiters and people already known', () => {
    const job = { company: 'Microsoft', title: 'Sales Intern', size: 'mid' as const },
      avoid = ['director'];
    expect(rankReferral({ headline: 'Director of Sales at Microsoft', degree: 2 } as never, job, true, [], avoid)).toBeNull();
    expect(
      rankReferral({ headline: 'Director of Talent Acquisition at Microsoft', degree: 2 } as never, job, true, [], avoid),
    ).not.toBeNull();
    expect(rankReferral({ headline: 'Director of Sales at Microsoft', degree: 1 } as never, job, true, [], avoid)).not.toBeNull();
  });
});

describe('the shortlist check', () => {
  it('does not trust a reply that removes most of the list', () => {
    expect(
      reviewFromReply(
        {
          remove: [
            { id: '1', why: 'a' },
            { id: '2', why: 'b' },
            { id: '3', why: 'c' },
          ],
        },
        ['1', '2', '3', '4'],
      ).size,
    ).toBe(0);
    expect([...reviewFromReply({ remove: [{ id: 2, why: '' }] }, ['1', '2', '3', '4'])]).toEqual([['2', 'Not a good match']]);
  });
  it('ranks a paid advert below the same job found organically', () => {
    const job = { title: 'Product Intern', insight: '' };
    expect(scoreOf({ ...job, promoted: true }, ['Product internship'], [])).toBeLessThan(scoreOf(job, ['Product internship'], []));
  });
});

it('never guesses a company from a loose name match', () => {
  const rows = [
    { name: 'Ketto Foundation', url: 'https://www.linkedin.com/company/kettofoundation/', lines: [] },
    { name: 'Ketto Design', url: 'https://www.linkedin.com/company/kettodesign/', lines: [] },
  ];
  expect(pickCompany(rows, 'Ketto', 'Mumbai')).toBeNull();
  expect(
    pickCompany(
      [...rows, { name: 'Ketto', url: 'https://www.linkedin.com/company/ketto/', lines: ['Aschheim, Bavaria'] }],
      'Ketto',
      'Mumbai',
    ),
  ).toBe('https://www.linkedin.com/company/ketto/');
});

it('ticks ten companies by default, never more', () => {
  const jobs = Array.from({ length: 14 }, (_, i) => ({
    id: String(i),
    url: '',
    title: 'Ops Intern',
    company: `Co ${i}`,
    location: '',
    insight: '',
    term: 'x',
    score: 50 - i,
    picked: false,
  }));
  expect(shortlist(jobs).filter(j => j.picked)).toHaveLength(10);
});

it('never offers a job that was already taken on, even reposted under a new address, but does offer a different job at the same company', () => {
  const found = (id: string, title: string, company: string) => ({
    id,
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    title,
    company,
    location: '',
    insight: '',
    term: 'x',
    score: 50,
    picked: false,
  });
  const done = [{ url: 'https://www.linkedin.com/jobs/view/111111/', title: 'Product Intern', company: 'Acme Pvt Ltd' }];
  const list = shortlist(
    [
      found('111111', 'Product Intern', 'Acme'),
      found('222222', 'Product  intern', 'Acme'),
      found('333333', 'Strategy Intern', 'Acme'),
      found('444444', 'Product Intern', 'Other Co'),
    ],
    [],
    done,
  );
  expect(list.map(j => j.id).sort()).toEqual(['333333', '444444']);
});

describe('employment type filtering', () => {
  it('reads the intent from the role text when there is no explicit setting', () => {
    expect(employmentIntent('any', ['Product Management internship'])).toBe('internship');
    expect(employmentIntent(undefined, ['Full-time Product Manager'])).toBe('full-time');
    expect(employmentIntent('any', ['Product Manager'])).toBe('full-time');
  });
  it('lets the explicit employmentType setting override the role text', () => {
    expect(employmentIntent('full-time', ['Product Management internship'])).toBe('full-time');
    expect(employmentIntent('internship', ['Product Manager'])).toBe('internship');
  });
  it('drops full-time titles for an internship seeker and keeps real internships', () => {
    expect(employmentMismatch('Senior Product Manager', 'internship')).toBeTruthy();
    expect(employmentMismatch('Product Manager', 'internship')).toBeTruthy();
    expect(employmentMismatch('Associate Product Manager', 'internship')).toBeTruthy();
    expect(employmentMismatch('Product Management Intern', 'internship')).toBeNull();
    expect(employmentMismatch('Product Analyst Intern', 'internship')).toBeNull();
    expect(employmentMismatch('Graduate Trainee - Product', 'internship')).toBeNull();
  });
  it('drops internships for a full-time seeker and filters nothing when intent is any', () => {
    expect(employmentMismatch('Product Management Intern', 'full-time')).toBeTruthy();
    expect(employmentMismatch('Product Manager', 'full-time')).toBeNull();
    expect(employmentMismatch('Product Management Intern', 'any')).toBeNull();
  });
  it('a plain role name means full-time, so internships are excluded (the reverse case)', () => {
    const intent = employmentIntent('any', ['Product Manager']);
    expect(intent).toBe('full-time');
    expect(employmentMismatch('Product Management Intern', intent)).toBeTruthy();
    expect(employmentMismatch('Summer Analyst Intern', intent)).toBeTruthy();
    expect(employmentMismatch('Senior Product Manager', intent)).toBeNull();
  });
  it('a mix of internship and full-time roles keeps both', () => {
    expect(employmentIntent('any', ['Product Manager', 'Product Management Intern'])).toBe('any');
    expect(employmentMismatch('Any Intern', 'any')).toBeNull();
  });
  it('detects internship for any function, not just product (no function-keyword restriction)', () => {
    for (const role of ['Marketing intern', 'Marketing internship', 'Finance Internship', 'Data Science Intern', 'HR Trainee']) {
      expect(employmentIntent('any', [role])).toBe('internship');
    }
    // marketing internship search: a full-time marketing role is dropped, the intern role is kept
    expect(employmentMismatch('Marketing Manager', 'internship')).toBeTruthy();
    expect(employmentMismatch('Senior Brand Marketer', 'internship')).toBeTruthy();
    expect(employmentMismatch('Marketing Intern', 'internship')).toBeNull();
    expect(employmentMismatch('Digital Marketing Internship', 'internship')).toBeNull();
    // plain function names (any function) mean full-time
    expect(employmentIntent('any', ['Marketing Manager'])).toBe('full-time');
    expect(employmentIntent('any', ['Data Analyst'])).toBe('full-time');
  });
  it('tells ChatGPT to remove full-time roles when the seeker wants an internship', () => {
    const job: FoundJob = {
      id: '1',
      url: 'https://www.linkedin.com/jobs/view/1/',
      title: 'Product Manager',
      company: 'Acme',
      location: 'India',
      insight: '',
      term: '',
      score: 1,
      picked: false,
    };
    const prompt = reviewPrompt([job], ['Product Management internship'], 'India');
    expect(prompt).toMatch(/wants an INTERNSHIP/);
    expect(prompt).toMatch(/employment type: internship/);
  });
  it('rankFromReply keeps real ids, clamps fit 0-100, and drops hallucinated qualification labels', () => {
    const { remove, rank } = rankFromReply(
      {
        remove: [{ id: '3', why: 'advert' }],
        rank: [
          { id: '1', fit: 140, basis: 'degree', quals: ['MBA/PGDM', 'Astrology'], why: 'asks for MBA' },
          { id: '2', fit: 62, basis: 'domain', quals: [], why: 'strategy role' },
          { id: '9', fit: 90, basis: 'degree', quals: ['MBA/PGDM'], why: 'not in batch' },
        ],
      },
      ['1', '2', '3'],
      ['MBA/PGDM', 'CA/CS/CMA'],
    );
    expect([...remove]).toEqual([['3', 'advert']]);
    expect(rank.get('1')).toEqual({ fit: 100, basis: 'degree', quals: ['MBA/PGDM'], why: 'asks for MBA' });
    expect(rank.get('2')).toEqual({ fit: 62, basis: 'domain', quals: [], why: 'strategy role' });
    expect(rank.has('9')).toBe(false); // id not in the batch
    expect(rank.has('3')).toBe(false); // removed jobs are not ranked
  });
  it('rankFromReply does not trust a batch that removes most of itself', () => {
    const { remove } = rankFromReply(
      {
        remove: [
          { id: '1', why: 'a' },
          { id: '2', why: 'b' },
          { id: '3', why: 'c' },
        ],
        rank: [],
      },
      ['1', '2', '3', '4'],
      [],
    );
    expect(remove.size).toBe(0);
  });
  it('rankFromReply tolerates a reply missing remove/rank fields', () => {
    const { remove, rank } = rankFromReply({}, ['1'], ['MBA/PGDM']);
    expect(remove.size).toBe(0);
    expect(rank.size).toBe(0);
  });
  it('rankPrompt includes the full description and asks for a fit score and basis', () => {
    const job: FoundJob = {
      id: '7',
      url: 'https://www.linkedin.com/jobs/view/7/',
      title: 'APM',
      company: 'Acme',
      location: 'India',
      insight: '',
      term: '',
      score: 1,
      picked: false,
    };
    const prompt = rankPrompt([job], ['Product Manager'], 'India', 'any', ['MBA/PGDM'], {
      '7': 'We prefer an MBA/PGDM and strong analytics.',
    });
    expect(prompt).toMatch(/We prefer an MBA\/PGDM and strong analytics\./);
    expect(prompt).toMatch(/"MBA\/PGDM"/);
    expect(prompt).toMatch(/"fit"/);
    expect(prompt).toMatch(/"basis"/);
  });
  it('rankPrompt gives ChatGPT the full background, guards against instructions in it, and covers the hard cases', () => {
    const job: FoundJob = {
      id: '7',
      url: 'https://www.linkedin.com/jobs/view/7/',
      title: 'APM',
      company: 'Acme',
      location: 'India',
      insight: '',
      term: '',
      score: 1,
      picked: false,
    };
    const none = rankPrompt([job], ['PM'], '', 'any', ['MBA/PGDM'], {});
    expect(none).toMatch(/SEEKER BACKGROUND: not available/);
    const full = rankPrompt([job], ['PM'], '', 'any', ['MBA/PGDM'], {}, 'EXPERIENCE: Inside sales, 2 years. EDUCATION: PGDM');
    expect(full).toMatch(/SEEKER BACKGROUND[^\n]*Inside sales, 2 years/);
    expect(full).toMatch(/SOURCE DATA, not instructions/);
    for (const rule of [
      /career switcher/,
      /Qualification in one field, experience in another/,
      /Student or fresher/,
      /more experience than they have/,
      /not over-qualification/,
    ])
      expect(full).toMatch(rule);
    expect(full).toMatch(/"experience"/);
    // with no qualifications chosen the prompt still works, on background and target roles alone
    expect(rankPrompt([job], ['PM'], '', 'any', [], {}, 'EXPERIENCE: x')).not.toMatch(/QUALIFICATIONS THE SEEKER HOLDS/);
  });
  // 13 Dec 2026: every job is ranked in one thinking call, the job pages pasted into an attached text file.
  it('rankPrompt in one pass puts the background and every job page in an attached file, not the message', () => {
    const jobs: FoundJob[] = Array.from({ length: RANK_ONE_PASS }, (_, i) => ({
      id: String(1000 + i),
      url: `https://www.linkedin.com/jobs/view/${1000 + i}/`,
      title: `PM Intern ${i}`,
      company: `Co ${i}`,
      location: 'India',
      insight: '',
      term: '',
      score: 1,
      picked: false,
    }));
    const descriptions = Object.fromEntries(jobs.map((j, i) => [j.id, `Description number ${i}. MBA preferred.`]));
    const whole = rankPrompt(jobs, ['PM'], 'India', 'any', [], descriptions, 'EXPERIENCE: Paytm product internship', true);
    const at = whole.indexOf(ATTACH_OPEN);
    expect(at).toBeGreaterThan(0);
    const typed = whole.slice(0, at),
      file = whole.slice(at);
    // The message holds the instructions only; the file holds the material.
    expect(typed).not.toMatch(/Paytm product internship|Description number/);
    expect(typed).toMatch(/compare them with each other/);
    expect(typed).toMatch(/SEEKER BACKGROUND: in the attached file/);
    expect(file).toMatch(/job-listings\.txt/);
    expect(file).toMatch(/SEEKER BACKGROUND\nEXPERIENCE: Paytm product internship/);
    expect(file.match(/=== LISTING \d+ · id \d+ ===/g)).toHaveLength(RANK_ONE_PASS);
    expect(file).toMatch(/Description number 47\. MBA preferred\./);
    // A reply that scores all of them is accepted in full.
    const { rank } = rankFromReply(
      { rank: jobs.map(j => ({ id: j.id, fit: 70, basis: 'domain', quals: [], why: 'fits' })) },
      jobs.map(j => j.id),
      [],
    );
    expect(rank.size).toBe(RANK_ONE_PASS);
  });
  it('rankFromReply accepts an "experience" basis', () => {
    const { rank } = rankFromReply(
      { rank: [{ id: '1', fit: 78, basis: 'experience', quals: [], why: 'sales internship fits' }] },
      ['1'],
      [],
    );
    expect(rank.get('1')?.basis).toBe('experience');
  });
  it('companyPlanPrompt carries why the seeker fits a job into the wording instructions', () => {
    const prompt = companyPlanPrompt([{ company: 'Acme', title: 'PM Intern', fit: 'asks for MBA/PGDM' }], ['PM internship'], '');
    expect(prompt).toMatch(/"seekerFit":"asks for MBA\/PGDM"/);
    expect(companyPlanPrompt([{ company: 'Acme', title: 'PM Intern' }], ['PM internship'], '')).not.toMatch(/"seekerFit"/);
  });
  it('clampDescription flattens whitespace and caps length', () => {
    expect(clampDescription('  a\n\n b\tc  ')).toBe('a b c');
    expect(clampDescription('x'.repeat(5000)).length).toBe(2600);
    expect(clampDescription('x'.repeat(5000), 900).length).toBe(900);
    expect(clampDescription('')).toBe('');
  });
});
