import { expect, it, describe } from 'vitest';
import { matchSpecializations, SPECIALIZATIONS } from '../src/shared/specializations';
import { suggestSpecializationsFromProfile } from '../src/shared/seeker';

const ALL = SPECIALIZATIONS.map(s => s.id);

describe('matchSpecializations', () => {
  it('returns nothing when no qualification is selected', () => {
    expect(matchSpecializations('Preferred: MBA or PGDM in Marketing', [])).toEqual([]);
  });

  it('flags MBA / PGDM from the description', () => {
    expect(matchSpecializations('Preferred qualification: MBA or PGDM in Marketing', ['mba'])).toEqual(['MBA/PGDM']);
    expect(matchSpecializations('An M.B.A. is a plus', ['mba'])).toEqual(['MBA/PGDM']);
  });

  it('flags B.Tech CS/IT from branch names, and only the groups selected', () => {
    expect(matchSpecializations('B.Tech in Computer Science or Information Technology', ['btech-cs'])).toEqual(['B.Tech CS/IT']);
    // A plain B.Tech also satisfies the "any branch" group, so selecting both returns both, in list order.
    expect(matchSpecializations('B.Tech in Computer Science', ['btech-cs', 'btech-other'])).toEqual(['B.Tech CS/IT', 'B.Tech/B.E.']);
  });

  it('does not treat the ordinary word "be" as a B.E. degree', () => {
    expect(matchSpecializations('You will be responsible for the roadmap.', ['btech-other'])).toEqual([]);
    expect(matchSpecializations('B.E. in Mechanical Engineering required', ['btech-other'])).toEqual(['B.Tech/B.E.']);
  });

  it('does not treat the ordinary word "me" as an M.E. / M.Tech degree', () => {
    expect(matchSpecializations('Please contact me for more details', ['mtech'])).toEqual([]);
    expect(matchSpecializations('M.Tech in VLSI preferred', ['mtech'])).toEqual(['M.Tech/M.E.']);
  });

  it('flags commerce qualifications by full name regardless of cue', () => {
    expect(matchSpecializations('Qualified Chartered Accountant (CA) required', ['commerce'])).toEqual(['CA/CS/CMA']);
    expect(matchSpecializations('B.Com or M.Com graduates welcome', ['commerce'])).toEqual(['CA/CS/CMA']);
  });

  it('only accepts the ambiguous "CA" abbreviation inside a qualification context', () => {
    // "CA" as a place, no qualification wording -> not a match
    expect(matchSpecializations('Our office is in CA. Great team culture.', ['commerce'])).toEqual([]);
    // "CA" with qualification wording -> a match
    expect(matchSpecializations('Pursuing CA Inter, final year', ['commerce'])).toEqual(['CA/CS/CMA']);
  });

  it('only accepts "CPA" for finance when it reads like a qualification, not the marketing metric', () => {
    expect(matchSpecializations('Optimise CPA and ROAS across paid channels', ['finance-cert'])).toEqual([]);
    expect(matchSpecializations('CPA or CFA qualification preferred', ['finance-cert'])).toEqual(['CFA/FRM/CPA']);
  });

  it('returns matches in a stable order across groups', () => {
    const text = 'MBA preferred; CFA a plus; B.Tech Computer Science background welcome';
    expect(matchSpecializations(text, ALL)).toEqual(['MBA/PGDM', 'B.Tech CS/IT', 'B.Tech/B.E.', 'CFA/FRM/CPA']);
  });
});

describe('pre-ticking the qualification that matters now, not every one ever held', () => {
  const profile = (headline: string, education: string, cvText = '') => ({ headline, sections: { education }, cvText });

  it('a PGDM student who studied engineering first is pre-ticked as management only', () => {
    // The reported case: both were ticked, so engineering roles were pushed up a product-and-strategy search.
    const picked = suggestSpecializationsFromProfile(
      profile(
        'PGDM Candidate at IMT | Product Management',
        'IMT Ghaziabad — PGDM, 2025–2027. XYZ University — B.Tech Mechanical, 2019–2023.',
      ),
    );
    expect(picked).toContain('mba');
    expect(picked).not.toContain('btech-other');
    expect(picked).not.toContain('btech-cs');
  });

  it('an M.Tech supersedes the B.Tech beneath it', () => {
    const picked = suggestSpecializationsFromProfile(profile('Engineer', 'M.Tech, 2023. B.Tech Computer Science, 2021.'));
    expect(picked).toContain('mtech');
    expect(picked).not.toContain('btech-cs');
  });

  it('an engineering graduate with no postgraduate degree keeps engineering', () => {
    const picked = suggestSpecializationsFromProfile(profile('Software Engineer', 'B.Tech Computer Science and Engineering, 2022.'));
    expect(picked).toContain('btech-cs');
  });

  it('a professional qualification is kept alongside a later degree, because it is not a stage passed through', () => {
    const picked = suggestSpecializationsFromProfile(
      profile('MBA Finance | CFA Level II', 'MBA Finance, 2026. CFA Level II cleared. B.Com, 2021.'),
    );
    expect(picked).toContain('mba');
    expect(picked).toContain('finance-cert');
  });

  it('the person can still tick anything back on: this only decides the pre-tick', () => {
    // suggest* is advisory; nothing here removes a specialization from the list the Campaign screen offers.
    expect(SPECIALIZATIONS.map(s => s.id)).toContain('btech-other');
  });
});
