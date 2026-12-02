/**
 * Step 2b: Reusable timestamped session event tracer for Referral Scout.
 * Hooks into the loaded extension's runtime (`chrome.storage.onChanged` for `rs_live_progress_v1` / `rs_active_mission_v1`),
 * IndexedDB stores (`applications`, `exceptions`, `events`, `audit`, `aiJobs`), and target-page HUD / field states.
 * Computes exact wall-clock deltas and flags every interval > 10,000 ms lacking determinate progress.
 */

export class SessionTracer {
  constructor(panelPage, extId) {
    this.panelPage = panelPage;
    this.extId = extId;
    this.events = [];
    this.t0 = Date.now();
    this.pollTimer = null;
    this.lastProgressSig = '';
    this.lastAppSig = '';
  }

  nowMs() {
    return Date.now() - this.t0;
  }

  record(kind, surface, detail = {}) {
    const tMs = this.nowMs();
    const prev = this.events.at(-1);
    this.events.push({
      seq: this.events.length + 1,
      tMs,
      iso: new Date().toISOString(),
      deltaSincePrevMs: prev ? tMs - prev.tMs : 0,
      kind,
      surface,
      ...detail,
    });
  }

  async attachStorageListener() {
    await this.panelPage.exposeFunction('__rsUxRecordEvent', (kind, surface, detail) => {
      this.record(kind, surface, detail);
    });
    await this.panelPage.evaluate(() => {
      if (window.__rsUxStorageHooked) return;
      window.__rsUxStorageHooked = true;
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (changes.rs_live_progress_v1) {
          void window.__rsUxRecordEvent('storage.rs_live_progress_v1', 'storage.local', {
            area: areaName,
            newValue: changes.rs_live_progress_v1.newValue ?? null,
          });
        }
        if (changes.rs_active_mission_v1) {
          void window.__rsUxRecordEvent('storage.rs_active_mission_v1', 'storage.local', {
            area: areaName,
            newValue: changes.rs_active_mission_v1.newValue ?? null,
          });
        }
      });
    });
  }

  async snapshotIdb() {
    return this.panelPage
      .evaluate(async () => {
        const db = await new Promise((res, rej) => {
          const req = indexedDB.open('cold-contact');
          req.onsuccess = () => res(req.result);
          req.onerror = () => rej(req.error);
        });
        const readAll = storeName =>
          new Promise(resolve => {
            if (!db.objectStoreNames.contains(storeName)) return resolve([]);
            const tx = db.transaction(storeName, 'readonly');
            const r = tx.objectStore(storeName).getAll();
            r.onsuccess = () => resolve(r.result || []);
            r.onerror = () => resolve([]);
          });
        const [applications, exceptions, events, aiJobs, profiles, campaigns] = await Promise.all([
          readAll('applications'),
          readAll('exceptions'),
          readAll('events'),
          readAll('aiJobs'),
          readAll('profiles'),
          readAll('campaigns'),
        ]);
        const local = await chrome.storage.local.get(['rs_live_progress_v1', 'rs_active_mission_v1']).catch(() => ({}));
        db.close();
        return {
          rs_live_progress_v1: local.rs_live_progress_v1 ?? null,
          rs_active_mission_v1: local.rs_active_mission_v1 ?? null,
          applications: applications.map(a => ({
            id: a.id,
            url: a.url,
            state: a.state,
            stage: a.stage,
            stepCount: a.stepCount,
            status: a.status,
            error: a.error,
            filledCount: a.filledCount,
            askedCount: a.askedCount,
          })),
          exceptions: exceptions.map(ex => ({ id: ex.id, kind: ex.kind, title: ex.title, detail: ex.detail, resolved: ex.resolved })),
          eventsCount: events.length,
          recentEvents: events.slice(-5),
          aiJobs: aiJobs.map(j => ({ id: j.id, kind: j.kind, stage: j.stage, error: j.error, updatedAt: j.updatedAt })),
          profilesCount: profiles.length,
          campaignsCount: campaigns.length,
        };
      })
      .catch(() => null);
  }

  startPolling(intervalMs = 300) {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(async () => {
      const snap = await this.snapshotIdb();
      if (!snap) return;
      const pSig = JSON.stringify(snap.rs_live_progress_v1);
      if (pSig !== this.lastProgressSig) {
        this.lastProgressSig = pSig;
        this.record('poll.progress', 'progress_store', { progress: snap.rs_live_progress_v1 });
      }
      const aSig = JSON.stringify({ apps: snap.applications, ex: snap.exceptions, ai: snap.aiJobs });
      if (aSig !== this.lastAppSig) {
        this.lastAppSig = aSig;
        this.record('poll.state', 'indexeddb', {
          applications: snap.applications,
          exceptions: snap.exceptions,
          aiJobs: snap.aiJobs,
        });
      }
    }, intervalMs);
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /** Finds every interval > thresholdMs where no determinate progress event (percent change or new completed stage) occurred. */
  findStallIntervals(thresholdMs = 10_000) {
    const progressEvents = this.events.filter(
      e => e.kind === 'task.start' || e.kind === 'task.end' || e.kind === 'storage.rs_live_progress_v1' || e.kind === 'poll.progress' || e.kind === 'poll.state',
    );
    const stalls = [];
    for (let i = 1; i < progressEvents.length; i++) {
      const a = progressEvents[i - 1];
      const b = progressEvents[i];
      const gap = b.tMs - a.tMs;
      if (gap > thresholdMs) {
        stalls.push({
          fromSeq: a.seq,
          toSeq: b.seq,
          startMs: a.tMs,
          endMs: b.tMs,
          durationMs: gap,
          beforeState: a.newValue ?? a.progress ?? a.applications ?? a.label ?? a.kind,
          afterState: b.newValue ?? b.progress ?? b.applications ?? b.label ?? b.kind,
        });
      }
    }
    return stalls;
  }

  summary() {
    return {
      totalDurationMs: this.nowMs(),
      eventCount: this.events.length,
      stallsOver10s: this.findStallIntervals(10_000),
      events: this.events,
    };
  }
}
