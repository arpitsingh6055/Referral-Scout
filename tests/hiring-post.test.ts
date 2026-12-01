/*
 * Feed hiring posts.
 *
 * Precision is the thing being protected here. A false positive puts a button on an ordinary post in someone's
 * own feed and makes the extension feel like spam; a false negative only costs a manual capture. So the
 * rejection cases below matter at least as much as the extraction ones — especially "I just joined" and
 * congratulation posts, which are the two most common shapes in a job seeker's feed and both quote role titles.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consider, extractPostParts, mountHiringPostUi, postText } from '../src/content/hiring-post';
import {
  applyEmailMailto,
  assessHiringFit,
  extractChannel,
  extractCompany,
  extractDuration,
  extractLocation,
  extractRole,
  extractStipend,
  extractWarning,
  formatSpotlightSummary,
  hiringConfidence,
  isHiringPost,
  parseHiringPost,
  summariseHiringPost,
  type FeedUserContext,
} from '../src/parsers/hiring-post';
import { hiringPostOpener, hiringPostContext } from '../src/shared/referral';
import { hiringPostComment, hiringPostEmailBody, hiringPostEmailSubject, isLegacyHiringPitch } from '../src/shared/hiring-outreach';
import { emptyNetwork } from '../src/shared/network';
import { newCampaign } from '../src/shared/domain/campaign';
import { emptyProfile } from '../src/shared/domain/profile';
import { jobs as workbenchJobs } from '../src/ui/workbench/screens/jobs';
import type { Ctx } from '../src/ui/workbench/shell';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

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
  it('asks for one clear thing, with the seeker in a few speakable words', () => {
    const post = parseHiringPost({ text: YOGA_BAR })!;
    const opener = hiringPostOpener({
      me: 'Arpit Singh',
      about: "PGDM '28 @ IMT Ghaziabad | Incoming Intern @ TBX (formerly The Boston Consulting Group) | Ex-Accenture",
      authorFirstName: 'Niyeati',
      post: { role: post.role, company: post.company, highlights: post.highlights, channel: post.channel },
    });
    expect(opener).toBe(
      "Hi Niyeati, I'd like to be considered for the International Marketing Intern role at Yoga Bar. Quick background: PGDM '28 at IMT Ghaziabad, incoming intern at TBX, ex-Accenture. Could I send you my CV?",
    );
    // The two failures people hated: the poster's own boilerplate quoted back, and a raw headline in a sentence.
    expect(opener).not.toMatch(/caught my eye|@|\|/);
  });

  it('still reads properly when the post named no role and no company', () => {
    const opener = hiringPostOpener({
      me: 'Arpit',
      authorFirstName: 'Sam',
      post: { role: '', company: '', highlights: [], channel: 'dm' },
    });
    expect(opener).toBe("Hi Sam, I'd like to be considered for the role you posted. Could I send you my CV?");
    expect(opener).not.toContain('undefined');
  });

  it('writes a real email for email posts: subject, CV attached when present, background, sign-off', () => {
    const post = { role: 'Backend Engineer', company: 'Razorpay', channel: 'email' };
    const me = { name: 'Arpit Singh', headline: 'SDE @ Zoho | NIT Trichy', hasCv: true };
    expect(hiringPostEmailSubject(post, me)).toBe('Application: Backend Engineer at Razorpay - Arpit Singh');
    const body = hiringPostEmailBody('Kavya Iyer', post, me);
    expect(body.split('\n')[0]).toBe('Hi Kavya,');
    expect(body).toContain('My CV is attached.');
    expect(body).toContain('Quick background: SDE at Zoho, NIT Trichy.');
    expect(body.trim().endsWith('Thanks,\nArpit Singh')).toBe(true);

    const noCvBody = hiringPostEmailBody('Kavya Iyer', post, { name: 'Arpit Singh', headline: 'SDE @ Zoho | NIT Trichy', hasCv: false });
    expect(noCvBody).not.toContain('My CV is attached.');
    expect(noCvBody).toContain('share my CV on request');
  });

  it('keeps the public comment short', () => {
    const c = hiringPostComment({ role: 'Data Intern', company: '', channel: 'comment' }, { name: 'A', headline: 'B.Tech CSE @ VIT' });
    expect(c).toBe('Interested in the Data Intern role. B.Tech CSE at VIT. Sending you a DM.');
  });

  it('does not report the role as the company', () => {
    const post = parseHiringPost({
      text: "We're hiring for Product Management!\nRole: Product Management\nDM me your CV if interested.",
      authorHeadline: 'Head of Growth at Product Management',
    })!;
    expect(post.role).toBe('Product Management');
    expect(post.company).not.toBe('Product Management');
  });

  it('recognises pitches saved by the old generator so they are replaced, not shown again', () => {
    expect(
      isLegacyHiringPitch('Hi Sam, saw your post about the role. The X part is what caught my eye. Happy to send my CV if useful.'),
    ).toBe(true);
    expect(isLegacyHiringPitch("Hi Sam, I'd like to be considered for the role you posted. Could I send you my CV?")).toBe(false);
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

const ACCENTURE_POST = `The work sits at the exciting intersection of Business Strategy, Process Reinvention and Emerging Technology.
If your experience aligns with either of these areas, please DM me directly with your updated CV, mentioning your area of interest.

IMPORTANT: Do not send a referral request for if you have already applied on the Accenture Careers portal or through anyone for any role or if you are currently in your final year of college

Feel free to share this post with anyone in your network who may be interested.
Happy to review relevant profiles for referral!
#Hiring #Accenture #StrategyAndConsulting #ManagementConsulting #ProcessReinvention`;

describe('company hashtag & author warning extraction', () => {
  it('extracts company from Careers/hashtag cues, DM-with-CV label, and IMPORTANT author rules', () => {
    const post = parseHiringPost({ text: ACCENTURE_POST, authorName: 'Riya Kapoor' })!;
    expect(post).not.toBeNull();
    expect(post.company).toBe('Accenture');
    expect(post.channel).toBe('dm');
    expect(post.applyMethodLabel).toBe('DM with CV');
    expect(post.warning).toMatch(/Do not send a referral request/i);
    expect(extractWarning(ACCENTURE_POST)).toContain('Accenture Careers portal');

    const spot = formatSpotlightSummary(post, 'Riya Kapoor');
    expect(spot.headline).toContain('Accenture');
    expect(spot.actionLabel).toBe('DM with CV');
  });
});

describe('Top Opportunity Spotlight Bar, Indigo Bottom CTA & Saved UI Surfaces', () => {
  function makeFeedCard(options: { long?: boolean; text: string }) {
    const card = document.createElement('article');
    if (options.long) {
      card.getBoundingClientRect = () => ({ height: 620 }) as DOMRect;
    } else {
      card.getBoundingClientRect = () => ({ height: 240 }) as DOMRect;
    }

    const header = document.createElement('div');
    header.className = 'post-header';
    const authorLink = document.createElement('a');
    authorLink.href = 'https://www.linkedin.com/in/riya-kapoor/';
    authorLink.textContent = 'Riya Kapoor';
    const postLink = document.createElement('a');
    postLink.href = 'https://www.linkedin.com/feed/update/urn:li:activity:71234567890/';
    postLink.textContent = '1h';
    const menu = document.createElement('button');
    menu.setAttribute('aria-label', 'Open control menu for post by Riya Kapoor');
    header.append(authorLink, postLink, menu);

    const body = document.createElement('div');
    body.className = 'post-body';
    body.textContent = options.text;

    const footer = document.createElement('div');
    const actionBar = document.createElement('div');
    const likeBtn = document.createElement('button');
    likeBtn.setAttribute('aria-label', 'Like');
    const commentBtn = document.createElement('button');
    commentBtn.setAttribute('aria-label', 'Comment');
    actionBar.append(likeBtn, commentBtn);
    footer.append(actionBar);

    card.append(header, body, footer);
    Object.defineProperty(card, 'innerText', {
      value: options.text,
      configurable: true,
    });
    document.body.append(card);
    return { card, header, body, footer, menu, actionBar };
  }

  it('injects the Top Spotlight Bar right after the author header (above body), deduplicates via WeakSet, and omits bottom mirror on short posts', () => {
    const shortText = "We're hiring a Content Intern at Brightloom! DM me to apply.";
    const { card, header, body, actionBar, menu } = makeFeedCard({ long: false, text: shortText });
    const mounted = consider(menu)!;
    expect(mounted).not.toBeNull();

    // Top spotlight strip sits directly after the author header (before post body), never buried at the bottom only.
    expect(header.nextElementSibling).toBe(mounted.spotlightHost);
    expect(mounted.spotlightHost.nextElementSibling).toBe(body);
    // Closed Shadow DOM prevents third-party page scripts from peeking inside.
    expect(mounted.spotlightHost.shadowRoot).toBeNull();
    // Short post does not duplicate into footer action bar.
    expect(mounted.bottomHost).toBeNull();
    expect(actionBar.querySelector('referral-scout-hiring')).toBeNull();

    const stripText = mounted.spotlightRoot.textContent ?? '';
    expect(stripText).toContain('RS');
    expect(stripText).toContain('Content Intern at Brightloom');
    expect(stripText).toContain('DM to Apply');
    expect(stripText).toContain('Prepare DM & Save →');

    // Re-running consider on the same card must not inject a second bar.
    expect(consider(menu)).toBeNull();
    expect(card.querySelectorAll('referral-scout-spotlight')).toHaveLength(1);
  });

  it('rejects non-hiring research/commentary posts even when author bio says "Hiring for..." and body contains "at least"', () => {
    const card = document.createElement('article');
    const socialRow = document.createElement('div');
    const likeLine = document.createElement('span');
    likeLine.textContent = 'Abhishek Gupta and Avi Shrivastava like this';
    const menu = document.createElement('button');
    menu.setAttribute('aria-label', 'Open control menu for post by Josh Smith');
    socialRow.append(likeLine, menu);

    const authorHeader = document.createElement('div');
    const authorLink = document.createElement('a');
    authorLink.href = 'https://www.linkedin.com/in/josh-smith/';
    authorLink.textContent = 'Josh Smith';
    const bio = document.createElement('div');
    bio.textContent = 'Founder @ Corellia Talent | Hiring for startups and scaleups backed by YC...';
    const ts = document.createElement('span');
    ts.textContent = '6h •';
    authorHeader.append(authorLink, bio, ts);

    const body = document.createElement('div');
    const rawCardText = [
      'Abhishek Gupta and Avi Shrivastava like this',
      'Josh Smith',
      '• 2nd',
      'Founder @ Corellia Talent | Hiring for startups and scaleups backed by YC...',
      'Visit my website',
      '6h •',
      'I traced 823 ICPC World Finals medallists from 1999 to 2025 to see where they work now.',
      'Google employs the most: 64 medallists. But across Google’s whole headcount, that’s 0.19 per thousand staff.',
      'pinely, a trading firm with 138 people, has at least 5. That’s 36 per thousand, nearly 200 times denser.',
      'Who should I do next? IMO? IOI?',
      'Full breakdown in the graphic. Source: ICPC World Finals results and LinkedIn headcounts, Nov 2026.',
      '#ICPC #CompetitiveProgramming #TechRecruiting #FoundingTeam #Startups',
    ].join('\n');
    body.textContent = rawCardText.split('6h •\n')[1]!;

    const actionBar = document.createElement('div');
    const commentBtn = document.createElement('button');
    commentBtn.setAttribute('aria-label', 'Comment');
    actionBar.append(commentBtn);

    card.append(socialRow, authorHeader, body, actionBar);
    Object.defineProperty(card, 'innerText', { value: rawCardText, configurable: true });
    document.body.append(card);

    const parts = extractPostParts(card, 'Josh Smith');
    expect(parts.bodyText).not.toContain('Hiring for startups');
    expect(parts.authorHeadline).toContain('Corellia Talent');
    expect(extractCompany(parts.bodyText)).toBe('');
    expect(parseHiringPost({ text: parts.bodyText, authorHeadline: parts.authorHeadline })).toBeNull();
    expect(consider(menu)).toBeNull();
    expect(card.querySelector('referral-scout-spotlight')).toBeNull();
  });

  it('places Spotlight strictly below social/author header (before body) and personalizes fit, direct links & inline Applied/Remind', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      saved: { type: 'post', url: 'https://www.linkedin.com/feed/update/urn:li:activity:71234567890/' },
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const userContext: FeedUserContext = {
      name: 'Arpit Singh',
      firstName: 'Arpit',
      about: "PGDM '28 @ IMT Ghaziabad · Strategy & AI",
      targetRoles: ['Strategy & Consulting', 'Product Management'],
      skills: ['strategy', 'consulting', 'genai', 'agentic ai'],
      fresherHint: true,
    };

    const card = document.createElement('article');
    card.getBoundingClientRect = () => ({ height: 640 }) as DOMRect;
    const socialRow = document.createElement('div');
    socialRow.textContent = 'Priya likes this';
    const menu = document.createElement('button');
    menu.setAttribute('aria-label', 'Open control menu for post by Riya Kapoor');
    socialRow.append(menu);

    const authorHeader = document.createElement('div');
    const authorLink = document.createElement('a');
    authorLink.href = 'https://www.linkedin.com/in/riya-kapoor/';
    authorLink.textContent = 'Riya Kapoor';
    const ts = document.createElement('span');
    ts.textContent = '2h •';
    authorHeader.append(authorLink, ts);

    const body = document.createElement('div');
    body.setAttribute('data-testid', 'expandable-text-box');
    body.textContent = ACCENTURE_POST;

    const actionBar = document.createElement('div');
    const commentBtn = document.createElement('button');
    commentBtn.setAttribute('aria-label', 'Comment');
    actionBar.append(commentBtn);

    card.append(socialRow, authorHeader, body, actionBar);
    Object.defineProperty(card, 'innerText', {
      value: `Priya likes this\nRiya Kapoor\nManager at Accenture\n2h •\n${ACCENTURE_POST}`,
      configurable: true,
    });
    document.body.append(card);

    const handle = consider(menu, userContext)!;
    expect(handle).not.toBeNull();
    // Crucial: NEVER injected above the author's name under "likes this" — placed right before the body block!
    expect(authorHeader.nextElementSibling).toBe(handle.spotlightHost);
    expect(handle.spotlightHost.nextElementSibling).toBe(body);

    const stripText = handle.spotlightRoot.textContent ?? '';
    expect(stripText).toContain('Strategy & Consulting at Accenture');
    expect(stripText).toContain('Matches consulting');
    expect(stripText).toContain('⚠ Author rule:');
    expect(stripText).toContain('Prepare DM & Save →');

    // Bottom mirror is synchronized for long posts.
    const bottomBtn = handle.bottomRoot!.querySelector<HTMLButtonElement>('button.btn')!;
    bottomBtn.click();

    await vi.waitFor(() => {
      expect(handle.spotlightRoot.querySelector('button.cta')?.textContent).toBe('Hide Pitch');
      expect(bottomBtn.textContent).toContain('Saved & Ready ✓');
    });

    // Personalized pitch uses real user name/about + direct "Message Riya" link + Mark Applied + Remind 3d.
    const pitchValue = handle.spotlightRoot.querySelector<HTMLTextAreaElement>('textarea.draft')!.value;
    expect(pitchValue).toContain('IMT Ghaziabad');
    const directMsgLink = handle.spotlightRoot.querySelector<HTMLAnchorElement>('a.ghost-link')!;
    expect(directMsgLink.textContent).toContain('Message Riya');

    const markAppliedBtn = [...handle.spotlightRoot.querySelectorAll('button')].find(b => b.textContent === 'Mark Applied')!;
    markAppliedBtn.click();
    await vi.waitFor(() => expect(markAppliedBtn.textContent).toBe('Applied ✓'));
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ kind: 'network.remember', action: 'save', status: 'applied' }));
  });

  it('builds 1-click mailto links and flags experience mismatches for fresher candidates', () => {
    const seniorPost = parseHiringPost({
      text: `We're hiring a Senior Product Manager at Razorpay.
Requires 5+ years of experience in B2B fintech.
Send your CV to talent@razorpay.com.`,
    })!;
    const fit = assessHiringFit(seniorPost, 'Requires 5+ years of experience in B2B fintech.', {
      name: 'Arpit',
      firstName: 'Arpit',
      about: 'MBA student',
      targetRoles: ['Product Manager'],
      skills: ['product'],
      fresherHint: true,
    });
    expect(fit.level).toBe('caution');
    expect(fit.experienceWarning).toMatch(/Asks 5\+ yrs/i);

    const uri = applyEmailMailto(seniorPost, 'Hi team, sharing my CV.', {
      name: 'Arpit Singh',
      firstName: 'Arpit',
      about: '',
      targetRoles: [],
      skills: [],
      fresherHint: true,
    });
    expect(uri).toContain('mailto:talent@razorpay.com');
    expect(uri).toContain(encodeURIComponent('Senior Product Manager'));
    expect(uri).toContain(encodeURIComponent('Arpit Singh'));
  });

  it('mounts both Top Spotlight Bar & Indigo Bottom Mirror on long posts, syncs save state, copies pitch, displays warnings, and dismisses cleanly', async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      saved: { type: 'post', url: 'https://www.linkedin.com/feed/update/urn:li:activity:71234567890/' },
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const { card, menu, actionBar } = makeFeedCard({ long: true, text: ACCENTURE_POST });
    const post = parseHiringPost({ text: ACCENTURE_POST, authorName: 'Riya Kapoor' })!;
    const handle = mountHiringPostUi(
      card,
      post,
      {
        author: 'Riya Kapoor',
        permalink: 'https://www.linkedin.com/feed/update/urn:li:activity:71234567890/',
        profile: 'https://www.linkedin.com/in/riya-kapoor/',
      },
      menu,
    );

    expect(handle.bottomHost).not.toBeNull();
    expect(actionBar.contains(handle.bottomHost)).toBe(true);
    expect(handle.spotlightRoot.textContent).toContain('⚠ Author rule:');
    expect(handle.bottomRoot?.textContent).toContain('Prepare DM & Save →');

    // Trigger via the bottom mirror CTA and verify both top & bottom sync cleanly.
    const bottomBtn = handle.bottomRoot!.querySelector<HTMLButtonElement>('button.btn')!;
    bottomBtn.click();

    await vi.waitFor(() => {
      expect(handle.spotlightRoot.querySelector('button.cta')?.textContent).toBe('Hide Pitch');
      expect(bottomBtn.textContent).toContain('Saved & Ready ✓');
    });

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'network.remember',
        action: 'save',
        item: expect.objectContaining({
          type: 'post',
          company: 'Accenture',
          applyMethodLabel: 'DM with CV',
          warning: expect.stringMatching(/Do not send a referral request/i),
        }),
      }),
    );
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(handle.spotlightRoot.querySelector('.drawer.is-open')).not.toBeNull();

    // Dismiss removes both top Spotlight Bar and bottom mirror.
    handle.spotlightRoot.querySelector<HTMLButtonElement>('button.dismiss')!.click();
    expect(document.contains(handle.spotlightHost)).toBe(false);
    expect(document.contains(handle.bottomHost!)).toBe(false);
  });

  it('opens the draft the instant the button is pressed, before the save comes back', async () => {
    let finishSave: (v: unknown) => void = () => undefined;
    const sendMessage = vi.fn().mockReturnValue(new Promise(resolve => (finishSave = resolve)));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const { card, menu } = makeFeedCard({ long: false, text: ACCENTURE_POST });
    const post = parseHiringPost({ text: ACCENTURE_POST, authorName: 'Riya Kapoor' })!;
    const handle = mountHiringPostUi(
      card,
      post,
      { author: 'Riya Kapoor', permalink: 'https://www.linkedin.com/feed/update/urn:li:activity:71234567891/', profile: '' },
      menu,
    );
    handle.spotlightRoot.querySelector<HTMLButtonElement>('button.cta')!.click();

    // Save still pending: the draft is already readable, and the copy happened inside the click.
    expect(handle.spotlightRoot.querySelector('.drawer.is-open')).not.toBeNull();
    expect(handle.spotlightRoot.querySelector<HTMLTextAreaElement>('textarea')!.value).toMatch(/^Hi Riya,/);
    expect(handle.spotlightRoot.querySelector('.drawer-status')?.textContent).toMatch(/Saving/);
    expect(writeText).toHaveBeenCalledTimes(1);

    finishSave({ saved: { type: 'post' } });
    await vi.waitFor(() => expect(handle.spotlightRoot.querySelector('button.cta')?.textContent).toBe('Hide Pitch'));
    expect(handle.spotlightRoot.querySelector('.drawer.is-open')).not.toBeNull();
  });

  it('surfaces captured feed hiring posts with warnings and 1-click pitch copy in Side Panel Saved tab and Workbench Jobs screen', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const savedPost = {
      type: 'post' as const,
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:71234567890/',
      title: 'Strategy & Consulting',
      subtitle: 'Strategy & Consulting · Accenture',
      company: 'Accenture',
      author: 'Riya Kapoor',
      authorProfile: 'https://www.linkedin.com/in/riya-kapoor/',
      applyChannel: 'dm' as const,
      applyMethodLabel: 'DM with CV',
      warning: 'Do not send a referral request if you have already applied on the Accenture Careers portal.',
      pitch: 'Hi Riya, saw your post about Strategy & Consulting at Accenture. Happy to DM my updated CV.',
      note: 'Riya Kapoor',
      savedAt: 1_760_000_000_000,
    };

    vi.stubGlobal('chrome', {
      runtime: { sendMessage: vi.fn() },
      tabs: { onActivated: { addListener: vi.fn() }, onUpdated: { addListener: vi.fn() } },
    });
    document.body.innerHTML = '<div id="app"></div>';
    const { buildSaved } = await import('../src/ui/jobs');
    const sidepanelEl = buildSaved({ ...emptyNetwork(), saved: [savedPost] });
    expect(sidepanelEl.textContent).toContain('Feed hiring posts (1)');
    expect(sidepanelEl.textContent).toContain('Feed · DM with CV');
    expect(sidepanelEl.textContent).toContain('⚠ Author rule: Do not send a referral request');
    const spCopyBtn = [...sidepanelEl.querySelectorAll('button')].find(b => b.textContent === 'Copy pitch')!;
    spCopyBtn.click();
    expect(writeText).toHaveBeenCalledWith(savedPost.pitch);

    const inform = vi.fn();
    const fakeCtx: Ctx = {
      view: {
        campaign: newCampaign({ name: 'Consulting Search', targetRoles: ['Consulting'], location: 'India' }),
        counts: { total: 0, queued: 0, active: 0, needsYou: 0, uncertain: 0, submitted: 0, failed: 0 },
        inboxCounts: { total: 0, open: 0, high: 0 },
        jobs: [],
        queue: [],
        inbox: [],
        contacts: [],
        events: [],
        receipts: [],
      } as never,
      workspace: {
        profile: emptyProfile(),
        conflicts: [],
        facts: [],
        factSections: [],
        completeness: { complete: 0, total: 1, missing: [] },
        jobs: [],
        feedPosts: [savedPost],
        contacts: [],
        connections: { linkedin: true, ai: false, gmail: false, cv: true },
        surface: 'panel',
        cv: { hasText: true, imported: false },
        usageReporting: false,
        aiReviewStale: false,
        aiReviewMissing: false,
        aiTier: 'free',
        aiBudgetLine: '',
        perContactAllowed: false,
        perContactOn: false,
        outreachAutomatic: false,
        storage: { jobs: 0, applications: 0, contacts: 0, events: 0, facts: 0 },
      },
      openExternal: vi.fn(),
      theme: 'light',
      setTheme: vi.fn(),
      busyAction: '',
      go: vi.fn(),
      run: vi.fn().mockResolvedValue(undefined),
      runNetwork: vi.fn().mockResolvedValue(undefined),
      refresh: vi.fn().mockResolvedValue(undefined),
      redraw: vi.fn(),
      openPanel: vi.fn(),
      inform,
      fail: vi.fn(),
    };

    const wbEl = workbenchJobs(fakeCtx);
    expect(wbEl.textContent).toContain('Captured Feed Hiring Posts');
    expect(wbEl.textContent).toContain('Accenture');
    expect(wbEl.textContent).toContain('DM with CV');
    expect(wbEl.textContent).toContain('Author rule: Do not send a referral request');
    const wbCopyBtn = [...wbEl.querySelectorAll('button')].find(b => b.textContent === 'Copy pitch')!;
    wbCopyBtn.click();
    await vi.waitFor(() => expect(inform).toHaveBeenCalledWith('Pitch copied for Strategy & Consulting.'));
  });
});
