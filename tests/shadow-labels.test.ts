/**
 * SmartRecruiters' one-click form (Dr. Reddy's, 12 Dec 2026) draws each control inside a custom element's shadow
 * tree and keeps its question outside it. Every question was sent unnamed, so the panel asked the person
 * "What field label and selectable options are displayed?" fourteen times, and a choice read as "1 or 0".
 */
import { expect, it, vi } from 'vitest';
import type { ApplyApi } from '../src/content/apply';
import { askedAs } from '../src/shared/apply';

it('names a control drawn inside a custom element by the question beside it, and its choices by their own words', async () => {
  Element.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList;
  };
  Element.prototype.scrollIntoView = function () {};
  document.body.innerHTML = `
    <form>
      <div class="question"><label class="q-label">Please select your gender *</label><x-auto id="g"></x-auto><p>This field is required.</p></div>
      <div class="question"><x-auto id="n"><span slot="label">What is your notice period?</span></x-auto></div>
      <div class="question"><p>Which institute did you attend?</p>
        <x-radio id="r1">IMT Ghaziabad</x-radio><x-radio id="r2">Other</x-radio>
      </div>
      <button type="submit">Next</button>
    </form>`;
  for (const id of ['g', 'n']) {
    const root = document.getElementById(id)!.attachShadow({ mode: 'open' });
    root.innerHTML = `<div class="wrap"><slot name="label"></slot><input type="text" role="combobox" placeholder="Search" required /></div>`;
  }
  for (const [id, v] of [
    ['r1', '1'],
    ['r2', '0'],
  ] as const) {
    const root = document.getElementById(id)!.attachShadow({ mode: 'open' });
    root.innerHTML = `<input type="radio" name="inst-${id}" value="${v}" /><slot></slot>`;
  }
  delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
  vi.resetModules();
  await import('../src/content/apply');
  const api = (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
  const labels = api.scan().form.map(f => [f.label, f.options ?? []]);
  expect(labels).toEqual(
    expect.arrayContaining([
      ['Please select your gender', []],
      ['What is your notice period?', []],
    ]),
  );
  const choices = labels.filter(([, o]) => (o as string[]).length).flatMap(([, o]) => o as string[]);
  expect(choices).toEqual(expect.arrayContaining(['IMT Ghaziabad', 'Other']));
  expect(choices).not.toContain('1');
});

it('never asks the person about the page itself, and prefers the page’s own words', () => {
  expect(askedAs('Please select your gender *', 'Your gender?')).toBe('Please select your gender');
  expect(askedAs('', 'What field label and selectable options are displayed?')).toBe(
    'A required field Referral Scout could not read. Answer it on the page.',
  );
  expect(askedAs('Search', 'What is the displayed question or field label?')).toBe(
    'A required field Referral Scout could not read. Answer it on the page.',
  );
  expect(askedAs('1', 'Which of the displayed options, 1 or 0, corresponds to IMT Ghaziabad?')).toBe(
    'A required field Referral Scout could not read. Answer it on the page.',
  );
  expect(askedAs('', 'Your notice period?')).toBe('Your notice period?');
});
