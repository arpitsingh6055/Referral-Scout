/*
 * The seeker's self-introduction. Every drafted message used to paste the raw LinkedIn headline into a sentence
 * ("I'm PGDM '28 @ IMT Ghaziabad | Incoming Intern @ TBX ..."). These cases are real headline shapes.
 */
import { describe, expect, it } from 'vitest';
import { selfIntro } from '../src/shared/outreach-voice';

describe('selfIntro', () => {
  it.each([
    [
      "PGDM '28 @ IMT Ghaziabad | Incoming Intern @ TBX (formerly The Boston Consulting Group) | Ex-Accenture",
      "PGDM '28 at IMT Ghaziabad, incoming intern at TBX, ex-Accenture",
    ],
    ['Software Engineer at Google | Ex-Amazon | IIT Delhi', 'software engineer at Google, ex-Amazon, IIT Delhi'],
    [
      "Aspiring Product Manager | MBA '26 @ XLRI | Ex-Deloitte (Consulting)",
      "aspiring product manager, MBA '26 at XLRI, ex-Deloitte (Consulting)",
    ],
    ['Data Analyst', 'data analyst'],
  ])('%s', (headline, spoken) => {
    expect(selfIntro(headline)).toBe(spoken);
  });

  it('drops open-to-work, hashtags and marketing taglines rather than repeating them to a stranger', () => {
    expect(selfIntro('Final year B.Tech CSE student at VIT • Open to SDE roles • #opentowork')).toBe(
      'final year B.Tech CSE student at VIT',
    );
    expect(selfIntro('Helping startups scale growth with data-driven marketing | MBA (IIM Indore)')).toBe('MBA (IIM Indore)');
  });

  it('returns nothing usable as an empty string, so callers leave the line out', () => {
    expect(selfIntro('')).toBe('');
    expect(selfIntro(undefined)).toBe('');
    expect(selfIntro('#opentowork | Actively looking')).toBe('');
  });

  it('never leaks the profile-page punctuation', () => {
    expect(selfIntro('PM @ Swiggy | ISB')).not.toMatch(/[@|]/);
  });
});
