import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BAD_NEXT,
  emptyApplyProfile,
  isEssay,
  localPlan,
  navPrompt,
  needsWork,
  planFromReply,
  type FormField,
  type PageSnapshot,
} from '../src/shared/apply';
import { addressValue, buildAddressRecord } from '../src/shared/address';
import { limitsFromText } from '../src/shared/limits';
import type { ApplyApi } from '../src/content/apply';

const f = (over: Partial<FormField>): FormField => ({ id: 'a', frame: 0, kind: 'text', label: 'Q', required: false, ...over }) as FormField;

const IMT_ADDRESS =
  'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road, Ghaziabad, Uttar Pradesh 201001, India (Post Box No. 137)';

describe('audit fixes: limits and routing', () => {
  it('never mistakes live word counters ("0 / 150 words") for maxChars', () => {
    expect(limitsFromText('Essay (maximum 150 words) 0 / 150 words')).toEqual({ maxWords: 150 });
    expect(limitsFromText('Summary 12 / 300')).toEqual({ maxChars: 300 });
  });

  it('does not treat short identity questions without caps as essays', () => {
    expect(isEssay(f({ kind: 'text', label: 'Preferred Name | What would you like us to call you?' }))).toBe(false);
    expect(isEssay(f({ kind: 'text', label: 'Pronouns' }))).toBe(false);
    expect(isEssay(f({ kind: 'textarea', label: 'Why do you want to work here?' }))).toBe(true);
  });

  it('includes non-LinkedIn resume uploads in needsWork even without HTML required', () => {
    const fields = [
      f({ id: 'r', kind: 'file', label: 'Resume/CV', required: false }),
      f({ id: 'o', kind: 'file', label: 'Cover Letter (Optional)', required: false }),
    ];
    expect(needsWork(fields, false).map(x => x.id)).toEqual(['r']);
    expect(needsWork(fields, true).map(x => x.id)).toEqual([]);
  });

  it('allows opportunity Register CTAs while still blocking account creation buttons', () => {
    expect(BAD_NEXT.test('Register')).toBe(false);
    expect(BAD_NEXT.test('Register now')).toBe(false);
    expect(BAD_NEXT.test('Register an account')).toBe(true);
    expect(BAD_NEXT.test('Already registered? Sign in')).toBe(true);
    const snap: PageSnapshot = {
      url: 'https://events.example.com/comp/1',
      title: 'Competition',
      job: 'Product challenge',
      html: '',
      form: [],
      controls: [{ id: 'c1', frame: 0, label: 'Register', kind: 'button', final: false }],
      step: '',
      hasNext: false,
      hasSubmit: false,
      captcha: false,
    };
    expect(navPrompt(snap, 'Reach form')).toContain('"Register", "Register now"');
  });
});

describe('audit fixes: address separation and localPlan precision', () => {
  const profile = () => {
    const p = emptyApplyProfile();
    p.details = {
      email: 'arpit@example.com',
      phone: '+91 9876543210',
      address: IMT_ADDRESS,
      city: 'Ghaziabad',
      state: 'Uttar Pradesh',
      pincode: '201001',
      country: 'India',
      workAuthorization: 'Authorized to work in India',
    };
    p.addresses = { current: buildAddressRecord(p.details) };
    return p;
  };

  it('avoids polluting Email, non-address phrases, React notes, and async work-auth dropdowns', () => {
    const fields = [
      f({ id: 'em', kind: 'text', label: 'Email address' }),
      f({ id: 'st1', kind: 'text', label: 'Briefly state your impact' }),
      f({ id: 'st2', kind: 'text', label: 'State your reason for applying' }),
      f({ id: 'st3', kind: 'text', label: 'Location (reverts if blur without React state)' }),
      f({ id: 'sp', kind: 'text', label: 'Area of specialization' }),
      f({ id: 'ct', kind: 'text', label: 'Country of citizenship' }),
      f({ id: 'wa', kind: 'combobox', label: 'Are you authorized to work in the country for which you applied?', options: [] }),
      f({ id: 'ws', kind: 'combobox', label: 'Work Authorization', options: [] }),
    ];
    const plan = localPlan(fields, profile(), { linkedinUrl: '', photo: false });
    const byId = Object.fromEntries(plan.fill.map(x => [x.id, x.value]));
    expect(byId.em).toBe('arpit@example.com');
    expect(byId.st1).toBeUndefined();
    expect(byId.st2).toBeUndefined();
    expect(byId.st3).toBeUndefined();
    expect(byId.sp).toBeUndefined();
    expect(byId.ct).toBeUndefined();
    expect(byId.wa).toBeUndefined();
    expect(byId.ws).toBe('Authorized to work in India');
  });

  it('keeps PO Box out of street fields when sibling parts or PO Box restrictions exist', () => {
    const rec = buildAddressRecord({ address: IMT_ADDRESS });
    expect(addressValue(rec, 'full', { hasSiblingParts: true })).toBe(
      'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road',
    );
    expect(addressValue(rec, 'full', { omitPoBox: true })).not.toMatch(/Post Box/i);
    expect(addressValue(rec, 'poBox')).toBe('Post Box No. 137');
  });

  it('flags ungrounded ID/other-person facts and ungrounded numbers regardless of source', () => {
    const form = [
      f({ id: 'pass', label: 'Passport number' }),
      f({ id: 'essay', kind: 'textarea', label: 'Why did you choose this metric?' }),
    ];
    const p = planFromReply(
      {
        fill: [
          { id: 'pass', value: 'Z9988776', confidence: 'high', why: 'guessed' },
          { id: 'essay', value: 'I cut latency by 65% across 200 services.', confidence: 'high', why: 'draft' },
        ],
      },
      form,
      emptyApplyProfile(),
      false,
      [],
      [],
      'Built Digx Deploy reducing deployment effort by 40% across 50 engineers.',
    );
    const rules = (p.violations ?? []).map(v => `${v.id}:${v.rule}`);
    expect(rules).toContain('pass:ungrounded_fact');
    expect(rules).toContain('essay:ungrounded_number');
  });
});

describe('audit fixes: content script perception and DOM execution', () => {
  let api: ApplyApi;

  async function mount(html: string): Promise<ApplyApi> {
    Element.prototype.getClientRects = function () {
      for (let c: Element | null = this; c; c = c.parentElement) {
        if ((c as HTMLElement).style?.display === 'none') return [] as unknown as DOMRectList;
      }
      return [{}] as unknown as DOMRectList;
    };
    document.body.innerHTML = html;
    delete (globalThis as { __referralScoutApply?: unknown }).__referralScoutApply;
    vi.resetModules();
    await import('../src/content/apply');
    return (globalThis as unknown as { __referralScoutApply: ApplyApi }).__referralScoutApply;
  }

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('ignores embedded country search inputs inside phone widgets when scanning multi-field forms', async () => {
    api = await mount(`
      <form>
        <label for="fn">First Name</label><input id="fn" type="text">
        <label for="ln">Last Name</label><input id="ln" type="text">
        <label for="em">Email</label><input id="em" type="email">
        <div class="iti"><input type="search" aria-label="Search country"><input id="ph" type="tel" aria-label="Phone"></div>
        <label for="ct">City</label><input id="ct" type="text">
        <label for="cn">Country</label><input id="cn" type="text">
      </form>`);
    const snap = api.scan();
    expect(snap.empty).toBe(false);
    expect(snap.form.length).toBeGreaterThanOrEqual(5);
  });

  it('prevents fieldset legends from leaking onto subsequent unrelated sibling fields', async () => {
    api = await mount(`
      <form>
        <div>
          <fieldset class="phone-input">
            <legend>Phone</legend>
            <label for="ph">Phone</label><input id="ph" type="tel">
          </fieldset>
        </div>
        <div>
          <label for="loc">From where do you intend to work?</label><input id="loc" type="text">
        </div>
      </form>`);
    const snap = api.scan();
    const loc = snap.form.find(x => x.label.includes('From where'));
    expect(loc?.section ?? '').not.toContain('Phone');
  });

  it('ignores hidden upload-size error templates (display:none) when verifying file uploads', async () => {
    class FakeTransfer {
      list: File[] = [];
      items = { add: (file: File) => this.list.push(file) };
      get files() {
        return Object.assign([...this.list], { item: (i: number) => this.list[i] ?? null }) as unknown as FileList;
      }
    }
    vi.stubGlobal('DataTransfer', FakeTransfer);
    api = await mount(`
      <form>
        <div class="upload-row">
          <label for="cv">Resume/CV</label>
          <input id="cv" type="file">
          <span class="resume-upload-oversize" style="display:none"><p>File exceeds the maximum upload size of 100MB.</p></span>
        </div>
      </form>`);
    const inp = document.getElementById('cv') as HTMLInputElement;
    let storedFiles: FileList | null = null;
    Object.defineProperty(inp, 'files', {
      configurable: true,
      get: () => storedFiles,
      set: v => {
        storedFiles = v;
      },
    });
    const snap = api.scan();
    const cvField = snap.form.find(x => x.kind === 'file')!;
    const results = await api.fill([], [{ id: cvField.id, name: 'Arpit_CV.pdf', type: 'application/pdf', data: btoa('%PDF-1.4') }]);
    expect(results[0]!.ok).toBe(true);
    vi.unstubAllGlobals();
  });

  it('does not treat untouched newly revealed required Step-2 fields as Step-1 Next validation errors', async () => {
    api = await mount(`
      <form>
        <div id="s1">
          <label for="n">Name</label><input id="n" value="Arpit" required>
          <button type="button" id="nxt">Next</button>
        </div>
        <div id="s2" style="display:none">
          <label for="np">Notice period</label><input id="np" required>
        </div>
      </form>`);
    document.getElementById('nxt')!.addEventListener('click', () => {
      document.getElementById('s1')!.style.display = 'none';
      document.getElementById('s2')!.style.display = 'block';
    });
    api.scan();
    const clicked = api.next();
    expect(clicked.clicked).toBe('Next');
    const res = await api.waitAfterNext(1000);
    expect(res).toBe('mutated');
  });

  it('recognizes standalone Register buttons in openApplication on non-form landing pages', async () => {
    api = await mount(`
      <main>
        <h1>Product Case Competition</h1>
        <button type="button">Register</button>
      </main>`);
    expect(api.openApplication(false)).toBe('opened');
  });
});
