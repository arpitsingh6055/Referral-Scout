/*
 * Messages for a LinkedIn hiring post: the DM, the email, and the comment.
 *
 * The person reading these wrote the post themselves and will get dozens of replies, most of them identical. What
 * gets an answer is short, says exactly what you want, gives one line of who you are, and makes the next step easy.
 * What the old opener did instead: quoted the poster's own boilerplate back at them ("The We're looking for
 * detail-oriented... part is what caught my eye"), pasted a raw LinkedIn headline into a sentence, and used the same
 * two-line DM as the body of a job-application email with no sign-off. Each builder below fixes one of those.
 *
 * Deterministic on purpose: this is the first thing a poster sees, and it should not depend on an AI call working.
 */
import { firstNameOf, selfIntro } from './outreach-voice';
import { humanizeCompanyName } from './referral';

export interface HiringPostFacts {
  role: string;
  company: string;
  channel: string;
}

export interface Sender {
  /** Full name, used to sign an email. */
  name: string;
  /** LinkedIn headline, turned into a spoken intro by `selfIntro`. */
  headline?: string;
  /** True only when the candidate actually has a CV stored and ready to attach. */
  hasCv?: boolean;
}

/** "the ML / AI Tech Intern role at QuickHyre" / "the role" — the noun phrase every message hangs off. */
function rolePhrase(post: Pick<HiringPostFacts, 'role' | 'company'>): string {
  const company = humanizeCompanyName(post.company);
  if (post.role && company) return `the ${post.role} role at ${company}`;
  if (post.role) return `the ${post.role} role`;
  if (company) return `the opening at ${company}`;
  return 'the role';
}

/**
 * One plain line about the sender, at most two short facts: "A bit about me: PGDM at IMT Ghaziabad, ex-Oracle."
 * Class years, "(formerly …)" asides and a third fact made the old line read like a pasted headline.
 */
const background = (sender: Sender): string => {
  const intro = selfIntro(sender.headline, 9)
    .split(', ')
    .map(part =>
      part
        .replace(/\s*\([^)]*\)/g, '')
        .replace(/\s*[’'‘]\d{2}\b|\s*\b20\d{2}\b/g, '')
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 2)
    .join(', ');
  return intro ? ` A bit about me: ${intro}.` : '';
};

/** DM to the poster. Ends on a question with an obvious yes, because that is what gets a reply. */
export function hiringPostDm(authorName: string, post: HiringPostFacts, sender: Sender): string {
  const hi = `Hi ${firstNameOf(authorName) || 'there'},`;
  const what = post.role || post.company ? rolePhrase(post) : 'the role you posted';
  if (post.channel === 'link') {
    return `${hi} I'm applying for ${what} through the link in your post.${background(sender)} If it helps, I can send my CV here too.`;
  }
  return `${hi} I'd like to be considered for ${what}.${background(sender)} Could I send you my CV?`;
}

/** Subject line a recruiter can file by: role first, then who it is from. */
export function hiringPostEmailSubject(post: Pick<HiringPostFacts, 'role' | 'company'>, sender: Pick<Sender, 'name'>): string {
  const role = post.role || 'Open role';
  const company = humanizeCompanyName(post.company);
  const at = company ? ` at ${company}` : '';
  return `Application: ${role}${at}${sender.name ? ` - ${sender.name}` : ''}`;
}

/**
 * Email body for "send your CV to ..." posts. Only asserts "My CV is attached." when `sender.hasCv === true`.
 */
export function hiringPostEmailBody(authorName: string, post: HiringPostFacts, sender: Sender): string {
  const intro = selfIntro(sender.headline);
  const attachmentClause = sender.hasCv ? ' My CV is attached.' : ' Happy to share my CV on request.';
  return [
    `Hi ${firstNameOf(authorName) || 'there'},`,
    '',
    `I saw your LinkedIn post and I'd like to apply for ${rolePhrase(post)}.${attachmentClause}`,
    ...(intro ? ['', `Quick background: ${intro}.`] : []),
    '',
    'Happy to do a short call or a sample task if that helps you screen.',
    '',
    'Thanks,',
    sender.name || '',
  ]
    .join('\n')
    .trim();
}

/** Comment for posts that ask candidates to comment. Short, because it is public and sits among fifty others. */
export function hiringPostComment(post: HiringPostFacts, sender: Sender): string {
  const what = post.role ? `the ${post.role} role` : 'this';
  const intro = selfIntro(sender.headline, 10);
  return `Interested in ${what}.${intro ? ` ${intro.charAt(0).toUpperCase()}${intro.slice(1)}.` : ''} Sending you a DM.`;
}

/** Pitches saved by the old generator. They are regenerated on display rather than shown again. */
export function isLegacyHiringPitch(text: string): boolean {
  return /part is what caught my eye|^Hi [^,]+, saw your post about .*Happy to send my CV if useful\.$/s.test(text.trim());
}
