/** First-run workspace: non-LinkedIn-dependent guided setup (CV + Manual Profile + Target Role). */
import { button, card, div, el, field, icon, input, pill, setFieldError, text, withActionFeedback } from '../dom';
import { send, sendGmail, sendNetwork, sendWorkspace } from '../api';
import { defaultSettings } from '../../../shared/network';
import { LINKEDIN_COMPLIANCE_NOTICE } from '../../../shared/linkedin-boundary';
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

  const identityReady = !!(w.profile.identity.fullName?.trim() || w.profile.identity.email?.trim());
  const cvReady = w.cv.hasText;

  const fullNameInput = input(w.profile.identity.fullName ?? '', { placeholder: 'Your full name' });
  const emailInput = input(w.profile.identity.email ?? '', { placeholder: 'you@example.com', type: 'email' });
  const phoneInput = input(w.profile.identity.phone ?? '', { placeholder: '+91 98765 43210' });

  const target = input(ctx.view.campaign?.targetRoles.join(', ') ?? w.profile.preferences.targetRoleFamilies.join(', '), {
    placeholder: 'Software Engineer, Product Analyst Intern',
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

  const steps = div('setup-steps', [
    step(
      '1',
      'Upload your CV / Resume',
      'Stored locally in IndexedDB to power autofill & job scoring — zero LinkedIn dependency.',
      cvReady,
    ),
    step('2', 'Confirm basic contact details', 'Add your name, email and phone once for Answer Bank & ATS forms.', identityReady),
    step(
      '3',
      'Set your target role & search',
      'Choose roles, location and work mode; discover jobs via public ATS boards or portal links.',
      !!ctx.view.campaign,
    ),
  ]);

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

  const cvCard = card('1. Upload your CV / Resume & Guided Review', {
    sub: 'Stored privately in this browser. Used directly for form attachments and skill matching without requiring any LinkedIn sign-in.',
    body: [
      div('inline', [
        pill(cvReady ? 'CV saved locally' : 'Recommended first', cvReady ? 'green' : 'amber'),
        w.cvName ? text('span', 'cell-muted', w.cvName) : null,
      ]),
      div('inline', [
        el('label', { class: cvReady ? 'btn' : 'btn btn-primary', for: 'welcome-cv-file' }, [
          cvReady ? 'Replace CV' : 'Upload PDF / DOCX CV',
        ]),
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
      text(
        'p',
        'field-help',
        'Works offline as soon as your PDF/DOCX is uploaded; optional AI extraction runs only via your configured AI provider.',
      ),
    ],
  });
  cvCard.dataset.hudTarget = 'cv-upload';

  const identityCard = card('2. Candidate Contact Essentials', {
    sub: 'Enter your contact basics directly — stored locally in Answer Bank.',
    body: [
      div('form-grid', [field('Full name', fullNameInput), field('Email address', emailInput), field('Phone number', phoneInput)]),
      div('inline', [
        button('Save contact details', 'btn btn-sm btn-primary', async () => {
          await ctx.run({
            kind: 'workspace',
            action: 'identity',
            identity: {
              fullName: fullNameInput.value.trim(),
              email: emailInput.value.trim(),
              phone: phoneInput.value.trim(),
            },
          });
        }),
        button('Open full Profile & Answer Bank →', 'btn btn-sm', () => ctx.go('answers')),
      ]),
    ],
  });

  const campaignCard = card('3. What roles are you targeting?', {
    sub: 'One clear target is enough to start matching roles across Greenhouse, Lever, Ashby, Workday, Naukri, Instahyre, Wellfound & direct career sites.',
    body: [
      div('form-grid', [field('Target role(s)', target), field('Location', locations), field('Employment type', employment)]),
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
            return ctx.fail('Enter at least one role.');
          }
          if (!locations.value.trim()) {
            setFieldError(locations, 'Add a location, or enter “Remote”.');
            locations.focus();
            return ctx.fail('Add a location, or enter “Remote”.');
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
            await sendWorkspace({
              kind: 'workspace',
              action: 'preferences',
              targetRoleFamilies: roles,
              locations: [locations.value.trim()],
              employmentTypes: preferredEmployment,
            }).catch(() => undefined);
            const previous = await sendNetwork({ kind: 'network', action: 'status' }).catch(() => null);
            if (previous) {
              await sendNetwork({
                kind: 'network',
                action: 'save',
                target: roles[0]!,
                location: locations.value.trim(),
                template: previous.template,
                settings: { ...(previous.settings ?? defaultSettings), roles, employmentType: legacyEmployment },
              }).catch(() => undefined);
            }
            await ctx.refresh();
            ctx.go('jobs');
            ctx.inform('Campaign saved. Add public ATS boards or clip job URLs to begin.');
          } catch (err) {
            ctx.fail(err instanceof Error ? err.message : 'Your campaign could not be saved.');
          }
        }),
      ]),
    ],
  });
  campaignCard.dataset.hudTarget = 'campaign-goal';

  const connectionsCard = card('Optional integrations (AI & Gmail)', {
    sub: 'Referral Scout works 100% offline with zero AI keys. Connect AI or Gmail later in Settings.',
    body: [
      div('rule-row', [
        div('', [
          text('div', 'rule-name', `AI Provider: ${w.aiRouter?.provider ?? 'none'}`),
          text(
            'div',
            'rule-note',
            'Configure Local Ollama, Chrome Built-in AI, Gemini, OpenAI, or Claude in Settings with explicit consent.',
          ),
        ]),
        button('Configure AI →', 'btn btn-sm', () => ctx.go('settings')),
      ]),
      div('rule-row', [
        div('', [
          text('div', 'rule-name', 'Gmail (optional)'),
          text('div', 'rule-note', 'Optional reply tracking & manual draft staging.'),
        ]),
        div(
          'inline',
          [
            pill(w.connections.gmail ? 'Authorized' : 'Optional', w.connections.gmail ? 'green' : 'grey'),
            w.connections.gmail
              ? null
              : button('Connect Gmail', 'btn btn-sm', async () => {
                  try {
                    if (
                      chrome.permissions?.request &&
                      !(await chrome.permissions.request({ origins: ['https://mail.google.com/*'] }).catch(() => false))
                    ) {
                      return ctx.fail('Access to mail.google.com was not granted.');
                    }
                    await sendGmail({ kind: 'gmail', action: 'connect' });
                    await ctx.refresh();
                  } catch (err) {
                    ctx.fail(err instanceof Error ? err.message : 'Gmail could not be connected.');
                  }
                }),
          ].filter((x): x is HTMLElement => !!x),
        ),
      ]),
      div('note note-amber', [text('p', '', LINKEDIN_COMPLIANCE_NOTICE)]),
    ],
  });

  const usageChoice = input('', { type: 'checkbox', ...(w.usageReporting ? { checked: true } : {}) });
  const privacyCard = card('Privacy & anonymous usage counting', {
    sub: 'All user data stays in local IndexedDB on your device.',
    body: [
      div('setup-privacy-choice', [
        usageChoice,
        text('span', '', 'Allow anonymous install counting (random ID, version v0.62.0, timestamp — zero PII or LinkedIn handles).'),
      ]),
      button('Save privacy choice', 'btn', () =>
        ctx.runNetwork({ kind: 'network', action: usageChoice.checked ? 'consent' : 'revokeConsent' }),
      ),
    ],
  });

  const next = card('How v0.62.0 keeps you in control', {
    sub: 'Automation helps you prepare and move faster while preserving account safety.',
    body: [
      div('next-flow', [
        div('', [
          icon('search', 18),
          text('div', 'rule-name', 'Discover across portals'),
          text('p', 'rule-note', 'Sync public Greenhouse/Lever/Ashby boards or clip URLs.'),
        ]),
        div('', [
          icon('check', 18),
          text('div', 'rule-name', 'Validate before Submit'),
          text('p', 'rule-note', 'Checks required fields, formats, CV attachment & duplicates.'),
        ]),
        div('', [
          icon('users', 18),
          text('div', 'rule-name', 'Reply Copilot'),
          text('p', 'rule-note', 'Draft recruiter, referral & salary replies locally from your notes.'),
        ]),
      ]),
      text('p', 'field-help', 'No external submission runs without explicit review where required by portal policy.'),
    ],
  });

  return div('stack onboarding-page', [
    div('onboarding-hero', [
      div('onboarding-kicker', ['REFERRAL SCOUT v0.62.0 · LOCAL-FIRST CAREER ASSISTANT']),
      text('h2', 'onboarding-title', 'Prepare applications faster across portals — no LinkedIn login required.'),
      text(
        'p',
        'onboarding-intro',
        'Upload your CV once, fill India-ready Answer Bank fields, discover roles cleanly, and draft outreach messages locally.',
      ),
      steps,
    ]),
    div('grid split-wide onboarding-columns', [
      div('stack', [cvCard, identityCard, campaignCard]),
      div('stack', [next, connectionsCard, privacyCard]),
    ]),
  ]);
}

export const welcomeHeader = (): { title: string; sub: string } => ({
  title: 'Set up Referral Scout',
  sub: 'Start directly with your CV, India-ready Answer Bank, and target roles.',
});
