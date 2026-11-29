# Referral Scout — System Architecture (`v0.62.0`)

This document describes the live implemented architecture of **Referral Scout**, verified directly against `src/`, `manifest.json`, and the `59`-file (`811`-test) Vitest suite.

---

## 1. Design Principles

1. **Restricted Integration Boundary (`v0.62.0`):** Automated LinkedIn scraping, invites, DMs, Easy Apply automation, background tab monitoring, and anti-detection timing are blocked (`src/shared/linkedin-boundary.ts`). All career workspace features function independently via CV uploads, manual contact/URL entry, public ATS APIs, optional Gmail sync, and external ATS adapters.
2. **Tab is a lease, never identity:** Browser `tabId` values vanish on restart and are reassigned to unrelated tabs. Every queued application is anchored by durable `applicationId` in IndexedDB with an expiring `WorkerLease` (`LEASE_MS = 90_000` in [`application-task.ts`](../src/shared/state-machines/application-task.ts)).
3. **Human-in-the-loop & Validation before submission:**
   - Pre-submission validator ([`apply-validation.ts`](../src/shared/apply-validation.ts)) checks missing required fields, email/phone syntax, resume attachment, unanswered screening prompts, Answer Bank conflicts, and duplicates before submission.
   - Portal capability contracts ([`ats-registry.ts`](../src/shared/ats-registry.ts)) restrict automated submit strictly to user-authorized permitted ATS boards; complex/external portals default to preparation + manual submit.
   - `isSafeToAutoRetrySubmission()` never retries after `uncertain`, `submitted`, already-applied, CAPTCHA, or security challenges.
4. **Local-first AI & Storage:** Zero Referral Scout backend database. `manifest.json` declares zero install-time `host_permissions` and zero static `content_scripts`. All external AI calls route through `ai-router.ts` (default `'none'` offline rules; optional Built-in Prompt API, local loopback Ollama/LM Studio, or user-consented BYOK OpenAI/Gemini/Anthropic).

---

## 2. Module Map

| Directory / Module | Responsibilities |
| --- | --- |
| [`manifest.json`](../manifest.json) | MV3 manifest (`v0.62.0`, 10 narrow permissions, **0 install-time `host_permissions`**, **0 static `content_scripts`**, strict CSP `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`) |
| [`src/shared/linkedin-boundary.ts`](../src/shared/linkedin-boundary.ts) | Compile-time and runtime LinkedIn compliance boundary (`LinkedInRestrictedError`, `checkLinkedInBoundary`, `isLinkedInUrl`) |
| [`src/shared/ats-registry.ts`](../src/shared/ats-registry.ts) | Integration Capability Registry declaring permissions, page types, field mappings, submission policies, and verification status across 16 adapters |
| [`src/shared/apply-validation.ts`](../src/shared/apply-validation.ts) | Pre-submission blocker/warning validator & ambiguous-retry refusal (`validatePreSubmit`, `isSafeToAutoRetrySubmission`) |
| [`src/shared/reply-copilot.ts`](../src/shared/reply-copilot.ts) | Independent 8-scenario × 5-tone drafting engine with local templates + optional AI prompt builder |
| [`src/connectors/job-sources/multi-portal.ts`](../src/connectors/job-sources/multi-portal.ts) | Public JSON API discovery (Greenhouse, Lever, Ashby, SmartRecruiters, Workable), India & ATS URL classification, metadata/INR extraction, `deduplicateJobs()` |
| [`src/shared/ai-router.ts`](../src/shared/ai-router.ts) & [`network-ai.ts`](../src/background/network-ai.ts) | 7-provider Local-First AI Router, cloud consent guard, cost estimator, key masking, loopback URL check, secret redaction |
| [`src/background/migration-v8.ts`](../src/background/migration-v8.ts) & [`diagnostics.ts`](../src/background/diagnostics.ts) | Atomic backup, non-destructive `v7 -> v8` migration + rollback, and zero-leakage Diagnostics builder |
| [`src/background/service-worker.ts`](../src/background/service-worker.ts) | MV3 entry point, startup `migrateV7ToV8()`, message router registration, wake-lock lifecycle, notification handlers |
| [`src/background/runner.ts`](../src/background/runner.ts) & [`campaign.ts`](../src/background/campaign.ts) | Application queue scheduler, worker poll loop, `recoverQueue()`, `staleNeedsYou()` self-healing, exception resolution |
| [`src/background/workspace.ts`](../src/background/workspace.ts) & [`profileStorage.ts`](../src/background/profileStorage.ts) | Candidate profile/CV/Answer Bank handlers, Multi-Portal sync, Reply Copilot backend, Diagnostics, and verified profile snapshot sync |
| [`src/shared/domain/facts.ts`](../src/shared/domain/facts.ts) | Expanded India-ready `CATALOGUE` (fixed/variable/current/expected CTC, notice period, LWD, buyout, 10th/12th/UG/PG/backlogs), alias matching, smart defaults |
| [`src/ui/workbench/`](../src/ui/workbench/) & [`src/ui/sidepanel.ts`](../src/ui/sidepanel.ts) | Full-tab Workbench (`overview`, `jobs`, `applications`, `needs-you`, `referrals`, `people`, `answers`, `profile`, `setup`, `settings`, `diagnostics`, `welcome`, `activity`) + Side Panel |

---

## 3. Application State Machine (`application-task.ts`)

```text
queued ──▶ opening ──▶ filling ──▶ ready ──▶ submitted ──▶ closed
  ▲           │           │          │           ▲
  │           ▼           ▼          ▼           │
  └────── needs-you ◀─────┴────── uncertain ─────┘
              │                      ▲
              └── (staleNeedsYou self-heal if all blockedBy exceptions resolved)
```

- **Lease recovery:** `orphaned()` returns active (`opening | filling | ready`) tasks whose `lease.expiresAt` elapsed, returning safe items to `queued` or attempted ones to `uncertain`.
- **Orphaned blocker healing:** `staleNeedsYou()` returns safe-to-retry `needs-you` tasks whose `blockedBy` exception IDs are absent from open campaign exceptions.
- **Explicit submission confirmation:** `uncertain -> submitted` (`"It went through"`) or `uncertain -> queued` (`"It did not"`, clearing `submission` & resolving open `submission-uncertain` exceptions).

---

## 4. Ranking, Company Pin Boost & Budget Allocation (`allocator.ts`)

1. **Contact Score (`scoreContact()`):**
   `round(100 * (0.25 * relationship + 0.30 * roleRelevance + 0.20 * hiringRelevance + 0.15 * opportunity + 0.10 * confidence))`
   where `opportunity = clamp(0.7 * (opportunityFit / 100) + 0.3 * opportunityFreshness)`.
   Tiers: `>=85 P1`, `>=65 P2`, `<65 P3`.
2. **Company Ranking (`rankCompanies()`):**
   Groups contacts by `canonicalCompany()` and scores:
   `min(100, round(0.65 * bestContactScore + 0.25 * bestOpportunityFit + min(10, (contactCount - 1) * 5) + (pinned ? 15 : 0)))`
   emitting transparent `reasons[]`.
3. **Allocation (`allocate()`):**
   Iterates company-by-company breadth-first (`depth = 1..maxPerCompany`). Pinned companies sort first at equal depth, claim budget slots ahead of unpinned employers, and bypass the `diminishingHours` cooldown timer.

---

## 5. Storage Schema & Bi-Directional Sync

- **IndexedDB Stores (`src/shared/persistence/campaign-store.ts`):**
  `campaigns`, `jobs`, `companies`, `profiles`, `applications`, `exceptions`, `facts`, `contacts`, `outreach`, `threads`, `aiContexts`, `events`, `notifications`, `audit`.
  Every read-modify-write runs inside a single IndexedDB transaction via `change()`.
- **`chrome.storage.local` Cross-Context Keys:**
  - `rs_live_progress_v1`: Monotonic cross-context task progress shared between service worker, Workbench, and Side Panel.
  - `rs_profile_snapshot_v1`: Verified summary read back after approving AI profile drafts (`profileStorage.ts`).
- **Bi-Directional Answer Sync:**
  - `saveNormalizedProfileApproval()` calls `factsFromProfileSnapshot()` to populate identity, education, current employment, and preferences into `facts`.
  - `saveFact` and `applyStudentDefaults` in `workspace.ts` mirror updates back into `CandidateProfile`, `rs_profile_snapshot_v1`, and legacy `apply-profile.details` (`PROFILE_KEY`).
