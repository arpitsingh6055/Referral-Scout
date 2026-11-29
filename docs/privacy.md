# Referral Scout Privacy Policy (v0.62.0)

**Effective Date:** 30 November 2026  
**Product:** Referral Scout (Chrome & Edge Manifest V3 Browser Extension)  
**Published Policy URL:** https://referral-scout.vercel.app/privacy

Referral Scout is built on a **local-first, user-controlled architecture**. There is no proprietary Referral Scout cloud account, database, or ad-tracking SDK. Your personal profile, CV files, job search targets, contacts, and application history remain in browser storage on your device unless you explicitly initiate an action using your own selected AI provider, public ATS board endpoint, Gmail session, or target employer application portal.

---

## 1. Data Stored Locally on Your Device

Referral Scout stores the following records locally inside your browser (`chrome.storage.local` and extension-owned IndexedDB stores):

- **Candidate Profile & Documents:** Uploaded PDF/DOCX CV files and extracted text, plus your structured identity (name, email, phone, location, portfolio URLs), education history, work experience, projects, and skills.
- **Answer Bank & Learned Application Responses:** Reusable factual answers (such as work authorization by country, current/expected/fixed/variable CTC, notice period, last working day, buyout availability, 10th/12th/UG/PG scores, backlogs, graduation year, and responses remembered when you answer an application prompt). Sensitive diversity/EEO disclosures and legal signatures are never inferred from your CV.
- **Job Discovery, Opportunity Workspaces & Campaign Records:** Target roles, locations, discovered public-board/clipped job listings, fit assessments, shortlisted roles, company priority pins, pre-flight readiness checks, opportunity notes/outcomes, and queued/submitted application states.
- **Contacts, Reply Copilot & Outreach Logs:** Manually entered contact details, historical records preserved across upgrades, Reply Copilot drafts, follow-up reminders, and user-initiated Gmail conversation thread metadata (`conversations` and `outreach` IndexedDB stores). Referral Scout `v0.62.0` performs zero background scraping or DOM automation on LinkedIn.

**Device Memory Readings (Not Stored):**  
Referral Scout reads your device's total and available physical memory through the browser's `system.memory` permission so it can scale concurrency and keep your browser responsive. These readings are never written to storage, never included in a data export, and never transmitted anywhere.

**Retention & Deletion Controls:**  
You retain full control of your data. In **Workbench → Settings** or **Diagnostics**, you can inspect stored permissions and counts, export a local JSON backup (`Export data`, which deliberately excludes API keys and scrubs secrets), delete your saved CV (`Delete CV`), suppress individual contacts permanently, or wipe all local extension data at once (`Delete everything`).

---

## 2. Website Sessions & External Transfers You Initiate

Referral Scout never collects or stores your LinkedIn, Google/Gmail, or AI provider passwords or authentication cookies, and requests **zero install-time host permissions**. External requests occur only after explicit user action and runtime origin permission grants:

- **LinkedIn Restricted Boundary (v0.62.0):** Automated LinkedIn scraping, messaging, invitations, Easy Apply automation, and background tab monitoring are disabled. Users retain their previously saved IndexedDB records and can enter contacts, notes, or exported CV/resume files directly inside the Workbench.
- **Local-First AI Router (User-Selected):**
  - **Offline Templates & Rules Only / Chrome Built-in AI (`LanguageModel`):** Zero data leaves your device.
  - **Local Loopback AI Server (`http://127.0.0.1` / `localhost`):** Sends prompts only to your local Ollama / LM Studio server.
  - **Cloud BYOK APIs (`openai-api`, `gemini-api`, `anthropic-api`) or Optional ChatGPT Web Session (`chatgpt.com`):** Requires explicit in-product data-transfer consent and per-origin host permission before sending active task prompt text directly to the chosen provider under your own account/billing. API keys stay strictly in browser storage and are masked in UI/Diagnostics and excluded from exports.
- **Public ATS Boards & Employer Portals:** Public job-board discovery (`boards-api.greenhouse.io`, `api.lever.co`, `api.ashbyhq.com`, `api.smartrecruiters.com`, `apply.workable.com`) and per-origin ATS autofill request origin permission dynamically on user click. Complex/external portals retain preparation and pause for explicit manual submission.
- **Gmail (`mail.google.com`, Optional):** Requested on-demand when clicking **Connect Gmail** strictly for user-initiated drafting and reply checks in your own browser tab.

---

## 3. Optional Anonymous Usage Counting (Off by Default)

Optional one-time usage reporting is **disabled by default** and is never required to use any extension feature.

- If you explicitly opt in (**Settings → Allow anonymous install counting**), the extension transmits a single event to `https://referral-scout.vercel.app/api/ping` containing **only**:
  - A randomly generated per-install UUID (`uid`)
  - Extension version (`0.62.0`)
  - ISO timestamp (`at`)
- **Zero PII / Zero Handles:** Usage reporting **never** includes your name, LinkedIn handle, CV, email address, phone number, jobs, contacts, outreach drafts, or application history.
- You may disable this setting at any time in Settings.

---

## 4. Chrome Web Store Limited Use & Non-Sale Commitment

Referral Scout complies with browser extension user-data policies:
- We **never** sell, rent, broker, or transfer user data to third parties, data brokers, or advertising networks.
- We **never** use your CV, inbox, browsing history, or profile data for targeted advertising, creditworthiness, or unrelated AI model training.
- Human access to user data does not occur because no user content leaves your device to a Referral Scout server (except the strictly minimal, opt-in install ping described in Section 3).

---

## 5. Contact

Questions, deletion requests, or privacy inquiries: open an issue at the project repository (`https://github.com/arpitsingh6055/Referral-Scout/issues`).
