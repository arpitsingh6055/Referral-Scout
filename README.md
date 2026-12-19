<div align="center">

<img src="public/icons/icon128.png" alt="Referral Scout" width="84" height="84" />

# Referral Scout

**Find jobs that fit you. Ask the right people. Never lose the thread.**

A free Chrome and Edge extension that keeps every job, the people who could refer you, your conversations with them
and your next step in one place, right beside LinkedIn.

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5b5bd6)](manifest.json)
[![Version](https://img.shields.io/badge/Version-0.73.11-10b981)](CHANGELOG.md)
[![Tests](https://img.shields.io/badge/Vitest-116%20test%20files-0ea5e9)](#verification--packaging)
[![CSP Strict](https://img.shields.io/badge/Security-Local--First%20%7C%20Strict%20CSP-6366f1)](SECURITY.md)

**[Product brief & walkthrough](docs/product-walkthrough.md)** · **[Website](https://referral-scout.vercel.app)** · **[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/referral-scout-jobs-and-/lhfibhgokebhefdagadklckepkbbljhc)** · **[Architecture](docs/architecture.md)** · **[Development Guide](docs/development.md)** · **[Privacy Policy](docs/privacy.md)**

</div>

<p align="center">
  <img src="docs/walkthrough/w03-start-search.png" alt="Start a job search from the side panel" width="250" />
  &nbsp;
  <img src="docs/walkthrough/w05-choose-jobs.png" alt="Choose jobs, ranked by fit" width="250" />
  &nbsp;
  <img src="docs/walkthrough/w09-pick-people.png" alt="Pick who to ask for a referral" width="250" />
</p>

---

## Why it exists

For students and early-career professionals, a job search is a chain: **a job → the right person there → a
conversation → the next action**. LinkedIn holds each link separately, so candidates hold the chain together with
memory, spreadsheets and notifications. It breaks in the same places every time:

- Finding the right employee to ask takes too long.
- Tracking jobs, contacts and conversations is manual, and the tracker goes stale in two weeks.
- Replies arrive 4 to 20 days later, when the context is already gone.
- Follow-ups are missed, or avoided because they feel pushy.
- Writing a personal note for every person takes time, so people send vague asks that get ignored.

Relevant opportunities get lost to poor coordination, not to a lack of skill. **Referral Scout keeps the chain in one
place.** Read the full [product brief and walkthrough](docs/product-walkthrough.md): the problem, who has it, what we
heard from job seekers, and a screen-by-screen tour of version 0.73.11.

## What it does

| | |
| --- | --- |
| **Find** | Searches LinkedIn, and optionally Google Jobs, Naukri, Indeed, Internshala, Unstop, foundit, Instahyre, Wellfound, Cutshort and Glassdoor. |
| **Understand the fit** | Reads each job's full description against your CV and LinkedIn profile; gives a fit score and one line on why it matches. |
| **Find the right people** | Finds recruiters, the hiring team, senior people, alumni and people you already know at the company. |
| **Ask** | Drafts a short, role-specific note for each person. Nothing is sent until you approve it; invitations go out one at a time. |
| **Apply** | Fills application forms from your CV and saved answers, page by page, and asks you about anything it is unsure of. You press Submit. |
| **Track** | One page per job with its stage, people and conversation, and a **Needs you** list of the few things that need a decision. |

It uses your own LinkedIn sign-in and your own ChatGPT, Gemini or Claude account. Your data stays in your browser.

```mermaid
flowchart LR
  A["Find jobs<br/>(LinkedIn + job sites)"] --> B["Rank by fit<br/>(your CV + profile)"]
  B --> C["Apply now"]
  B --> D["Ask for a referral"]
  B --> X["Not for me"]
  D --> E["Pick who to contact<br/>(recruiters, hiring team, alumni)"]
  E --> F["Approve each note"]
  F --> G["Accepted / replied / will refer"]
  G --> C
  C --> H["Form filled for you<br/>(you press Submit)"]
  H --> I["Applied, tracked on the job"]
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
├── manifest.json                 # Chrome & Edge MV3 extension manifest (v0.73.11)
├── package.json                  # Dependencies, scripts (check, test, build, package)
├── install/                      # Unpacked installer scripts (macOS & Windows)
├── public/icons/                 # Extension icons (16, 32, 48, 128 PNG)
├── scripts/
│   ├── check-build.mjs           # Automated MV3 bundle, CSP, version & asset validator
│   └── package-extension.mjs     # Builds deterministic store-ready referral-scout.zip
├── src/
│   ├── background/               # Service worker, runner, campaign, workspace, network, gmail
│   ├── connectors/job-sources/   # Source adapter contract & normalizers
│   ├── content/                  # Host-page scripts (apply.ts, network.ts, shadow-DOM HUD)
│   ├── shared/                   # Domain models, state machines, allocator, progress-store
│   └── ui/                       # Workbench (12 screens) & Side Panel components
├── tests/                        # 116 Vitest test files (unit & integration)
└── docs/
    ├── architecture.md           # Deep technical architecture & schemas
    ├── development.md            # Dev setup, testing, selectors & release checklist
    ├── product-walkthrough.md    # Product brief and screen-by-screen walkthrough (0.73.11)
    ├── privacy.md                # Store-compliant privacy policy
    ├── store-submission-chrome-edge.md  # Chrome Web Store & Edge Add-ons review packet
    ├── walkthrough/              # Real 0.73.11 screenshots used by the walkthrough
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
pnpm test           # 116 test files (Vitest + JSDOM + fake-indexeddb)
pnpm check          # Full CI gate: format + vitest + tsc + vite builds + check-build.mjs
pnpm package        # Builds & verifies referral-scout.zip with SHA-256 hash
```

---

## Privacy & Safety Guarantees

- **Zero External Account Required:** CVs, profile data, jobs, contacts, and application logs stay locally in your browser.
- **No Credential Capture:** Operates inside your own signed-in tabs; passwords and session cookies are never collected or stored.
- **Opt-In Usage Counting Off by Default:** Never enabled automatically; even when opted in manually in Settings, transmits only an anonymous install UUID, display name, and LinkedIn handle (never CVs, emails, jobs, or messages).

## LinkedIn Terms & Account Risk

LinkedIn does not permit automated activity. Referral Scout sends nothing you have not approved, stops when
LinkedIn reports an invitation limit, and halts the moment LinkedIn shows a security check — but any automation on
LinkedIn carries a real risk that your account is warned, restricted or closed. The product asks you to accept
that risk once, before the first invitation or message, and will not send until you do. Daily and weekly invitation limits can be set in the dashboard; they are off by default. No limit removes the risk.

See [PRIVACY POLICY](docs/privacy.md), [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md), and [CHANGELOG.md](CHANGELOG.md).

## License

All rights reserved. Contact the maintainer before reusing or redistributing source code.
