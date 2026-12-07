/**
 * The source registry, and the adapters behind it.
 *
 * LinkedIn is the one that actually searches today: it wraps the existing discovery flow, which already knows how
 * to read job cards. The other four are declared with honest health states rather than left out. That matters for
 * two reasons — the sources screen can show the person exactly what is and is not connected, and the work of
 * adding a board later is writing one adapter rather than threading a new code path through the engine.
 *
 * Recognising a host for form-filling is not the same as discovering jobs from it. The application engine already
 * handles Naukri and Wellfound pages the person opens; that is why their adapters report `not-implemented` for
 * search instead of pretending to be connected.
 */

import { jobsSearchUrl, MAX_PAGES_PER_TERM, PAGE_CEILING } from '../../shared/jobsearch';
import { normalizeTitle, type Availability, type Job } from '../../shared/domain/job';
import {
  hashText,
  notImplemented,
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

export * from './contract';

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
    ...(card.employerRequisitionId ? { employerRequisitionId: card.employerRequisitionId } : {}),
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
    ...(card.snippet ? { networkHint: card.snippet.slice(0, 120) } : {}),
    ...(card.signals && Object.keys(card.signals).length ? { boardSignals: card.signals } : {}),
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
  // The card's own "Easy Apply" badge settles the route without opening the posting. Without it every LinkedIn
  // job came through as "unknown" effort, which is why the apply route was blank on every row of the Jobs screen.
  if (card.extra?.easyApply === 'true') return { type: 'easy-apply', url: card.url, effort: 'low' };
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

/* ---------- LinkedIn ---------- */
/**
 * Wraps the discovery that already exists. The search itself runs in the content script against the person's own
 * signed-in session, so this adapter builds the query and reports health; the cards come back through the
 * existing flow rather than through a fetch from the background, which LinkedIn would refuse anyway.
 */
export const linkedinAdapter = (
  collect: (url: string, query: SearchQuery, signal: AbortSignal) => Promise<RawJobCard[]>,
  probe: () => Promise<Health>,
): SourceAdapter => ({
  id: 'linkedin',
  name: 'LinkedIn Jobs',
  // The search runs in a rendered page in the person's own signed-in session, so it costs a worker tab and must be
  // queued rather than run alongside other tab sources.
  kind: 'tab',
  tabCost: 1,
  hosts: ['https://www.linkedin.com/*'],
  /**
   * Walks each term's result pages until a page adds nothing, the page bound is reached, or the caller's limit is
   * met. Three stop conditions rather than one, because LinkedIn answers an exhausted offset in more than one way:
   * an empty list, and a repeat of the page already read. Identity is the listing id where there is one, so a card
   * reached through a different tracking URL is still recognised as already held.
   */
  async search(query, signal) {
    const cards: RawJobCard[] = [];
    const seen = new Set<string>();
    const pages = Math.max(1, Math.min(query.maxPages ?? MAX_PAGES_PER_TERM, PAGE_CEILING));
    const keyOf = (card: RawJobCard): string => card.sourceJobId ?? card.url;
    /** The set of listings a page held, order-independent, used only to recognise the same page served twice. */
    const signatureOf = (batch: readonly RawJobCard[]): string => [...batch.map(keyOf)].sort().join('|');

    for (const term of query.terms.slice(0, 6)) {
      /*
       * Exhaustion is judged per term against the previous page of that same term, never against the global set of
       * everything found so far. The parallel titles a plan generates overlap heavily by design — "product intern"
       * and "product operations intern" return many of the same listings — so a term whose first page is entirely
       * jobs another term already found is a normal overlap, not the end of its results. Stopping there would have
       * left page two of almost every term unread and made pagination worthless.
       */
      let previous = '';
      for (let page = 0; page < pages; page++) {
        signal.throwIfAborted();
        /*
         * A page that fails must not throw away the pages that succeeded.
         *
         * The rule is: if nothing at all has been collected yet, the failure is the search's failure and has to
         * reach the caller, which is how an account-level problem such as a verification demand still surfaces.
         * Once there is something in hand, a failed page ends that term quietly and the results already read are
         * returned. A search that found forty listings and then lost a page should present the forty.
         */
        let batch: RawJobCard[];
        try {
          batch = await collect(jobsSearchUrl(term, query.location, page), query, signal);
        } catch (error) {
          if (signal.aborted || !cards.length) throw error;
          break;
        }
        if (!batch.length) break; // no results at this depth: this term is finished
        const signature = signatureOf(batch);
        if (signature === previous) break; // LinkedIn served the same page again; there is nothing deeper
        previous = signature;
        for (const card of batch) {
          const key = keyOf(card);
          if (seen.has(key)) continue;
          seen.add(key);
          cards.push(card);
        }
        if (query.limit && cards.length >= query.limit) break;
      }
      if (query.limit && cards.length >= query.limit) break;
    }
    return query.limit ? cards.slice(0, query.limit) : cards;
  },
  async readDetails() {
    // The job description is read from the page by the content script when the application opens it.
    return {};
  },
  normalise(card, details, now) {
    return toJob('linkedin', 'LinkedIn Jobs', card, details, this.resolveApplyRoute(card, details), now);
  },
  async checkAvailability(card) {
    // Nothing here can see the page, so the honest answer is unknown. Guessing "closed" would drop a live job.
    void card;
    return { state: 'unknown' as Availability, observedAt: Date.now() };
  },
  resolveApplyRoute(card, details) {
    if (/easy apply/i.test(`${card.snippet ?? ''} ${card.extra?.applyType ?? ''}`))
      return { type: 'easy-apply', url: card.url, effort: 'low' };
    return routeFor(card, details);
  },
  healthCheck: probe,
});

/* ---------- sources declared but not yet searching ---------- */
function placeholder(id: SourceId, name: string, hosts: string[]): SourceAdapter {
  return {
    id,
    name,
    // Declared as the kind it would be once connected, so enabling one needs no change to the orchestrator.
    kind: 'tab',
    tabCost: 1,
    hosts,
    async search() {
      throw new Error(`${name} discovery is not connected yet.`);
    },
    async readDetails() {
      return {};
    },
    normalise(card, details, now) {
      return toJob(id, name, card, details, routeFor(card, details), now);
    },
    async checkAvailability() {
      return { state: 'unknown' as Availability, observedAt: Date.now() };
    },
    resolveApplyRoute(card, details) {
      return routeFor(card, details);
    },
    async healthCheck() {
      return notImplemented(name);
    },
  };
}

export const internshalaAdapter = (): SourceAdapter => placeholder('internshala', 'Internshala', ['https://internshala.com/*']);
export const naukriAdapter = (): SourceAdapter => placeholder('naukri', 'Naukri', ['https://www.naukri.com/*']);
export const instahyreAdapter = (): SourceAdapter => placeholder('instahyre', 'Instahyre', ['https://www.instahyre.com/*']);
export const wellfoundAdapter = (): SourceAdapter => placeholder('wellfound', 'Wellfound', ['https://wellfound.com/*']);

/* ---------- a job the person pasted in ---------- */
/**
 * One URL the person supplied. It reads only that page, and its provenance says the person chose it — which is
 * what distinguishes it from a scrape and is why it needs no source-wide host permission.
 */
export const userUrlAdapter = (): SourceAdapter => ({
  id: 'user-url',
  name: 'Job you added',
  // Reads only the one page the person supplied, through the same tab machinery.
  kind: 'tab',
  tabCost: 1,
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
    return { state: 'ready', message: 'Paste a job link and it is added to the queue.', lastCheckedAt: Date.now() };
  },
});

export interface RegistryOptions {
  collectLinkedin: (url: string, query: SearchQuery, signal: AbortSignal) => Promise<RawJobCard[]>;
  linkedinHealth: () => Promise<Health>;
  /**
   * Live adapters for other job sites, built by the background from the sites the person turned on and is signed
   * in to. Each replaces that site's placeholder; sites not passed keep reporting `not-implemented` honestly.
   */
  others?: SourceAdapter[];
  enabled?: SourceId[];
}

export function registry(options: RegistryOptions): SourceAdapter[] {
  const live = new Map((options.others ?? []).map(a => [a.id, a]));
  const all: SourceAdapter[] = [
    linkedinAdapter(options.collectLinkedin, options.linkedinHealth),
    ...(options.others ?? []),
    ...[internshalaAdapter(), naukriAdapter(), instahyreAdapter(), wellfoundAdapter()].filter(a => !live.has(a.id)),
    userUrlAdapter(),
  ];
  return options.enabled ? all.filter(a => options.enabled!.includes(a.id)) : all;
}
