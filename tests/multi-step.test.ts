/** The person can move a multi-page form on themselves; the page tells the extension so it follows. */
import { expect, it, vi } from 'vitest';
import type { ApplyApi } from '../src/content/apply';

it('reports a new step once when the site shows its next page, and nothing while the person types', async () => {
  const sendMessage = vi.fn(() => Promise.resolve());
  (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { id: 'ext', sendMessage } };
  document.body.innerHTML = `<form><h2>Step 1: Contact</h2><label for="n">Name</label><input id="n"></form>`;
  delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
  delete (globalThis as { __rsStepWatch?: unknown }).__rsStepWatch;
  vi.resetModules();
  await import('../src/content/apply');
  const api = (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
  api.watchSteps!();
  api.watchSteps!(); // a second read does not add a second watcher
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  // Typing is not a new step.
  (document.getElementById('n') as HTMLInputElement).value = 'Arpit';
  document.getElementById('n')!.setAttribute('data-x', '1');
  await wait(1100);
  expect(sendMessage).not.toHaveBeenCalled();
  // The site's Next replaces the step.
  document.querySelector('form')!.innerHTML = `<h2>Step 2: Experience</h2><label for="c">Company</label><input id="c">`;
  await wait(1100);
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenCalledWith({ kind: 'apply-page-changed' });
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
}, 10000);

it('stops watching, without an uncaught error, once the extension is reloaded under an open tab', async () => {
  // Chrome throws "Extension context invalidated" synchronously from sendMessage in a stale content script. On the
  // LinkedIn feed this fired on every DOM change and filled the extension's Errors page (12 Dec 2026).
  const sendMessage = vi.fn(() => {
    throw new Error('Extension context invalidated.');
  });
  (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { id: 'ext', sendMessage } };
  document.body.innerHTML = `<form><h2>Step 1</h2><input id="n"></form>`;
  delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
  delete (globalThis as { __rsStepWatch?: unknown }).__rsStepWatch;
  vi.resetModules();
  await import('../src/content/apply');
  const api = (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
  const uncaught: unknown[] = [];
  const onError = (e: ErrorEvent) => uncaught.push(e.error);
  addEventListener('error', onError);
  api.watchSteps!();
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  document.querySelector('form')!.innerHTML = '<h2>Step 2</h2><input id="c"><input id="d">';
  await wait(1100);
  const tried = sendMessage.mock.calls.length;
  expect(tried).toBeGreaterThan(0);
  document.querySelector('form')!.innerHTML = '<h2>Step 3</h2>';
  await wait(1100);
  removeEventListener('error', onError);
  expect(uncaught).toEqual([]);
  expect(sendMessage).toHaveBeenCalledTimes(tried); // the watcher stopped itself after the first failure
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
}, 10000);

it('sends ChatGPT the part of the page around the form, not the menus, footer and other listings', async () => {
  (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { id: 'ext', sendMessage: vi.fn() } };
  const rects = Element.prototype.getClientRects;
  Element.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList; // jsdom does no layout; treat every element as on screen
  };
  const filler = (word: string) => Array.from({ length: 400 }, (_, i) => `<a href="/${word}/${i}">${word} link ${i}</a>`).join('');
  document.body.innerHTML = `<nav>${filler('menu')}</nav>
    <main><section><h2>Your application</h2><p>${'Answer the questions below. '.repeat(80)}</p>
      <form><label for="n">Full name</label><input id="n"><label for="e">Email</label><input id="e" type="email"></form></section></main>
    <footer>${filler('footer')}</footer>`;
  delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
  vi.resetModules();
  await import('../src/content/apply');
  const api = (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
  api.scan();
  const html = api.pageHtml!();
  expect(html).toContain('Your application');
  expect(html).toContain('Full name');
  expect(html).not.toContain('menu link');
  expect(html).not.toContain('footer link');
  Element.prototype.getClientRects = rects;
  delete (globalThis as unknown as { chrome?: unknown }).chrome;
});
