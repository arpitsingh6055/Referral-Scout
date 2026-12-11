import { describe, expect, it } from 'vitest';
import { validateOutboundMessage } from '../src/shared/outreach-validator';
import { fill, planFromReply } from '../src/shared/jobsearch';
import { cleanBackground } from '../src/shared/referral';

const words = { firstName: 'Rupesh', myFirstName: 'Arpit', title: "Founder's Office Intern", company: 'Fairplum', jobUrl: '' };
const shape = 'Hi {firstName}, I’m exploring the {title} role at {company}. My background is in {background}. Would love to connect!';

describe('connection note with a line of background', () => {
  it('reads the way the person asked for, and passes the first-message check', () => {
    const note = fill(shape, { ...words, background: 'cross-team execution and AI-enabled workflows' });
    expect(note).toBe(
      "Hi Rupesh, I’m exploring the Founder's Office Intern role at Fairplum. My background is in cross-team execution and AI-enabled workflows. Would love to connect!",
    );
    expect(validateOutboundMessage(note, { surface: 't', maxChars: 200, firstTouch: true })).toMatchObject({ ok: true });
  });
  it('drops the background sentence when there is none, instead of sending a placeholder', () => {
    expect(fill(shape, words)).toBe("Hi Rupesh, I’m exploring the Founder's Office Intern role at Fairplum. Would love to connect!");
  });
  it('still refuses work words outside that one line', () => {
    const r = validateOutboundMessage('Hi Rupesh, I drive cross-team execution at scale. Would love to connect!', {
      surface: 't',
      firstTouch: true,
    });
    expect(r.ok).toBe(false);
  });
  it('keeps the background short and plain', () => {
    expect(cleanBackground('Cross-team execution and AI-enabled workflows.')).toBe('cross-team execution and AI-enabled workflows');
    expect(cleanBackground('My background is in product ops and growth')).toBe('product ops and growth');
    expect(cleanBackground('5 years at Oracle')).toBe('');
    expect(cleanBackground('x'.repeat(90))).toBe('');
  });
  it('takes the background from the search plan ChatGPT writes', () => {
    const plan = planFromReply(
      {
        searchTerms: ['Founders Office Intern'],
        referralTitles: { large: ['Recruiter'], mid: ['Recruiter'], small: ['Founder'] },
        note: shape,
        background: 'cross-team execution and AI-enabled workflows',
      },
      ["Founder's Office Intern"],
    );
    expect(plan.background).toBe('cross-team execution and AI-enabled workflows');
    expect(plan.note).toBe(shape);
  });
});
