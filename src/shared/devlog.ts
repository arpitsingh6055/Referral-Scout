/*
 * Developer mode: a complete, local record of what the extension read, what it sent to ChatGPT, what came back, how
 * the reply was read, and what the page looked like after each change.
 *
 * Off unless the person turns it on in Settings. Every entry is written as it happens, in order, to its own IndexedDB
 * database (not the main one), so a crash mid-run still leaves everything up to that point, turning it off or
 * clearing it can never touch saved people or applications, and nothing here ever leaves the computer unless the
 * person downloads the zip. Writing never throws and never slows the work it records.
 */
import { strToU8, zipSync } from 'fflate';
import { ATTACH_OPEN } from './attachment';

export const DEV_MODE_KEY = 'rs-dev-mode';
const DB = 'rs-devlog';
const STORE = 'entries';
/** Oldest entries are dropped past this, so a forgotten switch cannot fill the disk. */
export const MAX_ENTRIES = 4000;
/** One entry's text is cut past this; a whole page rarely comes near it. */
export const MAX_ENTRY_CHARS = 4_000_000;

export type DevKind =
  | 'run-start'
  | 'read' // the fields as the extension understood them
  | 'page-before' // the page as it was when read
  | 'routing' // which fields go where: filled from the profile, ChatGPT standard, ChatGPT thinking, left to you
  | 'local-answers' // answers taken straight from the profile, no ChatGPT
  | 'sent' // the words typed into ChatGPT
  | 'sent-file' // the file attached with them
  | 'reply' // ChatGPT's raw answer
  | 'interpreted' // the answers as read from the reply, after every check
  | 'actions' // what was typed, chosen, ticked or attached, and what each field held afterwards
  | 'page-after' // the page after those changes
  | 'site-errors' // what the site complained about
  | 'navigation' // Next, Add entry, Submit check, and where it led
  | 'run-end'
  | 'search-plan' // job search: the titles to search, and where they came from
  | 'search-query' // one title: the sites asked, with their filters
  | 'listings' // what each site returned, listing by listing
  | 'screened' // what was held back or dropped before ranking, and why
  | 'descriptions' // the job descriptions read for ranking
  | 'ranked' // ChatGPT's ranking as interpreted: scores, reasons, removals
  | 'search-result' // the final list shown, in order, and everything dropped with its reason
  | 'shown' // what the side panel or dashboard actually showed, with the data it was drawn from
  | 'click' // the person's own click, choice or typed setting in the side panel or dashboard
  | 'request' // what that asked the extension to do, and what came back
  | 'linkedin' // the extension's own action on a LinkedIn page: the page opened or the command run, and its result
  | 'note';

export interface DevEntry {
  id: string;
  /** Order of writing, across every run; the zip keeps this order. */
  seq: number;
  at: number;
  kind: DevKind;
  title: string;
  /** The application run this belongs to, if any; calls made for other work (job ranking, messages) have none. */
  run?: string;
  step?: number;
  ext: 'json' | 'html' | 'txt' | 'md';
  body: string;
  chars: number;
  truncated?: boolean;
}

/** The job search under way, so work done deep inside it (each site's pages) is filed with it. */
export const devScope: { current?: { run: string; step?: number } | undefined } = {};

/* ---------- the switch ---------- */
let cached: boolean | undefined;
let watching = false;
const area = (): chrome.storage.StorageArea | undefined => (globalThis as { chrome?: typeof chrome }).chrome?.storage?.local;
export async function devMode(): Promise<boolean> {
  if (cached !== undefined) return cached;
  const store = area();
  if (!store) return (cached = false);
  if (!watching) {
    watching = true;
    try {
      chrome.storage.onChanged.addListener((changes, name) => {
        if (name === 'local' && DEV_MODE_KEY in changes) cached = changes[DEV_MODE_KEY]!.newValue === true;
      });
    } catch {
      /* no change events here: read each time instead */
      watching = false;
    }
  }
  const got = await store.get(DEV_MODE_KEY).catch(() => ({}) as Record<string, unknown>);
  const on = (got as Record<string, unknown>)[DEV_MODE_KEY] === true;
  if (watching) cached = on;
  return on;
}
export async function setDevMode(on: boolean): Promise<void> {
  cached = on;
  await area()?.set({ [DEV_MODE_KEY]: on });
}
/** For tests. */
export function resetDevModeCache(): void {
  cached = undefined;
  watching = false;
}

/* ---------- the store ---------- */
let opening: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close();
        opening = undefined;
      };
      resolve(req.result);
    };
    req.onerror = () => {
      opening = undefined;
      reject(req.error);
    };
  });
  return opening;
}
const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

/*
 * Several parts of the extension write to this log at once: the background worker, the side panel and the
 * dashboard, each with its own memory. A counter in each would hand out the same number twice, and the second
 * entry would replace the first (that happened: a whole application fill vanished under the dashboard's entries).
 * So the key is the time, then which part wrote it, then that part's own count, and the numbers 1, 2, 3 seen in the
 * zip are given when the log is read, in that order.
 */
const WRITER = Math.random().toString(36).slice(2, 8);
let seq = 0;
/** Writes are queued so entries land in the order they were made, even when the caller does not wait. */
let queue: Promise<unknown> = Promise.resolve();

export const asText = (body: unknown): string => (typeof body === 'string' ? body : (JSON.stringify(body, null, 2) ?? ''));

/**
 * Records one entry when developer mode is on; does nothing otherwise. Never throws. `body` may be a value (written
 * as JSON) or text. Callers that need work to build the body pass a function, so nothing is built while it is off.
 */
export function devLog(entry: {
  kind: DevKind;
  title: string;
  body: unknown | (() => unknown | Promise<unknown>);
  ext?: DevEntry['ext'];
  run?: string | undefined;
  step?: number | undefined;
}): Promise<void> {
  const job = queue.then(async () => {
    try {
      if (!(await devMode())) return;
      const raw = typeof entry.body === 'function' ? await (entry.body as () => unknown)() : entry.body;
      let body = asText(raw);
      const truncated = body.length > MAX_ENTRY_CHARS;
      if (truncated) body = `${body.slice(0, MAX_ENTRY_CHARS)}\n… cut at ${MAX_ENTRY_CHARS} characters of ${body.length}`;
      const n = ++seq;
      const at = Date.now();
      const record: DevEntry = {
        id: `${String(at).padStart(15, '0')}-${WRITER}-${String(n).padStart(7, '0')}`,
        seq: n,
        at,
        kind: entry.kind,
        title: entry.title.slice(0, 200),
        ...(entry.run ? { run: entry.run } : {}),
        ...(entry.step !== undefined ? { step: entry.step } : {}),
        ext: entry.ext ?? (typeof raw === 'string' ? 'txt' : 'json'),
        body,
        chars: body.length,
        ...(truncated ? { truncated: true } : {}),
      };
      const d = await db();
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record);
      await done(tx);
      if (n % 50 === 0) await prune();
    } catch {
      /* A log that cannot be written is lost; the work it describes goes on. */
    }
  });
  queue = job;
  return job;
}

async function prune(): Promise<void> {
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const count = await new Promise<number>(r => {
    const q = store.count();
    q.onsuccess = () => r(q.result);
    q.onerror = () => r(0);
  });
  let extra = count - MAX_ENTRIES;
  if (extra > 0) {
    // Keys start with the time, so the cursor walks oldest first.
    await new Promise<void>(resolve => {
      const cur = store.openKeyCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c || extra-- <= 0) return resolve();
        store.delete(c.primaryKey);
        c.continue();
      };
      cur.onerror = () => resolve();
    });
  }
  await done(tx);
}

export async function readDevLog(): Promise<DevEntry[]> {
  const d = await db();
  const tx = d.transaction(STORE, 'readonly');
  const all = await new Promise<DevEntry[]>((resolve, reject) => {
    const q = tx.objectStore(STORE).getAll();
    q.onsuccess = () => resolve(q.result as DevEntry[]);
    q.onerror = () => reject(q.error);
  });
  // Keys sort by time first, so this is the order things happened in, across every part that wrote.
  return all.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((e, i) => ({ ...e, seq: i + 1 }));
}
export async function devLogStats(): Promise<{ entries: number; chars: number; runs: number }> {
  const all = await readDevLog().catch(() => [] as DevEntry[]);
  return { entries: all.length, chars: all.reduce((n, e) => n + e.chars, 0), runs: new Set(all.map(e => e.run).filter(Boolean)).size };
}
export async function clearDevLog(): Promise<void> {
  await queue.catch(() => undefined);
  const d = await db();
  const tx = d.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).clear();
  await done(tx);
  seq = 0;
}

/* ---------- the zip ---------- */
const slug = (s: string, max = 48): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max) || 'entry';
const stamp = (t: number): string =>
  new Date(t)
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d+Z$/, ' UTC');
const KIND_WORDS: Record<DevKind, string> = {
  'run-start': 'Run started',
  read: 'Fields read from the page',
  'page-before': 'Page HTML when read',
  routing: 'Where each field was sent',
  'local-answers': 'Answers from your profile (no ChatGPT)',
  sent: 'Sent to ChatGPT (message)',
  'sent-file': 'Sent to ChatGPT (attached file)',
  reply: 'ChatGPT reply (raw)',
  interpreted: 'Reply as interpreted',
  actions: 'Actions on the page and their results',
  'page-after': 'Page HTML after the changes',
  'site-errors': "The site's error messages",
  navigation: 'Navigation',
  'run-end': 'Run finished',
  'search-plan': 'Job search: titles to search',
  'search-query': 'Job search: one title, sites and filters',
  listings: 'Job search: listings returned',
  screened: 'Job search: held back or dropped before ranking',
  descriptions: 'Job search: descriptions read',
  ranked: 'Job search: ranking as interpreted',
  'search-result': 'Job search: final list and every drop',
  shown: 'Shown in the app',
  click: 'Your click or choice',
  request: 'Asked of the extension, and its answer',
  linkedin: 'LinkedIn action by the extension',
  note: 'Note',
};

/** The file name an entry gets in the zip: its order, its step, what it is. */
export function fileNameOf(e: DevEntry): string {
  const n = String(e.seq).padStart(5, '0');
  const step = e.step !== undefined ? `step${String(e.step + 1).padStart(2, '0')}-` : '';
  const folder = e.run
    ? `${e.run.startsWith('search-') ? 'job-searches' : 'runs'}/${slug(e.run, 40)}/`
    : e.kind === 'shown'
      ? 'shown-in-app/'
      : e.kind === 'click' || e.kind === 'request'
        ? 'your-actions/'
        : e.kind === 'linkedin'
          ? 'linkedin-actions/'
          : 'other-chatgpt-calls/';
  return `${folder}${n}-${step}${e.kind}-${slug(e.title, 40)}.${e.ext}`;
}

/** Splits text sent to ChatGPT into the words typed and the attached file, the way the ChatGPT tab does. */
export function splitSent(prompt: string): { words: string; file?: { name: string; text: string } } {
  const at = prompt.indexOf(ATTACH_OPEN);
  if (at < 0) return { words: prompt };
  const rest = prompt.slice(at + ATTACH_OPEN.length);
  const nl = rest.indexOf('\n');
  return { words: prompt.slice(0, at), file: { name: rest.slice(0, nl).trim(), text: rest.slice(nl + 1) } };
}

/**
 * One zip: `00-INDEX.md` (the master file, a table of every file in order with what it is), `00-index.json` (the
 * same for scripts), then every entry as its own file, grouped by run and numbered in the order it happened.
 */
export function buildDevLogZip(entries: DevEntry[], meta: { version: string; exportedAt: number }): Uint8Array {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  const files: Record<string, Uint8Array> = {};
  const rows = sorted.map(e => {
    const file = fileNameOf(e);
    files[file] = strToU8(e.body);
    return {
      file,
      seq: e.seq,
      at: stamp(e.at),
      run: e.run ?? '',
      step: e.step !== undefined ? e.step + 1 : '',
      kind: e.kind,
      what: KIND_WORDS[e.kind],
      title: e.title,
      chars: e.chars,
      ...(e.truncated ? { truncated: true } : {}),
    };
  });
  const runs = [...new Set(sorted.map(e => e.run).filter((r): r is string => !!r))];
  const cell = (s: string | number): string => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const md = [
    '# Referral Scout developer log',
    '',
    `Exported ${stamp(meta.exportedAt)} from version ${meta.version}. ${sorted.length} files: ${runs.filter(r => !r.startsWith('search-')).length} application fill${runs.filter(r => !r.startsWith('search-')).length === 1 ? '' : 's'}, ${runs.filter(r => r.startsWith('search-')).length} job search${runs.filter(r => r.startsWith('search-')).length === 1 ? '' : 'es'}.`,
    '',
    'Each application run is a folder under `runs/`. Inside it, files are numbered in the order things happened, so reading them in order replays the run:',
    'fields read and page HTML, where each field was sent, the message and attached file sent to ChatGPT, its raw reply,',
    'the reply as interpreted, what was done on the page and what each field held afterwards, the page HTML after the',
    'changes, then the next step. Each job search is a folder under `job-searches/`: the titles planned, each title searched',
    'on each site with its filters, every listing returned, what was held back or dropped and why, the descriptions read,',
    'the ranking sent to ChatGPT and its reply, the ranking as interpreted, and the final list. ChatGPT calls made for',
    'other work (messages, referral planning outside a search) are in `other-chatgpt-calls/`.',
    '',
    'This log holds your CV text, profile answers and the pages you filled. Share it only with people you trust.',
    '',
    ...runs.flatMap(run => {
      const own = rows.filter(r => r.run === run);
      return [
        `## ${run.startsWith('search-') ? 'Job search' : 'Application fill'} ${run}`,
        '',
        '| # | Time | Step | What | Detail | File | Characters |',
        '|---|---|---|---|---|---|---|',
        ...own.map(
          r =>
            `| ${r.seq} | ${r.at} | ${r.step} | ${cell(r.what)} | ${cell(r.title)} | \`${r.file}\` | ${r.chars}${r.truncated ? ' (cut)' : ''} |`,
        ),
        '',
      ];
    }),
    ...[
      ['Shown in the app', (r: (typeof rows)[number]) => !r.run && r.kind === 'shown'] as const,
      [
        'Your clicks and what they asked for',
        (r: (typeof rows)[number]) => !r.run && (r.kind === 'click' || r.kind === 'request'),
      ] as const,
      ['LinkedIn actions by the extension', (r: (typeof rows)[number]) => !r.run && r.kind === 'linkedin'] as const,
      ['Other ChatGPT calls', (r: (typeof rows)[number]) => !r.run && !['shown', 'click', 'request', 'linkedin'].includes(r.kind)] as const,
    ].flatMap(([heading, pick]) =>
      rows.some(pick)
        ? [
            `## ${heading}`,
            '',
            '| # | Time | What | Detail | File | Characters |',
            '|---|---|---|---|---|---|',
            ...rows
              .filter(pick)
              .map(
                r =>
                  `| ${r.seq} | ${r.at} | ${cell(r.what)} | ${cell(r.title)} | \`${r.file}\` | ${r.chars}${r.truncated ? ' (cut)' : ''} |`,
              ),
            '',
          ]
        : [],
    ),
    // One list across everything, so what the app showed can be read beside what the worker did at that moment.
    '## Everything in the order it happened',
    '',
    '| # | Time | What | File |',
    '|---|---|---|---|',
    ...rows.map(r => `| ${r.seq} | ${r.at} | ${cell(r.what)} | \`${r.file}\` |`),
    '',
  ].join('\n');
  files['00-INDEX.md'] = strToU8(md);
  files['00-index.json'] = strToU8(
    JSON.stringify({ version: meta.version, exportedAt: new Date(meta.exportedAt).toISOString(), runs, files: rows }, null, 2),
  );
  return zipSync(files, { level: 6 });
}
