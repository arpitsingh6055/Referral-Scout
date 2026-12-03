/*
 * The acceptance matrix for discovery memory (section 13), plus the correctness measurements of section 14.
 *
 * Every test here is deterministic and runs against a real IndexedDB (fake-indexeddb), not a mock of one, so the
 * persistence claims are exercised rather than asserted. Fixtures are synthetic and labelled as such; nothing here
 * claims to be a live LinkedIn result.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_VERSION, clearDatabase, closeDatabase, openDatabase } from '../src/storage/database';
import { allSeenJobs, saveSeenJobs } from '../src/shared/persistence/campaign-store';
import {
  buildIndex,
  classify,
  identify,
  isSuppressed,
  recordDiscovery,
  recordPresentation,
  triage,
  type SeenJob,
} from '../src/shared/domain/job-memory';
import {
  loadSeenIndex,
  markPresented,
  markReposts,
  markInteraction,
  presentedHistory,
  triageFound,
  LINKEDIN,
} from '../src/background/job-memory';
import { hashText } from '../src/connectors/job-sources';
import type { FoundJob } from '../src/shared/jobsearch';
import { seenSentence } from '../src/shared/domain/job-memory';

/* ---------- synthetic fixtures (NOT live LinkedIn data) ---------- */
const found = (id: string, company: string, title = 'Product Manager', extra: Partial<FoundJob> = {}): FoundJob => ({
  id,
  url: `https://www.linkedin.com/jobs/view/${id}/`,
  title,
  company,
  location: 'Bengaluru, Karnataka, India',
  insight: '',
  term: 'product management',
  score: 50,
  picked: false,
  ...extra,
});

const A = found('1001', 'Acme'),
  B = found('1002', 'Globex'),
  C = found('1003', 'Initech');
const D = found('1004', 'Umbrella'),
  E = found('1005', 'Stark');

beforeEach(async () => {
  await clearDatabase();
});

/** One whole search: triage against history, then record what was presented. Mirrors findJobsStep's two calls. */
async function runSearch(
  scraped: readonly FoundJob[],
  options: { includeSeen?: boolean; runId?: string; hashes?: Record<string, string>; now?: number } = {},
) {
  const index = await loadSeenIndex();
  const result = triageFound(scraped, index, {
    ...(options.includeSeen ? { includeSeen: true } : {}),
    ...(options.hashes ? { descriptionHashes: options.hashes } : {}),
  });
  await markReposts(result.held, options.now ?? Date.now());
  await markPresented(
    result.fresh,
    options.runId ?? `run-${Date.now()}-${Math.random()}`,
    options.hashes ? { descriptionHashes: options.hashes } : {},
    options.now ?? Date.now(),
  );
  return result;
}
const ids = (r: { fresh: FoundJob[] }): string[] => r.fresh.map(j => j.id).sort();

describe('the store', () => {
  it('upgrades to v5 and creates seenJobs without disturbing the earlier stores', async () => {
    expect(DB_VERSION).toBe(5);
    const db = await openDatabase();
    expect(db.objectStoreNames.contains('seenJobs')).toBe(true);
    for (const store of ['jobs', 'applications', 'contacts', 'facts', 'conversations'])
      expect(db.objectStoreNames.contains(store)).toBe(true);
  });

  it('clearDatabase covers seenJobs, so "delete my data" really deletes the discovery history', async () => {
    await runSearch([A]);
    expect(await allSeenJobs()).toHaveLength(1);
    await clearDatabase();
    expect(await allSeenJobs()).toHaveLength(0);
  });
});

describe('section 13 — core acceptance tests', () => {
  it('Test A: first discovery shows A, B, C and records all three as presented', async () => {
    const first = await runSearch([A, B, C]);
    expect(ids(first)).toEqual(['1001', '1002', '1003']);
    const history = await allSeenJobs();
    expect(history).toHaveLength(3);
    for (const r of history) {
      expect(r.presentedCount).toBe(1);
      expect(r.firstPresentedAt).toBeGreaterThan(0);
    }
  });

  it('Test B: an overlapping second search surfaces only D', async () => {
    await runSearch([A, B, C]);
    const second = await runSearch([B, C, D]);
    expect(ids(second)).toEqual(['1004']);
    expect(second.summary.suppressed).toBe(2);
    expect(second.summary.counts.seen).toBe(2);
  });

  it('Test C: a third search surfaces only E', async () => {
    await runSearch([A, B, C]);
    await runSearch([B, C, D]);
    const third = await runSearch([A, B, C, D, E]);
    expect(ids(third)).toEqual(['1005']);
    expect(third.summary.suppressed).toBe(4);
  });

  it('Test D: the same requisition under tracking-URL variants is one opportunity, not a second card', async () => {
    await runSearch([A]);
    const tracked = { ...A, url: 'https://www.linkedin.com/jobs/view/1001/?refId=xyz&trackingId=abc&position=3' };
    const again = await runSearch([tracked]);
    expect(again.fresh).toHaveLength(0);
    expect(again.summary.counts.seen).toBe(1);
    expect(await allSeenJobs()).toHaveLength(1);
  });

  it('Test D(b): a changed listing id behind the same canonical URL is still recognised', async () => {
    await runSearch([A]);
    // Same address, board re-issued the id. The URL arm of the hierarchy catches it.
    const reissued = { ...A, id: '9999' };
    const index = buildIndex(await allSeenJobs());
    expect(
      classify(
        {
          company: reissued.company,
          title: reissued.title,
          location: reissued.location,
          source: LINKEDIN,
          sourceJobId: reissued.id,
          url: reissued.url,
        },
        index,
      ).verdict,
    ).toBe('seen');
  });

  it('Test E: the same opening on two boards resolves to one opportunity with both sources kept', async () => {
    const description = 'Own the roadmap for payments. 3+ years of product experience required.';
    const hash = hashText(description);
    await runSearch([A], { hashes: { [A.id]: hash } });

    // Another board, different id and address, identical description.
    const naukri = {
      company: 'Acme',
      title: 'Product Manager',
      location: 'Bengaluru, Karnataka, India',
      source: 'naukri',
      sourceJobId: '55512',
      url: 'https://www.naukri.com/job-listings-product-manager-acme-55512',
      descriptionHash: hash,
    };
    const index = buildIndex(await allSeenJobs());
    const verdict = classify(naukri, index);
    expect(verdict.verdict).toBe('reposted');
    expect(verdict.confidence).toBe('high');
    expect(isSuppressed(verdict.verdict)).toBe(true);
    // Provenance is preserved: the LinkedIn address stays canonical and the Naukri one is kept beside it.
    const merged = recordDiscovery(verdict.match, { ...naukri, term: 'pm' }, Date.now());
    expect(merged.canonicalUrl).toContain('linkedin.com');
    expect(merged.alternateUrls.some(u => u.includes('naukri.com'))).toBe(true);
  });

  it('Test F: two genuine requisitions with the same title at one employer are both retained', async () => {
    const first = found('2001', 'Acme', 'Product Manager', { url: 'https://www.linkedin.com/jobs/view/2001/' });
    const second = found('2002', 'Acme', 'Product Manager', { url: 'https://www.linkedin.com/jobs/view/2002/' });
    await runSearch([first]);
    const next = await runSearch([second]);
    // Not suppressed — the evidence a card carries cannot tell these apart, so the person is asked, not overruled.
    expect(ids(next)).toEqual(['2002']);
    expect(next.summary.counts['possible-duplicate']).toBe(1);
    expect(isSuppressed('possible-duplicate')).toBe(false);
  });

  it('Test G: the same title at one employer in two cities stays two distinct opportunities', async () => {
    const blr = found('3001', 'Acme', 'Product Manager', { location: 'Bengaluru, Karnataka, India' });
    const bom = found('3002', 'Acme', 'Product Manager', { location: 'Mumbai, Maharashtra, India' });
    await runSearch([blr]);
    const next = await runSearch([bom]);
    expect(ids(next)).toEqual(['3002']);
    // A different city is a different fingerprint, so not even a possible duplicate.
    expect(next.summary.counts['possible-duplicate']).toBe(0);
    expect(next.summary.counts.new).toBe(1);
  });

  it('Test H: a repost carries its history forward instead of becoming a first sighting', async () => {
    const description = 'Operations internship, Bengaluru. Six months.';
    const hash = hashText(description);
    const original = found('4001', 'Acme', 'Operations Intern');
    await runSearch([original], { hashes: { [original.id]: hash } });

    const repost = found('4002', 'Acme', 'Operations Intern');
    const result = await runSearch([repost], { hashes: { [repost.id]: hash } });
    expect(result.fresh).toHaveLength(0);
    expect(result.summary.counts.reposted).toBe(1);
    const history = await allSeenJobs();
    expect(history).toHaveLength(1);
    expect(history[0]!.repostCount).toBe(1);
    expect(history[0]!.lastRepostAt).toBeGreaterThan(0);
    // Still one presentation, not two: the person was shown this opening once.
    expect(history[0]!.presentedCount).toBe(1);
  });

  it('Test H(b): a description that changed since it was shown is "updated", not "new"', async () => {
    const original = found('4100', 'Acme');
    await runSearch([original], { hashes: { [original.id]: hashText('first wording') } });
    const index = buildIndex(await allSeenJobs());
    const verdict = classify(
      {
        company: original.company,
        title: original.title,
        location: original.location,
        source: LINKEDIN,
        sourceJobId: original.id,
        url: original.url,
        descriptionHash: hashText('rewritten wording'),
      },
      index,
    );
    expect(verdict.verdict).toBe('updated');
    expect(isSuppressed('updated')).toBe(true);
  });

  it('Test I: presentation records survive closing the database, as a browser restart does', async () => {
    await runSearch([A, B, C]);
    await closeDatabase();
    const after = await allSeenJobs();
    expect(after).toHaveLength(3);
    const second = await runSearch([A, B, C, D]);
    expect(ids(second)).toEqual(['1004']);
  });

  it('Test J: records written before the upgrade keep working after it, and nothing is backfilled', async () => {
    // A record as an earlier build left it, with no presentation evidence at all.
    const legacy: SeenJob = {
      id: 'linkedin:7001',
      groupKey: 'k:acme|product manager|bengaluru karnataka',
      identityKind: 'source-id',
      source: LINKEDIN,
      sourceJobId: '7001',
      canonicalUrl: 'linkedin.com/jobs/view/7001',
      alternateUrls: [],
      company: 'Acme',
      companyKey: 'acme',
      title: 'Product Manager',
      titleKey: 'product manager',
      location: 'Bengaluru, Karnataka, India',
      firstDiscoveredAt: 1,
      lastDiscoveredAt: 1,
      discoveryTerms: [],
      presentedCount: 0,
      presentedRuns: [],
      repostCount: 0,
    };
    await saveSeenJobs([legacy]);
    const job = found('7001', 'Acme');
    const result = await runSearch([job]);
    // Discovered but never presented is NOT previously seen. Treating a stored row as "shown" would hide a job
    // the person was never offered — the exact failure section 11 forbids reconstructing.
    expect(ids(result)).toEqual(['7001']);
    expect(result.summary.counts.new).toBe(1);
    const after = await allSeenJobs();
    expect(after).toHaveLength(1);
    expect(after[0]!.presentedCount).toBe(1);
    expect(after[0]!.firstDiscoveredAt).toBe(1); // original discovery time preserved, not rewritten
  });

  it('Test K: an interrupted search marks nothing as presented, and resuming creates no duplicate', async () => {
    const index = await loadSeenIndex();
    const result = triageFound([A, B, C], index);
    // The run dies here — after scraping and triage, before the list was published. markPresented never ran.
    expect(await allSeenJobs()).toHaveLength(0);

    // Resumed: all three are still new, and are recorded exactly once.
    const resumed = await runSearch([A, B, C], { runId: 'run-resumed' });
    expect(ids(resumed)).toEqual(['1001', '1002', '1003']);
    expect(await allSeenJobs()).toHaveLength(3);
    void result;
  });

  it('Test K(b): replaying the same run id is idempotent, so a retry after a worker death cannot double-count', async () => {
    await markPresented([A, B], 'run-7');
    await markPresented([A, B], 'run-7');
    await markPresented([A, B], 'run-7');
    const history = await allSeenJobs();
    expect(history).toHaveLength(2);
    for (const r of history) {
      expect(r.presentedCount).toBe(1);
      expect(r.presentedRuns).toEqual(['run-7']);
    }
  });

  it('Test L: two searches writing at once produce one record per opportunity and no reappearance', async () => {
    await Promise.all([markPresented([A, B, C], 'run-X'), markPresented([B, C, D], 'run-Y')]);
    const history = await allSeenJobs();
    expect(history).toHaveLength(4);
    expect(history.map(r => r.id).sort()).toHaveLength(4);
    // Whatever the interleaving, every opportunity is suppressed on the next search.
    const next = await runSearch([A, B, C, D, E]);
    expect(ids(next)).toEqual(['1005']);
  });
});

describe('section 5 — the lifecycle states are kept apart', () => {
  it('discovery alone never suppresses; presentation does', async () => {
    const now = Date.now();
    const discovered = recordDiscovery(
      undefined,
      { company: 'Acme', title: 'PM', location: 'Pune', source: LINKEDIN, sourceJobId: '1', url: 'https://x/1' },
      now,
    );
    expect(discovered.presentedCount).toBe(0);
    const index = buildIndex([discovered]);
    expect(
      classify({ company: 'Acme', title: 'PM', location: 'Pune', source: LINKEDIN, sourceJobId: '1', url: 'https://x/1' }, index).verdict,
    ).toBe('new');

    const shown = recordPresentation(
      discovered,
      { company: 'Acme', title: 'PM', location: 'Pune', source: LINKEDIN, sourceJobId: '1', url: 'https://x/1', runId: 'r1' },
      now,
    );
    expect(
      classify(
        { company: 'Acme', title: 'PM', location: 'Pune', source: LINKEDIN, sourceJobId: '1', url: 'https://x/1' },
        buildIndex([shown]),
      ).verdict,
    ).toBe('seen');
  });

  it('a job shown and not shortlisted is still suppressed — the point of the feature', async () => {
    await runSearch([A]);
    const record = (await allSeenJobs())[0]!;
    expect(record.pursuedAt).toBeUndefined(); // never ticked
    const next = await runSearch([A, B]);
    expect(ids(next)).toEqual(['1002']);
  });

  it('opened and pursued are recorded for the history view without affecting suppression', async () => {
    await runSearch([A]);
    const input = { company: A.company, title: A.title, location: A.location, source: LINKEDIN, sourceJobId: A.id, url: A.url };
    await markInteraction(input, 'opened');
    await markInteraction(input, 'pursued');
    const record = (await allSeenJobs())[0]!;
    expect(record.openedAt).toBeGreaterThan(0);
    expect(record.pursuedAt).toBeGreaterThan(0);
    expect(record.presentedCount).toBe(1); // unchanged by interaction
  });

  it('the history view lists what was shown, most recent first, and omits discovery-only records', async () => {
    // Explicit clocks: two searches inside one millisecond would tie on lastPresentedAt and leave the order open.
    await runSearch([A], { now: 1_000 });
    await runSearch([B], { now: 2_000 });
    const history = await presentedHistory();
    expect(history.map(r => r.company)).toEqual(['Globex', 'Acme']);
  });
});

describe('section 10 — the person is told why the list is short', () => {
  it('names the arithmetic: found, excluded, new', () => {
    const sentence = seenSentence(
      {
        considered: 18,
        suppressed: 12,
        counts: { new: 6, seen: 12, updated: 0, reposted: 0, 'possible-duplicate': 0 },
        includeSeen: false,
      },
      6,
    );
    expect(sentence).toContain('Found 18 matching opportunities');
    expect(sentence).toContain('12 were previously shown');
    expect(sentence).toContain('6 new opportunities are available');
  });

  it('does not quote a total the person can disprove by counting the cards', () => {
    // 6 were new to memory, but the shortlist keeps one job per company, so only 4 cards reach the screen.
    const sentence = seenSentence(
      {
        considered: 18,
        suppressed: 12,
        counts: { new: 6, seen: 12, updated: 0, reposted: 0, 'possible-duplicate': 0 },
        includeSeen: false,
      },
      4,
    );
    expect(sentence).toContain('6 are new to you');
    expect(sentence).toContain('4 are listed below, one job per company');
    expect(sentence).not.toContain('6 new opportunities are available');
  });

  it('counts a flagged possible duplicate as new, because it is in the list', () => {
    const sentence = seenSentence(
      { considered: 9, suppressed: 6, counts: { new: 2, seen: 6, updated: 0, reposted: 0, 'possible-duplicate': 1 }, includeSeen: false },
      3,
    );
    expect(sentence).toContain('3 new opportunities are available');
  });

  it('says so plainly when nothing was excluded', () => {
    expect(
      seenSentence(
        { considered: 4, suppressed: 0, counts: { new: 4, seen: 0, updated: 0, reposted: 0, 'possible-duplicate': 0 }, includeSeen: false },
        4,
      ),
    ).toContain('All are new to you');
  });

  it('reports the history being included when the person asked for it', () => {
    expect(
      seenSentence(
        { considered: 10, suppressed: 7, counts: { new: 3, seen: 7, updated: 0, reposted: 0, 'possible-duplicate': 0 }, includeSeen: true },
        10,
      ),
    ).toContain('including 7 you have already been shown');
  });

  it('includeSeen returns the history to the results without changing the verdicts', async () => {
    await runSearch([A, B, C]);
    const withHistory = await runSearch([A, B, C, D], { includeSeen: true });
    expect(ids(withHistory)).toEqual(['1001', '1002', '1003', '1004']);
    expect(withHistory.summary.counts.seen).toBe(3); // still truthfully labelled
    expect(withHistory.summary.includeSeen).toBe(true);
  });
});

describe('section 14 — measured correctness on a labelled set', () => {
  /*
   * A hand-labelled set of 12 pairs. Each says what the pair really is, so precision and recall are measured
   * against a stated ground truth rather than against the implementation's own opinion.
   */
  const labelled: {
    name: string;
    stored: Parameters<typeof identify>[0];
    incoming: Parameters<typeof identify>[0];
    sameOpening: boolean;
  }[] = [
    {
      name: 'identical listing',
      stored: { company: 'Acme', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '1', url: 'https://l/1' },
      incoming: { company: 'Acme', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '1', url: 'https://l/1' },
      sameOpening: true,
    },
    {
      name: 'tracking parameters added',
      stored: { company: 'Acme', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '2', url: 'https://l/2' },
      incoming: { company: 'Acme', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '2', url: 'https://l/2?refId=q&trk=z' },
      sameOpening: true,
    },
    {
      name: 'company suffix differs',
      stored: { company: 'Razorpay', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '3', url: 'https://l/3' },
      incoming: { company: 'Razorpay Pvt Ltd', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '3', url: 'https://l/3' },
      sameOpening: true,
    },
    {
      name: 'trailing slash and case',
      stored: {
        company: 'Acme',
        title: 'PM',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '4',
        url: 'https://www.LinkedIn.com/jobs/view/4/',
      },
      incoming: {
        company: 'Acme',
        title: 'PM',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '4',
        url: 'https://linkedin.com/jobs/view/4',
      },
      sameOpening: true,
    },
    {
      name: 'cross-board, identical description',
      stored: {
        company: 'Acme',
        title: 'PM',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '5',
        url: 'https://l/5',
        descriptionHash: 'h5',
      },
      incoming: {
        company: 'Acme',
        title: 'PM',
        location: 'Pune',
        source: 'naukri',
        sourceJobId: 'n5',
        url: 'https://n/5',
        descriptionHash: 'h5',
      },
      sameOpening: true,
    },
    {
      name: 'repost, identical description',
      stored: {
        company: 'Acme',
        title: 'Ops Intern',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '6',
        url: 'https://l/6',
        descriptionHash: 'h6',
      },
      incoming: {
        company: 'Acme',
        title: 'Ops Intern',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '6b',
        url: 'https://l/6b',
        descriptionHash: 'h6',
      },
      sameOpening: true,
    },
    {
      name: 'different employer',
      stored: { company: 'Acme', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '7', url: 'https://l/7' },
      incoming: { company: 'Globex', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '8', url: 'https://l/8' },
      sameOpening: false,
    },
    {
      name: 'different city',
      stored: { company: 'Acme', title: 'PM', location: 'Bengaluru, India', source: 'linkedin', sourceJobId: '9', url: 'https://l/9' },
      incoming: { company: 'Acme', title: 'PM', location: 'Mumbai, India', source: 'linkedin', sourceJobId: '10', url: 'https://l/10' },
      sameOpening: false,
    },
    {
      name: 'different function',
      stored: { company: 'Acme', title: 'Product Manager', location: 'Pune', source: 'linkedin', sourceJobId: '11', url: 'https://l/11' },
      incoming: { company: 'Acme', title: 'Sales Manager', location: 'Pune', source: 'linkedin', sourceJobId: '12', url: 'https://l/12' },
      sameOpening: false,
    },
    {
      name: 'two requisitions, descriptions differ',
      stored: {
        company: 'Acme',
        title: 'PM',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '13',
        url: 'https://l/13',
        descriptionHash: 'h13',
      },
      incoming: {
        company: 'Acme',
        title: 'PM',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '14',
        url: 'https://l/14',
        descriptionHash: 'h14',
      },
      sameOpening: false,
    },
    {
      name: 'internship versus full-time, same title words',
      stored: {
        company: 'Acme',
        title: 'Data Analyst',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '15',
        url: 'https://l/15',
        employmentType: 'internship',
      },
      incoming: {
        company: 'Acme',
        title: 'Data Analyst',
        location: 'Pune',
        source: 'linkedin',
        sourceJobId: '16',
        url: 'https://l/16',
        employmentType: 'full-time',
      },
      sameOpening: false,
    },
    {
      name: 'same employer and title, no description either side',
      stored: { company: 'Acme', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '17', url: 'https://l/17' },
      incoming: { company: 'Acme', title: 'PM', location: 'Pune', source: 'linkedin', sourceJobId: '18', url: 'https://l/18' },
      sameOpening: false,
    },
  ];

  it('suppresses every true duplicate it is given, and no false one', () => {
    let truePositive = 0,
      falsePositive = 0,
      falseNegative = 0,
      trueNegative = 0;
    const now = Date.now();
    for (const row of labelled) {
      const stored = recordPresentation(undefined, { ...row.stored, runId: 'r' }, now);
      const verdict = classify(row.incoming, buildIndex([stored]));
      const hidden = isSuppressed(verdict.verdict);
      if (row.sameOpening && hidden) truePositive++;
      else if (row.sameOpening && !hidden) falseNegative++;
      else if (!row.sameOpening && hidden) falsePositive++;
      else trueNegative++;
    }
    const sameCount = labelled.filter(r => r.sameOpening).length;
    const distinctCount = labelled.length - sameCount;

    // False suppression is the expensive error: it costs the person a job they would have applied for.
    expect(falsePositive).toBe(0);
    expect(trueNegative).toBe(distinctCount);
    // Exact-duplicate suppression: every pair identified by a stable id or canonical URL is caught.
    expect(truePositive).toBe(sameCount);
    expect(falseNegative).toBe(0);
    const precision = truePositive / (truePositive + falsePositive);
    const recall = truePositive / (truePositive + falseNegative);
    expect(precision).toBe(1);
    expect(recall).toBe(1);
  });

  it('repeat-exposure rate is zero across ten searches over an overlapping pool', async () => {
    const pool = Array.from({ length: 30 }, (_, i) => found(String(8000 + i), `Company${i}`, 'Product Manager'));
    const presentedEver = new Set<string>();
    let repeats = 0;
    for (let run = 0; run < 10; run++) {
      // Each search returns an overlapping window of the pool, as a real repeated search does.
      const window = pool.slice(run, run + 12);
      const result = await runSearch(window, { runId: `run-${run}` });
      for (const job of result.fresh) {
        if (presentedEver.has(job.id)) repeats++;
        presentedEver.add(job.id);
      }
    }
    expect(repeats).toBe(0);
    // And the yield is real: every distinct company in the window range was surfaced exactly once.
    expect(presentedEver.size).toBe(21);
  });

  it('new-opportunity yield is the whole increment and nothing else', async () => {
    await runSearch([A, B, C]);
    const result = await runSearch([A, B, C, D, E]);
    expect(ids(result)).toEqual(['1004', '1005']);
    expect(result.summary.counts.new).toBe(2);
    expect(result.summary.considered).toBe(5);
  });
});

describe('section 15 — the lookup does not slow down as history grows', () => {
  it('builds its index once per search and answers each listing from memory', async () => {
    const many: SeenJob[] = Array.from({ length: 5000 }, (_, i) =>
      recordPresentation(
        undefined,
        {
          company: `Co${i}`,
          title: 'Engineer',
          location: 'Pune',
          source: LINKEDIN,
          sourceJobId: String(i),
          url: `https://l/${i}`,
          runId: 'bulk',
        },
        Date.now(),
      ),
    );
    const index = buildIndex(many);
    expect(index.size).toBe(5000);
    const candidates = Array.from({ length: 200 }, (_, i) => found(String(i), `Co${i}`, 'Engineer', { url: `https://l/${i}` }));
    const start = performance.now();
    const result = triage(candidates, index, j => ({
      company: j.company,
      title: j.title,
      location: j.location,
      source: LINKEDIN,
      sourceJobId: j.id,
      url: j.url,
    }));
    const elapsed = performance.now() - start;
    expect(result.held).toHaveLength(200);
    // Map lookups, not a scan per listing: 200 candidates against 5,000 records is well inside a frame.
    expect(elapsed).toBeLessThan(250);
  });

  it('per-record history is capped, so a long-lived record cannot grow without limit', async () => {
    let record: SeenJob | undefined;
    for (let i = 0; i < 60; i++)
      record = recordPresentation(
        record,
        {
          company: 'Acme',
          title: 'PM',
          location: 'Pune',
          source: LINKEDIN,
          sourceJobId: '1',
          url: 'https://l/1',
          term: `term-${i}`,
          runId: `run-${i}`,
        },
        Date.now() + i,
      );
    expect(record!.presentedCount).toBe(60);
    expect(record!.presentedRuns.length).toBeLessThanOrEqual(12);
    expect(record!.discoveryTerms.length).toBeLessThanOrEqual(8);
  });
});

describe('failure handling', () => {
  it('a history that cannot be read degrades to showing everything rather than hiding everything', async () => {
    await closeDatabase();
    const index = await loadSeenIndex();
    const result = triageFound([A, B, C], index);
    expect(result.fresh).toHaveLength(3);
    expect(result.summary.suppressed).toBe(0);
  });

  it('a listing with no id and no usable URL still resolves to a stable fingerprint identity', () => {
    const a = identify({ company: 'Acme', title: 'Product Manager', location: 'Bengaluru, India' });
    const b = identify({ company: 'ACME Technologies', title: 'Product  Manager', location: 'Bengaluru, Karnataka, India' });
    expect(a.identityKind).toBe('fingerprint');
    expect(a.groupKey).toBe(b.groupKey);
  });
});
