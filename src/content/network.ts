import { networkPageCommand, type NetworkPageCommand } from '../shared/network';
import { LINKEDIN_COMPLIANCE_NOTICE, LinkedInRestrictedError } from '../shared/linkedin-boundary';

/**
 * Referral Scout v0.62.0 — LinkedIn Content Automation Disabled (Gate 1 Compliance).
 *
 * Automated LinkedIn DOM scraping, connection invitations, profile traversal, and messaging automation are disabled
 * under Referral Scout's restricted integration boundary. Any command reaching this listener rejects cleanly without
 * querying or mutating the page DOM.
 */

let controller = new AbortController();

async function handle(cmd: NetworkPageCommand, signal: AbortSignal): Promise<never> {
  void cmd;
  void signal;
  throw new LinkedInRestrictedError('people-search-dom', LINKEDIN_COMPLIANCE_NOTICE);
}

const installed = globalThis as typeof globalThis & { __referralScoutNetworkV1?: boolean };
if (!installed.__referralScoutNetworkV1 && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((input: unknown, sender, respond) => {
    if (sender.id !== chrome.runtime.id || (sender.url && sender.url !== chrome.runtime.getURL('service-worker.js'))) return false;
    if (
      sender.origin &&
      !['chrome-extension://', 'extension://', 'edge-extension://'].some(prefix => sender.origin === prefix + chrome.runtime.id)
    ) {
      return false;
    }
    if (input && typeof input === 'object' && 'kind' in input && input.kind === 'network.ping') {
      respond({ ok: false, restricted: true, error: LINKEDIN_COMPLIANCE_NOTICE });
      return false;
    }
    if (input && typeof input === 'object' && 'kind' in input && input.kind === 'network.cancel') {
      controller.abort();
      controller = new AbortController();
      respond({ ok: true });
      return false;
    }
    const parsed = networkPageCommand.safeParse(input);
    if (!parsed.success) return false;
    const cmd = parsed.data;
    void handle(cmd, controller.signal).catch((error: unknown) => {
      respond({
        requestId: cmd.requestId,
        ok: false,
        error: error instanceof Error ? error.message : LINKEDIN_COMPLIANCE_NOTICE,
      });
    });
    return true;
  });
}
installed.__referralScoutNetworkV1 = true;
