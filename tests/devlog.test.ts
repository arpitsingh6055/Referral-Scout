import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { withAttachment } from '../src/shared/attachment';

/**
 * Developer mode keeps a log of a fill, in order, and downloads it as one zip whose master file lists every other
 * file. These pin: nothing is written while it is off; entries keep their order; the zip holds exactly the files the
 * index names, in run folders, with the message and the attached file sent to ChatGPT kept apart.
 */
let store: Record<string, unknown> = {};
beforeEach(() => {
  store = {};
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => void Object.assign(store, o),
      },
      onChanged: { addListener: () => undefined },
    },
  });
});
afterEach(async () => {
  const m = await import('../src/shared/devlog');
  await m.clearDevLog();
  m.resetDevModeCache();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('developer log', () => {
  it('writes nothing while developer mode is off', async () => {
    const m = await import('../src/shared/devlog');
    let built = false;
    await m.devLog({ kind: 'read', title: 'x', body: () => ((built = true), { a: 1 }) });
    expect(await m.readDevLog()).toEqual([]);
    // The body of an entry is not even built while it is off: logging costs nothing then.
    expect(built).toBe(false);
  });

  it('keeps every entry, in order, and zips them under one index', async () => {
    const m = await import('../src/shared/devlog');
    await m.setDevMode(true);
    const run = 'run-abc';
    const sent = withAttachment('Fill these fields.', { name: 'application-page.html', text: '<form><input id="a"></form>' });
    const parts = m.splitSent(sent);
    void m.devLog({ kind: 'run-start', title: 'https://jobs.example/1', run, body: { url: 'https://jobs.example/1' } });
    void m.devLog({ kind: 'read', title: 'attempt 1 · 3 fields', run, step: 0, body: { fields: [{ id: 'a', label: 'Name' }] } });
    void m.devLog({ kind: 'page-before', title: '3 fields', run, step: 0, ext: 'html', body: '<html><input value=""></html>' });
    void m.devLog({ kind: 'sent', title: 'fill quick 1', run, step: 0, ext: 'txt', body: parts.words });
    void m.devLog({ kind: 'sent-file', title: parts.file!.name, run, step: 0, ext: 'txt', body: parts.file!.text });
    void m.devLog({ kind: 'reply', title: 'fill quick 1', run, step: 0, ext: 'txt', body: '{"fill":[{"id":"a","value":"Asha"}]}' });
    void m.devLog({ kind: 'interpreted', title: 'final plan', run, step: 0, body: { fill: [{ id: 'a', value: 'Asha' }] } });
    void m.devLog({ kind: 'page-after', title: 'after', run, step: 0, ext: 'html', body: '<html><input value="Asha"></html>' });
    void m.devLog({ kind: 'navigation', title: 'next', run, step: 0, body: { kind: 'next' } });
    void m.devLog({ kind: 'read', title: 'attempt 1 · 2 fields', run, step: 1, body: { fields: [] } });
    // A ChatGPT call made for other work (ranking jobs) belongs to no run.
    await m.devLog({ kind: 'sent', title: 'RANK_JOBS', ext: 'txt', body: 'Rank these jobs.' });

    const entries = await m.readDevLog();
    expect(entries.map(e => e.kind)).toEqual([
      'run-start',
      'read',
      'page-before',
      'sent',
      'sent-file',
      'reply',
      'interpreted',
      'page-after',
      'navigation',
      'read',
      'sent',
    ]);
    expect(entries.map(e => e.seq)).toEqual([...entries.map(e => e.seq)].sort((a, b) => a - b));
    expect(parts.words).toBe('Fill these fields.');

    const zip = unzipSync(m.buildDevLogZip(entries, { version: '9.9.9', exportedAt: Date.UTC(2026, 11, 13) }));
    const names = Object.keys(zip);
    const index = JSON.parse(strFromU8(zip['00-index.json']!)) as { files: { file: string; kind: string }[]; runs: string[] };
    // The master file names every other file in the zip, and nothing else is in it.
    expect(names.sort()).toEqual(['00-INDEX.md', '00-index.json', ...index.files.map(f => f.file)].sort());
    expect(index.runs).toEqual([run]);
    // Listed in the order things happened; each file name starts with that order.
    expect(index.files.map(f => Number(/\/(\d{5})-/.exec(f.file)![1]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const md = strFromU8(zip['00-INDEX.md']!);
    for (const f of index.files) expect(md).toContain(f.file);
    // The message and the attached file are separate files; the page after the change shows the typed value.
    const file = (kind: string, n = 0) => strFromU8(zip[index.files.filter(f => f.kind === kind)[n]!.file]!);
    expect(file('sent')).toBe('Fill these fields.');
    expect(file('sent-file')).toBe('<form><input id="a"></form>');
    expect(file('page-after')).toContain('value="Asha"');
    expect(index.files.find(f => f.kind === 'page-after')!.file).toMatch(/^runs\/run-abc\/\d{5}-step01-page-after-after\.html$/);
    expect(index.files.at(-1)!.file).toMatch(/^other-chatgpt-calls\//);
    expect(index.files.filter(f => f.kind === 'read')[1]!.file).toContain('-step02-');
  });

  it('clears everything', async () => {
    const m = await import('../src/shared/devlog');
    await m.setDevMode(true);
    await m.devLog({ kind: 'note', title: 'x', body: 'y' });
    expect((await m.devLogStats()).entries).toBe(1);
    await m.clearDevLog();
    expect((await m.devLogStats()).entries).toBe(0);
  });

  it('keeps every entry when the worker, the side panel and the dashboard write at the same time', async () => {
    // Each part of the extension loads its own copy of the logger, with its own count. Two copies here.
    const worker = await import('../src/shared/devlog');
    vi.resetModules();
    const panel = await import('../src/shared/devlog');
    await worker.setDevMode(true);
    for (let i = 0; i < 5; i++) {
      await worker.devLog({ kind: 'read', title: `worker ${i}`, run: 'run-a', body: { i } });
      await panel.devLog({ kind: 'click', title: `panel ${i}`, body: { i } });
    }
    const all = await worker.readDevLog();
    expect(all).toHaveLength(10);
    expect(all.map(e => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(all.filter(e => e.title.startsWith('worker')).map(e => e.title)).toEqual([
      'worker 0',
      'worker 1',
      'worker 2',
      'worker 3',
      'worker 4',
    ]);
    await panel.clearDevLog();
    panel.resetDevModeCache();
  });
});
