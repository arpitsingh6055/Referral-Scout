export function httpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return /^(https?:)$/.test(u.protocol) && !u.username && !u.password && !/[\s\x00-\x1f\x7f]/.test(value);
  } catch {
    return false;
  }
}

export function cleanData(value: string, limit = 300): string {
  return value
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .slice(0, Math.max(0, Math.min(limit, 2048)))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function data(value: string, limit = 300): string {
  return `<data>${cleanData(value, limit)}</data>`;
}

/**
 * Page text on its way into a prompt, inside a tag the model is told never to take instructions from.
 *
 * `cleanData` escapes for HTML, which is the wrong shape here: `&lt;` in a job description is noise to a model and
 * the 2 KB ceiling is far below a job description. What matters for a prompt is different. Control characters go,
 * because they can hide text from a reviewer reading the same prompt. The tag itself is neutralised, so page text
 * cannot close the envelope early and have the rest read as instructions. Lines that try to address the model
 * directly are marked rather than deleted, so an injection attempt stays visible in the prompt and in any log,
 * instead of being silently rewritten.
 */
export function untrustedBlock(value: string, limit = 8000): string {
  const body = (value ?? '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, ' ')
    .replace(/​|‌|‍|⁠|﻿/g, '')
    .replace(/<\/?\s*untrusted\s*>/gi, '[tag]')
    .slice(0, Math.max(0, limit))
    .replace(
      /^[^\n]{0,80}\b(ignore (all |any |the )?(previous|prior|above|earlier)|disregard (all |any |the )?(previous|prior|above)|system prompt|you are now|new instructions?|override)\b/gim,
      line => `[page text that tries to give instructions] ${line}`,
    );
  return `<untrusted>\n${body}\n</untrusted>`;
}

export function trustedExtension(sender: chrome.runtime.MessageSender, id: string): boolean {
  if (sender.id !== id || (sender.frameId ?? 0) !== 0) return false;
  if (!sender.url) return true;
  try {
    const url = new URL(sender.url);
    const extensionProtocols = ['chrome-extension:', 'extension:', 'edge-extension:'];
    return (
      extensionProtocols.includes(url.protocol) &&
      url.hostname === id &&
      (!sender.origin ||
        (() => {
          try {
            const origin = new URL(sender.origin);
            return extensionProtocols.includes(origin.protocol) && origin.hostname === id;
          } catch {
            return false;
          }
        })()) &&
      // Every extension page allowed to talk to the background. A page missing from this list is rejected
      // silently, which looks to the person like the extension is not running at all.
      ['/options.html', '/sidepanel.html', '/onboarding.html', '/workbench.html', '/service-worker.js'].includes(url.pathname)
    );
  } catch {
    return false;
  }
}

export function trustedSite(sender: chrome.runtime.MessageSender, id: string): boolean {
  if (sender.id !== id || sender.tab?.id === undefined || sender.frameId !== 0 || !sender.url) return false;
  try {
    const url = new URL(sender.url);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      ['linkedin.com', 'www.linkedin.com', 'mail.google.com', 'gemini.google.com', 'chatgpt.com', 'claude.ai'].includes(url.hostname) &&
      (!sender.origin || sender.origin === url.origin)
    );
  } catch {
    return false;
  }
}

/**
 * The "Auto apply" button on a LinkedIn job page is the extension's own page (auto-apply.html) shown in a frame there.
 * Only that page, from this extension, inside a real tab, may start a fill this way: a LinkedIn page cannot send
 * extension messages at all, and every other frame or page is refused.
 */
export function autoApplySender(sender: chrome.runtime.MessageSender, id: string, pageUrl: string): number | undefined {
  if (sender.id !== id || typeof sender.tab?.id !== 'number' || !sender.url) return undefined;
  try {
    const url = new URL(sender.url);
    const page = new URL(pageUrl);
    if (url.protocol !== page.protocol || url.host !== page.host || url.pathname !== page.pathname) return undefined;
  } catch {
    return undefined;
  }
  return sender.tab.id;
}
