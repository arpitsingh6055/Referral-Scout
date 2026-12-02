/**
 * Field and button rules shared by the page script and the background. Kept apart from the rest of the application
 * logic (and its validation library) so the script injected into job sites stays small.
 */
import type { FieldKind, Sensitive } from './apply';
const EEO =
  /\b(gender|pronoun|race|racial|ethnic|ethnicity|hispanic|latin[oax]|veteran|disabilit|disabled|sexual orientation|transgender|lgbt|religion|caste|tribe)\b/i;
const LEGAL =
  /\b(i (hereby )?(certify|declare|confirm|acknowledge|agree|consent|attest|understand)|terms (and|&) conditions|terms of (use|service)|privacy (policy|notice|statement)|consent to|attest|true(, accurate)? and (correct|complete)|background (check|verification) (authori|consent)|non-?disclosure)\b/i;
const SIGNATURE = /\b(signature|sign here|e-?sign|type your (full |legal )?name to sign)\b/i;
const CAPTCHA = /captcha|recaptcha|hcaptcha|turnstile|i'?m not a robot|security check|human verification/i;
const OTP =
  /\b(otp|one[- ]?time[- ]?(?:pass(?:code|word)|pin|code)|2fa|two[- ]?factor|verification code|auth(?:entication)? code|mfa code|security code)\b/i;
/**
 * Fields the extension must not answer on its own: passwords, one-time codes and CAPTCHAs (never), diversity and
 * identity questions (unless the person chose "Prefer not to say"), and legal declarations and signatures (they are
 * the person's own act).
 */
export function sensitivity(f: {
  kind: FieldKind;
  label: string;
  help?: string;
  inputType?: string;
  name?: string;
  autocomplete?: string;
}): Sensitive | undefined {
  const text = `${f.label} ${f.help ?? ''} ${f.name ?? ''}`;
  if (f.inputType === 'password') return 'password';
  if (CAPTCHA.test(text)) return 'captcha';
  if (f.autocomplete?.toLowerCase().includes('one-time-code') || (['text', 'number', 'tel', 'richtext'].includes(f.kind) && OTP.test(text)))
    return 'otp';
  if (SIGNATURE.test(text)) return 'signature';
  if ((f.kind === 'checkbox' || f.kind === 'checkboxes' || f.kind === 'radio') && LEGAL.test(text)) return 'legal';
  if (EEO.test(text)) return 'eeo';
  return undefined;
}
/** Buttons that end an application. The extension never presses these. */
export const SUBMIT_LABEL =
  /\b(submit|send (my )?application|apply( now)?|finish( application)?|complete application|confirm and submit)\b/i;
/**
 * The same, in the languages ATS portals actually ship. Separate from SUBMIT_LABEL so the English rules the tests
 * pin stay exactly as they were, and a new language can never loosen them.
 */
const SUBMIT_LABEL_INTL =
  /^(absenden|bewerbung absenden|senden|einreichen|enviar|enviar solicitud|postular|postularme|soumettre|envoyer|envoyer ma candidature|invia|invia candidatura|verzenden|solliciteer|skicka|skicka ansökan|send|søk|wyślij|aplikuj|отправить|подать заявку|送信|応募する|提交|申请|지원하기|제출)$/i;
/** Buttons that only move to the next step of a multi-page application. */
export const NEXT_LABEL =
  /^(next|continue|save (and|&) continue|save (and|&) next|proceed|review( (application|your application))?|next step|verify (and|&) continue|continue to review|save (and|&) proceed)\b/i;
/**
 * Non-English equivalents of Next, anchored whole-label so a word inside a sentence can never match. Checked after
 * the English rule and after the submit veto, so "Weiter zur Zusammenfassung" moves on and "Absenden" does not.
 */
const NEXT_LABEL_INTL =
  /^(weiter|weiter zu[\w\s]{0,30}|nächster schritt|siguiente|continuar|próximo|proximo|avançar|avanzar|suivant|continuer|étape suivante|avanti|continua|prossimo|volgende|doorgaan|verder|nästa|fortsätt|neste|fortsett|dalej|następny|далее|продолжить|次へ|次に進む|下一步|继续|다음|계속)$/i;
/**
 * Labels that move a step on only when nothing better is offered: a one-question-per-screen form (Typeform's "OK"),
 * a wizard whose last control says "Done". Never read as a submit, and `buttonRole` deliberately does not return
 * them — the page script weighs them against the rest of the page first (see `chooseNext`).
 */
export const WEAK_NEXT_LABEL = /^(ok|okay|got it|done|confirm|save|save and exit|next\s*[>›→»✓✔]*|continue\s*[>›→»✓✔]*)(?:\s*[✓✔])?$/i;
export function buttonRole(label: string): 'next' | 'submit' | null {
  const t = label.replace(/\s+/g, ' ').trim();
  if (!t || t.length > 60) return null;
  if (NEXT_LABEL.test(t) && !/submit/i.test(t)) return 'next';
  if (SUBMIT_LABEL.test(t)) return 'submit';
  if (SUBMIT_LABEL_INTL.test(t)) return 'submit';
  if (NEXT_LABEL_INTL.test(t)) return 'next';
  return null;
}
/** True when a label only moves a step on once the page offers nothing with a clearer name. */
export const weakNext = (label: string): boolean => {
  const t = label.replace(/\s+/g, ' ').trim();
  return !!t && t.length <= 24 && buttonRole(t) === null && WEAK_NEXT_LABEL.test(t);
};
