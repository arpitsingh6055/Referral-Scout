/**
 * Referral Scout v0.62.0 — LinkedIn Remember Overlay Disabled (Gate 1 Compliance).
 *
 * LinkedIn DOM observation and UI injection are disabled. Users manage saved contacts,
 * jobs, and follow-up notes manually inside the Side Panel and Workbench.
 */

const installed = globalThis as typeof globalThis & { __referralScoutRemember?: boolean };
installed.__referralScoutRemember = true;
export {};
