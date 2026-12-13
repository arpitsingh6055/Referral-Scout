/** Settings: developer mode, and the log it keeps, downloadable as one zip. */
import { accordion, button, node, notify, flags } from './core';
import { buildDevLogZip, clearDevLog, devLog, devLogStats, devMode, readDevLog, setDevMode } from '../shared/devlog';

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
