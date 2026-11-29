/**
 * Gate 7 — Transparent Diagnostics Snapshot Builder (v0.62.0).
 *
 * Exposes granted optional host permissions, ATS integration capability matrix, IndexedDB counts,
 * masked AI provider configuration, consent state, migration status, and recent operational errors.
 * Guarantees API keys and sensitive tokens are NEVER included in diagnostics output.
 */

import { all, type Store } from '../storage/database';
import { read } from '../storage/state';
import { detectChromeBuiltInAi, sanitizeTextAgainstSecret, type AiProviderId } from '../shared/ai-router';
import { listAdapters, type AtsAdapterSpec } from '../shared/ats-registry';
import { V8_BACKUP_KEY, V8_MIGRATED_KEY, validateV8MigrationState, type MigrationV8Backup } from './migration-v8';
import { aiProviderPref, maskedAiSummary } from './network-ai';

export interface DiagnosticsReport {
  version: string;
  generatedAt: number;
  linkedinBoundaryActive: true;
  permissions: {
    origins: string[];
    apis: string[];
    gmailGranted: boolean;
    chatgptGranted: boolean;
  };
  ai: {
    provider: AiProviderId;
    model: string;
    maskedKey: string;
    consentGranted: boolean;
    consentGrantedAt?: number;
    builtInAiAvailable: boolean;
    builtInAiReason: string;
  };
  database: {
    healthy: boolean;
    counts: Record<string, number>;
    error?: string;
  };
  migration: {
    v8Applied: boolean;
    v8AppliedAt?: number;
    backupAvailable: boolean;
    backupCapturedAt?: number;
    validationOk: boolean;
    validationErrors: string[];
  };
  recentErrors: { id: string; at: number; company: string; note: string; kind: string }[];
  adapters: {
    id: AtsAdapterSpec['id'];
    name: string;
    category: AtsAdapterSpec['category'];
    submissionPolicy: AtsAdapterSpec['submissionPolicy'];
    verificationStatus: AtsAdapterSpec['verificationStatus'];
    lastVerifiedDate: string;
    publicFeedDiscovery: boolean;
    automatedSubmitWithAuth: boolean;
  }[];
}

const INSPECT_STORES: readonly Store[] = ['jobs', 'applications', 'contacts', 'facts', 'events', 'companies', 'exceptions', 'aiJobs'];

async function inspectDatabaseCounts(): Promise<{ ok: boolean; counts: Record<string, number>; error?: string }> {
  try {
    const entries = await Promise.all(
      INSPECT_STORES.map(async s => {
        const rows = await all(s);
        return [s, rows.length] as const;
      }),
    );
    return { ok: true, counts: Object.fromEntries(entries) };
  } catch (e) {
    return {
      ok: false,
      counts: {},
      error: e instanceof Error ? e.message : 'IndexedDB inspection failed.',
    };
  }
}

export async function buildDiagnosticsReport(): Promise<DiagnosticsReport> {
  const version = chrome.runtime?.getManifest?.().version ?? '0.62.0';
  const [perms, aiSummary, aiRaw, builtIn, dbHealth, migFlag, migBackup, migValidation, events, exceptions, aiJobs] = await Promise.all([
    chrome.permissions?.getAll?.().catch(() => ({ origins: [] as string[], permissions: [] as string[] })) ??
      Promise.resolve({ origins: [] as string[], permissions: [] as string[] }),
    maskedAiSummary(),
    aiProviderPref(),
    detectChromeBuiltInAi(),
    inspectDatabaseCounts(),
    read<{ done?: boolean; at?: number } | boolean | null>(V8_MIGRATED_KEY).catch(() => null),
    read<MigrationV8Backup | null>(V8_BACKUP_KEY).catch(() => null),
    validateV8MigrationState(),
    all('events').catch(() => []),
    all('exceptions').catch(() => []),
    all('aiJobs').catch(() => []),
  ]);

  const origins = perms.origins ?? [];
  const apis = perms.permissions ?? [];
  const secret = aiRaw?.key;

  const recentErrors: DiagnosticsReport['recentErrors'] = [];
  for (const ex of exceptions.slice(-15)) {
    const row = ex as {
      id?: string;
      status?: string;
      resolved?: boolean;
      createdAt?: number;
      prompt?: string;
      note?: string;
      kind?: string;
    };
    if (row.status === 'open' || row.resolved === false) {
      recentErrors.push({
        id: String(row.id ?? 'exc'),
        at: Number(row.createdAt ?? Date.now()),
        company: 'Application Exception',
        kind: String(row.kind ?? 'exception'),
        note: sanitizeTextAgainstSecret(String(row.prompt || row.note || row.kind || 'Action needed'), secret),
      });
    }
  }
  for (const ev of events.slice(-25)) {
    const row = ev as { id?: string; type?: string; occurredAt?: number; company?: string; note?: string };
    if (row.type === 'submission-uncertain' || row.type === 'bounce') {
      recentErrors.push({
        id: String(row.id ?? 'evt'),
        at: Number(row.occurredAt ?? Date.now()),
        company: String(row.company || 'Application'),
        kind: row.type,
        note: sanitizeTextAgainstSecret(String(row.note || row.type), secret),
      });
    }
  }
  for (const job of aiJobs.slice(-15)) {
    const row = job as { id?: string; error?: unknown; updatedAt?: number; stage?: unknown };
    if (typeof row.error === 'string' && row.error) {
      recentErrors.push({
        id: String(row.id ?? 'ai'),
        at: Number(row.updatedAt ?? Date.now()),
        company: 'AI Task',
        kind: String(row.stage ?? 'error'),
        note: sanitizeTextAgainstSecret(row.error, secret),
      });
    }
  }
  recentErrors.sort((a, b) => b.at - a.at);

  return {
    version,
    generatedAt: Date.now(),
    linkedinBoundaryActive: true,
    permissions: {
      origins,
      apis,
      gmailGranted: origins.some(o => o.includes('mail.google.com') || o === 'https://*/*'),
      chatgptGranted: origins.some(o => o.includes('chatgpt.com') || o === 'https://*/*'),
    },
    ai: {
      provider: aiSummary.provider,
      model: aiSummary.model,
      maskedKey: aiSummary.maskedKey,
      consentGranted: !!aiSummary.consentGrantedAt || ['none', 'chrome-builtin', 'local-openai'].includes(aiSummary.provider),
      ...(aiSummary.consentGrantedAt ? { consentGrantedAt: aiSummary.consentGrantedAt } : {}),
      builtInAiAvailable: builtIn.available,
      builtInAiReason: builtIn.reason,
    },
    database: {
      healthy: dbHealth.ok,
      counts: dbHealth.counts,
      ...(dbHealth.error ? { error: dbHealth.error } : {}),
    },
    migration: {
      v8Applied: !!migFlag && (typeof migFlag === 'boolean' ? migFlag : !!migFlag.done),
      ...(migFlag && typeof migFlag === 'object' && migFlag.at ? { v8AppliedAt: migFlag.at } : {}),
      backupAvailable: !!migBackup,
      ...(migBackup?.capturedAt ? { backupCapturedAt: migBackup.capturedAt } : {}),
      validationOk: migValidation.ok,
      validationErrors: migValidation.errors,
    },
    recentErrors: recentErrors.slice(0, 20),
    adapters: listAdapters().map(a => ({
      id: a.id,
      name: a.name,
      category: a.category,
      submissionPolicy: a.submissionPolicy,
      verificationStatus: a.verificationStatus,
      lastVerifiedDate: a.lastVerifiedDate,
      publicFeedDiscovery: a.capabilities.publicFeedDiscovery,
      automatedSubmitWithAuth: a.capabilities.automatedSubmitWithAuth,
    })),
  };
}
