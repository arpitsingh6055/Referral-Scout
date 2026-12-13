/**
 * ChatGPT's page driver comes with the manifest. Gemini and Claude are optional sites, asked for only when the person
 * picks one, so their driver is registered here once the browser allows the site, and removed if access is taken back.
 * Registered scripts survive browser restarts; this runs at start-up and whenever the choice changes.
 */
import { AI_SITES, type AiService } from '../../shared/ai-sites';

const OPTIONAL: AiService[] = ['gemini', 'claude'];
const scriptId = (service: AiService) => `ai-site-${service}`;

export async function syncAiSiteScripts(): Promise<void> {
  const scripting = chrome.scripting;
  if (!scripting?.registerContentScripts || !chrome.permissions?.contains) return;
  const registered = new Set((await scripting.getRegisteredContentScripts().catch(() => [])).map(s => s.id));
  for (const service of OPTIONAL) {
    const id = scriptId(service);
    const allowed = await chrome.permissions.contains({ origins: [AI_SITES[service].match] }).catch(() => false);
    if (allowed && !registered.has(id))
      await scripting
        .registerContentScripts([{ id, matches: [AI_SITES[service].match], js: ['health.js'], runAt: 'document_idle', allFrames: false }])
        .catch(() => undefined);
    if (!allowed && registered.has(id)) await scripting.unregisterContentScripts({ ids: [id] }).catch(() => undefined);
  }
}
