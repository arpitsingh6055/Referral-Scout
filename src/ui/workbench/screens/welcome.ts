/** First-run workspace: a guided setup, not a wall of settings. */
import { ago, button, card, div, el, field, icon, input, pill, setFieldError, text, withActionFeedback } from '../dom';
import { send, sendGmail, sendNetwork, sendWorkspace } from '../api';
import { defaultSettings, OUTREACH_RISK_DISCLOSURE } from '../../../shared/network';
import { uploadCvForWorkbench } from '../cv-upload';
import { cvStage, guidedReviewWorkspace } from '../components/guided-review';
import { openReview, reviewInSetup } from './review';
import { jobSitesPanel } from '../components/job-sites-panel';
import { drawRoute } from '../../route';
import { setupLeft, setupRoute } from '../../../shared/setup-steps';
import type { Ctx } from '../shell';

const cvAccept = '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A card to bring into view after the next re-renders, set when the consent card is saved. */
let scrollAfterRender: { id: string; until: number } | undefined;
let stopHolding: (() => void) | undefined;
/** The job sites load a moment later and push the steps below them down, so the step is followed until then or a scroll. */
function holdInView(id: string, until: number): void {
  stopHolding?.();
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => document.getElementById(id)?.scrollIntoView?.({ block: 'start' }));
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  const stop = (): void => {
    observer.disconnect();
    clearTimeout(timer);
    for (const name of events) removeEventListener(name, end);
    stopHolding = undefined;
  };
  const end = (): void => {
    scrollAfterRender = undefined;
    stop();
  };
  const timer = setTimeout(stop, Math.max(0, until - Date.now()));
  for (const name of events) addEventListener(name, end, { passive: true });
  observer.observe(document.body);
  stopHolding = stop;
}
/** Until when step 2 is outlined, after the person was sent back to it. */
let flashLinkedin = 0;
/** Opens setup at step 2 (LinkedIn), outlined, for a button elsewhere that needs the profile read first. */
export function showLinkedinStep(ctx: { go: (screen: 'welcome') => void }): void {
  scrollAfterRender = { id: 'setup-linkedin', until: Date.now() + 2500 };
  flashLinkedin = Date.now() + 2500;
  ctx.go('welcome');
}
/** Opens setup at one of its steps; 'next' is what follows the CV: a required step still open before it, or the search goal. */
export function showSetupStep(ctx: Pick<Ctx, 'go' | 'workspace'>, step: 'setup-cv' | 'next'): void {
  const id = step === 'next' ? nextStep(ctx) : step;
  scrollAfterRender = { id, until: Date.now() + 2500 };
  ctx.go('welcome');
}
function nextStep(ctx: Pick<Ctx, 'workspace'>): string {
  if (!ctx.workspace?.outreachRiskAckAt) return 'setup-consent';
  return ctx.workspace.connections.linkedin ? 'setup-goal' : 'setup-linkedin';
}
/** Whether the consent card shows its full form even after the choices were saved. Survives re-renders. */
let editingConsent = false;

export function welcome(ctx: Ctx): HTMLElement {
  const w = ctx.workspace;
  if (!w)
    return div('stack', [
      card('Setup could not load', {
        body: [
          text('p', 'cell-muted', 'The background service did not respond yet. Try refreshing.'),
          button('Try again', 'btn btn-primary', () => ctx.refresh()),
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
    ['incognito', 'Temporary, kept out of your history'],
    ['normal', 'Normal, saved in your history'],
  ]) {
    chatGptModeSelect.append(el('option', { value, selected: value === currentChatGptMode }, [label]));
  }
  chatGptModeSelect.addEventListener('change', () => {
    const mode = chatGptModeSelect.value === 'normal' ? 'normal' : 'incognito';
    void ctx.run({ kind: 'workspace', action: 'setChatGptMode', mode });
  });

  const sitesOn = Object.values(w.jobSites ?? {}).filter(x => x?.enabled && x.session === 'signed-in').length;
  const live = {
    ...(ctx.cvLiveMessage ? { cvLiveMessage: ctx.cvLiveMessage } : {}),
    ...(ctx.aiError ? { aiError: ctx.aiError } : {}),
    ...(ctx.busyMessage ? { busyMessage: ctx.busyMessage } : {}),
  };
  const stage = cvStage(ctx, live);
  const setup = {
    privacy: riskAccepted && privacyConfirmed,
    linkedin: linkedInReady,
    cv: cvReady,
    cvToCheck: stage === 'ready',
    sites: sitesOn,
    goal: !!ctx.view.campaign,
  };
  const left = setupLeft(setup);
  const steps = drawRoute(setupRoute(setup), {
    key: 'setup',
    label: 'Setup steps',
    across: true,
    onPick: id => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  });

  const profileCard = card('Connect LinkedIn', {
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
              button('Open LinkedIn to sign in', 'btn', () => ctx.openExternal('https://www.linkedin.com/login')),
              button(
                ctx.busyAction === 'network:import' ? 'Reading profile…' : 'Read my profile',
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
          : 'Sign in on LinkedIn first, then come back and press “Read my profile”. Referral Scout never asks for or stores your password.',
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
  profileCard.id = 'setup-linkedin';
  if (Date.now() < flashLinkedin) profileCard.classList.add('card-attention');
  if (scrollAfterRender && Date.now() < scrollAfterRender.until) {
    const id = scrollAfterRender.id;
    // After the shell has put the old scroll position back.
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: 'start' }));
    holdInView(id, scrollAfterRender.until);
  } else scrollAfterRender = undefined;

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
  const cvCard = card('Add your CV', {
    sub: 'Optional. Application forms are filled from it. The file stays in this browser.',
    body: [
      div('inline', [
        w.cvName || cvReady ? text('span', 'cell-strong', w.cvName ?? 'CV saved') : null,
        ctx.cvLiveMessage
          ? el('span', { class: 'btn', 'aria-disabled': 'true', 'aria-busy': 'true' }, ['Reading your CV…'])
          : el('label', { class: cvReady ? 'btn btn-sm' : 'btn btn-primary', for: 'welcome-cv-file' }, [
              cvReady ? 'Replace CV' : 'Upload CV',
            ]),
        cvFile,
      ]),
      cvStage(ctx, live) === 'ready'
        ? reviewInSetup(ctx)
        : guidedReviewWorkspace(ctx, {
            variant: 'welcome',
            ...live,
            onCheck: () => openReview(ctx, 'welcome'),
            onSkip: () => showSetupStep(ctx, 'next'),
          }),
    ],
  });
  cvCard.dataset.hudTarget = 'cv-upload';
  cvCard.id = 'setup-cv';
  cvFile.id = 'welcome-cv-file';

  const campaignCard = card('Set your search goal', {
    sub: 'One clear role is enough to start.',
    body: [
      div('form-grid', [
        field('Target role', target),
        field('Location', locations),
        field('Employment type', employment),
        field('ChatGPT chats', chatGptModeSelect),
      ]),
      text('p', 'field-help', 'Separate several roles with commas.'),
      div('inline', [
        button(ctx.view.campaign ? 'Update search goal' : 'Save search goal', 'btn btn-primary btn-lg', async () => {
          const roles = target.value
            .split(/[\n;,]+/)
            .map(value => value.trim())
            .filter(Boolean);
          setFieldError(target);
          setFieldError(locations);
          if (!linkedInReady) {
            /*
             * Taken back to step 2 and shown it, not only told. The scroll used to be undone by the redraw the error
             * message causes, so the person stayed at step 5 with a sentence pointing elsewhere (13 Dec 2026).
             */
            scrollAfterRender = { id: 'setup-linkedin', until: Date.now() + 2500 };
            flashLinkedin = Date.now() + 2500;
            profileCard.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
            return ctx.fail('Read your LinkedIn profile first. Sign in to LinkedIn, then press “Read my profile” in the outlined card.');
          }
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
                'Profile and answers search preferences could not be synchronised. Review Profile and answers before using matching.',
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
        text('span', 'field-help', 'You can change this at any time.'),
      ]),
    ],
  });
  campaignCard.dataset.hudTarget = 'campaign-goal';
  campaignCard.id = 'setup-goal';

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
      div('note', [
        text(
          'p',
          '',
          'If ChatGPT is not connected, Referral Scout can still use your saved templates and fill standard fields from your verified profile. Gmail is never required to search jobs.',
        ),
      ]),
    ],
  });

  /*
   * Privacy & permissions: one card, asked once, everything it decides visible on it.
   *
   * It used to be two notes, a bare checkbox floating on its own line, and two more checkboxes whose text was not
   * clickable, all under one heading. People could not tell what was required, what was optional, and what the
   * extension could actually reach in their browser. It is now four labelled parts, in the order someone needs them:
   * what happens to their data, the one thing they must accept, the two things they may choose, and what browser
   * access exists now versus what is asked for later.
   *
   * Only the LinkedIn risk is required: it is the one thing that blocks outreach. Usage counting stays optional and
   * off unless chosen, because bundling telemetry into a mandatory acceptance is a dark pattern. Ticking terms boxes
   * on an employer's form is a declaration in the person's name, so that one is theirs to turn on knowingly too.
   */
  const settled = riskAccepted && privacyConfirmed;
  const showForm = !settled || editingConsent;
  const riskCheck = el('input', {
    type: 'checkbox',
    class: 'consent-check',
    id: 'consent-risk',
    ...(riskAccepted ? { checked: true, disabled: true } : consentDraft.risk ? { checked: true } : {}),
    'aria-describedby': 'consent-risk-text',
  }) as HTMLInputElement;
  const usageChoice = el('input', {
    type: 'checkbox',
    role: 'switch',
    class: 'switch',
    id: 'consent-usage',
    ...((consentDraft.usage ?? w.usageReporting) ? { checked: true } : {}),
  }) as HTMLInputElement;
  const autoTickChoice = el('input', {
    type: 'checkbox',
    role: 'switch',
    class: 'switch',
    id: 'consent-autotick',
    ...((consentDraft.autoTick ?? w.consentAutoTick ?? !!ctx.view.campaign?.application.allowConsentAutoTick) ? { checked: true } : {}),
  }) as HTMLInputElement;
  usageChoice.addEventListener('change', () => {
    consentDraft.usage = usageChoice.checked;
  });
  autoTickChoice.addEventListener('change', () => {
    consentDraft.autoTick = autoTickChoice.checked;
  });
  const consentError = el('p', { class: 'field-error consent-error', role: 'alert', id: 'consent-error' });
  riskCheck.addEventListener('change', () => {
    consentDraft.risk = riskCheck.checked;
    consentError.textContent = '';
    riskBox.classList.toggle('is-accepted', riskCheck.checked);
  });

  const fact = (iconName: string, title: string, body: string): HTMLElement =>
    div('consent-fact', [
      div('consent-fact-icon', [icon(iconName, 18)]),
      div('', [text('div', 'consent-fact-title', title), text('p', 'consent-fact-body', body)]),
    ]);

  const toggleRow = (control: HTMLInputElement, title: string, body: string): HTMLElement =>
    el('label', { class: 'consent-toggle', for: control.id }, [
      div('consent-toggle-copy', [text('span', 'consent-toggle-title', title), text('span', 'consent-toggle-body', body)]),
      control,
    ]);

  const access = (scope: string, when: string, whenTone: 'now' | 'later'): HTMLElement =>
    div('consent-access-row', [text('span', 'consent-access-scope', scope), text('span', `consent-access-when when-${whenTone}`, when)]);

  const riskBox = div(`consent-risk${riskAccepted || consentDraft.risk ? ' is-accepted' : ''}`, [
    div('consent-risk-head', [icon('alert', 18), text('span', '', 'Automated activity on LinkedIn can get an account restricted')]),
    text('p', 'consent-risk-body', OUTREACH_RISK_DISCLOSURE),
    riskAccepted
      ? div('consent-risk-accepted', [
          icon('check', 15),
          text(
            'span',
            '',
            `You accepted this on ${new Date(w.outreachRiskAckAt!).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}.`,
          ),
        ])
      : el('label', { class: 'consent-risk-confirm', for: 'consent-risk' }, [
          riskCheck,
          el('span', { id: 'consent-risk-text' }, ['I understand this risk to my LinkedIn account and accept it.']),
        ]),
  ]);

  const save = button(
    settled ? 'Save changes' : 'Accept and continue',
    'btn btn-primary btn-lg',
    async () => {
      consentError.textContent = '';
      if (!riskAccepted && !riskCheck.checked) {
        consentError.textContent = 'Tick the box above to accept the LinkedIn risk. It is the only required choice.';
        riskBox.classList.add('needs-attention');
        riskCheck.focus();
        ctx.fail('Tick the box to accept the LinkedIn risk. It is the only required choice.');
        return;
      }
      if (usageChoice.checked && !w.usageReporting) {
        // Inside the click, so Chrome shows its prompt for the one address the count is sent to.
        const granted = await chrome.permissions?.request?.({ origins: ['https://referral-scout.vercel.app/*'] }).catch(() => false);
        if (!granted) {
          usageChoice.checked = false;
          consentError.textContent = 'Usage counting stays off: Chrome’s access request was declined. Your other choices were saved.';
        }
      }
      if (!riskAccepted) await sendNetwork({ kind: 'network', action: 'acknowledgeOutreachRisk' });
      await ctx.runNetwork({ kind: 'network', action: usageChoice.checked ? 'consent' : 'revokeConsent' });
      // Saved now whether or not a campaign exists yet: without one it is kept and copied into the first campaign.
      await send({ kind: 'campaign', action: 'rules', allowConsentAutoTick: autoTickChoice.checked });
      consentDraft = {};
      editingConsent = false;
      // A focused checkbox makes the shell hold off re-rendering (it protects in-progress typing); this card is done.
      (document.activeElement as HTMLElement | null)?.blur?.();
      ctx.inform(settled ? 'Your privacy choices are saved.' : 'Thanks. Your choices are saved; next, connect LinkedIn or add your CV.');
      // Step 2 comes next. Saving re-renders the page more than once (each choice saved updates the state), and every
      // re-render puts the page back where it was scrolled; with the consent form folded away, that old position
      // lands on step 3. So the move to step 2 is held and made after each of those re-renders, for a moment.
      if (!settled) scrollAfterRender = { id: 'setup-linkedin', until: Date.now() + 2500 };
      await ctx.refresh();
      if (!settled) document.getElementById('setup-linkedin')?.scrollIntoView?.({ block: 'start' });
    },
    { 'data-busy-label': 'Saving…' },
  );

  const summary = div('consent-summary', [
    div('consent-summary-row', [
      icon('check', 15),
      text(
        'span',
        '',
        `LinkedIn risk accepted${w.outreachRiskAckAt ? ` on ${new Date(w.outreachRiskAckAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}`,
      ),
    ]),
    div('consent-summary-row', [
      icon(w.usageReporting ? 'check' : 'lock', 15),
      text('span', '', w.usageReporting ? 'Anonymous install count: shared' : 'Anonymous install count: off (fully local)'),
    ]),
    div('consent-summary-row', [
      icon(w.consentAutoTick ? 'check' : 'person', 15),
      text(
        'span',
        '',
        w.consentAutoTick ? 'Terms boxes on application forms: ticked for you' : 'Terms boxes on application forms: you tick them',
      ),
    ]),
  ]);

  const permissionsCard = card('Privacy and permissions', {
    sub: showForm
      ? 'Read once, decide once. Only the LinkedIn risk is required; you can change the rest any time in Settings.'
      : 'Saved. Change these any time here or in Settings.',
    link: pill(settled ? 'Done' : 'Required', settled ? 'green' : 'amber'),
    body: showForm
      ? [
          el('section', { class: 'consent-section', 'aria-labelledby': 'consent-h-data' }, [
            el('h3', { class: 'consent-h', id: 'consent-h-data' }, ['How your data is handled']),
            div('consent-facts', [
              fact(
                'device',
                'Stays in this browser',
                'Your profile, CV, jobs, contacts and drafts are stored on this device. No Referral Scout server keeps them.',
              ),
              fact(
                'sparkle',
                'AI uses your own account',
                'When you use AI features, only the context needed goes to your own ChatGPT session, or to OpenAI if you add a key.',
              ),
              fact(
                'lock',
                'Never your passwords',
                'You sign in to LinkedIn and job sites yourself. Referral Scout never asks for, sees or stores a password.',
              ),
            ]),
          ]),
          el('section', { class: 'consent-section', 'aria-labelledby': 'consent-h-risk' }, [
            div('consent-h-row', [
              el('h3', { class: 'consent-h', id: 'consent-h-risk' }, ['The one thing to accept']),
              text('span', 'setup-step-kind kind-required', 'Required'),
            ]),
            riskBox,
          ]),
          el('section', { class: 'consent-section', 'aria-labelledby': 'consent-h-optional' }, [
            div('consent-h-row', [
              el('h3', { class: 'consent-h', id: 'consent-h-optional' }, ['Your choice']),
              text('span', 'setup-step-kind kind-optional', 'Optional · off by default'),
            ]),
            div('consent-toggles', [
              toggleRow(
                usageChoice,
                'Share an anonymous install count',
                'Sends one random install ID to the developer, nothing else: no name, profile, CV, jobs, contacts or messages. Chrome asks you to allow that one address.',
              ),
              toggleRow(
                autoTickChoice,
                'Tick terms boxes on application forms',
                'Lets autofill tick an employer’s required terms and privacy boxes. Those are declarations made in your name, so it is off unless you turn it on.',
              ),
            ]),
          ]),
          el('section', { class: 'consent-section', 'aria-labelledby': 'consent-h-access' }, [
            el('h3', { class: 'consent-h', id: 'consent-h-access' }, ['What Referral Scout can reach in your browser']),
            div('consent-access', [
              access('LinkedIn, ChatGPT and Gmail pages', 'Granted at install', 'now'),
              access('Other job sites (Naukri, Indeed…)', 'Asked one site at a time, below', 'later'),
              access('Employer application forms', 'Asked per site when you first autofill', 'later'),
            ]),
          ]),
          consentError,
          div('consent-footer', [
            save,
            settled
              ? button('Cancel', 'btn', () => {
                  editingConsent = false;
                  ctx.redraw();
                })
              : text('span', 'field-help', 'Nothing runs on LinkedIn until you accept.'),
          ]),
        ]
      : [
          summary,
          div('inline', [
            button('Review or change', 'btn', () => {
              editingConsent = true;
              consentDraft = {};
              ctx.redraw();
            }),
          ]),
        ],
  });
  permissionsCard.id = 'setup-consent';
  permissionsCard.classList.add('consent-card');

  const sitesCard = card('More job sites', {
    sub: 'Optional. Turn on the sites you use, sign in on each site as you normally do, and Referral Scout includes them in every search, merged with LinkedIn and with duplicates removed.',
    link: pill('Optional', 'grey'),
    body: [
      div('note site-promise', [
        icon('lock', 16),
        text(
          'p',
          '',
          'You sign in on the site itself; Referral Scout never sees your password. It only checks whether this browser is already signed in, and Chrome asks before it can open each site.',
        ),
      ]),
      jobSitesPanel({
        onChange: () => void ctx.refresh(),
        ...(ctx.view.campaign?.targetRoles[0]
          ? { sample: { term: ctx.view.campaign.targetRoles[0], location: ctx.view.campaign.location ?? '' } }
          : {}),
      }),
    ],
  });
  sitesCard.id = 'setup-sites';

  const next = card('After setup', {
    body: [
      div('next-flow', [
        div('', [
          icon('search', 18),
          text('div', 'rule-name', 'Find relevant jobs'),
          text('p', 'rule-note', 'Ranked against your profile.'),
        ]),
        div('', [icon('check', 18), text('div', 'rule-name', 'Shortlist'), text('p', 'rule-note', 'Keep the ones worth applying to.')]),
        div('', [
          icon('users', 18),
          text('div', 'rule-name', 'Ask for referrals'),
          text('p', 'rule-note', 'You approve each message before it is sent.'),
        ]),
      ]),
      text('p', 'field-help', 'No application is submitted and no message is sent without the approval required by your settings.'),
    ],
  });

  return div('stack onboarding-page', [
    div('onboarding-hero', [
      text(
        'p',
        'onboarding-intro',
        left
          ? `${left === 3 ? 'Three steps are' : left === 2 ? 'Two steps are' : 'One step is'} still needed before you can search. The optional ones can wait.`
          : 'Everything required is done. The optional steps make results better.',
      ),
      steps,
    ]),
    div('grid split-wide onboarding-columns', [
      div('stack', [permissionsCard, profileCard, cvCard, sitesCard, campaignCard]),
      div('stack onboarding-aside', [
        next,
        (() => {
          const more = el('details', { class: 'advanced-settings card' });
          more.append(el('summary', {}, ['ChatGPT and Gmail, optional']), div('stack', [chatCard]));
          return more;
        })(),
      ]),
    ]),
  ]);
}

/**
 * Switches changed on the privacy card but not yet saved. The workbench redraws itself every few seconds from stored
 * state; without this, a redraw between flipping a switch and pressing Save put the switch back to its stored value,
 * and Save then saved that.
 */
let consentDraft: { risk?: boolean; usage?: boolean; autoTick?: boolean } = {};

export const welcomeHeader = (): { title: string; sub: string } => ({
  title: 'Set up Referral Scout',
  sub: 'Your choices are saved as you go, so you can stop and come back.',
});
