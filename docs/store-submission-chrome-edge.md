# Referral Scout — Chrome Web Store & Microsoft Edge Partner Center Submission Packet (v0.62.0)

**Release Artifacts:** Built & verified via `pnpm check && pnpm package` (`59` Vitest test suites / `811` tests passing, strict `tsc --noEmit`, `scripts/check-build.mjs` MV3 pre-flight validator, and `referral-scout-v0.62.0-chrome-edge.zip`, `856.9 kB`).

---

## 1. Store Listing Metadata (Ready to Paste)

- **Extension Name:** `Referral Scout — Multi-Portal Jobs & ATS Prep` *(50 / 75 chars)*
- **Short Name (`manifest.json`):** `RefScout` *(8 / 12 chars — passes Edge & Chrome limit)*
- **Short Summary / Tagline (111 / 132 chars):**
  `Local-first career assistant: multi-portal job discovery, ATS application preparation, India Answer Bank, and Reply Copilot.`
- **Category:** `Productivity`
- **Primary Language:** `English`
- **Homepage / Support URL:** `https://github.com/arpitsingh6055/Referral-Scout`
- **Privacy Policy URL:** `https://referral-scout.vercel.app/privacy` *(canonical source in [`docs/privacy.md`](privacy.md))*

### Single-Purpose Description (Chrome Web Store Policy Statement)

> Referral Scout has a single purpose: helping job seekers discover openings from public job boards, prepare ATS job applications with an India-ready Answer Bank, and draft outreach/follow-up messages locally from one private browser workspace.

### Full Store Description (Chrome Web Store & Edge Add-ons)

> **Manage multi-portal job discovery, ATS preparation, India Answer Bank fields, and outreach drafts in one private local-first browser workspace.**
>
> Referral Scout is built for students, freshers, and professionals managing active job searches without expensive SaaS subscriptions:
>
> **Core Capabilities:**
> - **Multi-Portal Job Discovery:** Fetch public company job boards directly (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) and import or clip postings from Indian & global portals (Naukri, Instahyre, Wellfound, Internshala, Unstop, Superset, Cutshort, Hirist, IIMJobs, Foundit) with automatic cross-source deduplication.
> - **CV-First Candidate Profile:** Parse PDF/DOCX resumes offline using `pdfjs-dist`, manage education, employment, projects, and skills cleanly in IndexedDB, and export backups anytime.
> - **India-Ready 3-Tier Answer Bank:** Save Current/Expected/Fixed/Variable CTC, Notice Period, Last Working Day, Buyout Availability, 10th/12th/UG/PG grades, active backlogs, and work authorization once and reuse them cleanly on supported forms.
> - **Independent Reply Copilot:** Draft tailored messages across 8 career scenarios and 5 tones using offline deterministic templates or your chosen Local/BYOK AI provider — no external social-platform scraping required.
> - **Pre-Submission Application Preparation:** Prepare forms on major ATS platforms (Greenhouse, Lever, Ashby, Workday, Zoho Recruit, Keka, Darwinbox, Oracle, iCIMS, Taleo) with pre-submit validation catching missing required fields, bad emails/phones, wrong resumes, conflicts, and duplicates before submission.
> - **Local-First AI Router & Diagnostics:** Works 100% offline by default, or lets you connect Chrome Built-in AI, Local Ollama/LM Studio (`127.0.0.1`), or your own OpenAI / Gemini / Anthropic key with explicit data-transfer consent and transparent cost estimates.
>
> **Minimal Permissions & Safe by Design:**
> - **Zero Install-Time Host Permissions & Zero Content Scripts:** Every external API or ATS portal host permission is requested on demand per action.
> - **100% Local Storage:** Profile, CV, Answer Bank, jobs, contacts, and receipts stay in browser storage (`chrome.storage.local` + IndexedDB); API keys are masked in Diagnostics and excluded from exports.

---

## 2. Permission-by-Permission & Host Justifications

| Permission / Host Pattern | Store Review Justification (Copy-Paste) |
|---|---|
| **`storage` & `unlimitedStorage`** | Persists the user's local CV text/file, structured candidate profile, Answer Bank facts, discovered jobs, application queue state, and Reply Copilot contacts locally inside `chrome.storage.local` and IndexedDB without requiring a cloud account. |
| **`sidePanel`** | Renders the compact Referral Scout companion panel beside active ATS application pages or Workbench workflows. |
| **`scripting` & `tabs`** | Opens user-requested job/ATS tabs and injects sandboxed form-preparation helpers strictly on user action after runtime per-origin host permission approval. No static `content_scripts` run in the background. |
| **`alarms`** | Schedules durable queue lease recovery (`runner.ts`) without persistent background polling. |
| **`power`** | Requests temporary wake lock strictly while a user-initiated queue step or board sync runs. |
| **`contextMenus`** | Adds a toolbar right-click menu to toggle between Side Panel and Workbench tab. |
| **`system.memory`** | Reads available RAM transiently to bound background worker tab concurrency on low-RAM laptops; values are never stored or transmitted. |
| **`notifications`** | Alerts the user when an active workflow pauses for missing fields, login walls, or explicit review. |
| **`optional_host_permissions` (`api.openai.com`, `generativelanguage.googleapis.com`, `api.anthropic.com`, public ATS APIs, `127.0.0.1`/`localhost`, `mail.google.com`, `chatgpt.com`, `https://*/*`)** | Zero hosts are granted at install (`host_permissions` is empty). Each origin is requested strictly at runtime only when the user configures that AI provider, syncs that public ATS board, connects Gmail, or clicks prepare/fill on an explicit ATS domain. LinkedIn hosts and `http://*/*` wildcards are completely excluded. |

---

## 3. Privacy Practices & Data Usage Questionnaire Answers

### Chrome Web Store Privacy Tab & Edge Partner Center Data Disclosures
- **Does your extension collect or use user data?**
  - **Local Processing:** All candidate profile, CV, job, contact, and conversation data stays **locally on the user's device** (`chrome.storage.local` + IndexedDB).
  - **Optional Anonymous Install Counter (Off by Default):** Only if the user explicitly enables *"Allow anonymous install counting"* in Settings does the extension send an anonymous random install UUID (`uid`), extension version (`0.62.0`), and ISO timestamp (`at`) to `https://referral-scout.vercel.app/api/ping`. Zero names, LinkedIn handles, CVs, emails, jobs, or contacts are ever sent.
- **Data Categories Checked (Handled Locally on User Initiation):**
  - **Personally identifiable information:** Local Candidate Profile (name, email, phone, address) entered or uploaded by the user solely for autofilling their own job applications.
  - **Website content:** Job descriptions and employer/ATS form fields read strictly when the user triggers discovery or autofill on that page.
  - **Personal communications:** Only when the user triggers Gmail reply sync or LinkedIn outreach, read locally inside their own browser tab to match replies to tracked job opportunities.
- **Limited Use & Non-Sale Certifications (Check ALL 3):**
  1. **I do not sell or transfer user data to third parties**, outside of the approved use cases.
  2. **I do not use or transfer user data for purposes that are unrelated to my item's single purpose.**
  3. **I do not use or transfer user data to determine creditworthiness or for lending purposes.**

---

## 4. Reviewer Testing Instructions (Offline / No-Login-Required Walkthrough)

Store reviewers do **not** need a private LinkedIn account, Gmail account, or paid ChatGPT Plus subscription to verify the extension's core functionality:

1. **Install & Open Workbench:** Load the unpacked extension or install from `.zip`. Click the **Referral Scout** toolbar icon → click **Open setup dashboard** (or **Expand in Full Workbench →**) to open `workbench.html`.
2. **Test Offline CV Upload & Profile Review:**
   - Navigate to **Profile** (`#profile`) → upload any sample PDF/DOCX resume (or paste resume text).
   - Verify local PDF.js extraction works entirely offline with zero external network calls.
3. **Test Answer Bank & Pre-Flight Readiness:**
   - Navigate to **Answer Bank** (`#answers`) → click **Student / Fresher Mode** or toggle 1-click chips (`Work authorization`, `Notice period`, `Relocate`).
   - Verify values save immediately to IndexedDB and persist across page reloads.
4. **Test Campaign Creation & Command Centre:**
   - Navigate to **Campaign** (`#setup`) → create a sample campaign (e.g., *"Product Intern"*, *"Remote"*).
   - Navigate to **Overview / Today** (`#overview`), **Jobs** (`#jobs`), **Applications** (`#applications`), **People & Conversations** (`#people`), and **Outcomes** (`#activity`) to verify every screen renders cleanly without console errors or crashes when LinkedIn/ChatGPT/Gmail are disconnected.
5. **Verify Safety & Reset Controls:**
   - Navigate to **Settings** (`#settings`) → verify **Export a backup** downloads a clean JSON backup (excluding API keys) and **Delete everything** cleanly wipes all local IndexedDB + `chrome.storage` state.

---

## 5. Store Visual Asset Checklist

| Asset | Required Dimensions | Format & Alpha Rule | Status |
|---|---|---|---|
Edge and Chrome do not ask for the same things. Edge **requires** a square store logo and treats screenshots as
optional promotional media; Chrome is the reverse. Both sets are ready in `docs/store-assets/`.

| Asset | Required Dimensions | Format & Alpha Rule | Edge | Chrome | Status |
|---|---|---|---|---|---|
| **Extension Icon** | `16`, `32`, `48`, `128` px | PNG | Required | Required | Shipped in the package (`dist/icons/`) |
| **Extension Store Logo** | `300x300` recommended, `128x128` minimum | PNG, square | **Required** | n/a | `docs/store-assets/edge-store-logo-300.png` |
| **Store Screenshots (1–6)** | `1280x800` or `640x400` | PNG or JPEG, **no alpha** | Optional | **Required (≥1)** | 3 ready: `docs/store-assets/screenshot-{1,2,3}-*-1280x800.png`, verified `colorType=2` (no alpha) |
| **Small Promo Tile** | `440x280` | PNG or JPEG, **no alpha** | Optional | Optional | Not produced; only needed for Chrome featured placement |
| **Marquee Promo Tile** | `1400x560` | PNG or JPEG, **no alpha** | Optional | Optional | Not produced |

The store logo is the 128 px icon resampled to 300 px. The mark is flat colour and bold letterforms, so it
enlarges cleanly; if the original design file still exists, re-exporting at 300 px natively is marginally sharper.
The screenshots are the real side-panel captures (600x1500) centred on the product's own dark canvas (`#090b10`),
which is what makes them fit a 1280x800 frame without distortion or cropping.

## 6. Edge Partner Center Submission Checklist

| Step | Field | Value |
|---|---|---|
| Package | Upload | `release/referral-scout-v0.62.0-chrome-edge.zip` (856.9 kB) |
| Properties | Category | Productivity |
| Properties | Privacy policy URL | **Must be a public URL.** `docs/privacy.md` is the source text; host it (e.g. under the existing `referral-scout.vercel.app` domain) and paste that link. Edge requires it because the extension handles personal data. |
| Properties | Website | `https://referral-scout.vercel.app` |
| Properties | Support contact | Set a monitored address |
| Store listing | Display name | Taken from the manifest: `Referral Scout — Jobs, Referrals & Autofill` (43 chars) |
| Store listing | Short description | Taken from the manifest `description` (111 chars) |
| Store listing | Description | 250–10,000 characters. Use the full store description in section 1 above. |
| Store listing | Store logo | `docs/store-assets/edge-store-logo-300.png` |
| Store listing | Screenshots | The three 1280x800 files in `docs/store-assets/` |
| Availability | Markets | Publisher's choice; the extension is not market-restricted |

Only two things in this list cannot be prepared from the repository: a Partner Center developer account, and the
privacy policy hosted at a public URL. Everything else is ready to paste or upload.
