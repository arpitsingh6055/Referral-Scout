/** Settings — Local-First AI Router, permissions, launch behaviour, sources, privacy & diagnostics. */
import { exportData, sendGmail } from '../api';
import { describeTier, snapshot } from '../../../background/memory-governor';
import {
  AI_PROVIDER_DESCRIPTORS,
  estimateRequestCost,
  validateApiKeyFormat,
  validateLocalEndpointUrl,
  type AiProviderId,
} from '../../../shared/ai-router';
import { LINKEDIN_COMPLIANCE_NOTICE } from '../../../shared/linkedin-boundary';
import { ago, button, card, confirmModal, div, errorStateWithRetry, field, input, metric, pill, setFieldError, text } from '../dom';
import type { Ctx } from '../shell';
import { type AiTier, TIERS } from '../../../shared/ai-budget';

/** Produces a non-PII diagnostics snapshot suitable for pasting into a bug report. */
export function buildDiagnosticsSummary(ctx: Ctx): string {
  const manifestVersion = (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.getManifest?.().version ?? 'unknown';
  const w = ctx.workspace;
  const counts = ctx.view.counts;
  return JSON.stringify(
    {
      version: manifestVersion,
      theme: ctx.theme,
      linkedinBoundaryActive: true,
      aiProvider: w?.aiRouter?.provider ?? 'none',
      connections: w
        ? {
            gmail: w.connections.gmail,
            aiConfigured: (w.aiRouter?.provider ?? 'none') !== 'none',
            cvUploaded: w.connections.cv || w.cv.hasText,
          }
        : null,
      counts: {
        jobs: w?.jobs.length ?? 0,
        contacts: w?.contacts.length ?? 0,
        events: ctx.view.events?.length ?? 0,
        queueTotal: counts.total,
        queueSubmitted: counts.submitted,
        queueNeedsYou: counts.needsYou,
        queueFailed: counts.failed,
      },
      campaignStatus: ctx.view.campaign?.status ?? 'none',
    },
    null,
    2,
  );
}

function connection(
  name: string,
  status: string,
  tone: 'green' | 'amber' | 'grey',
  note: string,
  actions: HTMLElement[] = [],
): HTMLElement {
  return div('rule-row', [
    div('', [text('div', 'rule-name', name), text('div', 'rule-note', note)]),
    div('inline', [pill(status, tone), ...actions]),
  ]);
}

function performanceLine(): HTMLElement {
  const line = text('div', 'cell-muted', 'Reading this device’s memory…');
  void snapshot()
    .then(snap => {
      line.textContent = describeTier(snap);
    })
    .catch(() => {
      line.textContent = 'Background pages are limited to a fixed default on this device.';
    });
  return line;
}

let selectedProviderDraft: AiProviderId | null = null;

export function settings(ctx: Ctx): HTMLElement {
  const w = ctx.workspace;
  const aiTier: AiTier = w && TIERS[w.aiTier] ? w.aiTier : 'free';
  if (!w)
    return errorStateWithRetry('Could not load settings', 'Your local settings store did not respond. Retry to refresh.', () =>
      ctx.refresh(),
    );

  const page = div('stack');
  const router = w.aiRouter ?? {
    provider: 'none' as AiProviderId,
    model: 'deterministic',
    maskedKey: '',
    hasKey: false,
    builtInAvailable: false,
    builtInReason: 'Checking…',
  };
  const activeProvider: AiProviderId = selectedProviderDraft ?? router.provider;
  const desc = AI_PROVIDER_DESCRIPTORS[activeProvider];

  const privacyChoice = input('', {
    type: 'checkbox',
    'aria-label': 'Send anonymous install telemetry',
    ...(w.usageReporting ? { checked: true } : {}),
  });

  /* ---------- Gate 6: Local-First AI Router & Explicit Consent UI ---------- */
  const providerSelect = document.createElement('select');
  providerSelect.className = 'input';
  providerSelect.setAttribute('aria-label', 'AI provider');
  for (const id of ['none', 'chrome-builtin', 'local-openai', 'openai-api', 'gemini-api', 'anthropic-api', 'chatgpt-web'] as const) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = AI_PROVIDER_DESCRIPTORS[id].label;
    opt.selected = activeProvider === id;
    providerSelect.append(opt);
  }
  providerSelect.addEventListener('change', () => {
    selectedProviderDraft = providerSelect.value as AiProviderId;
    ctx.redraw();
  });

  const modelInput = input(activeProvider === router.provider && router.model ? router.model : desc.defaultModel, {
    placeholder: `Model name (e.g. ${desc.suggestedModels.join(', ')})`,
    'aria-label': 'AI model name',
  });
  const keyInput = input('', {
    type: 'password',
    placeholder:
      router.maskedKey && activeProvider === router.provider ? `Saved (${router.maskedKey}) — leave blank to keep` : 'Paste your API key',
    autocomplete: 'off',
    'aria-label': 'API key',
  });
  const localUrlInput = input(router.localBaseUrl || 'http://127.0.0.1:11434/v1', {
    placeholder: 'http://127.0.0.1:11434/v1',
    'aria-label': 'Local AI server URL',
  });
  const consentBox = input('', {
    type: 'checkbox',
    'aria-label': 'Consent to send active prompt context to selected AI provider',
    ...(desc.isLocal || (activeProvider === router.provider && router.consentGrantedAt) ? { checked: true } : {}),
  });

  const sampleEst = estimateRequestCost(
    activeProvider,
    modelInput.value.trim() || desc.defaultModel,
    'Sample 2,000-character CV & job check'.repeat(4),
    350,
  );

  const aiControls = div('stack', [
    div('form-grid', [
      field('AI Provider', providerSelect),
      activeProvider === 'none'
        ? div('', [text('div', 'field-label', 'Mode'), text('div', 'cell-muted', '100% offline deterministic rules & templates')])
        : field('Model', modelInput),
    ]),
    ...(desc.requiresKey ? [field('API Key (stored locally, never exported or logged)', keyInput)] : []),
    ...(activeProvider === 'local-openai' ? [field('Local Loopback Server URL (Ollama / LM Studio)', localUrlInput)] : []),
    div('note note-violet', [
      text('p', '', desc.privacySummary),
      text(
        'p',
        '',
        sampleEst.isFreeLocal
          ? `Estimated external API cost: Free / Local (${router.builtInAvailable && activeProvider === 'chrome-builtin' ? 'Browser built-in Prompt API detected' : activeProvider === 'local-openai' ? 'Loopback only' : 'Offline'}).`
          : `Estimated per-request cost (~${sampleEst.inputTokens} input + 350 output tokens): ~\$${sampleEst.estimatedUsd} (~₹${sampleEst.estimatedInr}).`,
      ),
    ]),
    ...(!desc.isLocal
      ? [
          div('setup-privacy-choice', [
            consentBox,
            text(
              'span',
              '',
              `I explicitly consent to transferring the active form/job/resume prompt context to ${desc.label}. API keys and unrelated local records are never transferred.`,
            ),
          ]),
        ]
      : []),
    div('inline', [
      button('Save AI configuration', 'btn btn-sm btn-primary', async () => {
        setFieldError(keyInput);
        setFieldError(localUrlInput);
        const model = modelInput.value.trim() || desc.defaultModel;
        const apiKey = keyInput.value.trim();

        if (!desc.isLocal && !consentBox.checked) {
          return ctx.fail(`Confirm the data-transfer consent checkbox before saving ${desc.label}.`);
        }
        if (desc.requiresKey && !apiKey && !(activeProvider === router.provider && router.hasKey)) {
          setFieldError(keyInput, 'Enter your API key.');
          keyInput.focus();
          return ctx.fail('Enter your API key.');
        }
        if (desc.requiresKey && apiKey) {
          const check = validateApiKeyFormat(activeProvider, apiKey);
          if (!check.ok) {
            setFieldError(keyInput, check.error!);
            keyInput.focus();
            return ctx.fail(check.error!);
          }
        }
        if (activeProvider === 'local-openai') {
          const ep = validateLocalEndpointUrl(localUrlInput.value);
          if (!ep.ok) {
            setFieldError(localUrlInput, ep.error!);
            localUrlInput.focus();
            return ctx.fail(ep.error!);
          }
        }
        if (desc.requiredOrigin && chrome.permissions?.request) {
          const granted = await chrome.permissions.request({ origins: [desc.requiredOrigin] }).catch(() => false);
          if (!granted) {
            return ctx.fail(`Host permission for ${desc.requiredOrigin} was not granted, so configuration was not saved.`);
          }
        }
        selectedProviderDraft = null;
        await ctx.run({
          kind: 'workspace',
          action: 'saveAiProvider',
          provider: activeProvider,
          model,
          ...(apiKey ? { apiKey } : {}),
          ...(activeProvider === 'local-openai' ? { localBaseUrl: localUrlInput.value.trim() } : {}),
          consentGranted: desc.isLocal || consentBox.checked,
        });
      }),
      button('Test AI connection', 'btn btn-sm', () => ctx.run({ kind: 'workspace', action: 'testAiProvider' })),
      router.hasKey || router.provider !== 'none'
        ? button('Switch to Offline Only', 'btn btn-sm btn-danger', async () => {
            if (
              await confirmModal({
                title: 'Clear AI key and switch to Offline Only?',
                description: 'Removes any stored API key from this device and uses deterministic local templates & Answer Bank rules.',
                confirmLabel: 'Switch to Offline Only',
                tone: 'danger',
              })
            ) {
              selectedProviderDraft = 'none';
              await ctx.run({ kind: 'workspace', action: 'clearAiProvider' });
            }
          })
        : null,
    ]),
  ]);

  page.append(
    div('grid split', [
      card('Local-First AI Router & Connections', {
        sub: 'Choose Offline Rules, Chrome Built-in AI, Local Ollama/LM Studio, or bring your own OpenAI / Gemini / Anthropic key.',
        body: [
          div('rule-row', [
            div('', [
              text('div', 'rule-name', `Active AI mode: ${AI_PROVIDER_DESCRIPTORS[router.provider].label}`),
              text(
                'div',
                'rule-note',
                router.provider === 'none'
                  ? 'Zero external AI calls. Offline Answer Bank & Reply Copilot templates active.'
                  : `Model: ${router.model}${router.maskedKey ? ` · Saved key: ${router.maskedKey}` : ''}${router.consentGrantedAt ? ` · Consent recorded ${ago(router.consentGrantedAt)}` : ''}`,
              ),
            ]),
            pill(router.provider === 'none' ? 'Offline' : 'Configured', router.provider === 'none' ? 'grey' : 'green'),
          ]),
          aiControls,
          div('rule-row', [
            div('', [
              text('div', 'rule-name', 'AI pacing & quota control'),
              text('div', 'rule-note', `${TIERS[aiTier].blurb} ${w.aiBudgetLine ?? ''}`.trim()),
              w.aiUsage
                ? div('inline', [
                    pill(`${w.aiUsage.used}/${w.aiUsage.allowed} this window`, w.aiUsage.remaining === 0 ? 'amber' : 'grey'),
                    w.aiUsage.cooldownActive
                      ? pill(`cooldown ${w.aiUsage.cooldownMinutes} min left`, 'amber')
                      : pill(`${w.aiUsage.remaining} remaining`, 'green'),
                  ])
                : text('div', 'cell-muted', ''),
            ]),
            div('inline', [
              (() => {
                const sel = document.createElement('select');
                sel.className = 'input';
                sel.setAttribute('aria-label', 'AI quota tier');
                for (const tier of ['free', 'go', 'plus', 'api'] as const) {
                  const opt = document.createElement('option');
                  opt.value = tier;
                  opt.textContent = `${TIERS[tier].label} · ${TIERS[tier].perWindow}/window`;
                  opt.selected = aiTier === tier;
                  sel.append(opt);
                }
                sel.addEventListener('change', () => {
                  void ctx.run({ kind: 'workspace', action: 'setAiTier', tier: sel.value as 'free' | 'go' | 'plus' | 'api' });
                });
                return sel;
              })(),
              (() => {
                const limitInput = input(
                  w.aiUsage?.customPerWindow ? String(w.aiUsage.customPerWindow) : String(w.aiUsage?.allowed ?? TIERS[aiTier].perWindow),
                  {
                    type: 'number',
                    min: '1',
                    max: '1000',
                    style: 'width:84px',
                    'aria-label': 'Background auto-AI limit',
                  },
                );
                const saveLimit = button('Save limit', 'btn btn-sm', () => {
                  const n = Number.parseInt(limitInput.value, 10);
                  if (!Number.isFinite(n) || n < 1 || n > 1000) {
                    setFieldError(limitInput, 'Enter 1–1000');
                    return;
                  }
                  setFieldError(limitInput);
                  void ctx.run({ kind: 'workspace', action: 'setCustomAiLimit', limit: n });
                });
                return div('inline', [limitInput, saveLimit]);
              })(),
              button('Reset Cooldown / Counter', 'btn btn-sm', () => ctx.run({ kind: 'workspace', action: 'resetAiCooldown' })),
            ]),
          ]),
          connection('LinkedIn Restricted Boundary (v0.62.0)', 'Boundary Active', 'green', LINKEDIN_COMPLIANCE_NOTICE, []),
          connection(
            'Gmail (optional)',
            w.connections.gmail ? 'Authorized' : 'Optional',
            w.connections.gmail ? 'green' : 'grey',
            'Requests permission for https://mail.google.com/* only when clicked, for user-initiated drafting & reply checking.',
            [
              button(
                w.connections.gmail ? 'Re-check Gmail' : 'Connect Gmail',
                'btn btn-sm',
                async () => {
                  try {
                    if (chrome.permissions?.request) {
                      const ok = await chrome.permissions.request({ origins: ['https://mail.google.com/*'] }).catch(() => false);
                      if (!ok) return ctx.fail('Access to mail.google.com was not granted.');
                    }
                    await sendGmail({ kind: 'gmail', action: 'connect' });
                    await ctx.refresh();
                    ctx.inform('Gmail tab connected.');
                  } catch (err) {
                    ctx.fail(err instanceof Error ? err.message : 'Gmail could not be reached. Open Gmail in a tab and try again.');
                  }
                },
                { 'data-busy-label': 'Checking Gmail…' },
              ),
              w.connections.gmail
                ? button(
                    'Sync replies',
                    'btn btn-sm',
                    async () => {
                      try {
                        const report = await sendGmail<{ scanned: number; matched: number; events: number }>({
                          kind: 'gmail',
                          action: 'sync',
                        });
                        ctx.inform(`Scanned ${report.scanned} threads, matched ${report.matched}, recorded ${report.events}.`);
                        await ctx.refresh();
                      } catch (err) {
                        ctx.fail(err instanceof Error ? err.message : 'Gmail sync failed.');
                      }
                    },
                    { 'data-busy-label': 'Syncing…' },
                  )
                : null,
            ].filter((x): x is HTMLButtonElement => !!x),
          ),
          connection(
            'CV / Resume Document',
            w.connections.cv ? 'Saved locally' : 'Add in Profile',
            w.connections.cv ? 'green' : 'grey',
            w.cvName ? `${w.cvName} is stored locally in IndexedDB.` : 'Upload a PDF or DOCX in Profile to enable resume attachments.',
            [button('Manage CV', 'btn btn-sm', () => ctx.go('profile'))],
          ),
        ],
      }),
      div('stack', [
        card('Background performance', {
          sub: 'Referral Scout scales concurrency to available device memory.',
          body: [performanceLine()],
        }),
        card('Where Referral Scout opens', {
          sub: 'Choose the toolbar icon default surface.',
          body: [
            div('rule-row', [
              div('', [
                text('div', 'rule-name', 'Side panel'),
                text('div', 'rule-note', 'Compact companion panel alongside job & ATS pages.'),
              ]),
              w.surface === 'panel'
                ? pill('Default', 'green')
                : button('Make default', 'btn btn-sm', () => ctx.run({ kind: 'workspace', action: 'surface', surface: 'panel' })),
            ]),
            div('rule-row', [
              div('', [
                text('div', 'rule-name', 'Full dashboard in a tab'),
                text('div', 'rule-note', 'Best for profile review, Answer Bank, Reply Copilot & Diagnostics.'),
              ]),
              w.surface === 'tab'
                ? pill('Default', 'green')
                : button('Make default', 'btn btn-sm', () => ctx.run({ kind: 'workspace', action: 'surface', surface: 'tab' })),
            ]),
            div('inline', [
              button('Open side panel now', 'btn btn-sm', () => ctx.openPanel()),
              button('Open Diagnostics →', 'btn btn-sm btn-primary', () => ctx.go('diagnostics')),
            ]),
          ],
        }),
      ]),
    ]),
  );

  page.append(
    card('Privacy and anonymous usage counting', {
      sub: 'Core features never require telemetry. Changed anytime.',
      body: [
        div('note note-violet', [
          text(
            'p',
            '',
            'All profile, CV, job, contact, Answer Bank, and application history records stay in IndexedDB inside your browser. Zero LinkedIn profile handles or PII are ever sent in telemetry.',
          ),
        ]),
        div('setup-privacy-choice', [
          privacyChoice,
          text(
            'span',
            '',
            'Allow anonymous install counting (sends only random install UUID, extension version v0.62.0, and timestamp — never your name, CV, contacts, or handles).',
          ),
        ]),
        button('Save privacy choice', 'btn', () =>
          ctx.runNetwork({ kind: 'network', action: privacyChoice.checked ? 'consent' : 'revokeConsent' }),
        ),
      ],
    }),
  );

  page.append(
    card('Supported ATS & Portal Sources', {
      sub: 'Public ATS APIs discover openings cleanly; non-public portals retain preparation & user-confirmed submission.',
      body: [
        div('rule-row', [
          div('', [
            text('div', 'rule-name', 'Greenhouse, Lever, Ashby, SmartRecruiters, Workable'),
            text('div', 'rule-note', 'Public company job board JSON API discovery & ATS form preparation.'),
          ]),
          pill('Public API + Form Prep', 'green'),
        ]),
        div('rule-row', [
          div('', [
            text('div', 'rule-name', 'Workday, Zoho Recruit, Keka, Darwinbox, Oracle, iCIMS, Taleo'),
            text('div', 'rule-note', 'Portal-specific ATS form detection, validation & Answer Bank autofill.'),
          ]),
          pill('ATS Autofill', 'green'),
        ]),
        div('rule-row', [
          div('', [
            text('div', 'rule-name', 'Naukri, Instahyre, Wellfound, Internshala, Unstop, Superset, Cutshort, Hirist, IIMJobs, Foundit'),
            text('div', 'rule-note', 'User-initiated URL clipping & form preparation with explicit user submit.'),
          ]),
          pill('Prep & Manual Submit', 'violet'),
        ]),
        div('rule-row', [
          div('', [
            text('div', 'rule-name', 'LinkedIn'),
            text('div', 'rule-note', 'Restricted boundary enforced: no scraping, no autonomous outreach, no Easy Apply automation.'),
          ]),
          pill('Disabled', 'amber'),
        ]),
      ],
    }),
  );

  const counts = w.storage;
  page.append(
    card('Your data & diagnostics', {
      sub: 'Local-first storage with JSON export and full diagnostics.',
      body: [
        div('grid metrics', [
          metric('briefcase', 'Jobs', counts.jobs),
          metric('list', 'Applications', counts.applications),
          metric('people', 'Contacts', counts.contacts),
          metric('activity', 'Events', counts.events),
        ]),
        div('inline', [
          button('Open full Diagnostics screen', 'btn btn-primary', () => ctx.go('diagnostics')),
          button('Copy diagnostics JSON', 'btn', async () => {
            await navigator.clipboard?.writeText(buildDiagnosticsSummary(ctx));
            ctx.inform('Diagnostics copied (no personal data or API keys included).');
          }),
          button(
            'Export a backup',
            'btn',
            async () => {
              try {
                const json = await exportData();
                const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = `referral-scout-backup-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 10_000);
                ctx.inform('Backup downloaded (API keys excluded).');
              } catch (err) {
                ctx.fail(err instanceof Error ? err.message : 'The backup could not be written.');
              }
            },
            { 'data-busy-label': 'Exporting…' },
          ),
          button(
            ctx.busyAction === 'workspace:clear' ? 'Deleting…' : 'Delete everything',
            'btn btn-danger-solid',
            async () => {
              if (
                await confirmModal({
                  title: 'Delete everything from this device?',
                  description:
                    'This permanently removes your profile, CV, campaigns, jobs, contacts, Answer Bank, API keys and activity history from local IndexedDB storage.',
                  confirmLabel: 'Delete everything',
                  tone: 'danger',
                })
              ) {
                await ctx.run({ kind: 'workspace', action: 'clear', confirm: true });
              }
            },
            { disabled: ctx.busyAction === 'workspace:clear', 'aria-busy': ctx.busyAction === 'workspace:clear' },
          ),
        ]),
      ],
    }),
  );

  return page;
}

export const settingsHeader = (): { title: string; sub: string } => ({
  title: 'Settings',
  sub: 'Local-first AI router, permissions, sources, privacy & diagnostics.',
});
