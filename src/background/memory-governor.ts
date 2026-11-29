/*
 * Adaptive resource governor.
 *
 * Every page the extension loads is a renderer process worth 150-350 MB. A fixed concurrency ceiling has to be safe
 * on the worst machine anyone runs this on, which means it is wrong everywhere else: too aggressive for a 4 GB
 * laptop, needlessly slow on a workstation. This module reads the machine's real memory and sets the ceiling,
 * the page-load spacing and the outreach pacing from it.
 *
 * Two principles shape all of it.
 *
 * The controller is ASYMMETRIC. It drops a tier on one bad sample and needs a minute or two of good samples to
 * climb back. Being too aggressive costs the person swap thrash, an OOM-killed renderer, or a janky browser on the
 * machine they are working on; being too conservative costs a few seconds. Every threshold resolves in favour of
 * the second.
 *
 * The governor may only ever be MORE conservative than the user's settings, never less. `paceMinutes` and the
 * campaign's application concurrency belong to the person; this module can stretch them under pressure and must
 * never shorten them. The one number it may raise is the worker-tab ceiling, which is ours.
 */

export type MemoryTier = 'critical' | 'constrained' | 'balanced' | 'performance';

export interface MemoryReading {
  /** Total physical memory, in bytes. */
  capacity: number;
  /** What the OS currently reports as available, in bytes. */
  available: number;
}

export interface GovernorSnapshot {
  tier: MemoryTier;
  /** Worker tabs allowed right now, given how many are already live. */
  ceiling: number;
  capacityBytes: number;
  availableBytes: number;
  /** The smoothed figure decisions are actually made on. */
  smoothedBytes: number;
  sampledAt: number;
  source: 'api' | 'device-memory' | 'unavailable';
  /** Multiplier applied to the gap between page loads. Never below 1. */
  staggerMultiplier: number;
  /** Multiplier applied to the person's configured send pacing. Never below 1. */
  paceMultiplier: number;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** Memory we refuse to consume whatever the OS says is free, so a run never pushes the machine into swap. */
export const OS_RESERVE = 1 * GB;
/** Pessimistic cost of one LinkedIn renderer. The top of the measured 150-350 MB range, on purpose. */
export const RENDERER_COST = 350 * MB;
/** The most worker tabs any machine is allowed, however much memory it has. */
export const ABSOLUTE_MAX_WORKER_TABS = 3;
/** The ceiling used when the memory API is unavailable: exactly the behaviour shipped before this module existed. */
export const FALLBACK_WORKER_TABS = 2;

/** Readings older than this are never used for a decision; a burst inside one tick reuses one reading. */
const SAMPLE_TTL_MS = 5000;
/** After the API fails, do not ask again for this long. */
const FAILURE_BACKOFF_MS = 60_000;
/*
 * EWMA weights, asymmetric on purpose. A symmetric filter damps a sudden drop as much as a sudden recovery, which
 * is exactly backwards for this controller: pressure is believed almost immediately, recovery is believed slowly.
 * At a 5s TTL, 0.8 puts a real drop into the tier machine within two samples while 0.25 makes recovery take the
 * better part of a minute even before the dwell applies.
 */
const SMOOTHING_FALLING = 0.8;
const SMOOTHING_RISING = 0.25;
/** How long a better tier must hold before the governor moves up. Moving down has no dwell at all. */
const UPGRADE_DWELL_MS = 60_000;
/** The only transition that makes the extension consume more than its default gets twice the dwell. */
const PERFORMANCE_DWELL_MS = 120_000;
/** Ephemeral session key & TTL so brief ~30s MV3 service-worker sleeps keep EWMA and dwell continuity in RAM only. */
const SESSION_KEY = 'rs-memory-governor-state';
const SESSION_TTL_MS = 5 * 60_000;
const SESSION_WRITE_INTERVAL_MS = 15_000;

const STAGGER: Record<MemoryTier, number> = { critical: 2.5, constrained: 1.5, balanced: 1, performance: 1 };
const PACE: Record<MemoryTier, number> = { critical: 1.75, constrained: 1.25, balanced: 1, performance: 1 };
const ORDER: MemoryTier[] = ['critical', 'constrained', 'balanced', 'performance'];

/* ---------------------------------- pure arithmetic ---------------------------------- */

/**
 * The ceiling total physical memory allows, before looking at what is free.
 *
 * The boundaries are set so a tier holds while the machine is busy rather than only when it is idle. A 4 GB laptop
 * running Chrome has well under a gigabyte genuinely free, so one tab is its stable state rather than something the
 * controller has to discover by oscillating.
 */
export function capacityCeiling(capacity: number): number {
  if (!Number.isFinite(capacity) || capacity <= 0) return FALLBACK_WORKER_TABS;
  if (capacity < 6 * GB) return 1;
  if (capacity < 12 * GB) return 2;
  return ABSOLUTE_MAX_WORKER_TABS;
}

/** How many more renderers the free memory pays for, after setting the reserve aside. */
export function affordableSlots(smoothedAvailable: number): number {
  if (!Number.isFinite(smoothedAvailable)) return FALLBACK_WORKER_TABS;
  return Math.max(0, Math.floor((smoothedAvailable - OS_RESERVE) / RENDERER_COST));
}

/**
 * Entry and exit thresholds for each boundary, in bytes.
 *
 * `availableCapacity` is not comparable across operating systems — Windows and macOS both count reclaimable file
 * cache as unavailable, so a healthy 16 GB machine can report 3 GB free under no pressure at all. A ratio alone is
 * meaningless at the extremes (20% of 4 GB is one renderer; 20% of 32 GB is plenty), so every threshold is the
 * larger of an absolute floor and a share of total memory, and the exits sit about 1.4x above the entries so OS
 * cache noise either side of a single line cannot make the controller thrash.
 */
export function thresholds(capacity: number): {
  criticalEnter: number;
  criticalExit: number;
  constrainedEnter: number;
  constrainedExit: number;
  performanceEnter: number;
  performanceExit: number;
} {
  // Combine ratio + absolute cap so high-RAM (16-64 GB) machines with OS file cache do not false-trigger critical.
  const capped = (fraction: number, floor: number, ceiling: number): number => Math.min(ceiling, Math.max(floor, capacity * fraction));
  return {
    criticalEnter: capped(0.06, 900 * MB, 1.5 * GB),
    criticalExit: capped(0.09, 1.25 * GB, 2.1 * GB),
    constrainedEnter: capped(0.15, 1.5 * GB, 3.2 * GB),
    constrainedExit: capped(0.21, 2.1 * GB, 4.2 * GB),
    // Capped for the same reason as the thresholds above, in the other direction: left as a bare share of
    // capacity, a 64 GB workstation needed 19.2 GB reported free to reach `performance`, which the same OS file
    // cache that caused the false criticals makes rare. 8 GB free covers the reserve and three renderers several
    // times over, so asking for more than that buys nothing.
    performanceEnter: capped(0.3, 4 * GB, 8 * GB),
    performanceExit: capped(0.24, 3 * GB, 6 * GB),
  };
}

/** Where a smoothed reading sits, ignoring hysteresis. Used as the target the tier machine moves toward. */
export function tierFor(capacity: number, smoothedAvailable: number): MemoryTier {
  const t = thresholds(capacity);
  if (smoothedAvailable < t.criticalEnter) return 'critical';
  if (smoothedAvailable < t.constrainedEnter) return 'constrained';
  if (capacity >= 12 * GB && smoothedAvailable >= t.performanceEnter) return 'performance';
  return 'balanced';
}

/**
 * The next tier, applying the Schmitt trigger and the dwell.
 *
 * Downgrades are immediate: one qualifying sample is enough. Upgrades need the smoothed value past the higher exit
 * threshold AND the current tier to have held for its dwell. `performance` is reachable only from `balanced`, so
 * a machine recovering from pressure passes through the default tier rather than jumping to the top.
 */
export function nextTier(current: MemoryTier, capacity: number, smoothedAvailable: number, heldForMs: number): MemoryTier {
  const t = thresholds(capacity);
  // Downgrades first, and without dwell.
  if (smoothedAvailable < t.criticalEnter) return 'critical';
  if (smoothedAvailable < t.constrainedEnter) return current === 'critical' ? current : 'constrained';
  if (current === 'performance' && smoothedAvailable < t.performanceExit) return 'balanced';

  if (current === 'critical') {
    if (smoothedAvailable < t.criticalExit || heldForMs < UPGRADE_DWELL_MS) return 'critical';
    return smoothedAvailable < t.constrainedExit ? 'constrained' : 'balanced';
  }
  if (current === 'constrained') {
    if (smoothedAvailable < t.constrainedExit || heldForMs < UPGRADE_DWELL_MS) return 'constrained';
    return 'balanced';
  }
  if (current === 'balanced') {
    const eligible = capacity >= 12 * GB && smoothedAvailable >= t.performanceEnter;
    return eligible && heldForMs >= PERFORMANCE_DWELL_MS ? 'performance' : 'balanced';
  }
  return current;
}

/**
 * Worker tabs allowed right now.
 *
 * A ceiling of zero is admission backpressure, not a stop: no new slot until a live tab finishes. But zero with
 * nothing live would wedge the engine permanently on a loaded machine, so one rule overrides everything — if
 * nothing is running the ceiling is at least one. The worst state this controller can produce is slowness.
 */
export function ceilingFor(
  tier: MemoryTier,
  capacity: number,
  smoothedAvailable: number,
  liveTabs: number,
  rawAvailable = smoothedAvailable,
): number {
  /*
   * Admission is decided on the pessimistic of the smoothed and the latest raw figure, while the tier — which
   * drives pacing and relief — moves on the smoothed one. Opening a renderer is the irreversible act here, so the
   * moment any reading says there is no room for one, there is no room for one; waiting for the filter to catch
   * up would spend 350 MB on a machine that has already run out.
   */
  /*
   * `balanced` is capped at the default rather than left unbounded. Unbounded, it was limited only by
   * capacityCeiling — already 3 on any machine with 16 GB — so `balanced` and `performance` produced the same
   * ceiling at every capacity and the whole upper half of this controller governed nothing: the 12 GB gate, the
   * 120-second dwell and the performanceEnter/Exit pair all decided a number that was going to be 3 regardless.
   */
  const byTier = tier === 'performance' ? ABSOLUTE_MAX_WORKER_TABS : tier === 'balanced' ? FALLBACK_WORKER_TABS : 1;
  const affordable = affordableSlots(Math.min(smoothedAvailable, rawAvailable));
  const raw = Math.min(capacityCeiling(capacity), affordable, byTier, ABSOLUTE_MAX_WORKER_TABS);
  const bounded = Math.max(0, Math.min(ABSOLUTE_MAX_WORKER_TABS, raw));
  return liveTabs === 0 ? Math.max(1, bounded) : bounded;
}

/* ---------------------------------- live state ---------------------------------- */

export type MemoryReader = () => Promise<MemoryReading | null>;

/**
 * The default reader. `navigator.deviceMemory` is a fallback for total capacity only: it is rounded to a power of
 * two and capped at 8, so it can never unlock `performance`, which is deliberate — a coarse, spoofable signal
 * should not authorise the most aggressive mode.
 */
const chromeReader: MemoryReader = async () => {
  const api = (globalThis as { chrome?: typeof chrome }).chrome?.system?.memory;
  if (!api?.getInfo) return null;
  const info = await api.getInfo();
  if (!info || !Number.isFinite(info.capacity) || info.capacity <= 0) return null;
  return { capacity: info.capacity, available: Math.max(0, info.availableCapacity) };
};

let reader: MemoryReader = chromeReader;
let smoothed: number | undefined;
let lastReading: MemoryReading | undefined;
let sampledAt = 0;
let failedAt = 0;
let source: GovernorSnapshot['source'] = 'unavailable';
/*
 * Continuity across MV3 service-worker sleeps.
 *
 * A worker that dies every thirty seconds and restarts in `balanced` can never satisfy a 120-second dwell, so the
 * smoothed value, the tier and the dwell clock are kept in `chrome.storage.session` — RAM only, never written to
 * disk, expired after five minutes. A restored tier cannot cause over-admission, because the ceiling is gated on
 * the freshly read raw figure rather than the restored smoothed one.
 *
 * Only the service worker persists. The workbench page imports this module too and would otherwise run a second
 * state machine writing the same key, which would mean a UI tab being open changed the background's pacing.
 */
interface SessionStorageLike {
  get?(keys: string | string[]): Promise<Record<string, unknown>>;
  set?(items: Record<string, unknown>): Promise<void>;
  remove?(keys: string | string[]): Promise<void>;
}

interface PersistedGovernorState {
  smoothed: number;
  tier: MemoryTier;
  tierSince: number;
  sampledAt: number;
}

function sessionStorageApi(): SessionStorageLike | undefined {
  return (globalThis as { chrome?: { storage?: { session?: SessionStorageLike } } }).chrome?.storage?.session;
}

let tier: MemoryTier = 'balanced';
let tierSince = 0;
let sessionLoaded = false;
let sessionWrittenAt = -Infinity;
let sessionPersistence = false;
let relief: (() => Promise<void> | void) | undefined;
let constrainedRelief: (() => Promise<void> | void) | undefined;

/**
 * Opts this context into reading and writing the shared session state. The service worker calls it; the workbench
 * deliberately does not, so a UI page cannot reset the background's dwell clock or inherit its tier.
 */
export function enableSessionPersistence(on = true): void {
  sessionPersistence = on;
}
/** Replaces the memory reader. Tests only; production uses the Chrome API reader above. */
export function setMemoryReader(next: MemoryReader | undefined): void {
  reader = next ?? chromeReader;
}
/** Clears all governor state. Tests only. */
export function resetGovernor(): void {
  smoothed = undefined;
  lastReading = undefined;
  sampledAt = 0;
  failedAt = 0;
  source = 'unavailable';
  tier = 'balanced';
  tierSince = 0;
  sessionLoaded = false;
  sessionWrittenAt = -Infinity;
  sessionPersistence = false;
  void Promise.resolve(sessionStorageApi()?.remove?.(SESSION_KEY)).catch(() => undefined);
}
/**
 * Registers what to do when the machine first enters `critical` (and optionally `constrained`): close idle renderers,
 * compact storage. Called once per entry, never per sample, and never while already in that tier. Registered from the
 * service worker so this module does not import the tab layer it is consulted by.
 */
export function registerPressureRelief(
  handler: (() => Promise<void> | void) | undefined,
  onConstrained?: () => Promise<void> | void,
): void {
  relief = handler;
  constrainedRelief = onConstrained;
}

async function hydrateFromSession(now: number): Promise<void> {
  if (!sessionPersistence) return;
  if (sessionLoaded) return;
  sessionLoaded = true;
  if (smoothed !== undefined) return;
  const store = sessionStorageApi();
  if (!store?.get) return;
  try {
    const raw = await store.get(SESSION_KEY);
    const saved = raw?.[SESSION_KEY] as Partial<PersistedGovernorState> | undefined;
    if (!saved) return;
    if (
      typeof saved.smoothed !== 'number' ||
      !Number.isFinite(saved.smoothed) ||
      typeof saved.sampledAt !== 'number' ||
      typeof saved.tierSince !== 'number' ||
      !ORDER.includes(saved.tier as MemoryTier)
    ) {
      return;
    }
    const age = now - saved.sampledAt;
    if (age < 0 || age > SESSION_TTL_MS) return;
    smoothed = saved.smoothed;
    tier = saved.tier as MemoryTier;
    tierSince = saved.tierSince;
  } catch {
    // Session storage is best-effort; never block memory reads on it.
  }
}

async function persistToSession(now: number, tierChanged: boolean): Promise<void> {
  if (!sessionPersistence) return;
  if (smoothed === undefined) return;
  if (!tierChanged && now - sessionWrittenAt < SESSION_WRITE_INTERVAL_MS) return;
  const store = sessionStorageApi();
  if (!store?.set) return;
  sessionWrittenAt = now;
  const payload: PersistedGovernorState = { smoothed, tier, tierSince, sampledAt };
  await Promise.resolve(store.set({ [SESSION_KEY]: payload })).catch(() => undefined);
}

async function refresh(now: number): Promise<void> {
  if (now - sampledAt < SAMPLE_TTL_MS && lastReading) return;
  if (!lastReading && now - failedAt < FAILURE_BACKOFF_MS && failedAt) return;
  await hydrateFromSession(now);
  let reading: MemoryReading | null = null;
  try {
    reading = await reader();
  } catch {
    reading = null; // an API that throws is an API that is not there
  }
  // Validated here rather than only in the Chrome reader: the governor trusts no reader, including an injected one.
  if (reading && (!Number.isFinite(reading.capacity) || reading.capacity <= 0 || !Number.isFinite(reading.available))) reading = null;
  if (!reading) {
    failedAt = now;
    sampledAt = now;
    lastReading = undefined;
    smoothed = undefined;
    source = 'unavailable';
    tier = 'balanced';
    return;
  }
  source = 'api';
  sampledAt = now;
  failedAt = 0;
  lastReading = reading;
  smoothed =
    smoothed === undefined
      ? reading.available
      : smoothed + (reading.available < smoothed ? SMOOTHING_FALLING : SMOOTHING_RISING) * (reading.available - smoothed);
  if (!tierSince) tierSince = now;
  const was = tier;
  const next = nextTier(tier, reading.capacity, smoothed, now - tierSince);
  const tierChanged = next !== was;
  if (tierChanged) {
    tier = next;
    tierSince = now;
    if (next === 'critical' && relief) await Promise.resolve(relief()).catch(() => undefined);
    else if (next === 'constrained' && constrainedRelief) await Promise.resolve(constrainedRelief()).catch(() => undefined);
  }
  await persistToSession(now, tierChanged);
}

/** The governor's current view. Samples if the last reading is stale. */
export async function snapshot(liveTabs = 0, now = Date.now()): Promise<GovernorSnapshot> {
  await refresh(now);
  if (!lastReading || smoothed === undefined)
    return {
      tier: 'balanced',
      ceiling: Math.max(liveTabs === 0 ? 1 : 0, FALLBACK_WORKER_TABS),
      capacityBytes: 0,
      availableBytes: 0,
      smoothedBytes: 0,
      sampledAt,
      source: 'unavailable',
      staggerMultiplier: 1,
      paceMultiplier: 1,
    };
  return {
    tier,
    ceiling: ceilingFor(tier, lastReading.capacity, smoothed, liveTabs, lastReading.available),
    capacityBytes: lastReading.capacity,
    availableBytes: lastReading.available,
    smoothedBytes: smoothed,
    sampledAt,
    source,
    staggerMultiplier: STAGGER[tier],
    paceMultiplier: PACE[tier],
  };
}

/** Worker tabs allowed right now, given how many are already open. */
export async function workerCeiling(liveTabs: number, now = Date.now()): Promise<number> {
  return (await snapshot(liveTabs, now)).ceiling;
}
/** Multiplier for the gap between page loads. Only ever widens it. */
export async function staggerMultiplier(now = Date.now()): Promise<number> {
  return Math.max(1, (await snapshot(0, now)).staggerMultiplier);
}
/** Multiplier for the person's configured send pacing. Only ever widens it. */
export async function paceMultiplier(now = Date.now()): Promise<number> {
  return Math.max(1, (await snapshot(0, now)).paceMultiplier);
}
/** Clamps the campaign's configured application concurrency. Never raises it above what the person chose. */
export async function applicationWorkers(configured: number, now = Date.now()): Promise<number> {
  const { tier: current } = await snapshot(0, now);
  return current === 'critical' || current === 'constrained' ? Math.min(1, configured) : configured;
}
/** One line for Settings: why the extension is working at the speed it is. */
export function describeTier(snap: GovernorSnapshot): string {
  if (snap.source === 'unavailable') return `Up to ${snap.ceiling} background pages at a time.`;
  const label: Record<MemoryTier, string> = {
    critical: 'Low memory',
    constrained: 'Conserving memory',
    balanced: 'Balanced',
    performance: 'Performance',
  };
  const free = Math.round((snap.smoothedBytes / GB) * 10) / 10;
  const total = Math.round(snap.capacityBytes / GB);
  return `${label[snap.tier]} — up to ${snap.ceiling} background page${snap.ceiling === 1 ? '' : 's'} at a time (${free} GB free of ${total} GB).`;
}
/** Tier order, lowest to highest. Exported for tests and for anything that needs to compare two tiers. */
export const TIER_ORDER = ORDER;
