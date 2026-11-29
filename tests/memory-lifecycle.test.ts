// @vitest-environment-options { "url": "https://www.linkedin.com/jobs/view/1/" }
/*
 * Memory-hygiene regressions. Each test here pins a resource that previously had no ceiling: renderer tabs, DOM
 * observers, append-only stores, and the number of rows a long-lived screen will build. These are cheap to break
 * accidentally — a default argument, a `return` before a `finally`, one missing `disconnect()` — and expensive in
 * RAM when they do break, which is why they are pinned rather than left to review.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* ---------------- worker tabs: the ceiling and the guaranteed close ---------------- */

const stateStore = new Map<string, unknown>([
  ['work-window', 3],
  ['network-tab', 7],
]);
vi.mock('../src/storage/state', () => ({
  read: vi.fn(async (key: string) => stateStore.get(key)),
  write: vi.fn(async (key: string, value: unknown) => void stateStore.set(key, value)),
}));

const tabs = {
  get: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  sendMessage: vi.fn(),
  query: vi.fn(),
  remove: vi.fn(),
  onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
  onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
};
const windows = { update: vi.fn(), get: vi.fn(), create: vi.fn(), remove: vi.fn(), getLastFocused: vi.fn(), getAll: vi.fn() };

describe('worker tab lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    stateStore.clear();
    stateStore.set('work-window', 3);
    stateStore.set('network-tab', 7);
    let next = 100;
    tabs.get.mockResolvedValue({ id: 7, windowId: 3, status: 'complete', url: 'https://www.linkedin.com/jobs/view/1/' });
    tabs.update.mockResolvedValue({});
    tabs.sendMessage.mockResolvedValue({ ok: true });
    tabs.create.mockImplementation(async () => ({ id: next++, windowId: 3 }));
    tabs.remove.mockResolvedValue(undefined);
    tabs.query.mockResolvedValue([{ id: 7, windowId: 3 }]);
    windows.get.mockResolvedValue({ id: 3 });
    windows.getAll.mockResolvedValue([{ id: 1 }]);
    vi.stubGlobal('chrome', { tabs, windows, scripting: { executeScript: vi.fn() } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('never holds more than the ceiling of renderer tabs open at once', async () => {
    const { acquireWorkerSlot, MAX_CONCURRENT_WORKER_TABS, liveWorkerTabCount } = await import('../src/background/network-browser');
    let live = 0,
      peak = 0;
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        const release = await acquireWorkerSlot();
        live++;
        peak = Math.max(peak, live);
        await new Promise(resolve => setTimeout(resolve, 3));
        live--;
        release();
      }),
    );
    expect(peak).toBe(MAX_CONCURRENT_WORKER_TABS);
    expect(MAX_CONCURRENT_WORKER_TABS).toBeLessThanOrEqual(2);
    expect(liveWorkerTabCount()).toBe(0);
  });

  it('gives the slot back when the page read throws, so one bad page cannot starve the pool', async () => {
    const { readPagesInParallel, liveWorkerTabCount } = await import('../src/background/network-browser');
    const urls = Array.from({ length: 6 }, (_, i) => `https://boards.greenhouse.io/acme/jobs/${i}`);
    await readPagesInParallel(
      urls,
      async () => {
        throw new Error('page did not load');
      },
      new AbortController().signal,
      { staggerMs: 0 },
    );
    expect(liveWorkerTabCount()).toBe(0);
  });

  it('closes every tab it opened even when every read throws', async () => {
    const { readPagesInParallel } = await import('../src/background/network-browser');
    tabs.query.mockResolvedValue([{ id: 7, windowId: 3 }, { id: 100 }, { id: 101 }]);
    await readPagesInParallel(
      ['https://boards.greenhouse.io/acme/jobs/1', 'https://boards.greenhouse.io/acme/jobs/2'],
      async () => {
        throw new Error('boom');
      },
      new AbortController().signal,
      { staggerMs: 0 },
    );
    const opened = tabs.create.mock.results.length;
    const closed = tabs.remove.mock.calls.flatMap(call => (Array.isArray(call[0]) ? call[0] : [call[0]])).length;
    expect(opened).toBeGreaterThan(0);
    expect(closed + 1).toBeGreaterThanOrEqual(opened); // one tab may be emptied and kept as the spare instead
  });

  it('honours a ceiling the governor lowered, not just its own constant', async () => {
    const { acquireWorkerSlot, liveWorkerTabCount } = await import('../src/background/network-browser');
    const { setMemoryReader, resetGovernor } = await import('../src/background/memory-governor');
    resetGovernor();
    setMemoryReader(async () => ({ capacity: 4 * 1024 ** 3, available: 1.4 * 1024 ** 3 })); // a 4 GB laptop
    const first = await acquireWorkerSlot();
    expect(liveWorkerTabCount()).toBe(1);
    let second = false;
    void acquireWorkerSlot().then(release => {
      second = true;
      release();
    });
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(second).toBe(false); // one tab is this machine's whole budget
    first();
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(second).toBe(true); // and it is admitted the moment the first finishes
    setMemoryReader(undefined);
    resetGovernor();
  });

  it('reaps tabs a previous service-worker generation left loaded, keeping one blank spare', async () => {
    const { reapOrphanWorkTabs } = await import('../src/background/network-browser');
    tabs.query.mockResolvedValue([{ id: 50, windowId: 3 }, { id: 51 }, { id: 52 }, { id: 53 }]);
    const dropped = await reapOrphanWorkTabs();
    expect(dropped).toBe(3);
    expect(tabs.remove).toHaveBeenCalledWith([51, 52, 53]);
    expect(tabs.update).toHaveBeenCalledWith(50, { url: 'about:blank' });
    expect(stateStore.get('network-tab')).toBe(-1);
  });

  it('forgets the work window when the person has already closed it', async () => {
    const { reapOrphanWorkTabs } = await import('../src/background/network-browser');
    tabs.query.mockRejectedValue(new Error('No window with id 3'));
    expect(await reapOrphanWorkTabs()).toBe(0);
    expect(stateStore.get('work-window')).toBe(-1);
    expect(stateStore.get('work-spare')).toBe(-1);
  });

  it('reclaims the idle about:blank spare tab when releaseIdleRenderers runs under pressure', async () => {
    const { releaseIdleRenderers } = await import('../src/background/network-browser');
    stateStore.set('work-spare', 88);
    tabs.query.mockResolvedValue([
      { id: 88, windowId: 3, url: 'about:blank' },
      { id: 89, windowId: 3, url: 'https://www.linkedin.com/jobs/' },
    ]);
    expect(await releaseIdleRenderers()).toBe(true);
    expect(tabs.remove).toHaveBeenCalledWith([88]);
    expect(stateStore.get('work-spare')).toBe(-1);
  });

  it('wakes a queued waiter immediately when the sole live tab releases under critical pressure', async () => {
    const { setMemoryReader, resetGovernor } = await import('../src/background/memory-governor');
    const { acquireWorkerSlot, liveWorkerTabCount } = await import('../src/background/network-browser');
    resetGovernor();
    setMemoryReader(async () => ({ capacity: 4 * 1024 * 1024 * 1024, available: 300 * 1024 * 1024 }));
    try {
      const first = await acquireWorkerSlot();
      expect(liveWorkerTabCount()).toBe(1);
      let woke = false;
      const secondPromise = acquireWorkerSlot().then(release => {
        woke = true;
        return release;
      });
      await new Promise(r => setTimeout(r, 30));
      expect(woke).toBe(false);
      await first();
      const second = await secondPromise;
      expect(woke).toBe(true);
      await second();
      expect(liveWorkerTabCount()).toBe(0);
    } finally {
      setMemoryReader(undefined);
      resetGovernor();
    }
  });
});

/* ---------------- DOM observers: one per wait, and always disconnected ---------------- */

describe('content-script observer lifecycle', () => {
  let built = 0;
  let live = 0;
  class CountingObserver {
    constructor(private readonly fn: () => void) {
      built++;
      void this.fn;
    }
    observe(_root?: Node, _options?: MutationObserverInit): void {
      live++;
    }
    disconnect(): void {
      live = Math.max(0, live - 1);
    }
    takeRecords(): [] {
      return [];
    }
  }
  beforeEach(() => {
    built = 0;
    live = 0;
    vi.resetModules();
    vi.stubGlobal('MutationObserver', CountingObserver as unknown as typeof MutationObserver);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('builds one observer for the whole wait, not one per poll, and disconnects it on success', async () => {
    const { wait } = await import('../src/content/dom');
    let ready = false;
    setTimeout(() => (ready = true), 700); // spans several 250ms poll ticks
    await wait(() => (ready ? 'here' : null), new AbortController().signal, 5000);
    expect(built).toBe(1);
    expect(live).toBe(0);
  });

  it('disconnects when the wait times out', async () => {
    const { wait } = await import('../src/content/dom');
    await expect(wait(() => null, new AbortController().signal, 400)).rejects.toThrow();
    expect(built).toBe(1);
    expect(live).toBe(0);
  });

  it('disconnects when the run is aborted mid-wait', async () => {
    const { wait } = await import('../src/content/dom');
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    await expect(wait(() => null, controller.signal, 5000)).rejects.toThrow();
    expect(live).toBe(0);
  });

  it('does not watch attributes or character data, which fire on every hover on a page like LinkedIn', async () => {
    const seen: MutationObserverInit[] = [];
    class RecordingObserver extends CountingObserver {
      override observe(_root?: Node, options?: MutationObserverInit): void {
        if (options) seen.push(options);
        super.observe();
      }
    }
    vi.stubGlobal('MutationObserver', RecordingObserver as unknown as typeof MutationObserver);
    vi.resetModules();
    const { wait } = await import('../src/content/dom');
    await expect(wait(() => null, new AbortController().signal, 300)).rejects.toThrow();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ childList: true, subtree: true });
  });
});

/* ---------------- storage: append-only stores have a ceiling ---------------- */

describe('store retention', () => {
  afterEach(async () => {
    const { clearDatabase, closeDatabase } = await import('../src/storage/database');
    await clearDatabase();
    await closeDatabase();
  });

  it('trims an append-only store to its newest records and leaves the rest alone', async () => {
    const { put, all, compactStore } = await import('../src/storage/database');
    for (let i = 0; i < 260; i++) await put('events', { id: `e${i}`, occurredAt: i, type: 'submitted' });
    const dropped = await compactStore('events', 200);
    const left = await all('events');
    expect(dropped).toBe(60);
    expect(left).toHaveLength(200);
    expect(left.some(e => e.id === 'e259')).toBe(true);
    expect(left.some(e => e.id === 'e0')).toBe(false);
  });

  it('does nothing when a store is already inside its cap', async () => {
    const { put, compactStore, all } = await import('../src/storage/database');
    for (let i = 0; i < 5; i++) await put('events', { id: `e${i}`, occurredAt: i });
    expect(await compactStore('events', 200)).toBe(0);
    expect(await all('events')).toHaveLength(5);
  });

  it('applies every configured cap in one pass', async () => {
    const { put, compactStores, all, RETENTION } = await import('../src/storage/database');
    expect(RETENTION.events).toBeDefined();
    for (let i = 0; i < 220; i++) await put('events', { id: `e${i}`, occurredAt: i });
    for (let i = 0; i < 130; i++) await put('notifications', { id: `n${i}`, at: i });
    await compactStores();
    expect((await all('events')).length).toBeLessThanOrEqual(RETENTION.events!);
    expect((await all('notifications')).length).toBeLessThanOrEqual(RETENTION.notifications!);
  });
});

/* ---------------- UI: long lists are paged, not built whole ---------------- */

describe('screen rendering caps', () => {
  it('pages the activity timeline instead of building a row for every event', async () => {
    const { activity } = await import('../src/ui/workbench/screens/activity');
    const events = Array.from({ length: 180 }, (_, i) => ({
      id: `e${i}`,
      company: `Company ${i}`,
      title: `Event ${i}`,
      type: 'submitted',
      source: 'linkedin',
      confidence: 'confirmed',
      occurredAt: Date.now() - i * 1000,
    }));
    const ctx = {
      view: { events, counts: { submitted: 180, uncertain: 0 }, campaign: { id: 'c1' }, replies: 0, peopleIdentified: 0 },
      go: () => undefined,
      run: async () => undefined,
    };
    const node = activity(ctx as never);
    expect(node.querySelectorAll('.row-queue')).toHaveLength(50);
    expect(node.querySelector('.pager-bar')).not.toBeNull();
    expect(node.textContent).toContain('Showing 1–50 of 180');
  });
});
