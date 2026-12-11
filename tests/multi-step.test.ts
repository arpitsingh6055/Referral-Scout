/** The person can move a multi-page form on themselves; the page tells the extension so it follows. */
import { expect, it, vi } from 'vitest';
import type { ApplyApi } from '../src/content/apply';

it('reports a new step once when the site shows its next page, and nothing while the person types', async () => {
  const sendMessage = vi.fn(() => Promise.resolve());
  (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };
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
