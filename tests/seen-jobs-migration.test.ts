/*
 * The upgrade an existing user actually goes through: a v4 database with their records in it, opened by a build
 * that wants v5.
 *
 * This is the test that matters for section 11. Everything else can be re-derived; a person's shortlist, answers,
 * applications and notes cannot. So the v4 database here is built with the raw IndexedDB API at the old version,
 * populated, closed, and only then handed to the new code.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION, closeDatabase, openDatabase, all } from '../src/storage/database';
import { allSeenJobs } from '../src/shared/persistence/campaign-store';
import { loadSeenIndex, markPresented, triageFound } from '../src/background/job-memory';
import type { FoundJob } from '../src/shared/jobsearch';

/** The stores as v4 shipped them. `seenJobs` is deliberately absent. */
const V4_STORES = [
  'meta',
  'aiJobs',
  'campaigns',
  'jobs',
  'companies',
  'profiles',
  'applications',
  'exceptions',
  'facts',
  'contacts',
  'outreach',
  'threads',
  'aiContexts',
  'events',
  'notifications',
  'audit',
  'conversations',
  'actionItems',
  'opportunityNotes',
];

const wipe = (): Promise<void> =>
  new Promise(resolve => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });

/** Creates the v4 database and writes one record into each store the person would have data in. */
function seedV4(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 4);
    req.onupgradeneeded = () => {
      for (const name of V4_STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['jobs', 'applications', 'facts', 'contacts', 'opportunityNotes'], 'readwrite');
      tx.objectStore('jobs').put({
        id: 'job:linkedin:5001',
        canonicalUrl: 'https://www.linkedin.com/jobs/view/5001/',
        companyName: 'Acme',
        title: 'Product Manager',
        userJudgement: 'shortlisted',
        createdAt: 10,
      });
      tx.objectStore('applications').put({ id: 'app:1', state: 'filling', company: 'Acme' });
      tx.objectStore('facts').put({ id: 'fact:1', key: 'notice-period', value: '30 days' });
      tx.objectStore('contacts').put({ id: 'contact:1', personKey: 'p1', name: 'Priya' });
      tx.objectStore('opportunityNotes').put({ id: 'note:1', text: 'Spoke to the recruiter.' });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

beforeEach(async () => {
  await closeDatabase();
  await wipe();
});

describe('Test J — upgrading an existing installation', () => {
  it('adds seenJobs and leaves every v4 record exactly as it was', async () => {
    await seedV4();
    const db = await openDatabase();
    expect(db.version).toBe(DB_VERSION);
    expect(db.objectStoreNames.contains('seenJobs')).toBe(true);

    // Nothing the person owns was rewritten, re-keyed or dropped.
    const jobs = (await all('jobs')) as { id: string; userJudgement?: string; createdAt?: number }[];
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.id).toBe('job:linkedin:5001');
    expect(jobs[0]!.userJudgement).toBe('shortlisted');
    expect(jobs[0]!.createdAt).toBe(10);
    expect(await all('applications')).toHaveLength(1);
    expect(await all('facts')).toHaveLength(1);
    expect(await all('contacts')).toHaveLength(1);
    expect(await all('opportunityNotes')).toHaveLength(1);
    for (const store of V4_STORES) expect(db.objectStoreNames.contains(store)).toBe(true);
  });

  it('starts with an empty history and does NOT treat existing jobs rows as already shown', async () => {
    await seedV4();
    await openDatabase();
    // The conservative migration: a `jobs` row proves the worker retrieved a listing, never that the person saw
    // it. Backfilling presentation from it would hide jobs nobody was offered, so the history starts empty.
    expect(await allSeenJobs()).toHaveLength(0);

    const job: FoundJob = {
      id: '5001',
      url: 'https://www.linkedin.com/jobs/view/5001/',
      title: 'Product Manager',
      company: 'Acme',
      location: 'Bengaluru, India',
      insight: '',
      term: 'product management',
      score: 50,
      picked: false,
    };
    const first = triageFound([job], await loadSeenIndex());
    expect(first.fresh).toHaveLength(1); // shown once more — the stated cost of not inventing history
    expect(first.summary.suppressed).toBe(0);

    // From the first search after the upgrade onwards, suppression is exact.
    await markPresented(first.fresh, 'run-after-upgrade');
    const second = triageFound([job], await loadSeenIndex());
    expect(second.fresh).toHaveLength(0);
    expect(second.summary.counts.seen).toBe(1);
  });

  it('a second open at the same version is a no-op, so a reload or worker restart changes nothing', async () => {
    await seedV4();
    await openDatabase();
    await markPresented(
      [
        {
          id: '6001',
          url: 'https://www.linkedin.com/jobs/view/6001/',
          title: 'PM',
          company: 'Globex',
          location: 'Pune',
          insight: '',
          term: 't',
          score: 1,
          picked: false,
        },
      ],
      'run-1',
    );
    await closeDatabase();
    const again = await openDatabase();
    expect(again.version).toBe(DB_VERSION);
    const history = await allSeenJobs();
    expect(history).toHaveLength(1);
    expect(history[0]!.presentedCount).toBe(1);
  });
});
