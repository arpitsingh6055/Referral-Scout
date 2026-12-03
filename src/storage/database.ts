/*
 * Local storage for the extension, using the browser's built-in IndexedDB. Nothing leaves the computer.
 *   meta         - small named values; the whole outreach state lives under one key
 *   aiJobs       - one record per ChatGPT task, so an interrupted task can be recovered
 *
 * Version 2 adds the campaign layer. These are separate stores rather than more keys under `meta` because the queue
 * must survive a crash mid-write and be read a record at a time: holding hundreds of applications inside one blob
 * means every status change rewrites the lot, and a half-written blob loses the whole queue.
 *   campaigns    - one per search the person set up
 *   jobs         - canonical vacancies, deduplicated across sources, with their provenance
 *   companies    - shared employer identity across jobs and people
 *   profiles     - the candidate record: education, employment, projects, skills, documents
 *   applications - the durable application queue; the source of truth, keyed by applicationId, never by tab
 *   exceptions   - the "Needs you" inbox, shared across applications
 *   facts        - the Answer Bank
 *   contacts     - deduplicated people, one record per person across companies and channels
 *   outreach     - referral/email tasks, one state machine per channel
 *   threads      - Gmail thread metadata for outcome recognition
 *   aiContexts   - per-application provider context, so one application never reads another's answer
 *   events       - append-only outcome ledger
 *   notifications- what the person was told, and whether they have seen it
 *   audit        - local trace of significant changes
 *   seenJobs     - discovery memory: one record per opening met, with when it was shown to the person
 *
 * Version 5 adds `seenJobs`. It is its own store rather than fields on `jobs` for two reasons. A row in `jobs`
 * proves the worker retrieved a listing, not that the person ever saw it, and the two facts must stay separable or
 * suppression starts hiding jobs nobody was shown. And existing `jobs` rows carry no evidence of having been
 * presented, so an empty new store states that honestly instead of inviting a backfill that would invent history.
 */
export interface Meta {
  id: string;
  value: unknown;
}
export interface AiJobRecord {
  id: string;
  owner: string;
  createdAt: number;
  [key: string]: unknown;
}
/** Every campaign-layer record is stored as-is and keyed by `id`; the shapes live in src/shared. */
export interface Keyed {
  id: string;
  [key: string]: unknown;
}
export interface Records {
  meta: Meta;
  aiJobs: AiJobRecord;
  campaigns: Keyed;
  jobs: Keyed;
  companies: Keyed;
  profiles: Keyed;
  applications: Keyed;
  exceptions: Keyed;
  facts: Keyed;
  contacts: Keyed;
  outreach: Keyed;
  threads: Keyed;
  aiContexts: Keyed;
  events: Keyed;
  notifications: Keyed;
  audit: Keyed;
  conversations: Keyed;
  actionItems: Keyed;
  opportunityNotes: Keyed;
  seenJobs: Keyed;
}
export type Store = keyof Records;
const stores: Store[] = [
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
  'seenJobs',
];
export const DB_NAME = 'cold-contact';
/**
 * 1 - meta and aiJobs only (the per-tab engine).
 * 2 - the campaign layer.
 * 3 - the full entity set of specification 18.
 * 4 - opportunity-centred coordination: conversations, actionItems, opportunityNotes.
 * 5 - discovery memory: seenJobs, so a repeat search can tell a new opening from one already shown.
 *
 * Upgrades only ever add stores. Nothing existing is rewritten or dropped, so an upgrade cannot lose the person's
 * saved people, answers or history, and rolling back to the previous build leaves their data readable.
 */
export const DB_VERSION = 5;
let pending: Promise<IDBDatabase> | undefined;
let resetGeneration = 0;
let resettingData = false;

/** Monotonic reset generation counter preventing debounced pre-reset writes from resurrecting wiped state. */
export const currentResetGeneration = (): number => resetGeneration;
export const isResettingData = (): boolean => resettingData;
export const shouldAbortStaleWrite = (capturedGeneration: number): boolean => resettingData || capturedGeneration !== resetGeneration;

export function beginResetGeneration(): number {
  resetGeneration += 1;
  resettingData = true;
  return resetGeneration;
}

export function finishResetGeneration(): void {
  resettingData = false;
}

export function openDatabase(): Promise<IDBDatabase> {
  if (pending) return pending;
  pending = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      for (const name of stores)
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        pending = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      pending = undefined;
      reject(request.error);
    };
    request.onblocked = () => {
      pending = undefined;
      reject(new Error('Storage is busy. Close other Referral Scout windows and try again.'));
    };
  });
  return pending;
}

async function operation<T>(name: Store, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const once = async (): Promise<T> => {
    const db = await openDatabase();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(name, mode);
      const req = run(tx.objectStore(name));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? req.error ?? new Error('Transaction aborted'));
      tx.onerror = () => reject(tx.error ?? req.error);
    });
  };
  try {
    return await once();
  } catch (error) {
    /*
     * A database upgrade, or a second window opening one, closes this handle through `onversionchange`. A call that
     * had already taken the old handle then starts a transaction on a closed database, and the raw
     * `InvalidStateError` reached the panel. Reopening and trying once more is the whole fix; a second failure is
     * a real one and is reported.
     */
    const closed = error instanceof DOMException && error.name === 'InvalidStateError';
    if (!closed) throw error;
    pending = undefined;
    return await once();
  }
}
export async function put<S extends Store>(store: S, record: Records[S]): Promise<void> {
  await operation(store, 'readwrite', s => s.put(record));
}
export async function get<S extends Store>(store: S, id: string): Promise<Records[S] | undefined> {
  return operation(store, 'readonly', s => s.get(id) as IDBRequest<Records[S] | undefined>);
}
export async function all<S extends Store>(store: S): Promise<Records[S][]> {
  return operation(store, 'readonly', s => s.getAll() as IDBRequest<Records[S][]>);
}
export async function remove(store: Store, id: string): Promise<void> {
  await operation(store, 'readwrite', s => s.delete(id));
}
/*
 * Append-only stores had no ceiling of any kind: nothing in this file ever deleted an old event, and
 * `all('events')` loads the whole store into the service worker and then clones it to the workbench. Over months
 * that grows without limit in three places at once. These caps are applied once per service-worker generation, so
 * reads stay bounded without needing a new index and a database version bump.
 */
export const RETENTION: Partial<Record<Store, number>> = { events: 200, audit: 200, notifications: 100, aiJobs: 200 };
/** Best-effort age of a record, newest first. Stores use different names for their timestamp. */
const stamp = (record: { [key: string]: unknown }): number => {
  for (const key of ['occurredAt', 'at', 'updatedAt', 'createdAt', 'savedAt']) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return 0;
};
/** Trims one store to its newest `keep` records. Returns how many were dropped. */
export async function compactStore(name: Store, keep: number): Promise<number> {
  const records = (await all(name)) as { id: string; [key: string]: unknown }[];
  if (records.length <= keep) return 0;
  const doomed = [...records].sort((a, b) => stamp(b) - stamp(a)).slice(keep);
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    const store = tx.objectStore(name);
    for (const record of doomed) store.delete(record.id);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
  return doomed.length;
}
/** Applies every cap in `RETENTION`. Safe to call repeatedly; does nothing once the stores are inside their caps. */
export async function compactStores(): Promise<number> {
  let dropped = 0;
  for (const [name, keep] of Object.entries(RETENTION)) dropped += await compactStore(name as Store, keep).catch(() => 0);
  return dropped;
}
export async function closeDatabase(): Promise<void> {
  if (pending) (await pending).close();
  pending = undefined;
}
export async function clearDatabase(): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    for (const store of stores) tx.objectStore(store).clear();
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}
