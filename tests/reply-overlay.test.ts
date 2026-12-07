// @vitest-environment-options { "url": "https://www.linkedin.com/in/jimkim1983/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

describe('reply copilot live overlay detection', () => {
  const originalGetComputedStyle = window.getComputedStyle;
  const OriginalMutationObserver = window.MutationObserver;
  let observers: MutationObserver[] = [];
  let sendMessageMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    observers = [];
    delete (globalThis as { __referralScoutReply?: boolean }).__referralScoutReply;
    // Note: adoptedStyleSheets / CSSStyleSheet in jsdom needs replaceSync support.
    if (typeof CSSStyleSheet !== 'undefined' && !CSSStyleSheet.prototype.replaceSync) {
      CSSStyleSheet.prototype.replaceSync = function () {};
    }
    vi.stubGlobal(
      'MutationObserver',
      class TrackedObserver extends OriginalMutationObserver {
        constructor(cb: MutationCallback) {
          super(cb);
          observers.push(this);
        }
      },
    );
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      if (getComputedStyle(this).display === 'contents') return [] as unknown as DOMRectList;
      return (this.closest('[hidden]') ? [] : [{ left: 10, top: 10, width: 320, height: 400 }]) as unknown as DOMRectList;
    });
    vi.spyOn(window, 'getComputedStyle').mockImplementation((target, pseudo) => {
      const style = originalGetComputedStyle(target, pseudo);
      if (target instanceof HTMLElement && target.style.display === 'contents') {
        return new Proxy(style, {
          get: (obj, prop) => (prop === 'display' ? 'contents' : Reflect.get(obj, prop)),
        });
      }
      return style;
    });
    sendMessageMock = vi.fn().mockResolvedValue({
      ours: false,
      canDraft: true,
      info: { first: 'Jim', job: null, history: '', headline: 'VP Product at Zeta' },
    });
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'test-ext',
        sendMessage: sendMessageMock,
      },
    });
  });

  afterEach(() => {
    for (const obs of observers) obs.disconnect();
    observers = [];
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('detects a New message compose overlay inside a nested shadow root with hashed classes and display:contents', async () => {
    const outerHost = document.createElement('div');
    outerHost.id = 'custom-interop-shell';
    const outerShadow = outerHost.attachShadow({ mode: 'open' });
    const innerHost = document.createElement('div');
    const innerShadow = innerHost.attachShadow({ mode: 'open' });

    const dialogWrapper = el('dialog', { open: '', style: 'display: contents' }, [
      el('section', { class: 'x-compose-card' }, [
        el('header', {}, [el('h2', {}, ['New message'])]),
        el('div', {}, [el('span', {}, ['Jim Kim']), el('button', { type: 'button', 'aria-label': 'Dismiss' }, ['×'])]),
        el('div', {}, [
          el('span', {}, ['Jim Kim']),
          el('span', {}, ['· 1st']),
          el('p', {}, ['Personal Finance | Product, Program | Zeta']),
        ]),
        el('div', { contenteditable: 'plaintext-only', 'aria-label': 'Write a message…' }),
      ]),
    ]);
    innerShadow.append(dialogWrapper);
    outerShadow.append(innerHost);
    document.body.append(el('main', {}, [el('h1', {}, ['Jim Kim'])]), outerHost);

    (await import('../src/content/reply')).startReplyCopilot();
    await vi.advanceTimersByTimeAsync(50);

    expect(document.querySelector('referral-scout-reply')).toBeTruthy();
    expect(sendMessageMock).toHaveBeenCalledWith({
      kind: 'network.thread',
      action: 'sync',
      id: '',
      url: 'https://www.linkedin.com/in/jimkim1983/',
      name: 'Jim Kim',
      headline: 'Personal Finance | Product, Program | Zeta',
      messages: [],
    });
  });

  it('detects a New message compose box inside a same-origin iframe even without classic dialog markup', async () => {
    const iframe = document.createElement('iframe');
    document.body.append(el('main', {}, [el('h1', {}, ['Jim Kim'])]), iframe);
    const frameDoc = iframe.contentDocument!;
    frameDoc.body.append(
      el('section', {}, [
        el('h2', {}, ['New message']),
        el('div', {}, [el('span', {}, ['Jim Kim']), el('button', { type: 'button' }, ['×'])]),
        el('p', {}, ['Jim Kim · 1st']),
        el('p', {}, ['VP Engineering at PayPal']),
        el('div', { contenteditable: 'true', 'aria-label': 'Write a message…' }),
      ]),
    );
    frameDoc.title = 'New message';

    (await import('../src/content/reply')).startReplyCopilot();
    await vi.advanceTimersByTimeAsync(50);

    expect(sendMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'network.thread',
        action: 'sync',
        name: 'Jim Kim',
        headline: 'VP Engineering at PayPal',
        messages: [],
      }),
    );
  });

  it('retries automatically on the next tick when the initial network.thread sync rejects', async () => {
    sendMessageMock.mockRejectedValueOnce(new Error('SW waking up')).mockResolvedValueOnce({
      ours: false,
      canDraft: true,
      info: { first: 'Jim', job: null, history: '' },
    });

    document.body.append(
      el('main', {}, [el('h1', {}, ['Jim Kim'])]),
      el('section', { class: 'x-box' }, [
        el('h2', {}, ['New message']),
        el('div', {}, [el('span', {}, ['Jim Kim']), el('button', { type: 'button', 'aria-label': 'Remove Jim Kim' }, ['×'])]),
        el('div', { contenteditable: 'true', 'aria-label': 'Write a message…' }),
      ]),
    );

    (await import('../src/content/reply')).startReplyCopilot();
    await vi.advanceTimersByTimeAsync(50);
    expect(sendMessageMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1600);
    expect(sendMessageMock).toHaveBeenCalledTimes(2);
  });

  it('detects a light-DOM obfuscated compose overlay with a sibling placeholder and Grammarly shadow widget', async () => {
    const grammarly = document.createElement('grammarly-extension');
    const gramShadow = grammarly.attachShadow({ mode: 'open' });
    gramShadow.append(el('button', { type: 'button' }, ['Grammarly']));

    document.body.append(
      el('main', {}, [el('h1', {}, ['Jim Kim'])]),
      el('div', { class: 'x-floating-shell' }, [
        el('div', {}, [el('span', {}, ['New message'])]),
        el('div', {}, [el('span', {}, ['Jim Kim']), el('button', { type: 'button' }, ['×'])]),
        el('div', {}, [el('p', {}, ['Jim Kim · 1st']), el('p', {}, ['Principal PM at PayPal'])]),
        el('div', { class: 'x-editor-wrap' }, [
          el('div', { 'aria-hidden': 'true' }, ['Write a message…']),
          el('div', { contenteditable: 'true' }),
          grammarly,
        ]),
      ]),
    );

    (await import('../src/content/reply')).startReplyCopilot();
    await vi.advanceTimersByTimeAsync(50);

    expect(sendMessageMock).toHaveBeenCalledWith({
      kind: 'network.thread',
      action: 'sync',
      id: '',
      url: 'https://www.linkedin.com/in/jimkim1983/',
      name: 'Jim Kim',
      headline: 'Principal PM at PayPal',
      messages: [],
    });
  });
});
