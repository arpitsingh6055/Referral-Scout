/**
 * Gate 10 — Versioned v7 -> v8 Non-Destructive Data Migration & Rollback (v0.62.0).
 *
 * Responsibilities:
 * 1. Captures a pre-migration snapshot backup in `meta` (`v8-pre-migration-backup`) before mutating records.
 * 2. Preserves ALL historical jobs, saved contacts, applications, Answer Bank facts, and receipts.
 * 3. Safely halts any active v0.61.0 LinkedIn background automation flags (`network.active`, `jobSearch: 'finding'`)
 *    under Gate 1 compliance while retaining collected data for manual follow-up.
 * 4. Backfills normalized portal metadata (`duplicateGroupId`, `atsHost`) on legacy jobs and promotes India-specific
 *    details (`fixedCtc`, `variableCtc`, `lastWorkingDay`, `buyoutAvailability`, `school10th`, `school12th`,
 *    `ugCgpa`, `pgCgpa`, `activeBacklogs`, `graduationYear`) into typed Answer Bank facts.
 * 5. Validates post-migration schema invariants and provides a clean `rollbackV8Migration()` path.
 */

import { currentResetGeneration, shouldAbortStaleWrite } from '../storage/database';
import { read, write, mutate } from '../storage/state';
import { allContacts, allFacts, allJobs, allTasks, saveFacts, saveJobs } from '../shared/persistence/campaign-store';
import { classifyPortalUrl } from '../connectors/job-sources/multi-portal';
import { dedupeKey, type Job } from '../shared/domain/job';
import { definitionFor, LEGACY_DETAIL_KEYS, makeFact, type CandidateFact } from '../shared/domain/facts';
import { emptyApplyProfile, type ApplyProfile } from '../shared/apply';
import { networkKey, type NetworkState } from '../shared/network';
import type { Contact } from '../shared/domain/outreach';
import { getNetwork } from './network';
import { aiProviderPref, saveAiProviderPref } from './network-ai';

export const V8_MIGRATED_KEY = 'v8-compliant-migration';
export const V8_BACKUP_KEY = 'v8-pre-migration-backup';
const APPLY_PROFILE_KEY = 'apply-profile';

export interface MigrationV8Backup {
  version: '0.61.0-pre-v0.62';
  capturedAt: number;
  network: NetworkState | null;
  jobs: Job[];
  contacts: Contact[];
  factsCount: number;
  tasksCount: number;
}

export interface MigrationV8Report {
  status: 'already-migrated' | 'migrated' | 'aborted-by-reset';
  jobsUpdated: number;
  factsPromoted: number;
  linkedinLoopsHalted: boolean;
  backupCapturedAt?: number;
  validationOk: boolean;
  validationErrors: string[];
}

export async function validateV8MigrationState(): Promise<{ ok: boolean; errors: string[] }> {
  const errors: string[] = [];
  try {
    const [jobs, contacts, facts, tasks, net] = await Promise.all([
      allJobs(),
      allContacts(),
      allFacts(),
      allTasks(),
      getNetwork().catch(() => null),
    ]);
    if (!Array.isArray(jobs)) errors.push('jobs store unreadable');
    if (!Array.isArray(contacts)) errors.push('contacts store unreadable');
    if (!Array.isArray(facts)) errors.push('facts store unreadable');
    if (!Array.isArray(tasks)) errors.push('applications store unreadable');
    if (net?.active) errors.push('legacy LinkedIn active loop flag still true');
    if (jobs.some(j => !j.id || !j.canonicalUrl)) errors.push('one or more jobs missing id or canonicalUrl');
  } catch (e) {
    errors.push(e instanceof Error ? e.message : 'Migration validation failed.');
  }
  return { ok: errors.length === 0, errors };
}

export async function migrateV7ToV8(now = Date.now()): Promise<MigrationV8Report> {
  const capturedGen = currentResetGeneration();
  const already = await read<{ done: boolean; at: number } | boolean>(V8_MIGRATED_KEY);
  if (already) {
    const val = await validateV8MigrationState();
    return {
      status: 'already-migrated',
      jobsUpdated: 0,
      factsPromoted: 0,
      linkedinLoopsHalted: false,
      validationOk: val.ok,
      validationErrors: val.errors,
    };
  }

  const [network, jobs, contacts, facts, tasks, appProf, existingAi] = await Promise.all([
    getNetwork().catch(() => null),
    allJobs().catch(() => [] as Job[]),
    allContacts().catch(() => [] as Contact[]),
    allFacts().catch(() => [] as CandidateFact[]),
    allTasks().catch(() => []),
    read<ApplyProfile>(APPLY_PROFILE_KEY)
      .then(p => p ?? emptyApplyProfile())
      .catch(() => emptyApplyProfile()),
    aiProviderPref().catch(() => null),
  ]);

  if (shouldAbortStaleWrite(capturedGen)) {
    return {
      status: 'aborted-by-reset',
      jobsUpdated: 0,
      factsPromoted: 0,
      linkedinLoopsHalted: false,
      validationOk: true,
      validationErrors: [],
    };
  }

  // 1. Capture atomic pre-migration backup snapshot in `meta`
  const backup: MigrationV8Backup = {
    version: '0.61.0-pre-v0.62',
    capturedAt: now,
    network: network ? structuredClone(network) : null,
    jobs: structuredClone(jobs),
    contacts: structuredClone(contacts),
    factsCount: facts.length,
    tasksCount: tasks.length,
  };
  await write(V8_BACKUP_KEY, backup);

  // 2. Halt legacy autonomous LinkedIn flags cleanly while keeping all user data intact
  let linkedinLoopsHalted = false;
  if (network && (network.active || network.jobSearch?.status === 'finding')) {
    linkedinLoopsHalted = true;
    await mutate<NetworkState | undefined>(networkKey, current => {
      if (!current) return current;
      const next: NetworkState = {
        ...current,
        active: false,
        paused: true,
        status: 'Upgraded to v0.62.0: LinkedIn background automation paused; saved contacts and jobs preserved.',
        ...(current.jobSearch?.status === 'finding' ? { jobSearch: { ...current.jobSearch, status: 'choosing' as const } } : {}),
      };
      return next;
    });
  }

  // 3. Backfill normalized duplicateGroupId / atsHost metadata onto legacy jobs non-destructively
  const jobsToSave: Job[] = [];
  for (const job of jobs) {
    const portal = classifyPortalUrl(job.canonicalUrl);
    const nextGroupId =
      job.duplicateGroupId ||
      dedupeKey({
        company: job.companyName,
        title: job.title,
        location: job.location,
        source: portal.sourceId,
        sourceJobId: job.sourceId,
        canonicalUrl: job.canonicalUrl,
        employmentType: job.employmentType,
      });
    const nextAtsHost = job.atsHost || portal.atsHost;
    if (nextGroupId !== job.duplicateGroupId || nextAtsHost !== job.atsHost) {
      jobsToSave.push({
        ...job,
        duplicateGroupId: nextGroupId,
        ...(nextAtsHost ? { atsHost: nextAtsHost } : {}),
        updatedAt: now,
      });
    }
  }
  if (jobsToSave.length && !shouldAbortStaleWrite(capturedGen)) {
    await saveJobs(jobsToSave);
  }

  // 4. Promote expanded India-specific Answer Bank keys from legacy details without overwriting user edits
  const existingKeys = new Set(facts.map(f => f.canonicalKey));
  const promoted: CandidateFact[] = [];
  for (const [legacyKey, canonicalKey] of Object.entries(LEGACY_DETAIL_KEYS)) {
    const rawVal = (appProf.details as Record<string, string | undefined>)[legacyKey]?.trim();
    if (!rawVal || existingKeys.has(canonicalKey)) continue;
    const def = definitionFor(canonicalKey);
    promoted.push(
      makeFact({
        canonicalKey,
        value: rawVal,
        source: 'user',
        now,
        provenance: 'Migrated from v0.61.0 saved details',
        ...(def?.scope === 'country' ? { scopeValue: 'India' } : {}),
      }),
    );
    existingKeys.add(canonicalKey);
  }
  if (promoted.length && !shouldAbortStaleWrite(capturedGen)) {
    await saveFacts(promoted);
  }

  // 5. Initialize clean default AI router preference if unset (never overwrite existing API config!)
  if (!existingAi && !shouldAbortStaleWrite(capturedGen)) {
    await saveAiProviderPref({ provider: 'none', key: '', model: 'deterministic' }).catch(() => undefined);
  }

  const val = await validateV8MigrationState();
  if (!shouldAbortStaleWrite(capturedGen)) {
    await write(V8_MIGRATED_KEY, { done: true, at: now, version: '0.62.0', validationOk: val.ok });
  }

  return {
    status: 'migrated',
    jobsUpdated: jobsToSave.length,
    factsPromoted: promoted.length,
    linkedinLoopsHalted,
    backupCapturedAt: now,
    validationOk: val.ok,
    validationErrors: val.errors,
  };
}

/** Restores v0.61.0 state from the backup captured before v7 -> v8 migration. */
export async function rollbackV8Migration(): Promise<{ restored: boolean; jobsRestored: number; message: string }> {
  const backup = await read<MigrationV8Backup>(V8_BACKUP_KEY);
  if (!backup) {
    return { restored: false, jobsRestored: 0, message: 'No v0.62.0 pre-migration backup snapshot was found.' };
  }
  if (backup.network) {
    await write(networkKey, { ...backup.network, active: false });
  }
  if (backup.jobs.length) {
    await saveJobs(backup.jobs);
  }
  await write(V8_MIGRATED_KEY, null);
  return {
    restored: true,
    jobsRestored: backup.jobs.length,
    message: `Restored pre-v0.62.0 backup from ${new Date(backup.capturedAt).toLocaleString()} (LinkedIn background loop kept paused for compliance).`,
  };
}
