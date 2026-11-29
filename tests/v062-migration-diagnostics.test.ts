import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDatabase, closeDatabase, put } from '../src/storage/database';
import { read, write } from '../src/storage/state';
import { allContacts, allFacts, allJobs, saveContacts, saveJobs } from '../src/shared/persistence/campaign-store';
import { emptyNetwork, networkKey, type NetworkState } from '../src/shared/network';
import { emptyApplyProfile } from '../src/shared/apply';
import { migrateV7ToV8, rollbackV8Migration, V8_BACKUP_KEY, validateV8MigrationState } from '../src/background/migration-v8';
import { buildDiagnosticsReport } from '../src/background/diagnostics';
import { saveAiProviderPref } from '../src/background/network-ai';

beforeEach(() => {
  vi.stubGlobal('chrome', {
    runtime: { getManifest: () => ({ version: '0.62.0' }) },
    permissions: { getAll: vi.fn().mockResolvedValue({ origins: ['https://api.openai.com/*'], permissions: ['storage', 'sidePanel'] }) },
  });
});

afterEach(async () => {
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Gate 10 & Gate 7 — v7 -> v8 Migration, Rollback & Diagnostics', () => {
  it('migrates v0.61.0 state safely, halts active LinkedIn loops, preserves history, promotes India details, and supports rollback', async () => {
    const now = 1_760_000_000_000;
    const legacyNetwork: NetworkState = {
      ...emptyNetwork(),
      active: true,
      jobSearch: { status: 'finding', cursor: 2, found: [], startedAt: now - 5000 },
      contacts: [
        {
          name: 'Priya Sharma',
          url: 'https://www.linkedin.com/in/priya-sharma/',
          headline: 'Recruiter at Razorpay',
          location: 'Bengaluru',
          about: '',
          state: 'pending',
          reason: 'Sent manually',
          addedAt: now - 10_000,
          checkedAt: 0,
          requestedAt: now - 9_000,
          messagedAt: 0,
          message: '',
        },
      ],
    };
    await write(networkKey, legacyNetwork);

    await saveJobs([
      {
        id: 'job:1',
        sourceId: '1',
        sourceName: 'Greenhouse',
        canonicalUrl: 'https://boards.greenhouse.io/razorpay/jobs/1',
        alternateUrls: [],
        duplicateGroupId: '',
        companyName: 'Razorpay',
        title: 'SDE 1',
        normalizedTitle: 'sde 1',
        seniority: 'entry',
        employmentType: 'full-time',
        location: 'Bengaluru',
        workMode: 'onsite',
        observedAt: now,
        availability: 'open',
        requirements: ['Go'],
        responsibilities: [],
        applyType: 'ats',
        effort: 'medium',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await saveContacts([
      {
        id: 'contact:1',
        personKey: 'priya',
        name: 'Priya Sharma',
        relationship: 'none',
        category: 'recruiter',
        confidence: 1,
        emailConfidence: 'unknown',
        evidence: [],
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const apply = emptyApplyProfile();
    apply.details.fixedCtc = '18 LPA';
    apply.details.variableCtc = '2 LPA';
    apply.details.lastWorkingDay = '2026-12-31';
    apply.details.buyoutAvailability = 'Yes';
    apply.details.school10th = '94%';
    apply.details.ugCgpa = '8.7 CGPA';
    apply.details.activeBacklogs = '0';
    await write('apply-profile', apply);

    const report = await migrateV7ToV8(now);
    expect(report.status).toBe('migrated');
    expect(report.linkedinLoopsHalted).toBe(true);
    expect(report.jobsUpdated).toBe(1);
    expect(report.factsPromoted).toBe(7);
    expect(report.validationOk).toBe(true);

    const backup = await read(V8_BACKUP_KEY);
    expect(backup).toBeTruthy();

    const migratedNet = await read<NetworkState>(networkKey);
    expect(migratedNet?.active).toBe(false);
    expect(migratedNet?.paused).toBe(true);
    expect(migratedNet?.jobSearch?.status).toBe('choosing');
    expect(migratedNet?.contacts).toHaveLength(1);

    const migratedJobs = await allJobs();
    expect(migratedJobs[0]!.atsHost).toBe('boards.greenhouse.io');
    expect(migratedJobs[0]!.duplicateGroupId).toBeTruthy();
    expect(await allContacts()).toHaveLength(1);

    const facts = await allFacts();
    expect(facts.find(f => f.canonicalKey === 'fixed_ctc')?.value).toBe('18 LPA');
    expect(facts.find(f => f.canonicalKey === 'ug_cgpa')?.value).toBe('8.7 CGPA');
    expect(facts.find(f => f.canonicalKey === 'active_backlogs')?.value).toBe('0');

    // Idempotent second run
    const second = await migrateV7ToV8(now + 1000);
    expect(second.status).toBe('already-migrated');
    expect((await validateV8MigrationState()).ok).toBe(true);

    // Rollback preserves safety (active stays false) and restores backup snapshot
    const rb = await rollbackV8Migration();
    expect(rb.restored).toBe(true);
    expect(rb.jobsRestored).toBe(1);
    expect((await read<NetworkState>(networkKey))?.active).toBe(false);
  });

  it('builds DiagnosticsReport with capability registry, counts, permissions, and zero secret key leakage', async () => {
    const rawSecret = 'sk-proj-superSecretKeyValueDoNotLeak12345678';
    await saveAiProviderPref({
      provider: 'openai-api',
      model: 'gpt-4o-mini',
      key: rawSecret,
      consentGrantedAt: 1_760_000_000_000,
    });
    await put('exceptions', {
      id: 'ex:1',
      jobId: 'job:1',
      company: 'Acme',
      kind: 'error',
      note: `HTTP 401 with key ${rawSecret}`,
      createdAt: Date.now(),
      resolved: false,
    });

    const diag = await buildDiagnosticsReport();
    const serialized = JSON.stringify(diag);
    expect(diag.version).toBe('0.62.0');
    expect(diag.linkedinBoundaryActive).toBe(true);
    expect(diag.ai.provider).toBe('openai-api');
    expect(diag.ai.maskedKey).toBe('sk-p••••5678');
    expect(diag.adapters).toHaveLength(16);
    expect(diag.recentErrors[0]!.note).toContain('[REDACTED_API_KEY]');
    expect(serialized).not.toContain(rawSecret);
    expect(serialized).not.toContain('superSecretKeyValueDoNotLeak');
  });
});
