/**
 * The job-source adapter contract (specification 7.3).
 *
 * Every source sits behind the same six operations so the discovery engine never knows which board it is talking
 * to. The reason is in specification 26.1: one site changing its markup must not break the campaign. An adapter
 * that fails reports its own health and is skipped; the others carry on.
 *
 * Two contract rules are load-bearing. `checkAvailability` may return `unknown` and must never invent `closed` —
 * a job wrongly marked closed is silently dropped from the person's search. And `normalise` returns provenance
 * with every record, because a job whose origin cannot be shown cannot be trusted or re-checked.
 */

import type { ApplyType, Availability, Compensation, EmploymentType, Job, Seniority, WorkMode } from '../../shared/domain/job';

export type SourceId =
  'linkedin' | 'internshala' | 'naukri' | 'instahyre' | 'wellfound' | 'foundit' | 'indeed' | 'cutshort' | 'glassdoor' | 'user-url';

export interface SearchQuery {
  terms: string[];
  location: string;
  employmentType?: EmploymentType;
  workMode?: WorkMode;
  seniority?: Seniority;
  postedWithinDays?: number;
  /**
   * For the other job sites: whether the seeker wants internships and is at the start of their career, and how
   * recent a listing must be. Each site's own filters are set from it, and what they let through is screened.
   */
  sitePrefs?: { intern: boolean; entry: boolean; days: number };
  /** How many results this source should return at most, so one board cannot swamp the pool. */
  limit?: number;
  /**
   * How many result pages to walk per search term. Bounded on purpose: an unbounded crawl is both slow and the
   * kind of traffic pattern a job board notices. Adapters clamp this to their own ceiling.
   */
  maxPages?: number;
}

/** What a board gives before normalisation: whatever it happens to carry, nothing assumed. */
export interface BoardSignals {
  /** The person already applied through the board. */
  applied?: boolean;
  viewed?: boolean;
  saved?: boolean;
  /** The board says the poster is reading applications. */
  activelyReviewing?: boolean;
  earlyApplicant?: boolean;
  verified?: boolean;
}

export interface RawJobCard {
  sourceJobId?: string;
  /**
   * The employer's own requisition number, where the board publishes one. Distinct from `sourceJobId`, which is the
   * board's id for its own listing: two boards carrying one vacancy disagree on the latter and agree on this.
   */
  employerRequisitionId?: string;
  title: string;
  company: string;
  location?: string;
  url: string;
  postedText?: string;
  postedAt?: number;
  snippet?: string;
  compensationText?: string;
  employmentTypeText?: string;
  /** Anything source-specific worth keeping for the detail read. */
  extra?: Record<string, string>;
  /**
   * What the board's own listing card says about this job, where it says anything. Boards publish state the
   * ranking pass cannot work out for itself -- whether this person already applied, whether the poster is still
   * reading applications -- and it costs nothing to read, because the card has been parsed already.
   */
  signals?: BoardSignals;
}

export interface JobDetails {
  description?: string;
  requirements?: string[];
  responsibilities?: string[];
  compensation?: Compensation;
  employmentType?: EmploymentType;
  workMode?: WorkMode;
  durationMonths?: number;
  deadline?: number;
  applyType?: ApplyType;
  applyUrl?: string;
  atsHost?: string;
}

export interface Provenance {
  source: SourceId;
  sourceName: string;
  query?: string;
  retrievedAt: number;
  url: string;
}

export type HealthState = 'ready' | 'needs-sign-in' | 'rate-limited' | 'unavailable' | 'not-implemented';

export interface Health {
  state: HealthState;
  /** Said in the person's words, because this appears on the sources screen. */
  message: string;
  lastCheckedAt: number;
  lastSuccessAt?: number;
}

export interface ApplyRoute {
  type: ApplyType;
  url?: string;
  atsHost?: string;
  effort: 'low' | 'medium' | 'high' | 'unknown';
}

/**
 * How an adapter does its work, which is what the orchestrator schedules on.
 *
 * `fetch` adapters make HTTP requests from the service worker and cost nothing but network, so they run together.
 * `tab` adapters need a real rendered page in a browser tab, and tabs are the scarcest resource this extension
 * has: each one is a renderer process, the ceiling is two or three depending on free memory, and the ranking pass
 * already competes for them. Running several tab adapters at once would thrash, so they are queued instead.
 */
export type AdapterKind = 'fetch' | 'tab';

export interface SourceAdapter {
  id: SourceId;
  /** What this adapter needs to run. The orchestrator will not schedule a `tab` adapter as if it were free. */
  kind: AdapterKind;
  /** Tabs one search occupies at a time. Only meaningful for `kind: 'tab'`; defaults to 1. */
  tabCost?: number;
  name: string;
  /** Hosts this adapter needs access to, requested only when the person turns the source on. */
  hosts: string[];
  search(query: SearchQuery, signal: AbortSignal): Promise<RawJobCard[]>;
  readDetails(card: RawJobCard, signal: AbortSignal): Promise<JobDetails>;
  normalise(card: RawJobCard, details: JobDetails | undefined, now?: number): { job: Job; provenance: Provenance };
  checkAvailability(card: RawJobCard, signal: AbortSignal): Promise<{ state: Availability; observedAt: number }>;
  resolveApplyRoute(card: RawJobCard, details: JobDetails | undefined): ApplyRoute;
  healthCheck(): Promise<Health>;
}

/* ---------- shared helpers every adapter may use ---------- */
export const hashText = (text: string): string => {
  // A small non-cryptographic hash, used only to tell two descriptions apart for deduplication.
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
};

const RELATIVE = /(\d+)\s*(minute|hour|day|week|month)s?\s*ago/i;
const UNIT_MS: Record<string, number> = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000, month: 2_592_000_000 };

/** Boards write dates as "3 days ago" or "Posted 2 weeks ago". Anything unparseable stays undefined, not today. */
export function parsePosted(text: string | undefined, now = Date.now()): number | undefined {
  if (!text) return undefined;
  if (/just now|today|hours? ago|minutes? ago/i.test(text) && !RELATIVE.test(text)) return now;
  const m = RELATIVE.exec(text);
  if (m) {
    const unit = UNIT_MS[m[2]!.toLowerCase()];
    if (unit) return now - Number(m[1]) * unit;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const CURRENCY: Record<string, string> = { '₹': 'INR', $: 'USD', '£': 'GBP', '€': 'EUR' };

/**
 * Reads a pay range out of the text a board shows. The original string is always kept beside the numbers: a
 * parsed figure that nobody can check against the source is worse than no figure at all.
 */
export function parseCompensation(text: string | undefined): Compensation | undefined {
  if (!text?.trim()) return undefined;
  const raw = text.trim();
  const symbol = Object.keys(CURRENCY).find(s => raw.includes(s));
  const currency = symbol ? CURRENCY[symbol] : /\bINR|\bRs\.?/i.test(raw) ? 'INR' : undefined;
  const period: Compensation['period'] = /month|\/mo\b|p\.?m\b/i.test(raw)
    ? 'month'
    : /year|annum|\/yr\b|p\.?a\b|lpa/i.test(raw)
      ? 'year'
      : /hour|\/hr\b/i.test(raw)
        ? 'hour'
        : undefined;
  const scale = /lakh|lpa|\bL\b/i.test(raw) ? 100_000 : /crore/i.test(raw) ? 10_000_000 : 1;
  const numbers = [...raw.matchAll(/(\d[\d,]*(?:\.\d+)?)/g)]
    .map(m => Number(m[1]!.replace(/,/g, '')) * scale)
    .filter(n => Number.isFinite(n));
  return {
    ...(numbers.length ? { min: Math.min(...numbers) } : {}),
    ...(numbers.length > 1 ? { max: Math.max(...numbers) } : numbers.length ? { max: numbers[0]! } : {}),
    ...(currency ? { currency } : {}),
    ...(period ? { period } : {}),
    raw,
  };
}

export function parseEmploymentType(text: string | undefined): EmploymentType {
  if (!text) return 'unknown';
  if (/intern/i.test(text)) return 'internship';
  if (/part[\s-]?time/i.test(text)) return 'part-time';
  if (/contract|temporary|freelance/i.test(text)) return 'contract';
  if (/graduate (programme|program)|trainee programme/i.test(text)) return 'graduate-programme';
  if (/full[\s-]?time|permanent/i.test(text)) return 'full-time';
  return 'unknown';
}

export function parseWorkMode(text: string | undefined): WorkMode {
  if (!text) return 'unknown';
  if (/\bremote\b|work from home|\bwfh\b/i.test(text)) return 'remote';
  if (/\bhybrid\b/i.test(text)) return 'hybrid';
  if (/\bon[\s-]?site\b|\bin[\s-]?office\b/i.test(text)) return 'onsite';
  return 'unknown';
}

export function parseSeniority(title: string): Seniority {
  if (/\bintern(ship)?\b|\btrainee\b/i.test(title)) return 'intern';
  if (/\b(lead|head|principal|director|vp)\b/i.test(title)) return 'lead';
  if (/\b(senior|sr\.?|staff)\b/i.test(title)) return 'senior';
  if (/\b(junior|jr\.?|associate|graduate|entry|fresher)\b/i.test(title)) return 'entry';
  return 'unknown';
}

export const notImplemented = (name: string, now = Date.now()): Health => ({
  state: 'not-implemented',
  message: `${name} discovery is not connected yet. Jobs from this source can still be applied for if you open them yourself.`,
  lastCheckedAt: now,
});

/* ---------- running several sources at once ---------- */
/**
 * What happened to one source in one search. `outcome` exists because an empty `cards` array means two completely
 * different things — a board that genuinely has nothing, and a board that failed — and reporting both as success
 * is how a broken adapter turns into "no jobs found" and nobody notices for a month.
 */
export type RunOutcome = 'ok' | 'skipped' | 'error' | 'timeout' | 'cancelled';

export interface SourceRun {
  source: SourceId;
  kind: AdapterKind;
  cards: RawJobCard[];
  health: Health;
  outcome: RunOutcome;
  error?: string;
  /** Wall-clock milliseconds this source took, for the per-source yield reporting on the sources screen. */
  tookMs: number;
}

export interface SearchAllOptions {
  /**
   * How many `tab` adapters may hold a tab at once. The caller passes the live worker ceiling, which is recomputed
   * from free memory, so this module never has to know about the memory governor. Defaults to 1, the safe value.
   */
  tabConcurrency?: number;
  /** Per-source ceiling. A board that hangs must not hold up the ones that answered. */
  timeoutMs?: number;
  /** Called as each source settles, so the UI can show results arriving rather than waiting for the slowest. */
  onRun?: (run: SourceRun) => void;
}

const DEFAULT_TIMEOUT_MS = 90_000;

/** Resolves to `'timeout'` rather than throwing, so a hung source is distinguishable from a broken one. */
async function withTimeout<T>(work: Promise<T>, ms: number): Promise<{ ok: true; value: T } | { ok: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<{ ok: false }>(resolve => {
    timer = setTimeout(() => resolve({ ok: false }), ms);
  });
  try {
    return await Promise.race([work.then(value => ({ ok: true as const, value })), expiry]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Searches every enabled source and returns what each one gave, in the order the adapters were passed regardless of
 * which finished first, so a caller can rely on the shape of the result.
 *
 * Scheduling is by capability, not uniform. `fetch` adapters all start at once because they cost only network.
 * `tab` adapters queue behind a permit count the caller supplies from the live worker ceiling: a tab is a renderer
 * process, two or three is the whole budget, and the description-ranking pass wants them too. A uniform
 * `Promise.all` over four tab adapters would open eight tabs and read none of them reliably, which is the specific
 * failure this replaces.
 *
 * A thrown adapter becomes a failed run carrying its message. This function never rejects, because one board being
 * down must not end the search.
 */
export async function searchAll(
  adapters: readonly SourceAdapter[],
  query: SearchQuery,
  signal: AbortSignal,
  options: SearchAllOptions = {},
): Promise<SourceRun[]> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const permits = Math.max(1, Math.floor(options.tabConcurrency ?? 1));
  const runs = new Array<SourceRun>(adapters.length);

  const settle = (index: number, run: SourceRun): void => {
    runs[index] = run;
    try {
      options.onRun?.(run);
    } catch {
      /* a reporting callback must never fail a search */
    }
  };

  const runOne = async (adapter: SourceAdapter, index: number): Promise<void> => {
    const started = Date.now();
    const base = { source: adapter.id, kind: adapter.kind, cards: [] as RawJobCard[] };
    const fail = (outcome: RunOutcome, state: HealthState, message: string): void =>
      settle(index, {
        ...base,
        health: { state, message, lastCheckedAt: Date.now() },
        outcome,
        error: message,
        tookMs: Date.now() - started,
      });

    if (signal.aborted) {
      fail('cancelled', 'unavailable', 'The search was stopped.');
      return;
    }
    try {
      const health = await adapter.healthCheck();
      if (health.state !== 'ready') {
        // Not an error: the source told us it cannot run, and its own message is the one worth showing.
        settle(index, { ...base, health, outcome: 'skipped', tookMs: Date.now() - started });
        return;
      }
      const result = await withTimeout(adapter.search(query, signal), timeoutMs);
      if (!result.ok) {
        fail('timeout', 'unavailable', `${adapter.name} did not answer in time.`);
        return;
      }
      settle(index, {
        ...base,
        cards: result.value,
        health: { ...health, lastSuccessAt: Date.now() },
        outcome: 'ok',
        tookMs: Date.now() - started,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'This source could not be searched.';
      if (signal.aborted) fail('cancelled', 'unavailable', message);
      else fail('error', 'unavailable', message);
    }
  };

  const indexed = adapters.map((adapter, index) => ({ adapter, index }));
  const fetchers = indexed.filter(x => x.adapter.kind !== 'tab');
  const tabbed = indexed.filter(x => x.adapter.kind === 'tab');

  // Fetch adapters: all at once. Tab adapters: a fixed number of workers draining a shared queue, so the tab
  // ceiling holds however many tab adapters are enabled, and a cancelled search starts no further ones.
  const queue = [...tabbed];
  const worker = async (): Promise<void> => {
    for (;;) {
      const next = queue.shift();
      if (!next) return;
      if (signal.aborted) {
        settle(next.index, {
          source: next.adapter.id,
          kind: next.adapter.kind,
          cards: [],
          health: { state: 'unavailable', message: 'The search was stopped.', lastCheckedAt: Date.now() },
          outcome: 'cancelled',
          error: 'The search was stopped.',
          tookMs: 0,
        });
        continue;
      }
      await runOne(next.adapter, next.index);
    }
  };

  await Promise.all([
    ...fetchers.map(x => runOne(x.adapter, x.index)),
    ...Array.from({ length: Math.min(permits, Math.max(tabbed.length, 1)) }, () => worker()),
  ]);
  return runs;
}

/** Totals for the status line: what was searched, what answered, what broke. */
export function summariseRuns(runs: readonly SourceRun[]): {
  cards: number;
  ok: number;
  failed: number;
  skipped: number;
  bySource: Record<string, number>;
} {
  const bySource: Record<string, number> = {};
  let cards = 0,
    ok = 0,
    failed = 0,
    skipped = 0;
  for (const run of runs) {
    bySource[run.source] = run.cards.length;
    cards += run.cards.length;
    if (run.outcome === 'ok') ok += 1;
    else if (run.outcome === 'skipped') skipped += 1;
    else failed += 1;
  }
  return { cards, ok, failed, skipped, bySource };
}
