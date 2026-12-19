/**
 * The job sites Referral Scout can search besides LinkedIn, and how to talk about them.
 *
 * Everything here is static and shared by the onboarding screen, Settings and the service worker. The rule that
 * shapes all of it: Referral Scout never sees a password. The person signs in on the site itself, in their own
 * browser, exactly as they normally would; Referral Scout only checks whether that browser is already signed in and,
 * if it is, opens the site's ordinary search page in the background work window and reads the results off it.
 *
 * Access is asked for one site at a time, when the person turns that site on, through Chrome's own permission
 * prompt. Nothing is requested at install, and turning a site off gives the access back.
 */

export type JobSiteId =
  'google' | 'internshala' | 'unstop' | 'naukri' | 'foundit' | 'indeed' | 'instahyre' | 'wellfound' | 'cutshort' | 'glassdoor';

export interface JobSite {
  id: JobSiteId;
  name: string;
  /** One line on why someone in India would use it. */
  blurb: string;
  /** Brand-ish accent for the site's monogram. Not a logo: we do not ship other companies' marks. */
  accent: string;
  monogram: string;
  /** Host permissions asked for when the site is turned on. Kept to the hosts the search and job pages live on. */
  origins: string[];
  /** Where the person goes to sign in. Opened in a normal tab of their own window. */
  loginUrl: string;
  /** The site's home page, used to check sign-in when no tab of the site is open. */
  homeUrl: string;
  /** Hostnames that count as "this site" when looking for an open tab or a finished sign-in. */
  hosts: RegExp;
  /** A page that only a signed-in visitor can see; a redirect to a sign-in page means signed out. */
  accountUrl?: string;
  /** True when its search results are only shown to signed-in members. */
  searchNeedsSignIn: boolean;
  /**
   * The site's search is open to everyone and nothing about it depends on an account (Google's job listings,
   * Internshala, Unstop). It is searched as soon as it is turned on; no sign-in is looked for.
   */
  noAccount?: boolean;
  /** What the site carries: some boards list almost no internships, so they are skipped for an internship search. */
  carries?: 'internships' | 'jobs' | 'both';
  /** Honest status of the reader, shown in the UI. */
  maturity: 'stable' | 'beta';
}

export const JOB_SITES: readonly JobSite[] = [
  {
    id: 'google',
    name: 'Google Jobs',
    blurb: 'Google’s job listings: one search covers Naukri, Shine, Indeed, LinkedIn and companies’ own career pages.',
    accent: '#1a73e8',
    monogram: 'G',
    origins: ['https://www.google.com/*'],
    loginUrl: 'https://accounts.google.com/',
    homeUrl: 'https://www.google.com/',
    hosts: /^www\.google\.com$/i,
    searchNeedsSignIn: false,
    noAccount: true,
    carries: 'both',
    maturity: 'stable',
  },
  {
    id: 'internshala',
    name: 'Internshala',
    blurb: 'India’s biggest internship site, with fresher jobs too. Stipend, duration and skills on every listing.',
    accent: '#008bdc',
    monogram: 'IS',
    origins: ['https://internshala.com/*'],
    loginUrl: 'https://internshala.com/login/user',
    homeUrl: 'https://internshala.com/',
    hosts: /(^|\.)internshala\.com$/i,
    searchNeedsSignIn: false,
    noAccount: true,
    carries: 'both',
    maturity: 'stable',
  },
  {
    id: 'unstop',
    name: 'Unstop',
    blurb: 'Internships and graduate jobs from campus-hiring companies, each with an application deadline.',
    accent: '#1c4980',
    monogram: 'U',
    origins: ['https://unstop.com/*'],
    loginUrl: 'https://unstop.com/auth/login',
    homeUrl: 'https://unstop.com/',
    hosts: /(^|\.)unstop\.com$/i,
    searchNeedsSignIn: false,
    noAccount: true,
    carries: 'both',
    maturity: 'beta',
  },
  {
    id: 'naukri',
    name: 'Naukri',
    blurb: 'India’s largest job board, strong for experienced and fresher roles alike.',
    accent: '#275df5',
    monogram: 'N',
    origins: ['https://www.naukri.com/*'],
    loginUrl: 'https://www.naukri.com/nlogin/login',
    homeUrl: 'https://www.naukri.com/',
    hosts: /(^|\.)naukri\.com$/i,
    accountUrl: 'https://www.naukri.com/mnjuser/profile',
    searchNeedsSignIn: false,
    maturity: 'stable',
  },
  {
    id: 'foundit',
    name: 'foundit',
    blurb: 'Formerly Monster India. Broad coverage across IT, BFSI and operations.',
    accent: '#6e00be',
    monogram: 'f',
    origins: ['https://www.foundit.in/*'],
    loginUrl: 'https://www.foundit.in/rio/login',
    homeUrl: 'https://www.foundit.in/',
    hosts: /(^|\.)foundit\.in$/i,
    searchNeedsSignIn: false,
    maturity: 'stable',
  },
  {
    id: 'indeed',
    name: 'Indeed India',
    blurb: 'Aggregates listings from company career pages and other boards.',
    accent: '#2557a7',
    monogram: 'in',
    origins: ['https://in.indeed.com/*'],
    loginUrl: 'https://secure.indeed.com/auth?hl=en_IN&co=IN',
    homeUrl: 'https://in.indeed.com/',
    hosts: /(^|\.)indeed\.com$/i,
    searchNeedsSignIn: false,
    maturity: 'stable',
  },
  {
    id: 'instahyre',
    name: 'Instahyre',
    blurb: 'Curated tech and product roles; companies often reach out directly.',
    accent: '#ff6b35',
    monogram: 'i',
    origins: ['https://www.instahyre.com/*'],
    loginUrl: 'https://www.instahyre.com/login/',
    homeUrl: 'https://www.instahyre.com/',
    hosts: /(^|\.)instahyre\.com$/i,
    accountUrl: 'https://www.instahyre.com/candidate/opportunities/',
    searchNeedsSignIn: false,
    carries: 'jobs',
    maturity: 'stable',
  },
  {
    id: 'wellfound',
    name: 'Wellfound',
    blurb: 'Startup jobs (formerly AngelList Talent), with salary and equity shown up front.',
    accent: '#d6336c',
    monogram: 'W',
    origins: ['https://wellfound.com/*'],
    loginUrl: 'https://wellfound.com/login',
    homeUrl: 'https://wellfound.com/',
    hosts: /(^|\.)wellfound\.com$/i,
    searchNeedsSignIn: false,
    maturity: 'stable',
  },
  {
    id: 'cutshort',
    name: 'Cutshort',
    blurb: 'Tech hiring at Indian startups and product companies.',
    accent: '#0f9d58',
    monogram: 'C',
    origins: ['https://cutshort.io/*'],
    loginUrl: 'https://cutshort.io/login',
    homeUrl: 'https://cutshort.io/',
    hosts: /(^|\.)cutshort\.io$/i,
    searchNeedsSignIn: false,
    carries: 'jobs',
    maturity: 'stable',
  },
  {
    id: 'glassdoor',
    name: 'Glassdoor',
    blurb: 'Jobs alongside company reviews and salary reports.',
    accent: '#0caa41',
    monogram: 'G',
    origins: ['https://www.glassdoor.co.in/*'],
    loginUrl: 'https://www.glassdoor.co.in/profile/login_input.htm',
    homeUrl: 'https://www.glassdoor.co.in/',
    hosts: /(^|\.)glassdoor\.(co\.in|com)$/i,
    accountUrl: 'https://www.glassdoor.co.in/member/profile/index.htm',
    searchNeedsSignIn: true,
    maturity: 'beta',
  },
];

export const jobSite = (id: string): JobSite | undefined => JOB_SITES.find(s => s.id === id);
export const isJobSiteId = (id: unknown): id is JobSiteId => typeof id === 'string' && JOB_SITES.some(s => s.id === id);

/** The board a job link belongs to, by name, for "also on" notes. LinkedIn included; anything else is undefined. */
export function boardOfUrl(url: string): string | undefined {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return undefined;
  }
  if (/(^|\.)linkedin\.com$/i.test(host)) return 'LinkedIn';
  return JOB_SITES.find(s => s.hosts.test(host))?.name;
}

/** What Referral Scout knows about the person's session on a site. */
export type SessionState = 'signed-in' | 'signed-out' | 'unknown' | 'checking';

export interface JobSiteState {
  enabled: boolean;
  session: SessionState;
  /** How the session state was worked out, said plainly in the UI. */
  evidence?: 'open-tab' | 'sign-in-page' | 'account-page' | 'no-cookies' | 'search-page' | 'person' | 'not-needed';
  checkedAt?: number;
  /** The last time this site was searched, and what came of it. */
  lastSearch?: { at: number; found: number; outcome: 'ok' | 'error' | 'skipped'; message?: string };
}

export type JobSitesState = Partial<Record<JobSiteId, JobSiteState>>;

/** chrome.storage.local key. Small, and readable by every extension page so screens update on change. */
export const JOB_SITES_KEY = 'rs:job-sites';
/**
 * Whether job searches include LinkedIn's job list (15 Dec 2026: the person asked to be able to turn it off).
 * Missing means on. Referral searches always use LinkedIn; this switch is only about where jobs are found.
 */
export const LINKEDIN_JOBS_KEY = 'rs:linkedin-jobs';
/** LinkedIn's job list is searched unless it was turned off AND another site is on to search instead. */
export const linkedinJobsOn = (stored: unknown, otherSitesOn: number): boolean => stored !== false || otherSitesOn === 0;

/**
 * Google Jobs is on until the person turns it off (13 Dec 2026: "default can be kept as LinkedIn & Google only").
 * It needs no account; Chrome still has to allow the site once, which the side panel asks for in one tap.
 */
export function withDefaults(state: JobSitesState | undefined): JobSitesState {
  const s = { ...(state ?? {}) };
  if (!s.google) s.google = { enabled: true, session: 'signed-in', evidence: 'not-needed' };
  return s;
}

/** Sites the person turned on whose session is known to be signed in: the ones a search will use. */
export const searchableSites = (state: JobSitesState): JobSiteId[] =>
  JOB_SITES.filter(s => state[s.id]?.enabled && state[s.id]?.session === 'signed-in').map(s => s.id);

/* ---------- search URLs ---------- */

export const slug = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Location words every site reads differently. "India" alone is a whole-country search, so it maps to nothing. */
export function cityOf(location: string): { city: string; remote: boolean } {
  const first = (location || '').split(/[,;/|]/)[0]!.trim();
  const remote = /\bremote\b|work from home|\bwfh\b/i.test(location);
  if (!first || /^(india|anywhere|any)$/i.test(first) || /^remote$/i.test(first)) return { city: '', remote };
  const normal = first
    .replace(/^bengaluru$/i, 'Bangalore')
    .replace(/^gurugram$/i, 'Gurgaon')
    .replace(/^new delhi$/i, 'Delhi');
  return { city: normal, remote };
}

const CUTSHORT_CITY: Record<string, string> = {
  bangalore: 'bangalore-bengaluru',
  mumbai: 'mumbai',
  delhi: 'delhi-ncr-gurgaon-noida',
  gurgaon: 'delhi-ncr-gurgaon-noida',
  noida: 'delhi-ncr-gurgaon-noida',
  hyderabad: 'hyderabad',
  pune: 'pune',
  chennai: 'chennai',
  kolkata: 'kolkata',
  ahmedabad: 'ahmedabad',
};

const INSTAHYRE_CITY: Record<string, string> = {
  delhi: 'delhi-ncr',
  gurgaon: 'gurgaon',
  noida: 'noida',
};

/**
 * What the seeker is after, so each site's own filters do the first pass instead of handing back a page of senior
 * roles. Built once per search from the person's settings.
 */
export interface SitePrefs {
  /** The seeker wants internships. */
  intern: boolean;
  /** The seeker is at the start of their career (an intern, a fresher or a new graduate). */
  entry: boolean;
  /** Only listings posted within this many days. */
  days: number;
}
export const DEFAULT_PREFS: SitePrefs = { intern: false, entry: false, days: 30 };

const INTERN_WORDS = /\b(intern(ship)?s?|trainee|apprentice(ship)?|summer)\b/gi;
/** The role without "intern" and its kin: what a site's own internship filter or path already says. */
export const roleOf = (term: string): string => term.replace(INTERN_WORDS, ' ').replace(/\s+/g, ' ').trim() || term.trim();

/** Naukri and foundit take only these freshness values; anything else is rounded up to the next one. */
const ageStep = (days: number, steps: number[]): number => steps.find(s => s >= days) ?? steps[steps.length - 1]!;

/**
 * The search results page for one term, at one depth. `page` counts from 0. Every URL is the site's ordinary,
 * public search page, the same one the person would reach by typing into the site's own search box, with the
 * site's own filters for experience and freshness set the way its own filter panel sets them (checked on each
 * site, Dec 2026).
 */
export function searchUrl(id: JobSiteId, term: string, location: string, page = 0, prefs: SitePrefs = DEFAULT_PREFS): string {
  const q = encodeURIComponent(term.trim());
  const { city, remote } = cityOf(location);
  const c = encodeURIComponent(city);
  switch (id) {
    case 'google': {
      // Google reads its job filters from the words of the query: "internship", "in Gurgaon", "in the last month"
      // are what its own Job type, location and Date posted chips add (seen in the chips' links, Dec 2026).
      const words = [
        term.trim(),
        prefs.intern && !/\bintern/i.test(term) ? 'internship' : '',
        city ? `in ${city}` : remote ? 'remote' : '',
        // No "in the last month": checked live 15 Dec 2026, it cut Google's answer from 20 listings to 6-8 for the
        // same title. Age is still checked on every listing afterwards (`siteDrop`), from the "posted" chip.
        prefs.days <= 7 ? (prefs.days <= 3 ? 'in the last 3 days' : 'in the last week') : '',
      ].filter(Boolean);
      return `https://www.google.com/search?q=${encodeURIComponent(words.join(' '))}&udm=8&hl=en&gl=in`;
    }
    case 'internshala': {
      // Internshala's search is a path: /internships/<role>-internship-in-<city>/ and /jobs/<role>-jobs-in-<city>/.
      // Its keyword search returned almost nothing for the same roles, so the path is used.
      const role = slug(roleOf(term));
      const where = city ? `-in-${slug(city)}` : '';
      const kind = prefs.intern ? `internships/${role}-internship${where}` : `jobs/${role}-jobs${where}`;
      return `https://internshala.com/${kind}/${page ? `page-${page + 1}/` : ''}`;
    }
    case 'unstop':
      return `https://unstop.com/${prefs.intern ? 'internships' : 'jobs'}?searchTerm=${encodeURIComponent(roleOf(term))}`;
    case 'naukri': {
      const base = city ? `${slug(term)}-jobs-in-${slug(city)}` : `${slug(term)}-jobs`;
      const filters = `${prefs.entry ? '&experience=0' : ''}&jobAge=${ageStep(prefs.days, [1, 3, 7, 15, 30])}`;
      return `https://www.naukri.com/${base}${page ? `-${page + 1}` : ''}?k=${q}${city ? `&l=${c}` : ''}${remote && !city ? '&wfhType=2' : ''}${filters}`;
    }
    case 'foundit': {
      // foundit finds nothing for "product manager intern"; the role plus its experience filter finds the entry roles.
      const words = prefs.entry ? encodeURIComponent(roleOf(term)) : q;
      const filters = `${prefs.entry ? '&experienceRanges=0~1' : ''}&jobFreshness=${ageStep(prefs.days, [1, 3, 7, 15, 30])}`;
      return `https://www.foundit.in/srp/results?query=${words}${city ? `&locations=${c}` : ''}${filters}${page ? `&start=${page * 15}` : ''}`;
    }
    case 'indeed':
      // Indeed's job-type filter left one result for an internship search; the words of the term do that job better.
      return `https://in.indeed.com/jobs?q=${q}&l=${city ? c : remote ? 'Remote' : 'India'}${prefs.days <= 14 ? `&fromage=${ageStep(prefs.days, [1, 3, 7, 14])}` : ''}${page ? `&start=${page * 10}` : ''}`;
    case 'instahyre': {
      const where = city ? (INSTAHYRE_CITY[city.toLowerCase()] ?? slug(city)) : '';
      return `https://www.instahyre.com/${slug(term)}-jobs${where ? `-in-${where}` : ''}/${page ? `?page=${page + 1}` : ''}`;
    }
    case 'wellfound': {
      const role = slug(term.replace(/\b(intern(ship)?|senior|junior|sr\.?|jr\.?)\b/gi, '').trim() || term);
      const path = city ? `/role/l/${role}/${slug(city)}` : remote ? `/role/r/${role}` : `/role/${role}`;
      return `https://wellfound.com${path}${page ? `?page=${page + 1}` : ''}`;
    }
    case 'cutshort': {
      const where = city ? (CUTSHORT_CITY[city.toLowerCase()] ?? slug(city)) : '';
      return `https://cutshort.io/jobs/${slug(roleOf(term))}-jobs${where ? `-in-${where}` : ''}${page ? `?page=${page + 1}` : ''}`;
    }
    case 'glassdoor':
      return `https://www.glassdoor.co.in/Job/jobs.htm?sc.keyword=${q}${city ? `&locKeyword=${c}` : ''}${page ? `&p=${page + 1}` : ''}`;
  }
}

/* ---------- screening what a site returns ---------- */

const NCR = /\b(delhi|new delhi|gurgaon|gurugram|noida|greater noida|ghaziabad|faridabad|ncr)\b/i;
/**
 * Whether a listing's place fits where the person looks. Only for boards whose search has no place filter (Unstop):
 * the others are already searched in the person's city. An empty place, remote work or no city set all fit.
 */
export function inArea(listing: string | undefined, wanted: string): boolean {
  const { city } = cityOf(wanted);
  if (!city || !listing?.trim() || /remote|work from home|wfh|anywhere/i.test(listing)) return true;
  if (NCR.test(city) && NCR.test(listing)) return true;
  const alias = (t: string): string =>
    t
      .toLowerCase()
      .replace(/bengaluru/g, 'bangalore')
      .replace(/gurugram/g, 'gurgaon');
  return alias(listing).includes(alias(city));
}

/** The listing as the screen needs it: what the card said. */
export interface ScreenInput {
  title: string;
  experience?: string | undefined;
  postedAt?: number | undefined;
  deadline?: string | undefined;
  via?: string | undefined;
  description?: string | undefined;
}

/**
 * Boards whose listings Google shows but which are not openings a person can apply to: pages generated from a
 * company name and a role ("UltraTech Cement, Product Management Intern, ₹23K a month", with a template text that
 * names no real team), or that resell other boards' listings behind a sign-up. Seen in Google's results, Dec 2026.
 * Shine is left out at the person's request (13 Dec 2026): they do not trust its listings.
 */
export const NOT_REAL_BOARDS =
  /^(shine(\.com)?|myinternships\.in|bebee|jobleads|kit job|jooble|talent\.com|whatjobs|jobrapido|adzuna|learn4good)$/i;

/** The fewest years a listing asks for, from "5 - 8 Years", "3 years of exp", "18 - 22 yrs", "5+ YOE". */
export function minYears(text: string | undefined): number | undefined {
  if (!text) return undefined;
  if (/\bfresher\b|no (prior )?experience/i.test(text)) return 0;
  const m = /(\d{1,2})\s*(?:\+|-|–|to)?\s*(?:\d{1,2})?\s*\+?\s*(?:yrs?|years?|yoe)\b/i.exec(text);
  return m ? Number(m[1]) : undefined;
}

const SENIOR = /\b(senior|sr\.?|principal|staff|lead|head|director|vp|vice president|chief|avp|general manager)\b/i;

/**
 * Why a listing from another site is not worth showing, or null to keep it. Deterministic and run before anything
 * is ranked, so no page load or ChatGPT call is spent on a listing that was never a fit: the sites' own filters let
 * these through (foundit labels a Principal Product Manager "Fresher"; Cutshort lists 18-22 year roles in an
 * internship search; Wellfound shows listings from three months ago).
 */
export function screenListing(job: ScreenInput, prefs: SitePrefs, now = Date.now()): string | null {
  if (job.via && NOT_REAL_BOARDS.test(job.via.trim())) return `Listed via ${job.via}, which republishes listings rather than hiring`;
  if (job.deadline) {
    const until = Date.parse(job.deadline);
    if (Number.isFinite(until) && until < now) return 'Applications have closed';
  }
  if (job.postedAt && now - job.postedAt > prefs.days * 86_400_000 * 1.5)
    return `Posted ${Math.round((now - job.postedAt) / 86_400_000)} days ago`;
  const years = minYears(job.experience);
  if (prefs.intern && years !== undefined && years >= 2) return `Asks for ${years}+ years of experience`;
  if (prefs.entry && !prefs.intern && years !== undefined && years >= 3) return `Asks for ${years}+ years of experience`;
  if (prefs.entry && SENIOR.test(job.title)) return 'A senior role';
  return null;
}

/** Pages read per term on each site. Kept low: a person browsing does not read ten pages of every search. */
export const PAGES_PER_SITE: Record<JobSiteId, number> = {
  google: 1,
  internshala: 2,
  unstop: 1,
  naukri: 2,
  foundit: 1,
  indeed: 2,
  instahyre: 1,
  wellfound: 1,
  cutshort: 1,
  glassdoor: 1,
};
