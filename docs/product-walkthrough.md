# Referral Scout: product brief and walkthrough

**Version 0.73.11 · Chrome and Edge · December 2026**

> A job search is not a list of applications. It is a chain: a job, the right person at that company, a
> conversation with them, and the next thing to do. Today that chain lives in a candidate's head, a spreadsheet and
> a pile of LinkedIn notifications, and it breaks the moment a reply takes a week. Referral Scout keeps the chain in
> one place, so every job carries its people, its messages and its next step with it.

Every screenshot in this document is the real extension, version 0.73.11, running on sample data.

**Contents**

1. [The problem](#1-the-problem)
2. [Who has it](#2-who-has-it)
3. [What we heard](#3-what-we-heard)
4. [Where the journey breaks](#4-where-the-journey-breaks)
5. [The question we set out to answer](#5-the-question-we-set-out-to-answer)
6. [What we built](#6-what-we-built)
7. [Product walkthrough](#7-product-walkthrough)
8. [Design principles](#8-design-principles)
9. [Why this, and not the alternatives](#9-why-this-and-not-the-alternatives)
10. [How we measure success](#10-how-we-measure-success)
11. [What comes next](#11-what-comes-next)

---

## 1. The problem

For students and early-career professionals, LinkedIn is where the job search happens. It is where they find
openings, look up who works at a company, find alumni, ask for referrals and wait for replies. But LinkedIn holds
each of those as a separate thing. Nothing connects **the job** to **the person** who could refer you, to **the
conversation** you had with them, to **what you should do next**.

So candidates hold that connection themselves, and it breaks in predictable places:

| What candidates tell us | What is really going on |
| --- | --- |
| Finding the right employee to ask takes a long time. | There is no link from a job to the people whose word counts there. |
| Tracking jobs, contacts and conversations is manual. | The job search depends on memory, Excel and notes. |
| Replies arrive 4 to 20 days later, and by then the context is gone. | Delay turns into uncertainty: which role was this, what did I say? |
| Follow-ups get missed, or skipped because they feel pushy. | An accepted connection gives no prompt for what to do next. |
| A personal message for every person takes too long. | People fall back to vague, copy-paste asks, which get ignored. |

The result is the worst kind of failure: **relevant opportunities lost to poor coordination**, not to a lack of
skill or effort.

## 2. Who has it

We see three kinds of job seekers, and one person on the other side of every ask.

**The active seeker** applies to 5 to 15 jobs a day in a busy week and messages potential referrers for most of
them. Volume is not the problem; keeping track of it is.

**The organised seeker** has built a system: a weekly tracker, a follow-up cycle, sometimes a script that pulls
jobs. They rebuild the tracker every week or two because it goes stale. They have proved the need, and they pay
for it in hours.

**The informal seeker** relies on LinkedIn's notifications and their own memory. They are newer to the platform,
reach out to HR without a fixed process, and are the most likely to drop a thread without noticing.

**The referrer** (an employee, an alum, a recruiter, a hiring manager) gets the ask. Their silence is rarely apathy.
They skip vague requests, because a vague request asks them to do the work of figuring out which role, why this
person, and what to say.

## 3. What we heard

We spoke with MBA students looking for internships and with working professionals looking for their next role.
A few moments stood out:

- A student applying to five or six internships a day kept no tracker at all and relied on LinkedIn notifications.
  He was shortlisted for one, **then missed the interview** because the thread was buried.
- An engineer applies to 10 to 15 jobs every weekend and **rebuilds a personal tracker every two weeks**, because
  anything older than that becomes noise.
- A student messaging recruiters said replies usually take **more than a week**, and often lead to an
  auto-reply and then nothing.
- Another hit **LinkedIn's messaging limit** and said the real cost was having to write every message from scratch.

And four things people feel, again and again:

| Think | Feel |
| --- | --- |
| "Who are the right people to approach for this role?" | Hopeful when someone offers guidance or a referral. |
| "How do I follow up without sounding pushy?" | Frustrated by delayed replies, or none at all. |
| "Which role did I discuss with whom?" | Hesitant about following up. |
| | Disappointed by opportunities that slipped away. |

Two of our early assumptions did not survive these conversations, and both shaped the product:

1. **Not every drop-off is friction.** Some people stop a thread for good reasons. The product should make
   stopping a clear choice ("Not for me", "Contact nobody"), not something that happens by forgetting.
2. **Silence is not apathy.** Referrers skip vague asks. So the product should make every ask specific: this role,
   this person, this reason.

## 4. Where the journey breaks

Mapped end to end, the referral journey has ten steps in three phases. Each break is where Referral Scout steps in.

| Phase | Step today | Where it breaks | What Referral Scout does |
| --- | --- | --- | --- |
| Before outreach | 1. Finds an opening on LinkedIn | Dozens of results, no sense of fit | Ranks every job against your CV and says why it fits |
| | 2. Tailors the CV to the role | Done again for every job | Reads your CV once; fills forms from it |
| | 3. Searches for alumni, HR, the hiring team | Slow, and capped by LinkedIn's search limit | Finds and groups the right people at the company, in a few careful searches |
| Outreach | 4. Sends a connection request | Generic note, or none | Drafts a short note for the specific role, for you to approve |
| | 5. Drafts and sends the pitch | Written from scratch each time | Drafts the message once the invitation is accepted |
| | 6. Logs it in Excel, notes or memory | Manual, and soon stale | Logged automatically, on the job it belongs to |
| After outreach | 7. Request accepted, no prompt to follow up | Thread goes cold | Checks acceptances and moves the job to its next step |
| | 8. Applies to parallel roles | Context mixes between companies | One page per job, with its own people and status |
| | 9. Reply arrives 4 to 20 days later | "Which role was this again?" | The reply helper in the chat shows the job you discussed, and drafts a reply |
| | 10. Rebuilds the context, or drops the thread | Opportunity lost | Nothing to rebuild: the job's page already holds it |

## 5. The question we set out to answer

> **How might we connect candidates, their networks and the opportunities in front of them, so that every step of
> a job search carries its context forward?**

The answer has to be deep enough to handle real conversations over weeks, broad enough to work across companies,
job sites and AI tools, and dynamic enough to tell the candidate what to do next at any moment.

## 6. What we built

**Referral Scout** is a free browser extension for Chrome and Edge. It sits in the browser's side panel next to
LinkedIn and turns a job search into a set of **job journeys**: one per job, each with a stage and one clear next step.

```
Find  →  Understand the fit  →  Find the right people  →  Ask (you approve)  →  Apply (you submit)  →  Track
```

- **Find.** Searches LinkedIn, and optionally Google Jobs, Naukri, Indeed, Internshala, Unstop, foundit,
  Instahyre, Wellfound, Cutshort and Glassdoor, for the roles you want.
- **Understand the fit.** Reads each job's full description against your CV and LinkedIn profile, gives it a fit
  score and says, in one line, why it matches you.
- **Find the right people.** For any job, finds recruiters, the hiring team, senior people, alumni and people you
  already know at that company, and ticks the best ones for you.
- **Ask.** Drafts a short, role-specific invitation or message for each person. Nothing is sent until you approve it.
- **Apply.** Fills the application form from your CV and saved answers, page by page, and asks you about anything
  it is unsure of. It never presses Submit. You do.
- **Track.** Every job shows where it stands. A **Needs you** list puts the few things that need a decision at the
  top: a referral that agreed, a message to approve, an application ready to send.

It runs on what the candidate already has: their own LinkedIn sign-in, and their own ChatGPT, Gemini or Claude
account for the AI parts. There is no new account to create, and the data stays in their browser.

## 7. Product walkthrough

A first-year MBA student is looking for a product management internship. Here is their week with Referral Scout.

### Step 1. Set up in a few minutes

The dashboard walks through a short setup: privacy choices, reading your own LinkedIn profile from your signed-in
session, adding your CV, choosing extra job sites, and setting the search goal (roles, location, work type). Only
three steps are required. Nothing is asked twice.

![Setup in the dashboard](walkthrough/01-setup.png)

The side panel shows the same checklist, so you can finish setup without leaving LinkedIn.

<img src="walkthrough/02-panel-setup.png" alt="Setup checklist in the side panel" width="360" />

### Step 2. Open the side panel: your jobs, and what needs you

The side panel's **Home** answers one question: what should I do now? The numbers across the top are the whole
search at a glance. Below them, **Needs you** lists only the things that need a decision, each with the button that
does it.

<img src="walkthrough/03-panel-home.png" alt="Side panel home" width="360" /> &nbsp; <img src="walkthrough/00-panel-home-dark.png" alt="Side panel home in dark mode" width="360" />

*Pain point answered: "Dependence on memory to manage pending interactions."*

### Step 3. Every job, ranked by how well it fits you

**Jobs** lists everything the search found, grouped by what to do next, with a fit score on each. Each job offers
the same three choices: apply now, ask for a referral first, or set it aside with **Not for me**. When you are done
picking, **Set aside undecided** clears the rest in one go, so the list never becomes a backlog.

<img src="walkthrough/04-panel-jobs.png" alt="Jobs list with fit scores" width="360" />

*Pain point answered: "Finding relevant opportunities is time-consuming."*

### Step 4. One page per job, with the reason it fits

Open a job and it has its own page: where it stands (referral, then apply), the **next step**, **why it matches
you**, and the full **job description**, which the search already read, so opening it costs nothing.

<img src="walkthrough/05-job-detail.png" alt="A job's page" width="360" /> &nbsp; <img src="walkthrough/06-job-description.png" alt="The job description on the job's page" width="360" />

*Pain point answered: "No continuous connection between job, person, conversation and next action."*

### Step 5. Find the people whose referral counts

Press **Ask for a referral** and Referral Scout looks for people at that company, a few careful searches at a time
so it stays well inside LinkedIn's limits. When it is done, the job's next step becomes **Pick who to contact**.

<img src="walkthrough/07-referral-next-step.png" alt="People found for a job" width="360" /> &nbsp; <img src="walkthrough/08-pick-referrers.png" alt="Picking who to contact" width="360" />

People are grouped the way a candidate thinks about them: recruiters and HR, the hiring team and senior people,
people you already know there, and others who work there. Alumni and existing connections are marked. The
strongest are ticked for you. Nothing is sent until you press **Contact**, and **Contact nobody** is always one tap away.

*Pain point answered: "Finding relevant employees is time-consuming."*

### Step 6. Approve a specific ask, not a vague one

Every invitation note is drafted for this person and this role, kept under LinkedIn's 200-character limit, and
shown to you in full. You can edit it, approve it, or skip the person.

<img src="walkthrough/09-approve-note.png" alt="Approving an invitation note" width="360" />

Invitations go out one at a time, at a human pace. If LinkedIn ever stops responding mid-send, the extension checks
the chat or profile before trying again, so nothing is ever sent twice.

*Pain points answered: "Personalised outreach takes time." "Recipients skip vague asks."*

### Step 7. The conversation stays on the job

Acceptances are checked every couple of hours, and the job moves forward on its own. When a reply arrives, open the
chat on LinkedIn: Referral Scout's reply helper shows which job you discussed with this person and suggests a reply
you can insert with one click. Mark what happened (**They replied**, **Will refer me**, **Can't help**) and the job
updates. When someone agrees to refer you, the next step becomes **Apply now**, and the page reminds you to tell them
once you have applied.

<img src="walkthrough/10-your-referral.png" alt="A referral on the job's page" width="360" />

*Pain points answered: "Delayed replies lead to lost context." "Follow-ups are missed or avoided."*

### Step 8. Apply in minutes; you press Submit

On any application page, the panel offers **Fill this application**. Referral Scout fills the form from your CV,
profile and saved answers, follows multi-page forms page by page, and asks you in the panel about anything only
you can answer. Every field it filled is highlighted so you can check it. It stops at the final review. You press
Submit.

<img src="walkthrough/11-apply-panel.png" alt="Fill this application" width="360" /> &nbsp; <img src="walkthrough/12b-form-filled.png" alt="A real application form filled by Referral Scout" width="360" />

The form on the right is a live Zoho Recruit application (filled with test data): three education entries,
each with its dates, filled and highlighted for review.

*Pain point answered: "Tailoring and re-entering details for every application."*

### Step 9. The full picture in the dashboard

The dashboard shows the same jobs on a bigger screen. **Home** lists what needs you and the selected job's progress
and people. **Jobs** explains why each job is ranked where it is, separates jobs you cannot hold from weak matches,
and lets you export the list.

![Dashboard home](walkthrough/13-dashboard-home.png)

![Dashboard jobs](walkthrough/12-dashboard-jobs.png)

**People** keeps one record per person, however many companies or jobs they turn up for, so nobody is approached
twice as if they were a stranger. Anyone marked **Never contact** stays that way, everywhere.

![Dashboard people](walkthrough/14-dashboard-people.png)

*Pain point answered: "Candidates and referrers face different information and accountability gaps."*

### Step 10. Know what happened, and stay in control

**Activity** is a plain record of everything the extension did for you. **Settings** shows which AI it uses (your
own ChatGPT, Gemini or Claude sign-in, or an API key if you prefer), how hard it may work in the background, and
your LinkedIn and privacy choices.

<img src="walkthrough/15-activity.png" alt="Activity" width="360" />

![Settings](walkthrough/16-settings.png)

## 8. Design principles

1. **The candidate decides; the product does the legwork.** Nothing is sent without approval. No application is
   ever submitted by the extension.
2. **One next step per job.** Every job has exactly one thing to do next, and the button that does it.
3. **Specific beats volume.** Fewer, better asks: the right people, a note about this role, sent at a human pace.
   This is also what keeps a candidate's LinkedIn account safe.
4. **Stopping is a choice.** "Not for me", "Contact nobody" and "Skip" are first-class actions, so nothing is
   dropped by accident.
5. **Never block moving on.** A finished search is an inbox to work through in any order, not a gate.
6. **Local first.** CV, profile, jobs, people and messages stay in the browser. The extension uses the candidate's
   own signed-in tabs and never collects passwords.
7. **Work where people already are.** LinkedIn, the job sites they already use, and the AI account they already
   have.

## 9. Why this, and not the alternatives

| Alternative | What it does well | Where it falls short |
| --- | --- | --- |
| Spreadsheets and notes | Flexible, free | Manual, goes stale in two weeks, knows nothing about the job or the person |
| Job boards and alerts | Lots of openings | No fit reasoning, no people, no conversation |
| Mass-messaging tools | Volume | Vague asks that get ignored, and the fastest way to get a LinkedIn account restricted |
| Application autofill tools | Faster forms | Only the last step; no referrals, no tracking |
| **Referral Scout** | **The whole chain, job to person to conversation to next step, in one place** | Needs Chrome or Edge on a computer |

## 10. How we measure success

| Goal | Metric |
| --- | --- |
| Fewer lost opportunities | Jobs where a referrer replied but the candidate never acted (target: zero) |
| Faster to a good ask | Time from finding a job to sending a specific referral request |
| Better asks | Acceptance and reply rate of invitations drafted by Referral Scout |
| Follow-through | Share of accepted connections that get a follow-up message |
| Less admin | Minutes a week spent tracking, compared with a spreadsheet |
| Healthy accounts | LinkedIn warnings or restrictions (target: zero) |

## 11. What comes next

- **Follow-up timing.** A gentle prompt when an accepted connection has had no message, or a referrer has gone
  quiet, with a short draft that does not sound pushy.
- **A context card for the referrer.** One short summary they can forward: role, job link, why this candidate.
  Making the ask easy to say yes to.
- **Interview and deadline reminders** on the job's page, so a shortlist is never lost in notifications.
- **Chrome Web Store listing** alongside the existing Edge Add-ons listing.

---

Referral Scout is an independent project, not affiliated with LinkedIn, OpenAI, Google or Anthropic.
See the [privacy policy](privacy.md), the [architecture](architecture.md) and the [development guide](development.md).
