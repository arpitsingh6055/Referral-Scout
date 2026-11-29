import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertNotLinkedInUrl,
  checkLinkedInBoundary,
  isLinkedInHost,
  isLinkedInUrl,
  LinkedInRestrictedError,
  type LinkedInRestrictedAction,
} from '../src/shared/linkedin-boundary';
import { registerGmailMessages, gmailConnected } from '../src/background/gmail';
import { updateNetwork } from '../src/background/network';
import { emptyNetwork } from '../src/shared/network';
import { pingUsage } from '../src/background/usage';
import { clearDatabase, closeDatabase } from '../src/storage/database';
import { write } from '../src/storage/state';

afterEach(async () => {
  await clearDatabase();
  await closeDatabase();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Gate 1 — LinkedIn Restricted Integration Boundary', () => {
  it('identifies LinkedIn hosts and URLs without false positives on lookalike domains', () => {
    expect(isLinkedInHost('www.linkedin.com')).toBe(true);
    expect(isLinkedInHost('linkedin.com')).toBe(true);
    expect(isLinkedInHost('media.licdn.com')).toBe(true);
    expect(isLinkedInHost('linkedin.com.evil.test')).toBe(false);
    expect(isLinkedInHost('boards.greenhouse.io')).toBe(false);

    expect(isLinkedInUrl('https://www.linkedin.com/jobs/view/12345/')).toBe(true);
    expect(isLinkedInUrl('https://jobs.lever.co/acme/role')).toBe(false);
    expect(() => assertNotLinkedInUrl('https://www.linkedin.com/in/someone/', 'profile-import-dom')).toThrow(LinkedInRestrictedError);
    expect(() => assertNotLinkedInUrl('https://boards.greenhouse.io/acme/jobs/1', 'profile-import-dom')).not.toThrow();
  });

  it('blocks every automated or DOM-scraping LinkedIn operation uniformly', () => {
    const ops: LinkedInRestrictedAction[] = [
      'profile-import-dom',
      'people-search-dom',
      'connection-send-dom',
      'message-send-automation',
      'inbox-scrape-dom',
      'easy-apply-automation',
      'job-search-dom',
      'referral-discovery-dom',
      'background-monitoring',
    ];
    for (const op of ops) {
      const check = checkLinkedInBoundary(op);
      expect(check.allowed).toBe(false);
      if (!check.allowed) {
        expect(check.code).toBe('LINKEDIN_RESTRICTED');
        expect(check.replacement).toBeTruthy();
      }
    }
    expect(checkLinkedInBoundary('job-search-dom', 'https://boards.greenhouse.io/acme/jobs/1')).toEqual({ allowed: true });
  });
});

describe('v0.62.0 Manifest & Permission Architecture', () => {
  it('ships minimal base permissions with zero host_permissions, content_scripts, or web_accessible_resources', () => {
    const manifestPath = resolve(__dirname, '../manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      manifest_version: number;
      version: string;
      permissions: string[];
      host_permissions?: string[];
      optional_host_permissions?: string[];
      content_scripts?: unknown[];
      web_accessible_resources?: unknown[];
      content_security_policy?: { extension_pages?: string };
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe('0.62.0');
    expect(manifest.host_permissions ?? []).toEqual([]);
    expect(manifest.content_scripts ?? []).toEqual([]);
    expect(manifest.web_accessible_resources ?? []).toEqual([]);
    expect(manifest.permissions).not.toContain('<all_urls>');
    expect(manifest.optional_host_permissions).not.toContain('https://www.linkedin.com/*');
    expect(manifest.content_security_policy?.extension_pages).toContain("script-src 'self'");
  });
});

describe('Extension Security & Zero-PII Telemetry', () => {
  it('rejects untrusted senders on gmail runtime handler and checks optional mail.google.com permission', async () => {
    const listeners: ((msg: unknown, sender: chrome.runtime.MessageSender, sendResponse: (r?: unknown) => void) => boolean)[] = [];
    const contains = vi.fn().mockResolvedValue(false);
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'ext-1',
        onMessage: { addListener: (fn: (typeof listeners)[number]) => listeners.push(fn) },
      },
      permissions: { contains },
      tabs: { query: vi.fn().mockResolvedValue([]) },
    });

    registerGmailMessages();
    expect(listeners).toHaveLength(1);
    const evilSender = { id: 'other-ext', frameId: 0, url: 'https://evil.example/' } as chrome.runtime.MessageSender;
    expect(listeners[0]!({ kind: 'gmail', action: 'connect' }, evilSender, vi.fn())).toBe(false);

    expect(await gmailConnected()).toBe(false);
    expect(contains).toHaveBeenCalledWith({ origins: ['https://mail.google.com/*'] });
  });

  it('sends only anonymous UUID, version, and timestamp on opt-in usage telemetry without LinkedIn handles or PII', async () => {
    await write('network.usage.v1', { consent: true, uid: 'anon-uuid-001', sentAt: 0 });
    await updateNetwork(() => ({
      ...emptyNetwork(),
      usageConsent: true,
      profile: {
        name: 'Private Candidate Name',
        url: 'https://www.linkedin.com/in/private-handle-123/',
        headline: 'Senior Engineer',
        location: 'Bengaluru',
        about: 'Confidential bio',
      },
    }));
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('chrome', {
      runtime: { getManifest: () => ({ version: '0.62.0' }) },
      permissions: { contains: vi.fn().mockResolvedValue(true) },
    });

    await pingUsage();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const bodyText = String(fetchMock.mock.calls[0]![1]?.body ?? '');
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['at', 'uid', 'version']);
    expect(parsed.uid).toBe('anon-uuid-001');
    expect(parsed.version).toBe('0.62.0');
    expect(bodyText).not.toContain('Private Candidate Name');
    expect(bodyText).not.toContain('private-handle-123');
    expect(bodyText).not.toContain('handle');
  });
});
