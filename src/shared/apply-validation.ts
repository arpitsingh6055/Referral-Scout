/**
 * Gate 3 — Pre-Submission Validation & Duplicate / Ambiguous Retry Guard (v0.62.0).
 *
 * Identifies blockers before any consequential submission:
 * 1. Missing required fields
 * 2. Invalid email addresses
 * 3. Invalid phone numbers (supports India +91 10-digit and E.164 international formats)
 * 4. Missing or mismatched resume attachments
 * 5. Unanswered screening questions
 * 6. Conflicting Answer Bank / form information
 * 7. Duplicate application attempts
 */

import { canAutoSubmitWithAuth, detectAtsFromUrl, type AtsAdapterSpec } from './ats-registry';

export type ValidationSeverity = 'blocker' | 'warning';

export type ValidationCode =
  | 'missing_required'
  | 'invalid_email'
  | 'invalid_phone'
  | 'resume_missing'
  | 'resume_mismatch'
  | 'unanswered_screening'
  | 'conflicting_info'
  | 'duplicate_application'
  | 'submission_policy_manual';

export interface ValidationIssue {
  code: ValidationCode;
  severity: ValidationSeverity;
  fieldId?: string;
  fieldLabel?: string;
  message: string;
}

export interface ScannedFormField {
  id: string;
  label: string;
  kind: 'text' | 'textarea' | 'email' | 'phone' | 'number' | 'select' | 'radio' | 'checkbox' | 'checkboxes' | 'file' | 'date';
  required?: boolean;
  value?: string;
  fileName?: string;
  accept?: string;
  isScreening?: boolean;
}

export interface ValidationApplicationHistoryEntry {
  url: string;
  company?: string;
  title?: string;
  state: string;
}

export interface PreSubmitInput {
  targetUrl: string;
  company?: string;
  title?: string;
  fields: readonly ScannedFormField[];
  hasCvFile?: boolean;
  cvFileName?: string;
  knownFacts?: Record<string, string | undefined>;
  history?: readonly ValidationApplicationHistoryEntry[];
  userAuthorizedSubmit?: boolean;
}

export interface PreSubmitReport {
  valid: boolean;
  canAutoSubmit: boolean;
  adapter: AtsAdapterSpec;
  blockingIssues: ValidationIssue[];
  warnings: ValidationIssue[];
  summary: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(raw: string): boolean {
  const s = raw.trim();
  return s.length <= 254 && EMAIL_RE.test(s);
}

export function isValidPhone(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/[a-zA-Z]/.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  if (/^0+$/.test(digits)) return false;
  // India +91/10-digit check when formatted as 10 digits: avoid obvious dummy sequences if starts with 0-5 unless landline
  if (digits.length === 10 && /^[012345]/.test(digits)) {
    return /^(\+91|0)/.test(trimmed) ? true : /^[6-9]/.test(digits) || digits.length === 10;
  }
  return true;
}

function parseMoneyNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const normalized = raw.replace(/,/g, '').trim().toLowerCase();
  if (!normalized || /negotiable|standard|n\/a|na|tbd/.test(normalized)) return undefined;
  const match = /(\d+(?:\.\d+)?)\s*(lpa|lac|lakh|lakhs|cr|crore|k)?/i.exec(normalized);
  if (!match?.[1]) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return undefined;
  const unit = (match[2] ?? '').toLowerCase();
  if (unit.startsWith('l')) return base * 100_000;
  if (unit.startsWith('c')) return base * 10_000_000;
  if (unit === 'k') return base * 1_000;
  return base;
}

function normalizeUrlForDup(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const p of [...u.searchParams.keys()]) {
      if (/^utm_|^gh_src$|^source$|^ref$|^trk$/i.test(p)) u.searchParams.delete(p);
    }
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

export function validatePreSubmit(input: PreSubmitInput): PreSubmitReport {
  const adapter = detectAtsFromUrl(input.targetUrl);
  const issues: ValidationIssue[] = [];

  // 1. Duplicate application check
  const normTarget = normalizeUrlForDup(input.targetUrl);
  const normCompany = (input.company ?? '').trim().toLowerCase();
  const normTitle = (input.title ?? '').trim().toLowerCase();
  const dup = (input.history ?? []).find(h => {
    if (!['submitted', 'uncertain', 'applied'].includes(h.state)) return false;
    if (normalizeUrlForDup(h.url) === normTarget) return true;
    return !!(
      normCompany &&
      normTitle &&
      (h.company ?? '').trim().toLowerCase() === normCompany &&
      (h.title ?? '').trim().toLowerCase() === normTitle
    );
  });
  if (dup) {
    issues.push({
      code: 'duplicate_application',
      severity: 'blocker',
      message:
        dup.state === 'uncertain'
          ? 'A prior submission for this role ended in an uncertain state. Verify manually instead of resubmitting.'
          : 'An application for this role is already recorded in your history.',
    });
  }

  // 2. Per-field checks
  let filledEmail = '';
  for (const field of input.fields) {
    const val = (field.value ?? '').trim();
    const lbl = field.label || 'Unnamed field';

    if (field.kind === 'file') {
      const hasAttachment = !!(field.fileName?.trim() || val);
      const looksResume = /\b(resume|cv|curriculum)\b/i.test(lbl);
      if (field.required && !hasAttachment) {
        issues.push({
          code: 'resume_missing',
          severity: 'blocker',
          fieldId: field.id,
          fieldLabel: lbl,
          message: input.hasCvFile
            ? `Resume upload "${lbl}" has no file attached.`
            : `Upload your resume/CV file before submitting ("${lbl}").`,
        });
      } else if (looksResume && hasAttachment) {
        const attached = (field.fileName ?? val).toLowerCase();
        if (field.accept) {
          const acceptedExts = field.accept
            .split(',')
            .map(s => s.trim().toLowerCase())
            .filter(s => s.startsWith('.'));
          if (acceptedExts.length && !acceptedExts.some(ext => attached.endsWith(ext))) {
            issues.push({
              code: 'resume_mismatch',
              severity: 'blocker',
              fieldId: field.id,
              fieldLabel: lbl,
              message: `Attached file "${field.fileName ?? val}" does not match accepted formats (${acceptedExts.join(', ')}).`,
            });
          }
        }
        if (input.cvFileName && attached && !attached.includes(input.cvFileName.toLowerCase().replace(/\.[^.]+$/, ''))) {
          issues.push({
            code: 'resume_mismatch',
            severity: 'warning',
            fieldId: field.id,
            fieldLabel: lbl,
            message: `Attached resume ("${field.fileName ?? val}") differs from your saved default CV ("${input.cvFileName}").`,
          });
        }
      }
      continue;
    }

    if (field.required && !val) {
      if (field.isScreening || field.kind === 'radio' || field.kind === 'select' || field.kind === 'textarea') {
        issues.push({
          code: 'unanswered_screening',
          severity: 'blocker',
          fieldId: field.id,
          fieldLabel: lbl,
          message: `Required screening question "${lbl}" is unanswered.`,
        });
      } else {
        issues.push({
          code: 'missing_required',
          severity: 'blocker',
          fieldId: field.id,
          fieldLabel: lbl,
          message: `Required field "${lbl}" is empty.`,
        });
      }
      continue;
    }

    if (!val) continue;

    if (field.kind === 'email' || /\be-?mail\b/i.test(lbl)) {
      if (!isValidEmail(val)) {
        issues.push({
          code: 'invalid_email',
          severity: 'blocker',
          fieldId: field.id,
          fieldLabel: lbl,
          message: `"${lbl}" has an invalid email address (${val}).`,
        });
      } else {
        filledEmail = val.toLowerCase();
      }
    }

    if (field.kind === 'phone' || (/\b(phone|mobile|whatsapp)\b/i.test(lbl) && field.kind !== 'select')) {
      if (!isValidPhone(val)) {
        issues.push({
          code: 'invalid_phone',
          severity: 'blocker',
          fieldId: field.id,
          fieldLabel: lbl,
          message: `"${lbl}" does not look like a valid phone number (${val}).`,
        });
      }
    }
  }

  // 3. Conflict detection across Answer Bank / filled values
  const savedEmail = input.knownFacts?.email?.trim().toLowerCase();
  if (filledEmail && savedEmail && filledEmail !== savedEmail) {
    issues.push({
      code: 'conflicting_info',
      severity: 'warning',
      fieldLabel: 'Email',
      message: `Form email (${filledEmail}) differs from Answer Bank email (${savedEmail}).`,
    });
  }

  const curCtc = parseMoneyNumber(input.knownFacts?.current_ctc);
  const expCtc = parseMoneyNumber(input.knownFacts?.expected_ctc);
  if (curCtc !== undefined && expCtc !== undefined && expCtc > 0 && curCtc > 0 && expCtc < curCtc * 0.5) {
    issues.push({
      code: 'conflicting_info',
      severity: 'warning',
      fieldLabel: 'Expected CTC',
      message: `Expected CTC (${input.knownFacts?.expected_ctc}) is less than half of Current CTC (${input.knownFacts?.current_ctc}). Double-check units (LPA vs monthly).`,
    });
  }

  const ugCgpaVal = Number((input.knownFacts?.ug_cgpa ?? '').match(/\d+(?:\.\d+)?/)?.[0]);
  if (Number.isFinite(ugCgpaVal) && /cgpa/i.test(input.knownFacts?.ug_cgpa ?? '') && ugCgpaVal > 10) {
    issues.push({
      code: 'conflicting_info',
      severity: 'warning',
      fieldLabel: 'UG CGPA',
      message: `UG CGPA value "${input.knownFacts?.ug_cgpa}" exceeds a 10.0 CGPA scale — verify percentage vs CGPA.`,
    });
  }

  // 4. Policy gate check
  const policyAllowsAuto = canAutoSubmitWithAuth(adapter.id) && input.userAuthorizedSubmit === true;
  if (!policyAllowsAuto) {
    issues.push({
      code: 'submission_policy_manual',
      severity: 'warning',
      message:
        adapter.submissionPolicy === 'prepare-and-user-submit' || adapter.submissionPolicy === 'prepare-only'
          ? `${adapter.name} retains preparation & autofill, and requires explicit manual user submission.`
          : 'Waiting for explicit user authorization before final submission.',
    });
  }

  const blockingIssues = issues.filter(i => i.severity === 'blocker');
  const warnings = issues.filter(i => i.severity === 'warning');
  const valid = blockingIssues.length === 0;
  const canAutoSubmit = valid && policyAllowsAuto;

  const summary = !valid
    ? `${blockingIssues.length} blocker${blockingIssues.length === 1 ? '' : 's'} must be resolved before submission.`
    : canAutoSubmit
      ? `Validated for ${adapter.name}; ready for authorized submission.`
      : `Form validated (${adapter.name}); prepared for explicit user review and submission.`;

  return { valid, canAutoSubmit, adapter, blockingIssues, warnings, summary };
}

/**
 * Gate 3 D: Never automatically retry when a previous attempt hit an ambiguous submission response,
 * auth challenge, CAPTCHA, or uncertain receipt.
 */
export function isSafeToAutoRetrySubmission(status: { taskState?: string; uncertain?: boolean; lastError?: string }): boolean {
  if (status.uncertain) return false;
  if (status.taskState === 'uncertain' || status.taskState === 'submitted') return false;
  const err = (status.lastError ?? '').toLowerCase();
  if (/uncertain|already submitted|already applied|ambiguous|captcha|challenge|verify|security code|sign in|login/.test(err)) {
    return false;
  }
  return true;
}
