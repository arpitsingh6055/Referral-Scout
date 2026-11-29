/**
 * Gate 2 — Integration Capability Registry (v0.62.0).
 *
 * Declares portal-specific capabilities, required permissions, supported page types,
 * form detection strategy, field mappings, validation rules, submission policy,
 * failure handling, version compatibility, and verification metadata for every
 * supported non-LinkedIn ATS and India/global job portal.
 */

export type AdapterId =
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workday'
  | 'smartrecruiters'
  | 'workable'
  | 'zoho-recruit'
  | 'keka'
  | 'darwinbox'
  | 'naukri'
  | 'instahyre'
  | 'wellfound'
  | 'oracle'
  | 'icims'
  | 'taleo'
  | 'generic-form';

export type SubmissionPolicy = 'prepare-and-user-submit' | 'user-authorized-submit' | 'prepare-only';

export type AdapterVerificationStatus = 'static-verified' | 'live-unverified' | 'terms-review-recommended';

export interface AdapterCapabilities {
  formDetection: boolean;
  resumeAutofill: boolean;
  answerBankAutofill: boolean;
  multiStepAssistance: boolean;
  fieldValidation: boolean;
  applicationPreparation: boolean;
  resumeAttachment: boolean;
  jobDescriptionExtraction: boolean;
  jobFitScoring: boolean;
  duplicateDetection: boolean;
  statusTracking: boolean;
  progressTracking: boolean;
  errorDetection: boolean;
  interruptedRecovery: boolean;
  publicFeedDiscovery: boolean;
  automatedSubmitWithAuth: boolean;
}

export interface ValidationRuleSet {
  requireValidEmail: boolean;
  requireValidPhone: boolean;
  requireResumeWhenUploadPresent: boolean;
  blockUnansweredRequiredScreening: boolean;
  checkDuplicateApplications: boolean;
}

export interface AtsAdapterSpec {
  id: AdapterId;
  name: string;
  category: 'ats' | 'india-portal' | 'startup-board' | 'generic';
  hosts: readonly string[];
  urlPatterns: readonly RegExp[];
  capabilities: AdapterCapabilities;
  requiredPermissions: readonly string[];
  supportedPageTypes: readonly string[];
  formDetectionMethod: string;
  fieldMapping: readonly string[];
  validationRules: ValidationRuleSet;
  submissionPolicy: SubmissionPolicy;
  failureHandling: string;
  versionCompatibility: string;
  lastVerifiedDate: string;
  verificationStatus: AdapterVerificationStatus;
  notes: string;
}

const STANDARD_VALIDATION: ValidationRuleSet = {
  requireValidEmail: true,
  requireValidPhone: true,
  requireResumeWhenUploadPresent: true,
  blockUnansweredRequiredScreening: true,
  checkDuplicateApplications: true,
};

const CORE_FIELD_MAPPING = [
  'full_name',
  'first_name',
  'last_name',
  'email',
  'phone',
  'location',
  'work_experience',
  'education',
  'skills',
  'resume_upload',
  'notice_period',
  'current_ctc',
  'expected_ctc',
  'fixed_ctc',
  'variable_ctc',
  'last_working_day',
  'buyout_availability',
  'school_10th',
  'school_12th',
  'ug_cgpa',
  'pg_cgpa',
  'active_backlogs',
  'graduation_year',
  'screening_questions',
] as const;

const FULL_PREP_CAPS: AdapterCapabilities = {
  formDetection: true,
  resumeAutofill: true,
  answerBankAutofill: true,
  multiStepAssistance: true,
  fieldValidation: true,
  applicationPreparation: true,
  resumeAttachment: true,
  jobDescriptionExtraction: true,
  jobFitScoring: true,
  duplicateDetection: true,
  statusTracking: true,
  progressTracking: true,
  errorDetection: true,
  interruptedRecovery: true,
  publicFeedDiscovery: false,
  automatedSubmitWithAuth: false,
};

export const ATS_ADAPTER_REGISTRY: readonly AtsAdapterSpec[] = [
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    category: 'ats',
    hosts: ['boards.greenhouse.io', 'job-boards.greenhouse.io', 'boards-api.greenhouse.io'],
    urlPatterns: [/(^|\.)greenhouse\.io$/i],
    capabilities: { ...FULL_PREP_CAPS, publicFeedDiscovery: true, automatedSubmitWithAuth: true },
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://boards-api.greenhouse.io/*'],
    supportedPageTypes: ['public-board-api', 'job-detail', 'single-page-form', 'iframe-form'],
    formDetectionMethod: 'greenhouse-dom-and-iframe-scan',
    fieldMapping: [...CORE_FIELD_MAPPING, 'eeoc_optional', 'work_authorization'],
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'user-authorized-submit',
    failureHandling: 'park-on-captcha-or-security-code; never-retry-uncertain-submit',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (public API JSON + static form rules)',
    verificationStatus: 'static-verified',
    notes: 'Supports public Job Board JSON API and user-initiated ATS form preparation & authorized submission.',
  },
  {
    id: 'lever',
    name: 'Lever',
    category: 'ats',
    hosts: ['jobs.lever.co', 'api.lever.co'],
    urlPatterns: [/(^|\.)lever\.co$/i],
    capabilities: { ...FULL_PREP_CAPS, publicFeedDiscovery: true, automatedSubmitWithAuth: true },
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://api.lever.co/*'],
    supportedPageTypes: ['public-postings-api', 'job-detail', 'application-form'],
    formDetectionMethod: 'lever-postings-dom-scan',
    fieldMapping: [...CORE_FIELD_MAPPING, 'portfolio_url', 'github_url'],
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'user-authorized-submit',
    failureHandling: 'park-on-hcaptcha; preserve-field-state; never-retry-uncertain-submit',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (public API JSON + static form rules)',
    verificationStatus: 'static-verified',
    notes: 'Supports public Lever Postings JSON API and single-page application preparation.',
  },
  {
    id: 'ashby',
    name: 'Ashby',
    category: 'ats',
    hosts: ['jobs.ashbyhq.com', 'api.ashbyhq.com'],
    urlPatterns: [/(^|\.)ashbyhq\.com$/i],
    capabilities: { ...FULL_PREP_CAPS, publicFeedDiscovery: true, automatedSubmitWithAuth: true },
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://api.ashbyhq.com/*'],
    supportedPageTypes: ['public-posting-api', 'job-detail', 'spa-application-form'],
    formDetectionMethod: 'ashby-react-dom-scan',
    fieldMapping: [...CORE_FIELD_MAPPING, 'work_authorization', 'relocation'],
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'user-authorized-submit',
    failureHandling: 'detect-field-errors-before-submit; park-on-challenge',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (public API JSON + static form rules)',
    verificationStatus: 'static-verified',
    notes: 'Supports public Ashby Posting JSON API and SPA form filling with React input events.',
  },
  {
    id: 'smartrecruiters',
    name: 'SmartRecruiters',
    category: 'ats',
    hosts: ['jobs.smartrecruiters.com', 'api.smartrecruiters.com'],
    urlPatterns: [/(^|\.)smartrecruiters\.com$/i],
    capabilities: { ...FULL_PREP_CAPS, publicFeedDiscovery: true, automatedSubmitWithAuth: false },
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://api.smartrecruiters.com/*'],
    supportedPageTypes: ['public-postings-api', 'job-detail', 'multi-step-application'],
    formDetectionMethod: 'smartrecruiters-step-dom-scan',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'preserve-multi-step-progress; park-on-account-prompt',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (public API + static rules; live DOM unverified)',
    verificationStatus: 'live-unverified',
    notes: 'Multi-step ATS; retains preparation and leaves final submission to explicit user confirmation.',
  },
  {
    id: 'workable',
    name: 'Workable',
    category: 'ats',
    hosts: ['apply.workable.com'],
    urlPatterns: [/(^|\.)workable\.com$/i],
    capabilities: { ...FULL_PREP_CAPS, publicFeedDiscovery: true, automatedSubmitWithAuth: true },
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://apply.workable.com/*'],
    supportedPageTypes: ['public-widget-api', 'job-detail', 'application-form'],
    formDetectionMethod: 'workable-dom-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'user-authorized-submit',
    failureHandling: 'park-on-recaptcha; never-retry-uncertain-submit',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static form rules; live DOM unverified)',
    verificationStatus: 'live-unverified',
    notes: 'Supports Workable public board lookup and form autofill.',
  },
  {
    id: 'workday',
    name: 'Workday',
    category: 'ats',
    hosts: ['myworkdayjobs.com', 'myworkdaysite.com'],
    urlPatterns: [/(^|\.)(myworkdayjobs|myworkdaysite|workday)\.com$/i],
    capabilities: FULL_PREP_CAPS,
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://*/*'],
    supportedPageTypes: ['job-detail', 'multi-step-application', 'auth-gate'],
    formDetectionMethod: 'workday-data-automation-id-and-aria',
    fieldMapping: [...CORE_FIELD_MAPPING, 'repeatable_experience', 'repeatable_education', 'voluntary_disclosures'],
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'park-on-sign-in-gate; save-step-checkpoint; never-retry-uncertain-submit',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static Workday automation selectors)',
    verificationStatus: 'static-verified',
    notes: 'Multi-step enterprise ATS using [data-automation-id] selectors; pauses cleanly on sign-in gates and requires user submit.',
  },
  {
    id: 'zoho-recruit',
    name: 'Zoho Recruit',
    category: 'india-portal',
    hosts: ['zohorecruit.com', 'zohorecruit.in', 'zohopublic.com', 'zohopublic.in'],
    urlPatterns: [/(^|\.)(zohorecruit|zohopublic)\.(com|in|eu|com\.au)$/i],
    capabilities: FULL_PREP_CAPS,
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://*/*'],
    supportedPageTypes: ['job-detail', 'application-form'],
    formDetectionMethod: 'dom-label-and-attribute-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'park-on-captcha-or-validation-error; preserve-field-values',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static rules; live DOM unverified)',
    verificationStatus: 'live-unverified',
    notes: 'Common across Indian SMB & mid-market recruiters; India CTC & notice period fields supported.',
  },
  {
    id: 'keka',
    name: 'Keka Hire',
    category: 'india-portal',
    hosts: ['keka.com', 'kekahire.com'],
    urlPatterns: [/(^|\.)keka(hire)?\.com$/i],
    capabilities: FULL_PREP_CAPS,
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://*/*'],
    supportedPageTypes: ['job-detail', 'application-form'],
    formDetectionMethod: 'dom-label-and-attribute-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'park-on-missing-field-or-otp; never-retry-uncertain-submit',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static rules; live DOM unverified)',
    verificationStatus: 'live-unverified',
    notes: 'Popular India HRMS/ATS; maps Current CTC, Expected CTC, Notice Period, LWD, and Buyout.',
  },
  {
    id: 'darwinbox',
    name: 'Darwinbox',
    category: 'india-portal',
    hosts: ['darwinbox.in', 'darwinbox.com'],
    urlPatterns: [/(^|\.)darwinbox\.(in|com)$/i],
    capabilities: FULL_PREP_CAPS,
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://*/*'],
    supportedPageTypes: ['job-detail', 'multi-step-application'],
    formDetectionMethod: 'dom-label-and-attribute-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'park-on-login-or-otp; preserve-step-progress',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static rules; live DOM unverified)',
    verificationStatus: 'live-unverified',
    notes: 'Widely used by Indian enterprises; maps India CTC breakdown and academic percentages/CGPA.',
  },
  {
    id: 'naukri',
    name: 'Naukri',
    category: 'india-portal',
    hosts: ['naukri.com', 'www.naukri.com'],
    urlPatterns: [/(^|\.)naukri\.com$/i],
    capabilities: { ...FULL_PREP_CAPS, automatedSubmitWithAuth: false },
    requiredPermissions: ['activeTab', 'scripting'],
    supportedPageTypes: ['job-detail', 'portal-questionnaire'],
    formDetectionMethod: 'user-initiated-active-tab-clip-and-fill',
    fieldMapping: [...CORE_FIELD_MAPPING, 'current_company', 'total_experience', 'key_skills'],
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'prepare-only-and-user-submit; park-on-chatbot-or-otp',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (terms review recommended before auto-submit)',
    verificationStatus: 'terms-review-recommended',
    notes:
      'No background scraping. Retains user-initiated job clipping, JD scoring, Answer Bank preparation, and user-confirmed submission.',
  },
  {
    id: 'instahyre',
    name: 'Instahyre',
    category: 'india-portal',
    hosts: ['instahyre.com', 'www.instahyre.com'],
    urlPatterns: [/(^|\.)instahyre\.com$/i],
    capabilities: { ...FULL_PREP_CAPS, automatedSubmitWithAuth: false },
    requiredPermissions: ['activeTab', 'scripting'],
    supportedPageTypes: ['job-detail', 'screening-modal'],
    formDetectionMethod: 'user-initiated-active-tab-clip-and-fill',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'prepare-and-user-submit; park-on-auth-or-error',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (terms review recommended before auto-submit)',
    verificationStatus: 'terms-review-recommended',
    notes: 'Retains preparation & India CTC/notice field mapping on active tab with explicit user submit.',
  },
  {
    id: 'wellfound',
    name: 'Wellfound',
    category: 'startup-board',
    hosts: ['wellfound.com', 'angel.co'],
    urlPatterns: [/(^|\.)(wellfound\.com|angel\.co)$/i],
    capabilities: { ...FULL_PREP_CAPS, automatedSubmitWithAuth: false },
    requiredPermissions: ['activeTab', 'scripting'],
    supportedPageTypes: ['job-detail', 'pitch-application-modal'],
    formDetectionMethod: 'user-initiated-active-tab-clip-and-fill',
    fieldMapping: [...CORE_FIELD_MAPPING, 'cover_note', 'equity_expectation'],
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'prepare-and-user-submit; park-on-captcha-or-limit',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (terms review recommended before auto-submit)',
    verificationStatus: 'terms-review-recommended',
    notes: 'Retains startup pitch & form preparation on user-opened tab; requires explicit user submission.',
  },
  {
    id: 'oracle',
    name: 'Oracle Cloud HCM',
    category: 'ats',
    hosts: ['oraclecloud.com'],
    urlPatterns: [/\.oraclecloud\.com$/i],
    capabilities: FULL_PREP_CAPS,
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://*/*'],
    supportedPageTypes: ['job-detail', 'multi-step-application'],
    formDetectionMethod: 'dom-label-and-aria-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'park-on-verification-email-code; preserve-step-progress',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static rules)',
    verificationStatus: 'live-unverified',
    notes: 'Enterprise Oracle Recruiting Cloud; prepares fields across steps and pauses cleanly at email pin/verification gates.',
  },
  {
    id: 'icims',
    name: 'iCIMS',
    category: 'ats',
    hosts: ['icims.com'],
    urlPatterns: [/\.icims\.com$/i],
    capabilities: FULL_PREP_CAPS,
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://*/*'],
    supportedPageTypes: ['iframe-application', 'multi-step-application'],
    formDetectionMethod: 'dom-and-same-origin-iframe-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'detect-auth-or-cross-origin-iframe; park-for-user-review',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static rules)',
    verificationStatus: 'live-unverified',
    notes: 'Handles nested application frames where permitted and defers final submit to the user.',
  },
  {
    id: 'taleo',
    name: 'Taleo',
    category: 'ats',
    hosts: ['taleo.net'],
    urlPatterns: [/\.taleo\.net$/i],
    capabilities: FULL_PREP_CAPS,
    requiredPermissions: ['activeTab', 'scripting', 'optional_host:https://*/*'],
    supportedPageTypes: ['multi-step-application', 'auth-gate'],
    formDetectionMethod: 'dom-label-and-attribute-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'park-on-auth-wall; never-retry-uncertain-submit',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static rules)',
    verificationStatus: 'live-unverified',
    notes: 'Legacy enterprise ATS; parks cleanly at login walls and preserves partial progress.',
  },
  {
    id: 'generic-form',
    name: 'Company Career Form',
    category: 'generic',
    hosts: [],
    urlPatterns: [],
    capabilities: { ...FULL_PREP_CAPS, automatedSubmitWithAuth: false },
    requiredPermissions: ['activeTab', 'scripting'],
    supportedPageTypes: ['application-form', 'job-detail'],
    formDetectionMethod: 'accessible-label-and-input-type-heuristics',
    fieldMapping: CORE_FIELD_MAPPING,
    validationRules: STANDARD_VALIDATION,
    submissionPolicy: 'prepare-and-user-submit',
    failureHandling: 'highlight-unmatched-fields-for-user; never-auto-submit-unknown-forms',
    versionCompatibility: '>=0.62.0',
    lastVerifiedDate: '2026-11-30 (static generic form scan)',
    verificationStatus: 'static-verified',
    notes: 'Fallback adapter for arbitrary direct company career pages; always leaves final Submit to the user.',
  },
] as const;

const BY_ID = new Map<AdapterId, AtsAdapterSpec>(ATS_ADAPTER_REGISTRY.map(a => [a.id, a]));

export function detectAtsFromUrl(rawUrl: string): AtsAdapterSpec {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    for (const spec of ATS_ADAPTER_REGISTRY) {
      if (spec.urlPatterns.some(re => re.test(host))) return spec;
    }
  } catch {
    // Fall through to generic adapter
  }
  return BY_ID.get('generic-form')!;
}

export function getAdapterCapability(id: AdapterId): AtsAdapterSpec {
  return BY_ID.get(id) ?? BY_ID.get('generic-form')!;
}

export function listAdapters(): readonly AtsAdapterSpec[] {
  return ATS_ADAPTER_REGISTRY;
}

export function canAutoSubmitWithAuth(id: AdapterId): boolean {
  const spec = getAdapterCapability(id);
  return spec.capabilities.automatedSubmitWithAuth && spec.submissionPolicy === 'user-authorized-submit';
}
