# Referral Scout — Chrome Web Store & Microsoft Edge Partner Center Submission Packet (v0.73.0)

**Release Artifacts:** Built & verified via `pnpm check && pnpm package` (`113` Vitest test files / `1,517` tests passing, strict `tsc --noEmit`, `scripts/check-build.mjs` MV3 pre-flight validator, `referral-scout.zip`, and `release/referral-scout-v0.73.10-chrome-edge.zip`).

---

## 1. Store Listing Metadata (Ready to Paste)

- **Extension Name:** `Referral Scout — Jobs, Referrals & Autofill` *(43 / 75 chars)*
- **Short Name (`manifest.json`):** `Ref Scout` *(9 / 12 chars — passes Edge & Chrome limit)*
- **Short Summary / Tagline (111 / 132 chars):**
  `Find jobs matching your CV, rank referrers, draft outreach, and autofill applications—always under your review.`
- **Category:** `Productivity`
- **Primary Language:** `English`
- **Website (`homepage_url`):** `https://referral-scout.vercel.app`
- **Support URL:** `https://github.com/arpitsingh6055/Referral-Scout`
- **Privacy Policy URL:** `https://referral-scout.vercel.app/privacy` *(canonical v0.73.0 source in [`docs/privacy.md`](privacy.md))*

### Single-Purpose Description (Chrome Web Store Policy Statement)

> Referral Scout has a single purpose: helping job seekers organize job searches, identify employee referrers, and manage job applications from a unified local-first browser workspace—with explicit human confirmation before external actions.

### Full Store Description (Chrome Web Store & Edge Add-ons)

> **Manage every job, application, referrer, and reply in one coordinated workspace—without losing context or giving up control.**
>
> Referral Scout is a local-first Chrome & Edge assistant built for students, graduates, and professionals running active multi-company job searches:
>
> **Core Capabilities:**
> - **Opportunity-Centred Workspace:** Inspect each vacancy's Eligibility, CV Fit evidence, Pre-Flight Application Readiness, Application Queue status, Recommended Referrers, Cross-Channel Conversations, Chronological Timeline, and Outcomes in one unified view.
> - **Today's Priorities Command Centre:** A single ranked action feed highlighting replies needing a response, uncertain submissions to confirm, missing application facts, and outreach drafts awaiting approval.
> - **Guided CV & LinkedIn Profile Reconciliation:** Parse PDF/DOCX resumes locally, compare against your LinkedIn background, review Before/After diffs, and save structured profile data and Answer Bank facts.
> - **Smart 3-Tier Answer Bank:** Includes Student / Fresher Smart-Defaults, 1-click chips for work authorization, notice period, and relocation, and Just-in-Time learning as real forms ask new questions.
> - **You Pick Your Referrers:** For each job, searches LinkedIn the way a person would (recruiters, the hiring team, people you know, your school's alumni), shows every search and what it found as it runs, then lets you tick who to contact. Nothing is sent until you press Contact, and nobody is contacted twice for overlapping roles.
> - **Human-in-the-Loop Application Autofill:** Fills LinkedIn Easy Apply and 27+ major ATS portals (Greenhouse, Lever, Workday, Ashby, Workable, Naukri, Instahyre, Wellfound, Zoho Recruit, Keka, Darwinbox, and more), automatically pausing in **Needs You** for logins, security checks, missing answers, or final submission review.
> - **Auto apply from LinkedIn:** An **Auto apply** button beside LinkedIn's Easy Apply or Apply starts the fill in one press: Easy Apply opens and is filled, or the company's own application page is followed, past its landing page, and filled. You press Submit.
> - **Your Choice of AI:** ChatGPT, Gemini or Claude answers, switched in one tap, each on its own website where you are signed in, or through your own optional API key.
>
> **Private & Safe by Design:**
> - **100% Local Storage:** Your CV, profile, Answer Bank, jobs, contacts, and conversations stay in your browser (`chrome.storage.local` and IndexedDB).
> - **Zero Credential Capture & Zero CAPTCHA Bypass:** Never reads passwords or session cookies, and never automates CAPTCHA/security challenges.
> - **No Unattended Spam:** Applications pause before submit by default (`submitPolicy: 'review'`), and outreach drafts wait for explicit user approval.
>
> **What You Should Know Before Installing:**
> - **AI Website Terms:** ChatGPT, Gemini and Claude are used through your own signed-in tab. Their terms may restrict automated use of their websites; an API key, if you have one, avoids that.
> - **LinkedIn Terms & Account Risk:** LinkedIn does not permit automated activity. Referral Scout sets no sending limits of its own by default (you can set a daily or weekly limit in Settings), sends nothing you have not approved, and stops the moment LinkedIn shows its own limit or a security check — but any automation on LinkedIn carries a real risk that your account is warned, restricted or closed. You are asked to accept that risk once, before the first invitation or message, and no pacing removes it.

---

## 2. Permission-by-Permission & Host Justifications

| Permission / Host Pattern | Store Review Justification (Copy-Paste) |
|---|---|
| **`storage` & `unlimitedStorage`** | Persists the user's local CV text, structured candidate profile, Answer Bank facts, discovered jobs, application queue state, and cross-channel conversation metadata locally inside `chrome.storage.local` and IndexedDB without requiring a cloud account or risking storage eviction. |
| **`sidePanel`** | Renders the compact Referral Scout companion panel beside LinkedIn and ATS job pages so users can check opportunity context, trigger autofill, or approve outreach drafts without losing their active tab. |
| **`scripting` & `tabs`** | Required to open/focus user-initiated workflow tabs (LinkedIn profile read, LinkedIn job search, ChatGPT prompt tab, Gmail reply check, or external ATS portals) and inject the sandboxed autofill / closed-Shadow-DOM HUD scripts only when triggered by the user. |
| **`alarms`** | Schedules periodic background queue lease recovery (`runner.ts`) and paced outreach checks when the MV3 service worker wakes up, avoiding continuous background polling. |
| **`contextMenus`** | Adds a toolbar right-click menu allowing users to switch their preferred launch surface between the full Workbench tab and the Side Panel. |
| **`system.memory`** | Reads total and available physical memory to scale how many background pages Referral Scout processes concurrently, so the browser remains responsive on low-RAM devices. Readings are taken on demand, used only to set an in-memory concurrency limit, and are never stored, exported, or transmitted. |
| **`notifications`** | Alerts the user only when an active workflow reaches a human-in-the-loop pause gate (e.g., login required, security check, or submission confirmation needed in Today / Needs You). |
| **`host_permissions` (`linkedin.com`, `chatgpt.com`, `mail.google.com`)** | Core supported workflows: reading the signed-in user's profile, job listings, and contacts on LinkedIn (only when initiated by the user); running structured CV/JD reconciliation prompts through the user's own signed-in `chatgpt.com` session; and drafting/checking Gmail replies locally through the signed-in Gmail tab without requesting restricted Gmail REST API OAuth scopes. |
| **`optional_host_permissions` (`api.openai.com`, `gemini.google.com`, `claude.ai`, `generativelanguage.googleapis.com`, `api.anthropic.com`, `media.licdn.com`, `referral-scout.vercel.app`, `https://*/*`, `http://*/*`)** | Never granted at install. Requested strictly per-origin at runtime via browser permission prompt: `gemini.google.com` or `claude.ai` only if the user picks Gemini or Claude as their AI (used through their own signed-in tab, as `chatgpt.com` is); `api.openai.com`, `generativelanguage.googleapis.com` or `api.anthropic.com` only if the user saves their own API key for that provider; `media.licdn.com` only if they opt to use their LinkedIn photo; `referral-scout.vercel.app` only if they opt in to one-time anonymous usage counting; and `https://*/*` / `http://*/*` strictly for the single employer/ATS origin where the user clicks **"Fill this application"**, or a job site (Naukri, Indeed India, etc.) the user turns on to search. The first press of **Auto apply** on a LinkedIn job that is applied for on the company's site asks once for `https://*/*`, because that site is only known after LinkedIn's Apply is followed; declining still lets the fill ask for the one site. |
| **`web_accessible_resources` (`auto-apply.html`, on `https://www.linkedin.com/*` only)** | The **Auto apply** button shown beside LinkedIn's Easy Apply / Apply is this extension page in a small frame, so the press can show the browser's own permission prompt. It reads nothing from the page and does nothing until pressed. |
| **`optional_permissions` (`cookies`)** | Never granted at install. Requested only when the user turns on an optional job site (Naukri, foundit, Indeed India, Instahyre, Wellfound, Cutshort, Glassdoor), to check whether that site has set any cookies in the user's browser (none means signed out). Cookie values are never used, stored, or transmitted, and the permission is handed back when the last such site is turned off. |

---

## 3. Privacy Practices & Data Usage Questionnaire Answers

### Chrome Web Store Privacy Tab & Edge Partner Center Data Disclosures
- **Does your extension collect or use user data?**
  - **Yes (Local Processing Only):** All candidate profile, CV, job, contact, and conversation data is stored and processed **locally on the user's device** (`chrome.storage.local` + IndexedDB).
  - **Optional Opt-In Ping (Off by Default):** Only if the user explicitly enables *"Allow one-time usage counting"* in Settings does the extension send a single anonymous install UUID (`uid`), and nothing else, to `https://referral-scout.vercel.app/api/ping`. No name, LinkedIn handle, CV, email, phone, job, or message data is ever sent.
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
   - Navigate to **Get started** (`#welcome`) or **Profile & Answers** (`#profile`) → upload any sample PDF/DOCX resume without signing into LinkedIn.
   - Verify local PDF.js / DOCX extraction works entirely offline with zero external network calls and saves cleanly to local browser storage.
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
| Package | Upload | `release/referral-scout-v0.73.10-chrome-edge.zip` (`1,065.0 kB`, `sha256:b13b3aa73e8a2359db794228777e6310f016b0f303454169696c5fa23c09b825`; verify current SHA-256 via `pnpm package`) |
| Properties | Category | Productivity |
| Properties | Privacy policy URL | **Must be a public URL.** `https://referral-scout.vercel.app/privacy` is served from `main:privacy.html`; sync it with `docs/privacy.md` (`v0.73.10`) before submission so live disclosures match. |
| Properties | Website | `https://referral-scout.vercel.app` |
| Properties | Support contact | Set a monitored address |
| Store listing | Display name | Taken from the manifest: `Referral Scout — Jobs, Referrals & Autofill` (43 chars) |
| Store listing | Short description | Taken from the manifest `description` (111 chars) |
| Store listing | Description | 250–10,000 characters. Use the full store description in section 1 above. |
| Store listing | Store logo | `docs/store-assets/edge-store-logo-300.png` |
| Store listing | Screenshots | The three 1280x800 files in `docs/store-assets/` |
| Availability | Markets | Publisher's choice; the extension is not market-restricted |

Only two things in this list cannot be prepared from `job-search-automation-v2`: a Partner Center / Chrome Web Store developer account, and syncing `main:privacy.html` with `docs/privacy.md` on `https://referral-scout.vercel.app/privacy`. Everything else is ready to paste or upload.
