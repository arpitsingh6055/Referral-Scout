# Referral Scout: product brief and walkthrough

**Version 0.73.11 · Chrome and Edge · December 2026**

> A job search is not a list of applications. It is a chain: a job, the right person at that company, a
> conversation with them, and the next thing to do. Today that chain lives in a candidate's head, a spreadsheet and
> a pile of LinkedIn notifications, and it breaks the moment a reply takes a week. Referral Scout keeps the chain in
> one place, so every job carries its people, its messages and its next step with it.

Every screenshot in this document is the real extension, version 0.73.11, running on sample data.

**Contents**

1. [The concept](#1-the-concept)
2. [The problem](#2-the-problem)
3. [Who has it (our target users)](#3-who-has-it-our-target-users)
4. [What we heard (key insights)](#4-what-we-heard-key-insights)
5. [Where the journey breaks](#5-where-the-journey-breaks)
6. [The question we set out to answer](#6-the-question-we-set-out-to-answer)
7. [What we built](#7-what-we-built)
8. [Functional and emotional benefits](#8-functional-and-emotional-benefits)
9. [Product walkthrough](#9-product-walkthrough)
10. [Design principles](#10-design-principles)
11. [Why this, and not the alternatives](#11-why-this-and-not-the-alternatives)
12. [Critical questions we will explore through prototyping](#12-critical-questions-we-will-explore-through-prototyping)
13. [How we measure success](#13-how-we-measure-success)
14. [What comes next](#14-what-comes-next)
15. [Conclusion](#15-conclusion)
- [Appendix: the 8-minute pitch](#appendix-the-8-minute-pitch)

---

## 1. The concept

**Referral Scout is a job-search companion that lives in the browser's side panel, next to LinkedIn.** It turns a
scattered job search into one connected journey per job: it finds and ranks jobs against your CV, finds the people
whose referral counts, drafts a specific ask for you to approve, fills the application for you to submit, and keeps
every conversation and next step attached to the job it belongs to.

In one line: **job, person, conversation and next action, kept together, so nothing is lost to memory.**

## 2. The problem

For students and early-career professionals, LinkedIn is where the job search happens. It is where they find
openings, look up who works at a company, find alumni, ask for referrals and wait for replies. But LinkedIn holds
each of those as a separate thing. Nothing connects **the job** to **the person** who could refer you, to **the
conversation** you had with them, to **what you should do next**.

So candidates hold that connection themselves, and it breaks in predictable places:

**Explicit pains: what candidates say**

1. Finding relevant employees to ask is time-consuming.
2. Tracking jobs, contacts and conversations is manual.
3. Delayed replies lead to lost context.
4. Follow-ups are missed, or avoided.
5. Personalised outreach takes time.

**Implicit pains: what is really going on underneath**

1. There is no continuous connection between **job → person → conversation → next action**.
2. Candidates depend on memory to manage pending interactions.
3. Delays create uncertainty, and context quietly disappears.
4. Candidates and referrers face different information, and neither is accountable for the next step.
5. Poor coordination turns relevant opportunities into missed opportunities.

The result is the worst kind of failure: **relevant opportunities lost to poor coordination**, not to a lack of
skill or effort.

## 3. Who has it (our target users)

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

## 4. What we heard (key insights)

We studied the problem in three ways: **looking** at how people actually run their search, **asking** them about
it, and **trying** the workflows ourselves.

| Look: what we observed | Ask: what we learned | Try: what we ran |
| --- | --- | --- |
| Delayed replies (4 to 20 days) cause missed opportunities | Job-search habits and their challenges | Tracking several companies and roles for a week |
| Accepted connections get no follow-up | Confusion about which CV to send, and trouble following up | Comparing generic and role-specific messages |
| Candidates rely on external trackers | LinkedIn's limits, and requests that are unclear to the recipient | Testing a weekly tracker against tracking in the inbox |
| Academic commitments create delays | Social hesitation: the "tone tax" of asking | |

And we mapped the whole space around the search:

| | What we found |
| --- | --- |
| **Activities** | Primary: search jobs and identify referrers. Secondary: tailor CVs, track applications, follow up. Peripheral: update the profile, check notifications. |
| **Environment** | LinkedIn (jobs, profiles, invitations, messages), plus Excel, phone notes, email and job portals, squeezed around campus routines and work schedules. |
| **Interactions** | Planned: targeted outreach and follow-ups. Spontaneous: feed-based discovery, replies and notifications. |
| **Objects** | Job links, job descriptions, CVs, outreach messages, Excel trackers and notes. The puzzling part: connecting a specific job to a contact and a conversation. |
| **Users** | Active seekers, organised seekers, informal seekers, and on the other side, job providers: HRs and managers. |

What people told us:

- A student applying to five or six internships a day kept no tracker at all and relied on LinkedIn notifications.
  They were shortlisted for one, **then missed the interview** because the thread was buried.
- An engineer applies to 10 to 15 jobs every weekend and **rebuilds a personal tracker every two weeks**, because
  anything older than that becomes noise.
- A student messaging recruiters said replies usually take **more than a week**, and often lead to an
  auto-reply and then nothing.
- Another hit **LinkedIn's messaging limit** and said the real cost was having to write every message from scratch.

And what they think, feel, see and do:

| Think | Feel |
| --- | --- |
| "Who are the right people to approach for this role?" | Hopeful when someone offers guidance or a referral. |
| "How do I follow up without sounding pushy?" | Frustrated by delayed replies, or none at all. |
| "Which role did I discuss with whom?" | Hesitant about following up. |
| | Disappointed by opportunities that slipped away. |

| See | Do |
| --- | --- |
| Job postings, company updates and job descriptions. | Search for jobs, companies and relevant employees. |
| Employee profiles, alumni and mutual connections. | Check profiles, eligibility and mutual connections. |
| Peers landing internships and campus placements. | Send connection requests, messages and CVs; track it all in Excel, notes or memory. |

Two of our early assumptions did not survive these conversations, and both shaped the product:

1. **Not every drop-off is friction.** Some people stop a thread for good reasons. The product should make
   stopping a clear choice ("Not for me", "Contact nobody"), not something that happens by forgetting.
2. **Silence is not apathy.** Referrers skip vague asks. So the product should make every ask specific: this role,
   this person, this reason.

## 5. Where the journey breaks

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

## 6. The question we set out to answer

> **How might we connect candidates, networks and opportunities to enable context-driven career progression,
> so that every step of a job search carries its context forward?**

The answer has to be deep enough to handle real conversations over weeks, broad enough to work across companies,
job sites and AI tools, and dynamic enough to tell the candidate what to do next at any moment.

## 7. What we built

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

## 8. Functional and emotional benefits

| Functional benefit (what it does for you) | Emotional benefit (how it makes you feel) |
| --- | --- |
| Jobs ranked by fit, each with the reason it matches | **Confidence** that time goes to roles worth it, not to scrolling |
| The right people at a company found and grouped in minutes | **Less dread** about cold outreach: you know who to ask and why |
| A short, specific note drafted for each person and role | **Ease** in asking, without the "tone tax" of writing every message |
| Every reply, acceptance and next step kept on the job | **Relief** from holding it all in your head; nothing to reconstruct |
| One clear next step per job, and a short **Needs you** list | **Calm and momentum**: you always know what to do next |
| A follow-up prompt when it is time, with the context in front of you | **Courage** to follow up without feeling pushy |
| Applications filled from your CV; you only check and submit | **Control**: nothing is sent or submitted without you |
| Fewer, better asks at a human pace | **Pride** in asking well, and **trust** that your account is safe |

The emotional side matters as much as the functional one. The people we spoke to felt *hopeful* when someone
offered a referral, *frustrated* by silence, *hesitant* about follow-ups and *disappointed* by missed chances.
Referral Scout is designed to keep the hope and remove the rest.

## 9. Product walkthrough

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

## 10. Design principles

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

## 11. Why this, and not the alternatives

| Alternative | What it does well | Where it falls short |
| --- | --- | --- |
| Spreadsheets and notes | Flexible, free | Manual, goes stale in two weeks, knows nothing about the job or the person |
| Job boards and alerts | Lots of openings | No fit reasoning, no people, no conversation |
| Mass-messaging tools | Volume | Vague asks that get ignored, and the fastest way to get a LinkedIn account restricted |
| Application autofill tools | Faster forms | Only the last step; no referrals, no tracking |
| **Referral Scout** | **The whole chain, job to person to conversation to next step, in one place** | Needs Chrome or Edge on a computer |

## 12. Critical questions we will explore through prototyping

The product works today, but a working product is not a proven concept. These are the questions we are testing,
how we test each one, and what would tell us we are right.

### Desirability: do people want this?

| Question | How we test it | Signal we are right |
| --- | --- | --- |
| Will job seekers trust a tool to draft asks in their name? | Watch first-time users approve, edit or reject drafted notes | Most notes approved with light edits, not rewritten |
| Will they give up their own spreadsheet or notes for it? | A live 7 to 10 day, multi-role job-search sprint with students | They stop updating the spreadsheet by day 3 |
| Do specific asks really get more replies than generic ones? | A/B test of referral message prompts: role-specific vs generic | Higher acceptance and reply rate for specific notes |
| Does "one next step per job" feel helpful or restrictive? | Think-aloud sessions on the Home and Jobs screens | People act on the next step without hunting for options |
| Do referrers find these asks easier to say yes to? | Show sample asks to employees and alumni; ask what they would do | They can forward the ask without asking a question back |

### Feasibility: can we build it reliably?

| Question | How we test it | Signal we are right |
| --- | --- | --- |
| Can it work on LinkedIn's pages, within LinkedIn's limits, without risking accounts? | Long-running use on real accounts with strict pacing and stop-on-check | Zero warnings or restrictions across the sprint |
| Is the fit ranking accurate enough to trust? | Compare its top ten with the candidate's own ranking of the same jobs | Strong overlap; candidates agree with the "why it fits" line |
| Can autofill handle the variety of real application forms? | Measured fill runs on live forms (Greenhouse, Lever, Ashby, Workable, Zoho Recruit) | Nearly every field filled correctly; unsure fields asked, never guessed |
| Can it stay local-first, on the user's own AI account? | Run the full journey with ChatGPT, Gemini and Claude sign-ins, no server | Same results with no data stored off the device |

### Viability: can it last?

| Question | How we test it | Signal we are right |
| --- | --- | --- |
| Who pays, if anyone: students, campuses, or career services? | Interviews with placement cells and a free vs premium pilot | A campus or a share of students willing to pay for more |
| Is the running cost low enough to stay free for students? | Track cost per active user (the user's own AI account does the heavy work) | Near-zero cost per user |
| How exposed are we to platform rules and changes? | Track breakages and fix time across LinkedIn and job-site updates | Fixed within days; more job sites reduce dependence on one |
| How does it spread? | Campus ambassadors and store listings on Edge and Chrome | Word of mouth inside a batch; weekly active use through a season |

These map directly onto how people already work around the problem today: personal trackers, weekly reviews, and
trial and error with message wording. Each prototype test replicates one of those natural workarounds and asks
whether Referral Scout does it better.

## 13. How we measure success

| Goal | Metric |
| --- | --- |
| Fewer lost opportunities | Jobs where a referrer replied but the candidate never acted (target: zero) |
| Faster to a good ask | Time from finding a job to sending a specific referral request |
| Better asks | Acceptance and reply rate of invitations drafted by Referral Scout |
| Follow-through | Share of accepted connections that get a follow-up message |
| Less admin | Minutes a week spent tracking, compared with a spreadsheet |
| Healthy accounts | LinkedIn warnings or restrictions (target: zero) |

## 14. What comes next

- **Follow-up timing.** A gentle prompt when an accepted connection has had no message, or a referrer has gone
  quiet, with a short draft that does not sound pushy.
- **A context card for the referrer.** One short summary they can forward: role, job link, why this candidate.
  Making the ask easy to say yes to.
- **Interview and deadline reminders** on the job's page, so a shortlist is never lost in notifications.
- **Chrome Web Store listing** alongside the existing Edge Add-ons listing.

## 15. Conclusion

Job seekers do not lose opportunities for lack of effort. They lose them because a job, a person, a conversation and
a next step live in four different places, and a week of silence is enough to break the link.

**Referral Scout solves this by keeping the chain together.** It helps candidates find the roles that fit, reach the
people whose word counts with a specific ask, apply without re-typing their life story, and always know the next
step, while every decision stays theirs. For our users, that means fewer missed opportunities, more confident
outreach, and a job search that runs on context instead of memory.

---

## Appendix: the 8-minute pitch

| Minutes | Section | Use from this document |
| --- | --- | --- |
| 0:00 – 1:00 | **The concept** | [1. The concept](#1-the-concept), one screenshot of the side panel |
| 1:00 – 3:30 | **What we learned**: insights, target users, the broken journey | [2](#2-the-problem), [3](#3-who-has-it-our-target-users), [4](#4-what-we-heard-key-insights), [5](#5-where-the-journey-breaks) |
| 3:30 – 4:30 | **Benefits**: functional and emotional | [8. Functional and emotional benefits](#8-functional-and-emotional-benefits) |
| 4:30 – 6:30 | **Demo**: the walkthrough, steps 2 to 8 | [9. Product walkthrough](#9-product-walkthrough) |
| 6:30 – 7:30 | **Critical questions** we test through prototyping | [12. Desirability, feasibility, viability](#12-critical-questions-we-will-explore-through-prototyping) |
| 7:30 – 8:00 | **Conclusion** | [15. Conclusion](#15-conclusion) |

---

Referral Scout is an independent project, not affiliated with LinkedIn, OpenAI, Google or Anthropic.
See the [privacy policy](privacy.md), the [architecture](architecture.md) and the [development guide](development.md).
