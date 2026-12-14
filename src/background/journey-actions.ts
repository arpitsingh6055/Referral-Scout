/**
 * The few actions a job's own screen needs that no other message offered from an extension page: save a job, ask for
 * a referral at the company, and say "I applied" (or take it back). Each one changes the same records the rest of the
 * product already reads, so nothing downstream needs to know these buttons exist.
 *
 * Kept apart from `network-messages.ts` on purpose: that file is the outreach engine's, and these are UI conveniences
 * that only ever write through its public `updateNetwork` / `queueReferral`.
 */

import { z } from 'zod';
import { getNetwork, queueReferral, updateNetwork } from './network';
import { statusView } from './network-messages';
import { HISTORY_KEY } from './apply';
import { read, write } from '../storage/state';
import { trustedExtension } from '../validators/security';
import { jobKey, undecidedFound } from '../shared/journey';
import { LINKEDIN, markInteraction } from './job-memory';
import type { FoundJob } from '../shared/jobsearch';
import { referralJobInput } from '../shared/referral';
import type { NetworkState } from '../shared/network';

type History = { title: string; company: string; url: string; at: number }[];

const job = {
  url: z.string().url().max(500),
  title: z.string().trim().min(2).max(200),
  company: z.string().trim().min(1).max(200),
  location: z.string().max(200).default(''),
};
export const journeyRequest = z.discriminatedUnion('action', [
  z.object({ kind: z.literal('journey'), action: z.literal('view') }),
  z.object({ kind: z.literal('journey'), action: z.literal('save'), ...job }),
  z.object({ kind: z.literal('journey'), action: z.literal('unsave'), url: z.string().max(500) }),
  z.object({ kind: z.literal('journey'), action: z.literal('askReferral'), ...job }),
  // "Not for me": takes a job off the search list. `dismissRest` does it for every job still undecided.
  z.object({ kind: z.literal('journey'), action: z.literal('dismiss'), url: z.string().max(500) }),
  z.object({ kind: z.literal('journey'), action: z.literal('dismissRest') }),
  z.object({ kind: z.literal('journey'), action: z.literal('applied'), ...job, applied: z.boolean() }),
  z.object({
    kind: z.literal('journey'),
    action: z.literal('outcome'),
    ...job,
    status: z.enum(['applied', 'interviewing', 'offer', 'rejected']),
  }),
]);
export type JourneyRequest = z.infer<typeof journeyRequest>;
export interface JourneyView {
  network: NetworkState;
  history: History;
}

const LINKEDIN_JOB = /^https:\/\/www\.linkedin\.com\/jobs\/view\/(?:[^\/?#]*-)?(\d+)/;
/** Saved jobs keep LinkedIn's own address shape, which the saved-item schema requires. */
const savedUrl = (url: string): string | null => {
  const id = url.match(LINKEDIN_JOB)?.[1] ?? url.match(/linkedin\.com\/jobs\/.*[?&]currentJobId=(\d+)/)?.[1];
  return id ? `https://www.linkedin.com/jobs/view/${id}/` : null;
};

async function view(): Promise<JourneyView> {
  const [network, history] = await Promise.all([getNetwork(), read<History>(HISTORY_KEY)]);
  return { network: statusView(network), history: history ?? [] };
}

function rememberJob(s: NetworkState, r: { url: string; title: string; company: string; location: string }): void {
  const url = savedUrl(r.url);
  if (!url) throw new Error('Only LinkedIn jobs can be saved here. Open the job on LinkedIn, or apply to it directly.');
  const saved = s.saved ?? (s.saved = []);
  if (saved.some(i => i.type === 'job' && jobKey(i.url) === jobKey(url))) return;
  saved.unshift({
    type: 'job',
    url,
    title: r.title,
    subtitle: [r.company, r.location].filter(Boolean).join(' · '),
    company: r.company,
    note: '',
    savedAt: Date.now(),
    status: 'saved',
  });
}

async function handle(req: JourneyRequest): Promise<JourneyView> {
  if (req.action === 'save')
    await updateNetwork(s => {
      rememberJob(s, req);
      s.status = `Saved: ${req.title} at ${req.company}.`;
      return s;
    });
  if (req.action === 'unsave')
    await updateNetwork(s => {
      s.saved = (s.saved ?? []).filter(i => !(i.type === 'job' && jobKey(i.url) === jobKey(req.url)));
      return s;
    });
  if (req.action === 'dismiss' || req.action === 'dismissRest') {
    let removed: FoundJob[] = [];
    await updateNetwork(s => {
      const search = s.jobSearch;
      if (!search) throw new Error('This job is no longer on your list.');
      // During a new search the last one's undecided jobs wait in `carried`; they can be set aside from there too.
      const finding = search.status === 'finding';
      const list = finding ? (search.carried ?? []) : search.found;
      const undecided = new Set(undecidedFound(s).map(f => f.id));
      const key = req.action === 'dismiss' ? jobKey(req.url) : '';
      removed = list.filter(f => (req.action === 'dismiss' ? jobKey(f.url) === key : undecided.has(f.id)));
      if (!removed.length)
        throw new Error(req.action === 'dismiss' ? 'This job is no longer on your list.' : 'Nothing is left to set aside.');
      const gone = new Set(removed.map(f => f.id));
      if (finding) search.carried = list.filter(f => !gone.has(f.id));
      else {
        search.found = list.filter(f => !gone.has(f.id));
        search.seenAt = search.seenAt ?? Date.now();
      }
      s.undo = {
        label: removed.length === 1 ? `Set aside ${removed[0]!.title} at ${removed[0]!.company}` : `Set aside ${removed.length} jobs`,
        at: Date.now(),
        people: [],
        jobs: [],
        found: removed,
      };
      s.status =
        removed.length === 1
          ? `Set aside: ${removed[0]!.title} at ${removed[0]!.company}.`
          : `Set aside ${removed.length} jobs. They will not come back in later searches.`;
      return s;
    });
    // Remembered as dismissed, so a later search does not offer the same listing again. A failure here only means
    // it might be offered once more, never that anything is hidden.
    for (const f of removed)
      await markInteraction(
        {
          company: f.company,
          title: f.title,
          location: f.location,
          source: f.source ?? LINKEDIN,
          sourceJobId: f.id.replace(/^[a-z][a-z0-9-]*:/, ''),
          url: f.url,
        },
        'dismissed',
      ).catch(() => undefined);
  }
  if (req.action === 'askReferral') {
    const input = referralJobInput.safeParse({
      url: savedUrl(req.url) ?? req.url,
      title: req.title,
      company: req.company,
      location: req.location,
    });
    if (!input.success) throw new Error('This job is missing its company or role, so nobody can be looked up for it.');
    const linkedin = LINKEDIN_JOB.test(input.data.url);
    const r = await queueReferral({ ...input.data, ...(linkedin ? {} : { infoTried: true }) }, 'referral');
    if (!r.ok) throw new Error(r.message);
  }
  if (req.action === 'applied' || req.action === 'outcome') {
    const applied = req.action === 'outcome' ? true : req.applied;
    const key = jobKey(req.url);
    await updateNetwork(s => {
      for (const j of s.referralJobs ?? [])
        if (jobKey(j.url) === key) {
          if (applied) j.applied = j.applied ?? Date.now();
          else delete j.applied;
        }
      // A tracked outcome lives on the saved job, so a job applied to without saving it is saved first.
      if (req.action === 'outcome' && savedUrl(req.url)) rememberJob(s, req);
      for (const i of s.saved ?? [])
        if (i.type === 'job' && jobKey(i.url) === key) {
          i.status = req.action === 'outcome' ? req.status : applied ? 'applied' : 'saved';
          i.statusAt = Date.now();
        }
      s.status = applied ? `Marked as applied: ${req.title} at ${req.company}.` : `${req.title} is no longer marked as applied.`;
      return s;
    });
    const history = (await read<History>(HISTORY_KEY)) ?? [];
    const rest = history.filter(h => jobKey(h.url) !== key);
    const before = history.find(h => jobKey(h.url) === key);
    await write(
      HISTORY_KEY,
      applied ? [{ title: req.title, company: req.company, url: req.url, at: before?.at ?? Date.now() }, ...rest].slice(0, 5000) : rest,
    );
  }
  return view();
}

export function registerJourneyMessages(): void {
  chrome.runtime.onMessage.addListener((input: unknown, sender, respond) => {
    const parsed = journeyRequest.safeParse(input);
    if (!parsed.success) return false;
    if (!trustedExtension(sender, chrome.runtime.id)) {
      respond({ ok: false, error: 'Not allowed.' });
      return false;
    }
    void handle(parsed.data)
      .then(data => respond({ ok: true, data }))
      .catch((e: unknown) => respond({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    return true;
  });
}
