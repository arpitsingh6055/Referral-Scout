import { pingUsage } from './usage';
import { suggestSpecializationsFromProfile } from '../shared/seeker';
import { z } from 'zod';
import {
  rememberMessage,
  draftConnectMessage,
  connectNowMessage,
  threadMessage,
  type NetworkContact,
  inConversation,
  networkRequest,
  defaultSettings,
  type NetworkState,
  DAY,
  introduction,
  renderNote,
  directMessage,
} from '../shared/network';
import { trustedExtension } from '../validators/security';
import { LINKEDIN_COMPLIANCE_NOTICE, LinkedInRestrictedError, isLinkedInUrl } from '../shared/linkedin-boundary';
import { referralMessage, referralAsk, referralNote } from '../shared/referral';
import { fitNote } from '../shared/network';
import { getNetwork, updateNetwork, pauseNetwork } from './network';
import { ensureDefaultCampaignFromNetwork, syncFromNetwork } from './bridge';
import { enqueueJobs } from './campaign';
import { processProfileWithChatGPT } from './workspace';
import { transition } from '../shared/state-machines/application-task';
import { all, remove } from '../storage/database';
import {
  prepareDossier,
  prepareInvitation,
  prepareIntroduction,
  clearAiJobs,
  recoverDossier,
  apiConfig,
  askApi,
  saveApiConfig,
} from './network-ai';
import { validatedDossier } from '../shared/dossier';
import { saveCvFile, CV_FILE_KEY } from './apply';
import { clearAllLocalData } from './reset';
import { activeCampaign, allTasks, changeCampaign, changeTask } from '../shared/persistence/campaign-store';
import { clearProgressTask } from '../shared/progress-store';

const authorization = z.object({ kind: z.literal('network.authorize'), id: z.uuid(), claim: z.boolean() });

function statusView(s: NetworkState): NetworkState {
  // Polls are metadata only. Exact CV/profile text is read by the background
  // when needed for a user-initiated AI job; never sent on each sidepanel poll.
  const suggestedSpecializations =
    s.profile || s.cv?.text
      ? suggestSpecializationsFromProfile({
          headline: s.profile?.headline ?? '',
          sections: s.profile?.sections,
          rawText: s.profile?.rawText ?? '',
          cvText: s.cv?.text,
        })
      : [];
  return {
    ...s,
    suggestedSpecializations,
    ...(s.profile
      ? {
          profile: (() => {
            const { sections: original, ...rest } = s.profile!;
            void original;
            return { ...rest, rawText: '' };
          })(),
        }
      : {}),
    ...(s.cv ? { cv: { ...s.cv, text: '', textVersion: 2, characterCount: s.cv.characterCount ?? s.cv.text.length } } : {}),
    contacts: s.contacts.map(p => {
      const { thread: kept, ...rest } = p;
      void kept;
      return { ...rest, rawText: '' };
    }),
  };
}
const snapshot = (p: NetworkContact): NonNullable<NetworkState['undo']>['people'][number] => ({
  url: p.url,
  state: p.state,
  reason: p.reason,
  ...(p.approved ? { approved: true } : {}),
  ...(p.auto ? { auto: true } : {}),
});
export function registerNetworkMessages(): void {
  chrome.runtime.onMessage.addListener((input: unknown, sender, respond) => {
    const auth = authorization.safeParse(input);
    if (auth.success) {
      respond({ allowed: false, error: LINKEDIN_COMPLIANCE_NOTICE });
      return false;
    }
    const referral = referralMessage.safeParse(input);
    if (referral.success) {
      respond({ ok: false, message: LINKEDIN_COMPLIANCE_NOTICE });
      return false;
    }
    const thread = threadMessage.safeParse(input);
    if (thread.success) {
      respond({ ours: false, restricted: true, error: LINKEDIN_COMPLIANCE_NOTICE });
      return false;
    }
    const remember = rememberMessage.safeParse(input);
    if (remember.success) {
      respond({ saved: null, error: LINKEDIN_COMPLIANCE_NOTICE });
      return false;
    }
    const draftConnect = draftConnectMessage.safeParse(input);
    if (draftConnect.success) {
      respond({ ok: false, error: LINKEDIN_COMPLIANCE_NOTICE });
      return false;
    }
    const connectNow = connectNowMessage.safeParse(input);
    if (connectNow.success) {
      respond({ ok: false, error: LINKEDIN_COMPLIANCE_NOTICE });
      return false;
    }
    if (!trustedExtension(sender, chrome.runtime.id)) return false;
    const parsed = networkRequest.safeParse(input);
    if (!parsed.success) {
      // Never go silent on the side panel: say which value was not accepted, in plain words.
      if (!input || typeof input !== 'object' || !('kind' in input) || input.kind !== 'network') return false;
      const issue = parsed.error.issues[0],
        field = String(issue?.path.at(-1) ?? '');
      const names: Record<string, string> = {
        paceMinutes: 'Seconds between sends (5 or more)',
        dailyInvites: 'Invitations per day',
        dailyMessages: 'Messages per day',
        weeklyInvites: 'Invitations per week',
        maxPending: 'Pending invitations limit',
        roles: 'Target roles (at least one, 2 letters or more)',
        noteTemplate: 'Invitation note (10 characters or more)',
        template: 'Follow-up message (10 characters or more)',
        target: 'Target role',
        from: 'Active hours',
        to: 'Active hours',
      };
      respond({ ok: false, error: `Not saved. Please check: ${names[field] ?? (field || 'one of the values')}.` });
      return false;
    }
    const req = parsed.data;
    void (async () => {
      if (req.action === 'status') return statusView(await getNetwork());
      if (req.action === 'ownerData') return getNetwork();
      if (req.action === 'export') {
        const state = await getNetwork();
        return {
          ...state,
          aiTaskMetadata: (await all('aiJobs')).filter(j => !state.profile?.url || j.owner === state.profile.url),
        };
      }
      if (req.action === 'diagnostics') {
        const state = statusView(await getNetwork());
        const jobs = (await all('aiJobs'))
          .filter(j => !state.profile?.url || j.owner === state.profile.url)
          .map(j => ({ stage: j.stage, updatedAt: j.updatedAt, tab: j.tab, error: j.error, id: j.id }));
        return { ...state, diagnostics: jobs };
      }
      if (req.action === 'selfTest') {
        throw new LinkedInRestrictedError('people-search-dom', LINKEDIN_COMPLIANCE_NOTICE);
      }
      if (req.action === 'pause') {
        await pauseNetwork();
        return statusView(await getNetwork());
      }
      const signal = new AbortController().signal;
      try {
        const current = await getNetwork();
        if (req.action === 'consent') {
          await updateNetwork(s => ({ ...s, usageConsent: true, usageConsentAt: Date.now() }));
          void pingUsage().catch(() => undefined);
        }
        if (req.action === 'revokeConsent')
          await updateNetwork(s => {
            const next = { ...s, usageConsent: false };
            delete next.usageConsentAt;
            return next;
          });
        if (req.action === 'import') {
          throw new LinkedInRestrictedError('profile-import-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        if (req.action === 'save') {
          if (/\{(?!firstName\}|target\})[^}]*\}/.test(req.template))
            throw new Error('Only {firstName} and {target} are supported in the optional manual template.');
          const settings = req.settings ?? {
            ...(current.settings ?? defaultSettings),
            roles: req.target
              .split(/[;,\n]+/)
              .map(x => x.trim())
              .filter(Boolean),
          };
          await updateNetwork(s => ({
            ...s,
            target: req.target,
            location: req.location,
            template: req.template,
            settings,
            nextDiscoveryAt: 0,
            targetSet: true,
            status: 'Settings saved.',
          }));
          // Keep the dashboard campaign aligned when outreach settings change in the side panel.
          const campaign = await activeCampaign().catch(() => undefined);
          if (campaign) {
            const nextRoles = settings.roles.length ? settings.roles : campaign.targetRoles;
            const nextBudget =
              typeof settings.weeklyInvites === 'number'
                ? Math.min(500, Math.max(0, settings.weeklyInvites))
                : campaign.referral.weeklyBudget;
            const changed =
              campaign.location !== req.location ||
              campaign.referral.weeklyBudget !== nextBudget ||
              JSON.stringify(campaign.targetRoles) !== JSON.stringify(nextRoles);
            if (changed) {
              await changeCampaign(campaign.id, c =>
                c
                  ? {
                      ...c,
                      targetRoles: nextRoles,
                      location: req.location,
                      referral: { ...c.referral, weeklyBudget: nextBudget },
                      updatedAt: Date.now(),
                    }
                  : c,
              );
            }
          }
        }
        if (req.action === 'saveCv') {
          if (current.active) throw new Error('Pause outreach before changing your CV.');
          await clearAiJobs();
          if (req.file) await saveCvFile({ name: req.name, type: req.type || 'application/pdf', data: req.file });
          await updateNetwork(s => ({
            ...s,
            cv: {
              name: req.name,
              type: req.type,
              text: req.text,
              textVersion: 2,
              savedAt: Date.now(),
              characterCount: req.text.length,
              ...(req.pages ? { pages: req.pages } : {}),
            },
            dossier: '',
            dossierSavedAt: 0,
            contacts: s.contacts.map(p => {
              if (p.messagedAt) return p;
              const { invitationNote: oldNote, ...rest } = p;
              void oldNote;
              return { ...rest, message: '' };
            }),
            status: `CV saved (${req.text.length.toLocaleString()} characters${req.file ? '' : ', text only'}). ${req.file ? 'The file is kept on this device for application forms.' : 'Upload the file again to use it in application forms.'}`,
          }));
          void (async () => {
            if (!(await apiConfig())) return;
            await processProfileWithChatGPT();
          })().catch(() => undefined);
        }
        if (req.action === 'deleteCv') {
          if (current.active) throw new Error('Pause outreach before deleting your CV.');
          await clearAiJobs();
          await clearProgressTask('cv_ai_review');
          await remove('meta', CV_FILE_KEY);
          await updateNetwork(s => ({ ...s, cv: null, dossier: '', dossierSavedAt: 0, status: 'CV deleted from this device.' }));
        }
        if (req.action === 'analyze') {
          if (current.active) throw new Error('Pause outreach before reprocessing the owner dossier.');
          await updateNetwork(s => ({ ...s, status: 'Opening visible ChatGPT and waiting for a verified dossier response…' }));
          try {
            const dossier = await prepareDossier(await getNetwork(), signal);
            await updateNetwork(s => ({
              ...s,
              dossier,
              dossierSavedAt: Date.now(),
              status: 'Validated dossier saved locally. Ready to find people.',
            }));
          } catch (error) {
            await updateNetwork(s => ({
              ...s,
              status: `ChatGPT processing needs attention: ${error instanceof Error ? error.message : String(error)}. Original source evidence remains saved.`,
            }));
            throw error;
          }
        }
        if (req.action === 'importDossier' || req.action === 'recoverAi') {
          if (current.active) throw new Error('Pause outreach before saving a dossier.');
          const dossier =
            req.action === 'importDossier' ? validatedDossier(req.text) : await recoverDossier(current.profile?.url ?? 'local-candidate');
          await updateNetwork(s => ({
            ...s,
            dossier,
            dossierSavedAt: Date.now(),
            status:
              req.action === 'importDossier'
                ? 'Pasted AI reply validated and saved as your dossier.'
                : 'Reply recovered from your AI conversation, validated and saved.',
          }));
        }
        if (req.action === 'resetAi') {
          if (current.active) throw new Error('Pause outreach before resetting ChatGPT tasks.');
          await clearAiJobs();
          await updateNetwork(s => ({ ...s, status: 'Stuck ChatGPT tasks cleared. You can process again.' }));
        }
        if (req.action === 'prepare') {
          const person = current.contacts.find(p => p.url === req.url);
          if (!person) throw new Error('That person is no longer on your list.');
          const forDraft: NetworkState = current.profile
            ? current
            : {
                ...current,
                profile: {
                  url: 'local-candidate',
                  name: 'Candidate',
                  headline: current.target || '',
                  location: current.location || '',
                  about: '',
                },
              };
          const message = person.acceptedAt
            ? await prepareIntroduction(forDraft, person, signal)
            : await prepareInvitation(forDraft, person, 200, signal);
          await updateNetwork(s => {
            const p = s.contacts.find(x => x.url === person.url);
            if (p)
              if (p.acceptedAt) p.message = message;
              else p.invitationNote = message;
            return { ...s, status: `Draft prepared for ${person.name}. Copy or send manually outside LinkedIn.` };
          });
        }
        if (req.action === 'start') {
          throw new LinkedInRestrictedError('connection-send-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        if (req.action === 'approve') {
          await updateNetwork(s => {
            const waiting = s.contacts.filter(
              p => p.state === 'review' && p.approvalKind && !p.approved && (req.url === '*' || p.url === req.url),
            );
            if (!waiting.length) throw new Error('There is no message waiting for approval here.');
            for (const p of waiting) {
              p.approved = true;
              p.reason = 'Approved for manual sending outside LinkedIn.';
            }
            s.status =
              waiting.length === 1
                ? `Approved draft for ${waiting[0]!.name}. Copy or send outside LinkedIn.`
                : `${waiting.length} drafts approved for manual sending outside LinkedIn.`;
            return s;
          });
        }
        if (req.action === 'unapprove')
          await updateNetwork(s => {
            const p = s.contacts.find(x => x.url === req.url);
            if (!p || p.state !== 'review' || !p.approved) throw new Error('This message has already gone out or is being sent right now.');
            delete p.approved;
            p.reason = 'Sending cancelled. It is waiting for your approval again.';
            return s;
          });
        if (req.action === 'removeContact') {
          await updateNetwork(s => ({ ...s, contacts: s.contacts.filter(p => p.url !== req.url) }));
        }
        if (req.action === 'updateSaved')
          await updateNetwork(s => {
            const item = s.saved?.find(x => x.url === req.url);
            if (!item) throw new Error('This saved item no longer exists.');
            if (req.status && req.status !== item.status) {
              item.status = req.status;
              item.statusAt = Date.now();
            }
            if (req.note !== undefined) item.note = req.note.trim();
            if (req.remindDays === null) delete item.remindAt;
            else if (req.remindDays !== undefined) {
              // "In 5 days" means the morning of that day, so it is waiting when the person starts work, not at the same minute.
              const due = new Date(Date.now() + req.remindDays * DAY);
              if (req.remindDays > 0) due.setHours(8, 0, 0, 0);
              item.remindAt = due.getTime();
            }
            return s;
          });
        if (req.action === 'editDraft' || req.action === 'templateDraft')
          await updateNetwork(s => {
            const p = s.contacts.find(x => x.url === req.url);
            if (!p || ['pending', 'messaged', 'requesting', 'messaging'].includes(p.state))
              throw new Error('This message can no longer be changed.');
            const senderName = s.profile?.name || 'Candidate';
            const forMessage = !!p.acceptedAt || !!p.direct;
            const job = p.referralJob ? s.referralJobs?.find(j => j.url === p.referralJob) : undefined;
            const text =
              req.action === 'editDraft'
                ? req.text
                : job
                  ? forMessage
                    ? referralAsk(job, p, senderName, !p.direct)
                    : fitNote(referralNote(job, p, senderName))
                  : p.direct
                    ? directMessage(s, p, senderName)
                    : forMessage
                      ? introduction(s, p, senderName)
                      : renderNote(s.settings ?? defaultSettings, s.target, p, senderName);
            if (!forMessage && text.length > 200)
              throw new Error(`Invitation note length is capped at 200 characters; this draft is ${text.length}.`);
            if (forMessage) p.message = text;
            else p.invitationNote = text;
            return s;
          });
        if (req.action === 'askReferral') {
          throw new LinkedInRestrictedError('referral-discovery-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        if (req.action === 'findJobs') {
          throw new LinkedInRestrictedError(
            'job-search-dom',
            'LinkedIn job scraping is restricted in v0.62.0. Use Multi-Portal Discovery in Jobs instead.',
          );
        }
        if (req.action === 'resume') {
          throw new LinkedInRestrictedError('connection-send-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        if (req.action === 'cancelJobSearch') {
          await updateNetwork(s => {
            delete s.jobSearch;
            s.status = 'Job search closed. Companies you already chose are kept.';
            return s;
          });
          await clearProgressTask('job_search');
        }
        if (req.action === 'pickJobs') {
          throw new LinkedInRestrictedError('referral-discovery-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        if (req.action === 'referralDecision') {
          throw new LinkedInRestrictedError('referral-discovery-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        if (req.action === 'removeReferralJob')
          await updateNetwork(s => {
            s.referralJobs = (s.referralJobs ?? []).filter(j => j.url !== req.url);
            // People only listed for this job go with it; anyone already queued or contacted stays on the People list.
            s.contacts = s.contacts.filter(p => !(p.referralJob === req.url && p.state === 'found'));
            for (const p of s.contacts)
              if (
                p.referralJob === req.url &&
                !p.requestedAt &&
                !p.messagedAt &&
                ['shortlisted', 'connected', 'review'].includes(p.state)
              ) {
                p.state = 'skipped';
                p.reason = 'The job was removed from Referrals.';
                delete p.approved;
              }
            return s;
          });
        if (req.action === 'forget') await updateNetwork(s => ({ ...s, saved: (s.saved ?? []).filter(x => x.url !== req.url) }));
        if (req.action === 'outcome')
          await updateNetwork(s => {
            const p = s.contacts.find(p => p.url === req.url);
            if (!p) throw new Error('That person is no longer on your list.');
            if (req.outcome) {
              p.outcome = req.outcome;
              p.outcomeAt = Date.now();
              inConversation(p); // marked by you: they no longer need attention and nothing automatic follows
            } else {
              delete p.outcome;
              delete p.outcomeAt;
            }
            s.status =
              req.outcome === 'referred'
                ? `${p.name} agreed to refer you. Apply through their referral, then mark the job as applied.`
                : req.outcome === 'replied'
                  ? `Marked: ${p.name} replied.`
                  : req.outcome === 'declined'
                    ? `Marked: ${p.name} cannot help this time.`
                    : `Cleared the mark on ${p.name}.`;
            return s;
          });
        if (req.action === 'jobApplied')
          await updateNetwork(s => {
            const j = (s.referralJobs ?? []).find(j => j.url === req.url);
            if (!j) throw new Error('That job is no longer on your list.');
            if (req.applied) j.applied = Date.now();
            else delete j.applied;
            s.status = req.applied
              ? `Marked as applied: ${j.title} at ${j.company}.`
              : `${j.title} at ${j.company} is no longer marked as applied.`;
            return s;
          });
        if (req.action === 'saveApi') {
          await saveApiConfig({ key: req.key, model: req.model });
          await updateNetwork(s => ({
            ...s,
            api: { model: req.model, ending: req.key.slice(-4) },
            status: `API key saved. ChatGPT questions now go to the OpenAI API (${req.model}); no ChatGPT page is opened.`,
          }));
        }
        if (req.action === 'checkNow') {
          throw new LinkedInRestrictedError('connection-send-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        // Stop searching for jobs here and choose from what has been found so far.
        if (req.action === 'finishJobSearch') {
          await updateNetwork(s => {
            if (s.jobSearch?.status !== 'finding') throw new Error('No job search is running.');
            if (!s.jobSearch.found.length) throw new Error('Nothing has been found yet. Wait for the first results, or stop the search.');
            s.jobSearch.cursor = Number.MAX_SAFE_INTEGER;
            // Stopping the title searches still ranks what was found; pressing it again during ranking stops the ranking.
            if (s.jobSearch.ranking) s.jobSearch.rankStop = true;
            s.status = s.jobSearch.ranking
              ? 'Stopping the ranking. The list is shown with what was ranked so far…'
              : 'Stopping the search and preparing the list from what was found…';
            return s;
          });
          await clearProgressTask('job_search');
        }
        // Stop looking for more people everywhere; keep records already found without starting outreach.
        if (req.action === 'finishScans')
          await updateNetwork(s => {
            const open = (s.referralJobs ?? []).filter(j => j.finishedAt === undefined);
            if (!open.length) throw new Error('No company is being searched.');
            for (const j of open) {
              j.finishedAt = Date.now();
              delete j.waiting;
            }
            s.status = `Stopped searches at ${open.length} ${open.length === 1 ? 'company' : 'companies'}. Existing records preserved.`;
            return s;
          });
        // One company: stop searching it and keep any people already saved.
        if (req.action === 'skipCompany')
          await updateNetwork(s => {
            const j = (s.referralJobs ?? []).find(j => j.url === req.url);
            if (!j || j.finishedAt !== undefined) throw new Error('That company is not being searched.');
            j.finishedAt = Date.now();
            delete j.waiting;
            s.status = `${j.company}: search stopped. Saved records are kept.`;
            return s;
          });
        // One company: nobody else there is contacted. People already asked stay as they are.
        if (req.action === 'stopCompany')
          await updateNetwork(s => {
            const j = (s.referralJobs ?? []).find(j => j.url === req.url);
            if (!j) throw new Error('That job is no longer on your list.');
            const before = {
              url: j.url,
              ...(j.finishedAt !== undefined ? { finishedAt: j.finishedAt } : {}),
              ...(j.waiting ? { waiting: true } : {}),
            };
            const people = s.contacts.filter(p => p.referralJob === j.url && ['shortlisted', 'review'].includes(p.state)).map(snapshot);
            s.undo = { label: `Stopped asking at ${j.company}`, at: Date.now(), people, jobs: [before] };
            if (j.finishedAt === undefined) j.finishedAt = Date.now();
            delete j.waiting;
            let held = 0;
            for (const p of s.contacts)
              if (p.referralJob === j.url && ['shortlisted', 'review'].includes(p.state)) {
                p.state = 'found';
                delete p.approved;
                delete p.auto;
                held++;
              }
            s.status = `${j.company}: stopped. ${held} ${held === 1 ? 'person was' : 'people were'} taken out of the queue; anyone already asked is unchanged.`;
            return s;
          });
        if (req.action === 'undo')
          await updateNetwork(s => {
            const u = s.undo;
            if (!u || Date.now() - u.at > 10 * 60000) throw new Error('There is nothing to undo any more.');
            for (const was of u.people) {
              const p = s.contacts.find(x => x.url === was.url);
              if (!p || !['found', 'skipped'].includes(p.state)) continue; // someone already contacted since is left alone
              p.state = was.state;
              p.reason = was.reason;
              if (was.approved) p.approved = true;
              if (was.auto) p.auto = true;
            }
            for (const was of u.jobs) {
              const j = (s.referralJobs ?? []).find(x => x.url === was.url);
              if (!j) continue;
              if (was.finishedAt === undefined) delete j.finishedAt;
              if (was.waiting) j.waiting = true;
            }
            s.status = `Undone: ${u.label.charAt(0).toLowerCase()}${u.label.slice(1)}.`;
            delete s.undo;
            return s;
          });
        if (req.action === 'followNow') {
          throw new LinkedInRestrictedError('connection-send-dom', LINKEDIN_COMPLIANCE_NOTICE);
        }
        // "Try again" on someone under Needs you: back into the queue, at the step they had reached.
        if (req.action === 'retry')
          await updateNetwork(s => {
            const p = s.contacts.find(x => x.url === req.url);
            if (!p || p.state !== 'attention') throw new Error('That person does not need attention any more.');
            p.state = p.acceptedAt ? 'connected' : 'shortlisted';
            p.failures = 0;
            delete p.retryAfter;
            delete p.lastError;
            delete p.followOnly;
            p.reason = 'Trying again.';
            s.status = `${p.name} is back in the queue.`;
            return s;
          });
        if (req.action === 'skipAttention')
          await updateNetwork(s => {
            let n = 0;
            s.undo = {
              label: 'Skipped everyone who needed attention',
              at: Date.now(),
              people: s.contacts.filter(p => p.state === 'attention').map(snapshot),
              jobs: [],
            };
            for (const p of s.contacts)
              if (p.state === 'attention') {
                p.state = 'skipped';
                p.reason = `Skipped by you. Earlier: ${p.reason}`.slice(0, 300);
                n++;
              }
            s.status = `${n} ${n === 1 ? 'person' : 'people'} skipped. Nothing more is sent to them.`;
            return s;
          });
        // Sending only: searches carry on and the queue is kept. "Pause everything" is the full stop.
        if (req.action === 'stopSending')
          await updateNetwork(s => {
            if (s.active) {
              s.active = false;
              s.revision++;
            }
            s.status = 'Reaching out is stopped. The queue is kept; searches carry on.';
            return s;
          });
        if (req.action === 'clearApi') {
          await saveApiConfig(null);
          await updateNetwork(s => {
            delete s.api;
            s.status = 'API key removed from this device. The ChatGPT website is used again.';
            return s;
          });
        }
        if (req.action === 'testApi') {
          const api = await apiConfig();
          if (!api) throw new Error('Save an API key and a model name first.');
          await askApi('Reply with the single word OK.', signal, api);
          await updateNetwork(s => ({ ...s, status: `The API key works with ${api.model}.` }));
        }
        if (req.action === 'skip')
          await updateNetwork(s => {
            const p = s.contacts.find(p => p.url === req.url);
            if (p) {
              p.state = 'skipped';
              p.reason = 'Skipped. No future action is scheduled.';
            }
            return s;
          });
        if (req.action === 'clear') {
          await clearAllLocalData();
        }
        if (req.action === 'dismissRunSummary')
          await updateNetwork(s => {
            if (s.lastRun) s.lastRun = { ...s.lastRun, dismissedAt: Date.now() };
            return s;
          });
        if (req.action === 'setStrategyOrder') {
          await updateNetwork(s => ({
            ...s,
            strategyOrder: req.order,
          }));
          const camp = await activeCampaign().catch(() => undefined);
          if (camp) {
            await changeCampaign(camp.id, c =>
              c ? { ...c, updatedAt: Date.now(), application: { ...c.application, strategyOrder: req.order } } : c,
            ).catch(() => undefined);
          }
        }
        if (req.action === 'queueJobsForApply') {
          const nonLinkedIn = req.urls.filter(u => !isLinkedInUrl(u));
          if (!nonLinkedIn.length) {
            throw new LinkedInRestrictedError('job-search-dom', LINKEDIN_COMPLIANCE_NOTICE);
          }
          await syncFromNetwork().catch(() => undefined);
          const camp = await ensureDefaultCampaignFromNetwork().catch(() => null);
          const net = await getNetwork().catch(() => null);
          if (camp) {
            const candidates = nonLinkedIn.map(url => {
              const refJob = (net?.referralJobs ?? []).find(r => r.url === url);
              const foundJob = net?.jobSearch?.found?.find(f => f.url === url);
              return {
                jobId: foundJob?.id ?? url,
                url,
                company: refJob?.company ?? foundJob?.company ?? 'Company',
                title: refJob?.title ?? foundJob?.title ?? 'Job application',
                location: refJob?.location ?? foundJob?.location ?? '',
                fit: foundJob?.fit ?? 75,
                route: 'unknown' as const,
                source: 'Job Discovery',
              };
            });
            await enqueueJobs(camp.id, candidates).catch(() => undefined);
          }
          await updateNetwork(s => ({
            ...s,
            applyQueue: [],
            status: `${nonLinkedIn.length} ${nonLinkedIn.length === 1 ? 'job' : 'jobs'} added to the application queue.`,
          }));
        }
        if (req.action === 'dequeueJobForApply') {
          const tasks = await allTasks().catch(() => []);
          for (const t of tasks) {
            if (t.url === req.url && (t.state === 'queued' || t.state === 'needs-you')) {
              await changeTask(t.id, old => (old ? transition(old, { to: 'skipped', reason: 'Removed from queue by you.' }) : old)).catch(
                () => undefined,
              );
            }
          }
          await updateNetwork(s => ({
            ...s,
            applyQueue: (s.applyQueue ?? []).filter(u => u !== req.url),
          }));
        }
        return statusView(await getNetwork());
      } catch (err) {
        throw err;
      }
    })()
      .then(data => respond({ ok: true, data }))
      .catch((error: unknown) => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  });
}
