/**
 * Gate 1: LinkedIn Restricted Integration Boundary (v0.62.0).
 *
 * LinkedIn prohibits unauthorized scraping, automated connection requests, automated messaging,
 * background monitoring, and automated application submission plugins (LinkedIn User Agreement §8.2).
 *
 * Referral Scout v0.62.0 enforces a strict runtime and manifest boundary:
 *  - No LinkedIn scraping, profile extraction, job crawling, or inbox monitoring
 *  - No automated LinkedIn invitations, follows, DMs, or Easy Apply actions
 *  - No stealth, fingerprint modification, or randomized anti-detection timing
 *
 * Users retain full access to local IndexedDB history, manual contact/job entry, CV/PDF resume
 * parsing, non-LinkedIn ATS portals, Gmail verified email workflows, and the independent Reply Copilot.
 */

export type LinkedInRestrictedAction =
  | 'profile-import-dom'
  | 'job-search-dom'
  | 'people-search-dom'
  | 'alumni-search-dom'
  | 'company-scrape-dom'
  | 'connect-automation'
  | 'follow-automation'
  | 'message-send-automation'
  | 'inbox-scrape-dom'
  | 'reply-dom-monitor'
  | 'reply-dom-inject'
  | 'easy-apply-automation'
  | 'connection-send-dom'
  | 'referral-discovery-dom'
  | 'profile-photo-cdn'
  | 'background-monitoring';

export const LINKEDIN_HOST_RE = /(^|\.)(linkedin\.com|licdn\.com)$/i;

export const LINKEDIN_COMPLIANCE_NOTICE =
  'Automated LinkedIn scraping, messaging, invitations, and Easy Apply automation are disabled in Referral Scout v0.62.0 to protect your account and comply with platform terms. You can still upload your CV or LinkedIn PDF resume, track contacts manually, draft replies in the independent Reply Copilot, and apply on supported ATS portals.';

const REPLACEMENTS: Record<LinkedInRestrictedAction, string> = {
  'profile-import-dom': 'Upload your CV or LinkedIn PDF resume in Profile, or enter profile details manually.',
  'job-search-dom': 'Use Multi-Portal Discovery (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) or paste any job URL manually.',
  'people-search-dom': 'Add contacts manually in People or import exported contact lists.',
  'alumni-search-dom': 'Record alumni contacts manually in People so the budget allocator can prioritize them.',
  'company-scrape-dom': 'Enter company details directly or discover open roles via public employer ATS boards.',
  'connect-automation': 'Copy your approved draft note from Referral Scout and send invitations manually if you choose.',
  'follow-automation': 'Open the employer page yourself; automated LinkedIn follow actions are disabled.',
  'message-send-automation': 'Draft your message in Reply Copilot and copy it, or use verified Gmail outreach.',
  'inbox-scrape-dom': 'Paste conversation messages into Reply Copilot manually, or sync Gmail replies.',
  'reply-dom-monitor': 'Use the independent Reply Copilot in Workbench or the Side Panel by pasting message text.',
  'reply-dom-inject': 'Copy the drafted reply with one click from Reply Copilot.',
  'easy-apply-automation':
    'Apply directly on supported external ATS portals (Greenhouse, Lever, Ashby, Workday, Zoho Recruit, Keka, Darwinbox, etc.).',
  'connection-send-dom': 'Automated LinkedIn connection requests and messaging are disabled under Gate 1 compliance.',
  'referral-discovery-dom': 'Automated LinkedIn referral searches are disabled; add referrers manually in People & use Reply Copilot.',
  'profile-photo-cdn': 'Upload a photo file directly from your device in Application Settings.',
  'background-monitoring': 'Referral Scout no longer monitors LinkedIn tabs or runs background LinkedIn ticks.',
};

export function isLinkedInHost(hostname: string | undefined | null): boolean {
  if (!hostname) return false;
  return LINKEDIN_HOST_RE.test(hostname.trim().toLowerCase().replace(/\.+$/, ''));
}

export function isLinkedInUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    return isLinkedInHost(u.hostname);
  } catch {
    return /(^|\/\/|\.)(linkedin\.com|licdn\.com)(\/|$)/i.test(rawUrl);
  }
}

export class LinkedInRestrictedError extends Error {
  readonly code = 'LINKEDIN_RESTRICTED' as const;
  readonly action: LinkedInRestrictedAction;
  readonly replacementHint: string;

  constructor(action: LinkedInRestrictedAction, detail?: string) {
    const replacementHint = REPLACEMENTS[action];
    super(detail || `Blocked under v0.62.0 LinkedIn compliance boundary (${action}): ${replacementHint}`);
    this.name = 'LinkedInRestrictedError';
    this.action = action;
    this.replacementHint = replacementHint;
  }
}

export function checkLinkedInBoundary(
  action: LinkedInRestrictedAction,
  targetUrl?: string | null,
): { allowed: false; code: 'LINKEDIN_RESTRICTED'; reason: string; replacement: string } | { allowed: true } {
  // All actions classified under LinkedInRestrictedAction are blocked on LinkedIn URLs and when targeting LinkedIn.
  if (targetUrl !== undefined && targetUrl !== null && !isLinkedInUrl(targetUrl)) {
    // Only allow if caller passed an explicit non-LinkedIn URL for an action that is dual-use (like reply-dom-monitor? No, apply/job actions on non-LinkedIn).
    if (action === 'easy-apply-automation' || action === 'job-search-dom' || action === 'profile-import-dom') {
      return { allowed: true };
    }
  }
  const err = new LinkedInRestrictedError(action);
  return {
    allowed: false,
    code: err.code,
    reason: err.message,
    replacement: err.replacementHint,
  };
}

export function assertNotLinkedInUrl(rawUrl: string | undefined | null, action: LinkedInRestrictedAction = 'background-monitoring'): void {
  if (isLinkedInUrl(rawUrl)) {
    throw new LinkedInRestrictedError(action);
  }
}
