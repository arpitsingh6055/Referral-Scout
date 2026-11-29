/**
 * Gate 7 & 10 — System Diagnostics, Capabilities Matrix, Permissions & Migration Health Screen (v0.62.0).
 */

import type { DiagnosticsReport } from '../../../background/diagnostics';
import { fetchDiagnostics } from '../api';
import { ago, button, card, confirmModal, div, errorStateWithRetry, metric, pill, text } from '../dom';
import type { Ctx } from '../shell';

let cachedReport: DiagnosticsReport | null = null;
let loadingReport = false;
let loadError = '';

async function refreshDiagnostics(ctx: Ctx): Promise<void> {
  if (loadingReport) return;
  loadingReport = true;
  loadError = '';
  try {
    cachedReport = await fetchDiagnostics();
  } catch (e) {
    loadError = e instanceof Error ? e.message : 'Diagnostics could not be loaded.';
  } finally {
    loadingReport = false;
    ctx.redraw();
  }
}

export function diagnostics(ctx: Ctx): HTMLElement {
  if (!cachedReport && !loadingReport && !loadError) {
    void refreshDiagnostics(ctx);
  }

  const page = div('stack');

  if (loadError) {
    return errorStateWithRetry('Could not load diagnostics', loadError, () => {
      loadError = '';
      void refreshDiagnostics(ctx);
    });
  }

  if (!cachedReport) {
    return card('Loading diagnostics…', {
      sub: 'Inspecting permissions, IndexedDB counts, AI router config, and portal adapters…',
      body: [text('p', 'cell-muted', 'Please wait a moment.')],
    });
  }

  const r = cachedReport;

  page.append(
    div('inline', [
      button('Refresh diagnostics', 'btn btn-sm btn-primary', () => void refreshDiagnostics(ctx)),
      button('Copy JSON report', 'btn btn-sm', async () => {
        await navigator.clipboard?.writeText(JSON.stringify(r, null, 2));
        ctx.inform('Diagnostics JSON copied (zero secrets or API keys included).');
      }),
      text('span', 'cell-muted', `Snapshot taken ${ago(r.generatedAt)} · Extension v${r.version}`),
    ]),
  );

  /* High-level health metrics */
  page.append(
    div('grid metrics', [
      metric('shield', 'LinkedIn Boundary', 'Enforced', 'Zero scraping / automation', true),
      metric('ai', 'AI Provider', r.ai.provider, r.ai.consentGranted ? 'Consent recorded' : 'Consent required'),
      metric('briefcase', 'Jobs Stored', r.database.counts.jobs ?? 0, 'IndexedDB local store'),
      metric(
        'check',
        'v8 Migration',
        r.migration.validationOk ? 'Verified' : 'Check issues',
        r.migration.backupAvailable ? 'Backup snapshot stored' : 'Fresh schema',
        r.migration.validationOk,
      ),
    ]),
  );

  /* Permissions & AI Router */
  page.append(
    div('grid split', [
      card('Permissions & Privacy Boundary', {
        sub: 'Install-time host permissions are empty. Optional hosts are requested only when explicitly enabled.',
        body: [
          div('rule-row', [
            div('', [
              text('div', 'rule-name', 'LinkedIn Restricted Boundary'),
              text('div', 'rule-note', 'Scraping, Easy Apply, and messaging DOM access are disabled.'),
            ]),
            pill('Active (P0)', 'green'),
          ]),
          div('rule-row', [
            div('', [text('div', 'rule-name', 'Gmail optional permission'), text('div', 'rule-note', 'https://mail.google.com/*')]),
            pill(r.permissions.gmailGranted ? 'Granted' : 'Not requested', r.permissions.gmailGranted ? 'green' : 'grey'),
          ]),
          div('rule-row', [
            div('', [
              text('div', 'rule-name', 'Granted host origins'),
              text('div', 'rule-note', r.permissions.origins.length ? r.permissions.origins.join(', ') : 'None (minimal permissions mode)'),
            ]),
            pill(`${r.permissions.origins.length}`, 'violet'),
          ]),
          div('rule-row', [
            div('', [
              text('div', 'rule-name', 'Browser API permissions'),
              text('div', 'rule-note', r.permissions.apis.join(', ') || 'Minimal'),
            ]),
            pill(`${r.permissions.apis.length}`, 'grey'),
          ]),
        ],
      }),
      card('AI Provider & Data Migration', {
        sub: 'API keys are masked everywhere and excluded from diagnostics & exports.',
        body: [
          div('rule-row', [
            div('', [
              text('div', 'rule-name', `Provider: ${r.ai.provider}`),
              text('div', 'rule-note', `Model: ${r.ai.model || 'default'}${r.ai.maskedKey ? ` · Key: ${r.ai.maskedKey}` : ''}`),
            ]),
            pill(r.ai.consentGranted ? 'Ready' : 'No consent', r.ai.consentGranted ? 'green' : 'amber'),
          ]),
          div('rule-row', [
            div('', [text('div', 'rule-name', 'Chrome Built-in AI'), text('div', 'rule-note', r.ai.builtInAiReason)]),
            pill(r.ai.builtInAiAvailable ? 'Available' : 'Unavailable', r.ai.builtInAiAvailable ? 'green' : 'grey'),
          ]),
          div('rule-row', [
            div('', [
              text('div', 'rule-name', 'v7 → v8 Upgrade & Rollback'),
              text(
                'div',
                'rule-note',
                r.migration.backupAvailable && r.migration.backupCapturedAt
                  ? `Backup saved ${ago(r.migration.backupCapturedAt)} · DB counts: ${Object.entries(r.database.counts)
                      .map(([k, v]) => `${k}:${v}`)
                      .join(', ')}`
                  : 'No prior data snapshot needed.',
              ),
            ]),
            div('inline', [
              pill(r.migration.v8Applied ? 'v0.62 Applied' : 'Pending', r.migration.v8Applied ? 'green' : 'amber'),
              r.migration.backupAvailable
                ? button('Rollback backup', 'btn btn-sm btn-danger', async () => {
                    if (
                      await confirmModal({
                        title: 'Restore pre-v0.62.0 backup?',
                        description:
                          'Restores jobs and saved contacts from the v8 pre-migration backup snapshot (LinkedIn background loops remain paused).',
                        confirmLabel: 'Restore backup',
                        tone: 'danger',
                      })
                    ) {
                      await ctx.run({ kind: 'workspace', action: 'rollbackMigration' });
                      await refreshDiagnostics(ctx);
                    }
                  })
                : null,
            ]),
          ]),
        ],
      }),
    ]),
  );

  /* Integration Capability Registry */
  page.append(
    card('ATS & Portal Integration Capability Matrix', {
      sub: 'Explicit capabilities, submission policy, and honest verification status per portal adapter.',
      body: [
        div(
          'rows',
          r.adapters.map(a =>
            div('row row-compact', [
              div('row-title', [text('div', 'cell-strong', a.name), text('div', 'cell-muted', `${a.category} · ${a.lastVerifiedDate}`)]),
              div('inline', [
                a.publicFeedDiscovery ? pill('Public API Feed', 'violet') : pill('Form Prep Only', 'grey'),
                pill(
                  a.submissionPolicy === 'user-authorized-submit' ? 'User-Auth Submit' : 'Manual User Submit',
                  a.submissionPolicy === 'user-authorized-submit' ? 'green' : 'amber',
                ),
                pill(
                  a.verificationStatus,
                  a.verificationStatus === 'static-verified' ? 'green' : a.verificationStatus === 'live-unverified' ? 'grey' : 'amber',
                ),
              ]),
            ]),
          ),
        ),
      ],
    }),
  );

  /* Recent Errors */
  page.append(
    card('Recent Errors & Uncertain States', {
      sub: 'Sanitized recent operational logs and open exceptions.',
      body: r.recentErrors.length
        ? [
            div(
              'rows',
              r.recentErrors.map(err =>
                div('row row-compact', [
                  div('row-title', [text('div', 'cell-strong', `${err.company} · ${err.kind}`), text('div', 'cell-muted', err.note)]),
                  text('span', 'cell-muted', ago(err.at)),
                ]),
              ),
            ),
          ]
        : [text('p', 'cell-muted', 'No recent operational errors or open blockers recorded.')],
    }),
  );

  return page;
}

export const diagnosticsHeader = (): { title: string; sub: string } => ({
  title: 'Diagnostics',
  sub: 'Permissions, integration capabilities, AI router state, migration health and error logs.',
});
