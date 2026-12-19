/**
 * Other job sites: which ones the person turned on, whether their browser is signed in to each, and the search
 * adapter that reads each site's ordinary results page in the background work window.
 *
 * Passwords never pass through here. Sign-in happens on the site itself, in the person's own tab. What this module
 * does is look for evidence of a session that already exists, cheapest and least intrusive first:
 *   1. no cookies at all for the site (where the optional cookies permission was granted) means signed out;
 *   2. a tab of the site the person already has open is read for an account menu or a "Sign in" prompt;
 *   3. a members-only page is requested with the browser's own cookies, and a redirect to a sign-in page means
 *      signed out;
 *   4. only when the person presses "Check again", the site's home page is loaded in the work window and read.
 * Cookie values are never read or stored: only whether any cookie exists for the site.
 */

import { devLog, devScope } from '../shared/devlog';
import {
  DEFAULT_PREFS,
  JOB_SITES,
  JOB_SITES_KEY,
  NOT_REAL_BOARDS,
  PAGES_PER_SITE,
  isJobSiteId,
  jobSite,
  roleOf,
  inArea,
  withDefaults,
  screenListing,
  searchUrl,
  type SitePrefs,
  type JobSite,
  type JobSiteId,
  type JobSiteState,
  type JobSitesState,
  type SessionState,
} from '../shared/job-sites';
import {
  readGoogleJobs,
  readJobDescription,
  readJobSitePage,
  readUnstop,
  type PageCard,
  type PageReadout,
} from '../connectors/job-sources/page-extractors';
import { parsePosted, toJob } from '../connectors/job-sources';
import type { Availability } from '../shared/domain/job';
import type { Health, RawJobCard, SearchQuery, SourceAdapter, SourceId } from '../connectors/job-sources/contract';
import { acquireWorkerSlot, closeWorkTab, openWorkTab } from './network-browser';
import { trustedExtension } from '../validators/security';
import { read } from '../storage/state';

/* ---------- state ---------- */

export async function readJobSites(): Promise<JobSitesState> {
  try {
    const raw = (await chrome.storage.local.get(JOB_SITES_KEY))[JOB_SITES_KEY] as JobSitesState | undefined;
    return withDefaults(raw && typeof raw === 'object' ? raw : {});
  } catch {
    return withDefaults({});
  }
}

let writing: Promise<unknown> = Promise.resolve();
/** Serialised read-modify-write, so a sign-in check finishing during a search cannot overwrite the search's result. */
export function updateJobSite(id: JobSiteId, fn: (s: JobSiteState) => JobSiteState): Promise<JobSitesState> {
  const run = writing.then(async () => {
    const all = await readJobSites();
    all[id] = fn(all[id] ?? { enabled: false, session: 'unknown' });
    await chrome.storage.local.set({ [JOB_SITES_KEY]: all });
    return all;
  });
  writing = run.catch(() => undefined);
  return run;
}

const hasAccess = async (site: JobSite): Promise<boolean> =>
  !!(await chrome.permissions?.contains?.({ origins: site.origins }).catch(() => false));

/* ---------- reading a page in a tab ---------- */

async function readTab(tabId: number, siteId: JobSiteId): Promise<PageReadout | undefined> {
  const [res] = await chrome.scripting
    .executeScript({ target: { tabId }, func: readJobSitePage, args: [siteId] })
    .catch(() => [] as chrome.scripting.InjectionResult<PageReadout>[]);
  return res?.result as PageReadout | undefined;
}

async function waitComplete(tabId: number, signal?: AbortSignal, ms = 30_000): Promise<chrome.tabs.Tab> {
  const until = Date.now() + ms;
  for (;;) {
    signal?.throwIfAborted();
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete' || Date.now() > until) return tab;
    await new Promise(r => setTimeout(r, 400));
  }
}

/** Reads a results page, waiting a little for script-rendered sites to draw their cards. */
async function readWhenReady(tabId: number, siteId: JobSiteId, signal?: AbortSignal): Promise<PageReadout> {
  await waitComplete(tabId, signal);
  let last: PageReadout | undefined;
  for (let attempt = 0; attempt < 16; attempt++) {
    signal?.throwIfAborted();
    last = await readTab(tabId, siteId);
    // Structured-data titles alone arrive before the site draws its cards; give the full cards a few seconds first.
    if (last?.partial && attempt < 6) {
      await new Promise(r => setTimeout(r, 750));
      continue;
    }
    if (last && (last.cards.length || last.blocked || (last.signedOut && !last.pending && attempt > 3))) break;
    if (last && !last.pending && attempt >= 8) break;
    await new Promise(r => setTimeout(r, 750));
  }
  return last ?? { cards: [], signedIn: false, signedOut: false, blocked: false, pending: false };
}

/* ---------- session detection ---------- */

const LOGIN_PATH = /\/(n?login|signin|sign-in|auth|account\/login|profile\/login|login_input)/i;

async function cookieEvidence(site: JobSite): Promise<SessionState | undefined> {
  if (!chrome.cookies?.getAll) return undefined; // optional permission not granted
  const domain = new URL(site.homeUrl).hostname.replace(/^www\./, '');
  // Chrome hands an extension only the cookies whose own domain its host access covers. A site's sign-in cookie is
  // usually set on the whole domain (".naukri.com"), and access to "www.naukri.com" does not cover that, so with
  // www-only access the list comes back empty for a signed-in person too, and "no cookies" was read as signed out
  // before any other check ran. Absence only means something when access covers the bare domain.
  const coversDomain = await chrome.permissions?.contains?.({ origins: [`https://${domain}/*`] }).catch(() => false);
  if (!coversDomain) return undefined;
  const cookies = await chrome.cookies.getAll({ domain }).catch(() => undefined);
  if (!cookies) return undefined;
  // Only absence is conclusive: plenty of anonymous visitors carry cookies too.
  return cookies.length === 0 ? 'signed-out' : undefined;
}

async function openTabEvidence(site: JobSite): Promise<SessionState | undefined> {
  const tabs = await chrome.tabs.query({ url: site.origins }).catch(() => [] as chrome.tabs.Tab[]);
  const workWindow = await read<number>('work-window').catch(() => undefined);
  for (const tab of tabs) {
    if (tab.id === undefined || tab.discarded || tab.status !== 'complete' || tab.windowId === workWindow) continue;
    const r = await readTab(tab.id, site.id);
    if (!r || r.blocked) continue;
    // Positive only: a "Log in" link on a page is not proof of being signed out (many sites show one to everyone).
    if (r.signedIn) return 'signed-in';
  }
  return undefined;
}

async function accountPageEvidence(site: JobSite): Promise<SessionState | undefined> {
  if (!site.accountUrl) return undefined;
  try {
    const res = await fetch(site.accountUrl, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
    const final = new URL(res.url || site.accountUrl);
    // A bounce to sign-in is not trusted here: the site may treat the extension's own request differently from its
    // page (Naukri does). The sign-in page check in a real tab decides signed out.
    if (LOGIN_PATH.test(final.pathname) || /[?&](next|continue|returnUrl|redirect)=/i.test(final.search)) return undefined;
    if (res.status === 401) return undefined;
    if (!res.ok) return undefined; // 403 bot walls and outages say nothing about the session
    const html = (await res.text()).slice(0, 400_000);
    if (/<input[^>]+type=["']?password/i.test(html)) return undefined;
    // Arriving at the account page is not proof by itself: some sites answer every visitor with the same app shell or
    // a bot check and no redirect (Wellfound does, measured signed out). Only a sign-out control counts as signed in.
    const stayed = final.pathname.replace(/\/+$/, '') === new URL(site.accountUrl).pathname.replace(/\/+$/, '');
    return stayed && /log ?out|sign ?out/i.test(html) ? 'signed-in' : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The check that works the same on every site: open the site's own sign-in page in a background tab. A site sends a
 * signed-in visitor straight past its sign-in page (Naukri to /mnjuser/homepage, Indeed to /settings/account, both
 * measured in a signed-in Chrome, Dec 2026); a signed-out visitor stays on it. Only the address the tab ends on is
 * read, so no site's page layout is assumed, and the tab carries the browser's own first-party cookies, unlike a
 * background fetch.
 */
export async function signInPageEvidence(site: JobSite, waitMs = 9000): Promise<SessionState | undefined> {
  const release = await acquireWorkerSlot();
  let tabId: number | undefined;
  try {
    tabId = await openWorkTab(site.loginUrl, 'linkedin', false);
    const start = new URL(site.loginUrl);
    const onSignIn = (url: URL): boolean => url.host === start.host && (url.pathname === start.pathname || LOGIN_PATH.test(url.pathname));
    const until = Date.now() + waitMs;
    let settledAt = 0;
    for (;;) {
      const tab = await chrome.tabs.get(tabId);
      const url = tab.url ? new URL(tab.url) : undefined;
      // Left the sign-in page for another page of the same site: signed in. Script-driven sites redirect only after
      // they load, so the address is watched rather than read once.
      if (url && !onSignIn(url) && url.protocol === 'https:' && sameSite(url.hostname, start.hostname)) return 'signed-in';
      if (tab.status === 'complete') settledAt ||= Date.now();
      // Still on the sign-in page well after it finished loading: signed out.
      if (settledAt && Date.now() - settledAt > 3500) return url && onSignIn(url) ? 'signed-out' : undefined;
      if (Date.now() > until) return undefined;
      await new Promise(r => setTimeout(r, 400));
    }
  } catch {
    return undefined;
  } finally {
    if (tabId !== undefined) await closeWorkTab(tabId).catch(() => undefined);
    release();
  }
}

/** Two hosts belong to one site when they share the last two labels (secure.indeed.com and in.indeed.com). */
const sameSite = (a: string, b: string): boolean => {
  const base = (h: string) => h.split('.').slice(-2).join('.');
  return base(a) === base(b);
};

async function homePageEvidence(site: JobSite): Promise<SessionState | undefined> {
  const release = await acquireWorkerSlot();
  let tabId: number | undefined;
  try {
    tabId = await openWorkTab(site.homeUrl, 'linkedin', false);
    const r = await readWhenReady(tabId, site.id);
    if (r.blocked) return undefined;
    if (r.signedIn) return 'signed-in';
    return undefined;
  } catch {
    return undefined;
  } finally {
    if (tabId !== undefined) await closeWorkTab(tabId).catch(() => undefined);
    release();
  }
}

const checking = new Map<JobSiteId, Promise<JobSitesState>>();

/** Works out whether the browser is signed in to `id`, records it, and returns the new state of every site. */
export function checkSession(id: JobSiteId, { thorough = false } = {}): Promise<JobSitesState> {
  const inFlight = checking.get(id);
  if (inFlight) return inFlight;
  const run = (async () => {
    const site = jobSite(id)!;
    if (!(await hasAccess(site))) return updateJobSite(id, s => ({ ...s, session: 'unknown', checkedAt: Date.now() }));
    // Nothing to sign in to: its search is open to everyone, so it is ready as soon as it is on.
    if (site.noAccount) return updateJobSite(id, s => ({ ...s, session: 'signed-in', evidence: 'not-needed', checkedAt: Date.now() }));
    const before = (await readJobSites())[id];
    const confirmed = before?.session === 'signed-in' && before.evidence === 'person';
    await updateJobSite(id, s => ({ ...s, session: 'checking' }));
    let session: SessionState | undefined;
    let evidence: JobSiteState['evidence'];
    const tries: [() => Promise<SessionState | undefined>, NonNullable<JobSiteState['evidence']>][] = [
      [() => cookieEvidence(site), 'no-cookies'],
      [() => openTabEvidence(site), 'open-tab'],
      [() => signInPageEvidence(site), 'sign-in-page'],
      // On "Check again", a real tab reads the site as the person sees it, before the background fetch: that fetch can
      // be bounced to the sign-in page even when the person is signed in (seen on Naukri, Dec 2026), because the site
      // treats a request from the extension differently from its own page.
      ...(thorough ? [[() => homePageEvidence(site), 'search-page'] as [() => Promise<SessionState | undefined>, 'search-page']] : []),
      [() => accountPageEvidence(site), 'account-page'],
    ];
    for (const [probe, kind] of tries) {
      session = await probe().catch(() => undefined);
      if (session) {
        evidence = kind;
        break;
      }
    }
    // A sign-in the person confirmed stands until a check finds real evidence either way; "could not tell" does not
    // overturn it.
    if (!session && confirmed) return updateJobSite(id, s => ({ ...s, session: 'signed-in', evidence: 'person', checkedAt: Date.now() }));
    return updateJobSite(id, s => ({
      ...s,
      session: session ?? 'unknown',
      checkedAt: Date.now(),
      ...(evidence ? { evidence } : {}),
    }));
  })().finally(() => checking.delete(id));
  checking.set(id, run);
  return run;
}

/* ---------- messages from the onboarding screen and Settings ---------- */

export type JobSitesRequest =
  | { kind: 'jobSites'; action: 'list' }
  | { kind: 'jobSites'; action: 'enable'; id: JobSiteId }
  | { kind: 'jobSites'; action: 'disable'; id: JobSiteId }
  | { kind: 'jobSites'; action: 'check'; id?: JobSiteId }
  | { kind: 'jobSites'; action: 'openLogin'; id: JobSiteId }
  | { kind: 'jobSites'; action: 'preview'; id: JobSiteId; term: string; location: string }
  | { kind: 'jobSites'; action: 'confirm'; id: JobSiteId };

export function registerJobSiteMessages(): void {
  chrome.runtime.onMessage.addListener((input: unknown, sender, respond) => {
    const m = input as Partial<JobSitesRequest> | null;
    if (!m || typeof m !== 'object' || m.kind !== 'jobSites') return false;
    if (!trustedExtension(sender, chrome.runtime.id)) return false;
    void (async () => {
      const id = 'id' in m ? m.id : undefined;
      if (id !== undefined && !isJobSiteId(id)) throw new Error('Unknown job site.');
      switch (m.action) {
        case 'list':
          return readJobSites();
        case 'enable': {
          // The permission prompt has to come from the page's click, so the screen asks and this only records it.
          if (!(await hasAccess(jobSite(id!)!))) throw new Error(`Referral Scout was not given access to ${jobSite(id!)!.name}.`);
          await updateJobSite(id!, s => ({ ...s, enabled: true }));
          return checkSession(id!);
        }
        case 'confirm': {
          // The person says this browser is signed in where the automatic checks could not tell. Taken at their word;
          // the first search that meets a sign-in prompt on the site sets it back to signed out.
          if (!(await hasAccess(jobSite(id!)!))) throw new Error(`Turn ${jobSite(id!)!.name} on first.`);
          return updateJobSite(id!, s => ({ ...s, enabled: true, session: 'signed-in', evidence: 'person', checkedAt: Date.now() }));
        }
        case 'disable':
          return updateJobSite(id!, s => ({ ...s, enabled: false }));
        case 'check': {
          const ids = id ? [id] : JOB_SITES.map(s => s.id);
          const all = await readJobSites();
          for (const one of ids) if (all[one]?.enabled) await checkSession(one, { thorough: !!id });
          return readJobSites();
        }
        case 'preview': {
          // "Try a search": one page of one term, so the person can see what this site will contribute.
          const site = jobSite(id!)!;
          if (!(await hasAccess(site))) throw new Error(`Turn ${site.name} on first.`);
          const term = String((m as { term?: unknown }).term ?? '')
            .slice(0, 80)
            .trim();
          const where = String((m as { location?: unknown }).location ?? '').slice(0, 80);
          if (!term) throw new Error('Set a target role first.');
          const cards = await jobSiteAdapter(site).search(
            { terms: [term], location: where, limit: 6, maxPages: 1 },
            new AbortController().signal,
          );
          return {
            ...(await readJobSites()),
            __preview: cards.map(c => ({ title: c.title, company: c.company, location: c.location ?? '', url: c.url })),
          };
        }
        case 'openLogin': {
          const site = jobSite(id!)!;
          pendingSignIn.add(site.id);
          await chrome.tabs.create({ url: site.loginUrl, active: true });
          return readJobSites();
        }
        default:
          throw new Error('Unknown request.');
      }
    })()
      .then(data => respond({ ok: true, data }))
      .catch((e: unknown) => respond({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    return true;
  });
}

/* ---------- noticing a sign-in as it happens ---------- */

/** Sites whose sign-in page the person opened from Referral Scout; their next finished page load is checked. */
const pendingSignIn = new Set<JobSiteId>();
const recheckTimers = new Map<JobSiteId, ReturnType<typeof setTimeout>>();

export function registerJobSiteWatchers(): void {
  chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
    if (info.status !== 'complete' || !tab.url) return;
    let host = '';
    try {
      host = new URL(tab.url).hostname;
    } catch {
      return;
    }
    const site = JOB_SITES.find(s => s.hosts.test(host));
    // A site with no account has no sign-in to notice; the person's own Google searches are none of our business.
    if (!site || site.noAccount) return;
    void (async () => {
      const state = (await readJobSites())[site.id];
      // Only sites the person turned on are ever looked at; anything else is none of our business.
      if (!state?.enabled) return;
      if (state.session === 'signed-in' && !pendingSignIn.has(site.id)) return;
      if (LOGIN_PATH.test(new URL(tab.url!).pathname)) return; // still on the sign-in form
      clearTimeout(recheckTimers.get(site.id));
      recheckTimers.set(
        site.id,
        setTimeout(() => {
          recheckTimers.delete(site.id);
          void checkSession(site.id).then(all => {
            if (all[site.id]?.session === 'signed-in') pendingSignIn.delete(site.id);
          });
        }, 1200),
      );
    })();
  });
}

/* ---------- searching ---------- */

/**
 * When a listing was posted, from what the card said. Boards write it every way: "30+ days ago", "a month ago",
 * "Few hours ago", "Posted 30 Nov 2026", an ISO timestamp (Unstop).
 */
export function postedAtOf(text: string | undefined, now = Date.now()): number | undefined {
  if (!text?.trim()) return undefined;
  const t = text
    .replace(/^posted\s*(on\s*)?:?\s*/i, '')
    .replace(/(\d+)\s*\+/, '$1')
    .replace(/\b(a|an|one)\s+(minute|hour|day|week|month)\b/i, '1 $2')
    .replace(/\bfew (hours|minutes)\b/i, '2 $1')
    .replace(/\byesterday\b/i, '1 day ago');
  const at = parsePosted(t, now);
  return at !== undefined && at <= now + 86_400_000 ? at : undefined;
}

const toRaw = (site: JobSite, c: PageCard, now = Date.now()): RawJobCard => {
  const postedAt = postedAtOf(c.posted, now);
  return {
    ...(c.id ? { sourceJobId: `${site.id}:${c.id}` } : {}),
    title: c.title,
    company: c.company,
    ...(c.location ? { location: c.location } : {}),
    url: c.url,
    ...(c.posted ? { postedText: c.posted } : {}),
    ...(postedAt ? { postedAt } : {}),
    ...(c.salary ? { compensationText: c.salary } : {}),
    ...(c.type ? { employmentTypeText: c.type } : {}),
    ...(c.snippet || c.experience ? { snippet: [c.experience, c.snippet].filter(Boolean).join(' · ') } : {}),
    extra: {
      site: site.id,
      ...(c.experience ? { experience: c.experience } : {}),
      ...(c.description ? { description: c.description } : {}),
      ...(c.applyUrl ? { applyUrl: c.applyUrl } : {}),
      ...(c.via ? { via: c.via } : {}),
      ...(c.deadline ? { deadline: c.deadline } : {}),
    },
  };
};

/** Reads one results page of `site` in `tabId`, the way that site needs: Google's panels, Unstop's search. */
async function readResults(
  site: JobSite,
  tabId: number,
  term: string,
  page: number,
  prefs: SitePrefs,
  signal: AbortSignal,
): Promise<PageReadout> {
  const empty: PageReadout = { cards: [], signedIn: false, signedOut: false, blocked: false, pending: false };
  if (site.id === 'google' || site.id === 'unstop') {
    await waitComplete(tabId, signal);
    await new Promise(r => setTimeout(r, 1200)); // the list draws just after load
    signal.throwIfAborted();
    const [res] =
      site.id === 'google'
        ? await chrome.scripting
            .executeScript({ target: { tabId }, func: readGoogleJobs, args: [60, NOT_REAL_BOARDS.source] })
            .catch(() => [] as chrome.scripting.InjectionResult<PageReadout>[])
        : await chrome.scripting
            .executeScript({ target: { tabId }, func: readUnstop, args: [roleOf(term), prefs.intern ? 'internships' : 'jobs', page + 1] })
            .catch(() => [] as chrome.scripting.InjectionResult<PageReadout>[]);
    return (res?.result as PageReadout | undefined) ?? empty;
  }
  return readWhenReady(tabId, site.id, signal);
}

/** "3 senior roles, 2 posted over 30 days ago" from the reasons listings were left out. */
const tallyReasons = (reasons: string[]): string => {
  const groups = new Map<string, number>();
  for (const r of reasons) {
    const key = /years of experience/.test(r)
      ? 'asking for more experience'
      : /^Posted/.test(r)
        ? 'too old'
        : /senior/.test(r)
          ? 'senior roles'
          : /closed/.test(r)
            ? 'closed'
            : /^Based in/.test(r)
              ? 'in other cities'
              : 'from Shine or sites that only republish listings';
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return [...groups].map(([k, n]) => `${n} ${k}`).join(', ');
};

/**
 * One adapter per enabled, signed-in site. It runs as a `tab` adapter, so the orchestrator queues it behind the
 * same worker-tab ceiling the LinkedIn search and the ranking pass share.
 */
export function jobSiteAdapter(site: JobSite): SourceAdapter {
  return {
    id: site.id as SourceId,
    name: site.name,
    kind: 'tab',
    tabCost: 1,
    hosts: site.origins,
    async search(query: SearchQuery, signal: AbortSignal) {
      const cards: RawJobCard[] = [];
      const seen = new Set<string>();
      const prefs: SitePrefs = query.sitePrefs ?? DEFAULT_PREFS;
      // A board that lists almost no internships only adds senior roles to an internship search.
      if (prefs.intern && site.carries === 'jobs') {
        await updateJobSite(site.id, s => ({
          ...s,
          lastSearch: {
            at: Date.now(),
            found: 0,
            outcome: 'skipped',
            message: `${site.name} lists very few internships, so it was not searched.`,
          },
        }));
        return [];
      }
      const release = await acquireWorkerSlot(signal);
      let tabId: number | undefined;
      let message = '';
      const left: string[] = [];
      let read_ = 0;
      try {
        for (const term of query.terms.slice(0, 3)) {
          for (let page = 0; page < Math.min(PAGES_PER_SITE[site.id], query.maxPages ?? 9); page++) {
            signal.throwIfAborted();
            const url = site.id === 'unstop' ? 'https://unstop.com/' : searchUrl(site.id, term, query.location, page, prefs);
            if (tabId === undefined) tabId = await openWorkTab(url, 'linkedin', false);
            else if (site.id !== 'unstop' || page === 0) await chrome.tabs.update(tabId, { url });
            const read = await readResults(site, tabId, term, page, prefs, signal);
            if (read.blocked) {
              // Never answered on the person's behalf: a security check is theirs to pass, in their own tab.
              message = `${site.name} asked to confirm a person is searching. Open ${site.name} in a tab, search once yourself, then search again.`;
              if (!cards.length) throw new Error(message);
              break;
            }
            if (read.signedOut && !read.signedIn && !site.noAccount) {
              // The session ended since it was last checked. Record that, so the next search skips this site.
              await updateJobSite(site.id, s => ({ ...s, session: 'signed-out', evidence: 'search-page', checkedAt: Date.now() }));
              if (site.searchNeedsSignIn) throw new Error(`You are no longer signed in to ${site.name}.`);
            }
            let added = 0;
            const verdicts: { title: string; company?: string; url: string; kept: boolean; why?: string }[] = [];
            for (const c of read.cards) {
              const key = c.id || c.url;
              if (seen.has(key)) continue;
              seen.add(key);
              read_++;
              const raw = toRaw(site, c);
              const why = screenListing(
                {
                  title: c.title,
                  experience: c.experience,
                  postedAt: raw.postedAt,
                  deadline: c.deadline,
                  via: c.via,
                  description: c.description,
                },
                prefs,
              );
              added++;
              const away = site.id === 'unstop' && !inArea(c.location, query.location) ? `Based in ${c.location}` : null;
              verdicts.push({
                title: c.title,
                company: c.company,
                url: c.url,
                kept: !(why || away),
                ...(why || away ? { why: (why ?? away)! } : {}),
              });
              if (why || away) {
                left.push(why ?? away!);
                continue;
              }
              if (why) {
                left.push(why);
                continue;
              }
              cards.push(raw);
            }
            void devLog({
              kind: 'listings',
              title: `${site.name} · “${term}” · page ${page + 1} · ${read.cards.length} read, ${verdicts.filter(v => v.kept).length} kept`,
              ...devScope.current,
              ext: 'json',
              body: {
                site: site.id,
                searchUrl: url,
                tabUrl: (await chrome.tabs.get(tabId).catch(() => undefined))?.url,
                filters: prefs,
                signedIn: read.signedIn,
                signedOut: read.signedOut,
                blocked: read.blocked,
                verdicts,
                raw: read.cards,
              },
            });
            if (!added) break; // nothing deeper on this term
            if (query.limit && cards.length >= query.limit) break;
            // A person reading results pauses between pages; so does this.
            await new Promise(r => setTimeout(r, 1200 + Math.random() * 1200));
          }
        }
        if (left.length) message = `${read_} read, ${left.length} left out (${tallyReasons(left)}).${message ? ` ${message}` : ''}`;
        await updateJobSite(site.id, s => ({
          ...s,
          lastSearch: { at: Date.now(), found: cards.length, outcome: 'ok', ...(message ? { message } : {}) },
        }));
        return query.limit ? cards.slice(0, query.limit) : cards;
      } catch (e) {
        if (!signal.aborted)
          await updateJobSite(site.id, s => ({
            ...s,
            lastSearch: { at: Date.now(), found: 0, outcome: 'error', message: e instanceof Error ? e.message : String(e) },
          })).catch(() => undefined);
        throw e;
      } finally {
        if (tabId !== undefined) await closeWorkTab(tabId).catch(() => undefined);
        release();
      }
    },
    async readDetails() {
      return {};
    },
    normalise(card, details, now) {
      return toJob(site.id as SourceId, site.name, card, details, this.resolveApplyRoute(card, details), now);
    },
    async checkAvailability() {
      return { state: 'unknown' as Availability, observedAt: Date.now() };
    },
    resolveApplyRoute(card) {
      return { type: 'employer-site', url: card.extra?.applyUrl || card.url, effort: 'medium' };
    },
    async healthCheck(): Promise<Health> {
      const state = (await readJobSites())[site.id];
      const now = Date.now();
      if (!state?.enabled) return { state: 'unavailable', message: `${site.name} is turned off.`, lastCheckedAt: now };
      if (!(await hasAccess(site)))
        return { state: 'needs-sign-in', message: `Referral Scout no longer has access to ${site.name}.`, lastCheckedAt: now };
      // A site with no account (Google Jobs) has nothing to sign in to: its stored session may say anything.
      if (!site.noAccount && state.session !== 'signed-in')
        return { state: 'needs-sign-in', message: `Sign in to ${site.name} in this browser to include it.`, lastCheckedAt: now };
      return { state: 'ready', message: `Searching ${site.name} in your own signed-in session.`, lastCheckedAt: now };
    },
  };
}

/** Adapters for every site that is turned on, still accessible and signed in. */
export async function signedInSiteAdapters(): Promise<SourceAdapter[]> {
  const state = await readJobSites();
  const out: SourceAdapter[] = [];
  for (const site of JOB_SITES) {
    const s = state[site.id];
    if (!s?.enabled || (s.session !== 'signed-in' && !site.noAccount)) continue;
    if (!(await hasAccess(site))) continue;
    out.push(jobSiteAdapter(site));
  }
  return out;
}

/** True for a job page on one of the other sites, which the LinkedIn content script cannot read. */
export const isJobSiteUrl = (url: string): JobSiteId | undefined => {
  try {
    const host = new URL(url).hostname;
    return JOB_SITES.find(s => s.hosts.test(host))?.id;
  } catch {
    return undefined;
  }
};

/** Reads one job description from a job site's page already loaded in `tabId`, for the ranking pass. */
export async function readJobSiteDescription(tabId: number, signal: AbortSignal): Promise<{ text?: string; closed?: boolean }> {
  await waitComplete(tabId, signal, 25_000);
  // A Google listing has no page of its own: its description was read from its panel during the search.
  const at = await chrome.tabs.get(tabId).catch(() => undefined);
  if (at?.url && /^https:\/\/www\.google\.com\//.test(at.url)) return {};
  await new Promise(r => setTimeout(r, 800)); // script-rendered descriptions draw just after load
  const [res] = await chrome.scripting
    .executeScript({ target: { tabId }, func: readJobDescription })
    .catch(() => [] as chrome.scripting.InjectionResult<{ text: string; closed: boolean }>[]);
  const r = res?.result as { text: string; closed: boolean } | undefined;
  return r ? { text: r.text, ...(r.closed ? { closed: true } : {}) } : {};
}
