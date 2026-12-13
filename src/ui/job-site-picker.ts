/**
 * "Search on": the job sites a search covers, switched on and off in one tap, in the side panel.
 *
 * Until 13 Dec 2026 this lived only in the dashboard's Settings, several screens deep, so trying Google Jobs for one
 * search and Naukri for the next meant a trip there each time. Here it sits next to the button that starts a search.
 *
 * Turning a site on asks Chrome for access to that site, and Chrome only shows its prompt from the click itself, so
 * the request is made first thing in the click handler. A site that needs an account and is not signed in gets a
 * "Sign in" link that opens the site's own sign-in page in a normal tab; Referral Scout never sees a password.
 */
import { JOB_SITES, JOB_SITES_KEY, type JobSite, type JobSitesState } from '../shared/job-sites';
import { node } from './core';

/** Shown first and suggested: they cover the most for a student or graduate in India. */
const FIRST: string[] = ['google', 'internshala', 'naukri'];
/** More than this many sites, and each search title waits on every one of them. */
export const SUGGESTED_MAX = 3;

const ext = (): typeof chrome | undefined => (typeof chrome === 'undefined' ? undefined : chrome);

async function readState(): Promise<JobSitesState> {
  const got = (await ext()
    ?.storage?.local?.get(JOB_SITES_KEY)
    .catch(() => ({}))) as Record<string, unknown> | undefined;
  return (got?.[JOB_SITES_KEY] as JobSitesState | undefined) ?? {};
}

async function ask(request: Record<string, unknown>): Promise<void> {
  const reply = (await ext()
    ?.runtime?.sendMessage({ kind: 'jobSites', ...request })
    .catch(() => undefined)) as { ok?: boolean; error?: string } | undefined;
  if (!reply) throw new Error('Referral Scout is not running. Reload the extension and try again.');
  if (!reply.ok) throw new Error(reply.error ?? 'Something went wrong.');
}

const ordered = (): JobSite[] => [
  ...FIRST.map(id => JOB_SITES.find(s => s.id === id)!).filter(Boolean),
  ...JOB_SITES.filter(s => !FIRST.includes(s.id)),
];

/** What a chip says under its name: nothing when the site is ready, otherwise the one thing to do. */
function stateOf(site: JobSite, state: JobSitesState): 'off' | 'ready' | 'sign-in' | 'checking' {
  const s = state[site.id];
  if (!s?.enabled) return 'off';
  if (site.noAccount || s.session === 'signed-in') return 'ready';
  if (s.session === 'checking') return 'checking';
  return 'sign-in';
}

export function jobSitePicker(): HTMLElement {
  const root = node('div', '', 'site-picker');
  root.setAttribute('data-site-picker', '');
  let state: JobSitesState = {};
  let more = false;
  let error = '';

  const paint = (): void => {
    const on = JOB_SITES.filter(s => state[s.id]?.enabled);
    const label = node('p', 'Search on', 'site-picker-label');
    const chips = node('div', '', 'site-chips');
    const linkedin = node('span', 'LinkedIn', 'site-chip on fixed');
    linkedin.title = 'Always searched: referrals come from LinkedIn.';
    chips.append(linkedin);
    const shown = more ? ordered() : ordered().filter(s => FIRST.includes(s.id) || state[s.id]?.enabled);
    for (const site of shown) {
      const st = stateOf(site, state);
      const chip = node('button', site.name, `site-chip${st === 'off' ? '' : ' on'}${st === 'sign-in' ? ' warn' : ''}`);
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(st !== 'off'));
      chip.title = st === 'sign-in' ? `Sign in to ${site.name} in this browser to include it.` : site.blurb;
      chip.addEventListener('click', () => toggle(site, st === 'off'));
      chips.append(chip);
    }
    if (!more && ordered().some(s => !FIRST.includes(s.id) && !state[s.id]?.enabled)) {
      const all = node('button', 'More sites', 'site-chip more');
      all.type = 'button';
      all.addEventListener('click', () => {
        more = true;
        paint();
      });
      chips.append(all);
    }
    const lines: HTMLElement[] = [];
    for (const site of on.filter(s => stateOf(s, state) === 'sign-in')) {
      const line = node('p', `${site.name} needs you to sign in on the site itself. `, 'site-picker-note warn');
      const link = node('button', `Sign in to ${site.name}`, 'linkish');
      link.type = 'button';
      link.addEventListener('click', () => void ask({ action: 'openLogin', id: site.id }).catch(e => fail(e)));
      line.append(link);
      lines.push(line);
    }
    const advice =
      on.length > SUGGESTED_MAX
        ? `${on.length + 1} sites are on, counting LinkedIn. Each one adds time to every search; 2 or 3 is plenty.`
        : 'Pick 2 or 3. Google Jobs alone covers Naukri, Indeed and companies’ own career pages.';
    lines.push(node('p', advice, `site-picker-note${on.length > SUGGESTED_MAX ? ' warn' : ''}`));
    if (error) lines.push(node('p', error, 'site-picker-note error'));
    root.replaceChildren(label, chips, ...lines);
  };

  const fail = (e: unknown): void => {
    error = e instanceof Error ? e.message : String(e);
    paint();
  };

  const toggle = (site: JobSite, turnOn: boolean): void => {
    error = '';
    if (turnOn) {
      // Must run inside the click: Chrome only shows its access prompt in direct response to one.
      const request = ext()?.permissions?.request?.({
        origins: site.origins,
        ...(site.noAccount ? {} : { permissions: ['cookies'] }),
      });
      void Promise.resolve(request)
        .then(async granted => {
          if (!granted) throw new Error(`${site.name} was not turned on: Chrome’s access request was declined.`);
          await ask({ action: 'enable', id: site.id });
        })
        .catch(fail);
    } else {
      void ask({ action: 'disable', id: site.id })
        .then(async () => {
          const stillOn = JOB_SITES.some(s => s.id !== site.id && state[s.id]?.enabled && !s.noAccount);
          await ext()
            ?.permissions?.remove?.({ origins: site.origins, ...(stillOn || site.noAccount ? {} : { permissions: ['cookies'] }) })
            .catch(() => false);
        })
        .catch(fail);
    }
  };

  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (!root.isConnected && root.dataset.mounted) {
      ext()?.storage?.onChanged?.removeListener(listener);
      return;
    }
    if (area !== 'local' || !(JOB_SITES_KEY in changes)) return;
    state = (changes[JOB_SITES_KEY]?.newValue ?? {}) as JobSitesState;
    paint();
  };
  ext()?.storage?.onChanged?.addListener(listener);
  paint();
  void readState().then(next => {
    root.dataset.mounted = '1';
    state = next;
    paint();
  });
  return root;
}
