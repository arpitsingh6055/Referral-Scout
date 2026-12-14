/** Settings: developer mode, and the log it keeps, downloadable as one zip. */
import { accordion, button, node, notify, flags } from './core';
import { buildDevLogZip, clearDevLog, DEV_MODE_KEY, devLog, devLogStats, devMode, readDevLog, setDevMode } from '../shared/devlog';

const size = (chars: number): string =>
  chars > 1_000_000 ? `${(chars / 1_000_000).toFixed(1)} MB` : chars > 1000 ? `${Math.round(chars / 1000)} kB` : `${chars} B`;

export function buildDevMode(): HTMLElement {
  const { box, body } = accordion('developer', 'Developer mode', '');
  const chip = box.querySelector('summary')!;
  const badge = node('span', '…', 'chip');
  chip.append(badge);

  const label = node('label', '', 'dev-toggle');
  const toggle = node('input');
  toggle.type = 'checkbox';
  label.append(toggle, node('span', 'Keep a full log of every application fill'));
  const stats = node('p', '', 'fine');
  stats.setAttribute('aria-live', 'polite');

  const refresh = async (): Promise<void> => {
    const on = await devMode();
    toggle.checked = on;
    badge.textContent = on ? 'on' : 'off';
    const s = await devLogStats().catch(() => ({ entries: 0, chars: 0, runs: 0 }));
    stats.textContent = s.entries
      ? `${s.entries} log files from ${s.runs} application run${s.runs === 1 ? '' : 's'} (${size(s.chars)}), kept on this computer only.`
      : on
        ? 'Nothing logged yet. Fill an application and its log appears here.'
        : 'Nothing logged.';
  };
  toggle.addEventListener('change', () => {
    flags.dirty = false;
    void setDevMode(toggle.checked)
      .then(refresh)
      .then(() =>
        notify(
          'success',
          toggle.checked ? 'Developer mode on: every fill is now logged.' : 'Developer mode off. Logs kept until you clear them.',
        ),
      );
  });

  const download = button(
    'Download logs (.zip)',
    async () => {
      const entries = await readDevLog();
      if (!entries.length) throw new Error('There is nothing to download yet. Turn on developer mode and fill an application first.');
      const zip = buildDevLogZip(entries, { version: chrome.runtime.getManifest().version, exportedAt: Date.now() });
      const url = URL.createObjectURL(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
      const a = node('a');
      a.href = url;
      a.download = `referral-scout-dev-log-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.zip`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      notify('success', `Downloaded ${entries.length} log files. Open 00-INDEX.md first.`);
      flags.spoke = true;
    },
    'btn',
  );
  const clear = button(
    'Clear logs',
    async () => {
      await clearDevLog();
      await refresh();
      notify('success', 'Logs cleared.');
      flags.spoke = true;
    },
    'btn ghost',
  );
  const row = node('div', '', 'row');
  row.append(download, clear);
  body.append(
    node(
      'p',
      'For finding out why a form was filled wrong. Each fill is recorded step by step: the fields read and the whole page, exactly what was sent to ChatGPT (message and attached file), its reply, how the reply was read, what was done on the page and what each field held afterwards, and the page after the changes. The download is one zip with a master index.',
      'card-sub',
    ),
    label,
    stats,
    row,
    node(
      'p',
      'The log holds your CV text, answers and the pages you filled. It never leaves this computer unless you share the zip.',
      'field-help',
    ),
  );
  box.addEventListener('toggle', () => {
    if (box.open) void refresh();
  });
  void refresh();
  return box;
}

/**
 * Developer mode: what the person is actually shown, recorded whenever it changes, so it can be laid beside what the
 * worker logged (the jobs found and their order, a fill's answers) and any difference between the two is visible.
 * Text only, one entry per settled change (a change that is still moving is waited out), and an identical screen is
 * not recorded twice.
 */
export function watchShownInApp(surface: 'side panel' | 'dashboard', facts: () => unknown = () => undefined): void {
  let last = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const record = async (): Promise<void> => {
    if (!(await devMode())) return;
    const main = document.querySelector('main') ?? document.body;
    const text = (main as HTMLElement).innerText.replace(/\n{3,}/g, '\n\n').trim();
    const tab = document.querySelector('[aria-selected="true"], [aria-pressed="true"]')?.textContent?.trim() ?? '';
    const key = `${tab}\n${text}`;
    if (key === last) return;
    last = key;
    const lines = text.split('\n').filter(Boolean);
    await devLog({
      kind: 'shown',
      title: `${surface}${tab ? ` · ${tab}` : ''} · ${lines[0]?.slice(0, 60) ?? ''}`,
      ext: 'md',
      body: `# Shown in the ${surface}${tab ? ` (${tab})` : ''}\n\nAt ${new Date().toISOString()}.\n\n## Text on screen\n\n${text}\n\n## The data it was drawn from\n\n\`\`\`json\n${JSON.stringify(facts() ?? null, null, 2)}\n\`\`\`\n`,
    });
  };
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void record(), 1500);
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
}

/** The words a person would use for the control they touched: its own label, else the nearest heading. */
function controlName(node: Element): string {
  const own =
    node.getAttribute('aria-label') ||
    (node as HTMLInputElement).labels?.[0]?.textContent ||
    (node.id ? document.querySelector(`label[for="${CSS.escape(node.id)}"]`)?.textContent : '') ||
    node.getAttribute('title') ||
    node.getAttribute('placeholder') ||
    (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement
      ? ''
      : ((node as HTMLElement).innerText ?? node.textContent)) ||
    '';
  return own.replace(/\s+/g, ' ').trim().slice(0, 120);
}
/** Where on screen: the card or section heading the control sits under. */
function placeOf(node: Element): string {
  for (let n: Element | null = node; n; n = n.parentElement) {
    const h = n.querySelector?.(':scope > h1, :scope > h2, :scope > h3, :scope > header h2, :scope > header h3, :scope > summary');
    if (h?.textContent?.trim() && !h.contains(node)) return h.textContent.replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  return '';
}

/**
 * Developer mode: every click, choice and typed setting the person makes in this page, and every request the page
 * sends the extension because of it, with the answer and how long it took. Passwords are never recorded.
 */
export function watchYourActions(surface: 'side panel' | 'dashboard', where: () => string = () => ''): void {
  const at = (): string => [surface, where()].filter(Boolean).join(' · ');
  // A request is the person's doing when it follows their click or change closely; the page's own refreshing is not.
  let lastAction = 0;
  document.addEventListener(
    'click',
    event => {
      lastAction = Date.now(); // now, before the click's own handlers send anything
      void devMode().then(on => {
        if (!on) return;
        const target = event.target instanceof Element ? event.target : null;
        const node = target?.closest('button, a, [role="button"], [role="tab"], [role="menuitem"], summary, label, input, select');
        if (!node) return;
        const name = controlName(node);
        void devLog({
          kind: 'click',
          title: `${at()} · ${name || node.tagName.toLowerCase()}`,
          ext: 'json',
          body: {
            surface,
            screen: where(),
            control: node.tagName.toLowerCase() + (node.getAttribute('role') ? `[role=${node.getAttribute('role')}]` : ''),
            name,
            under: placeOf(node),
            href: node instanceof HTMLAnchorElement ? node.href : undefined,
            disabled: (node as HTMLButtonElement).disabled || node.getAttribute('aria-disabled') === 'true' || undefined,
          },
        });
      });
    },
    true,
  );
  document.addEventListener(
    'change',
    event => {
      lastAction = Date.now();
      void devMode().then(on => {
        const node = event.target;
        if (!on || !(node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement)) return;
        if (node instanceof HTMLInputElement && node.type === 'password') return;
        const value =
          node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio')
            ? node.checked
            : node instanceof HTMLInputElement && node.type === 'file'
              ? [...(node.files ?? [])].map(f => `${f.name} (${f.size} bytes)`)
              : node instanceof HTMLSelectElement
                ? (node.selectedOptions[0]?.textContent?.trim() ?? node.value)
                : node.value;
        void devLog({
          kind: 'click',
          title: `${at()} · set ${controlName(node) || node.name || 'a field'}`,
          ext: 'json',
          body: { surface, screen: where(), changed: controlName(node) || node.name, under: placeOf(node), value },
        });
      });
    },
    true,
  );
  // What each click asked the extension to do, and the answer. Wrapped once per page, from when developer mode is on.
  let wrapped = false;
  const wrap = (): void => {
    if (wrapped) return;
    wrapped = true;
    wrapRequests(surface, at, where, () => lastAction);
  };
  void devMode().then(on => on && wrap());
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes[DEV_MODE_KEY]?.newValue === true) wrap();
  });
}
function wrapRequests(surface: string, at: () => string, where: () => string, lastAction: () => number): void {
  const runtime = chrome.runtime as unknown as { sendMessage: (...args: unknown[]) => Promise<unknown> };
  const original = runtime.sendMessage.bind(chrome.runtime);
  runtime.sendMessage = (...args: unknown[]): Promise<unknown> => {
    const message = args[0] as { kind?: unknown; action?: unknown } | undefined;
    const started = Date.now();
    const result = original(...args);
    void devMode().then(on => {
      if (!on || !message || typeof message !== 'object') return;
      // Only what follows a click or change of theirs: the page also asks for fresh state every few seconds.
      if (started - lastAction() > 3000 || message.kind === 'ui.toast') return;
      const what = [message.kind, message.action].filter(Boolean).join('.');
      const done = (answer: unknown, error?: unknown): void =>
        void devLog({
          kind: 'request',
          title: `${at()} · ${what}${error ? ' · failed' : ''}`,
          ext: 'json',
          body: {
            surface,
            screen: where(),
            asked: message,
            tookMs: Date.now() - started,
            ...(error ? { error: error instanceof Error ? error.message : String(error) } : { answer: summarize(answer) }),
          },
        });
      Promise.resolve(result).then(
        a => done(a),
        e => done(undefined, e),
      );
    });
    return result;
  };
}
/** Enough of an answer to see what happened, without copying the whole saved state into every entry. */
function summarize(answer: unknown): unknown {
  const text = JSON.stringify(answer ?? null);
  if (text.length <= 4000) return answer;
  const a = answer as Record<string, unknown>;
  return {
    note: `Answer was ${text.length} characters; the main parts are kept.`,
    ok: a?.ok,
    error: a?.error,
    status: (a?.state as { status?: unknown } | undefined)?.status ?? a?.status,
    keys: answer && typeof answer === 'object' ? Object.keys(answer) : undefined,
  };
}
