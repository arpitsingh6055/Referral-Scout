import { networkProfileSchema, profileUrl, type NetworkProfile } from '../shared/network';

/*
 * LinkedIn page readers.
 *
 * LinkedIn's current pages (checked live, November 2026) use generated class names
 * such as "i87k8o" that change between releases, so nothing here depends on a class.
 * Everything is found by meaning instead: roles, aria-labels, link targets, visible
 * text, and LinkedIn's own `componentkey` markers where they exist.
 */

export const textOf = (node: Element | null | undefined): string =>
  ((node instanceof HTMLElement ? node.innerText || node.textContent : node?.textContent) ?? '').replace(/\s+/g, ' ').trim();

const mainOf = (doc: ParentNode): Element | null => doc.querySelector('main, [role="main"]');
const DEGREE = /^[·•]?\s*(1st|2nd|3rd)\+?$/i;
const SEPARATOR = /^[·•|]$/;
const PRONOUNS = /^\(?(?:he|she|they|ze|xe)\s*\/\s*[a-z/ ]+\)?$/i;

/** The card at the top of a profile: name, headline, location and the Connect / Message / More controls. */
export function profileHeader(doc: ParentNode): HTMLElement | null {
  const keyed = [...doc.querySelectorAll<HTMLElement>('[componentkey$="Topcard"]')];
  if (keyed.length === 1) return keyed[0]!;
  // Fallback when the marker is renamed: the smallest block around the name that also holds "Contact info".
  const name = mainOf(doc)?.querySelector('h1, h2');
  for (let node = name?.parentElement; node && !node.matches('main, [role="main"], body'); node = node.parentElement) {
    if (node.querySelector('a[href*="/overlay/contact-info"]')) return node;
  }
  return null;
}

/** True only on the signed-in person's own profile, which is the only one with an "Edit intro" link. */
export function ownProfileEditLink(doc: ParentNode, expected: string, usable: (e: Element) => boolean = () => true): boolean {
  for (const a of doc.querySelectorAll<HTMLAnchorElement>('a[href*="/edit/intro"]')) {
    const url = profileUrl((a.getAttribute('href') ?? '').replace(/\/edit\/intro\/?(?:\?.*)?$/, '/'));
    if (usable(a) && url === expected) return true;
  }
  return false;
}

export interface TopCardFacts {
  name: string;
  headline: string;
  location: string;
  degree?: number;
  company?: string;
}

/** Reads the top card as ordered lines: [degree] headline, location, "Contact info", company, school, ... */
/** `usable` must be a visibility test on the live page: LinkedIn keeps hidden lines in the card, such as a "· 1st" that only shows once you are connected. */
export function topCardFacts(top: ParentNode, usable: (e: Element) => boolean = () => true): TopCardFacts {
  const name = textOf(top.querySelector('h1, h2'));
  const lines = [...top.querySelectorAll('p')].filter(usable).map(textOf).filter(Boolean);
  const degreeLine = lines.find(l => DEGREE.test(l));
  const degree = degreeLine ? Number(DEGREE.exec(degreeLine)![1]![0]) : undefined;
  const body = lines.filter(l => !DEGREE.test(l) && !SEPARATOR.test(l) && l !== name && !PRONOUNS.test(l));
  const contact = body.findIndex(l => /^contact info$/i.test(l));
  const before = contact >= 0 ? body.slice(0, contact) : body.slice(0, 2);
  const after = contact >= 0 ? body.slice(contact + 1) : [];
  const headline = before[0] ?? '';
  const location = before.length > 1 ? before[before.length - 1]! : '';
  const company = after.find(l => !/^\d[\d,+]*$/.test(l) && !/connections?$|followers?$|mutual connection/i.test(l));
  return { name, headline, location, ...(degree ? { degree } : {}), ...(company ? { company } : {}) };
}

const SECTION = /^(about|experience|education|skills|projects|licenses|certifications|volunteering|honors|languages|publications)/i;

/** The profile photo in the top card: LinkedIn serves it from media.licdn.com as a "profile-displayphoto" image. */
export function photoOf(top: ParentNode): string | undefined {
  const imgs = [...top.querySelectorAll('img')] as HTMLImageElement[];
  const img =
    imgs.find(i => /profile-displayphoto/.test(i.src)) ??
    imgs.find(i => /media\.licdn\.com\/dms\/image/.test(i.src) && !/background|banner/i.test(i.className + i.alt));
  const src = img?.src ?? '';
  return /^https:\/\/media\.licdn\.com\//.test(src) ? src.slice(0, 1500) : undefined;
}
export function readNetworkProfile(doc: ParentNode, url: string, usable: (e: Element) => boolean = () => true): NetworkProfile {
  const canonical = profileUrl(url);
  if (!canonical) throw new Error('Open a LinkedIn personal profile.');
  const main = mainOf(doc);
  if (!main) throw new Error('LinkedIn has not loaded the profile yet.');
  const top = profileHeader(doc);
  if (!top) throw new Error('Could not find the top of this profile. LinkedIn may have changed its layout.');
  const facts = topCardFacts(top, usable);
  if (!facts.name) throw new Error('Could not read the name on this profile.');
  if (!facts.headline) throw new Error('Could not read the profile headline. Refresh LinkedIn and try again.');
  // Each profile section is the text between one heading and the next.
  const heads = [...main.querySelectorAll('h2')];
  const sections: Record<string, string> = {};
  heads.forEach((heading, i) => {
    const title = textOf(heading);
    if (!SECTION.test(title)) return;
    const range = heading.ownerDocument.createRange();
    range.setStartAfter(heading);
    const next = heads[i + 1];
    if (next) range.setEndBefore(next);
    else range.setEnd(main, main.childNodes.length);
    sections[title.toLowerCase()] = (range.cloneContents().textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 6000);
  });
  const rawText = [
    `${facts.name}\n${facts.headline}\n${facts.location}`,
    ...Object.entries(sections).map(([k, v]) => `${k.toUpperCase()}\n${v}`),
  ].join('\n\n');
  return networkProfileSchema.parse({
    name: facts.name.slice(0, 150),
    url: canonical,
    headline: facts.headline.slice(0, 500),
    location: facts.location.slice(0, 200),
    about: (sections['about'] ?? '').slice(0, 3000),
    rawText,
    ...(facts.degree ? { degree: facts.degree } : {}),
    ...(facts.company ? { current: facts.company } : {}),
    ...(photoOf(top) ? { photo: photoOf(top) } : {}),
  });
}

/** One result in People search. Each is a list item whose first profile link is the person; later links are mutual connections. */
export function networkPeople(doc: ParentNode): NetworkProfile[] {
  const main = mainOf(doc) ?? doc;
  const seen = new Set<string>();
  return [...main.querySelectorAll('[role="listitem"]')].flatMap(item => {
    const url = profileUrl(item.querySelector<HTMLAnchorElement>('a[href*="/in/"]')?.getAttribute('href') ?? '');
    if (!url || seen.has(url)) return [];
    const lines = [...item.querySelectorAll('p')].map(textOf).filter(Boolean);
    const lead = /^(.*?)\s*[•·]\s*(1st|2nd|3rd)\+?/i.exec(lines[0] ?? '');
    const name = (lead ? lead[1]! : (lines[0] ?? '')).trim();
    const rest = lines.slice(1).filter(l => !DEGREE.test(l));
    const isMeta = (l: string | undefined) => !l || /^(current|past|summary|skills):/i.test(l) || /mutual connection|followers?$/i.test(l);
    const headline = isMeta(rest[0]) ? '' : rest[0]!;
    const location = isMeta(rest[1]) ? '' : rest[1]!;
    const current = /^current:\s*(.+)$/i.exec(lines.find(l => /^current:/i.test(l)) ?? '')?.[1];
    const parsed = networkProfileSchema.safeParse({
      name: name.slice(0, 150),
      url,
      headline: headline.slice(0, 500),
      location: location.slice(0, 200),
      about: '',
      ...(lead ? { degree: Number(lead[2]![0]) } : {}),
      ...(current ? { current: current.slice(0, 300) } : {}),
    });
    if (!parsed.success || !parsed.data.headline) return [];
    seen.add(url);
    return [parsed.data];
  });
}
/** Profile addresses on "My Network > Connections", newest first. One page shows everyone who accepted recently. */
export function recentConnections(doc: ParentNode): string[] {
  const main = mainOf(doc) ?? doc,
    found = new Set<string>();
  for (const a of main.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')) {
    const url = profileUrl(a.getAttribute('href') ?? '');
    if (url) found.add(url);
  }
  return [...found];
}
/**
 * LinkedIn's messaging id for each connection, read from the connections page (checked live, 12 November 2026): every
 * row has the person's profile link and a Message link to /messaging/compose/?…&recipient=<id>. The id is what
 * LinkedIn messaging shows instead of the profile address, so this pairs the two exactly.
 */
export function connectionIds(doc: ParentNode): Record<string, string> {
  const main = mainOf(doc) ?? doc,
    out: Record<string, string> = {};
  for (const a of main.querySelectorAll<HTMLAnchorElement>('a[href*="/messaging/compose/"]')) {
    const href = a.getAttribute('href') ?? '',
      id = /[?&]recipient=([\w-]+)/.exec(href)?.[1] ?? /fsd_profile(?:%3A|:)([\w-]+)/.exec(href)?.[1];
    if (!id) continue;
    // The row is the nearest ancestor that holds exactly one person's profile link.
    for (let row = a.parentElement, depth = 0; row && depth < 10; row = row.parentElement, depth++) {
      const urls = new Set(
        [...row.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')].map(l => profileUrl(l.getAttribute('href') ?? '')).filter(Boolean),
      );
      if (urls.size > 1) break;
      if (urls.size === 1) {
        out[[...urls][0]!] = id;
        break;
      }
    }
  }
  return out;
}
export interface InboxRow {
  name: string;
  mine: boolean;
}
/**
 * The conversation list in LinkedIn messaging (checked live, 12 November 2026, on an account with three conversations):
 * one list item per conversation, the other person's name exactly as on their profile (including any "(She/Her)" or
 * credential they added), and a snippet that starts with "You:" when the latest message is your own.
 * Group chats ("… and 2 others") and LinkedIn's own sponsored messages are left out: neither is one person's reply.
 */
export function inboxRows(doc: ParentNode): InboxRow[] {
  const rows: InboxRow[] = [];
  for (const li of doc.querySelectorAll('li.msg-conversation-listitem')) {
    const name = textOf(li.querySelector('.msg-conversation-listitem__participant-names'));
    if (
      !name ||
      / and \d+ others?$/i.test(name) ||
      /\bsponsored\b|linkedin offer/i.test(textOf(li.querySelector('.msg-conversation-card__pill')))
    )
      continue;
    rows.push({ name: name.slice(0, 200), mine: /^you:/i.test(textOf(li.querySelector('.msg-conversation-card__message-snippet'))) });
  }
  return rows.slice(0, 60);
}
export const CLOSED_JOB_RE = /(?:not currently|no longer)\s+accepting\s+applications/i;

/**
 * What LinkedIn's own card says about a job beyond its title, company and location.
 *
 * These lines sit in the card already and were being read and thrown away: `jobRows` took the first three lines
 * and scanned the rest only for "N connections work here". Measured over a live results page (December 2026),
 * 25 cards carried 11 connection or alumni notes, 11 "Viewed", 9 "Easy Apply", 8 posting ages, 4 "Actively
 * reviewing applicants", 4 "Be an early applicant" and 2 "Applied" — against a ranking pass that can only score
 * a job once its description has been read. They answer the questions a person actually asks of a listing: have
 * I dealt with this already, is anyone reading applications, and is it still open.
 */
export interface CardSignals {
  /** Already applied through LinkedIn. Showing this as a fresh opportunity wastes the person's attention. */
  applied?: boolean;
  /** Already opened on LinkedIn, so it is not new to them even if it is new to the extension. */
  viewed?: boolean;
  saved?: boolean;
  /** Applies without leaving LinkedIn. */
  easyApply?: boolean;
  /** LinkedIn says the poster is reading applications — the clearest sign the listing is not abandoned. */
  activelyReviewing?: boolean;
  earlyApplicant?: boolean;
  verified?: boolean;
  /** How old the posting was when the card was read, in milliseconds. Absent when the card did not say. */
  postedAgeMs?: number;
}

export interface JobRow {
  id: string;
  title: string;
  company: string;
  location: string;
  insight: string;
  promoted?: boolean;
  signals?: CardSignals;
}

const AGE_UNIT: Record<string, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
};

/** "3 days ago" -> 259200000. LinkedIn writes relative ages only, so this is an age and never a date. */
export function cardAgeMs(text: string): number | undefined {
  if (/today|just now/i.test(text)) return 0;
  if (/yesterday/i.test(text)) return AGE_UNIT.day;
  const m = /(\d+)\s+(minute|hour|day|week|month|year)s?\s+ago/i.exec(text);
  if (!m) return undefined;
  const unit = AGE_UNIT[m[2]!.toLowerCase()];
  return unit === undefined ? undefined : Number(m[1]) * unit;
}

/** Reads the card's own status lines. `tail` is everything after title, company and location. */
export function cardSignals(tail: string, whole: string): CardSignals {
  const on: CardSignals = {};
  // Word boundaries matter: a title such as "Applied AI Intern" must not read as "you applied".
  if (/(^|\|)\s*Applied\s*($|\||·)/i.test(tail)) on.applied = true;
  if (/(^|\|)\s*Viewed\s*($|\||·)/i.test(tail)) on.viewed = true;
  if (/(^|\|)\s*Saved\s*($|\||·)/i.test(tail)) on.saved = true;
  if (/Easy Apply/i.test(tail)) on.easyApply = true;
  if (/Actively reviewing/i.test(tail)) on.activelyReviewing = true;
  if (/early applicant/i.test(tail)) on.earlyApplicant = true;
  if (/Verified job/i.test(whole)) on.verified = true;
  const age = cardAgeMs(whole);
  if (age !== undefined) on.postedAgeMs = age;
  return on;
}
/**
 * Rows of the LinkedIn job search list (checked live, November 2026). A row is not a link: it is found by its
 * "Dismiss <title> job" button, its number is in the `job-card-component-ref-<id>` marker, and its lines read
 * title, company, location, then a hint such as "3 connections work here" or "2 school alumni work here".
 */
export function jobRows(doc: ParentNode): JobRow[] {
  const rows: JobRow[] = [],
    seen = new Set<string>();
  for (const marker of doc.querySelectorAll('[componentkey^="job-card-component-ref-"]')) {
    const id = /(\d{6,})$/.exec(marker.getAttribute('componentkey') ?? '')?.[1];
    if (!id || seen.has(id)) continue;
    let row: Element = marker;
    for (let i = 0; i < 6 && !row.querySelector('button[aria-label^="Dismiss"]') && row.parentElement; i++) row = row.parentElement;
    if (CLOSED_JOB_RE.test(textOf(row))) continue;
    const dismiss = row.querySelector('button[aria-label^="Dismiss"]')?.getAttribute('aria-label') ?? '';
    const lines = [...row.querySelectorAll('p')].map(textOf).filter(Boolean);
    const title = (/^Dismiss (.+) job$/i.exec(dismiss)?.[1] ?? lines[0] ?? '').replace(/\s*\(Verified job\)\s*$/i, '').trim();
    const company = lines[1] ?? '',
      location = lines[2] ?? '';
    if (!title || !company) continue;
    const insight = lines.slice(3).find(l => /work here|alumni|connection/i.test(l)) ?? '';
    const signals = cardSignals(lines.slice(3).join(' | '), lines.join(' | '));
    // LinkedIn labels paid adverts with the single word "Promoted" in the card footer.
    const promoted = [...row.querySelectorAll('p, span, li')].some(e => /^promoted$/i.test(textOf(e)));
    seen.add(id);
    rows.push({
      id,
      title: title.slice(0, 200),
      company: company.slice(0, 200),
      location: location.slice(0, 200),
      insight: insight.slice(0, 120),
      ...(promoted ? { promoted } : {}),
      ...(Object.keys(signals).length ? { signals } : {}),
    });
  }
  return rows;
}
/** "Recruiter at LotusFlare" -> "LotusFlare". */
/**
 * Proof that the job detail pane is showing job `id`.
 *
 * LinkedIn no longer keys the description block by job id; it carries a per-render GUID
 * (`componentkey="b238c41d-…"`), so the description cannot be addressed by id any more. These sibling blocks in
 * the same pane are still id-keyed and appear only once the pane has switched, which is what keeps it safe to read
 * a description on the search page: the pane keeps showing the previously selected card until the new one renders,
 * so without this gate job A's description is attributed to job B.
 *
 * Checked against live LinkedIn (December 2026) across several jobs: every one carried JobMatchRef_<id>,
 * JobDetailsPeopleWhoCanHelpSlot_<id> and JobDetails_AboutTheCompany_<id> about 1.2s after the card was clicked.
 */
/**
 * What to click on a job card in LinkedIn's results list so the right-hand pane shows that job.
 *
 * Cards once held a `/jobs/view/<id>` link. Since about December 2026 they hold none: the card is a plain block whose
 * clickable part is an inner `role="button"` element (checked live, 13 Dec 2026). Clicking the block itself does
 * nothing, which silently broke reading descriptions from the list, so every job was opened on its own instead.
 */
export function jobCardClickTarget(marker: HTMLElement): HTMLElement {
  // Checked live (15 Dec 2026): the card itself is now the `role="button"` element carrying the componentkey, and
  // the only real <button> inside it is "Dismiss <title> job". Picking the first button inside the card clicked
  // Dismiss, which hides the job from the person's LinkedIn and never opened its description. So: the card when it
  // is the button; else its job link; else a role="button" block inside it; never a <button> control such as
  // Dismiss or Save.
  if (marker.getAttribute('role') === 'button') return marker;
  const link = marker.querySelector<HTMLElement>('a[href*="/jobs/view/"]');
  if (link) return link;
  const control = (el: Element): boolean =>
    el.tagName === 'BUTTON' || /\b(dismiss|save|hide|not interested|report)\b/i.test(el.getAttribute('aria-label') ?? '');
  const inner = [...marker.querySelectorAll<HTMLElement>('[role="button"]')].find(b => !control(b));
  if (inner) return inner;
  let node: HTMLElement = marker;
  for (let i = 0; i < 6 && node.parentElement; i++) {
    if ((node.getAttribute('role') === 'button' || node.tagName === 'A') && !control(node)) return node;
    node = node.parentElement;
  }
  return marker;
}

export function paneShowsJob(doc: ParentNode, id: string): boolean {
  return !!doc.querySelector(
    `[componentkey="JobDetails_AboutTheCompany_${id}"],[componentkey="JobMatchRef_${id}"],[componentkey="JobDetailsPeopleWhoCanHelpSlot_${id}"]`,
  );
}

/** Visible text keeping line breaks: paragraph structure is what separates requirements from blurb for the ranker. */
const blockText = (node: Element): string =>
  ((node as HTMLElement).innerText ?? node.textContent ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/**
 * The "About the job" body for the job the pane is showing.
 *
 * Found by its own heading, because the block itself no longer carries a stable key: climb from the heading to the
 * nearest ancestor that holds the body, and accept it only while the text still begins at the heading, so the
 * sections below ("About the company", applicant insights) stay out. `usable` keeps a hidden copy left over from a
 * previous render from being read; it defaults to accepting everything so the reader can be tested on a parsed
 * document, where nothing reports itself as laid out.
 */
export function jobDescription(doc: ParentNode, usable: (e: Element) => boolean = () => true): string {
  for (const head of doc.querySelectorAll('h1,h2,h3,h4,div,span,p')) {
    if (!/^about the job$/i.test(textOf(head)) || !usable(head)) continue;
    let node: Element | null = head;
    for (let up = 0; up < 6 && node?.parentElement; up++) {
      node = node.parentElement;
      const text = blockText(node);
      if (text.length > 400 && /^about the job/i.test(text)) return text;
    }
  }
  return '';
}

export function companyFromCurrent(current: string | undefined): string | undefined {
  const match = /\bat\s+(.+?)(?:\s+-\s+.*)?$/i.exec(current ?? '');
  return match?.[1]?.replace(/\.{3}.*$/, '').trim() || undefined;
}

/**
 * LinkedIn's monthly limit on people searches for free accounts ("commercial use limit"). Seen 12 Dec 2026: "You've
 * reached your monthly profile search limit", three results, then rows named "LinkedIn Member" with no profile link.
 */
export const SEARCH_LIMIT =
  /monthly (?:profile )?search limit|commercial use limit|reached the (?:monthly )?limit for (?:profile )?searches/i;
export function searchLimitReached(doc: Document): boolean {
  return SEARCH_LIMIT.test(doc.querySelector('main')?.textContent ?? doc.body?.textContent ?? '');
}
