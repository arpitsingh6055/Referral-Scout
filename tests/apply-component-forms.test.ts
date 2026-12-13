// @vitest-environment jsdom
/**
 * Forms built from component libraries, where the visible label is not tied to the input by `for`. The markup below
 * keeps the structure of Zoho Recruit's careers form as it was on 13 Dec 2026 (novixpert.zohorecruit.in): the label
 * names the field's wrapper by id, the wrapper carries `cx-prop-label`, a city box is a combobox wrapping a text
 * input, and every dropdown keeps a hidden list with its own search box. Until 0.72.3 eight of its fields reached
 * ChatGPT named "rec-form_2496…", City, State and Zip were missed, and the CAPTCHA box was treated as a question.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApplyApi } from '../src/content/apply';
import { weakLabel } from '../src/background/apply';

const row = (id: string, label: string, field: string, required = false): string => `
  <div class="crc-form-row crc-${id}">
    <label class="crm-from-label" id="crc-label-${id}"><span class="crc-label-text"><span>${label}</span>${
      required ? '<span class="crc-form-mandatory" aria-hidden="true">*</span>' : ''
    }</span></label>
    <div class="crc-form-field">${field}</div>
  </div>`;
const text = (id: string, label: string, tag = 'crux-text-component'): string =>
  `<${tag} id="${id}" cx-prop-label="${label}"><div class="cxElementValue"><lyte-input id="${id.replace('rec-form_', '')}"><div class="lyteField"><input type="text" id="" name="${id}"></div></lyte-input></div></${tag}>`;
const picklist = (id: string, label: string): string =>
  `<crux-picklist-component id="${id}" cx-prop-label="${label}"><div class="cxElementValue"><lyte-dropdown><div role="combobox" aria-haspopup="listbox"><lyte-drop-button><span>-None-</span></lyte-drop-button></div>
     <lyte-drop-body role="listbox" style="display:none"><input type="text" id="inputId"><lyte-drop-item role="option">Mr.</lyte-drop-item><lyte-drop-item role="option">Ms.</lyte-drop-item></lyte-drop-body></lyte-dropdown></div></crux-picklist-component>`;
const typeahead = (id: string): string =>
  `<crux-text-component id="${id}"><div class="cxElementValue"><div><div><lyte-autocomplete><lyte-dropdown><div role="combobox" aria-haspopup="listbox" tabindex="-1"><lyte-drop-button><lyte-input><div class="lyteField"><input type="text" id="inputId" autocomplete="off"></div></lyte-input></lyte-drop-button></div>
     <lyte-drop-body role="listbox" style="display:none"></lyte-drop-body></lyte-dropdown></lyte-autocomplete></div></div></div></crux-text-component>`;

describe('labels that live on a component, not a <label for>', () => {
  let api: ApplyApi;
  beforeEach(async () => {
    // Laid out unless it, or a box around it, is styled out of the layout (as a browser does).
    Element.prototype.getClientRects = function (this: Element) {
      for (let n: Element | null = this; n; n = n.parentElement)
        if ((n as HTMLElement).style?.display === 'none') return [] as unknown as DOMRectList;
      return [{}] as unknown as DOMRectList;
    };
    document.body.innerHTML = `<form><div role="region" aria-label="Basic Info"><h2>Basic Info</h2>
      ${row('rec-form_3149', 'First Name', picklist('rec-form_3217', 'Salutation') + text('rec-form_3149', 'First Name'))}
      ${row('rec-form_3151', 'Last Name', text('rec-form_3151', 'Last Name'), true)}
      ${row('rec-form_3155', 'Email', text('rec-form_3155', 'Email', 'crux-email-component'))}
      </div><div role="region" aria-label="Address Information"><h2>Address Information</h2>
      ${row('rec-form_3171', 'City', typeahead('rec-form_3171'))}
      ${row('rec-form_3173', 'State/Province', typeahead('rec-form_3173'))}
      </div><div role="region" aria-label="CAPTCHA"><h2>CAPTCHA</h2>
      ${row('rec-form_444333222111', 'CAPTCHA', '<rec-captcha-component id="rec-form_444333222111" cx-prop-label="CAPTCHA"><lyte-input><div><input type="text" name="" placeholder="Type below image text"></div></lyte-input></rec-captcha-component>', true)}
      </div></form>`;
    delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
    vi.resetModules();
    await import('../src/content/apply');
    api = (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
  });

  it('names every field as the person sees it, keeps the required mark and leaves the CAPTCHA alone', () => {
    const form = api.scan().form;
    const labels = form.map(f => f.label);
    expect(labels).toEqual(['Salutation', 'First Name', 'Last Name', 'Email', 'City', 'State/Province', 'CAPTCHA']);
    expect(labels.some(l => /rec-form_/.test(l))).toBe(false);
    expect(form.find(f => f.label === 'Last Name')?.required).toBe(true);
    expect(form.find(f => f.label === 'City')?.kind).toBe('text');
    expect(form.find(f => f.label === 'CAPTCHA')?.sensitive).toBe('captcha');
  });

  it('treats a dropdown showing "-None-" as unanswered and never offers "-None-" as a choice', () => {
    const salutation = api.scan().form.find(f => f.label === 'Salutation');
    expect(salutation?.value ?? '').toBe('');
    expect(salutation?.options ?? []).not.toContain('-None-');
  });
});

describe('a bare "+ Add" under a section heading', () => {
  it('is offered as adding an entry to that section', async () => {
    document.body.innerHTML = `<form>
      <div class="crc-form-row"><input type="text" aria-label="Email"><input type="text" aria-label="Phone"></div>
      <section><h3>Educational Details</h3>
        <button type="button" aria-label="Add an entry to the Educational Details tabular section. 0 of 10 entries added currently.">+ Add</button></section>
      <section><h3>Experience Details</h3><button type="button">+ Add</button></section>
      <section><h3>Notes</h3><button type="button">+ Add</button></section>
    </form>`;
    delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
    vi.resetModules();
    await import('../src/content/apply');
    const fresh = (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
    const actions = (fresh.scan() as unknown as { actions: { label: string }[] }).actions;
    expect(actions.map(a => a.label)).toEqual(['Add education', 'Add Experience']);
  });
});

describe('a field the list alone cannot explain', () => {
  it('is recognised, so its step goes in thinking mode with the page', () => {
    expect(weakLabel('rec-form_249691000000003151')).toBe(true);
    expect(weakLabel('q_7c1f')).toBe(true);
    expect(weakLabel('')).toBe(true);
    expect(weakLabel('Last Name')).toBe(false);
    expect(weakLabel('LinkedIn')).toBe(false);
    expect(weakLabel('Email')).toBe(false);
  });
});

describe('a box that collects skills one at a time', () => {
  it('turns each typed skill into a tag with Enter, without adding a suggestion on top', async () => {
    document.body.innerHTML = `<form><input type="text" aria-label="Email">
      <label id="lbl-skills">Skill Set</label>
      <ul class="skl-selected-skill" aria-labelledby="lbl-skills"><li><input type="text" class="skillset-input" placeholder="Search and add skills"></li></ul></form>`;
    const box = document.querySelector<HTMLInputElement>('.skillset-input')!;
    // As the site does: Enter adds what was typed as a tag before the box, and empties the box.
    box.addEventListener('keydown', e => {
      if ((e as KeyboardEvent).key !== 'Enter' || !box.value.trim()) return;
      const li = document.createElement('li');
      li.textContent = box.value.trim();
      box.parentElement!.before(li);
      box.value = '';
    });
    delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
    vi.resetModules();
    await import('../src/content/apply');
    const fresh = (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
    const field = fresh.scan().form.find(f => /skill/i.test(f.label))!;
    const [r] = await fresh.fill([{ id: field.id, kind: field.kind, value: 'Product Management, SQL' }], []);
    const tags = [...document.querySelectorAll('ul li')].map(li => li.textContent?.trim()).filter(Boolean);
    expect(r?.ok).toBe(true);
    expect(tags).toEqual(['Product Management', 'SQL']);
  }, 20000);
});

describe('the page as the developer log keeps it', () => {
  it('shows what each field holds now, not what the markup started with', async () => {
    document.body.innerHTML = `<form><input id="n" value=""><input type="checkbox" id="c"><select id="s"><option>A</option><option>B</option></select><textarea id="t"></textarea><input type="password" id="p"><script>x()</script></form>`;
    const { liveHtml } = await import('../src/content/apply');
    (document.getElementById('n') as HTMLInputElement).value = 'Asha';
    (document.getElementById('c') as HTMLInputElement).checked = true;
    (document.getElementById('s') as HTMLSelectElement).value = 'B';
    (document.getElementById('t') as HTMLTextAreaElement).value = 'Why me';
    (document.getElementById('p') as HTMLInputElement).value = 'secret';
    const html = liveHtml(document);
    expect(html).toContain('id="n" value="Asha"');
    expect(html).toMatch(/id="c"[^>]*checked/);
    expect(html).toMatch(/<option selected="">B<\/option>/);
    expect(html).toContain('>Why me</textarea>');
    // A password typed on the page is never written into the log, and scripts are left out.
    expect(html).not.toContain('secret');
    expect(html).not.toContain('<script');
  });
});

describe('Zoho month and year pickers', () => {
  // Laid out as on a Zoho Recruit careers form: two pickers per date, each showing its choice, and a hidden
  // "Loading" note after each. Read once the dates were chosen, the year picker took the month beside it as its name.
  const picker = (id: string, shows: string) =>
    `<rec-dropdown id="${id}"><lyte-dropdown id="cxd-${id}"><div class="lyteDummyEventContainer" tabindex="0" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="cxdby-${id}"><lyte-drop-button><span class="lyteDropdownLabel">${shows}</span></lyte-drop-button></div><div class="lyteLoadMsg" style="display:none;">Loading</div></lyte-dropdown></rec-dropdown>`;
  const page = (m1: string, y1: string, m2: string, y2: string) => `<form><div class="crc-form-tabularrow"><label>Duration</label>
    <rec-month-range-component cx-prop-label="Duration"><div class="crc-form-duration">
      <rec-month-component id="r_from"><div class="crc-form-durationfield">${picker('r_from_month', m1)}${picker('r_from_year', y1)}</div></rec-month-component>
      <span>To</span>
      <rec-month-component id="r_to"><div class="crc-form-durationfield">${picker('r_to_month', m2)}${picker('r_to_year', y2)}</div></rec-month-component>
    </div></rec-month-range-component></div></form>`;
  const read = async (html: string): Promise<string[]> => {
    Element.prototype.getClientRects = function (this: Element) {
      for (let n: Element | null = this; n; n = n.parentElement)
        if ((n as HTMLElement).style?.display === 'none') return [] as unknown as DOMRectList;
      return [{}] as unknown as DOMRectList;
    };
    document.body.innerHTML = html;
    delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
    vi.resetModules();
    await import('../src/content/apply');
    return (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply.scan().form.map(f => f.label);
  };
  it('keeps their names once they show a choice, so a filled page is not read as a new step', async () => {
    const fresh = await read(page('Month', 'Year', 'Month', 'Year'));
    const filled = await read(page('Jun', '2019', 'Jun', '2023'));
    expect(fresh).toEqual(['Duration from month', 'Duration from year', 'Duration to month', 'Duration to year']);
    expect(filled).toEqual(fresh);
  });
});
