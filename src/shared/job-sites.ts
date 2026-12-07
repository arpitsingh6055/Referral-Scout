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

export type JobSiteId = 'naukri' | 'foundit' | 'indeed' | 'instahyre' | 'wellfound' | 'cutshort' | 'glassdoor';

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
  /** Honest status of the reader, shown in the UI. */
  maturity: 'stable' | 'beta';
}

export const JOB_SITES: readonly JobSite[] = [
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
  evidence?: 'open-tab' | 'sign-in-page' | 'account-page' | 'no-cookies' | 'search-page' | 'person';
  checkedAt?: number;
  /** The last time this site was searched, and what came of it. */
  lastSearch?: { at: number; found: number; outcome: 'ok' | 'error' | 'skipped'; message?: string };
}

export type JobSitesState = Partial<Record<JobSiteId, JobSiteState>>;

/** chrome.storage.local key. Small, and readable by every extension page so screens update on change. */
export const JOB_SITES_KEY = 'rs:job-sites';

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
 * The search results page for one term, at one depth. `page` counts from 0. Every URL is the site's ordinary,
 * public search page, the same one the person would reach by typing into the site's own search box.
 */
export function searchUrl(id: JobSiteId, term: string, location: string, page = 0): string {
  const q = encodeURIComponent(term.trim());
  const { city, remote } = cityOf(location);
  const c = encodeURIComponent(city);
  switch (id) {
    case 'naukri': {
      const base = city ? `${slug(term)}-jobs-in-${slug(city)}` : `${slug(term)}-jobs`;
      return `https://www.naukri.com/${base}${page ? `-${page + 1}` : ''}?k=${q}${city ? `&l=${c}` : ''}${remote && !city ? '&wfhType=2' : ''}`;
    }
    case 'foundit':
      return `https://www.foundit.in/srp/results?query=${q}${city ? `&locations=${c}` : ''}${page ? `&start=${page * 15}` : ''}`;
    case 'indeed':
      return `https://in.indeed.com/jobs?q=${q}&l=${city ? c : remote ? 'Remote' : 'India'}${page ? `&start=${page * 10}` : ''}`;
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
      return `https://cutshort.io/jobs/${slug(term)}-jobs${where ? `-in-${where}` : ''}${page ? `?page=${page + 1}` : ''}`;
    }
    case 'glassdoor':
      return `https://www.glassdoor.co.in/Job/jobs.htm?sc.keyword=${q}${city ? `&locKeyword=${c}` : ''}${page ? `&p=${page + 1}` : ''}`;
  }
}

/** Pages read per term on each site. Kept low: a person browsing does not read ten pages of every search. */
export const PAGES_PER_SITE: Record<JobSiteId, number> = {
  naukri: 2,
  foundit: 1,
  indeed: 2,
  instahyre: 1,
  wellfound: 1,
  cutshort: 1,
  glassdoor: 1,
};
