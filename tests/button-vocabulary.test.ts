/** Which buttons move an application on, and which must never be pressed for the person. */
import { describe, expect, it } from 'vitest';
import { buttonRole, weakNext } from '../src/shared/fields';

describe('the English rules the engine already relied on', () => {
  it('is unchanged', () => {
    expect(buttonRole('Next')).toBe('next');
    expect(buttonRole('Continue')).toBe('next');
    expect(buttonRole('Save and Continue')).toBe('next');
    expect(buttonRole('Review application')).toBe('next');
    expect(buttonRole('Verify & Continue')).toBe('next');
    expect(buttonRole('Next →')).toBe('next');
    expect(buttonRole('Submit application')).toBe('submit');
    expect(buttonRole('Apply now')).toBe('submit');
    expect(buttonRole('Review and submit')).toBe('submit');
    expect(buttonRole('Save and exit')).toBeNull();
    expect(buttonRole('')).toBeNull();
  });
});

describe('a form that is not in English', () => {
  it('reads its Next and its Submit', () => {
    for (const label of [
      'Weiter',
      'Nächster Schritt',
      'Siguiente',
      'Continuar',
      'Suivant',
      'Avanti',
      'Volgende',
      'Nästa',
      'Dalej',
      '次へ',
      '继续',
      '다음',
    ])
      expect(buttonRole(label)).toBe('next');
    for (const label of [
      'Absenden',
      'Bewerbung absenden',
      'Enviar solicitud',
      'Soumettre',
      'Invia candidatura',
      'Verzenden',
      '応募する',
      '提交',
    ])
      expect(buttonRole(label)).toBe('submit');
  });
  it('never reads a send button as a step forward', () => {
    expect(buttonRole('Bewerbung absenden')).not.toBe('next');
    expect(buttonRole('Enviar solicitud')).not.toBe('next');
  });
});

describe('labels too weak to trust on their own', () => {
  it('are not a role, so nothing presses them by rule alone', () => {
    for (const label of ['OK', 'Done', 'Got it', 'Confirm', 'Save']) {
      expect(buttonRole(label)).toBeNull();
      expect(weakNext(label)).toBe(true);
    }
  });
  it('excludes anything that already has a clear meaning, or is a sentence', () => {
    expect(weakNext('Next')).toBe(false); // already a strong next
    expect(weakNext('Submit application')).toBe(false);
    expect(weakNext('OK, I understand and accept the terms of this agreement')).toBe(false);
    expect(weakNext('')).toBe(false);
  });
});
