/** First-run workspace: a guided setup, not a wall of settings. */
import { ago, button, card, div, el, field, icon, input, pill, setFieldError, text, withActionFeedback } from '../dom';
import { send, sendGmail, sendNetwork, sendWorkspace } from '../api';
import { defaultSettings, OUTREACH_RISK_DISCLOSURE } from '../../../shared/network';
import { uploadCvForWorkbench } from '../cv-upload';
import { guidedReviewWorkspace } from '../components/guided-review';
import type { Ctx } from '../shell';

const cvAccept = '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function step(number: string, title: string, detail: string, complete: boolean): HTMLElement {
  return div(`setup-step${complete ? ' is-complete' : ''}`, [
    div('setup-step-number', [complete ? icon('check', 15) : number]),
    div('setup-step-copy', [text('div', 'setup-step-title', title), text('p', 'setup-step-detail', detail)]),
    pill(complete ? 'Done' : 'Not started', complete ? 'green' : 'grey'),
  ]);
}

export function welcome(ctx: Ctx): HTMLElement {
  const w = ctx.workspace;
  if (!w)
    return div('stack', [
      card('Your workspace is not ready', {
        body: [
          text('p', 'cell-muted', 'The background service did not respond yet. Try refreshing.'),
          button('Retry', 'btn btn-primary', () => ctx.refresh()),
        ],
      }),
    ]);

  const privacyConfirmed = w.usageConsentConfirmed ?? w.usageReporting;
  const riskAccepted = !!w.outreachRiskAckAt;
  const linkedInReady = w.connections.linkedin;
  const cvReady = w.cv.hasText;
  const target = input(ctx.view.campaign?.targetRoles.join(', ') ?? w.profile.preferences.targetRoleFamilies.join(', '), {
    placeholder: 'Product Management Intern',
  });
  const locations = input(ctx.view.campaign?.location ?? w.profile.preferences.locations[0] ?? '', {
    placeholder: 'India, Bengaluru, or Remote',
  });
  target.addEventListener('input', () => setFieldError(target));
  locations.addEventListener('input', () => setFieldError(locations));
  const savedEmployment =
    ctx.view.campaign?.employmentType ??
    (w.profile.preferences.employmentTypes.length === 1 ? w.profile.preferences.employmentTypes[0] : 'any');
  const employment = el('select', { class: 'input', 'aria-label': 'Employment type' });
  for (const [value, label] of [
    ['internship', 'Internship'],
    ['full-time', 'Full-time'],
    ['part-time', 'Part-time'],
    ['contract', 'Contract'],
    ['any', 'Any type'],
  ])
    employment.append(el('option', { value, selected: value === savedEmployment }, [label]));

  const currentChatGptMode = w.chatgptMode ?? 'incognito';
  const chatGptModeSelect = el('select', { class: 'input', 'aria-label': 'ChatGPT mode' }) as HTMLSelectElement;
  for (const [value, label] of [
    ['incognito', 'Incognito / Temporary chat (default — keeps searches out of history)'],
    ['normal', 'Normal chat (saves searches in your ChatGPT history)'],
  ]) {
    chatGptModeSelect.append(el('option', { value, selected: value === currentChatGptMode }, [label]));
  }
  chatGptModeSelect.addEventListener('change', () => {
    const mode = chatGptModeSelect.value === 'normal' ? 'normal' : 'incognito';
    void ctx.run({ kind: 'workspace', action: 'setChatGptMode', mode });
  });

  const steps = div('setup-steps', [
    step(
      '1',
      'Permissions and risks',
      'Where your data lives, what automated LinkedIn activity risks, and the optional settings. Asked once.',
      riskAccepted && privacyConfirmed,
    ),
    step('2', 'Connect LinkedIn and read your profile', 'Optional. Use your existing LinkedIn session now or later.', linkedInReady),
    step('3', 'Add your CV', 'Upload a PDF or DOCX resume anytime—parsed locally in your browser.', cvReady),
    step('4', 'Set your search goal', 'Choose the roles, location and work type you want.', !!ctx.view.campaign),
  ]);

  const profileCard = card('2. Your LinkedIn profile', {
    sub: linkedInReady
      ? `${w.profile.identity.fullName || 'Your profile'} was captured ${w.linkedinProfileCapturedAt ? ago(w.linkedinProfileCapturedAt) : 'previously'}. Refresh it whenever your LinkedIn details change.`
      : 'Sign in to LinkedIn in this browser, then let Referral Scout read your own profile.',
    body: [
      div('inline', [
        pill(linkedInReady ? 'Profile read' : 'Not connected yet', linkedInReady ? 'green' : 'amber'),
        linkedInReady ? text('span', 'cell-muted', 'Read from your signed-in LinkedIn session') : null,
      ]),
      div(
        'inline',
        linkedInReady
          ? [
              button(
                ctx.busyAction === 'network:import' ? 'Reading profile…' : 'Refresh LinkedIn profile',
                'btn btn-primary',
                () => ctx.runNetwork({ kind: 'network', action: 'import' }),
                {
                  disabled: ctx.busyAction === 'network:import',
                  'aria-busy': ctx.busyAction === 'network:import',
                  'data-busy-label': 'Reading profile…',
                  'data-progress': 'Reading your LinkedIn profile…',
                },
              ),
              button('Open LinkedIn', 'btn', () => ctx.openExternal('https://www.linkedin.com/')),
            ]
          : [
              button('Open LinkedIn to sign in', 'btn btn-primary', () => ctx.openExternal('https://www.linkedin.com/login')),
              button(
                ctx.busyAction === 'network:import' ? 'Reading profile…' : "I've signed in — read profile",
                'btn btn-primary',
                () => ctx.runNetwork({ kind: 'network', action: 'import' }),
                {
                  disabled: ctx.busyAction === 'network:import',
                  'aria-busy': ctx.busyAction === 'network:import',
                  'data-busy-label': 'Reading profile…',
                  'data-progress': 'Reading your LinkedIn profile…',
                },
              ),
            ],
      ),
      text(
        'p',
        'field-help',
        linkedInReady
          ? 'Your profile is read from the LinkedIn session in this browser. Refresh it after you update LinkedIn.'
          : "First sign in on LinkedIn, then return here and choose “I've signed in — read profile”. Referral Scout never asks for or stores your password.",
      ),
      ctx.busyAction === 'network:import'
        ? text(
            'p',
            'field-help',
            'This can take a little while. Referral Scout is reading your own profile in a separate work tab; you can keep this dashboard open.',
          )
        : null,
    ],
  });
  profileCard.dataset.hudTarget = 'linkedin';

  const cvFile = el('input', { type: 'file', accept: cvAccept, class: 'setup-file', 'aria-label': 'Choose CV file' });
  cvFile.id = 'welcome-cv-file';
  cvFile.addEventListener('change', () => {
    const file = cvFile.files?.[0];
    if (!file) return;
    cvFile.disabled = true;
    void withActionFeedback(`Reading ${file.name} and saving it on this device…`, async () => {
      const message = await uploadCvForWorkbench(file);
      await ctx.refresh();
      ctx.inform(message);
    })
      .catch(error => ctx.fail(error instanceof Error ? error.message : 'The CV could not be read.'))
      .finally(() => {
        cvFile.disabled = false;
        cvFile.value = '';
      });
  });
  const cvCard = card('3. Your CV & AI Review', {
    sub: 'The file is stored in this browser and organized step-by-step before anything enters your profile.',
    body: [
      div('inline', [
        pill(cvReady ? 'CV saved' : 'Optional for now', cvReady ? 'green' : 'grey'),
        w.cvName ? text('span', 'cell-muted', w.cvName) : null,
      ]),
      div('inline', [
        el('label', { class: cvReady ? 'btn' : 'btn btn-primary', for: 'welcome-cv-file' }, [cvReady ? 'Replace CV' : 'Upload CV']),
        cvFile,
      ]),
      guidedReviewWorkspace(ctx, {
        variant: 'welcome',
        cvInputId: 'welcome-cv-file',
        ...(ctx.cvLiveMessage ? { cvLiveMessage: ctx.cvLiveMessage } : {}),
        ...(ctx.aiError ? { aiError: ctx.aiError } : {}),
        ...(ctx.busyMessage ? { busyMessage: ctx.busyMessage } : {}),
        onApprovedNext: () => {
          target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          target.focus();
        },
      }),
      text('p', 'field-help', 'Whenever your CV and LinkedIn differ, your CV wins by default. Nothing is saved until you confirm.'),
    ],
  });
  cvCard.dataset.hudTarget = 'cv-upload';
  cvFile.id = 'welcome-cv-file';

  const campaignCard = card('4. What are you looking for?', {
    sub: 'One clear target is enough to start. Add more role variations later from Mission settings.',
    body: [
      div('form-grid', [
        field('Target role', target),
        field('Location', locations),
        field('Employment type', employment),
        field('ChatGPT mode for searches & drafts', chatGptModeSelect),
      ]),
      text(
        'p',
        'field-help',
        'Incognito (Temporary chat) is on by default so job-search and ranking prompts do not clutter your ChatGPT conversation list.',
      ),
      div('inline', [
        button(ctx.view.campaign ? 'Update campaign' : 'Create my campaign', 'btn btn-primary btn-lg', async () => {
          const roles = target.value
            .split(/[\n;,]+/)
            .map(value => value.trim())
            .filter(Boolean);
          setFieldError(target);
          setFieldError(locations);
          if (!roles.length) {
            setFieldError(target, 'Enter at least one role, such as “Product Management Intern”.');
            target.focus();
            return ctx.fail('Enter at least one role, such as “Product Management Intern”.');
          }
          if (!locations.value.trim()) {
            setFieldError(locations, 'Add a location, or enter “Remote”.');
            locations.focus();
            return ctx.fail('Add a location, or enter “Remote” when that is what you want.');
          }
          const preferredEmployment =
            employment.value === 'any' ? ['internship', 'full-time', 'part-time', 'contract'] : [employment.value];
          const legacyEmployment = employment.value === 'internship' || employment.value === 'full-time' ? employment.value : 'any';
          try {
            await send({
              kind: 'campaign',
              action: ctx.view.campaign ? 'update' : 'create',
              name: ctx.view.campaign?.name ?? `${roles[0]} search`,
              targetRoles: roles,
              location: locations.value.trim(),
              employmentType: employment.value,
            });
            const warnings: string[] = [];
            try {
              await sendWorkspace({
                kind: 'workspace',
                action: 'preferences',
                targetRoleFamilies: roles,
                locations: [locations.value.trim()],
                employmentTypes: preferredEmployment,
              });
            } catch {
              warnings.push(
                'Profile & Answers search preferences could not be synchronised. Review Profile & Answers before using matching.',
              );
            }
            // Keep the established side-panel referral workflow aligned with the campaign created in the dashboard.
            // Preserve the user's existing outreach template and limits; only the role/location preferences are changed.
            try {
              const previous = await sendNetwork({ kind: 'network', action: 'status' });
              await sendNetwork({
                kind: 'network',
                action: 'save',
                target: roles[0]!,
                location: locations.value.trim(),
                template: previous.template,
                settings: { ...(previous.settings ?? defaultSettings), roles, employmentType: legacyEmployment },
              });
            } catch {
              warnings.push('Referral preferences could not be synchronised. Check Campaign settings before starting outreach.');
            }
            await sendWorkspace({
              kind: 'workspace',
              action: 'setChatGptMode',
              mode: chatGptModeSelect.value === 'normal' ? 'normal' : 'incognito',
            }).catch(() => undefined);
            await ctx.refresh();
            ctx.go('overview');
            ctx.inform(
              warnings.length
                ? `Your campaign was created, with follow-up needed: ${warnings.join(' ')}`
                : 'Your campaign and profile preferences are saved.',
            );
          } catch (error) {
            ctx.fail(error instanceof Error ? error.message : 'Your campaign could not be saved. Please try again.');
          }
        }),
        text('span', 'field-help', 'You can edit or pause the campaign at any time.'),
      ]),
    ],
  });
  campaignCard.dataset.hudTarget = 'campaign-goal';

  const chatCard = card('Optional connections', {
    sub: 'Only connect the services you plan to use. You can skip both and come back later.',
    body: [
      div('rule-row', [
        div('', [
          text('div', 'rule-name', 'ChatGPT'),
          text('div', 'rule-note', 'Used for AI-assisted writing and application answers. Sign in with your own account in this browser.'),
        ]),
        div('inline', [button('Open ChatGPT', 'btn btn-sm', () => ctx.openExternal('https://chatgpt.com/'))]),
      ]),
      div('rule-row', [
        div('', [
          text('div', 'rule-name', 'Gmail'),
          text('div', 'rule-note', 'Optional. Connect to create drafts and track relevant replies.'),
        ]),
        div(
          'inline',
          [
            pill(w.connections.gmail ? 'Connected' : 'Optional', w.connections.gmail ? 'green' : 'grey'),
            w.connections.gmail
              ? null
              : button('Connect Gmail', 'btn btn-sm', async () => {
                  try {
                    await sendGmail({ kind: 'gmail', action: 'connect' });
                    await sendWorkspace({
                      kind: 'workspace',
                      action: 'setChatGptMode',
                      mode: chatGptModeSelect.value === 'normal' ? 'normal' : 'incognito',
                    }).catch(() => undefined);
                    await ctx.refresh();
                  } catch (error) {
                    ctx.fail(error instanceof Error ? error.message : 'Gmail could not be connected.');
                  }
                }),
          ].filter(Boolean) as HTMLElement[],
        ),
      ]),
      div('note note-violet', [
        text(
          'p',
          '',
          'If ChatGPT is not connected, Referral Scout can still use your saved templates and fill standard fields from your verified profile. Gmail is never required to search jobs.',
        ),
      ]),
    ],
  });

  /*
   * One screen, asked once, with everything it decides visible on it.
   *
   * This was two cards and before that two screens: a privacy choice in onboarding and a LinkedIn risk
   * acknowledgement on Mission, which someone could finish onboarding without ever meeting and then hit as a hard
   * stop at their first send. Splitting one "what am I agreeing to" moment across two places bought nothing.
   *
   * The settings live here rather than being discovered later for the same reason. Usage counting and the
   * application-form consent tick are the two choices that change what the extension does on the person's behalf,
   * so they belong beside the disclosure that explains the risk, not three screens away in Mission.
   *
   * They stay separate switches rather than one blanket yes. Only the LinkedIn risk is required — it is the one
   * thing that blocks outreach. Usage counting is optional and off unless chosen, and bundling telemetry into a
   * mandatory acceptance would be a dark pattern and a store-review problem besides. Ticking terms boxes on an
   * employer's form is a declaration made in the person's name, so that one is theirs to turn on knowingly too.
   */
  const riskCheck = input('', { type: 'checkbox', ...(riskAccepted ? { checked: true, disabled: true } : {}) });
  const usageChoice = input('', { type: 'checkbox', ...(w.usageReporting ? { checked: true } : {}) });
  const autoTickChoice = input('', {
    type: 'checkbox',
    ...(ctx.view.campaign?.application.allowConsentAutoTick ? { checked: true } : {}),
  });
  const settled = riskAccepted && privacyConfirmed;
  const permissionsCard = card('1. Permissions and risks', {
    sub: 'Everything the extension needs you to decide, in one place. Asked once; changeable later in Mission.',
    body: [
      div('inline', [
        pill(settled ? 'Accepted' : 'Action needed', settled ? 'green' : 'amber'),
        settled ? text('span', 'cell-muted', w.usageReporting ? 'Usage counting on' : 'Local-only (usage counting off)') : null,
      ]),
      div('note note-violet', [
        text(
          'p',
          '',
          'Your profile, CV, jobs, contacts, messages and application records are stored locally in this browser. When you use AI features, the relevant context is sent to your own signed-in ChatGPT account, or to OpenAI if you configure an API key.',
        ),
      ]),
      div(riskAccepted ? 'note' : 'note note-amber', [text('p', '', OUTREACH_RISK_DISCLOSURE)]),
      riskAccepted
        ? text('p', 'cell-muted', `Risk accepted ${new Date(w.outreachRiskAckAt!).toLocaleDateString()}. Outreach can run.`)
        : el('label', { class: 'inline' }, [
            riskCheck,
            text('span', '', 'I understand LinkedIn may restrict my account, and I accept that risk. (Required)'),
          ]),
      div('setup-privacy-choice', [
        usageChoice,
        text(
          'span',
          '',
          'Optional: allow one-time usage counting. Referral Scout sends one random install ID to the developer and nothing else: no name, no profile handle, no CV, jobs, contacts or messages. You will be asked to allow the one address it is sent to.',
        ),
      ]),
      div('setup-privacy-choice', [
        autoTickChoice,
        text(
          'span',
          '',
          'Optional: let Referral Scout tick required terms and privacy boxes on employers\u2019 application forms. Off by default, because those are declarations made in your name.',
        ),
      ]),
      button(settled ? 'Save choices' : 'Accept and continue', settled ? 'btn' : 'btn btn-primary', async () => {
        if (!riskAccepted && !riskCheck.checked) {
          ctx.fail('Tick the box to confirm you accept the risk to your LinkedIn account.');
          riskCheck.focus();
          return;
        }
        if (usageChoice.checked) {
          const granted = await chrome.permissions?.request?.({ origins: ['https://referral-scout.vercel.app/*'] }).catch(() => false);
          if (!granted) {
            usageChoice.checked = false;
            await ctx.runNetwork({ kind: 'network', action: 'revokeConsent' });
            return;
          }
        }
        if (!riskAccepted) await sendNetwork({ kind: 'network', action: 'acknowledgeOutreachRisk' });
        await ctx.runNetwork({ kind: 'network', action: usageChoice.checked ? 'consent' : 'revokeConsent' });
        // The form-consent setting lives on the campaign, which may not exist until step 4; saving it then is fine.
        if (ctx.view.campaign)
          await ctx.run({ kind: 'campaign', action: 'rules', allowConsentAutoTick: autoTickChoice.checked }).catch(() => undefined);
        ctx.inform(riskAccepted ? 'Choices saved.' : 'Noted. Outreach can now run.');
        ctx.refresh();
      }),
    ],
  });

  const next = card('What happens after setup?', {
    sub: 'You stay in control of the decisions that matter.',
    body: [
      div('next-flow', [
        div('', [
          icon('search', 18),
          text('div', 'rule-name', 'Find relevant jobs'),
          text('p', 'rule-note', 'Search and rank roles against your profile.'),
        ]),
        div('', [
          icon('check', 18),
          text('div', 'rule-name', 'Choose opportunities'),
          text('p', 'rule-note', 'Shortlist the companies and applications worth pursuing.'),
        ]),
        div('', [
          icon('users', 18),
          text('div', 'rule-name', 'Prepare referrals'),
          text('p', 'rule-note', 'Review messages before any outreach is sent.'),
        ]),
      ]),
      text('p', 'field-help', 'No application is submitted and no message is sent without the approval required by your settings.'),
    ],
  });

  return div('stack onboarding-page', [
    div('onboarding-hero', [
      div('onboarding-kicker', ['YOUR JOB SEARCH WORKSPACE']),
      text('h2', 'onboarding-title', 'A more organised way to find your next role.'),
      text(
        'p',
        'onboarding-intro',
        'Follow four quick steps once, starting with your privacy choice. Referral Scout finds relevant jobs, prepares applications and lines up referrers for you.',
      ),
      steps,
    ]),
    div('grid split-wide onboarding-columns', [
      div('stack', [permissionsCard, profileCard, cvCard, campaignCard]),
      div('stack', [
        next,
        (() => {
          const more = el('details', { class: 'advanced-settings card' });
          more.append(el('summary', {}, ['Optional: ChatGPT & Gmail connections']), div('stack', [chatCard]));
          return more;
        })(),
      ]),
    ]),
  ]);
}

export const welcomeHeader = (): { title: string; sub: string } => ({
  title: 'Set up Referral Scout',
  sub: 'A short guided setup. You can skip optional connections and finish the rest whenever you are ready.',
});
