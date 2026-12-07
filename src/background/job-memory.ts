/**
 * The service-worker side of discovery memory: read the history, split a search's candidates against it, and record
 * what the person was actually shown.
 *
 * Only two calls matter to the search engine. `triageFound` runs before ranking, so the budget spent reading job
 * descriptions is spent on jobs the person will see rather than on jobs about to be hidden. `markPresented` runs at
 * the single moment the list becomes the person's to choose from — not while scraping, which is why an interrupted
 * search leaves nothing marked as shown.
 */

import { allSeenJobs, saveSeenJobs } from '../shared/persistence/campaign-store';
import {
  buildIndex,
  classify,
  emptyCounts,
  emptyIndex,
  identify,
  isSuppressed,
  recordPresentation,
  recordRepost,
  triage,
  type Classification,
  type JobIdentityInput,
  type SeenIndex,
  type SeenSummary,
  type SeenJob,
  type SeenVerdict,
} from '../shared/domain/job-memory';
import type { FoundJob } from '../shared/jobsearch';

/** The board a LinkedIn search result came from. Named, not assumed, so another source slots in beside it. */
export const LINKEDIN = 'linkedin';

/** A search result as the identity resolver wants it. `descriptionHash` arrives only where a description was read. */
export const foundToIdentity = (job: FoundJob, descriptionHash?: string | undefined): JobIdentityInput => ({
  company: job.company,
  title: job.title,
  location: job.location,
  // A Naukri or Indeed number must never be read as a LinkedIn one, or two unrelated jobs would share an identity.
  source: job.source ?? LINKEDIN,
  ...(job.id ? { sourceJobId: job.id.replace(/^[a-z][a-z0-9-]*:/, '') } : {}),
  url: job.url,
  ...(descriptionHash ? { descriptionHash } : {}),
});

/** Reads the whole history once. A failure here must never stop a search, so it degrades to an empty index. */
export async function loadSeenIndex(): Promise<SeenIndex> {
  try {
    return buildIndex(await allSeenJobs());
  } catch {
    return emptyIndex();
  }
}

export interface TriageResult {
  fresh: FoundJob[];
  held: { job: FoundJob; classification: Classification }[];
  /** Verdict per job id, so a card can carry an honest badge. */
  verdicts: Record<string, SeenVerdict>;
  summary: SeenSummary;
}

/**
 * Splits what the search found into what the person has not been shown and what they have.
 *
 * `possible-duplicate` stays in `fresh` on purpose. Two real requisitions for one title at one employer look alike
 * on the evidence a job card carries, and hiding the second costs the person a job; a flag costs them a glance.
 */
export function triageFound(
  found: readonly FoundJob[],
  index: SeenIndex,
  options: { includeSeen?: boolean; descriptionHashes?: Record<string, string> } = {},
): TriageResult {
  const hashes = options.descriptionHashes ?? {};
  const split = triage(found, index, job => foundToIdentity(job, hashes[job.id]), {
    ...(options.includeSeen ? { includeSeen: true } : {}),
  });
  const verdicts: Record<string, SeenVerdict> = {};
  for (const { candidate, classification } of [...split.fresh, ...split.held]) verdicts[candidate.id] = classification.verdict;
  const suppressed = (Object.keys(split.counts) as SeenVerdict[]).reduce((n, v) => n + (isSuppressed(v) ? split.counts[v] : 0), 0);
  return {
    fresh: split.fresh.map(x => x.candidate),
    held: split.held.map(x => ({ job: x.candidate, classification: x.classification })),
    verdicts,
    summary: {
      considered: found.length,
      suppressed,
      counts: split.counts,
      includeSeen: !!options.includeSeen,
    },
  };
}

/**
 * Records that these listings entered the list the person was asked to choose from.
 *
 * Read-modify-write against the store's current contents rather than the index the search started with, so a second
 * window that recorded a presentation in between is not overwritten. Writes land in one transaction, and replaying
 * the same `runId` is a no-op, which is what makes a retry after a service-worker death safe.
 */
export async function markPresented(
  jobs: readonly FoundJob[],
  runId: string,
  options: { descriptionHashes?: Record<string, string> } = {},
  now = Date.now(),
): Promise<number> {
  if (!jobs.length) return 0;
  const hashes = options.descriptionHashes ?? {};
  const current = new Map((await allSeenJobs()).map(r => [r.id, r]));
  const byUrl = new Map<string, SeenJob>();
  for (const r of current.values()) {
    if (r.canonicalUrl) byUrl.set(r.canonicalUrl, r);
    for (const u of r.alternateUrls) if (u) byUrl.set(u, r);
  }
  const write = new Map<string, SeenJob>();
  for (const job of jobs) {
    const input = { ...foundToIdentity(job, hashes[job.id]), term: job.term, runId };
    const id = identify(input);
    const previous = write.get(id.identityKey) ?? current.get(id.identityKey) ?? (id.canonicalUrl ? byUrl.get(id.canonicalUrl) : undefined);
    write.set(previous?.id ?? id.identityKey, recordPresentation(previous, input, now));
  }
  const records = [...write.values()];
  await saveSeenJobs(records);
  return records.length;
}

/**
 * Notes that an opening already presented has come back under a new listing id. The history moves to the new
 * listing rather than a second record appearing beside it, so the repost is never counted as a first sighting.
 */
export async function markReposts(held: readonly { job: FoundJob; classification: Classification }[], now = Date.now()): Promise<number> {
  const reposts = held.filter(h => h.classification.verdict === 'reposted' && h.classification.match);
  if (!reposts.length) return 0;
  const write = reposts.map(h => recordRepost(h.classification.match!, { ...foundToIdentity(h.job), term: h.job.term }, now));
  await saveSeenJobs(write);
  return write.length;
}

/** States D and E: the person opened, pursued or dismissed an opening. Recorded for the UI, never for suppression. */
export async function markInteraction(input: JobIdentityInput, kind: 'opened' | 'pursued' | 'dismissed', now = Date.now()): Promise<void> {
  const index = await loadSeenIndex();
  const id = identify(input);
  const existing = index.byIdentity.get(id.identityKey) ?? (id.canonicalUrl ? index.byUrl.get(id.canonicalUrl) : undefined);
  if (!existing) return;
  const stamp = kind === 'opened' ? { openedAt: now } : kind === 'pursued' ? { pursuedAt: now } : { dismissedAt: now };
  await saveSeenJobs([{ ...existing, ...stamp }]);
}

/** For the history view: what has been shown, most recently shown first. */
export async function presentedHistory(limit = 200): Promise<SeenJob[]> {
  return (await allSeenJobs())
    .filter(r => r.presentedCount > 0)
    .sort((a, b) => (b.lastPresentedAt ?? 0) - (a.lastPresentedAt ?? 0))
    .slice(0, limit);
}

export { classify, emptyCounts, isSuppressed };
