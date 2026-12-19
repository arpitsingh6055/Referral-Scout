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
11. [Two concepts, one decision](#11-two-concepts-one-decision)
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
| | 3. Searches for alumni, HR, the hiring team | Slow, and capped by LinkedIn's search limit | Finds and groups the right people at the company, and groups them |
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
| Fewer, better asks, each one approved by you | **Pride** in asking well, and **trust** that your account is safe |

The emotional side matters as much as the functional one. The people we spoke to felt *hopeful* when someone
offered a referral, *frustrated* by silence, *hesitant* about follow-ups and *disappointed* by missed chances.
Referral Scout is designed to keep the hope and remove the rest.

## 9. Product walkthrough

A first-year MBA student is looking for a product management internship. This is their journey through Referral
Scout, in the order they meet each screen.

| Phase | Steps |
| --- | --- |
| **Set up** (once, about ten minutes) | 1. Open the side panel → 2. Finish setup in the dashboard |
| **Find jobs** | 3. Start a job search → 4. Watch it search and rank → 5. Choose your jobs → 6. Open a job |
| **Get referred** | 7. Find the right people → 8. Approve the ask → 9. Keep the conversation on the job |
| **Apply** | 10. Fill the application; you submit |
| **Stay on top of it** | 11. Home: what needs you → 12. The dashboard, for the full picture |

### Set up

#### Step 1. Open the side panel

Referral Scout lives in the browser's side panel, next to LinkedIn. The first time you open it, it shows a short
setup checklist and one button: **Open setup dashboard**.

<img src="walkthrough/w01-panel-setup.png" alt="First run: the setup checklist in the side panel" width="360" />

#### Step 2. Finish setup in the dashboard

The dashboard walks you through it: your privacy choices, reading your own LinkedIn profile from your signed-in
session, adding your CV, choosing extra job sites, and setting the search goal (roles, location, work type). Only
three steps are required. Then you go back to the side panel.

![Setup in the dashboard](walkthrough/w02-dashboard-setup.png)

*Pain point answered: "Re-entering the same details for every application." Your CV is read once.*

### Find jobs

#### Step 3. Start a job search

Back in the side panel, **Home** shows the job search card: the role and location you are looking for, the sites to
search on (LinkedIn plus Google Jobs, Internshala, Naukri and more), and one button: **Find jobs and referrals**.

<img src="walkthrough/w03-start-search.png" alt="Starting a job search from the side panel" width="360" />

#### Step 4. Watch it search and rank

The search runs in the background, so you can keep using your browser or close the panel. A live tracker shows each
step: planning the job titles, searching each one, then reading every job's full description and ranking it
against your CV ("7 of 18"). If you are in a hurry, **Choose now with what is ranked so far**.

<img src="walkthrough/w04-searching.png" alt="A job search in progress" width="360" />

*Pain point answered: "Finding relevant opportunities is time-consuming."*

#### Step 5. Choose your jobs

When the search finishes, **Jobs** lists what it found, best fit first, each with a fit score. For every job you
choose: **Apply now**, **Ask for a referral** first, or **Not for me**. When you are done picking,
**Set aside undecided** clears the rest in one go, so the list never becomes a backlog.

<img src="walkthrough/w05-choose-jobs.png" alt="Choosing jobs from the ranked list" width="360" />

#### Step 6. Open a job: why it fits, and what's next

Each job has its own page: where it stands (referral, then apply), the **next step**, **why it matches you**, and the
full **job description**, already read by the search, so opening it costs nothing.

<img src="walkthrough/w06-job-page.png" alt="A job's page" width="360" /> &nbsp; <img src="walkthrough/w07-job-description.png" alt="The job description on the job's page" width="360" />

*Pain point answered: "No continuous connection between job, person, conversation and next action."*

### Get referred

#### Step 7. Find the people whose referral counts

Press **Ask for a referral** and Referral Scout looks for people at that company, and groups them for you,
stopping if LinkedIn reports a limit. When it is done, the job's next step becomes **Pick who to contact**.

People are grouped the way a candidate thinks about them: recruiters and HR, the hiring team and senior people,
people you already know there, and others who work there. Alumni and existing connections are marked. The strongest
are ticked for you. Nothing is sent until you press **Contact**, and **Contact nobody** is always one tap away.

<img src="walkthrough/w08-referral-next-step.png" alt="People found for a job" width="360" /> &nbsp; <img src="walkthrough/w09-pick-people.png" alt="Picking who to contact" width="360" />

*Pain point answered: "Finding relevant employees is time-consuming."*

#### Step 8. Approve a specific ask, not a vague one

Every invitation note is drafted for this person and this role, kept under LinkedIn's 200-character limit, and
shown to you in full. Edit it, approve it, or skip the person. Invitations go out one at a time. If
LinkedIn ever stops responding mid-send, the extension checks the chat or profile before trying again, so nothing
is ever sent twice.

<img src="walkthrough/w10-approve-note.png" alt="Approving an invitation note" width="360" />

*Pain points answered: "Personalised outreach takes time." "Recipients skip vague asks."*

#### Step 9. Keep the conversation on the job

Acceptances are checked every couple of hours, and the job moves forward on its own. When a reply arrives, open the
chat on LinkedIn: Referral Scout's reply helper shows which job you discussed with this person and suggests a reply
you can insert with one click. Mark what happened (**They replied**, **Will refer me**, **Can't help**) and the job
updates. When someone agrees to refer you, the next step becomes **Apply now**, and the page reminds you to tell them
once you have applied.

<img src="walkthrough/w11-referral-agreed.png" alt="A referral on the job's page" width="360" />

*Pain points answered: "Delayed replies lead to lost context." "Follow-ups are missed or avoided."*

### Apply

#### Step 10. Fill the application; you press Submit

Press **Apply now** and the application opens in a new tab. The panel offers **Fill this application**: Referral
Scout fills the form from your CV, profile and saved answers, follows multi-page forms page by page, and asks you in
the panel about anything only you can answer. Every field it filled is highlighted so you can check it. It stops at
the final review. You press Submit.

<img src="walkthrough/w12-apply-panel.png" alt="Fill this application" width="360" /> &nbsp; <img src="walkthrough/w13-form-filled.png" alt="A real application form filled by Referral Scout" width="360" />

The form on the right is a live Zoho Recruit application (filled with test data): three education entries, each
with its dates, filled and highlighted for review.

### Stay on top of it

#### Step 11. Home: what needs you, every time you open the panel

From now on, **Home** answers one question: what should I do now? The numbers across the top are the whole search
at a glance. **Needs you** lists only the things that need a decision (a referral that agreed, a note to approve,
an application ready to send), each with the button that does it. **Activity** is a plain record of everything the
extension did for you. It works in light and dark mode.

<img src="walkthrough/w14-home-needs-you.png" alt="Side panel home" width="300" /> &nbsp; <img src="walkthrough/w15-home-dark.png" alt="Side panel home in dark mode" width="300" /> &nbsp; <img src="walkthrough/w16-activity.png" alt="Activity" width="300" />

*Pain point answered: "Dependence on memory to manage pending interactions."*

#### Step 12. The dashboard, for the full picture

The **Dashboard** button in the side panel opens the same jobs on a bigger screen. **Home** lists what needs you and
the selected job's progress and people. **Jobs** explains why each job ranks where it does, separates jobs you
cannot hold from weak matches, and lets you export the list. **People** keeps one record per person, however many
companies or jobs they turn up for, so nobody is approached twice as a stranger. **Settings** shows which AI it uses
(your own ChatGPT, Gemini or Claude sign-in, or an API key), how hard it may work in the background, and your
LinkedIn and privacy choices.

![Dashboard home](walkthrough/w17-dashboard-home.png)

![Dashboard jobs](walkthrough/w18-dashboard-jobs.png)

![Dashboard people](walkthrough/w19-dashboard-people.png)

![Settings](walkthrough/w20-settings.png)

*Pain point answered: "Candidates and referrers face different information and accountability gaps."*

## 10. Design principles

1. **The candidate decides; the product does the legwork.** Nothing is sent without approval. No application is
   ever submitted by the extension.
2. **One next step per job.** Every job has exactly one thing to do next, and the button that does it.
3. **Specific beats volume.** Fewer, better asks: the right people, a note about this role, each one approved by you.
   This is also what keeps a candidate's LinkedIn account safe.
4. **Stopping is a choice.** "Not for me", "Contact nobody" and "Skip" are first-class actions, so nothing is
   dropped by accident.
5. **Never block moving on.** A finished search is an inbox to work through in any order, not a gate.
6. **Local first.** CV, profile, jobs, people and messages stay in the browser. The extension uses the candidate's
   own signed-in tabs and never collects passwords.
7. **Work where people already are.** LinkedIn, the job sites they already use, and the AI account they already
   have.

## 11. Two concepts, one decision

We took two concepts into evaluation. Both answer the same "how might we", and both look reasonable on paper. The
evidence from our 18 conversations is what separates them.

### What 18 conversations tell us, counted

We coded every interview transcript (first-year MBA students and working professionals) for three things: how
the person keeps track today, whether they described losing an opportunity or its context, and how long replies
took. The coding is ours. These are counts, not survey percentages.

| How they keep track today | People |
| --- | --- |
| Nothing outside LinkedIn: the inbox, notifications or memory | **9 of 18** |
| Loose notes on a phone or in a diary | 3 of 18 |
| A spreadsheet, filled in by hand | 5 of 18 |
| A home-made tracker, fed by their own script | 1 of 18 |

- **15 of 18** described losing a person, a reply or a whole opportunity: a missed interview, an internship lost
  after a month and a half of unread messages, a connection accepted and never messaged.
- **Replies arrive late.** Often a week or more. The longest were 15 to 20 days. One candidate counted
  about one positive reply per 200 messages.
- **Even the trackers fail.** People who keep a spreadsheet still forget to update it. The most organised person
  we met rebuilds their tracker every one to two weeks.
- **Counter-evidence we take seriously.** One professional felt referrals work less well in today's market. One
  student comes from a field where referrals move through portfolios and professors, not LinkedIn. Several prefer
  one or two well-chosen people to many.

**The insight that decides between the concepts:** the problem is not a missing place to write things down. Half
the people we met never write anything down. The other half do, and it still breaks, because entering data by hand
is the step that gets skipped. Asked what would help, one candidate described an integrated view of the week
with a reminder of what is due, explicitly instead of "a separate Excel sheet or another app".

### The two concepts, side by side

| | **Concept A: a standalone career app** | **Concept B: Referral Scout, inside the browser** |
| --- | --- | --- |
| **The idea** | A web or mobile app that collects jobs, contacts and follow-ups in one tracker with a calendar | A side panel that works where the job search already happens and builds the record as you go |
| **Desirability** | Solves storage. But it asks for the one behaviour people already fail at: switching apps and typing updates in. | Removes the typing. The job, the person, the note and the next step are saved because they happened, not because someone wrote them down. |
| **Riskiest assumption** | People will keep a second app up to date by hand | People will let a tool draft and track their outreach, and will trust it |
| **Feasibility** | Easy to build. No dependence on any platform. | Built and working (version 0.73.11). Depends on LinkedIn's pages and rules, and LinkedIn's policy on extensions is the biggest risk (see below). |
| **Viability** | A crowded category: well-funded trackers already sell at $29 to $40 a month to a US audience | A narrower wedge (referrals for students in India) where the job, the person and the conversation are linked, which a manual tracker cannot do |
| **Our call** | Stronger on feasibility, weaker on the root cause | **Chosen.** It targets the root cause. Its risks are real, so they are what we prototype first. |

Concept A is not wrong. It is a better spreadsheet. Our research says a better spreadsheet is still a spreadsheet:
it fails the moment the week gets busy.

## 12. Critical questions we will explore through prototyping

For each lens we picked the assumptions that would kill the concept if they were wrong and that we have the least
evidence for. Each is written as a test card: what we believe, how we will test it, what we will measure, and the
result that would prove us right or wrong. The numbers in the pass marks are targets we set before testing, not
results.

**The prototype:** a 7 to 10 day multi-role job-search sprint with 8 to 10 first-year MBA students. Half keep their
current method for the first five days, then switch, so every person is compared with themselves.

### Desirability: will people actually use it?

| # | We believe | We test it by | We measure | We are right if |
| --- | --- | --- | --- | --- |
| D1 | People will stop keeping their own record once the tool keeps it for them | The sprint: current method for five days, Referral Scout for five | Manual entries made; replies whose job they could name within 10 seconds; follow-ups missed | No manual tracking after day 3, and missed follow-ups at least halve |
| D2 | Specific asks get answered more than vague ones ("silence is not apathy") | A/B test: role-specific invitation vs a generic one, same senders, same week | Acceptance rate and reply rate | The specific note gets at least 1.5 times the replies |
| D3 | Seekers will trust a draft sent in their name, if they approve it first | Watch first-time users meet the approval step (think-aloud) | Drafts sent as written, lightly edited, rewritten or skipped; comfort score out of 5 | Most drafts sent with light edits; average comfort of 4 or more |

### Feasibility: can it work without hurting the user?

| # | We believe | We test it by | We measure | We are right if |
| --- | --- | --- | --- | --- |
| F1 | It can deliver its value without putting the user's LinkedIn account at risk | The sprint, with conservative daily and weekly invitation limits switched on for everyone | LinkedIn warnings, limits hit, restrictions | Zero warnings and zero restrictions across all accounts |
| F2 | A specific ask can reach every contact, even on a free account | Log how many invitations go out without a note, then send the specific ask as a message after the connection is accepted | Share of contacts who receive a job-specific ask by any route | At least 90% receive one |
| F3 | Its records are accurate enough to replace a spreadsheet | Audit every job, person and conversation created in the sprint against what really happened | Links between job, person and conversation that are correct; form fields filled correctly | At least 95% of links correct; no field guessed |

**What we already know about feasibility:**
- **LinkedIn does not allow extensions that automate activity or scrape, and says accounts using them may be
  restricted.** This is the single biggest risk to the concept. Referral Scout already shows this warning, asks the
  user to approve every invitation, and stops when LinkedIn reports a limit. F1 decides how far automation can go.
- **Free accounts can add a personal note to only a few invitations a month.** LinkedIn's own help pages say five in
  one place and three in another. The rest go without a note. That is why F2 tests asking after the connection is
  accepted.
- **Our own audit found a gap.** The extension's warning says it keeps to limits well below LinkedIn's. In the code,
  the daily and weekly invitation limits are off by default, and invitations are not spaced out. That has to be
  fixed before the sprint, which is why F1 turns the limits on.

### Viability: can it sustain itself?

| # | We believe | We test it by | We measure | We are right if |
| --- | --- | --- | --- | --- |
| V1 | Placement cells will pay for this, even if students won't | Show a demo and a pilot offer to placement cells and career services | Pilots agreed; what they would pay for (a batch-wide view, with consent) | At least two campuses agree to a pilot |
| V2 | Enough students will pay for more | A "Pro" button that leads to a price page, plus four standard price-sensitivity questions | Click-through to the price page; the price range that is "too cheap" and "too expensive" | At least 5% of weekly users click, and a viable price band appears |
| V3 | It can survive a change in LinkedIn's rules | Count, during the sprint, which actions do not depend on LinkedIn: other job sites, autofill, the job record | Share of useful actions that are not LinkedIn automation | At least half, so the product still stands if outreach automation goes |

**What we already know about viability:**
- **It costs almost nothing to run per user.** The AI runs on the user's own ChatGPT, Gemini or Claude sign-in (or
  their own API key), and their data stays in their browser. So AI-written messages are not a good thing to charge
  for: users already have that AI for free.
- **The comparable tools charge US prices.** Teal+ is listed at $29 a month and Huntr Pro at $40 a month, aimed at
  US job seekers. That price is unlikely to work for students in India, which is why V1 tests the campus as the
  buyer.
- **It already ships on Edge.** The Edge Add-ons listing exists. A Chrome Web Store listing does not yet. For now
  Chrome users install it from a download.

**The order matters.** If F1 fails, nothing else matters, so it runs from day one. If D1 fails, the concept is a
tracker and Concept A's simplicity wins. V1 and V2 only make sense once D1 holds.

### Sources

- Interview transcripts: our own 18 conversations, coded by us.
- LinkedIn Help, [Prohibited software and extensions](https://www.linkedin.com/help/linkedin/answer/a1341387).
- LinkedIn Help, [Invitation limit reached](https://www.linkedin.com/help/billing/answer/a550555) (five notes a
  month) and [Personalize invitations to connect](https://www.linkedin.com/help/linkedin/answer/46662) (three).
- Competitor prices as listed in December 2026, from third-party pricing round-ups: Teal+ $29 a month, Huntr Pro
  $40 a month. Check the vendors' own pages before quoting them.
- Referral benchmark: Lever's 2016 study (reported by SHRM) found referred candidates far more likely to be hired
  than applicants from job postings. It is old, and newer data shows a smaller gap.
- Product facts: Referral Scout source code, version 0.73.11.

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
| 4:30 – 6:30 | **Demo**: the walkthrough, steps 3 to 10 | [9. Product walkthrough](#9-product-walkthrough) |
| 6:30 – 7:30 | **Two concepts, and the critical questions** we test through prototyping | [11. Two concepts](#11-two-concepts-one-decision), [12. Desirability, feasibility, viability](#12-critical-questions-we-will-explore-through-prototyping) |
| 7:30 – 8:00 | **Conclusion** | [15. Conclusion](#15-conclusion) |

---

Referral Scout is an independent project, not affiliated with LinkedIn, OpenAI, Google or Anthropic.
See the [privacy policy](privacy.md), the [architecture](architecture.md) and the [development guide](development.md).
