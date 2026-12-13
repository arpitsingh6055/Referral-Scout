import { describe, expect, it } from 'vitest';
import {
  geoFor,
  classify,
  companyMatches,
  companyOf,
  functionWords,
  locationFits,
  normalizeCompany,
  planSearch,
  searchCombos,
  MAX_SEARCH_PAGES,
  suggestTarget,
} from '../src/shared/targeting';
import { rankReferral, referralAsk, referralNote, referralPlan, referralSearchUrl, schoolsOf } from '../src/shared/referral';
import {
  DAY,
  defaultNoteTemplate,
  defaultSettings,
  emptyNetwork,
  fitNote,
  nextContact,
  renderNote,
  withinActiveHours,
  type NetworkContact,
} from '../src/shared/network';

const product = { roles: ['Product Management internship'], location: 'India' };
const cat = (headline: string, extra: { degree?: number; location?: string } = {}, ctx = product) =>
  classify({ headline, ...extra }, ctx)?.category ?? null;

describe('who is worth contacting', () => {
  it.each([
    ['Talent Acquisition Specialist at Razorpay', 'recruiter'],
    ['Senior Talent Partner @ Swiggy', 'recruiter'],
    ['Technical Recruiter | Hiring for Product and Engineering', 'recruiter'],
    ['Campus Recruiter at Google', 'recruiter'],
    ['University Relations Manager, Microsoft', 'recruiter'],
    ['HR Business Partner at TCS', 'recruiter'],
    ['HR at a growing startup', 'recruiter'],
    ['People & Culture Lead at Acme', 'recruiter'],
    ['Head of Talent | Fintech', 'recruiter'],
    ['Recruiter | MBA', 'recruiter'],
    ['Co-Founder & CEO at Acme', 'founder'],
    ['Cofounder, Acme Labs', 'founder'],
    ['Founder | ex-Google', 'founder'],
    ['Managing Director at Acme Pvt Ltd', 'founder'],
    ['Head of Product at Zomato', 'leader'],
    ['Director, Product Management | Flipkart', 'leader'],
    ['Group Product Manager at Atlassian', 'leader'],
  ])('accepts %s as %s', (headline, expected) => expect(cat(headline)).toBe(expected));

  it.each([
    'MBA (HR) student at IMT Ghaziabad',
    'PGDM | HR aspirant',
    'Aspiring HR professional | Open to work',
    'Open to work | Recruiter',
    'Seeking product internships',
    'Former CEO at Acme',
    'Ex-Recruiter at Google',
    'Executive Assistant to the CEO',
    "Founder's Office at Acme",
    'Chief of Staff to the CEO',
    'Product Owner at Acme',
    'Lead Generation Specialist',
    'Leadership Coach',
    'Software Engineer at Google',
    'Account Manager at Acme',
    'Product intern at Acme',
    'PGDM (Core) @ IMTG 26-28',
  ])('rejects %s', headline => expect(cat(headline)).toBeNull());

  it('never targets someone who is already a 1st-degree connection', () =>
    expect(cat('Talent Acquisition at Acme', { degree: 1 })).toBeNull());

  it('ranks recruiters above leaders above founders, and 2nd degree above 3rd', () => {
    const score = (h: string, degree?: number) => classify({ headline: h, ...(degree ? { degree } : {}) }, product)!.score;
    expect(score('Talent Acquisition at A')).toBeGreaterThan(score('Head of Product at B'));
    expect(score('Head of Product at B')).toBeGreaterThan(score('Founder at C'));
    expect(score('Founder at C', 2)).toBeGreaterThan(score('Founder at C', 3));
    expect(score('Campus Recruiter at A')).toBeGreaterThan(score('Recruiter at A'));
  });

  it('boosts people at the job company and penalises a different location', () => {
    const base = classify({ headline: 'Recruiter at Razorpay' }, product)!.score;
    expect(classify({ headline: 'Recruiter at Razorpay' }, { ...product, company: 'Razorpay Software Pvt Ltd' })!.score).toBeGreaterThan(
      base,
    );
    expect(classify({ headline: 'Recruiter at X', location: 'London, United Kingdom' }, product)!.score).toBeLessThan(
      classify({ headline: 'Recruiter at X', location: 'Pune, Maharashtra, India' }, product)!.score,
    );
  });

  it('only calls someone a team leader when their function matches the target', () => {
    expect(cat('Head of Engineering at Acme')).toBeNull();
    expect(cat('Head of Engineering at Acme', {}, { roles: ['Software Engineering internship'], location: 'India' })).toBe('leader');
  });
});

describe('companies and places', () => {
  it('matches company names across legal suffixes and punctuation', () => {
    expect(companyMatches('Talent Acquisition at Razorpay', 'Razorpay Software Private Limited')).toBe(true);
    expect(companyMatches('Recruiter at Tata Consultancy Services', 'Tata Consultancy Services Ltd.')).toBe(true);
    expect(companyMatches('Recruiter at Google', 'Goo')).toBe(false);
    expect(companyMatches('Recruiter at Acme', 'Beta Labs')).toBe(false);
    expect(normalizeCompany('Acme Technologies Pvt. Ltd.')).toBe('acme');
    expect(companyOf('Senior Recruiter at Acme | MBA')).toBe('Acme');
  });
  it('treats an unknown or generic location as neutral', () => {
    expect(locationFits('Pune, Maharashtra, India', 'India')).toBe(true);
    expect(locationFits('London, UK', 'India')).toBe(false);
    expect(locationFits('', 'India')).toBeNull();
    expect(locationFits('London', 'Remote')).toBeNull();
  });
});

describe('search planning', () => {
  it('derives function words and synonyms from the target roles', () => {
    expect(functionWords(['Product Management internship'])).toEqual(expect.arrayContaining(['product', 'pm']));
    expect(functionWords(['Software Engineering internship'])).toEqual(expect.arrayContaining(['software', 'engineer', 'developer']));
    expect(functionWords(['Product Management internship'])).not.toContain('internship');
  });
  it('covers every role with every kind of person, with no pairing gaps (3 roles used to pair with 3 kinds only)', () => {
    const roles = ['Product Management internship', 'Data Analytics internship', 'Marketing internship'];
    const combos = searchCombos(roles, 'India');
    const seen = new Set(combos.map(c => `${c.role}|${c.kind}`));
    for (const role of roles)
      for (const kind of ['recruiter', 'campus', 'leader', 'founder']) expect(seen.has(`${role}|${kind}`)).toBe(true);
    const visited = new Set<string>();
    for (let cursor = 0; cursor < combos.length; cursor++) {
      const plan = planSearch(roles, 'India', cursor)!;
      visited.add(`${plan.combo.role}|${plan.combo.kind}`);
      expect(plan.page).toBe(1);
    }
    expect(visited.size).toBe(combos.length);
  });
  it('pages deeper only after every combination was tried, and stops instead of searching forever', () => {
    const n = searchCombos(['Product'], 'India').length;
    expect(planSearch(['Product'], 'India', n)!.page).toBe(2);
    expect(planSearch(['Product'], 'India', n * MAX_SEARCH_PAGES)).toBeNull();
  });
  it('uses boolean queries that name the kind of person and the function', () => {
    const [recruiter] = searchCombos(['Product Management internship'], 'India');
    expect(recruiter!.keywords).toContain('recruiter OR "talent acquisition"');
    expect(recruiter!.keywords).toContain('product');
    expect(recruiter!.keywords).not.toContain('India'); // India is applied as LinkedIn's Locations filter, not as a keyword
    expect(searchCombos(['Product Management internship'], 'Pune')[0]!.keywords).toContain('Pune'); // a place without a known filter stays a keyword
  });
});

describe('suggested target', () => {
  it('reads the function from the headline, and tags students as internships', () => {
    expect(suggestTarget('Product Manager at Acme')).toBe('Product Management');
    expect(suggestTarget('PGDM (Core) @ IMTG 26-28', 'Associate Consultant Oracle Backend Engineering')).toBe(
      'Software Engineering internship',
    );
    expect(suggestTarget('PGDM (Core) @ IMTG 26-28')).toBe('Summer internship');
  });
});

describe('notes and pacing rules', () => {
  const settings = { noteTemplate: defaultSettings.noteTemplate };
  it('fills the invitation template and never exceeds LinkedIn’s 200 characters', () => {
    const note = renderNote(settings, 'Product Management internship', { name: 'Priya Sharma', companyName: 'Acme' }, 'Arpit Singh');
    expect(note).toContain('Hi Priya');
    // LinkedIn shows the sender's name beside the invitation: the note never spends words on "I'm Arpit".
    expect(note).not.toContain('Arpit');
    expect(note).toContain('at Acme');
    expect(note.length).toBeLessThanOrEqual(200);
    expect(renderNote(settings, 'x'.repeat(400), { name: 'Priya', companyName: 'Acme' }, 'A').length).toBeLessThanOrEqual(200);
  });
  it('drops "at {company}" when the company is unknown instead of printing a hole', () => {
    const note = renderNote(settings, 'Product', { name: 'Priya Sharma' }, 'Arpit');
    expect(note).not.toMatch(/\{|\bat\s*\.|\bat$/);
  });
  it('shortens at a sentence or word boundary, never mid-word', () => {
    const cut = fitNote('First sentence is here. ' + 'word '.repeat(60));
    expect(cut.length).toBeLessThanOrEqual(200);
    expect(cut.endsWith('…') || cut.endsWith('.')).toBe(true);
  });
  it('only acts in the user’s local active hours, including overnight windows', () => {
    const at = (h: number) => new Date(2026, 10, 9, h).getTime();
    expect(withinActiveHours({ activeHours: { from: 8, to: 22 } }, at(11))).toBe(true);
    expect(withinActiveHours({ activeHours: { from: 8, to: 22 } }, at(3))).toBe(false);
    expect(withinActiveHours({ activeHours: { from: 22, to: 6 } }, at(23))).toBe(true);
    expect(withinActiveHours({ activeHours: null }, at(3))).toBe(true);
  });
});

describe('who goes next', () => {
  const person = (n: number, patch: Partial<NetworkContact> = {}): NetworkContact => ({
    name: `P${n}`,
    url: `https://www.linkedin.com/in/p${n}/`,
    headline: 'Recruiter',
    location: 'India',
    about: '',
    state: 'shortlisted',
    reason: '',
    addedAt: n,
    checkedAt: 0,
    requestedAt: 0,
    messagedAt: 0,
    message: '',
    ...patch,
  });
  const base = (
    contacts: NetworkContact[],
    actions: { at: number; kind: 'connect' | 'message'; url: string; confirmed?: boolean }[] = [],
  ) => ({ ...emptyNetwork(), active: true, contacts, actions });
  const now = 10 * DAY;
  it('picks the best-ranked shortlisted person, not just the oldest', () => {
    expect(nextContact(base([person(1, { score: 70 }), person(2, { score: 110 }), person(3, { score: 90 })]), now)?.name).toBe('P2');
  });
  it('stops drafting once five drafts wait for review, but still checks pending invitations', () => {
    const waiting = Array.from({ length: 5 }, (_, i) => person(10 + i, { state: 'review' }));
    expect(nextContact(base([...waiting, person(1)]), now)).toBeUndefined();
    const due = person(99, { state: 'pending', requestedAt: 1, nextCheckAt: 1 });
    expect(nextContact(base([...waiting, due]), now)?.name).toBe('P99');
  });
  it('enforces the weekly invitation limit as well as the daily one', () => {
    const sent = Array.from({ length: 80 }, (_, i) => ({
      at: now - (1 + (i % 6)) * DAY,
      kind: 'connect' as const,
      url: `https://www.linkedin.com/in/s${i}/`,
      confirmed: true,
    }));
    const capped = (a: typeof sent) => ({ ...base([person(1)], a), settings: { ...defaultSettings, dailyInvites: 30, weeklyInvites: 80 } });
    expect(nextContact(capped(sent), now)).toBeUndefined();
    expect(nextContact(capped(sent.slice(0, 10)), now)?.name).toBe('P1');
    // With no limits set (the default), LinkedIn's own notice is what stops sending.
    expect(nextContact(base([person(1)], sent), now)?.name).toBe('P1');
  });
  it('ships with no sending limits of its own, and approval on', () => {
    expect(defaultSettings).toMatchObject({
      dailyInvites: null,
      weeklyInvites: null,
      dailyMessages: null,
      maxPending: 100,
      aiMode: 'template',
      outreachMode: 'review',
      followupMode: 'review',
      activeHours: null,
    }); // set hours are opt-in
    expect(defaultSettings.paceMinutes).toBeUndefined(); // no wait between sends; LinkedIn's own notices bound volume
  });
});

describe('message variants', () => {
  const variants =
    'Hi {firstName}, version one for {target}.\n---\nHello {firstName}, version two about {target}.\n---\n{firstName}, version three on {target}.';
  it('gives different people different versions, and the same person the same one every time', async () => {
    const { renderNote, pickVariant } = await import('../src/shared/network');
    const names = ['Priya Sharma', 'Rahul Verma', 'Ananya Iyer', 'Karan Mehta', 'Sneha Rao', 'Vikram Shah'];
    const notes = names.map(n => renderNote({ noteTemplate: variants }, 'product', { name: n }, 'Arpit'));
    expect(new Set(notes.map(n => n.match(/version \w+/)![0])).size).toBeGreaterThan(1);
    expect(pickVariant(variants, 'Priya Sharma')).toBe(pickVariant(variants, 'Priya Sharma'));
    notes.forEach(n => expect(n).not.toContain('---'));
  });
});

describe('the closing line of the first note fits who is being contacted', () => {
  const settings = { noteTemplate: defaultNoteTemplate };
  it('asks a recruiter about openings, never about "their work"', () => {
    const note = renderNote(
      settings,
      'Product Management internship',
      { name: 'Akash Ganguly', companyName: 'TCS', category: 'recruiter' },
      'Arpit Singh',
    );
    expect(note).toBe('Hi Akash, I’m looking for a Product Management internship. Would love to connect in case anything opens up at TCS.');
    expect(renderNote(settings, 'Product Management internship', { name: 'Aashish G', category: 'recruiter' }, 'Arpit Singh')).toBe(
      'Hi Aashish, I’m looking for a Product Management internship. Would love to connect.',
    );
  });
  it('keeps the note to a leader or founder to one plain line, without a vague "learn about your work"', () => {
    expect(renderNote(settings, 'Product Management', { name: 'Riya S', companyName: 'Acme', category: 'leader' }, 'Arpit')).toBe(
      'Hi Riya, I’m looking for Product Management roles. Would love to connect.',
    );
    expect(renderNote(settings, 'Product Management', { name: 'Dev K', companyName: 'Acme', category: 'founder' }, 'Arpit')).not.toMatch(
      /learn about/,
    );
  });
  it('rewords a note template a person never changed, and leaves one they wrote alone', () => {
    const legacy = 'Hi {firstName}, I’m {myFirstName}, exploring {target} opportunities. {ask}';
    expect(renderNote({ noteTemplate: legacy }, 'Product Management internship', { name: 'Neha K', category: 'recruiter' }, 'Arpit')).toBe(
      'Hi Neha, I’m looking for a Product Management internship. Would love to connect.',
    );
    const own = 'Hey {firstName}, {myFirstName} here. Keen on {target}.';
    expect(renderNote({ noteTemplate: own }, 'PM', { name: 'Neha K' }, 'Arpit Singh')).toBe('Hey Neha, Arpit here. Keen on PM.');
  });
  it('stays within LinkedIn’s 200 characters for a long company name', () => {
    expect(
      renderNote(
        settings,
        'Product Management internship',
        { name: 'Sreekanth R.', companyName: 'Tenarai India Private Limited Technologies', category: 'recruiter' },
        'Arpit',
      ).length,
    ).toBeLessThanOrEqual(200);
  });
});

describe('referrals for one job', () => {
  const job = {
    url: 'https://www.linkedin.com/jobs/view/123/',
    title: 'Software Engineer',
    company: 'Barclays',
    mode: 'referral' as const,
  };
  it('plans four company searches, the last one only among people already known', () => {
    const plan = referralPlan(job);
    expect(plan).toHaveLength(4);
    expect(plan.every(step => step.keywords.startsWith('"Barclays"'))).toBe(true);
    expect(plan[3]).toMatchObject({ keywords: '"Barclays"', network: ['F'] });
    expect(referralPlan({ ...job, mode: 'connections' }).every(step => step.network.join() === 'F')).toBe(true);
  });
  it('ranks by whose word counts: recruiter, hiring team, founder, then a known colleague; known people first within a group', () => {
    const score = (headline: string, degree: number, current?: string) => rankReferral({ headline, degree, current }, job)?.score ?? null;
    const order = [
      score('Talent Acquisition at Barclays', 1),
      score('Senior Recruiter at Barclays', 2),
      score('Engineering Manager at Barclays', 2),
      score('Software Developer', 1, 'Analyst at Barclays'),
    ];
    expect(order).toEqual([...order].sort((a, b) => b! - a!));
    expect(order.every(Boolean)).toBe(true);
  });
  it('leaves out people who cannot help: other companies, former staff, students, and strangers who merely work there', () => {
    expect(rankReferral({ headline: 'Recruiter at HSBC', degree: 2 }, job)).toBeNull();
    expect(rankReferral({ headline: 'Ex-Barclays | Recruiter', degree: 1 }, job)).toBeNull();
    expect(rankReferral({ headline: 'Accountant at Barclays', degree: 2 }, job)).toBeNull();
    expect(rankReferral({ headline: 'Accountant at Barclays', degree: 1 }, job)).toMatchObject({ kind: 'employee' });
    expect(rankReferral({ headline: 'Software Engineer at Barclays', degree: 2 }, job)).toMatchObject({ kind: 'peer' }); // same team, with a mutual connection
    expect(rankReferral({ headline: 'Software Engineer at Barclays', degree: 3 }, job)).toBeNull();
  });
  it('writes about the job, fits the invitation in 200 characters, and puts the job link in the message', () => {
    const headline = 'PGDM @ IMT Ghaziabad | Ex-Accenture';
    const note = fitNote(referralNote(job, { name: 'Asha Rao', category: 'recruiter' }, 'Arpit Singh', 200, headline));
    // One plain sentence: LinkedIn already shows the sender's headline beside the invitation.
    expect(note).toBe("Hi Asha, I'm exploring the Software Engineer role at Barclays. Would love to connect!");
    // With a line of background, the shape the person asked for.
    expect(referralNote(job, { name: 'Asha Rao' }, 'Arpit Singh', 200, headline, 'Cross-team execution and AI-enabled workflows.')).toBe(
      "Hi Asha, I'm exploring the Software Engineer role at Barclays. My background is in cross-team execution and AI-enabled workflows. Would love to connect!",
    );
    // A background that is a sentence, a number or a link is left out rather than sent.
    expect(referralNote(job, { name: 'Asha Rao' }, 'Arpit Singh', 200, headline, 'I led 5 teams at Oracle. And more')).not.toMatch(
      /background/,
    );
    expect(note.length).toBeLessThanOrEqual(200);
    // LinkedIn already shows the sender's name, so the note never spends characters on "I'm Arpit".
    expect(note).not.toMatch(/I'm Arpit|I’m Arpit/);
    expect(referralAsk(job, { name: 'Dev K', category: 'employee' }, 'Arpit Singh', false, headline)).toBe(
      "Hi Dev, I'm applying for the Software Engineer role at Barclays. Would you be open to referring me, or pointing me to whoever’s hiring? Happy to send my CV.\nhttps://www.linkedin.com/jobs/view/123/",
    );
    expect(referralAsk(job, { name: 'Dev K', category: 'recruiter' }, 'Arpit', true)).toMatch(
      /^Thanks for connecting, Dev!.*best way to be considered/,
    );
  });

  it('names a long job the everyday way and stays inside the limit, with no credentials line', () => {
    const long = { ...job, title: 'Senior Software Development Engineer, Payments Platform Infrastructure' };
    const headline = 'MBA at Indian Institute of Management Ahmedabad | Ex-Goldman Sachs | Ex-McKinsey';
    const note = referralNote(long, { name: 'Asha Rao' }, 'Arpit Singh', 160, headline);
    expect(note).toBe("Hi Asha, I'm exploring the Senior Software Development Engineer role at Barclays. Would love to connect!");
    expect(note.length).toBeLessThanOrEqual(160);
    expect(note).not.toMatch(/Goldman|McKinsey|Background/);
  });
});

describe('referral ranking against real LinkedIn result lines (saved search page, November 2026)', () => {
  const at = (company: string) => ({ url: 'https://www.linkedin.com/jobs/view/1/', title: 'Software engineer', company });
  it.each([
    ['Software Engineer at Barclays', 'Barclays', 1, 'peer'],
    ['Senior Software Engineer @ Visa', 'Visa', 1, 'peer'],
    ['SDE II @Amazon', 'Amazon', 1, 'employee'],
    ['Senior Software Engineer at HSBC Technology India', 'HSBC', 1, 'peer'],
    ['Senior Software Engineer @ Nomura | Backend Development, Cloud Technologies', 'Nomura', 1, 'peer'],
    ['HR at BNY', 'BNY', 2, 'recruiter'],
    ['Specialist, People & Talent at Fresh Gravity', 'Fresh Gravity', 2, 'recruiter'],
    ['Executive Director at UBS', 'UBS', 2, 'senior'],
  ])('%s counts as working at %s', (headline, company, degree, kind) => {
    expect(rankReferral({ headline, degree }, at(company))).toMatchObject({ kind });
  });
  it('LinkedIn’s own suggestions for a Barclays job were mostly people elsewhere; only the Barclays person is kept', () => {
    const suggested = [
      'Senior Software Engineer @ Visa',
      'Software Engineer at Barclays',
      'Senior Software Engineer at HSBC Technology India',
      'Founder | CTO',
      'SDE II @Amazon',
      'HR at BNY',
      'Executive Director at UBS',
      'Assistant Manager| MBA (BA)-SCMHRD | Mentor | Ex Aditya Birla Capital',
    ];
    expect(suggested.filter(headline => rankReferral({ headline, degree: 1 }, at('Barclays')))).toEqual(['Software Engineer at Barclays']);
  });
});

describe('referrals with LinkedIn’s Current company filter (checked live on DeHaat, November 2026)', () => {
  const job = {
    url: 'https://www.linkedin.com/jobs/view/4478433477/',
    title: 'Product Management Intern',
    company: 'DeHaat',
    mode: 'referral' as const,
    companyId: '13396287',
  };
  it('filters every search by the company number instead of hoping the name appears in a headline', () => {
    const plan = referralPlan(job);
    expect(plan.find(step => !step.keywords)).toMatchObject({ keywords: '', network: ['F'] });
    const url = new URL(referralSearchUrl(plan[0]!, job.companyId));
    expect(url.searchParams.get('currentCompany')).toBe('["13396287"]');
    expect(url.searchParams.get('keywords')).toContain('recruiter');
    expect(referralPlan({ ...job, mode: 'connections' }).map(step => step.network.join())).toEqual(['F', 'F']);
  });
  it('keeps the person LinkedIn itself suggested, whose headline says "Ex Tata Group" and never "at DeHaat"', () => {
    const nikhil = { headline: 'Sales Manager | MBA @ IMT Ghaziabad | Dehaat | Ex Tata Group | Ex ITC | Ex Blinkit', degree: 2 };
    expect(rankReferral(nikhil, job, true)).toMatchObject({ kind: 'senior' });
  });
  it('ranks real DeHaat results: founder and product people above an unrelated engineer, who is dropped', () => {
    const kind = (headline: string) => rankReferral({ headline, degree: 2 }, job, true)?.kind ?? null;
    expect([
      kind('Co-Founder at DeHaat'),
      kind('Product Manager@Dehaat | IIT Ropar'),
      kind('Product @DeHaat | IIT Delhi'),
      kind('Team Lead at DeHaat'),
      kind('SDE-1 @ DeHaat | Backend Engineer | Python'),
    ]).toEqual(['founder', 'leader', 'peer', 'senior', null]);
    expect(rankReferral({ headline: 'Ex-DeHaat | Product Manager', degree: 2 }, job, true)).toBeNull();
  });
});

describe('location in general outreach searches', () => {
  it('turns a known place into LinkedIn’s Locations filter, including "City, Country" forms', () => {
    expect(geoFor('India')).toBe('102713980');
    expect(geoFor('Pune, Maharashtra, India')).toBe('102713980');
    expect(geoFor('U.K.')).toBe('101165590');
    expect(geoFor('Pune')).toBeUndefined();
    expect(geoFor('Anywhere')).toBeUndefined();
  });
});

describe('referral audit: people who hire under other titles, and people who cannot help', () => {
  const job = {
    url: 'https://www.linkedin.com/jobs/view/1/',
    title: 'Product Management Intern',
    company: 'DeHaat',
    mode: 'referral' as const,
    companyId: '1',
  };
  it.each([
    'HRBP at DeHaat',
    'HR Business Partner',
    'HR',
    'H.R. Executive',
    'Human Resources Generalist',
    'People Partner',
    'People & Culture',
    'People Operations Specialist',
    'Talent Acquisition',
    'TA Specialist',
    'Sourcer',
    'Campus Hiring',
    'University Relations',
    'Early Careers Programme',
    'Staffing Coordinator',
    'Human Capital Associate',
  ])('%s counts as someone who hires', headline =>
    expect(rankReferral({ headline, degree: 3 }, job, true)).toMatchObject({ kind: 'recruiter' }),
  );
  it.each([
    'Product Intern at DeHaat',
    'Management Trainee',
    'Summer Internship | MBA',
    'Product Manager | Open to work',
    'Student at IIT Delhi',
  ])('%s is left out even though they work there', headline => expect(rankReferral({ headline, degree: 1 }, job, true)).toBeNull());
  it('keeps a campus recruiter whose headline mentions interns', () => {
    expect(rankReferral({ headline: 'Campus Recruiter | Intern hiring', degree: 2 }, job, true)).toMatchObject({ kind: 'recruiter' });
  });
  it('searches for recruiters even when the planned titles contain none', () => {
    // The titles come back from a model; nothing guarantees a recruiter is among them, and a recruiter who is
    // never searched for cannot be ranked first however high the band.
    const plan = referralPlan(job, ['Product Manager', 'Senior Product Manager', 'Group Product Manager']);
    expect(plan.some(step => /recruiter/i.test(step.keywords))).toBe(true);
    expect(plan.filter(step => /recruiter/i.test(step.keywords)).map(step => step.page ?? 1)).toEqual([1, 2]);
    // ...and the product hiring team right after them. The planned titles are no longer searched one by one: each
    // people search counts toward LinkedIn's monthly limit (12 Dec 2026).
    expect(plan.map(step => step.label.replace(/ at .*/, ''))).toEqual([
      'recruiters',
      'more recruiters (page 2)',
      'the product hiring team',
      'people you already know',
    ]);
  });
  it('keeps recruiters and the hiring team above everyone else, however well the others are known', () => {
    // The bug this pins: relationship bonuses used to outweigh the tiers, so an accountant who happened to be a
    // 1st-degree school alum scored 320 against a recruiter's 300, and the hiring manager for the role came sixth
    // of seven. Anyone who cannot move an application must stay below anyone who can, whatever the connection.
    const of = (p: { headline: string; degree?: number; alum?: boolean }) => rankReferral(p, job, true)!;
    const decide = [of({ headline: 'Talent Acquisition at Dehaat', degree: 3 }), of({ headline: 'Head of Product at Dehaat', degree: 3 })];
    const bestConnected = [
      of({ headline: 'Accountant at Dehaat', degree: 1, alum: true }),
      of({ headline: 'Software Engineer at Dehaat', degree: 1, alum: true }),
    ];
    expect(decide.map(v => v.kind)).toEqual(['recruiter', 'leader']);
    expect(Math.min(...decide.map(v => v.score))).toBeGreaterThan(Math.max(...bestConnected.map(v => v.score)));
  });
  it('still lets the connection decide between two people who can both move the application', () => {
    const cold = rankReferral({ headline: 'Technical Recruiter at Dehaat', degree: 3 }, job, true)!;
    const known = rankReferral({ headline: 'Technical Recruiter at Dehaat', degree: 1 }, job, true)!;
    const alumManager = rankReferral({ headline: 'Head of Product at Dehaat', degree: 3, alum: true }, job, true)!;
    expect(known.score).toBeGreaterThan(cold.score);
    // A hiring manager from your own school beats a recruiter you have no route to: the top group is one band.
    expect(alumManager.score).toBeGreaterThan(cold.score);
  });
  it('puts a school alum ahead of an otherwise equal person and says why', () => {
    const plain = rankReferral({ headline: 'Sales Manager | Dehaat', degree: 2 }, job, true)!,
      alum = rankReferral({ headline: 'Sales Manager | Dehaat', degree: 2, alum: true }, job, true)!;
    expect(alum.score).toBeGreaterThan(plain.score);
    expect(alum.reason).toContain('from your school');
  });
  it('searches for HR and HRBP as well as recruiters, looks at a second page of them, and does not repeat a search when the job has no clear function', () => {
    const plan = referralPlan(job);
    expect(plan[0]!.keywords).toMatch(/HRBP/);
    expect(plan[0]!.keywords).toMatch(/"HR business partner"/);
    // Not "HR" alone: it matched payroll and HR operations people, who do not hire.
    expect(plan[0]!.keywords).not.toMatch(/\bHR\b(?! business)/);
    expect(plan[1]).toMatchObject({ page: 2 });
    const vague = referralPlan({ ...job, title: 'Associate' });
    expect(new Set(vague.map(step => `${step.keywords}|${step.page ?? 1}|${step.network.join()}`)).size).toBe(vague.length);
  });
});

describe('school alumni and LinkedIn’s own suggestions', () => {
  const gp = {
    url: 'https://www.linkedin.com/jobs/view/4491315252/',
    title: 'Product Management Intern – AI & Analytics',
    company: 'G-P',
    location: '',
    mode: 'referral' as const,
    companyId: '1',
    size: 'large' as const,
  };
  it('keeps the school alum LinkedIn suggests on the job page and ranks her above HR strangers', () => {
    // Live case, 22 Nov 2026: "Hema Vanapalli • 3rd / Product Leader / School alum from IMT Ghaziabad", no company in the headline.
    const hema = rankReferral({ headline: 'Product Leader', degree: 3, alum: true }, gp, true);
    const hrbp = rankReferral({ headline: 'HR Business Partner | HR Operations | HRIS', degree: 2 }, gp, true);
    expect(hema).not.toBeNull();
    expect(hema!.reason).toMatch(/from your school/);
    expect(hema!.score).toBeGreaterThan(hrbp!.score);
    // Without the school tie she is still on the product team's leadership, but no longer ahead of the HR partner.
    expect(rankReferral({ headline: 'Product Leader', degree: 3 }, gp, true)!.score).toBeLessThan(hrbp!.score);
  });
  it('does not count HR operations, payroll or HR analytics as people who hire', () => {
    expect(rankReferral({ headline: 'Data Analyst | SQL · Power BI | HR & Operations Analytics', degree: 2 }, gp, true)).toBeNull();
    expect(rankReferral({ headline: 'HR Operations Professional | Onboarding', degree: 2 }, gp, true)).toBeNull();
    expect(rankReferral({ headline: 'Global HR Operations Lead | EMEA', degree: 2 }, gp, true)).toMatchObject({ kind: 'senior' });
    expect(rankReferral({ headline: 'Senior Human Resource Operations | HR Business Partner', degree: 2 }, gp, true)).toMatchObject({
      kind: 'recruiter',
    });
  });
  it('reads the schools from the Education section and searches alumni right after the people who decide', () => {
    const schools = schoolsOf(
      'Education Institute of Management Technology, Ghaziabad Post Graduate Diploma in Management - PGDM 2024 - 2026 Delhi University Bachelor of Commerce 2019 - 2022',
    );
    expect(schools).toEqual(['Institute of Management Technology', 'Delhi University']);
    const plan = referralPlan(gp, ['recruiter', 'talent acquisition'], schools);
    const at = plan.findIndex(step => step.alum);
    expect(plan.slice(0, at).map(step => step.label.replace(/ at .*/, ''))).toEqual([
      'recruiters',
      'more recruiters (page 2)',
      'the product hiring team',
      'people you already know',
    ]);
    expect(plan[at]).toMatchObject({ keywords: '"Institute of Management Technology"', network: ['S', 'O'], alum: true });
    // One school: each search counts toward LinkedIn's monthly limit.
    expect(plan.filter(step => step.alum)).toHaveLength(1);
  });
});
