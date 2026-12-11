/**
 * Behaviours found failing on live application pages (7 Dec 2026) and fixed in the page script. Each test rebuilds
 * the smallest DOM that reproduces what the real site does.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ApplyApi } from '../src/content/apply';

async function boot(html: string): Promise<ApplyApi> {
  Element.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList;
  };
  Element.prototype.scrollIntoView = function () {};
  document.body.innerHTML = html;
  delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
  vi.resetModules();
  await import('../src/content/apply');
  return (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
}

describe('dropdowns that open on mouseup and search on keyup (Greenhouse, Dec 2026)', () => {
  it('opens the list with a full click, types to narrow it, chooses the option and sees it shown', async () => {
    const api = await boot(`<form>
      <label id="c-l" for="c">Country</label>
      <div class="select__control"><div class="select__value"></div><input id="c" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-labelledby="c-l"></div>
      <div id="menu" role="listbox" style="display:none"></div>
      <label for="n">Name</label><input id="n">
    </form>`);
    const input = document.getElementById('c') as HTMLInputElement;
    const menu = document.getElementById('menu')!;
    const value = document.querySelector('.select__value')!;
    const all = ['British Indian Ocean Territory +246', 'India +91', 'Indonesia +62'];
    const render = () => {
      const q = input.value.toLowerCase();
      menu.innerHTML = all
        .filter(o => o.toLowerCase().includes(q))
        .map((o, i) => `<div role="option" id="react-select-c-option-${i}">${o}</div>`)
        .join('');
      menu.querySelectorAll('[role="option"]').forEach(opt =>
        opt.addEventListener('click', () => {
          value.textContent = (opt.textContent ?? '').split(' +')[1] ? `+${(opt.textContent ?? '').split(' +')[1]}` : '';
          input.value = '';
          menu.style.display = 'none';
          input.setAttribute('aria-expanded', 'false');
        }),
      );
    };
    // Like Greenhouse: mousedown alone does nothing; the list opens on mouseup and re-filters on keyup.
    input.parentElement!.addEventListener('mouseup', () => {
      render();
      menu.style.display = 'block';
      input.setAttribute('aria-expanded', 'true');
      input.setAttribute('aria-controls', 'menu');
    });
    input.addEventListener('keyup', () => render());
    const snap = api.scan();
    const id = snap.form.find(f => f.label === 'Country')!.id;
    const [r] = await api.fill([{ id, kind: 'combobox', value: 'India' }], []);
    expect(r).toMatchObject({ ok: true, chosen: 'India +91' });
    expect(value.textContent).toBe('+91');
  }, 20000);
});

describe('Yes / No answered with a row of buttons (Ashby)', () => {
  it('reads the row as one choice and presses the right button', async () => {
    const api = await boot(`<form>
      <div class="field"><label class="_required">Will you require sponsorship?</label>
        <div class="yesno"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div>
      </div>
      <label for="n">Name</label><input id="n">
    </form>`);
    for (const b of document.querySelectorAll<HTMLButtonElement>('.yesno button'))
      b.addEventListener('click', () => {
        for (const o of document.querySelectorAll('.yesno button')) o.setAttribute('aria-pressed', String(o === b));
      });
    const snap = api.scan();
    const q = snap.form.find(f => /sponsorship/.test(f.label))!;
    expect(q).toMatchObject({ kind: 'radio', widget: 'button-group', options: ['Yes', 'No'] });
    const [r] = await api.fill([{ id: q.id, kind: 'radio', value: 'No' }], []);
    expect(r!.ok).toBe(true);
    expect(document.querySelectorAll('.yesno button')[1]!.getAttribute('aria-pressed')).toBe('true');
  }, 15000);
});

describe('a site that re-draws the form after the CV is attached (Ashby, Lever)', () => {
  it('attaches the CV first, then finds each field again and fills it', async () => {
    const form = (name = '') => `<label for="n">Full name</label><input id="n" name="name" value="${name}">
      <label for="e">Email</label><input id="e" name="email">
      <label for="cv">Resume</label><input id="cv" type="file" required>`;
    const api = await boot(`<form id="f">${form()}</form>`);
    const f = document.getElementById('f')!;
    // On upload, the whole form is replaced by fresh elements (React re-mount), pre-filled from the "parsed" CV.
    f.addEventListener('change', e => {
      if ((e.target as HTMLInputElement).type === 'file') setTimeout(() => (f.innerHTML = form('Parsed Name')), 30);
    });
    const snap = api.scan();
    const id = (l: string) => snap.form.find(x => x.label === l)!.id;
    const r = await api.fill(
      [
        { id: id('Full name'), kind: 'text', value: 'Test Candidate' },
        { id: id('Email'), kind: 'email', value: 'test@example.com' },
      ],
      [{ id: id('Resume'), name: 'cv.pdf', type: 'application/pdf', data: btoa('%PDF-1.4') }],
    );
    expect(r.filter(x => x.id !== id('Resume')).every(x => x.ok)).toBe(true);
    expect((document.getElementById('n') as HTMLInputElement).value).toBe('Test Candidate');
    expect((document.getElementById('e') as HTMLInputElement).value).toBe('test@example.com');
  }, 20000);
  it('does not treat "Autofill from resume" as a question', async () => {
    const api = await boot(`<form>
      <div><h3>Autofill from resume</h3><p>Upload your resume here to autofill key application fields.</p><input type="file"></div>
      <label for="n">Full name</label><input id="n">
      <label for="cv">Resume</label><input id="cv" type="file" required>
    </form>`);
    const files = api.scan().form.filter(f => f.kind === 'file');
    expect(files.map(f => f.label)).toEqual(['Resume']);
  });
  it('keeps a resume uploader that also auto-fills when it is the only place for the resume (Keka)', async () => {
    const api = await boot(`<form>
      <div><a>Upload resume</a> <span>*</span><p>This will auto-fill the fields below. 10MB max file size.</p><input type="file"></div>
      <label for="n">First Name</label><input id="n">
      <div><h4>Additional Documents</h4><button type="button">Add attachment</button><input type="file"></div>
    </form>`);
    const files = api.scan().form.filter(f => f.kind === 'file');
    expect(files.length).toBe(2);
    expect(files[0]!.label).toMatch(/resume/i);
  });
});

describe('reading the page', () => {
  it('skips read-only rich text that only displays a question', async () => {
    const api = await boot(`<form>
      <div role="textbox" contenteditable="false"><p>Check Yes or No to agree to SMS updates</p></div>
      <label for="n">Name</label><input id="n">
    </form>`);
    expect(api.scan().form.map(f => f.label)).toEqual(['Name']);
  });
  it('leaves out a select’s empty-valued prompt option', async () => {
    const api = await boot(`<form><label for="u">University</label>
      <select id="u"><option value="">Click here (if you encounter an issue, refresh)</option><option value="1">IIT Delhi</option></select></form>`);
    expect(api.scan().form[0]!.options).toEqual(['IIT Delhi']);
  });
  it('opens a dropdown that shows no options and reads the real list for the answer', async () => {
    const api = await boot(`<form><label id="a-l">Are you authorized to work?</label>
      <div class="select__control"><input id="a" role="combobox" aria-autocomplete="list" aria-labelledby="a-l"></div>
      <div id="m" role="listbox" style="display:none"><div role="option">Yes</div><div role="option">No</div></div></form>`);
    const input = document.getElementById('a')!;
    input.parentElement!.addEventListener('mouseup', () => {
      document.getElementById('m')!.style.display = 'block';
      input.setAttribute('aria-controls', 'm');
    });
    input.addEventListener('keydown', e => {
      if ((e as KeyboardEvent).key === 'Escape') document.getElementById('m')!.style.display = 'none';
    });
    expect(api.scan().form[0]!.options).toBeUndefined();
    const got = await api.harvestOptions!();
    expect(got[0]!.options).toEqual(['Yes', 'No']);
    const again = api.scan().form[0]!;
    expect(again.options).toEqual(['Yes', 'No']);
    expect(again.optionsAsync).toBeUndefined();
  }, 15000);
});
