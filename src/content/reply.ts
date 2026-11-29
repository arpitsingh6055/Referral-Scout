/**
 * Referral Scout v0.62.0 — Reply DOM Reader & Overlay Disabled (Gate 1 Compliance).
 *
 * Automated reading of LinkedIn messaging DOM threads and overlay injection into
 * LinkedIn messaging are disabled. Users paste conversation text manually into the
 * independent Reply Copilot (`src/shared/reply-copilot.ts` & Workbench People screen).
 */

export interface ThreadMessage {
  mine: boolean;
  text: string;
  at?: string;
}

export interface OpenThread {
  id: string;
  url?: string;
  name: string;
  headline?: string;
  messages: ThreadMessage[];
}

/** LinkedIn messaging DOM reading is disabled under Referral Scout v0.62.0 compliance boundary. */
export function readThread(scope: ParentNode, path: string, chatWindow = false): OpenThread | null {
  void scope;
  void path;
  void chatWindow;
  return null;
}

const installed = globalThis as typeof globalThis & { __referralScoutReply?: boolean };
installed.__referralScoutReply = true;
