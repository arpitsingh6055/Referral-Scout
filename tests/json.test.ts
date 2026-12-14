import { describe, expect, it } from 'vitest';
import fixtures from './fixtures/replies.json';
import { extractJson } from '../src/parsers/json';
describe('JSON extraction', () => {
  it.each(fixtures.valid)('extracts an object from %s', text => expect(extractJson(text)).toHaveProperty('ok', true));
  it.each(fixtures.invalid)('rejects malformed response %s', text => expect(() => extractJson(text)).toThrow());
  it('bounds input and preserves string escapes', () => {
    expect(() => extractJson('x'.repeat(100001))).toThrow();
    expect(extractJson('{"path":"C:\\\\a","brace":"{ }"}')).toEqual({ path: 'C:\\a', brace: '{ }' });
  });
});

describe('answers shown with curly quotes (Claude and Gemini websites)', () => {
  it('reads a JSON answer whose quotes the page turned curly, empty strings included', () => {
    const shown =
      '{\u201Copen\u201D:[],\u201Cfill\u201D:[{\u201Cid\u201D:\u201Crs1\u201D,\u201Cvalue\u201D:\u201CMr.\u201D,\u201Cskills\u201D:\u201D\u201D}],\u201Cnext\u201D:{\u201Cfinal\u201D:true}}';
    expect(extractJson(shown)).toEqual({ open: [], fill: [{ id: 'rs1', value: 'Mr.', skills: '' }], next: { final: true } });
  });
  it('keeps a quotation inside a value, and straight quotes inside it, as written', () => {
    const shown = '{\u201Cwhy\u201D:\u201CNamed \u201CTop 15\u201D at Airtel and a "finalist"\u201D,\u201Cn\u201D:2}';
    expect(extractJson(shown)).toEqual({ why: 'Named \u201CTop 15\u201D at Airtel and a "finalist"', n: 2 });
  });
  it('leaves ordinary JSON, and curly quotes inside its strings, untouched', () => {
    expect(extractJson('{"why":"ChatGPT\u2019s \u201Cbest\u201D pick"}')).toEqual({ why: 'ChatGPT\u2019s \u201Cbest\u201D pick' });
  });
});
