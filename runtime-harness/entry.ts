/**
 * Runtime verification harness. Bundles the REAL modules and exposes them to a browser page, so the upgrade path,
 * the suppression cycle and the rendered UI run in a real browser engine against a real IndexedDB and a real DOM
 * rather than against test doubles. Not shipped: it lives outside src/ and is built only by scripts/runtime-check.
 */
import { DB_NAME, DB_VERSION, all, closeDatabase, openDatabase } from '../src/storage/database';
import { allSeenJobs } from '../src/shared/persistence/campaign-store';
import { loadSeenIndex, markPresented, markReposts, triageFound } from '../src/background/job-memory';
import { seenSentence } from '../src/shared/domain/job-memory';
import { jobChooser, allSeenPanel } from '../src/ui/jobs';
import type { FoundJob, JobSearch } from '../src/shared/jobsearch';

const V4_STORES = [
  'meta','aiJobs','campaigns','jobs','companies','profiles','applications','exceptions','facts',
  'contacts','outreach','threads','aiContexts','events','notifications','audit',
  'conversations','actionItems','opportunityNotes',
];

const api = {
  DB_NAME,
  DB_VERSION,
  async wipe(): Promise<void> {
    await closeDatabase();
    await new Promise<void>(r => {
      const q = indexedDB.deleteDatabase(DB_NAME);
      q.onsuccess = () => r();
      q.onerror = () => r();
      q.onblocked = () => r();
    });
  },
  /** Creates the database at version 4 with a person's records in it, exactly as the shipped v0.62.0 left it. */
  seedV4(): Promise<void> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 4);
      req.onupgradeneeded = () => {
        for (const n of V4_STORES) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['jobs', 'applications', 'facts', 'contacts'], 'readwrite');
        tx.objectStore('jobs').put({ id: 'job:linkedin:5001', canonicalUrl: 'https://www.linkedin.com/jobs/view/5001/', companyName: 'Acme', title: 'Product Manager', userJudgement: 'shortlisted', createdAt: 10 });
        tx.objectStore('applications').put({ id: 'app:1', state: 'filling', company: 'Acme' });
        tx.objectStore('facts').put({ id: 'fact:1', key: 'notice-period', value: '30 days' });
        tx.objectStore('contacts').put({ id: 'contact:1', personKey: 'p1', name: 'Priya' });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  },
  async openAndDescribe(): Promise<{ version: number; stores: string[] }> {
    const db = await openDatabase();
    return { version: db.version, stores: [...db.objectStoreNames] };
  },
  countStore: (name: string) => all(name as never).then(r => r.length),
  readStore: (name: string) => all(name as never),
  allSeenJobs,
  closeDatabase,
  /** One whole search: triage against the stored history, then record what was presented. */
  async search(scraped: FoundJob[], options: { includeSeen?: boolean; runId?: string } = {}) {
    const index = await loadSeenIndex();
    const result = triageFound(scraped, index, options.includeSeen ? { includeSeen: true } : {});
    await markReposts(result.held);
    await markPresented(result.fresh, options.runId ?? `run-${Date.now()}`);
    return { fresh: result.fresh.map(j => j.id), held: result.held.map(h => ({ id: h.job.id, verdict: h.classification.verdict })), summary: result.summary };
  },
  seenSentence,
  /** Renders the real chooser into the page so the user-visible text can be read from a real DOM. */
  renderChooser(search: JobSearch): string {
    const host = document.getElementById('app')!;
    host.textContent = '';
    host.append(search.found.length ? jobChooser(search) : allSeenPanel(search));
    return host.innerText || host.textContent || '';
  },
};
(globalThis as unknown as { RS: typeof api }).RS = api;
export default api;
