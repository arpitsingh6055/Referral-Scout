/**
 * Discovery memory: what the extension has already shown the person, so a second search surfaces what is new.
 *
 * The problem this solves. Until now the only history a search consulted was `referralJobs` — the jobs the person
 * ticked. A job that was displayed and not ticked left no trace anywhere the search could read, so it came back in
 * every later search. `shortlist()` was being asked to suppress on *pursuit* when the product needs suppression on
 * *presentation*; those are different facts and only one of them was being recorded.
 *
 * Why presentation and not storage. The `jobs` store has always accumulated every job it saw, but a row in it only
 * proves the background worker retrieved a listing. Ranking may have dropped it before the person ever saw it, and
 * suppressing on a row would hide jobs that were never shown — the opposite failure. So this module records one
 * fact, at one moment: the listing entered the list the person was asked to choose from.
 *
 * Identity. Nothing new is invented here. `dedupeKey` in ./job already implements the hierarchy — the source's own
 * id, then the canonical URL, then a company/title/place/type/description fingerprint — and it is already tested.
 * This module calls it twice per listing: once with the strong signals for an `identityKey`, and once with them
 * withheld so it falls through to the fingerprint, for a `groupKey`. The first decides whether this is the same
 * listing; the second whether it may be the same opening reached by another address or another board.
 *
 * The conservative rule. A fingerprint match alone is NOT enough to hide a job. Two genuine requisitions for
 * "Product Manager" at one employer in one city share a fingerprint whenever neither carries a description hash,
 * and hiding the second would cost the person a job they would have applied for. So a fingerprint match is only
 * allowed to suppress when both sides carry a description hash and the hashes agree. Short of that the listing is
 * classified `possible-duplicate`, kept in the results and flagged — preserved, never silently discarded.
 */

import { canonicalCompany, canonicalJobUrl, cityKey, dedupeKey, normalizeTitle } from './job';

/** What the person is asked to judge: one listing on one board, as it was seen. */
export interface JobIdentityInput {
  company: string;
  title: string;
  location: string;
  /** The board it came from: 'linkedin', 'naukri', … Never assume LinkedIn. */
  source?: string | undefined;
  /** The board's own id for the listing, where it has one. */
  sourceJobId?: string | undefined;
  /**
   * The employer's own requisition number. Stronger than the board's listing id, because every board carrying the
   * vacancy quotes the same one. Resolved against the employer, never on its own.
   */
  employerRequisitionId?: string | undefined;
  url?: string | undefined;
  employmentType?: string | undefined;
  descriptionHash?: string | undefined;
  postedAt?: number | undefined;
}

export interface JobIdentity {
  /** This listing. Stable across searches; distinct for two genuine requisitions. */
  identityKey: string;
  /**
   * The employer's requisition, the role and the city, without the employer's *name*.
   *
   * `identityKey` scopes a requisition by the employer's canonical name, which is right for never merging two
   * employers who both numbered something REQ-1 — and useless for the case the field exists for, because the
   * boards disagree on the name. Greenhouse calls Razorpay "Razorpay Software Private Limited" and LinkedIn calls
   * it "Razorpay"; `canonicalCompany` strips the suffixes but not "Software", so the two never meet. This key
   * drops the name and leans on the requisition number instead, with the role and the city as corroboration, so a
   * cross-source match needs three things to agree rather than one.
   */
  requisitionKey?: string;
  /** This opening, possibly reached by another address or board. Weaker: never suppresses on its own. */
  groupKey: string;
  /** Which arm of the hierarchy produced `identityKey`, strongest first. */
  identityKind: 'requisition' | 'source-id' | 'canonical-url' | 'fingerprint';
  canonicalUrl: string;
}

/**
 * The shortest requisition worth matching across employers on. "1" or "12" are plausible at any number of
 * companies; a five-digit Greenhouse number or a "REQ_108293-2" is not. Below this the requisition is still kept
 * on the record and still used inside one employer, it simply does not license a cross-source match.
 */
export const DISTINCTIVE_REQUISITION = 3;

const companyTokens = (key: string): Set<string> => new Set(key.split(' ').filter(Boolean));

/**
 * Whether two normalised employer names could be the same employer.
 *
 * Equality is too strict for the job this does: boards disagree on the legal form, and `canonicalCompany` strips
 * "Pvt Ltd" but not words like "Software", so Greenhouse's "razorpay software" and LinkedIn's "razorpay" never
 * meet. Containment is the honest middle: one name's words being a subset of the other's covers the suffix case
 * and still refuses to put "acme" and "globex" together. Without this, a requisition match would rest on the
 * number, the role and the city alone, and two employers who both numbered a Bengaluru product role 1001 would
 * have one of their jobs silently hidden.
 */
export function companiesCompatible(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const left = companyTokens(a);
  const right = companyTokens(b);
  if (!left.size || !right.size) return false;
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  for (const token of small) if (!large.has(token)) return false;
  return true;
}

/**
 * Both keys for one listing. `groupKey` is produced by calling `dedupeKey` with the strong signals withheld, so the
 * fingerprint arm is the one that answers — the same code path, not a second implementation of it.
 */
export function identify(input: JobIdentityInput): JobIdentity {
  const base = {
    company: input.company,
    title: input.title,
    location: input.location,
    ...(input.employmentType ? { employmentType: input.employmentType as never } : {}),
    ...(input.descriptionHash ? { descriptionHash: input.descriptionHash } : {}),
  };
  const canonical = input.url ? (canonicalJobUrl(input.url) ?? input.url) : '';
  const identityKey = dedupeKey({
    ...base,
    ...(input.employerRequisitionId ? { employerRequisitionId: input.employerRequisitionId } : {}),
    ...(input.source ? { source: input.source } : {}),
    ...(input.sourceJobId ? { sourceJobId: input.sourceJobId } : {}),
    ...(input.url ? { canonicalUrl: input.url } : {}),
  });
  const requisition = input.employerRequisitionId?.trim();
  return {
    identityKey,
    ...(requisition && requisition.length >= DISTINCTIVE_REQUISITION
      ? { requisitionKey: `rq:${requisition.toLowerCase()}|${normalizeTitle(input.title)}|${cityKey(input.location)}` }
      : {}),
    groupKey: dedupeKey(base),
    identityKind: identityKey.startsWith('req:')
      ? 'requisition'
      : input.sourceJobId && input.source
        ? 'source-id'
        : identityKey.startsWith('url:')
          ? 'canonical-url'
          : 'fingerprint',
    canonicalUrl: canonical,
  };
}

/* ---------- the record ---------- */
/**
 * One opening the extension has met, with discovery and presentation kept apart. Nothing here ever expires: the
 * person asked not to be shown the same job twice, and an expiry would quietly break that promise months later.
 */
export interface SeenJob {
  /** `identityKey`. The store is keyed on it. */
  id: string;
  groupKey: string;
  identityKind: JobIdentity['identityKind'];
  /** Kept so a later source quoting the same requisition resolves to this record rather than a second one. */
  employerRequisitionId?: string;
  requisitionKey?: string;
  source: string;
  sourceJobId?: string;
  canonicalUrl: string;
  /** Every other address this same opening has been seen at, so a tracking URL is recognised next time. */
  alternateUrls: string[];
  company: string;
  companyKey: string;
  title: string;
  titleKey: string;
  location: string;
  descriptionHash?: string;
  postedAt?: number;

  /* State A/B: retrieved and recorded. Not evidence the person saw anything. */
  firstDiscoveredAt: number;
  lastDiscoveredAt: number;
  discoveryTerms: string[];

  /* State C: it entered the list the person was asked to choose from. This is what suppresses. */
  firstPresentedAt?: number;
  lastPresentedAt?: number;
  presentedCount: number;
  presentedRuns: string[];

  /* States D/E: the person's own involvement. Recorded for the UI; never required for suppression, because a job
     the person looked at and walked away from must not come back as a fresh find. */
  openedAt?: number;
  pursuedAt?: number;
  dismissedAt?: number;

  /** Times this opening reappeared under a new listing id. */
  repostCount: number;
  lastRepostAt?: number;
}

export const TERM_HISTORY = 8;
export const RUN_HISTORY = 12;
export const ALT_URL_HISTORY = 12;

const capped = (list: readonly string[], value: string | undefined, max: number): string[] => {
  if (!value) return [...list];
  const next = [value, ...list.filter(x => x !== value)];
  return next.slice(0, max);
};

/* ---------- classification ---------- */
export type SeenVerdict =
  /** Never presented. Belongs in the new-opportunities list. */
  | 'new'
  /** This exact listing has been presented before. */
  | 'seen'
  /** Presented before, and its description has changed since. */
  | 'updated'
  /** A different listing id for an opening already presented, with a matching description. */
  | 'reposted'
  /** Fingerprint matches something already presented, but the evidence is too thin to hide it. Shown, flagged. */
  | 'possible-duplicate';

export type Confidence = 'exact' | 'high' | 'possible' | 'none';

export interface Classification {
  verdict: SeenVerdict;
  confidence: Confidence;
  /** The record it matched, when it matched one. */
  match?: SeenJob;
  /** Plain words for the UI and the evidence log. */
  reason: string;
}

/** Which verdicts are kept out of the new-opportunities list. `possible-duplicate` is deliberately absent. */
export const SUPPRESSED_VERDICTS: readonly SeenVerdict[] = ['seen', 'updated', 'reposted'];
export const isSuppressed = (v: SeenVerdict): boolean => SUPPRESSED_VERDICTS.includes(v);

export interface SeenIndex {
  byIdentity: Map<string, SeenJob>;
  byUrl: Map<string, SeenJob>;
  byRequisition: Map<string, SeenJob[]>;
  byGroup: Map<string, SeenJob[]>;
  size: number;
}

/** One pass over the store, three lookup maps. Built once per search, not once per listing. */
export function buildIndex(records: readonly SeenJob[]): SeenIndex {
  const byIdentity = new Map<string, SeenJob>();
  const byUrl = new Map<string, SeenJob>();
  const byRequisition = new Map<string, SeenJob[]>();
  const byGroup = new Map<string, SeenJob[]>();
  const push = (map: Map<string, SeenJob[]>, key: string, record: SeenJob): void => {
    const held = map.get(key);
    if (held) held.push(record);
    else map.set(key, [record]);
  };
  for (const r of records) {
    byIdentity.set(r.id, r);
    if (r.canonicalUrl) byUrl.set(r.canonicalUrl, r);
    for (const u of r.alternateUrls) if (u) byUrl.set(u, r);
    if (r.requisitionKey) push(byRequisition, r.requisitionKey, r);
    push(byGroup, r.groupKey, r);
  }
  return { byIdentity, byUrl, byRequisition, byGroup, size: records.length };
}

export const emptyIndex = (): SeenIndex => buildIndex([]);

const presented = (r: SeenJob): boolean => r.presentedCount > 0;

/**
 * What this listing is, against everything already presented.
 *
 * The order matters. An exact identity match answers on its own. A URL match catches a board that changed its id
 * behind a stable address. Only then is the fingerprint consulted, and only to suppress when both descriptions are
 * known and identical — otherwise the listing stays in the results with a flag on it.
 */
export function classify(input: JobIdentityInput, index: SeenIndex): Classification {
  const id = identify(input);
  // An address that names no single job (Google's results page, saved by builds before 0.73.7) is never a match.
  const urlUsable = !!id.canonicalUrl && !/^google\.com\/search$/.test(id.canonicalUrl);
  const exact = index.byIdentity.get(id.identityKey) ?? (urlUsable ? index.byUrl.get(id.canonicalUrl!) : undefined);

  if (exact) {
    if (!presented(exact))
      return {
        verdict: 'new',
        confidence: 'exact',
        match: exact,
        reason: 'Retrieved in an earlier search but never shown to you, so it counts as new.',
      };
    if (input.descriptionHash && exact.descriptionHash && input.descriptionHash !== exact.descriptionHash)
      return { verdict: 'updated', confidence: 'exact', match: exact, reason: 'Shown before; the description has changed since.' };
    return { verdict: 'seen', confidence: 'exact', match: exact, reason: 'Already shown to you in an earlier search.' };
  }

  /*
   * The employer's requisition, matched without the employer's name but with the role and the city agreeing.
   *
   * This is the arm that makes one vacancy carried by two boards resolve to one opportunity. It sits below the
   * exact arms and above the fingerprint because a requisition number is real evidence an employer published,
   * not an inference from how a listing happens to be worded.
   */
  if (id.requisitionKey) {
    const incomingCompany = canonicalCompany(input.company);
    const byRequisition = (index.byRequisition.get(id.requisitionKey) ?? [])
      .filter(presented)
      .filter(r => companiesCompatible(incomingCompany, r.companyKey));
    if (byRequisition.length)
      return {
        verdict: 'seen',
        confidence: 'high',
        match: byRequisition[0]!,
        reason: 'Already shown to you: the same employer requisition number, role and place, under another listing.',
      };
  }

  const group = (index.byGroup.get(id.groupKey) ?? []).filter(presented);
  if (group.length) {
    const sameDescription = input.descriptionHash
      ? group.find(r => r.descriptionHash && r.descriptionHash === input.descriptionHash)
      : undefined;
    if (sameDescription)
      return {
        verdict: 'reposted',
        confidence: 'high',
        match: sameDescription,
        reason: 'The same opening under a new listing, matched on an identical description.',
      };
    return {
      verdict: 'possible-duplicate',
      confidence: 'possible',
      match: group[0]!,
      reason: 'Same employer, role and place as something shown before, but it may be a separate opening. Kept in your results.',
    };
  }

  return { verdict: 'new', confidence: 'none', reason: 'Not seen before.' };
}

/* ---------- writing ---------- */
export interface RecordInput extends JobIdentityInput {
  term?: string | undefined;
  runId?: string | undefined;
}

/**
 * Discovery only (State B). Used for listings the engine retrieved; it says nothing about what the person saw, so
 * it can never cause suppression on its own.
 */
export function recordDiscovery(previous: SeenJob | undefined, input: RecordInput, now: number): SeenJob {
  const id = identify(input);
  const base: SeenJob = previous ?? {
    id: id.identityKey,
    groupKey: id.groupKey,
    identityKind: id.identityKind,
    source: input.source ?? 'unknown',
    canonicalUrl: id.canonicalUrl,
    alternateUrls: [],
    company: input.company,
    companyKey: canonicalCompany(input.company),
    title: input.title,
    titleKey: normalizeTitle(input.title),
    location: input.location,
    firstDiscoveredAt: now,
    lastDiscoveredAt: now,
    discoveryTerms: [],
    presentedCount: 0,
    presentedRuns: [],
    repostCount: 0,
  };
  const next: SeenJob = {
    ...base,
    lastDiscoveredAt: now,
    discoveryTerms: capped(base.discoveryTerms, input.term, TERM_HISTORY),
    // Provenance accumulates and is never replaced: the original address stays the canonical one, and every other
    // address the opening was reached at is kept so a tracking URL is recognised on sight next time.
    alternateUrls:
      id.canonicalUrl && id.canonicalUrl !== base.canonicalUrl
        ? capped(base.alternateUrls, id.canonicalUrl, ALT_URL_HISTORY)
        : base.alternateUrls,
    ...(input.sourceJobId ? { sourceJobId: input.sourceJobId } : {}),
    ...(input.employerRequisitionId ? { employerRequisitionId: input.employerRequisitionId } : {}),
    ...(id.requisitionKey ? { requisitionKey: id.requisitionKey } : {}),
    ...(input.descriptionHash ? { descriptionHash: input.descriptionHash } : {}),
    ...(input.postedAt ? { postedAt: input.postedAt } : {}),
  };
  return next;
}

/**
 * Presentation (State C): the listing entered the list the person was asked to choose from. Idempotent per run —
 * replaying the same run id, which is what a service-worker restart mid-write causes, does not inflate the count
 * or move `lastPresentedAt`.
 */
export function recordPresentation(previous: SeenJob | undefined, input: RecordInput, now: number): SeenJob {
  const base = recordDiscovery(previous, input, now);
  const runId = input.runId ?? String(now);
  if (base.presentedRuns.includes(runId)) return base;
  return {
    ...base,
    firstPresentedAt: base.firstPresentedAt ?? now,
    lastPresentedAt: now,
    presentedCount: base.presentedCount + 1,
    presentedRuns: capped(base.presentedRuns, runId, RUN_HISTORY),
  };
}

/** A new listing id for an opening already presented. Carries the history forward rather than starting a new one. */
export function recordRepost(previous: SeenJob, input: RecordInput, now: number): SeenJob {
  const id = identify(input);
  return {
    ...previous,
    repostCount: previous.repostCount + 1,
    lastRepostAt: now,
    lastDiscoveredAt: now,
    alternateUrls: capped(previous.alternateUrls, id.canonicalUrl, ALT_URL_HISTORY),
    ...(input.postedAt ? { postedAt: input.postedAt } : {}),
  };
}

/* ---------- what to tell the person ---------- */
/** The counts behind "18 found, 12 already shown, 6 new". Lives here so the engine and the UI cannot disagree. */
export interface SeenSummary {
  /** Everything the search retrieved and offered to the filter. */
  considered: number;
  /** Kept out of the new-opportunities list. */
  suppressed: number;
  counts: Record<SeenVerdict, number>;
  /** Whether the person asked for their history back in this run. */
  includeSeen: boolean;
}

/** The person's own words for each verdict. */
export const seenLabels: Record<SeenVerdict, string> = {
  new: 'New',
  seen: 'Previously shown',
  updated: 'Updated since you saw it',
  reposted: 'Reposted',
  'possible-duplicate': 'Possible duplicate',
};

/**
 * One sentence of arithmetic the person can check: how many matched, how many were held back, how many are new.
 * Spelled out rather than left to a badge, because a short list needs a reason or it reads as a broken search.
 */
export function seenSentence(summary: SeenSummary, shown: number): string {
  const { considered, suppressed } = summary;
  const opportunities = (n: number): string => `${n} matching ${n === 1 ? 'opportunity' : 'opportunities'}`;
  if (summary.includeSeen) return `Showing all ${opportunities(considered)}, including ${suppressed} you have already been shown.`;
  /*
   * `shown` is the list actually on screen, and it is often shorter than the count of new openings: the shortlist
   * keeps one job per company and the ranking pass removes adverts, both after this count is taken. Where the two
   * differ the sentence says so, rather than quoting a total the person can disprove by counting the cards.
   */
  const fresh = summary.counts.new + summary.counts['possible-duplicate'];
  const listedBelow = `${shown} ${shown === 1 ? 'is listed' : 'are listed'} below, one job per company`;
  if (!suppressed)
    return shown === fresh
      ? `Found ${opportunities(considered)}. ${shown === 1 ? 'It is' : 'All are'} new to you.`
      : `Found ${opportunities(considered)}. ${fresh} ${fresh === 1 ? 'is' : 'are'} new to you; ${listedBelow}.`;
  const parts: string[] = [
    `${suppressed} ${suppressed === 1 ? 'was' : 'were'} previously shown and ${suppressed === 1 ? 'has' : 'have'} been excluded`,
  ];
  if (summary.counts.updated)
    parts.push(`${summary.counts.updated} of those changed since you saw ${summary.counts.updated === 1 ? 'it' : 'them'}`);
  if (summary.counts.reposted) parts.push(`${summary.counts.reposted} ${summary.counts.reposted === 1 ? 'is a repost' : 'are reposts'}`);
  const tail =
    shown === fresh
      ? `${shown} new ${shown === 1 ? 'opportunity is' : 'opportunities are'} available.`
      : `${fresh} ${fresh === 1 ? 'is' : 'are'} new to you; ${listedBelow}.`;
  return `Found ${opportunities(considered)}. ${parts.join('; ')}. ${tail}`;
}

/* ---------- the result of running a search's candidates past the index ---------- */
export interface Triage<T> {
  /** Goes to ranking and then to the person. */
  fresh: { candidate: T; classification: Classification }[];
  /** Kept out of the new list, with the reason. */
  held: { candidate: T; classification: Classification }[];
  counts: Record<SeenVerdict, number>;
}

export const emptyCounts = (): Record<SeenVerdict, number> => ({
  new: 0,
  seen: 0,
  updated: 0,
  reposted: 0,
  'possible-duplicate': 0,
});

/**
 * Splits a search's candidates into what the person has not been shown and what they have.
 *
 * `includeSeen` is the person asking for their history back; it changes which list each candidate lands in and
 * nothing about the classification, so the badges stay truthful either way.
 */
export function triage<T>(
  candidates: readonly T[],
  index: SeenIndex,
  toInput: (candidate: T) => JobIdentityInput,
  options: { includeSeen?: boolean } = {},
): Triage<T> {
  const out: Triage<T> = { fresh: [], held: [], counts: emptyCounts() };
  for (const candidate of candidates) {
    const classification = classify(toInput(candidate), index);
    out.counts[classification.verdict] += 1;
    const hide = !options.includeSeen && isSuppressed(classification.verdict);
    (hide ? out.held : out.fresh).push({ candidate, classification });
  }
  return out;
}
