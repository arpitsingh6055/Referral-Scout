/**
 * A ChatGPT reply that talks about a form's "verify you are human" box, or a "rate limit", is the conversation, not a
 * warning from ChatGPT. It used to stop the fill with "HALT: Site security or rate-limit warning" (13 Dec 2026).
 */
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('ignores warnings inside the ChatGPT conversation, and still stops on one outside it', async () => {
  vi.stubGlobal('location', { hostname: 'chatgpt.com', pathname: '/c/123' });
  Element.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList;
  };
  // jsdom has no innerText, which the guard reads.
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? '';
    },
  });
  const { guard } = await import('../src/content/dom');
  const signal = new AbortController().signal;
  document.body.innerHTML = `<main><div data-virtualized-turn><div role="status">Thinking: the form has a "verify you are human" box and may rate limit retries.</div></div></main>`;
  expect(() => guard(signal)).not.toThrow();
  document.body.innerHTML += `<div role="alert">Too many requests. Please try again later.</div>`;
  expect(() => guard(signal)).toThrow(/rate-limit warning/);
});
