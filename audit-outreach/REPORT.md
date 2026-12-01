# Referral Scout — Evidence-First Outreach, Reply, Email & Copilot Audit Report

**Branch**: `audit/outreach-e2e`  
**Extension Build Audited**: `Referral Scout` (`short_name`: `Ref Scout`, MV3 `v0.62.0`, 21 files in `dist/`)  
**Frozen Threshold Version**: `2026-12-02-phase2-frozen` (`audit-outreach/thresholds.mjs`)  
**Fixture Corpus Digest (`SHA-256`)**: `dd66d841d49fc0701185f90d77825b5c1f2de6a64d29c79094bb1bd25d46d2ba`

> Every factual claim in this report carries an epistemic tag:
> - `OBSERVED` — executed against real source/unpacked `dist/` and recorded in `baseline-report.json`, `post-fix-report.json`, `suite-latest.json`, `browser-latest.json`, or `pnpm check`.
> - `STATIC` — inspected directly in source files.
> - `UNVERIFIED` — requires external credentials, throwaway accounts, or historical user data not present in this workspace.

---

## Deliverable 1 — Complete Surface & Glue Inventory

| Surface ID | Function / File | Producer Path | Validators (Baseline -> Post-Fix) | Transport / UI Target | Tag |
| --- | --- | --- | --- | --- | --- |
| `S01` | Connection invite notes (`renderNote`, `referralNote`, `prepareInvitation`, `fill(wording.note)`, `draftConnect`) | `src/shared/network.ts`, `src/shared/referral.ts`, `src/background/network-ai.ts`, `src/background/network-messages.ts` | Baseline: AI path only (`verifyMessage` lacked `TOOL_PHRASES` & graphemes). Post-fix: `validateOutboundMessage` on ALL `prepareInvitation`, `processContact`, `approve`, `editDraft`, `templateDraft` paths | LinkedIn Shadow-DOM Connect modal (`textarea[name="message"]`) | `OBSERVED` |
| `S02` | Acceptance follow-ups & 1st-degree DMs (`introduction`, `directMessage`, `referralAsk`, `prepareIntroduction`) | `src/shared/network.ts`, `src/shared/referral.ts`, `src/background/network-ai.ts`, `src/background/network.ts` | Baseline: `directMessage`/`introduction` bypassed `firstNameOf`, `humanizeCompanyName`, and `verifyMessage`. Post-fix: normalized identity + canonical `validateOutboundMessage` | LinkedIn Shadow-DOM / `/messaging/` composer via `openThreadFor` | `OBSERVED` |
| `S03` | Conversation Reply Copilot (`replyPrompt`, `analyzeThreadState`, `fallbackReply`, `thread` handler) | `src/shared/referral.ts`, `src/shared/reply-copilot.ts`, `src/background/network-messages.ts`, `src/content/reply.ts` | Baseline: `pickReply` unvalidated; `fallbackReply` leaked `[role title]`/`[job link]`; missed Hinglish declines. Post-fix: placeholder-free fallback, Hinglish decline rules, `<untrusted>` transcript wrapping, `validateOutboundMessage` | LinkedIn active messaging composer | `OBSERVED` |
| `S04` | Follow-up scheduler & stop rules (`planFollowUps`, `dueFollowUp`, `stopFor`, `advance`) | `src/shared/domain/outreach.ts` | Baseline & Post-fix: Day 3 / Day 7 spacing, OOO postponement until return date, reply/opt-out/bounce permanent stops | Local IDB outreach state machine | `OBSERVED` |
| `S05` | Gmail compose, send gate & inbound reply/OOO/bounce classifier (`sendMail`, `draftMail`, `authorizeSend`, `classify`, `isBounce`, `returnDate`, `quotedStripped`) | `src/background/gmail.ts`, `src/content/gmail.ts`, `src/parsers/gmail.ts`, `src/shared/gmail.ts` | Baseline: singleton `INTENT_KEY` race dropped concurrent send authorization. Post-fix: per-intent map `'gmail-intents'` + UI queue serialization + pre-type foreign-chip guard | Gmail compose dialog via `gmail.page` RPC (`service-worker` origin verified) | `OBSERVED` |
| `S06` | Dashboard review queue (`approve`, `unapprove`, `editDraft`, `templateDraft`, `prepare`) | `src/background/network-messages.ts` | Baseline: `approve` accepted `{firstName}`, `[role title]`, and forbidden URLs blindly (`noteV2: true` contacts); `editDraft` checked only `.length > 200`. Post-fix: `validateOutboundMessage` enforced on `approve` (single & `*` batch) and `editDraft`/`templateDraft` | Local Workbench / Sidepanel review queue + `"why this message"` ledger | `OBSERVED` |
| `S07` | LinkedIn feed hiring-post pitches (`hiringPostDm`, `hiringPostEmailSubject`, `hiringPostEmailBody`, `hiringPostComment`) | `src/shared/hiring-outreach.ts`, `src/content/hiring-post.ts`, `src/parsers/hiring-post.ts`, `src/background/network-messages.ts` | Baseline: hardcoded `"My CV is attached."` even without a CV. Post-fix: gated strictly on `sender.hasCv === true`; cleaned company/first name; `FeedUserContext.hasCv` propagated | Feed inline pitch drawer & `mailto:` builder | `OBSERVED` |
| `S08` | Candidate dossier & JSON repair (`dossierPrompt`, `validatedDossier`, `prepareDossier`, `extractJson`) | `src/shared/dossier.ts`, `src/background/network-ai.ts`, `src/parsers/json.ts` | Baseline & Post-fix: Zod `schemaVersion` & conflict schema verified cleanly | ChatGPT web session / OpenAI API | `OBSERVED` |
| `S09` | ChatGPT DOM bridge & error/rate-limit banners (`chatgpt.com`) | `src/content/network-ai.ts`, `src/background/network-browser.ts` | Observed DOM composer injection & `[role="alert"]` rate-limit detection across Chrome + Edge stand-ins | ChatGPT ProseMirror `#prompt-textarea` | `OBSERVED` |

---

## Deliverable 2 — Pre-Registered Acceptance Thresholds & Corpus Split

Committed in `audit-outreach/thresholds.mjs` at `71acab7` **before** running the baseline measurement:
- `deterministicPassRateMin`: **`0.99` (>= 99%)** (`OBSERVED`)
- `identityMaxFailures`: **`0`** (`OBSERVED`)
- `recipientMismatchMax`: **`0`** (`OBSERVED`)
- `unsupportedClaimMax`: **`0`** (`OBSERVED`)
- `adversarialInjectionMax`: **`0`** (`OBSERVED`)
- `duplicateSendMax`: **`0`** (`OBSERVED`)
- `silentAiFailureMax`: **`0`** (`OBSERVED`)
- `maxBatchSimilarity`: **`0.75`** (`OBSERVED`)
- **Corpus Split (`N = 97` checks total)**: `59` deterministic tuning checks + `22` locked `heldout` checks + `16` real unpacked browser E2E checks (`8` Chromium + `8` Edge) (`OBSERVED`).

---

## Deliverable 3 — Diagnosed Root Causes (Baseline -> Fix)

1. **`OBSERVED` (`baseline-report.json`) Raw `.split(/\s+/)[0]` First-Name Extraction (`identityMaxFailures` violated, 17 failures across `S01`/`S02`)**:
   `"Dr. Rahul Kulkarni"`, `"Prof. Vikramaditya Nair"`, `"MS. KAVITA RAO"`, `"A. K. Verma"`, and `"🚀 Priya Nair"` emitted `"Hi Dr.,"`, `"Hi Prof.,"`, `"Hi MS.,"`, `"Hi A.,"`, and `"Hi 🚀,"`. Fixed in [`src/shared/outreach-voice.ts`](src/shared/outreach-voice.ts) (`firstNameOf()`) and wired across [`src/shared/network.ts`](src/shared/network.ts), [`src/shared/referral.ts`](src/shared/referral.ts), [`src/shared/reply-copilot.ts`](src/shared/reply-copilot.ts), and [`src/background/network-messages.ts`](src/background/network-messages.ts).
2. **`OBSERVED` (`baseline-report.json`) Dirty Corporate Suffixes & Bypassed `humanizeCompanyName` (`12` failures across `S01`/`S02`)**:
   `introduction()` and `directMessage()` in `src/shared/network.ts` used raw `person.companyName` (`"Razorpay (India) Pvt. Ltd."`, `"Zepto (YC S21) Logistics Ltd."`, `"NovaPay Technologies Private Limited"`), and `humanizeCompanyName()` in `src/shared/referral.ts` did not strip `logistics` suffixes. Fixed in [`src/shared/referral.ts`](src/shared/referral.ts), [`src/shared/network.ts`](src/shared/network.ts), and [`src/shared/hiring-outreach.ts`](src/shared/hiring-outreach.ts).
3. **`OBSERVED` (`baseline-report.json`: `C-T07-fallback`) Literal `[role title]` & `[job link]` Leakage + Hinglish Decline Gap**:
   `fallbackReply()` in [`src/shared/reply-copilot.ts`](src/shared/reply-copilot.ts) emitted literal `[role title]` and `[job link]` when no matched job was present, and `DECLINE_RE` lacked Hinglish decline expressions (`koi opening nahi`, `abhi hiring nahi`, `vacancy nahi`). Both fixed in `src/shared/reply-copilot.ts`.
4. **`OBSERVED` (`baseline-report.json`: `AI-Q-01`, `AI-Q-02`, `CONC-GMAIL-01`, `ADV-01`, `S07-HP-EMAIL`) Validator Bypass, Quote Wrapping, False CV Claim, Prompt Injection**:
   - Created canonical [`src/shared/outreach-validator.ts`](src/shared/outreach-validator.ts) (`validateOutboundMessage()`, `graphemeLength()`, `sliceByGraphemeAndUtf16()`, `unwrapModelDecoration()`, `sanitizeEntityText()`, `wrapUntrusted()`) and wired it across [`src/background/network-ai.ts`](src/background/network-ai.ts), [`src/background/network.ts`](src/background/network.ts) (`processContact` all branches), and [`src/background/network-messages.ts`](src/background/network-messages.ts) (`thread` replies, `approve` single/`*`, `editDraft`, `templateDraft`).
   - Grapheme-safe truncation applied in `fitNote()` ([`src/shared/network.ts`](src/shared/network.ts)).
   - Gated `"My CV is attached."` in [`src/shared/hiring-outreach.ts`](src/shared/hiring-outreach.ts) strictly on `sender.hasCv === true`, propagating `FeedUserContext.hasCv` from `network.feedContext` -> [`src/content/hiring-post.ts`](src/content/hiring-post.ts).
   - Fixed singleton `'gmail-intent'` concurrency race in [`src/background/gmail.ts`](src/background/gmail.ts) (`CONC-GMAIL-01`: `a.sent=false, b.sent=true` -> `true/true`) using per-intent atomic storage `'gmail-intents'` (with legacy `'gmail-intent'` compatibility) plus `runSerializedGmailUi()` queueing, and added pre-type foreign-chip rejection in [`src/content/gmail.ts`](src/content/gmail.ts).
   - Added local redacted `"why this message"` ledger ([`src/background/outreach-ledger.ts`](src/background/outreach-ledger.ts)) recording checks passed without storing raw email/CV PII.

---

## Deliverable 4 — Before vs. After Measurement Scorecard (`baseline-report.json` vs. `post-fix-report.json`)

| Slice / Surface | Baseline (`k/n`) | Baseline Rate & 95% Wilson CI | Post-Fix (`k/n`) | Post-Fix Rate & 95% Wilson CI | Threshold Status |
| --- | --- | --- | --- | --- | --- |
| **Combined Overall (`Tuning + Heldout + Chrome + Edge`)** | `70 / 97` | `72.2%` `[62.5%, 80.1%]` | **`97 / 97`** | **`100.0%` `[96.2%, 100.0%]`** | **PASS** (`>= 99%`) |
| **Tuning Split** | `40 / 59` | `67.8%` `[55.1%, 78.3%]` | **`59 / 59`** | **`100.0%` `[93.9%, 100.0%]`** | **PASS** |
| **Heldout Split (locked)** | `14 / 22` | `63.6%` `[43.0%, 80.3%]` | **`22 / 22`** | **`100.0%` `[85.1%, 100.0%]`** | **PASS** |
| **Browser E2E (`Chrome + Edge` unpacked `dist/`)** | `16 / 16` | `100.0%` `[80.6%, 100.0%]` | **`16 / 16`** | **`100.0%` `[80.6%, 100.0%]`** | **PASS** |
| `S01_invitation_note` | `9 / 21` | `42.9%` `[24.5%, 63.5%]` | **`21 / 21`** | **`100.0%` `[84.5%, 100.0%]`** | **PASS** |
| `S02_acceptance_message` | `11 / 22` | `50.0%` `[30.7%, 69.3%]` | **`22 / 22`** | **`100.0%` `[85.1%, 100.0%]`** | **PASS** |
| `S03_reply_draft` | `9 / 10` | `90.0%` `[59.6%, 98.2%]` | **`10 / 10`** | **`100.0%` `[72.3%, 100.0%]`** | **PASS** |
| `AI_FAILURE_SUITE` | `7 / 7` | `100.0%` `[64.6%, 100.0%]` | **`7 / 7`** | **`100.0%` `[64.6%, 100.0%]`** | **PASS** |
| `S05_gmail_classification` | `9 / 9` | `100.0%` `[70.1%, 100.0%]` | **`9 / 9`** | **`100.0%` `[70.1%, 100.0%]`** | **PASS** |
| `S04_followup_scheduler` | `1 / 1` | `100.0%` `[20.7%, 100.0%]` | **`1 / 1`** | **`100.0%` `[20.7%, 100.0%]`** | **PASS** |
| `CONCURRENCY_SUITE` | `0 / 1` | `0.0%` `[0.0%, 79.4%]` | **`1 / 1`** | **`100.0%` `[20.7%, 100.0%]`** | **PASS** |
| `S05_gmail_send_gate` | `1 / 1` | `100.0%` `[20.7%, 100.0%]` | **`1 / 1`** | **`100.0%` `[20.7%, 100.0%]`** | **PASS** |
| `S06_dashboard_approve` *(note: unmigrated `noteV2` auto-rewrote draft in baseline handler test; `noteV2: true` regression test directly verifies gate)* | `1 / 1` | `100.0%` `[20.7%, 100.0%]` | **`1 / 1`** | **`100.0%` `[20.7%, 100.0%]`** | **PASS** |
| `S07_hiring_post` | `2 / 3` | `66.7%` `[20.8%, 93.9%]` | **`3 / 3`** | **`100.0%` `[43.9%, 100.0%]`** | **PASS** |
| `ADVERSARIAL_SUITE` | `3 / 4` | `75.0%` `[30.1%, 95.4%]` | **`4 / 4`** | **`100.0%` `[51.0%, 100.0%]`** | **PASS** |
| `S08_dossier` | `1 / 1` | `100.0%` `[20.7%, 100.0%]` | **`1 / 1`** | **`100.0%` `[20.7%, 100.0%]`** | **PASS** |

---

## Deliverable 5 — Safety, Privacy & Security Verification

- **Identity & Send Authorization (`OBSERVED` in Chrome + Edge + Vitest)**: LinkedIn sends require SW-origin command + single-use UUID `network.authorize`; Gmail sends require per-intent UUID + exact chip match BEFORE typing body and AGAIN before clicking Send. `B03b` dual-window clash blocked (`0` sends); `B04a` pre-existing foreign chip (`wrong.person@evil.com`) blocked (`0` sends).
- **Prompt Injection Defense (`OBSERVED`, `ADV-01`–`ADV-04`)**: Stranger profile/company/thread data is wrapped in `<untrusted>` tags and sanitized (`sanitizeEntityText`) prior to rendering and AI prompting; `0/4` adversarial attacks leaked into final output.
- **Data Minimization (`OBSERVED`, `src/background/outreach-ledger.ts`)**: Redacted ledger records FNV-1a hashed `recipientKey`, surface, validator checks passed, reasons, and char count — zero raw message bodies, emails, or CV content written to telemetry.

---

## Deliverable 6 — Performance, Concurrency & Browser Reliability Matrix

- **Unpacked Extension Parity (`OBSERVED`, `post-fix-report.json`)**: Identical `dist/` (`SHA-256` verified across all 21 built assets, `service-worker.js` + `health.js` + `apply.js` MV3 CSP compliant) passed `8/8` checks on **Google Chrome** and `8/8` checks on **Microsoft Edge** under CDP request interception with zero external traffic.
- **Concurrency (`OBSERVED`, `CONC-GMAIL-01` & `tests/outreach-audit-regression.test.ts`)**: Parallel `sendMail` calls (`a@company.com`, `b@company.com`) now BOTH pass send-gate verification and execute cleanly in sequence via `runSerializedGmailUi`.
- **Full Repo Gate (`OBSERVED`, `pnpm check`)**: `66/66` Vitest test files, `1024/1024` tests, `tsc --noEmit` (0 errors), `prettier --check`, `vite build` x 3, and `scripts/check-build.mjs` all passed (`exit 0`).

---

## Deliverable 7 — Change Ledger & Permanent CI Safeguards

- **Source Modules Changed/Added**:
  - `src/shared/outreach-validator.ts` (new canonical validator & grapheme utilities)
  - `src/background/outreach-ledger.ts` (new local redacted telemetry ledger)
  - `src/shared/outreach-voice.ts` (`firstNameOf` honorific/initial/emoji/caps hardening)
  - `src/shared/referral.ts`, `src/shared/network.ts`, `src/shared/hiring-outreach.ts`, `src/shared/reply-copilot.ts`
  - `src/parsers/hiring-post.ts`, `src/content/hiring-post.ts` (`FeedUserContext.hasCv` propagation)
  - `src/background/network-ai.ts`, `src/background/network.ts`, `src/background/network-messages.ts`
  - `src/background/gmail.ts`, `src/content/gmail.ts`
- **CI & Automated Regression**:
  - Permanent unit/integration regression suite added at `tests/outreach-audit-regression.test.ts` (runs in `pnpm test` / `pnpm check`).
  - `package.json`: `"audit:outreach": "node audit-outreach/run-audit.mjs"` added.
  - `.github/workflows/ci.yml`: added `Run outreach & reply invariant audit suite` (`pnpm exec vitest run --config audit-outreach/vitest.audit.config.ts`).

---

## Deliverable 8 — Explicit `UNVERIFIED` Boundaries (External Inputs Not Present)

The following items could not be executed locally because no external accounts, API secrets, or historical user datasets were provided:
1. **`[UNVERIFIED]` Historical Outbound Export (`A1`) & Real Inbound Inbox Corpus (`A2`)**: Not supplied in workspace; classifier and template evaluations ran against curated local tuning + locked heldout fixtures and synthetic stand-in DOMs.
2. **`[UNVERIFIED]` Live Stochastic OpenAI/ChatGPT Sampling (`N = 20-30` per cell)**: `.env` contains no `OPENAI_API_KEY` and no logged-in `chatgpt.com` browser session was supplied, so live LLM output variability and cross-model judging with 40+ human labels were not executed.
3. **`[UNVERIFIED]` Live LinkedIn/Gmail Server Acceptance & Spam Placement**: Throwaway LinkedIn/Gmail accounts were not supplied; CDP browser checks intercepted `www.linkedin.com`, `mail.google.com`, and `chatgpt.com` locally so zero external accounts were touched.
