/**
 * Gate 5 — Job Source Registry & Multi-Portal Discovery Adapters (v0.62.0).
 *
 * LinkedIn scraping is disabled under Gate 1 compliance. Discovery operates via public ATS endpoints
 * (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) and normalized manual/active-tab clipping across
 * ATS platforms and Indian portals.
 */

import { LINKEDIN_COMPLIANCE_NOTICE, LinkedInRestrictedError } from '../../shared/linkedin-boundary';
import { normalizeTitle, type Availability, type Job } from '../../shared/domain/job';
import {
  hashText,
  parseCompensation,
  parseEmploymentType,
  parsePosted,
  parseSeniority,
  parseWorkMode,
  type ApplyRoute,
  type Health,
  type JobDetails,
  type Provenance,
  type RawJobCard,
  type SearchQuery,
  type SourceAdapter,
  type SourceId,
} from './contract';
import { fetchPublicAtsBoard, normalizePortalCard, type PublicAtsBoardProvider, type PublicBoardTarget } from './multi-portal';

export * from './contract';
export * from './multi-portal';

/** Shared normalisation: every adapter produces the same canonical record from whatever its board gave. */
export function toJob(
  source: SourceId,
  sourceName: string,
  card: RawJobCard,
  details: JobDetails | undefined,
  route: ApplyRoute,
  now = Date.now(),
): { job: Job; provenance: Provenance } {
  const description = details?.description;
  const postedAt = card.postedAt ?? parsePosted(card.postedText, now);
  const employmentType = details?.employmentType ?? parseEmploymentType(`${card.employmentTypeText ?? ''} ${card.title}`);
  const workMode = details?.workMode ?? parseWorkMode(`${card.location ?? ''} ${card.snippet ?? ''}`);
  const compensation = details?.compensation ?? parseCompensation(card.compensationText);

  const job: Job = {
    id: `job:${source}:${card.sourceJobId ?? hashText(card.url)}`,
    sourceId: card.sourceJobId ?? hashText(card.url),
    sourceName,
    canonicalUrl: card.url,
    alternateUrls: [],
    duplicateGroupId: '',
    companyName: card.company,
    title: card.title,
    normalizedTitle: normalizeTitle(card.title),
    seniority: parseSeniority(card.title),
    employmentType,
    location: card.location ?? '',
    workMode,
    ...(details?.durationMonths !== undefined ? { durationMonths: details.durationMonths } : {}),
    ...(compensation ? { compensation } : {}),
    ...(postedAt ? { postedAt } : {}),
    observedAt: now,
    ...(details?.deadline ? { deadline: details.deadline } : {}),
    // Seeing a card is not evidence the vacancy is open; only an explicit check can say that.
    availability: 'unknown',
    ...(description ? { description, descriptionHash: hashText(description) } : {}),
    requirements: details?.requirements ?? [],
    responsibilities: details?.responsibilities ?? [],
    applyType: route.type,
    ...(route.url ? { applyUrl: route.url } : {}),
    ...(route.atsHost ? { atsHost: route.atsHost } : {}),
    effort: route.effort,
    createdAt: now,
    updatedAt: now,
  };
  return { job, provenance: { source, sourceName, retrievedAt: now, url: card.url } };
}

const ATS_HOST =
  /(greenhouse|lever|workday|myworkdayjobs|ashby|smartrecruiters|icims|taleo|successfactors|oraclecloud|jobvite|workable|zohorecruit|keka|darwinbox)/i;

function routeFor(card: RawJobCard, details: JobDetails | undefined): ApplyRoute {
  if (details?.applyType)
    return {
      type: details.applyType,
      ...(details.applyUrl ? { url: details.applyUrl } : {}),
      ...(details.atsHost ? { atsHost: details.atsHost } : {}),
      effort: details.applyType === 'easy-apply' ? 'low' : 'medium',
    };
  const target = details?.applyUrl ?? card.url;
  const host = (() => {
    try {
      return new URL(target).host;
    } catch {
      return '';
    }
  })();
  const ats = ATS_HOST.exec(host)?.[1];
  if (ats) return { type: 'ats', url: target, atsHost: host, effort: 'medium' };
  return { type: 'unknown', url: target, effort: 'unknown' };
}

/* ---------- LinkedIn (Disabled under v0.62.0 Compliance Boundary) ---------- */
export const linkedinAdapter = (
  _collect?: (url: string, query: SearchQuery, signal: AbortSignal) => Promise<RawJobCard[]>,
  _probe?: () => Promise<Health>,
): SourceAdapter => ({
  id: 'linkedin',
  name: 'LinkedIn Jobs (Disabled)',
  hosts: [],
  async search() {
    throw new LinkedInRestrictedError('job-search-dom', LINKEDIN_COMPLIANCE_NOTICE);
  },
  async readDetails() {
    return {};
  },
  normalise(card, details, now) {
    return toJob('linkedin', 'LinkedIn Jobs', card, details, routeFor(card, details), now);
  },
  async checkAvailability() {
    return { state: 'unknown' as Availability, observedAt: Date.now() };
  },
  resolveApplyRoute(card, details) {
    return routeFor(card, details);
  },
  async healthCheck() {
    return { state: 'unavailable', message: LINKEDIN_COMPLIANCE_NOTICE, lastCheckedAt: Date.now() };
  },
});

/* ---------- Public ATS Board Discovery Adapters ---------- */
function publicAtsAdapter(
  id: PublicAtsBoardProvider,
  name: string,
  hosts: string[],
  boards: PublicBoardTarget[] = [],
  fetcher: typeof fetch = fetch,
): SourceAdapter {
  const providerBoards = boards.filter(b => b.provider === id);
  return {
    id,
    name,
    hosts,
    async search(query, signal) {
      if (!providerBoards.length) return [];
      const cards: RawJobCard[] = [];
      const termRegexes = query.terms.filter(Boolean).map(t => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
      for (const b of providerBoards) {
        signal.throwIfAborted();
        const res = await fetchPublicAtsBoard(b, signal, fetcher);
        for (const job of res.jobs) {
          const text = `${job.title} ${job.location} ${job.description ?? ''}`;
          const termOk = !termRegexes.length || termRegexes.some(re => re.test(text));
          const locOk =
            !query.location.trim() || text.toLowerCase().includes(query.location.trim().toLowerCase()) || job.workMode === 'remote';
          if (termOk && locOk) {
            cards.push({
              sourceJobId: job.sourceId,
              title: job.title,
              company: job.companyName,
              location: job.location,
              url: job.canonicalUrl,
              ...(job.postedAt ? { postedAt: job.postedAt } : {}),
              ...(job.description ? { extra: { description: job.description } } : {}),
            });
          }
        }
      }
      return query.limit ? cards.slice(0, query.limit) : cards;
    },
    async readDetails(card) {
      return card.extra?.description ? { description: card.extra.description } : {};
    },
    normalise(card, details, now = Date.now()) {
      const job = normalizePortalCard(id, name, card, details, now);
      return { job, provenance: { source: id, sourceName: name, retrievedAt: now, url: card.url } };
    },
    async checkAvailability() {
      return { state: 'unknown' as Availability, observedAt: Date.now() };
    },
    resolveApplyRoute(card, details) {
      return routeFor(card, details);
    },
    async healthCheck() {
      return {
        state: 'ready',
        message: `${name} public job board API ready (${providerBoards.length} board${providerBoards.length === 1 ? '' : 's'} configured).`,
        lastCheckedAt: Date.now(),
      };
    },
  };
}

/* ---------- Supported ATS & India Portal Preparation / Clipping Adapters ---------- */
function portalClipAdapter(id: SourceId, name: string, hosts: string[]): SourceAdapter {
  return {
    id,
    name,
    hosts,
    async search() {
      return [];
    },
    async readDetails() {
      return {};
    },
    normalise(card, details, now = Date.now()) {
      const job = normalizePortalCard(id, name, card, details, now);
      return { job, provenance: { source: id, sourceName: name, retrievedAt: now, url: card.url, query: 'User-clipped / manual entry' } };
    },
    async checkAvailability() {
      return { state: 'unknown' as Availability, observedAt: Date.now() };
    },
    resolveApplyRoute(card, details) {
      return routeFor(card, details);
    },
    async healthCheck() {
      return { state: 'ready', message: `${name}: user-initiated clipping & application preparation ready.`, lastCheckedAt: Date.now() };
    },
  };
}

export const greenhouseAdapter = (boards?: PublicBoardTarget[], fetcher?: typeof fetch): SourceAdapter =>
  publicAtsAdapter('greenhouse', 'Greenhouse Boards', ['https://boards-api.greenhouse.io/*'], boards, fetcher);
export const leverAdapter = (boards?: PublicBoardTarget[], fetcher?: typeof fetch): SourceAdapter =>
  publicAtsAdapter('lever', 'Lever Postings', ['https://api.lever.co/*'], boards, fetcher);
export const ashbyAdapter = (boards?: PublicBoardTarget[], fetcher?: typeof fetch): SourceAdapter =>
  publicAtsAdapter('ashby', 'Ashby Job Boards', ['https://api.ashbyhq.com/*'], boards, fetcher);
export const smartrecruitersAdapter = (boards?: PublicBoardTarget[], fetcher?: typeof fetch): SourceAdapter =>
  publicAtsAdapter('smartrecruiters', 'SmartRecruiters', ['https://api.smartrecruiters.com/*'], boards, fetcher);
export const workableAdapter = (boards?: PublicBoardTarget[], fetcher?: typeof fetch): SourceAdapter =>
  publicAtsAdapter('workable', 'Workable', ['https://apply.workable.com/*'], boards, fetcher);

export const internshalaAdapter = (): SourceAdapter => portalClipAdapter('internshala', 'Internshala', ['https://internshala.com/*']);
export const naukriAdapter = (): SourceAdapter => portalClipAdapter('naukri', 'Naukri', ['https://www.naukri.com/*']);
export const instahyreAdapter = (): SourceAdapter => portalClipAdapter('instahyre', 'Instahyre', ['https://www.instahyre.com/*']);
export const wellfoundAdapter = (): SourceAdapter => portalClipAdapter('wellfound', 'Wellfound', ['https://wellfound.com/*']);
export const unstopAdapter = (): SourceAdapter => portalClipAdapter('unstop', 'Unstop', ['https://unstop.com/*']);
export const supersetAdapter = (): SourceAdapter => portalClipAdapter('superset', 'Superset', ['https://app.joinsuperset.com/*']);
export const cutshortAdapter = (): SourceAdapter => portalClipAdapter('cutshort', 'Cutshort', ['https://cutshort.io/*']);
export const hiristAdapter = (): SourceAdapter => portalClipAdapter('hirist', 'Hirist', ['https://www.hirist.tech/*']);
export const iimjobsAdapter = (): SourceAdapter => portalClipAdapter('iimjobs', 'IIMJobs', ['https://www.iimjobs.com/*']);
export const founditAdapter = (): SourceAdapter => portalClipAdapter('foundit', 'Foundit', ['https://www.foundit.in/*']);
export const recruiteeAdapter = (): SourceAdapter => portalClipAdapter('recruitee', 'Recruitee', []);
export const personioAdapter = (): SourceAdapter => portalClipAdapter('personio', 'Personio', []);
export const ripplingAdapter = (): SourceAdapter => portalClipAdapter('rippling', 'Rippling', []);
export const teamtailorAdapter = (): SourceAdapter => portalClipAdapter('teamtailor', 'Teamtailor', []);
export const breezyAdapter = (): SourceAdapter => portalClipAdapter('breezy', 'Breezy HR', []);

/* ---------- a job the person pasted in ---------- */
export const userUrlAdapter = (): SourceAdapter => ({
  id: 'user-url',
  name: 'Job you added',
  hosts: [],
  async search() {
    return [];
  },
  async readDetails() {
    return {};
  },
  normalise(card, details, now) {
    const result = toJob('user-url', 'Job you added', card, details, routeFor(card, details), now);
    return { ...result, provenance: { ...result.provenance, query: 'Added by you' } };
  },
  async checkAvailability() {
    return { state: 'unknown' as Availability, observedAt: Date.now() };
  },
  resolveApplyRoute(card, details) {
    return routeFor(card, details);
  },
  async healthCheck() {
    return {
      state: 'ready',
      message: 'Paste a job link or clip any open portal tab to add it to your pipeline.',
      lastCheckedAt: Date.now(),
    };
  },
});

export interface RegistryOptions {
  collectLinkedin?: (url: string, query: SearchQuery, signal: AbortSignal) => Promise<RawJobCard[]>;
  linkedinHealth?: () => Promise<Health>;
  publicBoards?: PublicBoardTarget[];
  fetcher?: typeof fetch;
  enabled?: SourceId[];
}

export function registry(options: RegistryOptions = {}): SourceAdapter[] {
  const all: SourceAdapter[] = [
    greenhouseAdapter(options.publicBoards, options.fetcher),
    leverAdapter(options.publicBoards, options.fetcher),
    ashbyAdapter(options.publicBoards, options.fetcher),
    smartrecruitersAdapter(options.publicBoards, options.fetcher),
    workableAdapter(options.publicBoards, options.fetcher),
    recruiteeAdapter(),
    personioAdapter(),
    ripplingAdapter(),
    teamtailorAdapter(),
    breezyAdapter(),
    naukriAdapter(),
    internshalaAdapter(),
    instahyreAdapter(),
    wellfoundAdapter(),
    unstopAdapter(),
    supersetAdapter(),
    cutshortAdapter(),
    hiristAdapter(),
    iimjobsAdapter(),
    founditAdapter(),
    userUrlAdapter(),
    linkedinAdapter(options.collectLinkedin, options.linkedinHealth),
  ];
  return options.enabled ? all.filter(a => options.enabled!.includes(a.id)) : all;
}
