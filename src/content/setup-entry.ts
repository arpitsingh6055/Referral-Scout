/**
 * The one thing Referral Scout puts on a LinkedIn page before setup is finished: a slim "Finish setup" tab on the
 * right edge.
 *
 * Until the person has seen the privacy and LinkedIn-risk screen and set a search goal, the normal on-page controls
 * (Remember, Ask for referrals, the reply copilot, hiring-post bars, the progress HUD) stay off. Showing them early
 * offered actions on LinkedIn to someone who had not yet agreed to the risk those actions carry, and scattered four
 * unexplained buttons over the page. This replaces all of them with a single, clearly labelled way back into setup.
 *
 * It is a closed shadow root styled through constructable stylesheets, the same as the other in-page surfaces, so
 * LinkedIn's CSS cannot reach it and a page security policy that blocks inline styles does not break it.
 */

import { SETUP_STEP_LABEL, type SetupStatus } from '../shared/setup-status';

const HIDE_KEY = 'rs-setup-entry-hidden';

const CSS = `
:host{all:initial;position:fixed;right:0;top:42%;z-index:2147483000;display:block;color-scheme:light;
  font:500 13px/1.4 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
*{box-sizing:border-box;font:inherit}
.wrap{display:flex;align-items:flex-start;flex-direction:row-reverse}
.tab{all:unset;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:10px;width:38px;padding:12px 0 14px;
  border-radius:12px 0 0 12px;background:linear-gradient(180deg,#5b5bf6,#4338ca);color:#fff;
  box-shadow:0 8px 24px rgba(67,56,202,.35),0 1px 2px rgba(0,0,0,.2);transition:width .15s ease, background .15s ease}
.tab:hover{width:42px;background:linear-gradient(180deg,#6366f1,#3730a3)}
.tab:focus-visible{outline:3px solid #a5b4fc;outline-offset:2px}
.logo{display:grid;place-items:center;width:24px;height:24px;border-radius:7px;background:rgba(255,255,255,.18);
  font-weight:800;font-size:13px;letter-spacing:-.02em}
.label{writing-mode:vertical-rl;transform:rotate(180deg);font-weight:650;font-size:12.5px;letter-spacing:.02em;white-space:nowrap}
.dot{width:8px;height:8px;border-radius:50%;background:#fbbf24;box-shadow:0 0 0 3px rgba(251,191,36,.28)}
.card{display:none;width:300px;margin-right:10px;padding:16px;border-radius:14px;background:#fff;color:#1f2937;
  border:1px solid #e5e7eb;box-shadow:0 18px 48px rgba(15,23,42,.18),0 2px 6px rgba(15,23,42,.08)}
.open .card{display:block;animation:in .16s ease-out}
@keyframes in{from{opacity:0;transform:translateX(8px)}to{opacity:1;transform:none}}
.kicker{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#4f46e5}
h2{margin:4px 0 4px;font-size:15.5px;font-weight:700;line-height:1.3;color:#111827}
p{margin:0;color:#4b5563;font-size:12.5px}
ol{list-style:none;margin:12px 0 14px;padding:0;display:grid;gap:8px}
li{display:flex;align-items:center;gap:10px;font-size:13px;color:#111827}
.n{display:grid;place-items:center;flex:0 0 22px;height:22px;border-radius:50%;background:#eef2ff;color:#4338ca;font-weight:700;font-size:11.5px}
.bar{height:6px;border-radius:99px;background:#eef2ff;overflow:hidden;margin-top:12px}
.fill{height:100%;border-radius:99px;background:linear-gradient(90deg,#6366f1,#4338ca)}
.go{all:unset;box-sizing:border-box;cursor:pointer;display:block;width:100%;text-align:center;padding:10px 12px;border-radius:10px;background:#4f46e5;color:#fff;font-weight:650}
.go:hover{background:#4338ca}.go:focus-visible{outline:3px solid #a5b4fc;outline-offset:2px}
.row{display:flex;justify-content:space-between;align-items:center;margin-top:10px}
.link{all:unset;cursor:pointer;color:#6b7280;font-size:12px;padding:4px 2px}.link:hover{color:#111827;text-decoration:underline}
.link:focus-visible{outline:2px solid #a5b4fc}
.fine{font-size:11.5px;color:#6b7280}
.err{color:#b91c1c;font-size:12px;margin-top:8px;display:none}
`;

let host: HTMLElement | null = null;
let rootEl: HTMLElement | null = null;
let listEl: HTMLOListElement | null = null;
let fillEl: HTMLElement | null = null;
let leftEl: HTMLElement | null = null;
let errEl: HTMLElement | null = null;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

function build(): void {
  host = document.createElement('referral-scout-setup');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  shadow.adoptedStyleSheets = [sheet];

  rootEl = make('div', 'wrap');
  const tab = make('button', 'tab');
  tab.type = 'button';
  tab.setAttribute('aria-label', 'Finish setting up Referral Scout');
  tab.setAttribute('aria-expanded', 'false');
  tab.append(make('span', 'logo', 'R'), make('span', 'label', 'Finish setup'), make('span', 'dot'));

  const card = make('div', 'card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Finish setting up Referral Scout');
  leftEl = make('div', 'kicker', 'Referral Scout · setup');
  const h = make('h2', '', 'Finish setup to use Referral Scout on LinkedIn');
  const p = make(
    'p',
    '',
    'Its LinkedIn tools stay off until you have reviewed how your data is used and set what you are looking for. It takes about two minutes.',
  );
  const bar = make('div', 'bar');
  fillEl = make('div', 'fill');
  bar.append(fillEl);
  listEl = make('ol');
  const go = make('button', 'go', 'Continue setup');
  go.type = 'button';
  errEl = make('div', 'err');
  const row = make('div', 'row');
  const hide = make('button', 'link', 'Hide on this tab');
  hide.type = 'button';
  row.append(make('span', 'fine', 'Nothing runs until you finish.'), hide);
  card.append(leftEl, h, p, bar, listEl, go, errEl, row);
  rootEl.append(tab, card);
  shadow.append(rootEl);

  const setOpen = (open: boolean): void => {
    rootEl?.classList.toggle('open', open);
    tab.setAttribute('aria-expanded', String(open));
  };
  tab.addEventListener('click', () => setOpen(!rootEl?.classList.contains('open')));
  card.addEventListener('keydown', e => {
    e.stopPropagation(); // LinkedIn binds global shortcuts; keystrokes in here must not reach them
    if (e.key === 'Escape') {
      setOpen(false);
      tab.focus();
    }
  });
  go.addEventListener('click', async () => {
    go.textContent = 'Opening…';
    try {
      const reply = (await chrome.runtime.sendMessage({ type: 'HUD_ACTION_OPEN_WORKBENCH', route: 'welcome' })) as
        { ok?: boolean; error?: string } | undefined;
      if (!reply?.ok) throw new Error(reply?.error || 'no answer');
      setOpen(false);
    } catch {
      if (errEl) {
        errEl.textContent = 'Referral Scout did not respond. Click its icon in the toolbar to continue setup.';
        errEl.style.display = 'block';
      }
    } finally {
      go.textContent = 'Continue setup';
    }
  });
  hide.addEventListener('click', () => {
    try {
      sessionStorage.setItem(HIDE_KEY, '1');
    } catch {
      /* storage blocked: hiding still works for this page view */
    }
    removeSetupEntry();
  });
}

function paint(status: SetupStatus): void {
  if (!listEl || !fillEl) return;
  const total = 2;
  const done = total - status.remaining.length;
  fillEl.style.width = `${Math.max(8, Math.round((done / total) * 100))}%`;
  listEl.replaceChildren(
    ...status.remaining.map((step, i) => {
      const li = make('li');
      li.append(make('span', 'n', String(i + 1)), make('span', '', SETUP_STEP_LABEL[step]));
      return li;
    }),
  );
  if (leftEl) leftEl.textContent = `Referral Scout · ${status.remaining.length} ${status.remaining.length === 1 ? 'step' : 'steps'} left`;
}

/** Shows (or refreshes) the entry. Does nothing outside the top LinkedIn frame or after "Hide on this tab". */
export function showSetupEntry(status: SetupStatus): void {
  if (window.top !== window || !location.hostname.endsWith('linkedin.com')) return;
  try {
    if (sessionStorage.getItem(HIDE_KEY) === '1') return;
  } catch {
    /* ignore */
  }
  if (!host) build();
  paint(status);
  if (host && !host.isConnected) (document.body ?? document.documentElement).append(host);
}

export function removeSetupEntry(): void {
  host?.remove();
}
