/*
 * Feed hiring posts.
 *
 * Precision is the thing being protected here. A false positive puts a button on an ordinary post in someone's
 * own feed and makes the extension feel like spam; a false negative only costs a manual capture. So the
 * rejection cases below matter at least as much as the extraction ones — especially "I just joined" and
 * congratulation posts, which are the two most common shapes in a job seeker's feed and both quote role titles.
 */
import { describe, expect, it } from 'vitest';
import { postText } from '../src/content/hiring-post';
import {
  extractChannel,
  extractDuration,
  extractLocation,
  extractRole,
  extractStipend,
  hiringConfidence,
  isHiringPost,
  parseHiringPost,
  summariseHiringPost,
} from '../src/parsers/hiring-post';
import { hiringPostOpener, hiringPostContext } from '../src/shared/referral';

const YOGA_BAR = `🚀 We're hiring! International Marketing Intern at Yoga Bar

Role: International Marketing Intern
Duration: 3 months
Stipend: ₹15,000/month
Location: Bangalore (Hybrid)

You'll own influencer outreach and brand activation campaigns across our US and UK markets.
Strong writing and a feel for social trends matter more than years of experience.

Interested? DM me to apply 📩`;

const EMAIL_POST = `We are hiring a Backend Engineer (Node.js) for our Pune office.
Experience: 2-4 years. CTC: 12 LPA.
Send your CV to careers@acmetech.in with the subject "Backend".`;

const FORM_POST = `Now hiring: Product Design Intern, 6 months, remote.
Apply here: https://forms.gle/abc123XYZ — applications are open till Friday.`;

const COMMENT_POST = `We're hiring 5 Business Development Associates in Gurgaon.
Comment "interested" below and I'll send the details.`;

describe('detecting a hiring post', () => {
  it('recognises a real feed hiring post and scores it confidently', () => {
    expect(isHiringPost(YOGA_BAR)).toBe(true);
    expect(hiringConfidence(YOGA_BAR)).toBeGreaterThanOrEqual(0.8);
  });

  it.each([
    ['email CTA', EMAIL_POST],
    ['form link', FORM_POST],
    ['comment CTA', COMMENT_POST],
    ['terse', 'We are hiring! Join our team — DM me.'],
  ])('recognises a hiring post with a %s', (_label, text) => {
    expect(isHiringPost(text)).toBe(true);
  });

  it.each([
    [
      'someone announcing their own new job',
      'Thrilled to share that I have joined Stripe as a Product Manager! Excited for what is ahead.',
    ],
    ['a congratulation post', 'Congratulations to Priya on her new role as Marketing Manager at Zomato! Well deserved.'],
    ['a job seeker advertising themselves', 'I am currently seeking a Product Management internship. Open to work — please refer me!'],
    ['a layoff post', 'Sadly our team was affected by layoffs today. Hiring freeze across the org.'],
    ['ordinary commentary', 'Great conversation today about how product managers should think about retention metrics.'],
    ['an empty string', ''],
  ])('refuses %s', (_label, text) => {
    expect(isHiringPost(text)).toBe(false);
    expect(parseHiringPost({ text })).toBeNull();
  });
});

describe('pulling the fields out', () => {
  it('reads the Yoga Bar post the way a human would', () => {
    const post = parseHiringPost({ text: YOGA_BAR })!;
    expect(post).not.toBeNull();
    expect(post.role).toBe('International Marketing Intern');
    expect(post.company).toBe('Yoga Bar');
    expect(post.duration).toBe('3 months');
    expect(post.stipend).toContain('15,000');
    expect(post.location).toContain('Bangalore');
    expect(post.channel).toBe('dm');
    expect(summariseHiringPost(post)).toContain('International Marketing Intern · Yoga Bar · 3 months');
  });

  it('survives emoji and decoration rather than carrying them into the fields', () => {
    const post = parseHiringPost({ text: YOGA_BAR })!;
    for (const value of [post.role, post.company, post.duration, post.location]) expect(value).not.toMatch(/[🚀📩•]/u);
  });

  it('reads the role from a bare sentence with no labels', () => {
    expect(extractRole('We are looking for a Senior Data Analyst to join us.')).toBe('Senior Data Analyst');
    expect(extractRole('Hiring 2 Frontend Engineers for our Bangalore team')).toBe('Frontend Engineers');
  });

  it('reads duration, stipend and location in the shapes Indian posts use', () => {
    expect(extractDuration('Duration: 6 months')).toBe('6 months');
    expect(extractDuration('This is a 3-6 month internship')).toBe('3–6 months');
    expect(extractStipend('Stipend: ₹20,000 per month')).toContain('20,000');
    expect(extractStipend('CTC 12 LPA for the right candidate')).toMatch(/12\s*LPA/i);
    expect(extractLocation('Work mode: Remote')).toMatch(/remote/i);
  });

  it('leaves a field empty rather than inventing one', () => {
    const post = parseHiringPost({ text: 'We are hiring! DM me to apply.' })!;
    expect(post.duration).toBe('');
    expect(post.stipend).toBe('');
    expect(post.location).toBe('');
  });

  it('falls back to the author headline for the company when the post never names one', () => {
    const post = parseHiringPost({ text: 'We are hiring a Content Writer. DM me.', authorHeadline: 'Founder at Brightloom Labs' })!;
    expect(post.company).toBe('Brightloom Labs');
  });
});

describe('working out how to apply', () => {
  it('picks DM when the post asks for one, even though it also carries a link', () => {
    const { channel } = extractChannel('We are hiring. DM me to apply. More about us: https://acme.com');
    expect(channel).toBe('dm');
  });

  it('picks the email channel and the address', () => {
    const { channel, email } = extractChannel(EMAIL_POST);
    expect(channel).toBe('email');
    expect(email).toBe('careers@acmetech.in');
  });

  it('picks the form link over an unrelated URL', () => {
    const { channel, applyUrl } = extractChannel(FORM_POST);
    expect(channel).toBe('link');
    expect(applyUrl).toContain('forms.gle');
  });

  it('picks the comment channel', () => {
    expect(extractChannel(COMMENT_POST).channel).toBe('comment');
  });

  it('says it does not know rather than guessing', () => {
    expect(extractChannel('We are hiring a designer. Exciting times ahead.').channel).toBe('unknown');
  });
});

describe('the pitch', () => {
  it('quotes the post back so the author can tell it was read', () => {
    const post = parseHiringPost({ text: YOGA_BAR })!;
    const opener = hiringPostOpener({
      me: 'Arpit Singh',
      about: 'an MBA student at IMT Ghaziabad focused on product and growth',
      authorFirstName: 'Niyeati',
      post: { role: post.role, company: post.company, highlights: post.highlights, channel: post.channel },
    });
    expect(opener).toMatch(/^Hi Niyeati, saw your post about the International Marketing Intern role at Yoga Bar\./);
    expect(opener).toMatch(/CV/);
    expect(opener.split(/\s+/).length).toBeLessThanOrEqual(70);
  });

  it('still reads properly when the post named no role and no company', () => {
    const opener = hiringPostOpener({
      me: 'Arpit',
      authorFirstName: 'Sam',
      post: { role: '', company: '', highlights: [], channel: 'dm' },
    });
    expect(opener).toContain('the role you posted about');
    expect(opener).not.toContain('undefined');
    expect(opener).not.toMatch(/\bat\s*\./);
  });

  it('gives the AI path the post facts and tells it not to invent any', () => {
    const post = parseHiringPost({ text: EMAIL_POST })!;
    const context = hiringPostContext(post);
    expect(context).toMatch(/never invent/i);
    expect(context).toContain('Backend Engineer');
    expect(context).toMatch(/12 LPA/i);
  });
});

describe('postText', () => {
  /** JSDOM has no innerText, so stand one in: the point under test is the line handling, not layout. */
  const rootWith = (text: string): HTMLElement => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'innerText', { value: text, configurable: true });
    return el;
  };

  it('keeps the line structure the parser reads fields from', () => {
    const text = postText(rootWith("WE'RE HIRING | Data Intern\nRole: Data Intern\nCompany: Acme\nDuration: 6 months"));
    expect(text.split('\n')).toEqual(["WE'RE HIRING | Data Intern", 'Role: Data Intern', 'Company: Acme', 'Duration: 6 months']);
    expect(parseHiringPost({ text, authorName: 'A B' })?.role).toBe('Data Intern');
  });

  it('drops action-bar chrome without touching the post body', () => {
    const text = postText(rootWith('We are hiring a Backend Intern\nDM me to apply\nLike\nComment\nRepost\nSend\n12 comments'));
    expect(text).toBe('We are hiring a Backend Intern\nDM me to apply');
  });

  it('does not strip a body line that merely starts with a chrome word', () => {
    const text = postText(rootWith('We are hiring\nComment your email below\nSend me a DM'));
    expect(text).toContain('Comment your email below');
    expect(text).toContain('Send me a DM');
  });
});
