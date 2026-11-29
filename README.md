<div align="center">

<img src="public/icons/icon128.png" alt="Referral Scout" width="84" height="84" />

# Referral Scout

**Local-first Chrome & Edge assistant for multi-portal job discovery, ATS application preparation, India-ready Answer Bank, local-first AI assistance, and Reply Copilot.**

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5b5bd6)](manifest.json)
[![Version](https://img.shields.io/badge/Version-0.62.0-10b981)](CHANGELOG.md)
[![Vitest](https://img.shields.io/badge/Vitest-59%20suites%20%E2%80%A2%20811%20tests-0ea5e9)](#verification--packaging)
[![CSP Strict](https://img.shields.io/badge/Security-Local--First%20%7C%20Zero%20Install%20Host%20Perms-6366f1)](SECURITY.md)

**[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/referral-scout-jobs-and-/lhfibhgokebhefdagadklckepkbbljhc)** · **[Architecture](docs/architecture.md)** · **[Development Guide](docs/development.md)** · **[Privacy Policy](docs/privacy.md)** · **[Chrome & Edge Store Packet](docs/store-submission-chrome-edge.md)**

</div>

<p align="center">
  <img src="docs/screenshots/home.png" alt="Side Panel Home" width="260" />
  &nbsp;
  <img src="docs/screenshots/tracker.png" alt="Live Progress & Referral Tracker" width="260" />
  &nbsp;
  <img src="docs/screenshots/jobs.png" alt="Jobs & Referrers" width="260" />
</p>

---

## Key Capabilities (v0.62.0)

- **LinkedIn Restricted Boundary (Compliance First):** Zero LinkedIn DOM scraping, zero automated invites/DMs/follows, zero Easy Apply automation, and zero background LinkedIn tab monitoring. Existing historical records in IndexedDB remain intact, readable, and exportable.
- **CV-First Local Profile & Offline Parsing:** Parses PDF/DOCX resumes completely offline (`pdfjs-dist`), manages education, employment, projects, and skills cleanly in IndexedDB, and syncs approved facts atomically.
- **India-Ready 3-Tier Answer Bank:** Supports Current/Expected/Fixed/Variable CTC, Notice Period, Last Working Day, Buyout Availability, 10th/12th/UG/PG CGPA, active backlogs, graduation year, Student Smart-Defaults, and auto-learned ATS answers.
- **Multi-Portal Job Discovery & Cross-Source Deduplication:** Discovers jobs cleanly from public ATS board APIs (**Greenhouse, Lever, Ashby, SmartRecruiters, Workable**) and normalizes user-clipped/imported jobs from **Naukri, Instahyre, Wellfound, Internshala, Unstop, Superset, Cutshort, Hirist, IIMJobs, Foundit, Recruitee, Personio, Rippling, Teamtailor, Breezy**.
- **Independent Reply Copilot:** Offline deterministic drafting across 8 scenarios × 5 tones with optional AI refinement using only user-supplied context — zero platform scraping required.
- **Pre-Submission Validator & Portal Capability Registry:** Checks missing required fields, email/phone format, resume attachment, screening questions, Answer Bank conflicts, and duplicates before submission across 16 portal adapters.
- **Local-First AI Router & Diagnostics:** Works 100% offline (`none`) by default; optionally supports Chrome Built-in AI, Local Ollama/LM Studio (`127.0.0.1`), or BYOK OpenAI / Gemini / Anthropic with explicit data consent, cost estimates, secret redaction, and full Diagnostics (`#diagnostics`).

---

## End-to-End User Workflow

```mermaid
flowchart LR
  S1["1. Upload CV / Resume<br/>(Local PDF/DOCX — Zero LinkedIn Required)"] --> S2["2. Answer Bank & Profile Review<br/>(India CTC, Notice, Grades + Presets)"]
  S2 --> S3["3. Multi-Portal Discovery<br/>(Greenhouse, Lever, Ashby, India URLs)"]
  S3 --> S4["4. Pre-Submit Validation & Prep<br/>(Field Checks + Duplicate Guard)"]
  S3 --> S5["5. Independent Reply Copilot<br/>(8 Scenarios x 5 Tones + Manual CRM)"]
  S4 -->|"Manual user submit on complex portals"| NY["Needs You & Receipts<br/>(Zero blind retries on ambiguous states)"]
```

---

## Manifest V3 Extension Architecture

```mermaid
flowchart TB
  subgraph Surfaces["Extension Surfaces (Strict CSP)"]
    WB["Workbench Full-Tab UI<br/>(12 screens + Guided Review + 6-Stage HUD)"]
    SP["Side Panel Companion<br/>(Quick Fill, Referrals & Compact HUD)"]
    SH["Closed-Shadow-DOM Page Overlays<br/>(Remember Pill + Page Progress HUD)"]
  end

  subgraph SW["Background Service Worker (MV3)"]
    WK["workspace.ts & profileStorage.ts<br/>Profile, Facts, Smart Defaults & Snapshot Sync"]
    RN["runner.ts & campaign.ts<br/>Lease Queue, Self-Healing Recovery & Exceptions"]
    NW["network.ts & bridge.ts<br/>LinkedIn Discovery, Allocator & Outreach"]
    SC["security.ts<br/>trustedExtension Sender Checks"]
  end

  subgraph Storage["Local-First Browser Storage"]
    IDB["IndexedDB<br/>(profiles, jobs, companies, applications, exceptions, facts, contacts, events)"]
    LOC["chrome.storage.local<br/>(rs_live_progress_v1, rs_profile_snapshot_v1, settings)"]
  end

  subgraph Sites["Host Browser Tabs (Session-Scoped)"]
    LI["linkedin.com"]
    GPT["chatgpt.com"]
    GM["mail.google.com"]
    ATS["External ATS Portals (per-origin opt-in)"]
  end

  WB <--> SW
  SP <--> SW
  SW <--> Storage
  SW <-->|"tabs / scripting"| Sites
  SH -.->|"host-isolated UI"| Sites
```

---

## Repository Structure

```text
.
├── manifest.json                 # Chrome & Edge MV3 extension manifest (v0.62.0)
├── package.json                  # Dependencies, scripts (check, test, build, package)
├── install/                      # Unpacked installer scripts (macOS & Windows)
├── public/icons/                 # Extension icons (16, 32, 48, 128 PNG)
├── scripts/
│   ├── check-build.mjs           # Automated MV3 bundle, CSP, version & asset validator
│   └── package-extension.mjs     # Builds deterministic store-ready referral-scout.zip
├── src/
│   ├── background/               # Service worker, runner, campaign, workspace, diagnostics, v8 migration, gmail
│   ├── connectors/job-sources/   # Multi-portal public ATS API & URL clip adapters + dedup
│   ├── content/                  # On-demand ATS application & Gmail scripts
│   ├── shared/                   # Domain models, LinkedIn boundary, ATS registry, validator, Reply Copilot, AI router
│   └── ui/                       # Workbench (incl. Diagnostics) & Side Panel components
├── tests/                        # 59 Vitest test files (811 unit & integration tests)
└── docs/
    ├── architecture.md           # Deep technical architecture & schemas
    ├── v0.62-test-report.md      # Verification counts, build & honest live-QA split
    ├── v0.62-data-migration.md   # Non-destructive v7 -> v8 migration & rollback report
    ├── privacy.md                # Store-compliant privacy policy
    ├── store-submission-chrome-edge.md  # Chrome Web Store & Edge Add-ons review packet
    └── screenshots/              # Store preview screenshots
```

---

## Quickstart

### Install & Build Unpacked (`Chrome` & `Edge`)

Requires **Node.js 22+** and **pnpm 11.25.0**:

```bash
corepack pnpm install --frozen-lockfile --ignore-scripts
corepack pnpm build
```

Load the generated `dist/` folder in `chrome://extensions` or `edge://extensions` (**Developer mode** → **Load unpacked**).

### Unpacked Release Installers

- **Windows (PowerShell):** `powershell -ExecutionPolicy Bypass -File install/install-windows.ps1`
- **macOS (Bash):** `bash install/install-mac.sh`

---

## Verification & Packaging

```bash
pnpm format:check   # Prettier style check (src, tests, scripts)
pnpm typecheck      # Strict TypeScript check
pnpm test           # 59 suites, 811 tests (Vitest + JSDOM + fake-indexeddb)
pnpm check          # Full CI gate: format + vitest + tsc + vite builds + check-build.mjs
pnpm package        # Builds & verifies referral-scout.zip with SHA-256 hash
```

---

## Privacy & Safety Guarantees

- **Zero External Account & Zero Install Host Permissions:** CVs, profile data, jobs, contacts, and application logs stay locally in your browser.
- **No Credential Capture & LinkedIn Boundary:** Never automates LinkedIn scraping/outreach/Easy Apply, never collects passwords or cookies, and redacts API keys across exports and diagnostics.
- **Opt-In Usage Counting Off by Default:** Never enabled automatically; even when opted in manually in Settings, transmits **only** an anonymous random install UUID (`uid`), extension version, and timestamp (never your name, CV, email, or handles).

See [PRIVACY POLICY](docs/privacy.md), [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md), and [CHANGELOG.md](CHANGELOG.md).

## License

All rights reserved. Contact the maintainer before reusing or redistributing source code.
