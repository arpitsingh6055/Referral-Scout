import type { ReferralJob } from '../shared/referral';
import { pingUsage } from './usage';
import { suggestSpecializationsFromProfile } from '../shared/seeker';
import { sameJob } from '../shared/jobsearch';
import { undecidedFound } from '../shared/journey';
import { extractJson } from '../parsers/json';
import { replyPrompt } from '../shared/referral';
import { validateOutboundMessage } from '../shared/outreach-validator';
import { firstNameOf } from '../shared/outreach-voice';
import { PLATFORM_LIMITS, buildRaceContext } from '../shared/race';
import type { ApplyProfile } from '../shared/apply';
import { read as readState } from '../storage/state';
import { appendOutreachWhy, anonymizeRecipientKey } from './outreach-ledger';
import { z } from 'zod';
import {
  feedContextMessage,
  rememberMessage,
  draftConnectMessage,
  connectNowMessage,
  threadMessage,
  contactForThread,
  type NetworkContact,
  inConversation,
  TEMPLATE_PLACEHOLDERS,
  unsupportedPlaceholders,
  wroteYourself,
  historyLine,
  type SavedItem,
  networkRequest,
  networkProfileSchema,
  profileUrl,
  suggestedTarget,
  defaultSettings,
  type NetworkState,
  DAY,
  introduction,
  renderNote,
  directMessage,
  unfinished,
} from '../shared/network';
import { trustedExtension, trustedSite } from '../validators/security';
import { referralMessage, referralAsk, referralNote, humanizeJobTitle, humanizeCompanyName } from '../shared/referral';
import { companyMatches, companyOf } from '../shared/targeting';
import { analyzeThreadState, fallbackReply, jobIdOf, type MatchedCompanyJob } from '../shared/reply-copilot';
import { fitNote, pickable } from '../shared/network';
import { getNetwork, updateNetwork, pauseNetwork, networkTick, queueBest, queueReferral, cutJobSearchStep } from './network';
import { ensureDefaultCampaignFromNetwork, importContacts, syncFromNetwork } from './bridge';
import type { FeedUserContext } from '../parsers/hiring-post';
import { enqueueJobs } from './campaign';
import { processProfileWithChatGPT } from './workspace';
import { transition } from '../shared/state-machines/application-task';
import { networkCommand, networkTab, showHeldTab, releaseTab } from './network-browser';
import { acquire, release, renew } from './lease';
import { all, remove } from '../storage/database';
import { prepareDossier, prepareInvitation, prepareIntroduction } from './network-ai';
import { aiService, apiConfig, askAi, askApi, clearAiJobs, recoverDossier, saveApiConfig } from './ai';
import { AI_SITES } from '../shared/ai-sites';
import { validatedDossier, dossierUsable } from '../shared/dossier';
import { saveCvFile, CV_FILE_KEY, PROFILE_KEY } from './apply';
import { clearAllLocalData } from './reset';
import { activeCampaign, allTasks, changeCampaign, changeTask, getProfile } from '../shared/persistence/campaign-store';
import { clearProgressTask, publishProgressTask } from '../shared/progress-store';
import { LINKEDIN, markInteraction } from './job-memory';

const authorization = z.object({ kind: z.literal('network.authorize'), id: z.uuid(), claim: z.boolean() });

/** Progress is sent to open extension pages; the background operation remains authoritative. */
/** Contacts the picked people at one job, sets everyone else there aside, and closes its pick list. */
function applyPicks(s: NetworkState, j: ReferralJob, picks: string[]): number {
  const picked = new Set(picks);
  let n = 0;
  for (const p of s.contacts) {
    if (p.referralJob !== j.url || !pickable(p)) continue;
    delete p.recommended;
    if (picked.has(p.url)) {
      p.state = p.direct ? 'connected' : 'shortlisted';
      p.auto = true;
      p.reason = `${p.reason.replace(/\s*Picked by you\.$/, '').replace(/([^.])$/, '$1.')} Picked by you.`;
      n++;
    } else {
      p.state = 'found';
      delete p.auto;
    }
  }
  delete j.picking;
  return n;
}

function reportImportProgress(message: string, percent = 30, etaSeconds = 12): void {
  try {
    void chrome.runtime.sendMessage({ kind: 'ui.progress', scope: 'network-import', message }).catch(() => undefined);
  } catch {
    // No dashboard is open. The import still runs and its final result is returned to the caller.
  }
  void publishProgressTask({
    id: 'linkedin_import',
    status: 'running',
    percent,
    label: message,
    detail: 'Reading LinkedIn profile in background tab',
    ctaLabel: 'Open Profile',
    targetRoute: 'profile',
    targetSelector: '[data-hud-target="linkedin"]',
    etaSeconds,
  });
}
async function importProfile(): Promise<void> {
  const signal = new AbortController().signal;
  reportImportProgress('Opening your own LinkedIn profile in Referral Scout’s work tab…', 25, 16);
  // linkedin.com/in/me/ always redirects to the signed-in person's own profile, so no menu has to be opened or guessed.
  const tab = await networkTab('https://www.linkedin.com/in/me/', signal);
  reportImportProgress('Checking which LinkedIn account is signed in…', 45, 12);
  const { url: identity } = z
    .object({ url: z.string().refine(v => profileUrl(v) === v) })
    .parse(await networkCommand(tab, { action: 'identity' }, signal));
  const current = await getNetwork();
  if (current.profile && current.profile.url !== identity && (current.cv || current.contacts.length || current.dossier))
    throw new Error(
      'Different LinkedIn account detected. Export or clear this account’s saved outreach before switching; CVs are owner-scoped.',
    );
  reportImportProgress('Reading your LinkedIn profile details…', 72, 6);
  const profile = networkProfileSchema.parse(await networkCommand(tab, { action: 'profile', url: identity }, signal));
  reportImportProgress('Saving the verified profile on this device…', 92, 2);
  await updateNetwork(s => ({
    ...s,
    profile,
    profileCapturedAt: Date.now(),
    ownerVerifiedAt: Date.now(),
    dossier: '',
    dossierSavedAt: 0,
    reviewDraft: '',
    contacts: s.contacts.map(p => {
      if (p.messagedAt) return p;
      const { invitationNote: oldNote, ...rest } = p;
      void oldNote;
      return { ...rest, message: '' };
    }),
    target: s.profile ? s.target : suggestedTarget(profile.headline, profile.rawText ?? ''),
    location: s.profile ? s.location : profile.location.split(',').pop()?.trim() || 'India',
    status: 'Your LinkedIn profile is saved. Next: say what you are looking for.',
  }));
}
export function statusView(s: NetworkState): NetworkState {
  // Polls are metadata only. Exact CV/profile text is read by the background
  // when needed for a user-initiated ChatGPT job; never sent on each sidepanel poll.
  // Only the qualification ids read from that text go to the panel, to pre-tick its checklist.
  const suggestedSpecializations = s.profile
    ? suggestSpecializationsFromProfile({
        headline: s.profile.headline,
        sections: s.profile.sections,
        rawText: s.profile.rawText,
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
      /*
       * A send LinkedIn routes to /messaging/compose/ finishes on the composer page, which is not a profile URL.
       * It is admitted only for a message intent, only in the very tab the engine itself navigated, and still
       * subject to every other condition below: matching intent id, the 120-second window and the single claim.
       */
      const composerPage = /^https:\/\/www\.linkedin\.com\/messaging\/(compose|thread)\//.test(sender.url ?? '');
      if (!trustedSite(sender, chrome.runtime.id) || (!profileUrl(sender.url ?? '') && !composerPage)) {
        respond({ allowed: false });
        return false;
      }
      void (async () => {
        let allowed = false;
        await updateNetwork(s => {
          const i = s.intent;
          const senderProfile = profileUrl(sender.url ?? '');
          allowed =
            !!i &&
            (i.manual ? true : s.active && i.revision === s.revision) &&
            i.id === auth.data.id &&
            i.tabId === sender.tab?.id &&
            (i.url === senderProfile || profileUrl(i.url) === senderProfile || (composerPage && i.kind === 'message')) &&
            Date.now() - i.at < 120000 &&
            (auth.data.claim ? !i.claimed : i.claimed);
          if (allowed && i && auth.data.claim) i.claimed = true;
          return s;
        });
        return allowed;
      })()
        .then(allowed => respond({ allowed }))
        .catch(() => respond({ allowed: false }));
      return true;
    }
    const referral = referralMessage.safeParse(input);
    if (referral.success) {
      // Sent by the two referral buttons on a LinkedIn job page.
      if (!trustedSite(sender, chrome.runtime.id)) {
        respond({ ok: false });
        return false;
      }
      if (sender.tab?.id !== undefined) void chrome.sidePanel?.open?.({ tabId: sender.tab.id }).catch(() => undefined); // show progress where the person can see it
      const { mode, job } = referral.data;
      void (async () => queueReferral(job, mode))()
        .then(respond)
        .catch(() => respond({ ok: false, message: 'Something went wrong. Open Referral Scout for details.' }));
      return true;
    }
    const thread = threadMessage.safeParse(input);
    if (thread.success) {
      // Sent from an open LinkedIn conversation. Contacts on the Referral Scout list get synced; any other open
      // LinkedIn conversation can still use on-demand reply drafting without saving or tracking the stranger.
      if (!trustedSite(sender, chrome.runtime.id)) {
        respond({ ours: false });
        return false;
      }
      const { action, id, name, messages, url, headline, goal, userContext, includeCv, tweak, useFallback } = thread.data;
      void (async () => {
        const state = await getNetwork(),
          person = contactForThread(state.contacts, id, name, url ? (profileUrl(url) ?? undefined) : undefined);
        if (person) {
          const changed =
            (['attention', 'connected', 'review'].includes(person.state) &&
              (messages.some(m => !m.mine) || wroteYourself(messages, person.invitationNote))) ||
            (!!id && person.messagingId !== id) ||
            JSON.stringify(person.thread ?? []) !== JSON.stringify(messages);
          if (changed)
            await updateNetwork(s => {
              const p = s.contacts.find(x => x.url === person.url);
              if (!p) return s;
              if (id) p.messagingId = id;
              p.thread = messages;
              // A message from them is a reply, whether or not it has been read or answered.
              if (!p.outcome && messages.some(m => !m.mine)) {
                p.outcome = 'replied';
                p.outcomeAt = Date.now();
              }
              // They answered, or you wrote to them yourself: the extension stops sending and stops asking for attention.
              if (messages.some(m => !m.mine) || wroteYourself(messages, p.invitationNote)) inConversation(p);
              return s;
            });
        }
        const directJob = person ? (state.referralJobs ?? []).find(j => j.url === person.referralJob) : undefined,
          settings = state.settings;
        const effectiveHeadline = person?.headline || headline || '';
        const inferredCompany = person?.companyName || companyOf(effectiveHeadline) || directJob?.company || '';
        const matchedJobs: MatchedCompanyJob[] = [];
        const seenJobUrls = new Set<string>();
        const pushMatch = (item: { title: string; company: string; url: string; fitNote?: string | undefined }) => {
          if (!item.url || seenJobUrls.has(item.url)) return;
          seenJobUrls.add(item.url);
          const jid = jobIdOf(item.url);
          matchedJobs.push({
            title: humanizeJobTitle(item.title),
            company: humanizeCompanyName(item.company),
            url: item.url,
            ...(jid ? { id: jid } : {}),
            ...(item.fitNote ? { fitNote: item.fitNote } : {}),
          });
        };
        if (directJob) pushMatch(directJob);
        if (inferredCompany) {
          for (const j of state.referralJobs ?? []) {
            if (companyMatches(j.company, inferredCompany)) pushMatch(j);
          }
          for (const j of state.jobSearch?.found ?? []) {
            if (companyMatches(j.company, inferredCompany)) pushMatch({ title: j.title, company: j.company, url: j.url, fitNote: j.why });
          }
          for (const item of state.saved ?? []) {
            if (item.type === 'job' && item.company && companyMatches(item.company, inferredCompany)) {
              pushMatch({ title: item.title, company: item.company, url: item.url });
            }
          }
        }
        const topMatched = matchedJobs.slice(0, 3);

        let dossierHighlights: string | undefined;
        let topStrength = '';
        if (dossierUsable(state) && state.dossier) {
          try {
            const d = JSON.parse(state.dossier) as Record<string, unknown>;
            const list = (k: string, max = 8) =>
              Array.isArray(d[k])
                ? d[k]
                    .slice(0, max)
                    .map((x: unknown) =>
                      typeof x === 'string'
                        ? x
                        : x && typeof x === 'object' && 'detail' in x
                          ? String((x as { detail: unknown }).detail)
                          : '',
                    )
                    .filter(Boolean)
                : [];
            const strengths = list('targetRoleStrengths', 8);
            const experience = list('experience', 8);
            topStrength = (strengths[0] || experience[0] || '').slice(0, 64);
            const achievements = list('achievements', 6);
            const certifications = list('certifications', 6);
            const otherFacts = list('otherFacts', 10);
            dossierHighlights = JSON.stringify({
              summary: typeof d.summary === 'string' ? d.summary.slice(0, 800) : '',
              strengths,
              experience,
              ...(achievements.length ? { achievements } : {}),
              education: list('education', 4),
              projects: list('projects', 6),
              ...(certifications.length ? { certifications } : {}),
              skills: list('skills', 16),
              ...(otherFacts.length ? { otherFacts } : {}),
            }).slice(0, PLATFORM_LIMITS.dossierContextChars);
          } catch {
            dossierHighlights = state.dossier.slice(0, PLATFORM_LIMITS.dossierContextChars);
          }
        }

        const lastTouchAt = person ? person.messagedAt || person.requestedAt || 0 : 0;
        const lastContactedDaysAgo = lastTouchAt > 0 ? Math.max(0, Math.floor((Date.now() - lastTouchAt) / DAY)) : undefined;
        const analysis = analyzeThreadState(messages, {
          hasMatchedJob: topMatched.length > 0,
          lastContactedDaysAgo,
          category: person?.category,
          headline: effectiveHeadline,
        });
        const first = (person?.name ?? name).split(/\s+/)[0] ?? name;
        const contextChips: string[] = [];
        if (topMatched[0]) {
          contextChips.push(`Mention ${topMatched[0].title} at ${topMatched[0].company}`);
          if (topMatched[0].id && !analysis.jobLinkSharedInChat) {
            contextChips.push(`Include Job ID ${topMatched[0].id} & link`);
          }
        }
        if (topStrength) {
          contextChips.push(`Highlight: ${topStrength}`);
        }

        // What the conversation page shows about this person: Referral Scout history (if tracked) + live CV/headline/job context.
        if (action === 'sync') {
          if (!person) {
            return {
              ours: false,
              canDraft: true,
              info: {
                first,
                job: null,
                history: '',
                headline: effectiveHeadline,
                hasCv: !!state.cv,
                cvSharedInThread: analysis.cvSharedInChat,
                matchedJobs: topMatched,
                contextChips,
                analysis,
              },
            };
          }
          return {
            ours: true,
            canDraft: true,
            info: {
              first,
              job: directJob ? { title: directJob.title, company: directJob.company, url: directJob.url } : null,
              history: historyLine({
                ...person,
                ...(messages.some(m => !m.mine) && !person.outcome ? { outcome: 'replied' as const } : {}),
              }),
              headline: effectiveHeadline,
              hasCv: !!state.cv,
              cvSharedInThread: analysis.cvSharedInChat,
              matchedJobs: topMatched,
              contextChips,
              analysis,
            },
          };
        }

        if (useFallback) {
          const text = fallbackReply({
            firstName: first,
            company: inferredCompany || undefined,
            intent: goal || analysis.recommendedIntent || 'Ask for Referral',
            job: topMatched[0],
            cvSharedInChat: analysis.cvSharedInChat,
            includeCv: includeCv ?? !analysis.cvSharedInChat,
            tweak,
          });
          return { ok: true, text };
        }

        const me = state.profile?.name ?? 'the sender';
        const profileHeadline =
          state.profile?.headline && !/^verify\b|verification/i.test(state.profile.headline) ? state.profile.headline : '';
        const cvPrimary = state.cv?.text?.trim() ?? '';
        const profileSecondary = state.profile?.about?.trim() ?? '';
        const [candidateProfile, applyProfile] = await Promise.all([
          getProfile().catch(() => null),
          readState<ApplyProfile>(PROFILE_KEY).catch(() => null),
        ]);
        const applicantDetails: Record<string, string> = {};
        if (candidateProfile) {
          const locParts = [candidateProfile.identity?.city, candidateProfile.identity?.state, candidateProfile.identity?.country].filter(
            Boolean,
          );
          if (locParts.length) applicantDetails.currentLocation = locParts.join(', ');
          if (candidateProfile.preferences?.locations?.length) {
            applicantDetails.preferredLocations = candidateProfile.preferences.locations.join(', ');
          }
          if (candidateProfile.preferences?.workModes?.length) {
            applicantDetails.workModes = candidateProfile.preferences.workModes.join(', ');
          }
          if (candidateProfile.preferences?.employmentTypes?.length) {
            applicantDetails.employmentTypes = candidateProfile.preferences.employmentTypes.join(', ');
          }
          if (candidateProfile.preferences?.expectedCompensation) {
            applicantDetails.expectedCompensation = candidateProfile.preferences.expectedCompensation;
          }
          if (candidateProfile.preferences?.willingToRelocate !== undefined) {
            applicantDetails.willingToRelocate = candidateProfile.preferences.willingToRelocate ? 'Yes' : 'No';
          }
          if (candidateProfile.eligibility?.authorisedIn?.length) {
            applicantDetails.authorisedIn = candidateProfile.eligibility.authorisedIn.join(', ');
          }
          if (candidateProfile.eligibility?.needsSponsorship !== undefined) {
            applicantDetails.needsSponsorship = candidateProfile.eligibility.needsSponsorship ? 'Yes' : 'No';
          }
          if (candidateProfile.eligibility?.notes) {
            applicantDetails.eligibilityNotes = candidateProfile.eligibility.notes.slice(0, 400);
          }
        }
        if (applyProfile?.details) {
          const d = applyProfile.details;
          if (d.noticePeriod) applicantDetails.noticePeriod = d.noticePeriod;
          if (d.startDate) applicantDetails.startDate = d.startDate;
          if (d.expectedCtc && !applicantDetails.expectedCompensation) applicantDetails.expectedCompensation = d.expectedCtc;
          if (d.workAuthorization && !applicantDetails.authorisedIn) applicantDetails.workAuthorization = d.workAuthorization;
          if (d.relocate && !applicantDetails.willingToRelocate) applicantDetails.willingToRelocate = d.relocate;
          if (!applicantDetails.currentLocation && d.city) {
            applicantDetails.currentLocation = [d.city, d.state, d.country].filter(Boolean).join(', ');
          }
        }
        const primaryBody = cvPrimary
          ? [
              cvPrimary.slice(0, PLATFORM_LIMITS.cvContextChars),
              ...(profileSecondary && profileSecondary !== cvPrimary
                ? [`Profile summary (secondary if CV differs): ${profileSecondary.slice(0, 2000)}`]
                : []),
            ].join('\n\n')
          : profileSecondary.slice(0, PLATFORM_LIMITS.profileContextChars);
        const aboutText = [profileHeadline, primaryBody].filter(Boolean).join('\n');

        const race = buildRaceContext({
          person: {
            name: person?.name ?? name,
            headline: effectiveHeadline,
            ...(inferredCompany ? { companyName: inferredCompany } : {}),
            ...(person?.category ? { category: person.category } : {}),
          },
          messages,
          analysis,
          explicitGoal: goal,
          userContext,
          tweak,
          hasMatchedJob: topMatched.length > 0,
          lastContactedDaysAgo,
        });
        const useThinking = race.execution.length.recommendedThinking;

        const prompt = replyPrompt({
          me,
          about: aboutText,
          ...(profileHeadline ? { headline: profileHeadline } : {}),
          ...(dossierHighlights ? { dossier: dossierHighlights } : {}),
          ...(Object.keys(applicantDetails).length ? { applicantDetails } : {}),
          roles: settings?.roles?.length ? settings.roles : state.target ? [state.target] : [],
          hasCv: !!state.cv,
          ...(state.cv?.name ? { cvName: state.cv.name } : {}),
          cvSharedInThread: analysis.cvSharedInChat,
          ...(includeCv !== undefined ? { includeCv } : {}),
          isTrackedContact: !!person,
          ...(goal ? { userGoal: goal } : {}),
          ...(userContext ? { userContext } : {}),
          ...(tweak ? { tweak } : {}),
          person: {
            name: person?.name ?? name,
            headline: effectiveHeadline,
            ...(inferredCompany ? { companyName: inferredCompany } : {}),
            ...(person?.category ? { category: person.category } : {}),
            ...(person?.reason ? { reason: person.reason } : {}),
            ...(person?.invitationNote ? { invitationNote: person.invitationNote } : {}),
          },
          job: directJob
            ? {
                title: directJob.title,
                company: directJob.company,
                url: directJob.url,
                ...(directJob.fitNote ? { fitNote: directJob.fitNote } : {}),
              }
            : undefined,
          ...(topMatched.length ? { matchedJobs: topMatched } : {}),
          ...(lastContactedDaysAgo !== undefined ? { lastContactedDaysAgo } : {}),
          messages,
        });
        const raw = await askAi(prompt, new AbortController().signal, 'LEGACY', state.profile?.url ?? '', '', {
          startMs: 60_000,
          totalMs: useThinking ? 180_000 : 120_000,
          thinking: useThinking,
          priority: thread.data.priority ?? 'interactive',
        });
        let answer: unknown;
        try {
          answer = extractJson(raw);
        } catch {
          answer = raw; // ChatGPT sometimes answers in plain prose instead of JSON
        }
        // ChatGPT does not always use the exact key we asked for; accept the text under any common key, or a bare string.
        const pickReply = (a: unknown): string => {
          if (typeof a === 'string') return a;
          if (a && typeof a === 'object')
            for (const k of ['reply', 'text', 'message', 'response', 'content', 'draft']) {
              const v = (a as Record<string, unknown>)[k];
              if (typeof v === 'string') return v;
            }
          return '';
        };
        const pickStrategy = (a: unknown): string | undefined => {
          if (a && typeof a === 'object') {
            const s = (a as Record<string, unknown>).strategy;
            if (typeof s === 'string' && s.trim()) return s.trim().slice(0, 280);
          }
          return undefined;
        };
        const rawText = z.string().trim().min(5).parse(pickReply(answer).slice(0, PLATFORM_LIMITS.linkedinMessage));
        const strategy = pickStrategy(answer);
        const allowedUrls = [directJob?.url, ...topMatched.map(j => j.url)].filter((u): u is string => !!u);
        const validated = validateOutboundMessage(rawText, {
          surface: 'thread_reply_ai',
          maxChars: PLATFORM_LIMITS.linkedinMessage,
          allowLinks: allowedUrls.length > 0,
          ...(allowedUrls.length ? { allowedUrls } : {}),
          allowAttachmentClaim: includeCv ?? !analysis.cvSharedInChat,
          rejectToolPhrases: true,
        });
        void appendOutreachWhy({
          surface: 'thread_reply_ai',
          recipientKey: anonymizeRecipientKey(person?.url ?? thread.data.name),
          ok: validated.ok,
          fallbackUsed: false,
          checksPassed: validated.checksPassed,
          reasons: validated.reasons,
          graphemes: validated.cleaned.length,
        });
        if (!validated.ok) {
          throw new Error(`Reply draft blocked by safety checks (${validated.reasons[0] ?? 'invalid draft'}).`);
        }
        return { ok: true, text: validated.cleaned, ...(strategy ? { strategy } : {}) };
      })()
        .then(respond)
        .catch((error: unknown) =>
          respond(
            action === 'draft'
              ? {
                  ok: false,
                  error: `ChatGPT could not draft a reply: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`,
                }
              : { ours: false },
          ),
        );
      return true;
    }
    const remember = rememberMessage.safeParse(input);
    if (remember.success) {
      // Sent by the Remember button on a LinkedIn page. Only the top frame of a real LinkedIn tab may use it.
      if (!trustedSite(sender, chrome.runtime.id)) {
        respond({ saved: null });
        return false;
      }
      const { action, item, status, remindDays } = remember.data;
      void (async () => {
        let result: SavedItem | null = null;
        const before = (await getNetwork()).saved?.find(x => x.url === item.url);
        if (action === 'get' && (!before || !item.relation || before.relation === item.relation)) return before ?? null; // nothing to write
        await updateNetwork(s => {
          const list = s.saved ?? [],
            old = list.find(x => x.url === item.url);
          if (action === 'remove') {
            s.saved = list.filter(x => x.url !== item.url);
            if (item.type === 'person') {
              s.contacts = s.contacts.filter(
                c => !(c.url === item.url && c.state === 'found' && c.reason.startsWith('Saved from LinkedIn')),
              );
            }
            return s;
          }
          if (action === 'get') {
            if (old && item.relation) {
              if (old.relation === 'pending' && item.relation === 'connected') {
                old.acceptedAt = Date.now();
                s.status = `${old.title} accepted your connection request.${old.note ? ` Your note: ${old.note}` : ''}`;
              }
              old.relation = item.relation;
            }
            result = old ?? null;
            return s;
          }
          const now = Date.now();
          result = { ...old, ...item, note: item.note || old?.note || '', savedAt: old?.savedAt ?? now };
          if (item.type === 'post') {
            if (status !== undefined) {
              result.status = status;
              result.statusAt = now;
            }
            if (remindDays !== undefined) {
              if (remindDays === null) delete result.remindAt;
              else result.remindAt = now + remindDays * DAY;
            }
          }
          s.saved = [result, ...list.filter(x => x.url !== item.url)].slice(0, 5000);
          if (item.type === 'person') {
            const existing = s.contacts.find(c => c.url === item.url);
            const reason = result.note ? `Saved from LinkedIn: ${result.note}` : 'Saved from LinkedIn profile';
            if (existing) {
              if (item.subtitle) existing.headline = item.subtitle;
              if (item.company) existing.companyName = item.company;
              if (existing.state === 'found') existing.reason = reason;
            } else {
              s.contacts.unshift({
                url: item.url,
                name: item.title,
                headline: item.subtitle,
                ...(item.company ? { companyName: item.company } : {}),
                direct: item.relation === 'connected',
                score: 85,
                state: item.relation === 'connected' ? 'connected' : item.relation === 'pending' ? 'pending' : 'found',
                reason,
                addedAt: now,
                requestedAt: item.relation === 'pending' ? now : 0,
                checkedAt: now,
                messagedAt: 0,
                location: '',
                about: '',
                invitationNote: '',
                message: '',
              });
            }
          }
          return s;
        });
        if (item.type === 'person' && action !== 'get') void importContacts().catch(() => undefined);
        return result;
      })()
        .then(saved => respond({ saved }))
        .catch(() => respond({ saved: null }));
      return true;
    }
    const feedCtxReq = feedContextMessage.safeParse(input);
    if (feedCtxReq.success) {
      if (!trustedSite(sender, chrome.runtime.id)) {
        respond({ ok: false });
        return false;
      }
      void (async (): Promise<FeedUserContext> => {
        const [s, camp] = await Promise.all([getNetwork(), activeCampaign().catch(() => null)]);
        const rawName = (s.profile?.name ?? '').trim();
        const firstName = firstNameOf(rawName) || rawName.split(/\s+/)[0] || '';
        const hasCv = Boolean(s.cv?.name || s.cv?.text?.trim());
        const headline = s.profile?.headline && !/^verify\b|verification/i.test(s.profile.headline) ? s.profile.headline.trim() : '';
        const targetRoles = [
          ...new Set(
            [...(camp?.targetRoles ?? []), ...(s.settings?.roles ?? []), ...(s.target ? [s.target] : [])]
              .map(r => r.trim())
              .filter(Boolean),
          ),
        ];
        const profileBlob = `${headline}\n${s.profile?.about ?? ''}\n${(s.cv?.text ?? '').slice(0, 2500)}`.toLowerCase();
        const fresherHint =
          /\b(?:student|fresher|intern|pgdm|mba|b\.?tech|m\.?tech|undergrad|pursuing|incoming|class of 202\d|'2[6-9])\b/i.test(
            `${headline} ${s.profile?.about ?? ''} ${targetRoles.join(' ')}`,
          );
        const knownSkillList = [
          'strategy',
          'consulting',
          'product',
          'genai',
          'agentic ai',
          'ai',
          'automation',
          'analytics',
          'sql',
          'python',
          'react',
          'typescript',
          'javascript',
          'node.js',
          'java',
          'aws',
          'figma',
          'marketing',
          'growth',
          'finance',
          'valuation',
          'operations',
          'supply chain',
          'process mining',
        ];
        const skills = [
          ...new Set([
            ...suggestSpecializationsFromProfile({
              headline,
              sections: s.profile?.sections,
              rawText: s.profile?.rawText,
              cvText: s.cv?.text,
            }),
            ...knownSkillList.filter(k => profileBlob.includes(k)),
          ]),
        ].slice(0, 30);

        const savedPosts: NonNullable<FeedUserContext['savedPosts']> = {};
        for (const item of s.saved ?? []) {
          if (item.type === 'post') {
            savedPosts[item.url] = {
              ...(item.status ? { status: item.status } : {}),
              savedAt: item.savedAt,
              ...(item.remindAt !== undefined ? { remindAt: item.remindAt } : {}),
              ...(item.pitch ? { pitch: item.pitch } : {}),
            };
          }
        }
        const contactsByUrl: NonNullable<FeedUserContext['contactsByUrl']> = {};
        for (const c of s.contacts) {
          contactsByUrl[c.url] = { state: c.state };
        }
        return {
          name: rawName,
          firstName,
          about: headline.slice(0, 120),
          targetRoles,
          skills,
          fresherHint,
          hasCv,
          savedPosts,
          contactsByUrl,
        };
      })()
        .then(context => respond({ ok: true, context }))
        .catch(() => respond({ ok: false }));
      return true;
    }
    const draftConnect = draftConnectMessage.safeParse(input);
    if (draftConnect.success) {
      if (!trustedSite(sender, chrome.runtime.id)) {
        respond({ ok: false, error: 'Blocked.' });
        return false;
      }
      const { item } = draftConnect.data;
      void (async () => {
        const s = await getNetwork();
        if (!s.profile) throw new Error('Set up Referral Scout with your LinkedIn profile first.');
        const contact: NetworkContact = {
          url: item.url,
          name: item.title,
          headline: item.subtitle,
          ...(item.company ? { companyName: item.company } : {}),
          direct: false,
          score: 85,
          state: 'found',
          reason: item.note ? `Saved from LinkedIn: ${item.note}` : 'Saved from LinkedIn profile',
          addedAt: Date.now(),
          requestedAt: 0,
          checkedAt: 0,
          messagedAt: 0,
          location: '',
          about: '',
          invitationNote: '',
          message: '',
        };
        try {
          const aiNote = await prepareInvitation(s, contact, 200, AbortSignal.timeout(45_000));
          return { ok: true, note: aiNote.slice(0, 200), source: 'chatgpt' as const };
        } catch {
          const fallback = renderNote(s.settings ?? defaultSettings, s.target, contact, s.profile.name).slice(0, 200);
          return { ok: true, note: fallback, source: 'template' as const };
        }
      })()
        .then(respond)
        .catch(err => respond({ ok: false, error: err instanceof Error ? err.message : 'Could not draft an invitation note.' }));
      return true;
    }
    const connectNow = connectNowMessage.safeParse(input);
    if (connectNow.success) {
      if (!trustedSite(sender, chrome.runtime.id) || sender.tab?.id === undefined) {
        respond({ ok: false, error: 'Refresh this LinkedIn tab and try again.' });
        return false;
      }
      const tabId = sender.tab.id;
      const { item, body } = connectNow.data;
      void (async () => {
        const s0 = await getNetwork();
        if (!s0.profile) throw new Error('Set up Referral Scout with your LinkedIn profile first.');
        const intentId = crypto.randomUUID();
        const now = Date.now();
        await updateNetwork(s => {
          const old = (s.saved ?? []).find(x => x.url === item.url);
          const savedItem: SavedItem = {
            ...old,
            ...item,
            note: item.note || old?.note || '',
            savedAt: old?.savedAt ?? now,
          };
          s.saved = [savedItem, ...(s.saved ?? []).filter(x => x.url !== item.url)].slice(0, 5000);
          s.intent = {
            id: intentId,
            tabId,
            url: item.url,
            kind: 'connect',
            at: now,
            body,
            revision: s.revision,
            claimed: false,
            manual: true,
          };
          return s;
        });
        const result = z
          .object({ state: z.enum(['pending', 'connected']), noteSent: z.boolean().optional() })
          .parse(
            await networkCommand(
              tabId,
              { action: 'connect', url: item.url, intentId, body, noteMode: body.trim() ? 'preferred' : 'none' },
              AbortSignal.timeout(30_000),
            ),
          );
        const sentAt = Date.now();
        await updateNetwork(s => {
          const savedItem = (s.saved ?? []).find(x => x.url === item.url);
          if (savedItem) savedItem.relation = result.state;
          const existing = s.contacts.find(c => c.url === item.url);
          if (existing) {
            existing.state = result.state;
            if (result.state === 'pending') {
              existing.requestedAt = sentAt;
              existing.nextCheckAt = sentAt + 3 * DAY;
            }
            if (body) existing.invitationNote = body;
            existing.reason = `Invitation confirmed Pending${result.noteSent === false && body ? ' (sent without a note: LinkedIn did not offer one)' : ''}.`;
          } else {
            s.contacts.unshift({
              url: item.url,
              name: item.title,
              headline: item.subtitle,
              ...(item.company ? { companyName: item.company } : {}),
              direct: result.state === 'connected',
              score: 85,
              state: result.state,
              reason: `Invitation confirmed Pending${result.noteSent === false && body ? ' (sent without a note: LinkedIn did not offer one)' : ''}.`,
              addedAt: sentAt,
              requestedAt: result.state === 'pending' ? sentAt : 0,
              checkedAt: sentAt,
              messagedAt: 0,
              location: '',
              about: '',
              invitationNote: body,
              message: '',
            });
          }
          if (result.state === 'pending') {
            s.actions.push({
              at: sentAt,
              kind: 'connect',
              url: item.url,
              confirmed: true,
              idempotencyKey: `${s.profile!.url}|${item.url}|connect|${sentAt}`,
            });
          }
          s.status = `Connection request sent to ${item.title}.`;
          return s;
        });
        void importContacts().catch(() => undefined);
        return { ok: true, state: result.state, noteSent: result.noteSent };
      })()
        .then(respond)
        .catch(err => respond({ ok: false, error: err instanceof Error ? err.message : 'Could not send connection request.' }));
      return true;
    }
    if (!trustedExtension(sender, chrome.runtime.id)) return false;
    const parsed = networkRequest.safeParse(input);
    if (!parsed.success) {
      // Never go silent on the side panel: say which value was not accepted, in plain words.
      if (!input || typeof input !== 'object' || !('kind' in input) || input.kind !== 'network') return false;
      const issue = parsed.error.issues[0],
        field = String(issue?.path.at(-1) ?? '');
      const names: Record<string, string> = {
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
        return { ...state, aiTaskMetadata: (await all('aiJobs')).filter(j => j.owner === state.profile?.url) };
      }
      if (req.action === 'diagnostics') {
        const state = statusView(await getNetwork());
        const jobs = (await all('aiJobs'))
          .filter(j => j.owner === state.profile?.url)
          .map(j => ({ stage: j.stage, updatedAt: j.updatedAt, tab: j.tab, error: j.error, id: j.id }));
        return { ...state, diagnostics: jobs };
      }
      if (req.action === 'selfTest') {
        const tabs = await chrome.tabs.query({ url: ['https://www.linkedin.com/*', 'https://linkedin.com/*'] });
        const tab = tabs.find(t => t.active) ?? tabs[0];
        if (!tab?.id) throw new Error('Open a LinkedIn people search or a profile in a tab first.');
        const result = await networkCommand(tab.id, { action: 'selftest' }, new AbortController().signal);
        return { ...statusView(await getNetwork()), selfTest: result };
      }
      if (req.action === 'pause') {
        await pauseNetwork();
        return statusView(await getNetwork());
      }
      const signal = new AbortController().signal;
      // Only reading your own profile needs the LinkedIn tab to itself. Everything else (approving, editing, skipping,
      // saving, a ChatGPT rewrite in its own window) runs alongside whatever outreach is doing and never waits for it.
      let accepted = false;
      const exclusive = req.action === 'import';
      const owner = crypto.randomUUID();
      if (exclusive) reportImportProgress('Checking that LinkedIn is available for a profile refresh…', 12, 18);
      /*
       * The job search or outreach may be using LinkedIn: the refresh waits its turn (up to three minutes) instead of
       * being refused. It was refused twice in a row on 13 Dec 2026 while a search ran.
       */
      if (exclusive) {
        const until = Date.now() + 180_000;
        let got = await acquire(owner);
        while (!got && Date.now() < until) {
          reportImportProgress('Waiting for the job search to finish its LinkedIn step…', 14, 18);
          await new Promise(r => setTimeout(r, 2500));
          got = await acquire(owner);
        }
        if (!got) throw new Error('LinkedIn stayed busy for three minutes. Stop the job search, or try again in a moment.');
      }
      const timer = setInterval(() => {
        if (exclusive) void renew(owner);
      }, 20000);
      try {
        const current = await getNetwork();
        if (req.action === 'consent') await updateNetwork(s => ({ ...s, usageConsent: true, usageConsentAt: Date.now() }));
        if (req.action === 'revokeConsent')
          await updateNetwork(s => {
            const next = { ...s, usageConsent: false };
            delete next.usageConsentAt;
            return next;
          });
        if (req.action === 'import') {
          if (current.active) throw new Error('Pause outreach before refreshing your profile.');
          reportImportProgress('Preparing a safe profile refresh…', 18, 16);
          // Profile reading is core functionality. Usage reporting is optional and must never gate access.
          try {
            await importProfile();
            await clearAiJobs();
            const me = (await getNetwork()).profile;
            if (me && (await getNetwork()).usageConsent) await pingUsage(me.url, me.name);
            await clearProgressTask('linkedin_import');
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'LinkedIn import could not complete.';
            await publishProgressTask({
              id: 'linkedin_import',
              status: 'error',
              percent: 65,
              label: 'LinkedIn profile import paused',
              detail: msg,
              error: msg,
              ctaLabel: 'Retry LinkedIn',
              targetRoute: 'profile',
              targetSelector: '[data-hud-target="linkedin"]',
            });
            throw err;
          }
        }
        if (req.action === 'save') {
          // Every placeholder introduction() fills. The check once allowed only {firstName} and {target}, so the
          // default template (it uses {question}) failed every save, and "Find more jobs" with it (12 Dec 2026).
          const unknown = unsupportedPlaceholders(req.template);
          if (unknown.length)
            throw new Error(
              `Your message template uses ${unknown.join(', ')}, which is not filled in. Use ${TEMPLATE_PLACEHOLDERS.map(k => `{${k}}`).join(', ')}.`,
            );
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
            reviewDraft: '',
            contacts: s.contacts.map(p => {
              if (p.messagedAt) return p;
              const { invitationNote: oldNote, ...rest } = p;
              void oldNote;
              return { ...rest, message: '' };
            }),
            status: `CV saved (${req.text.length.toLocaleString()} characters${req.file ? '' : ', text only'}). ${req.file ? 'The file is kept on this device for application forms.' : 'Upload the file again to use it in application forms.'}`,
          }));
          /*
           * A new CV makes the structured AI review obsolete, and that review is the one task that uses ChatGPT's
           * slow thinking mode. Re-running it automatically would spend the most expensive call there is, open a
           * tab and take minutes, every time somebody tries another draft of their CV — so it is offered on the
           * Candidate profile screen instead, and applications read the CV directly until then.
           *
           * With an API key it costs no ChatGPT tab, no plan quota and a few seconds, and the person has already
           * chosen to pay per use, so there it is simply rebuilt. It can never fail the CV save.
           */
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
          await updateNetwork(s => ({
            ...s,
            cv: null,
            dossier: '',
            dossierSavedAt: 0,
            reviewDraft: '',
            notMine: [],
            status: 'CV deleted from this device.',
          }));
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
          if (!current.profile) throw new Error('Read your own LinkedIn profile first.');
          const dossier = req.action === 'importDossier' ? validatedDossier(req.text) : await recoverDossier(current.profile.url);
          await updateNetwork(s => ({
            ...s,
            dossier,
            dossierSavedAt: Date.now(),
            status:
              req.action === 'importDossier'
                ? 'Pasted ChatGPT reply validated and saved as your dossier.'
                : 'Reply recovered from the ChatGPT conversation, validated and saved.',
          }));
        }
        if (req.action === 'resetAi') {
          if (current.active) throw new Error('Pause outreach before resetting ChatGPT tasks.');
          await clearAiJobs();
          await updateNetwork(s => ({ ...s, status: 'Stuck ChatGPT tasks cleared. You can process again.' }));
        }
        if (req.action === 'prepare') {
          const person = current.contacts.find(p => p.url === req.url);
          if (!person || !current.profile) throw new Error('Read your LinkedIn profile first.');
          if (person.direct) throw new Error('ChatGPT rewriting is for invitations and follow-ups. Edit this message directly instead.');
          const message = person.acceptedAt
            ? await prepareIntroduction(current, person, signal)
            : await prepareInvitation(current, person, 200, signal);
          await updateNetwork(s => {
            const p = s.contacts.find(x => x.url === person.url);
            if (p)
              if (p.acceptedAt) p.message = message;
              else p.invitationNote = message;
            return { ...s, status: `Draft prepared for ${person.name}. No LinkedIn message was sent.` };
          });
        }
        if (req.action === 'acknowledgeOutreachRisk') {
          return await updateNetwork(s => ({ ...s, outreachRiskAckAt: s.outreachRiskAckAt ?? Date.now() }));
        }
        if (req.action === 'start') {
          const after = await getNetwork();
          if (!after.profile) throw new Error('Read your own LinkedIn profile first.');
          if (!after.outreachRiskAckAt)
            throw new Error(
              'Before the first invitation or message, open Mission in the dashboard and accept that automated LinkedIn activity can get your account restricted.',
            );
          await updateNetwork(s => {
            if (s.revision !== after.revision) throw new Error('Outreach was paused while processing; start again when ready.');
            // v0.9.0 read a hidden "1st" label and wrongly set people aside as already connected; give them another look.
            for (const p of s.contacts)
              if (p.state === 'skipped' && /^Already connected before this campaign/.test(p.reason) && !p.requestedAt) {
                p.state = 'shortlisted';
                p.reason = 'Queued again after a wrong "already connected" reading.';
              }
            // Before Dec 2026's fix, LinkedIn's message page was never recognised, so messages to connections failed
            // and were finally skipped. They were never sent: they go back in line for their message.
            for (const p of s.contacts)
              if (
                (p.state === 'skipped' || p.state === 'attention') &&
                !p.messagedAt &&
                /message composer did not open|message window for this person did not open/i.test(p.reason)
              ) {
                p.state = 'connected';
                p.failures = 0;
                delete p.retryAfter;
                delete p.lastError;
                p.reason = 'Queued again: an earlier message attempt failed because of a bug that is now fixed.';
              }
            return {
              ...s,
              active: true,
              scope: 'all' as const,
              revision: s.revision + 1,
              status:
                s.settings?.outreachMode === 'automatic'
                  ? 'Outreach started. Invitations are sent automatically within your limits.'
                  : 'Outreach started. Finding people and drafting notes for you to approve.',
            };
          });
          await chrome.alarms.create('network-tick', { periodInMinutes: 1 });
        }
        if (req.action === 'approve') {
          // Approving validates every draft against placeholders, links, length caps & identity before entering send queue.
          await updateNetwork(s => {
            const waiting = s.contacts.filter(
              p => p.state === 'review' && p.approvalKind && !p.approved && (req.url === '*' || p.url === req.url),
            );
            if (!waiting.length) throw new Error('There is no message waiting for approval here.');
            let approvedCount = 0;
            const rejectedNames: string[] = [];
            for (const p of waiting) {
              const isConnect = p.approvalKind === 'connect';
              const body = isConnect ? (p.invitationNote ?? '') : (p.message ?? '');
              const job = p.referralJob ? s.referralJobs?.find(j => j.url === p.referralJob) : undefined;
              const check = validateOutboundMessage(body, {
                surface: isConnect ? 'approve_invitation' : 'approve_message',
                maxChars: isConnect ? PLATFORM_LIMITS.linkedinInviteFree : PLATFORM_LIMITS.linkedinMessage,
                allowLinks: !isConnect && !!job,
                ...(!isConnect && job?.url ? { allowedUrls: [job.url] } : {}),
                allowAttachmentClaim: false,
                recipientName: p.name,
                rejectToolPhrases: false,
              });
              void appendOutreachWhy({
                surface: isConnect ? 'approve_invitation' : 'approve_message',
                recipientKey: anonymizeRecipientKey(p.url),
                ok: check.ok,
                fallbackUsed: false,
                checksPassed: check.checksPassed,
                reasons: check.reasons,
                graphemes: check.cleaned.length,
              });
              if (!check.ok) {
                if (req.url !== '*') throw new Error(check.reasons[0] ?? 'Draft failed validation before approval.');
                p.state = 'attention';
                p.reason = `Held from approval: ${check.reasons[0] ?? 'failed validation'}`;
                rejectedNames.push(p.name);
                continue;
              }
              if (isConnect) p.invitationNote = check.cleaned;
              else p.message = check.cleaned;
              p.approved = true;
              p.reason = 'Approved. It will be sent in turn, a few seconds after the previous one.';
              approvedCount++;
            }
            if (!approvedCount && rejectedNames.length) {
              throw new Error(`No draft passed validation (${rejectedNames.join(', ')} moved to Attention).`);
            }
            s.status =
              approvedCount === 1
                ? `Approved for ${waiting.find(w => w.approved)?.name ?? waiting[0]!.name}. Sending shortly.`
                : `${approvedCount} messages approved.${rejectedNames.length ? ` ${rejectedNames.length} held for edits.` : ' They are sent one after another.'}`;
            return s;
          });
          void updateNetwork(s => {
            delete s.paused;
            return s;
          }).then(() => networkTick());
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
            if (!p || !s.profile || ['pending', 'messaged', 'requesting', 'messaging'].includes(p.state))
              throw new Error('This message can no longer be changed.');
            const forMessage = !!p.acceptedAt || !!p.direct;
            const job = p.referralJob ? s.referralJobs?.find(j => j.url === p.referralJob) : undefined;
            const text =
              req.action === 'editDraft'
                ? req.text
                : job
                  ? forMessage
                    ? referralAsk(job, p, s.profile.name, !p.direct, s.profile.headline)
                    : fitNote(referralNote(job, p, s.profile.name, 200, s.profile.headline, s.plan?.background))
                  : p.direct
                    ? directMessage(s, p, s.profile.name, s.profile.headline)
                    : forMessage
                      ? introduction(s, p, s.profile.name)
                      : renderNote(s.settings ?? defaultSettings, s.target, p, s.profile.name);
            const check = validateOutboundMessage(text, {
              surface: req.action,
              maxChars: forMessage ? PLATFORM_LIMITS.linkedinMessage : PLATFORM_LIMITS.linkedinInviteFree,
              allowLinks: forMessage && !!job,
              ...(forMessage && job?.url ? { allowedUrls: [job.url] } : {}),
              allowAttachmentClaim: false,
              recipientName: p.name,
              rejectToolPhrases: false,
            });
            if (!check.ok) throw new Error(check.reasons[0] ?? 'Edited message failed safety checks.');
            if (forMessage) p.message = check.cleaned;
            else p.invitationNote = check.cleaned;
            void appendOutreachWhy({
              surface: req.action,
              recipientKey: anonymizeRecipientKey(p.url),
              ok: true,
              fallbackUsed: req.action === 'templateDraft',
              checksPassed: check.checksPassed,
              reasons: [],
              graphemes: check.cleaned.length,
            });
            return s;
          });
        if (req.action === 'askReferral')
          await updateNetwork(s => {
            const p = s.contacts.find(x => x.url === req.url);
            if (!p || p.state !== 'found') throw new Error('This person is already queued or has been contacted.');
            p.state = p.direct ? 'connected' : 'shortlisted';
            p.auto = true;
            if (!s.active) {
              s.active = true;
              s.revision++;
              s.scope = 'referrals';
            }
            s.status = `${p.name} queued. ${p.direct ? 'A message' : 'An invitation'} goes out in turn.`;
            return s;
          });
        const referralsOn = (s: NetworkState): void => {
          if (!s.active) {
            s.active = true;
            s.revision++;
            s.scope = 'referrals';
          }
        };
        if (req.action === 'findJobs') {
          if (!current.profile)
            throw new Error(
              'Read your LinkedIn profile first. Open Profile and answers, sign in to LinkedIn, then choose “Read my profile”.',
            );
          if (current.jobSearch?.status === 'finding')
            throw new Error('Your LinkedIn job search is already running. Check Activity or Jobs for progress.');
          // Whatever the person has not decided on yet comes along and is shown again beside the new results.
          const carried = undecidedFound(current);
          await updateNetwork(s => ({
            ...s,
            jobSearch: {
              status: 'finding',
              cursor: 0,
              found: [],
              startedAt: Date.now(),
              ...(req.includeSeen ? { includeSeen: true } : {}),
              ...(carried.length ? { carried } : {}),
            },
            status: req.includeSeen ? 'Starting your job search, including jobs you have already been shown…' : 'Starting your job search…',
          }));
          void publishProgressTask({
            id: 'job_search',
            status: 'running',
            percent: 14,
            label: 'Opening LinkedIn Jobs search…',
            detail: 'Checking target roles against your CV in a background tab',
            ctaLabel: 'View jobs',
            targetRoute: 'jobs',
            etaSeconds: 30,
          });
        }
        if (req.action === 'resume') {
          /*
           * `start` has always refused without the acknowledgement and `resume` never did, so resuming reported
           * success and the engine re-paused on the next contact with the same message. Refusing here says what
           * is wrong once, instead of looking like a button that does nothing.
           */
          const before = await getNetwork();
          if (!before.outreachRiskAckAt)
            throw new Error(
              'Outreach cannot resume until you accept that automated LinkedIn activity can get your account restricted. Open Mission in the dashboard, read it and accept.',
            );
        }
        if (req.action === 'resume')
          await updateNetwork(s => {
            // After a pause, exactly what was running comes back: sending only if it was on, with the same scope. Without a pause this is "Resume sending".
            const back = s.paused ? s.resumeTo : undefined;
            if (back) {
              if (back.active && !s.active) {
                s.active = true;
                s.revision++;
              }
              if (back.scope) s.scope = back.scope;
            } else referralsOn(s);
            delete s.paused;
            delete s.resumeTo;
            s.failureStreak = 0;
            const left = unfinished(s, s.active);
            s.status = left.length ? `Resumed: ${left.join('; ')}.` : 'Resumed. Nothing was left unfinished.';
            return s;
          });
        if (req.action === 'cancelJobSearch') {
          await updateNetwork(s => {
            // Cancelling a new search gives back the list it started from; it never throws away undecided jobs.
            const carried = s.jobSearch?.status === 'finding' ? (s.jobSearch.carried ?? []) : [];
            if (carried.length) {
              s.jobSearch = {
                status: 'choosing',
                cursor: 0,
                found: carried,
                startedAt: Date.now(),
                finishedAt: Date.now(),
                seenAt: Date.now(),
              };
              s.status = `Job search cancelled. Your ${carried.length} undecided ${carried.length === 1 ? 'job is' : 'jobs are'} still under Jobs.`;
            } else {
              delete s.jobSearch;
              s.status = 'Job search closed. Companies you already chose are kept.';
            }
            return s;
          });
          cutJobSearchStep();
          await clearProgressTask('job_search');
        }
        if (req.action === 'seenJobSearch')
          await updateNetwork(s => {
            if (s.jobSearch && s.jobSearch.status !== 'finding' && !s.jobSearch.seenAt) s.jobSearch.seenAt = Date.now();
            return s;
          });
        if (req.action === 'pickJobs')
          await updateNetwork(s => {
            const search = s.jobSearch;
            if (!search || search.status === 'finding') throw new Error('The job list is not ready yet.');
            const chosen = search.found.filter(j => req.ids.includes(j.id));
            if (!chosen.length) throw new Error('Tick at least one company.');
            const list = s.referralJobs ?? (s.referralJobs = []);
            for (const j of chosen.reverse()) {
              // What the description ranking said about the fit travels with the job, so outreach can mention it.
              const fitNote = j.prioritized ? (j.why || (j.matched?.length ? `matches ${j.matched.join(', ')}` : '')).slice(0, 160) : '';
              if (!list.some(r => sameJob(r, j)))
                // the same opening is never taken on twice
                list.unshift({
                  url: j.url,
                  title: j.title,
                  company: j.company,
                  location: j.location,
                  mode: 'referral',
                  addedAt: Date.now(),
                  cursor: 0,
                  found: 0,
                  perCompany: req.perCompany,
                  ...(fitNote ? { fitNote } : {}),
                  ...(j.source && j.source !== 'linkedin' ? { sourceName: j.sourceName ?? j.source } : {}),
                });
            }
            s.referralJobs = list; // every job is kept
            search.found = search.found.filter(j => !req.ids.includes(j.id)).map(j => ({ ...j, picked: false }));
            search.status = 'working';
            referralsOn(s);
            s.status = `${chosen.length} ${chosen.length === 1 ? 'company' : 'companies'} chosen. Finding who can refer you, one company at a time.`;
            return s;
          });
        // State E, for the history view only. Suppression already happened when these jobs were presented, so a
        // failure here loses a badge and never resurrects a job or hides one.
        if (req.action === 'pickJobs') {
          const picked = (current.jobSearch?.found ?? []).filter(j => req.ids.includes(j.id));
          for (const j of picked)
            await markInteraction(
              {
                company: j.company,
                title: j.title,
                location: j.location,
                source: j.source ?? LINKEDIN,
                sourceJobId: j.id.replace(/^[a-z][a-z0-9-]*:/, ''),
                url: j.url,
              },
              'pursued',
            ).catch(() => undefined);
        }
        if (req.action === 'referralDecision')
          await updateNetwork(s => {
            const job = s.referralJobs?.find(j => j.url === req.url);
            if (!job) throw new Error('This referral search was removed.');
            job.decision = req.widen ? 'widen' : 'known';
            delete job.waiting;
            if (!req.widen) {
              job.finishedAt = Date.now();
              queueBest(s, job, true);
            }
            referralsOn(s);
            s.status = req.widen
              ? `${job.company}: also looking for stronger referrers.`
              : `${job.company}: asking only the people you already know.`;
            return s;
          });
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
          // The key belongs to the AI chosen in Settings: OpenAI for ChatGPT, Google for Gemini, Anthropic for Claude.
          const site = AI_SITES[await aiService()];
          await saveApiConfig({ key: req.key, model: req.model }, site.api.provider);
          await updateNetwork(s => ({
            ...s,
            api: { model: req.model, ending: req.key.slice(-4) },
            status: `API key saved. ${site.name} questions now go to the ${site.api.label.replace(/ key$/, '')} (${req.model}); no ${site.name} page is opened.`,
          }));
        }
        if (req.action === 'checkNow')
          await updateNetwork(s => ({ ...s, checkRequested: true, status: 'Checking LinkedIn for accepted invitations and replies…' }));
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
        // Stop looking for more people everywhere and reach out to those already found.
        if (req.action === 'finishScans')
          await updateNetwork(s => {
            const open = (s.referralJobs ?? []).filter(j => j.finishedAt === undefined);
            if (!open.length) throw new Error('No company is being searched.');
            for (const j of open) {
              j.finishedAt = Date.now();
              delete j.waiting;
              if (j.mode === 'referral') queueBest(s, j);
            }
            referralsOn(s);
            s.status = `Stopped searching at ${open.length} ${open.length === 1 ? 'company' : 'companies'}. Pick who to contact from the people found.`;
            return s;
          });
        // One company: stop searching it and go with who was found.
        // The first search found people who cannot move an application: look again for recruiters and senior people
        // only, and invite up to three more of them on top of whoever was already asked.
        if (req.action === 'findBetterReferrers')
          await updateNetwork(s => {
            const j = (s.referralJobs ?? []).find(j => j.url === req.url);
            if (!j) throw new Error('Ask for a referral for this job first.');
            if (j.focus === 'deciders' && j.finishedAt === undefined)
              throw new Error('Already looking for recruiters and senior managers there.');
            const invited = s.contacts.filter(
              p => p.referralJob === j.url && !p.direct && (p.requestedAt || ['review', 'requesting', 'pending'].includes(p.state)),
            ).length;
            // The person is waiting on this one: it goes to the front, ahead of companies still in the queue.
            s.referralJobs = [j, ...(s.referralJobs ?? []).filter(x => x !== j)];
            j.searchStartedAt = Date.now();
            delete j.picking;
            j.mode = 'referral';
            j.focus = 'deciders';
            j.cursor = 0;
            j.decision = 'widen';
            j.perCompany = invited + 3;
            delete j.finishedAt;
            delete j.waiting;
            delete j.planLength;
            delete j.planLabels;
            delete j.searchLog;
            delete j.error;
            delete j.failures;
            referralsOn(s);
            s.status = `${j.company}: looking for recruiters and senior managers. Each search and what it finds is listed on the job.`;
            return s;
          });
        // The person picked who to contact: they are queued at once, without a second approval each, and anyone not
        // picked is left listed. An empty pick contacts nobody.
        // The LinkedIn tab a search stopped on, brought to the front so the person can see what LinkedIn showed.
        if (req.action === 'showWorkTab') {
          if (!(await showHeldTab(req.tabId))) throw new Error('That LinkedIn tab is no longer open. The next search opens a new one.');
          return getNetwork();
        }
        if (req.action === 'releaseWorkTab') {
          await releaseTab(req.tabId);
          return getNetwork();
        }
        if (req.action === 'pickTopEach')
          await updateNetwork(s => {
            let n = 0;
            const companies: string[] = [];
            for (const pick of req.picks) {
              const j = (s.referralJobs ?? []).find(j => j.url === pick.job);
              // A job that is no longer waiting for a pick (picked elsewhere meanwhile) is left as it is.
              if (!j?.picking) continue;
              const got = applyPicks(s, j, [pick.person]);
              n += got;
              if (got) companies.push(j.company);
            }
            if (n) referralsOn(s);
            s.status = n
              ? `Contacting the top person at ${companies.length === 1 ? companies[0] : `${companies.length} companies`}, one at a time.`
              : 'Nobody was contacted: those jobs were already picked.';
            return s;
          });
        if (req.action === 'pickReferrers')
          await updateNetwork(s => {
            const j = (s.referralJobs ?? []).find(j => j.url === req.url);
            if (!j) throw new Error('This referral search was removed.');
            const n = applyPicks(s, j, req.picks);
            if (n) referralsOn(s);
            s.status = n
              ? `${j.company}: contacting ${n} ${n === 1 ? 'person' : 'people'} you picked, one at a time within your daily limits.`
              : `${j.company}: nobody picked, so nobody is contacted.`;
            return s;
          });
        if (req.action === 'skipCompany')
          await updateNetwork(s => {
            const j = (s.referralJobs ?? []).find(j => j.url === req.url);
            if (!j || j.finishedAt !== undefined) throw new Error('That company is not being searched.');
            j.finishedAt = Date.now();
            delete j.waiting;
            if (j.mode === 'referral') queueBest(s, j);
            s.status = `${j.company}: search stopped. Pick who to contact from the people found.`;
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
            if (u.found?.length) {
              const search = s.jobSearch;
              if (search && search.status !== 'finding') {
                const have = new Set(search.found.map(f => f.id));
                search.found.push(...u.found.filter(f => !have.has(f.id)));
              } else if (!search)
                s.jobSearch = {
                  status: 'choosing',
                  cursor: 0,
                  found: u.found,
                  startedAt: Date.now(),
                  finishedAt: Date.now(),
                  seenAt: Date.now(),
                };
              else search.carried = [...(search.carried ?? []), ...u.found];
            }
            s.status = `Undone: ${u.label.charAt(0).toLowerCase()}${u.label.slice(1)}.`;
            delete s.undo;
            return s;
          });
        // "Follow" on a follow-only profile: open it and follow, then take them out of Needs you.
        if (req.action === 'followNow') {
          const target = current.contacts.find(x => x.url === req.url);
          if (!target) throw new Error('That person is no longer on your list.');
          const tab = await networkTab(target.url, signal);
          await networkCommand(tab, { action: 'follow', url: target.url, intentId: crypto.randomUUID() }, signal);
          await updateNetwork(s => {
            const p = s.contacts.find(x => x.url === req.url);
            if (p) {
              p.followed = Date.now();
              p.state = 'skipped';
              delete p.followOnly;
              p.reason = 'Followed on LinkedIn. Connecting is not available for this person; message them there if their profile is open.';
            }
            s.status = `Followed ${target.name}.`;
            return s;
          });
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
          const site = AI_SITES[await aiService()];
          await saveApiConfig(null, site.api.provider);
          await updateNetwork(s => {
            delete s.api;
            s.status = `API key removed from this device. The ${site.name} website is used again.`;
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
          await syncFromNetwork().catch(() => undefined);
          const camp = await ensureDefaultCampaignFromNetwork().catch(() => null);
          const net = await getNetwork().catch(() => null);
          if (camp) {
            const candidates = req.urls.map(url => {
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
                source: 'LinkedIn Jobs',
              };
            });
            await enqueueJobs(camp.id, candidates).catch(() => undefined);
          }
          await updateNetwork(s => ({
            ...s,
            applyQueue: [],
            status: `${req.urls.length} ${req.urls.length === 1 ? 'job' : 'jobs'} added to the application queue.`,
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
        accepted = true;
        return statusView(await getNetwork());
      } finally {
        clearInterval(timer);
        if (exclusive) await release(owner);
        if (
          accepted &&
          [
            'start',
            'askReferral',
            'findJobs',
            'pickJobs',
            'referralDecision',
            'resume',
            'checkNow',
            'finishJobSearch',
            'finishScans',
            'skipCompany',
            'findBetterReferrers',
            'pickReferrers',
          ].includes(req.action)
        )
          void updateNetwork(s => {
            delete s.paused;
            return s;
          }).then(() => networkTick());
      }
    })()
      .then(data => respond({ ok: true, data }))
      .catch((error: unknown) => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  });
}
