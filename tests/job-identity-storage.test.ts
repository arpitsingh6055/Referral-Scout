/*
 * Storage compatibility for the extended job model.
 *
 * The question these answer is the only one that matters to someone upgrading: does the new field cost them
 * anything they already had? A job they shortlisted, an application in flight, a referral in progress and their
 * own notes all live in the same records the new field was added to.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION, all, clearDatabase, closeDatabase, openDatabase } from '../src/storage/database';
import { allJobs, allSeenJobs, getJob, saveJobs, saveSeenJobs } from '../src/shared/persistence/campaign-store';
import { dedupeKey, type Job } from '../src/shared/domain/job';
import { buildIndex, classify, companiesCompatible, recordPresentation } from '../src/shared/domain/job-memory';
import type { SeenJob } from '../src/shared/domain/job-memory';

/** A job record exactly as a build before this release wrote it: no `employerRequisitionId` anywhere. */
const legacyJob = (over: Partial<Job> = {}): Job =>
  ({
    id: 'job:linkedin:5001',
    sourceId: '5001',
    sourceName: 'LinkedIn Jobs',
    canonicalUrl: 'https://www.linkedin.com/jobs/view/5001/',
    alternateUrls: [],
    duplicateGroupId: 'k:acme|product manager|bengaluru',
    companyName: 'Acme',
    title: 'Product Manager',
    normalizedTitle: 'product manager',
    seniority: 'mid',
    employmentType: 'full-time',
    location: 'Bengaluru, India',
    workMode: 'onsite',
    observedAt: 10,
    availability: 'unknown',
    requirements: ['SQL'],
    responsibilities: [],
    applyType: 'unknown',
    effort: 'unknown',
    userJudgement: 'shortlisted',
    userReason: 'Good fit, worth a referral',
    createdAt: 10,
    updatedAt: 10,
    ...over,
  }) as Job;

beforeEach(async () => {
  await closeDatabase();
  await new Promise<void>(resolve => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
});

describe('the new field is additive', () => {
  it('needs no database version change, because records are stored as they are given', async () => {
    const before = DB_VERSION;
    await saveJobs([legacyJob()]);
    expect((await openDatabase()).version).toBe(before);
  });

  it('loads a record written before the field existed, with every user decision intact', async () => {
    await saveJobs([legacyJob()]);
    const loaded = (await allJobs())[0]!;
    expect(loaded.id).toBe('job:linkedin:5001');
    expect(loaded.userJudgement).toBe('shortlisted');
    expect(loaded.userReason).toBe('Good fit, worth a referral');
    expect(loaded.createdAt).toBe(10);
    expect(loaded.employerRequisitionId).toBeUndefined();
    // The job's id is unchanged by the upgrade, which is what keeps applications and referrals pointing at it.
    expect(await getJob('job:linkedin:5001')).toBeTruthy();
  });

  it('persists the field when a source does supply one, and keeps it across a reopen', async () => {
    await saveJobs([legacyJob({ id: 'job:greenhouse:777', employerRequisitionId: 'REQ-14859' })]);
    await closeDatabase();
    expect((await getJob('job:greenhouse:777'))!.employerRequisitionId).toBe('REQ-14859');
  });

  it('a mixed store of old and new records reads back whole', async () => {
    await saveJobs([legacyJob(), legacyJob({ id: 'job:greenhouse:777', employerRequisitionId: 'REQ-1', companyName: 'Razorpay' })]);
    const jobs = await allJobs();
    expect(jobs).toHaveLength(2);
    expect(jobs.filter(j => j.employerRequisitionId).map(j => j.employerRequisitionId)).toEqual(['REQ-1']);
  });

  it('does not disturb the other stores an upgrade has to carry', async () => {
    await saveJobs([legacyJob()]);
    const db = await openDatabase();
    for (const store of ['jobs', 'applications', 'contacts', 'facts', 'outreach', 'seenJobs', 'opportunityNotes'])
      expect(db.objectStoreNames.contains(store)).toBe(true);
    expect(await all('applications')).toEqual([]);
  });

  it('a full data reset still clears everything', async () => {
    await saveJobs([legacyJob({ employerRequisitionId: 'REQ-1' })]);
    await clearDatabase();
    expect(await allJobs()).toEqual([]);
  });
});

describe('discovery memory keeps working across the change', () => {
  it('a seen record written before the field resolves without it', async () => {
    const legacySeen: SeenJob = {
      id: 'linkedin:5001',
      groupKey: 'k:acme|product manager|bengaluru',
      identityKind: 'source-id',
      source: 'linkedin',
      sourceJobId: '5001',
      canonicalUrl: 'linkedin.com/jobs/view/5001',
      alternateUrls: [],
      company: 'Acme',
      companyKey: 'acme',
      title: 'Product Manager',
      titleKey: 'product manager',
      location: 'Bengaluru, India',
      firstDiscoveredAt: 1,
      lastDiscoveredAt: 1,
      discoveryTerms: [],
      firstPresentedAt: 1,
      lastPresentedAt: 1,
      presentedCount: 1,
      presentedRuns: ['run-old'],
      repostCount: 0,
    };
    await saveSeenJobs([legacySeen]);
    const index = buildIndex(await allSeenJobs());
    const verdict = classify(
      { company: 'Acme', title: 'Product Manager', location: 'Bengaluru, India', source: 'linkedin', sourceJobId: '5001' },
      index,
    );
    // Still suppressed: adding a stronger identity arm must not resurrect jobs already shown.
    expect(verdict.verdict).toBe('seen');
  });

  it('a requisition recorded now links a later sighting from a different board to the same record', async () => {
    const first = recordPresentation(
      undefined,
      {
        company: 'Razorpay',
        title: 'AI Builder',
        location: 'Bengaluru',
        source: 'greenhouse',
        sourceJobId: '4704566005',
        employerRequisitionId: '14859',
        url: 'https://job-boards.greenhouse.io/razorpay/jobs/4704566005',
        runId: 'run-1',
      },
      1000,
    );
    await saveSeenJobs([first]);
    expect(first.employerRequisitionId).toBe('14859');

    const index = buildIndex(await allSeenJobs());
    const sameJobElsewhere = classify(
      {
        company: 'Razorpay Software Private Limited',
        title: 'AI Builder',
        location: 'Bengaluru',
        source: 'linkedin',
        sourceJobId: '999999',
        employerRequisitionId: '14859',
        url: 'https://www.linkedin.com/jobs/view/999999/',
      },
      index,
    );
    expect(sameJobElsewhere.verdict).toBe('seen');
    // High, not exact: the two boards never agreed on the employer's name, so the match rests on the requisition
    // number with the role and city corroborating it. The record says which evidence was used.
    expect(sameJobElsewhere.confidence).toBe('high');
  });

  it('two requisitions at one employer stay two opportunities', async () => {
    const first = recordPresentation(
      undefined,
      {
        company: 'Razorpay',
        title: 'AI Builder',
        location: 'Bengaluru',
        source: 'greenhouse',
        sourceJobId: '1',
        employerRequisitionId: '14859',
        runId: 'r',
      },
      1000,
    );
    await saveSeenJobs([first]);
    const other = classify(
      {
        company: 'Razorpay',
        title: 'AI Builder',
        location: 'Bengaluru',
        source: 'greenhouse',
        sourceJobId: '2',
        employerRequisitionId: '14862',
      },
      buildIndex(await allSeenJobs()),
    );
    // Different requisition, same title and city: a possible duplicate at most, never silently suppressed.
    expect(other.verdict).not.toBe('seen');
    expect(['new', 'possible-duplicate']).toContain(other.verdict);
  });

  it('the duplicate group id a job carries is still derivable the same way', () => {
    const job = legacyJob();
    expect(dedupeKey({ company: job.companyName, title: job.title, location: job.location })).toMatch(
      /^k:acme\|product manager\|bengaluru/,
    );
  });
});

describe('the cross-source requisition match refuses to over-merge', () => {
  const presentedAt = (company: string, requisition: string, title = 'Product Manager', location = 'Bengaluru, India') =>
    recordPresentation(
      undefined,
      {
        company,
        title,
        location,
        source: 'greenhouse',
        sourceJobId: `${company}-${requisition}`,
        employerRequisitionId: requisition,
        runId: 'r',
      },
      1000,
    );

  it('tolerates a board naming variance of the same employer', () => {
    const index = buildIndex([presentedAt('Razorpay Software Private Limited', '14859')]);
    expect(
      classify(
        {
          company: 'Razorpay',
          title: 'Product Manager',
          location: 'Bengaluru',
          source: 'linkedin',
          sourceJobId: '9',
          employerRequisitionId: '14859',
        },
        index,
      ).verdict,
    ).toBe('seen');
  });

  it('will not merge two unrelated employers that happen to share a requisition number', () => {
    const index = buildIndex([presentedAt('Acme', '1001')]);
    const other = classify(
      {
        company: 'Globex',
        title: 'Product Manager',
        location: 'Bengaluru',
        source: 'linkedin',
        sourceJobId: '9',
        employerRequisitionId: '1001',
      },
      index,
    );
    expect(other.verdict).not.toBe('seen');
  });

  it('ignores a requisition too short to identify anything', () => {
    const index = buildIndex([presentedAt('Acme', '7')]);
    expect(
      classify(
        {
          company: 'Zeta',
          title: 'Product Manager',
          location: 'Bengaluru',
          source: 'linkedin',
          sourceJobId: '9',
          employerRequisitionId: '7',
        },
        index,
      ).verdict,
    ).not.toBe('seen');
  });

  it('within one employer the requisition settles it, however the posting was retitled or moved', () => {
    // A requisition number is unique inside the employer that issued it, so a changed title or location is that
    // vacancy edited rather than a new one. This resolves through the exact arm, not the cross-naming one.
    const index = buildIndex([presentedAt('Acme', '14859')]);
    expect(
      classify(
        {
          company: 'Acme',
          title: 'Senior Product Manager',
          location: 'Mumbai, India',
          source: 'linkedin',
          sourceJobId: '9',
          employerRequisitionId: '14859',
        },
        index,
      ).verdict,
    ).toBe('seen');
  });

  it('across differing employer names, the role and the city must corroborate', () => {
    // The names never match here, so a match can only come through the requisition arm, which will not hide
    // anything unless the role and the city agree too.
    const index = buildIndex([presentedAt('Razorpay Software Private Limited', '14859')]);
    for (const differing of [
      { title: 'Sales Manager', location: 'Bengaluru, India' },
      { title: 'Product Manager', location: 'Mumbai, India' },
    ])
      expect(
        classify({ company: 'Razorpay', source: 'linkedin', sourceJobId: '9', employerRequisitionId: '14859', ...differing }, index)
          .verdict,
      ).not.toBe('seen');
  });

  it('compares employers by containment, not equality', () => {
    expect(companiesCompatible('razorpay', 'razorpay software')).toBe(true);
    expect(companiesCompatible('acme', 'acme')).toBe(true);
    expect(companiesCompatible('acme', 'globex')).toBe(false);
    expect(companiesCompatible('acme health', 'acme finance')).toBe(false);
    expect(companiesCompatible('', 'acme')).toBe(false);
  });
});
