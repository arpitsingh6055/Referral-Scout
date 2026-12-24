/**
 * "Search more job sites": turn a site on, sign in on the site itself, and Referral Scout notices.
 *
 * Shared by onboarding (step 4) and Settings. It owns its own small render loop rather than going through the
 * shell's, because its state lives in `chrome.storage.local` and changes on its own: a sign-in finishing in another
 * tab flips a row from "Sign in" to "Signed in" while the person watches, with no refresh.
 *
 * The permission prompt is Chrome's own and is raised directly from the toggle's click, which is the only place
 * Chrome allows it. Turning a site off hands the access back.
 */

import { div, el, icon, text } from '../dom';
import {
  JOB_SITES,
  JOB_SITES_KEY,
  type JobSite,
  type JobSiteId,
  type JobSiteState,
  type JobSitesState,
  withDefaults,
} from '../../../shared/job-sites';

interface Reply {
  ok: boolean;
  data?: JobSitesState;
  error?: string;
}

/** Undefined outside an extension page (unit tests, a page opened from disk); the panel then shows its empty state. */
const ext = (): typeof chrome | undefined => (typeof chrome === 'undefined' ? undefined : chrome);

async function ask(request: Record<string, unknown>): Promise<JobSitesState> {
  if (!ext()?.runtime?.sendMessage) throw new Error('Referral Scout is not running. Reload the extension and try again.');
  const reply = (await chrome.runtime.sendMessage({ kind: 'jobSites', ...request }).catch(() => undefined)) as Reply | undefined;
  if (!reply) throw new Error('Referral Scout is not running. Reload the extension and try again.');
  if (!reply.ok) throw new Error(reply.error ?? 'Something went wrong.');
  return reply.data ?? {};
}

/**
 * Test-search results, kept per site at module level: the screen around the panel re-renders whenever the workspace
 * changes (a search writes its result to storage, which does exactly that), and the preview must survive it.
 */
const previews = new Map<JobSiteId, { title: string; company: string; location: string; url: string }[] | string>();

/** Sites with a request in flight, shared for the same reason. */
const busy = new Set<JobSiteId>();

const mounted = new Set<{ root: HTMLElement; paint: (s: JobSitesState) => void }>();
let listening = false;
function repaintMounted(state: JobSitesState): void {
  for (const m of [...mounted]) {
    if (!m.root.isConnected) mounted.delete(m);
    else m.paint(state);
  }
}
let lastAutoCheck = 0;
function listen(): void {
  if (listening || !ext()?.storage?.onChanged) return;
  listening = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(JOB_SITES_KEY in changes)) return;
    const next = withDefaults(changes[JOB_SITES_KEY]?.newValue as JobSitesState | undefined);
    for (const m of [...mounted]) {
      if (!m.root.isConnected) mounted.delete(m);
      else m.paint(next);
    }
  });
}

/** Sites signed in and turned on, for a one-line summary elsewhere (onboarding step chip, Overview). */
export async function jobSitesSummary(): Promise<{ on: number; ready: number }> {
  if (!ext()?.storage?.local) return { on: 0, ready: 0 };
  const got = (await chrome.storage.local.get(JOB_SITES_KEY).catch(() => ({}))) as Record<string, unknown>;
  const state = withDefaults(got[JOB_SITES_KEY] as JobSitesState | undefined);
  const all = Object.values(state ?? {});
  return { on: all.filter(s => s?.enabled).length, ready: all.filter(s => s?.enabled && s.session === 'signed-in').length };
}

function statusOf(site: JobSite, s: JobSiteState | undefined): { label: string; tone: string; detail: string } {
  if (!s?.enabled) return { label: 'Off', tone: 'grey', detail: site.blurb };
  if (site.noAccount) {
    const last = s.lastSearch;
    return {
      label: 'Ready',
      tone: last?.outcome === 'error' ? 'amber' : 'green',
      detail:
        last?.outcome === 'error'
          ? `Last search failed: ${last.message ?? 'unknown error'}`
          : last
            ? `No account needed. Last search found ${last.found} ${last.found === 1 ? 'job' : 'jobs'}.${last.message ? ` ${last.message}` : ''}`
            : 'No account needed. It will be searched alongside LinkedIn.',
    };
  }
  switch (s.session) {
    case 'checking':
      return { label: 'Checking…', tone: 'blue', detail: 'Looking for an existing sign-in in this browser.' };
    case 'signed-in': {
      const last = s.lastSearch;
      const who = s.evidence === 'person' ? ' (you confirmed)' : '';
      const detail =
        last?.outcome === 'error'
          ? `Last search failed: ${last.message ?? 'unknown error'}`
          : last
            ? `Signed in${who}. Last search found ${last.found} ${last.found === 1 ? 'job' : 'jobs'}.`
            : `Signed in${who}. It will be searched alongside LinkedIn.`;
      return { label: 'Signed in', tone: last?.outcome === 'error' ? 'amber' : 'green', detail };
    }
    case 'signed-out':
      return {
        label: 'Sign in needed',
        tone: 'amber',
        detail: `This browser is not signed in to ${site.name}. Sign in on the site, then come back; this updates by itself.`,
      };
    default:
      return {
        label: 'Not confirmed',
        tone: 'amber',
        detail: `Couldn’t tell whether this browser is signed in to ${site.name}. If you are, say so and it will be searched; if not, sign in on the site first.`,
      };
  }
}

export function jobSitesPanel(options: { onChange?: () => void; sample?: { term: string; location: string } } = {}): HTMLElement {
  listen();
  const list = div('site-list', [text('p', 'cell-muted', 'Loading job sites…')]);
  const live = el('div', { class: 'sr-only', 'aria-live': 'polite' });
  const err = el('p', { class: 'field-error', role: 'alert' });
  const root = div('site-panel', [list, err, live]);
  let state: JobSitesState = {};

  const say = (msg: string): void => {
    live.textContent = msg;
  };
  const fail = (msg: string): void => {
    err.textContent = msg;
  };

  const toggle = (site: JobSite, on: boolean): void => {
    err.textContent = '';
    if (on) {
      // Must run inside the click: Chrome only shows its permission prompt in direct response to a gesture.
      const request = ext()?.permissions?.request?.({ origins: site.origins, permissions: ['cookies'] });
      busy.add(site.id);
      paint(state);
      void Promise.resolve(request)
        .then(async granted => {
          if (!granted) {
            fail(`${site.name} was not turned on: Chrome’s access request was declined.`);
            return;
          }
          state = await ask({ action: 'enable', id: site.id });
          say(`${site.name} turned on.`);
          options.onChange?.();
        })
        .catch(e => fail(e instanceof Error ? e.message : String(e)))
        .finally(() => {
          busy.delete(site.id);
          paint(state);
        });
    } else {
      busy.add(site.id);
      paint(state);
      void (async () => {
        try {
          state = await ask({ action: 'disable', id: site.id });
          // Give the access back. The cookies permission stays while any other site still uses it.
          const stillOn = JOB_SITES.some(s => s.id !== site.id && state[s.id]?.enabled);
          await chrome.permissions
            ?.remove?.({ origins: site.origins, ...(stillOn ? {} : { permissions: ['cookies'] }) })
            .catch(() => false);
          say(`${site.name} turned off and its access removed.`);
          options.onChange?.();
        } catch (e) {
          fail(e instanceof Error ? e.message : String(e));
        } finally {
          busy.delete(site.id);
          paint(state);
        }
      })();
    }
  };

  const row = (site: JobSite): HTMLElement => {
    const s = state[site.id];
    const st = statusOf(site, s);
    const on = !!s?.enabled;
    const working = busy.has(site.id) || s?.session === 'checking';
    const sw = el('input', {
      type: 'checkbox',
      role: 'switch',
      class: 'switch',
      'aria-label': `Search ${site.name}`,
      ...(on ? { checked: true } : {}),
      ...(busy.has(site.id) ? { disabled: true } : {}),
    }) as HTMLInputElement;
    sw.addEventListener('change', () => toggle(site, sw.checked));

    const actions: HTMLElement[] = [];
    if (on && !site.noAccount && s?.session !== 'signed-in') {
      const signIn = el('button', { type: 'button', class: 'btn btn-sm btn-primary' }, [`Sign in on ${site.name}`, icon('external', 13)]);
      signIn.addEventListener('click', () => void ask({ action: 'openLogin', id: site.id }).catch(e => fail(String(e))));
      actions.push(signIn);
    }
    // Also when a check says signed out: the person can see their own signed-in tab, and the checks can be wrong.
    if (on && !site.noAccount && (s?.session === 'unknown' || s?.session === 'signed-out')) {
      const confirm = el('button', { type: 'button', class: 'btn btn-sm' }, ['I’m signed in']);
      confirm.addEventListener('click', () => {
        busy.add(site.id);
        paint(state);
        void ask({ action: 'confirm', id: site.id })
          .then(next => {
            state = next;
            say(`${site.name} marked as signed in.`);
            options.onChange?.();
          })
          .catch(e => fail(e instanceof Error ? e.message : String(e)))
          .finally(() => {
            busy.delete(site.id);
            repaintMounted(state);
          });
      });
      actions.push(confirm);
    }
    if (on) {
      const check = el('button', { type: 'button', class: 'btn btn-sm', ...(working ? { disabled: true } : {}) }, [
        working ? 'Checking…' : 'Check again',
      ]);
      check.addEventListener('click', () => {
        busy.add(site.id);
        paint(state);
        void ask({ action: 'check', id: site.id })
          .then(next => {
            state = next;
            say(`${site.name}: ${statusOf(site, next[site.id]).label}.`);
          })
          .catch(e => fail(e instanceof Error ? e.message : String(e)))
          .finally(() => {
            busy.delete(site.id);
            paint(state);
          });
      });
      actions.push(check);
    }
    if (on && options.sample?.term) {
      const sample = options.sample;
      const tryIt = el('button', { type: 'button', class: 'btn btn-sm', ...(busy.has(site.id) ? { disabled: true } : {}) }, [
        `Try “${sample.term.slice(0, 28)}”`,
      ]);
      tryIt.addEventListener('click', () => {
        busy.add(site.id);
        previews.set(site.id, 'Searching in the background work window…');
        paint(state);
        void ask({ action: 'preview', id: site.id, term: sample.term, location: sample.location })
          .then(next => {
            const found =
              (next as JobSitesState & { __preview?: { title: string; company: string; location: string; url: string }[] }).__preview ?? [];
            previews.set(site.id, found.length ? found : 'No listings came back for this search.');
            delete (next as Record<string, unknown>).__preview;
            state = next;
          })
          .catch(e => previews.set(site.id, e instanceof Error ? e.message : String(e)))
          .finally(() => {
            busy.delete(site.id);
            repaintMounted(state);
          });
      });
      actions.push(tryIt);
    }
    const preview = previews.get(site.id);
    const previewNode =
      !on || !preview
        ? null
        : typeof preview === 'string'
          ? text('p', 'site-preview-note', preview)
          : el(
              'ul',
              { class: 'site-preview' },
              preview.map(p =>
                el('li', {}, [
                  el('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, [p.title]),
                  text('span', 'site-preview-meta', [p.company, p.location].filter(Boolean).join(' · ')),
                ]),
              ),
            );

    return div(`site-row${on ? ' is-on' : ''}`, [
      el('span', { class: 'site-mono', style: `--site:${site.accent}`, 'aria-hidden': 'true' }, [site.monogram]),
      div('site-copy', [
        div('site-name-row', [
          text('span', 'site-name', site.name),
          site.maturity === 'beta' ? el('span', { class: 'pill pill-grey site-beta' }, ['Beta']) : null,
          el('span', { class: `site-status tone-${st.tone}` }, [
            st.tone === 'green' ? icon('check', 12) : el('span', { class: 'site-dot' }),
            st.label,
          ]),
        ]),
        text('p', 'site-detail', st.detail),
        actions.length ? div('site-actions', actions) : null,
        previewNode,
      ]),
      el('label', { class: 'switch-wrap', title: on ? `Stop searching ${site.name}` : `Search ${site.name}` }, [sw]),
    ]);
  };

  function paint(next: JobSitesState): void {
    state = next;
    list.replaceChildren(...JOB_SITES.map(row));
  }

  mounted.add({ root, paint });
  void ask({ action: 'list' })
    .then(paint)
    .catch(e => {
      paint({});
      fail(e instanceof Error ? e.message : String(e));
    });
  // Someone may have signed in while this screen was closed; look again, quietly and at most once a minute, since
  // the screen re-renders on every refresh.
  if (Date.now() - lastAutoCheck > 60_000) {
    lastAutoCheck = Date.now();
    void ask({ action: 'check' }).catch(() => undefined);
  }
  return root;
}
