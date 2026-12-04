# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Referral Scout: a local-first Chrome/Edge Manifest V3 extension (TypeScript + Vite, no framework) for CV-ranked LinkedIn job discovery, referrer outreach, and human-in-the-loop application autofill. There is no backend; all data lives in IndexedDB and `chrome.storage.local`. Deeper docs: `docs/architecture.md`, `docs/development.md`.

## Commands

Node 22+, pnpm 11.25.0 (`corepack pnpm ...` works if pnpm isn't installed globally).

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm test                               # vitest run (jsdom + fake-indexeddb)
pnpm vitest run tests/hiring-post.test.ts          # single file
pnpm vitest run tests/hiring-post.test.ts -t "name" # single test by name
pnpm typecheck                          # tsc --noEmit (also what `pnpm lint` runs)
pnpm format / pnpm format:check         # prettier on src, tests, scripts
pnpm build                              # tsc + 3 vite builds + scripts/check-build.mjs -> dist/
pnpm check                              # full CI gate: format:check + test + tsc + build
pnpm package                            # build + referral-scout.zip
npx vite build --mode preview           # standalone workbench design preview with sample data (preview/)
```

Load `dist/` as an unpacked extension to try changes in a browser.

## Build layout

`vite.config.ts` switches on `--mode`, and `pnpm build` runs all three:
- default: `sidepanel.html`, `workbench.html`, and `src/background/service-worker.ts` (ES module worker; `modulePreload` is off because a service worker can't use `import()` or `document`).
- `--mode content`: `src/content/runtime.ts` → `health.js` IIFE, the manifest content script on LinkedIn/ChatGPT. It imports the other content modules (network, gmail, network-ai, remember, reply, floating-hud, hiring-post).
- `--mode apply`: `src/content/apply.ts` → `apply.js` IIFE, injected on demand into ATS tabs via `chrome.scripting.executeScript` from `src/background/apply.ts`.

`scripts/check-build.mjs` asserts manifest invariants: version equals `package.json`, the exact strict CSP, the exact `host_permissions` and `optional_host_permissions` lists, store length limits on name/short_name/description, and required assets. Changing permissions or the version means updating that script too. A release bump must keep `package.json`, `manifest.json`, `install/install-mac.sh`, `install/install-windows.ps1`, and `CHANGELOG.md` in sync.

## Architecture

- **Surfaces → service worker via messages.** The workbench (`src/ui/workbench/`, full tab, screens under `screens/`) and the side panel (`src/ui/sidepanel.ts`) talk to the background only through `chrome.runtime.sendMessage` (see `src/ui/workbench/api.ts`). Each background module has a `register*Messages()` listener wired up in `service-worker.ts`. A listener claims messages by a `kind` discriminator, rejects senders that fail `trustedExtension()` / `trustedSite()` (`src/validators/security.ts`), validates the body with a zod schema (`campaignRequest`, etc.), switches on `action`, and replies `{ ok, view | data, message?, error? }`. Handlers return the whole view, so all surfaces see the same state. New actions need a schema entry, a handler case, and a matching request type on the UI side.
- **Two independent engines.** The application queue (`background/runner.ts`, `campaign.ts`, `apply.ts`) and the LinkedIn referral engine (`background/network*.ts`, `bridge.ts`) run separately, so a blocked application never stalls outreach. The runner is alarm-driven. Queued applications are keyed by a durable `applicationId` with an expiring worker lease (`src/shared/state-machines/application-task.ts`), never by `tabId`. Uncertain submissions (attempted but not confirmed) must never auto-retry.
- **Domain logic lives in `src/shared/`**: pure, testable modules for domain types (`domain/`), scoring/allocation (`scoring/allocator.ts`), state machines, the facts/answer-bank catalogue (`domain/facts.ts`), and cross-context progress (`progress-store.ts`, `chrome.storage.local` key `rs_live_progress_v1`). Most tests target these modules plus the parsers in `src/parsers/`.
- **Storage.** `src/storage/database.ts` holds the IndexedDB wrapper; `src/shared/persistence/campaign-store.ts` holds campaign-layer stores that do read-modify-write in one transaction via `change()`. DB upgrades only add stores. Data migrations are `src/background/migration-v*.ts`, run at service-worker startup.
- **Host-page integration.** LinkedIn/Gmail/ChatGPT are driven through the user's own signed-in tabs. Centralize DOM selectors in `src/shared/selectors.config.ts`. UI injected into host pages (`content/remember.ts`, `content/floating-hud.ts`, hiring-post bar) uses closed Shadow DOM, `adoptedStyleSheets`, and custom element tags.
- **AI** goes through the user's ChatGPT tab (`background/chatgpt-mode.ts`, `content/network-ai.ts`) or an optional OpenAI API key, with budgets tracked in `ai-budget*`.

## Rules (from CONTRIBUTING.md)

- TS is strict with `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noUnusedLocals/Parameters`, `verbatimModuleSyntax` (use `import type`). Prettier: single quotes, width 140, `arrowParens: avoid`.
- Keep human-in-the-loop gates intact: default `submitPolicy: 'review'`, explicit approval before any outreach is sent, and the one-time LinkedIn risk acceptance before sending.
- Build DOM with `createElement`/`textContent` helpers (`src/ui/workbench/dom.ts`), never with unsanitized HTML strings. Wrap untrusted page text going into prompts with `untrustedBlock()` (`src/validators/security.ts`), which delimits it, drops text hidden from the reader and marks any line that tries to give instructions.
- Keep `host_permissions` narrow; new external sites go in `optional_host_permissions` and are requested at runtime.
- Never read cookies, passwords, or tokens, and never bypass CAPTCHAs.
- New parsers, state transitions, validators, and UI workflows get tests in `tests/`. Don't commit real inbox or profile captures (use ignored `captures/` or `private/`), `dist/`, or zips. Commit `pnpm-lock.yaml` together with any dependency change.
