/*
 * The adaptive resource governor.
 *
 * The most important test in this file is the last one: with no memory API the governor must behave exactly as the
 * extension did before it existed. The governor's effect is invisible on a healthy machine and only shows up on a
 * constrained one, which makes it easy to ship a bug that silently pins everyone to a single tab — the fallback
 * assertions are the guard against that, not an afterthought.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ABSOLUTE_MAX_WORKER_TABS,
  FALLBACK_WORKER_TABS,
  OS_RESERVE,
  RENDERER_COST,
  affordableSlots,
  applicationWorkers,
  capacityCeiling,
  ceilingFor,
  describeTier,
  nextTier,
  paceMultiplier,
  registerPressureRelief,
  enableSessionPersistence,
  resetGovernor,
  setMemoryReader,
  snapshot,
  staggerMultiplier,
  thresholds,
  tierFor,
  workerCeiling,
} from '../src/background/memory-governor';

const GB = 1024 * 1024 * 1024;
const machine = (capacityGb: number, availableGb: number) => ({ capacity: capacityGb * GB, available: availableGb * GB });
/** Each call advances past the 5s sample TTL so the governor re-reads rather than serving a cached figure. */
let clock = 0;
const tick = (ms = 6000): number => (clock += ms);

beforeEach(() => {
  clock = 1_000_000;
  resetGovernor();
});
afterEach(() => {
  setMemoryReader(undefined);
  resetGovernor();
});

/* -------------------------------- arithmetic -------------------------------- */

describe('ceiling arithmetic', () => {
  it('sets the capacity ceiling so a tier holds on a busy machine, not only an idle one', () => {
    expect(capacityCeiling(4 * GB)).toBe(1);
    expect(capacityCeiling(8 * GB)).toBe(2);
    expect(capacityCeiling(16 * GB)).toBe(ABSOLUTE_MAX_WORKER_TABS);
    expect(capacityCeiling(64 * GB)).toBe(ABSOLUTE_MAX_WORKER_TABS);
  });

  it('falls back rather than returning nonsense for an unusable capacity', () => {
    expect(capacityCeiling(0)).toBe(FALLBACK_WORKER_TABS);
    expect(capacityCeiling(Number.NaN)).toBe(FALLBACK_WORKER_TABS);
  });

  it('prices each slot at a whole renderer after setting the OS reserve aside', () => {
    expect(affordableSlots(OS_RESERVE - 1)).toBe(0);
    expect(affordableSlots(OS_RESERVE + RENDERER_COST)).toBe(1);
    expect(affordableSlots(OS_RESERVE + 3 * RENDERER_COST)).toBe(3);
  });

  it('never wedges the engine: zero affordable slots still allows one when nothing is running', () => {
    expect(ceilingFor('critical', 4 * GB, 100 * 1024 * 1024, 0)).toBe(1);
    // With a tab already live, zero means no new admissions — backpressure, not a stop.
    expect(ceilingFor('critical', 4 * GB, 100 * 1024 * 1024, 1)).toBe(0);
  });

  it('keeps every threshold above an absolute floor so a ratio cannot be meaningless on a small machine', () => {
    const small = thresholds(4 * GB);
    const large = thresholds(32 * GB);
    expect(small.criticalEnter).toBeGreaterThanOrEqual(800 * 1024 * 1024);
    expect(large.criticalEnter).toBeGreaterThan(small.criticalEnter);
    // Every exit sits above its entry, which is what stops the controller thrashing across one line.
    expect(small.criticalExit).toBeGreaterThan(small.criticalEnter);
    expect(small.constrainedExit).toBeGreaterThan(small.constrainedEnter);
  });
});

/* -------------------------------- tiers and hysteresis -------------------------------- */

describe('tier selection', () => {
  it('reads each machine class the way the spec describes', () => {
    expect(tierFor(4 * GB, 0.4 * GB)).toBe('critical');
    expect(tierFor(8 * GB, 1 * GB)).toBe('constrained');
    expect(tierFor(8 * GB, 4 * GB)).toBe('balanced');
    expect(tierFor(16 * GB, 9 * GB)).toBe('performance');
  });

  it('never promotes an 8 GB machine to performance however much is free', () => {
    expect(tierFor(8 * GB, 7.9 * GB)).toBe('balanced');
  });

  it('drops a tier on one bad sample, with no dwell', () => {
    expect(nextTier('performance', 16 * GB, 0.5 * GB, 0)).toBe('critical');
    expect(nextTier('balanced', 8 * GB, 1 * GB, 0)).toBe('constrained');
  });

  it('refuses to climb back until the higher exit threshold is cleared and the dwell has passed', () => {
    const capacity = 8 * GB;
    const t = thresholds(capacity);
    // Above the entry but below the exit: the gap exists precisely so this does not move.
    const between = (t.constrainedEnter + t.constrainedExit) / 2;
    expect(nextTier('constrained', capacity, between, 10 * 60_000)).toBe('constrained');
    // Past the exit but too soon.
    expect(nextTier('constrained', capacity, t.constrainedExit + GB, 10_000)).toBe('constrained');
    // Past the exit and settled.
    expect(nextTier('constrained', capacity, t.constrainedExit + GB, 90_000)).toBe('balanced');
  });

  it('makes a recovering machine pass through balanced rather than jumping to performance', () => {
    const settled = 10 * 60_000;
    expect(nextTier('critical', 16 * GB, 12 * GB, settled)).toBe('balanced');
    expect(nextTier('balanced', 16 * GB, 12 * GB, 60_000)).toBe('balanced'); // 120s dwell not met
    expect(nextTier('balanced', 16 * GB, 12 * GB, 130_000)).toBe('performance');
  });

  it('does not thrash when free memory oscillates across a boundary', () => {
    const capacity = 8 * GB;
    const t = thresholds(capacity);
    let tier = nextTier('balanced', capacity, t.constrainedEnter - 1, 0);
    expect(tier).toBe('constrained');
    const seen = new Set<string>([tier]);
    // Ten wobbles either side of the entry threshold, each with plenty of dwell behind it.
    for (let i = 0; i < 10; i++) {
      const value = t.constrainedEnter + (i % 2 === 0 ? 50 * 1024 * 1024 : -50 * 1024 * 1024);
      tier = nextTier(tier, capacity, value, 10 * 60_000);
      seen.add(tier);
    }
    expect([...seen]).toEqual(['constrained']);
  });
});

/* -------------------------------- live governor -------------------------------- */

describe('governor against a live reader', () => {
  it('gives a 4 GB laptop one tab', async () => {
    setMemoryReader(async () => machine(4, 1.4));
    const snap = await snapshot(0, tick());
    expect(snap.source).toBe('api');
    expect(snap.ceiling).toBe(1);
    expect(snap.tier).toBe('constrained');
    expect(snap.staggerMultiplier).toBeGreaterThan(1);
  });

  it('gives an 8 GB machine with room the default two', async () => {
    setMemoryReader(async () => machine(8, 4));
    const snap = await snapshot(0, tick());
    expect(snap.tier).toBe('balanced');
    expect(snap.ceiling).toBe(2);
    expect(snap.staggerMultiplier).toBe(1);
    expect(snap.paceMultiplier).toBe(1);
  });

  it('gives a 16 GB workstation three tabs, but only after the dwell', async () => {
    setMemoryReader(async () => machine(16, 11));
    expect((await snapshot(0, tick())).tier).toBe('balanced'); // cold start is never allowed straight to the top
    expect((await snapshot(0, tick(130_000))).tier).toBe('performance');
    expect(await workerCeiling(0, tick())).toBe(ABSOLUTE_MAX_WORKER_TABS);
  });

  it('turns a sudden memory drop into admission backpressure without killing live work', async () => {
    let free = 11;
    setMemoryReader(async () => machine(16, free));
    await snapshot(0, tick());
    expect(await workerCeiling(0, tick())).toBeGreaterThanOrEqual(2);
    free = 0.5; // another application just took the machine
    expect(await workerCeiling(2, tick())).toBe(0); // no new admissions
    expect((await snapshot(0, tick())).tier).toBe('critical');
    expect(await workerCeiling(0, tick())).toBe(1); // but never a deadlock
  });

  it('widens pacing under pressure and never shortens it', async () => {
    setMemoryReader(async () => machine(8, 0.5));
    await snapshot(0, tick());
    expect(await paceMultiplier(tick())).toBeGreaterThan(1);
    expect(await staggerMultiplier(tick())).toBeGreaterThan(1);

    resetGovernor();
    setMemoryReader(async () => machine(32, 20));
    await snapshot(0, tick());
    await snapshot(0, tick(130_000));
    // A workstation buys parallelism, never a shorter interval: spacing is anti-bot-detection as much as memory.
    expect(await staggerMultiplier(tick())).toBe(1);
    expect(await paceMultiplier(tick())).toBe(1);
  });

  it('clamps application concurrency under pressure and never raises it above the configured value', async () => {
    setMemoryReader(async () => machine(4, 0.4));
    await snapshot(0, tick());
    expect(await applicationWorkers(2, tick())).toBe(1);

    resetGovernor();
    setMemoryReader(async () => machine(32, 24));
    await snapshot(0, tick());
    await snapshot(0, tick(130_000));
    expect(await applicationWorkers(1, tick())).toBe(1); // the person chose one; performance does not override it
  });

  it('reuses one reading inside the sample window instead of asking on every question', async () => {
    let reads = 0;
    setMemoryReader(async () => {
      reads++;
      return machine(16, 8);
    });
    const at = tick();
    await snapshot(0, at);
    await snapshot(0, at + 1000);
    await snapshot(0, at + 2000);
    expect(reads).toBe(1);
    await snapshot(0, at + 7000);
    expect(reads).toBe(2);
  });

  it('runs relief once when the machine first turns critical, not on every sample', async () => {
    let relieved = 0;
    const { registerPressureRelief } = await import('../src/background/memory-governor');
    registerPressureRelief(() => {
      relieved++;
    });
    let free = 8;
    setMemoryReader(async () => machine(16, free));
    await snapshot(0, tick());
    expect(relieved).toBe(0);
    free = 0.3;
    await snapshot(0, tick());
    await snapshot(0, tick());
    await snapshot(0, tick());
    expect(relieved).toBe(1);
    registerPressureRelief(undefined);
  });
});

describe('the performance tier has to be worth having', () => {
  it('gives a bigger ceiling than balanced on the machines it is meant for', () => {
    // The assertion that was missing. The old test compared the two only on an 8 GB machine, where the capacity
    // ceiling made them agree by accident, so a performance tier that decided nothing looked correct.
    for (const capacityGb of [16, 32, 64]) {
      const capacity = capacityGb * GB;
      const free = capacityGb * 0.7 * GB;
      expect(ceilingFor('balanced', capacity, free, 0, free)).toBe(2);
      expect(ceilingFor('performance', capacity, free, 0, free)).toBe(ABSOLUTE_MAX_WORKER_TABS);
    }
  });

  it('stays reachable on a very large machine, where a bare share of capacity would put it out of reach', () => {
    // 30% of 64 GB is 19.2 GB reported free, which the OS file cache makes rare on exactly the machines most able
    // to afford three renderers. Capped, the bar is what three renderers plus the reserve actually need.
    for (const capacityGb of [16, 32, 64]) {
      const t = thresholds(capacityGb * GB);
      expect(t.performanceEnter).toBeLessThanOrEqual(8 * GB);
      expect(t.performanceExit).toBeLessThan(t.performanceEnter);
      expect(t.performanceExit).toBeGreaterThan(t.constrainedExit);
    }
    expect(tierFor(64 * GB, 9 * GB)).toBe('performance');
  });

  it('writes nothing from a context that has not opted into the shared session state', async () => {
    const writes: string[] = [];
    vi.stubGlobal('chrome', {
      storage: {
        session: {
          get: async () => ({}),
          set: async (items: Record<string, unknown>) => void writes.push(Object.keys(items).join(',')),
          remove: async () => undefined,
        },
      },
    });
    try {
      // The workbench reads memory for its own badge. It must not write the worker's tier or dwell clock.
      setMemoryReader(async () => machine(16, 10));
      await snapshot(0, tick());
      await snapshot(0, tick());
      expect(writes).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/* -------------------------------- fallbacks -------------------------------- */

describe('fallbacks', () => {
  it('behaves exactly as before the governor existed when there is no memory API', async () => {
    setMemoryReader(async () => null);
    const snap = await snapshot(0, tick());
    expect(snap.source).toBe('unavailable');
    expect(snap.tier).toBe('balanced');
    expect(snap.ceiling).toBe(FALLBACK_WORKER_TABS);
    expect(snap.staggerMultiplier).toBe(1);
    expect(snap.paceMultiplier).toBe(1);
    expect(await applicationWorkers(2, tick())).toBe(2);
  });

  it('treats an API that throws as an API that is not there, and stops asking for a while', async () => {
    let reads = 0;
    setMemoryReader(async () => {
      reads++;
      throw new Error('system.memory unavailable');
    });
    expect((await snapshot(0, tick())).source).toBe('unavailable');
    const after = reads;
    await snapshot(0, tick());
    await snapshot(0, tick());
    expect(reads).toBe(after); // inside the failure backoff
    expect((await snapshot(0, tick(70_000))).source).toBe('unavailable');
    expect(reads).toBeGreaterThan(after); // past it, one more attempt
  });

  it('ignores a reading with an impossible capacity rather than dividing by it', async () => {
    setMemoryReader(async () => ({ capacity: 0, available: 0 }));
    expect((await snapshot(0, tick())).source).toBe('unavailable');
  });

  it('says something honest in Settings in every state', async () => {
    setMemoryReader(async () => null);
    expect(describeTier(await snapshot(0, tick()))).toMatch(/background pages/i);
    resetGovernor();
    setMemoryReader(async () => machine(16, 9));
    const text = describeTier(await snapshot(0, tick()));
    expect(text).toMatch(/16 GB/);
    expect(text).toMatch(/Balanced|Performance/);
  });

  it('does not falsely enter critical on a 32 GB machine with 5% (1.6 GB) free RAM', async () => {
    const t = thresholds(32 * 1024 * 1024 * 1024);
    expect(t.criticalEnter).toBeLessThanOrEqual(1.5 * 1024 * 1024 * 1024);
    setMemoryReader(async () => machine(32, 1.6));
    const snap = await snapshot(0, tick());
    expect(snap.tier).toBe('constrained');
    expect(snap.tier).not.toBe('critical');
    expect(snap.ceiling).toBeGreaterThanOrEqual(1);
  });

  it('triggers constrained idle-tab relief once per entry without firing critical relief', async () => {
    let criticalRuns = 0;
    let constrainedRuns = 0;
    registerPressureRelief(
      () => {
        criticalRuns++;
      },
      () => {
        constrainedRuns++;
      },
    );
    setMemoryReader(async () => machine(8, 1.2));
    await snapshot(0, tick());
    await snapshot(0, tick(10_000));
    expect(constrainedRuns).toBe(1);
    expect(criticalRuns).toBe(0);

    setMemoryReader(async () => machine(8, 0.3));
    await snapshot(0, tick(10_000));
    expect(criticalRuns).toBe(1);
  });

  it('preserves EWMA and dwell across brief MV3 service-worker restarts within 5 minutes and discards older state', async () => {
    const store = new Map<string, unknown>();
    vi.stubGlobal('chrome', {
      storage: {
        session: {
          get: async (key: string) => ({ [key]: store.get(key) }),
          set: async (items: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(items)) store.set(k, v);
          },
          remove: async (key: string) => {
            store.delete(key);
          },
        },
      },
    });
    try {
      const start = 1_000_000;
      enableSessionPersistence();
      setMemoryReader(async () => machine(16, 10));
      expect((await snapshot(0, start)).tier).toBe('balanced');
      expect(store.size).toBe(1);

      // Simulate MV3 worker sleep + restart 45s later: still balanced, dwell clock preserved.
      vi.resetModules();
      let fresh = await import('../src/background/memory-governor');
      fresh.enableSessionPersistence();
      fresh.setMemoryReader(async () => machine(16, 10));
      expect((await fresh.snapshot(0, start + 45_000)).tier).toBe('balanced');

      // Second restart past the 2-minute window promotes to performance using persisted tierSince.
      vi.resetModules();
      fresh = await import('../src/background/memory-governor');
      fresh.enableSessionPersistence();
      fresh.setMemoryReader(async () => machine(16, 10));
      expect((await fresh.snapshot(0, start + 125_000)).tier).toBe('performance');

      // Restart after >5 minutes expires session state and restarts dwell cleanly in balanced.
      vi.resetModules();
      fresh = await import('../src/background/memory-governor');
      fresh.enableSessionPersistence();
      fresh.setMemoryReader(async () => machine(16, 10));
      expect((await fresh.snapshot(0, start + 125_000 + 6 * 60_000)).tier).toBe('balanced');
      fresh.resetGovernor();
      fresh.setMemoryReader(undefined);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
