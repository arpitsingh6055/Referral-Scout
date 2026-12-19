# Referral Scout Privacy Policy (v0.73.11)

**Effective Date:** 25 November 2026  
**Product:** Referral Scout (Chrome & Edge Manifest V3 Browser Extension)  
**Published Policy URL:** https://referral-scout.vercel.app/privacy

Referral Scout is built on a **local-first, user-controlled architecture**. There is no proprietary Referral Scout cloud account, database, or ad-tracking SDK. Your personal profile, CV files, job search targets, contacts, and application history remain in browser storage on your device unless you explicitly initiate an action using your own third-party sessions (LinkedIn, the AI you choose (ChatGPT, Gemini or Claude), Gmail, or a target employer's application portal).

---

## 1. Data Stored Locally on Your Device

Referral Scout stores the following records locally inside your browser (`chrome.storage.local` and extension-owned IndexedDB stores):

- **Candidate Profile & Documents:** Uploaded PDF/DOCX CV files and extracted text, plus your structured identity (name, email, phone, location, LinkedIn/portfolio URLs), education history, work experience, projects, and skills.
- **Answer Bank & Learned Application Responses:** Reusable factual answers (such as work authorization by country, notice period, start date, compensation expectations, and responses remembered when you answer an application prompt). Sensitive diversity/EEO disclosures (gender, disability, veteran, ethnicity) and legal signatures are never inferred from your CV.
- **Job Discovery, Opportunity Workspaces & Campaign Records:** Target roles, locations, discovered job listings, fit assessments, shortlisted roles, company priority pins, pre-flight readiness checks, opportunity notes/outcomes, and queued/submitted application states.
- **Referral Outreach & Cross-Channel Conversations:** Publicly visible profile details of target referrers read from LinkedIn pages you visit/scan, draft outreach notes awaiting your approval, invitation/follow-up timestamps, and locally matched LinkedIn/Gmail conversation thread metadata (`conversations` and `outreach` IndexedDB stores).

**Device Memory Readings (Not Stored):**  
Referral Scout reads your device's total and available physical memory through the browser's `system.memory` permission so it can scale how many pages it opens in the background — one at a time on a low-memory laptop, up to three on a machine with memory to spare — and keep your browser responsive. These readings are used only to set an in-memory concurrency limit for the current session. They are never written to storage, never included in a data export, and never transmitted anywhere.

**Retention & Deletion Controls:**  
You retain full control of your data. In **Workbench → Settings**, you can export a local JSON backup (`Export a backup`, which deliberately excludes any optional AI API key), delete your saved CV (`Delete CV`), suppress individual contacts permanently, or wipe all local extension data at once (`Delete everything`). Uninstalling the extension removes browser-managed storage.

---

## 2. LinkedIn Terms & Account Risk

LinkedIn does not permit automated activity. Referral Scout sets no sending limits of its own by default (you can set a daily or weekly limit in Settings), sends nothing you have not approved, and stops the moment LinkedIn shows its own limit or a security check — but any automation on LinkedIn carries a real risk that your account is warned, restricted or closed. You are asked to accept that risk once, before the first invitation or message, and no pacing removes it.

Referral Scout cannot indemnify you against this, and it does not try to hide it: the acknowledgment is enforced
in the product, not merely written here. If LinkedIn shows a security or rate-limit check, all automation halts
and tells you to clear it yourself rather than attempting to work around it. If a LinkedIn search page shows a
notice (such as LinkedIn's search limit), that search stops and the page is left open for you to read.

## 3. Website Sessions & External Transfers You Initiate

Referral Scout never collects or stores your LinkedIn, Google/Gmail, ChatGPT, Gemini or Claude passwords, authentication cookies, or OAuth refresh tokens. Instead, it operates only through tabs/windows inside your own browser session when you trigger a feature:

- **LinkedIn (`linkedin.com`):** Only after you sign in yourself and start profile reading, job discovery, or referral outreach, Referral Scout reads the visible page elements needed for that task. By default, invitation/message drafts wait for your approval.
- **AI Assistance (your choice of ChatGPT, Gemini or Claude; optional API key):**
  - You choose which AI answers in one switch (Home, Settings, or the dashboard sidebar). AI tasks (CV-to-LinkedIn profile reconciliation, job ranking, form field mapping) send only the relevant task prompt and text context through that AI's website in your own signed-in tab: `chatgpt.com` (the default), `gemini.google.com` or `claude.ai`. Choosing Gemini or Claude asks your browser for access to that one site first. When you fill an application, the page's fields, the job description and your CV text go to the chosen AI as one attached text file (`application-page.txt`), or inside the message when the site takes no file. Your original PDF/DOCX file is never sent.
  - If you optionally save your own API key for the chosen AI in Settings, task prompts are sent directly from your browser to that provider under your own API account: OpenAI (`https://api.openai.com/*`), Google (`https://generativelanguage.googleapis.com/*`) or Anthropic (`https://api.anthropic.com/*`). Keys stay on this device and are never exported.
- **Gmail (`mail.google.com`):** Connecting Gmail is optional and not required for job search or LinkedIn workflows. When enabled, Referral Scout interacts strictly with your signed-in Gmail tab to draft messages and check reply status without requesting restricted Gmail API scopes.
- **Other job sites (Naukri, foundit, Indeed India, Instahyre, Wellfound, Cutshort, Glassdoor), optional:** off until you turn a site on. Turning one on asks your browser for access to that site and the optional `cookies` permission, which is used only to check whether that site has set any cookies in your browser (none means you are signed out there); cookie values are never used, stored or sent. Referral Scout then searches that site's job listings in your own signed-in browser. Turning the site off hands the access back.
- **Employer & ATS Application Portals:** When you click **Fill this application** on an external careers page, your browser prompts you to grant access for that specific site origin (`optional_host_permissions`), fills fields with your saved profile/answers, attaches your CV when requested, and pauses before final submission under the default Review policy.
- **Auto apply on LinkedIn:** an **Auto apply** button sits beside LinkedIn's Easy Apply or Apply on a job page. It is the extension's own page shown there, and it does nothing until you press it. Pressing it starts the same fill as **Fill this application**, in that tab. For a job on the company's site, the first press asks your browser once for access to job sites (`https://*/*`), so the application can be followed to the company's page and filled there without stopping; you can decline, and then only that one site is asked for. Under the default Review policy you press the final Submit yourself.

---

## 4. Optional Anonymous Usage Counting (Off by Default)

Optional one-time usage reporting is **disabled by default** and is never required to use any extension feature.

- If you explicitly opt in (**Settings → Allow one-time usage counting**), you are asked to grant access to `referral-scout.vercel.app`, and the extension transmits a single event to `https://referral-scout.vercel.app/api/ping` containing:
  - A randomly generated per-install identifier (`uid`), and nothing else
- **Excluded data:** Usage reporting never includes your name, LinkedIn handle, CV file or text, email address, phone number, jobs, contacts, outreach drafts, or application history. Your LinkedIn handle is used only on your own device, to count one account once.
- If you decline the site permission, the setting stays off rather than appearing on with nothing able to leave the browser.
- You may disable this setting at any time in Settings to prevent any future transmission.

---

## 5. Chrome Web Store Limited Use & Non-Sale Commitment

Referral Scout complies with browser extension user-data policies:
- We **never** sell, rent, broker, or transfer user data to third parties, data brokers, or advertising networks.
- We **never** use your CV, inbox, browsing history, or profile data for targeted advertising, creditworthiness, or unrelated AI model training.
- Human access to user data does not occur because no user content leaves your device to a Referral Scout server (except the strictly minimal, opt-in install ping described in Section 3).

---

## 6. Contact

Questions, deletion requests, or privacy inquiries: open an issue at the project repository (`https://github.com/arpitsingh6055/Referral-Scout/issues`).
