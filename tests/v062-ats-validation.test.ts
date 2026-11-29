import { describe, expect, it } from 'vitest';
import { canAutoSubmitWithAuth, detectAtsFromUrl, getAdapterCapability, listAdapters, type AdapterId } from '../src/shared/ats-registry';
import { isValidEmail, isValidPhone, isSafeToAutoRetrySubmission, validatePreSubmit } from '../src/shared/apply-validation';
import { matchLabel } from '../src/shared/domain/facts';

describe('Gate 2 — Integration Capability Registry', () => {
  it('declares complete capability contracts for all 16 supported non-LinkedIn ATS and job portals', () => {
    const adapters = listAdapters();
    const expectedIds: AdapterId[] = [
      'greenhouse',
      'lever',
      'ashby',
      'smartrecruiters',
      'workable',
      'workday',
      'zoho-recruit',
      'keka',
      'darwinbox',
      'naukri',
      'instahyre',
      'wellfound',
      'oracle',
      'icims',
      'taleo',
      'generic-form',
    ];
    expect(adapters.map(a => a.id)).toEqual(expectedIds);

    for (const spec of adapters) {
      expect(spec.requiredPermissions.length).toBeGreaterThan(0);
      expect(spec.supportedPageTypes.length).toBeGreaterThan(0);
      expect(spec.formDetectionMethod.length).toBeGreaterThan(3);
      expect(spec.fieldMapping).toEqual(expect.arrayContaining(['email', 'phone', 'notice_period', 'current_ctc', 'expected_ctc']));
      expect(spec.validationRules.requireValidEmail).toBe(true);
      expect(spec.failureHandling.length).toBeGreaterThan(5);
      expect(spec.versionCompatibility).toBe('>=0.62.0');
      expect(spec.lastVerifiedDate).toBeTruthy();
      expect(['static-verified', 'live-unverified', 'terms-review-recommended']).toContain(spec.verificationStatus);
    }
  });

  it('detects portal adapters from URLs and restricts automated submission to explicitly permitted ATS adapters', () => {
    expect(detectAtsFromUrl('https://boards.greenhouse.io/razorpay/jobs/123').id).toBe('greenhouse');
    expect(detectAtsFromUrl('https://jobs.lever.co/cred/abc').id).toBe('lever');
    expect(detectAtsFromUrl('https://jobs.ashbyhq.com/linear/xyz').id).toBe('ashby');
    expect(detectAtsFromUrl('https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/1').id).toBe('workday');
    expect(detectAtsFromUrl('https://acme.keka.com/careers/apply/12').id).toBe('keka');
    expect(detectAtsFromUrl('https://acme.darwinbox.in/ms/candidate/careers/job').id).toBe('darwinbox');
    expect(detectAtsFromUrl('https://recruit.zohopublic.in/jobs/1').id).toBe('zoho-recruit');
    expect(detectAtsFromUrl('https://www.naukri.com/job-listings-123').id).toBe('naukri');
    expect(detectAtsFromUrl('https://www.instahyre.com/job-123').id).toBe('instahyre');
    expect(detectAtsFromUrl('https://wellfound.com/jobs/123').id).toBe('wellfound');
    expect(detectAtsFromUrl('https://careers.unknowncompany.example/apply').id).toBe('generic-form');

    expect(canAutoSubmitWithAuth('greenhouse')).toBe(true);
    expect(canAutoSubmitWithAuth('lever')).toBe(true);
    expect(canAutoSubmitWithAuth('workday')).toBe(false);
    expect(canAutoSubmitWithAuth('naukri')).toBe(false);
    expect(canAutoSubmitWithAuth('keka')).toBe(false);
    expect(canAutoSubmitWithAuth('darwinbox')).toBe(false);
    expect(getAdapterCapability('naukri').verificationStatus).toBe('terms-review-recommended');
  });
});

describe('Gate 3 B — India-Specific Answer Bank Matching', () => {
  it('matches all India compensation, notice period, and academic fields without cross-contamination', () => {
    expect(matchLabel('Current Fixed CTC (LPA)')?.key).toBe('fixed_ctc');
    expect(matchLabel('Annual Variable Compensation / Bonus')?.key).toBe('variable_ctc');
    expect(matchLabel('Current CTC (LPA)')?.key).toBe('current_ctc');
    expect(matchLabel('Expected CTC')?.key).toBe('expected_ctc');
    expect(matchLabel('Official Notice Period (days)')?.key).toBe('notice_period');
    expect(matchLabel('Last Working Day (LWD)')?.key).toBe('last_working_day');
    expect(matchLabel('Notice Period Buyout Available?')?.key).toBe('buyout_availability');
    expect(matchLabel('10th Board Percentage / CGPA')?.key).toBe('school_10th');
    expect(matchLabel('12th Standard Marks (%)')?.key).toBe('school_12th');
    expect(matchLabel('UG / B.Tech CGPA')?.key).toBe('ug_cgpa');
    expect(matchLabel('PG / MBA / M.Tech CGPA')?.key).toBe('pg_cgpa');
    expect(matchLabel('Any active backlogs / KT?')?.key).toBe('active_backlogs');
    expect(matchLabel('Graduation Year / Year of Passing')?.key).toBe('graduation_year');
  });
});

describe('Gate 3 C & D — Pre-Submission Validation & Retry Safety', () => {
  it('validates email and Indian/international phone numbers accurately', () => {
    expect(isValidEmail('candidate@iitb.ac.in')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidPhone('+91 98765 43210')).toBe(true);
    expect(isValidPhone('08012345678')).toBe(true);
    expect(isValidPhone('abc-phone')).toBe(false);
    expect(isValidPhone('0000000000')).toBe(false);
  });

  it('catches missing required fields, bad email/phone, resume issues, unanswered screening, conflicts, and duplicates', () => {
    const report = validatePreSubmit({
      targetUrl: 'https://boards.greenhouse.io/razorpay/jobs/999',
      company: 'Razorpay',
      title: 'Product Analyst',
      hasCvFile: false,
      knownFacts: {
        email: 'primary@example.com',
        current_ctc: '20 LPA',
        expected_ctc: '6 LPA',
        ug_cgpa: '12.5 CGPA',
      },
      history: [
        {
          url: 'https://boards.greenhouse.io/razorpay/jobs/999?utm_source=test',
          company: 'Razorpay',
          title: 'Product Analyst',
          state: 'submitted',
        },
      ],
      userAuthorizedSubmit: true,
      fields: [
        { id: 'f1', label: 'Full Name*', kind: 'text', required: true, value: '' },
        { id: 'f2', label: 'Email*', kind: 'email', required: true, value: 'bad-email' },
        { id: 'f3', label: 'Mobile Phone*', kind: 'phone', required: true, value: '123' },
        { id: 'f4', label: 'Upload Resume*', kind: 'file', required: true, value: '' },
        { id: 'f5', label: 'Why Razorpay?', kind: 'textarea', required: true, isScreening: true, value: '' },
      ],
    });

    expect(report.valid).toBe(false);
    expect(report.canAutoSubmit).toBe(false);
    const blockerCodes = report.blockingIssues.map(i => i.code);
    expect(blockerCodes).toEqual(
      expect.arrayContaining([
        'missing_required',
        'invalid_email',
        'invalid_phone',
        'resume_missing',
        'unanswered_screening',
        'duplicate_application',
      ]),
    );
    const warningCodes = report.warnings.map(i => i.code);
    expect(warningCodes).toContain('conflicting_info');
  });

  it('permits authorized submission on valid Greenhouse application and enforces manual review on Workday/Naukri', () => {
    const validFields = [
      { id: 'f1', label: 'Full Name', kind: 'text' as const, required: true, value: 'Rohan Sharma' },
      { id: 'f2', label: 'Email', kind: 'email' as const, required: true, value: 'rohan@example.com' },
      { id: 'f3', label: 'Phone', kind: 'phone' as const, required: true, value: '+91 9876543210' },
      { id: 'f4', label: 'Resume', kind: 'file' as const, required: true, fileName: 'Rohan_CV.pdf', accept: '.pdf,.docx' },
    ];

    const gh = validatePreSubmit({
      targetUrl: 'https://boards.greenhouse.io/razorpay/jobs/101',
      hasCvFile: true,
      cvFileName: 'Rohan_CV.pdf',
      userAuthorizedSubmit: true,
      fields: validFields,
    });
    expect(gh.valid).toBe(true);
    expect(gh.canAutoSubmit).toBe(true);

    const wd = validatePreSubmit({
      targetUrl: 'https://acme.wd1.myworkdayjobs.com/careers/job/101',
      hasCvFile: true,
      cvFileName: 'Rohan_CV.pdf',
      userAuthorizedSubmit: true,
      fields: validFields,
    });
    expect(wd.valid).toBe(true);
    expect(wd.canAutoSubmit).toBe(false);
    expect(wd.warnings.some(w => w.code === 'submission_policy_manual')).toBe(true);
  });

  it('refuses automatic retries after ambiguous responses, already-submitted state, CAPTCHAs, or auth challenges', () => {
    expect(isSafeToAutoRetrySubmission({ taskState: 'failed', lastError: 'Network timeout before fill' })).toBe(true);
    expect(isSafeToAutoRetrySubmission({ uncertain: true })).toBe(false);
    expect(isSafeToAutoRetrySubmission({ taskState: 'uncertain' })).toBe(false);
    expect(isSafeToAutoRetrySubmission({ taskState: 'submitted' })).toBe(false);
    expect(isSafeToAutoRetrySubmission({ lastError: 'Uncertain confirmation state after clicking Submit' })).toBe(false);
    expect(isSafeToAutoRetrySubmission({ lastError: 'CAPTCHA challenge required' })).toBe(false);
    expect(isSafeToAutoRetrySubmission({ lastError: 'You have already applied to this role' })).toBe(false);
  });
});
