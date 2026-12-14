/**
 * Choosing which AI answers: ChatGPT, Gemini or Claude, one tap wherever the person is (side panel Home and Settings,
 * the dashboard's sidebar and Settings). The same steps everywhere: ask the browser for the site while the click is
 * still the person's own (Chrome only shows its prompt inside a click), then tell the background, which saves the
 * choice and turns the site's page script on.
 */
import { AI_SERVICES, AI_SITES, type AiService } from '../shared/ai-sites';

export interface AiSwitchResult {
  ok: boolean;
  message?: string;
  error?: string;
}

/** Asks the browser for Gemini's or Claude's site; null when allowed (ChatGPT's is always allowed). From a click only. */
export async function askAiSiteAccess(service: AiService): Promise<string | null> {
  const site = AI_SITES[service];
  if (service === 'chatgpt' || !chrome.permissions?.request) return null;
  const allowed = await chrome.permissions.request({ origins: [site.match] }).catch(() => false);
  return allowed ? null : `Referral Scout was not allowed on ${new URL(site.origin).host}, so nothing changed.`;
}

/** Call straight from a click handler, before any other await, or Chrome will not show its permission prompt. */
export async function switchAi(service: AiService): Promise<AiSwitchResult> {
  const refused = await askAiSiteAccess(service);
  if (refused) return { ok: false, error: refused };
  const res = (await chrome.runtime?.sendMessage?.({ kind: 'workspace', action: 'setAiService', service }).catch((e: unknown) => ({
    ok: false,
    error: e instanceof Error ? e.message : String(e),
  }))) as AiSwitchResult | undefined;
  return res ?? { ok: false, error: 'The extension did not answer. Reload it from chrome://extensions and try again.' };
}

/**
 * Three buttons in a row, the chosen one pressed. `onPick` gets the service and does the switching (so each screen
 * can show its own busy state and messages); a press on the one already chosen does nothing.
 */
export function aiSwitchControl(
  current: AiService,
  onPick: (service: AiService) => void,
  classes: { group: string; button: string } = { group: 'ai-switch', button: 'ai-switch-btn' },
): HTMLElement {
  const group = document.createElement('div');
  group.className = classes.group;
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Which AI answers');
  for (const service of AI_SERVICES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = classes.button;
    b.textContent = AI_SITES[service].name;
    b.dataset.service = service;
    b.setAttribute('aria-pressed', String(service === current));
    b.title =
      service === current
        ? `${AI_SITES[service].name} answers every AI question now`
        : `Use ${AI_SITES[service].name} for every AI question (you stay signed in at ${new URL(AI_SITES[service].origin).host})`;
    b.addEventListener('click', () => {
      if (service !== current) onPick(service);
    });
    group.append(b);
  }
  return group;
}
