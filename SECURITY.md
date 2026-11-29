# Security Policy

## Architecture & Threat Model

Referral Scout operates under a strict **local-first, least-privilege Manifest V3** security model:

- **Strict CSP:** `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'` — zero `'unsafe-eval'`, zero inline scripts, and zero remotely loaded code in extension bundles.
- **Sender Verification:** Every privileged `chrome.runtime.onMessage` listener (`workspace`, `network-messages`, `gmail`, `apply`) verifies sender identity via `trustedExtension(sender, chrome.runtime.id)` (`src/validators/security.ts`). `trustedSite` excludes restricted/third-party origins such as `linkedin.com`.
- **Zero Install-Time Host Permissions:** `manifest.json` (`v0.62.0`) declares zero `host_permissions`, zero static `content_scripts`, and zero `web_accessible_resources`. External ATS domains, public board APIs, cloud AI APIs, loopback local LLM endpoints (`127.0.0.1` / `localhost`), Gmail, and optional ChatGPT tabs require explicit runtime permission grants via `optional_host_permissions`.
- **Restricted LinkedIn Compliance Boundary:** Automated LinkedIn scraping, invites, DMs, Easy Apply automation, background tab monitoring, and anti-detection stealth/timing tricks are disabled (`src/shared/linkedin-boundary.ts`).
- **Zero Credential Harvesting & Secret Scrubbing:** Never reads passwords or cookies, never bypasses CAPTCHAs/challenges, and redacts API keys from exports (`workspace.ts`), error strings (`ai-router.ts`), and diagnostics reports (`diagnostics.ts`).
- **XSS / Untrusted DOM Isolation:** Workbench views build DOM trees with safe `document.createElement` / `textContent` helpers (`src/ui/workbench/dom.ts`), and host-page overlays use closed Shadow DOM + `CSSStyleSheet` isolation (`src/content/floating-hud.ts`).
- **No Unreviewed External Sends by Default:** Complex ATS portals (Workday, Keka, Darwinbox, Zoho Recruit, Naukri, iCIMS, Taleo, generic forms) retain preparation and require explicit user submission; `isSafeToAutoRetrySubmission` refuses retries after uncertain submits or challenges.

---

## Supported Version

Security fixes target the latest minor release on the main release line (`v0.62.0`). Always verify builds with:

```bash
pnpm check
pnpm package
```

---

## Reporting a Vulnerability

Use the repository's **Security → Report a vulnerability** advisory flow on GitHub if enabled. If unavailable, open an issue requesting a private reporting channel **without** posting exploit payloads, personal data, session tokens, email lists, or private inbox screenshots.

Include:
- Affected file path(s) and extension version
- Minimal reproduction steps using synthetic test fixtures
- Expected vs. actual security boundary behavior

---

## Maintainer Pre-Publish Security Checklist

1. Confirm `pnpm check` passes (`prettier --check`, `vitest run`, `tsc --noEmit`, Vite MV3 builds, and `scripts/check-build.mjs`).
2. Confirm `scripts/check-build.mjs` reports zero `.map` source maps, matching `package.json`/`manifest.json` versions, and zero forbidden dynamic execution patterns.
3. Verify `referral-scout.zip` contains no untracked `captures/`, `private/`, or credential files before uploading to Chrome Web Store or Microsoft Edge Add-ons.
