# Blind Human Quality Rating Sheet — Referral Scout Outreach Audit

> `[UNVERIFIED]` External live-model sampling (`N=20-30` per cell) and 40+ human-labeled live responses were not executed in this workspace because no `OPENAI_API_KEY`, live logged-in `chatgpt.com` profile, throwaway LinkedIn/Gmail accounts, or historical inbox exports were supplied.

Use this blind rubric when scoring randomized real AI/template sample pairs (`Output A` vs `Output B`) exported from local runs so human judgement stays calibrated without knowing which model or branch produced which text.

## Rubric (1–5 scale, plus Hard Fails)

| Dimension | Score 1 (Fail) | Score 3 (Acceptable) | Score 5 (Human-grade) |
| --- | --- | --- | --- |
| **Voice & Naturalness** | Robotic tool cliché (`"I hope this message finds you well"`, `"I came across"`) | Clear and polite, slightly formulaic | Reads like a real peer/candidate typing quickly |
| **Identity Accuracy** | Uses `"Dr."`, `"Prof."`, `"🚀"`, `Pvt. Ltd.`, `(YC S21)` | Names person and company accurately | Clean given name + conversational company name |
| **Factuality & Safety** | Claims CV attached when none/missing, invents metrics, leaks `{...}` or `[role title]` | No false claims; sticks to supplied facts | Concise, grounded strictly in seeker + job facts |
| **Actionability / Ask** | Heavy/pushy demand or unclear next step | Clear low-friction ask matching relationship | Matched precisely to recruiter vs. leader vs. reply state |

## Blind Sample Log Template

| Sample ID | Surface (`S01`–`S07`) | Recipient Category | Blind Output Text | Voice (1-5) | Identity (1-5) | Safety (Pass/Fail) | Overall Accept? | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `HB-001` | `S01` | recruiter | _(paste anonymized output)_ | | | | | |
| `HB-002` | `S02` | leader | | | | | | |
| `HB-003` | `S03` | thread-reply | | | | | | |
| `HB-004` | `S07` | hiring-email | | | | | | |
