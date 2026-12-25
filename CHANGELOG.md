# Changelog

## 0.76.1: The role you searched for comes first

- **Other roles no longer sit level with yours.** A search for product manager intern puts product manager internships first. Business analyst and strategy internships go below, and are never ticked for you.
- **No more made-up "75% fit".** When ChatGPT gave no score, any job that mentioned an MBA got 75%. Now only ChatGPT's own score is shown as a fit. Without one, the job says how its title compares with your search, and a line above the list says why scores are missing.
- **Reasons that say something.** ChatGPT is asked what the job does, which part of your background fits it, and what is missing. A degree alone is no longer accepted as a reason in its instructions.
- **Search terms stay on your role.** ChatGPT is told not to add other job functions to your search. Your saved search plan is made again once.
- **Fixed:** one overlong reason in ChatGPT's answer threw away the scores of every job.
- **Fixed:** "Product Manager Intern" lost points as if it were a senior manager's job.

## 0.76.0: Motion that shows what just happened

- **Jobs move to where they went.** Mark a job as applied and its row glides down to Applied, the numbers at the top change, and its route line draws on. Set one aside and the rest close the gap.
- **Screens slide in from the side you are heading to**, and the mark in the menu slides to your new place.
- **Sections fold open smoothly**, crossing something out is one stroke of the pen, and buttons answer a press.
- Nothing moves while you are only reading, and nothing moves at all if your computer is set to show less motion.
- **Fixed:** the job details on the dashboard jumped back to the top whenever the page refreshed.

## 0.75.0: See everything that was read from your CV, and cross out what is wrong

- **Setup shows the list itself.** The CV step used to say "ready to check" with two buttons. It now lists every role, degree, project and skill that was found, in the same place, as one short line per section that opens when you press it.
- **One press removes anything:** a role, one line of a role, a skill, your phone number. It stays where it was, crossed out, with "Put back" next to it. Undo takes back the last press.
- **The likeliest mistakes come first.** Skills and names that are not written in your CV or LinkedIn, figures that are not there, and repeated entries are listed at the top with Keep and Remove.
- **The button says what it does:** "Add these 11 and continue". Afterwards setup names what went into your profile, not only how many.
- **What you remove stays removed.** Reading your CV again leaves it out from the start, still with "Put back".
- What is crossed out is no longer used for messages or forms, even before you confirm.

## 0.74.1: Checking your CV details, without getting lost

- **Checking what was read from your CV is one screen now.** The top says what is missing, and only your name and email can be. Everything else is already filled in, with an Edit next to it. It used to open the whole Profile page, with 15 form fields and nothing saying which ones mattered.
- **The way on and the way out are always in view.** "Confirm and continue setup" and "Skip for now" stay at the bottom, and both lead to your next setup step. "Skip for now" used to leave setup.
- **One confirm.** Saving and approving were two separate steps with five differently named buttons.
- **Choosing LinkedIn over your CV now works.** "Use the CV value" and "Skip" changed nothing: the CV's value was always saved.
- **Fixed:** a profile you had just approved was called "Review out of date" straight away. It now says so only when your CV or LinkedIn is newer.
- **Fixed:** looking at your details again no longer takes your approval away.

## 0.74.0: A new look, and one route for every job

- **Each job is drawn as a route:** found, the person inside who can refer you, the company. It shows where you are and whether the referral was agreed.
- **Colour now means something.** Black is what you press, orange is your turn, green is confirmed, red is failed or destructive. The purple, the gradients, the glows and the moving stripes are gone, in the dashboard, the side panel and everything drawn on LinkedIn and job pages.
- **Setup is the same five steps everywhere.** The dashboard, the side panel and the progress bar used to count different steps.
- **Plainer words.** Buttons say where they lead, and progress is a percentage only while something is running.
- **Fixed:** the Autopilot warning showed on the search goal page while Autopilot was off.
- **Fixed:** Google Jobs, which needs no account, no longer offers a sign-in button. Links in lists show a clear outline when reached by keyboard.

Redesign made with the unslop checklist by Damir Sokolovsky (@heydamir), https://github.com/heydamir/unslop, CC BY 4.0.

## 0.73.11: A job's description on its page

- **"Job description" on each job's page, closed until you open it.** It shows the full description the search already read, so opening it loads nothing from LinkedIn or any job site. Long descriptions scroll inside the box.

## 0.73.10: 1.5 minutes per results page; when LinkedIn stalls, its tab stays open for you

- **The list read gets 1.5 minutes per page of results.** A working list reads a description in about a second.
- **When it runs over, or not one description shows (most often LinkedIn has signed you out),** the search stops, the LinkedIn tab is left exactly as it is and brought to the front, and the panel says: check that tab, sign in there, then start the search again. The tab is no longer tidied away.

## 0.73.9: LinkedIn descriptions are read in the list again; job pages are never opened one by one

- **Descriptions were not being read in the search list since 0.73.3.** That version gave the list read up to 15s + 9s a job (about 4 minutes for 25 jobs), but the LinkedIn page still refused any command due in more than 2 minutes, silently. So no description was read in the list, and ranking fell back to opening each job's page. The page now accepts commands of up to 20 minutes.
- **Ranking no longer opens LinkedIn job pages one by one, ever.** A job whose description the list could not show is ranked on its card. Pages on other job sites are still read, since those sites have no list view to read from.

## 0.73.8: Google Jobs reads its whole list, not the first ten

- **Only about ten Google listings were read per title.** Google adds more listings as the last one scrolls into view; the extension scrolled the window instead, which loads nothing. It now brings the last listing into view until Google has no more, up to 60 per title (checked live: 9, then 19, then 28).
- Listings from boards that are dropped anyway (MyInternships.in, JobLeads, BeBee and the like) are no longer opened to read their description, so the longer list costs little extra time.

## 0.73.7: New Google jobs are no longer hidden as "shown before"

- **Every Google job was being held back as already seen.** The list of jobs you've been shown kept every Google listing under one address (google.com/search), so any new Google job matched an old one and was hidden: 11 found, 11 held back, 0 listed. Each Google listing is now remembered by its own id; records saved by earlier builds under the bare address never match.

## 0.73.6: More Google Jobs results; Gemini and Claude told to think hardest

- **Google Jobs returns up to four times as many listings.** The words "in the last month" in the Google query cut its answer from 20 listings to 6–8 for the same title (checked live). They are gone; each listing's age is still checked from its "posted" date, so old jobs stay out. Up to 30 listings are read per title instead of 16.
- **Gemini and Claude are told to use their highest level of thinking and most capable model** for the tasks that need it (ranking jobs, written answers), and to weigh each item against your requirements before answering. Gemini's model setting stays on Auto.

## 0.73.5: Every Google Jobs result reaches your list

- **Google Jobs results were merged into one job.** Every Google listing's address is google.com/search, told apart only by its listing id, and the Jobs list grouped jobs by address alone: five Google jobs found and ranked showed as "1 to decide". Each now keeps its own place.

## 0.73.4: LinkedIn's chip in "Search on" always switches

- The LinkedIn chip on the side panel's Home can be switched off and on at any time. With no other site on, it says LinkedIn will still be searched so the search finds something. The panel's own refresh no longer flips it back.

## 0.73.3: Every job description is read while the list is open

- **The job search reads the description of every job on each LinkedIn results page** as it goes, about a second or two each, instead of only the best one per company. Only a description read in the last fourteen days is skipped. If three jobs in a row show nothing, LinkedIn's page has changed and the rest are read later during ranking.
- A LinkedIn title now has up to 15 minutes to finish, so reading every description can no longer make it give up and lose the listings it read.

## 0.73.2: Google Jobs searches again; a slow LinkedIn page no longer loses its jobs

- **Google Jobs was skipped on every search**, reported as "Sign in to Google Jobs", though Google Jobs needs no account. It is searched now whenever it is on and allowed.
- **"No jobs found" after reading LinkedIn's results.** Reading descriptions in the results list could take a minute per page, and when one title took longer than 90 seconds every listing it had read was thrown away. Reading descriptions there now stops after 20 seconds per page (about 15 jobs at LinkedIn's speed) or after two jobs in a row show nothing; the rest are read later, during ranking.

## 0.73.1: Job descriptions are read again; LinkedIn can be turned off

- **Job search reads each LinkedIn description again.** LinkedIn changed its job cards so that the only button inside a card is "Dismiss". The search pressed it instead of opening the job, so no description was read (and jobs could be hidden from your LinkedIn list). It now presses the card itself, waits up to 8 seconds for the description, and never touches Dismiss or Save.
- **LinkedIn can be turned off in "Search on"**, to search only the other job sites. It stays on while it is the only site left. Referrers are always found on LinkedIn.

## 0.73.0: Auto apply on LinkedIn

- **"⚡ Auto apply" beside LinkedIn's Easy Apply or Apply**, on a job's page and on the job open in a search. One press starts the fill in that tab, with nothing more to confirm: Easy Apply opens and is filled; an Apply on the company's site is followed there, past its landing page ("Apply", "I'm interested"), and the form is filled with your chosen AI. You still press Submit.
- For jobs on a company's site, the first press asks Chrome once to allow Referral Scout on job sites (Chrome's own prompt), so later applications never stop to ask. Refused, the fill still starts and that one site is asked for as before.

### Also in 0.73.0

- **Sturdier form fills:** a fill that fails in the page keeps its real reason and tries once more; left-out fields are asked again only when required; skill boxes, repeating education and work rows, and month/year pickers are filled correctly; the page goes to the AI as a much shorter text. A finished fill no longer starts again by itself.
- **Education dates:** a missing month is June; Class X/XII with only a final year started the June before; a degree's missing years are asked, never guessed.
- **Job search:** LinkedIn's job descriptions are read in the list again, and "Stop here and choose" stops at once.
- **Setup:** choosing a CV no longer fails as the page redraws, the CV review shows its progress, and accepting privacy lands on step 2 (LinkedIn).

## 0.72.6: LinkedIn job pages with the title in the address

- **"Fill this application" shows on every LinkedIn job page again.** LinkedIn now writes some job addresses with the title before the number (`/jobs/view/founder-s-office-…-4499817790/`); those pages were taken for a job list.

## 0.72.5: Choose ChatGPT, Gemini or Claude

- **One switch, three AIs.** ChatGPT, Gemini or Claude answers every AI question, chosen in one tap on Home, in Settings, and in the dashboard's sidebar. Each runs on its website, where you are signed in; an API key for each is optional.
- **Gemini** always runs on Auto, and a task that needs care says it is important. The application page goes in as a file, as with Ctrl+V; a file left over from an earlier try is removed first, and if Gemini takes no file the page goes in the message instead.
- **Claude**: answers shown with curly quotes are read correctly.

## 0.72.4: Dropdowns, skills and education sections are filled

Tested end to end on the NOVIXPERT Zoho Recruit form (13 Dec 2026); every fix applies to any form built the same way.

- **Dropdowns showing "-None-" or "Select…" are filled.** That text was read as an answer already given, so the list was never opened and ChatGPT never saw its choices. Placeholders are now treated as empty and never offered as a choice.
- **Skill boxes get real tags.** A box like "Search and add skills" takes one skill at a time, each confirmed with Enter, and a suggestion is chosen only when Enter added nothing.
- **"+ Add" sections are offered.** A bare "+ Add" is now named by its section ("Add education", "Add Experience"), so ChatGPT can open an education or work entry and fill it from your CV.
## 0.72.3: Forms built from components are filled again

Found on a Zoho Recruit careers form (13 Dec 2026), and fixed for every form built the same way.

- **Every field is named as you see it.** Component-built forms tie the visible label to the field's wrapper by id (`crc-label-rec-form_123`) or keep the name on the wrapper (`cx-prop-label="Last Name"`). The reader now looks in both places. On the Zoho form, 8 of 15 fields had reached ChatGPT named "rec-form_249691000000003151" instead of "Last Name", "Email" and the like.
- **Type-ahead boxes are read:** City, State and Zip on that form are text boxes inside a suggestion dropdown, and they were skipped. They are now filled by typing, as a person would.
- **Required marks are kept:** the "*" beside a label now marks the field as required.
- **CAPTCHA and consent boxes are left to you:** the Zoho CAPTCHA box was treated as a question, and Keka's privacy-consent box was named "Mobile Phone" and ticked as an ordinary answer. Both are now recognised and left for you.
- **Two safety nets for any form:**
  - If a field still has only a code for a name, that page's short answers use thinking mode, where ChatGPT reads the attached page to find the question.
  - Any empty field ChatGPT's reply left out is asked once more on its own, so no field is silently skipped.
- **Why it broke in 0.71.1:** short answers moved to standard mode, which answers from the field list and barely reads the attached page. Thinking mode had been working out the unnamed fields from the page, so the reader's gaps were hidden until then.

## 0.72.2: LinkedIn and Google Jobs by default

- **Google Jobs is on from the start,** alongside LinkedIn; every other site stays off until you tap it. Turning Google Jobs off is kept.
- **One OK from Chrome:** Chrome must allow the extension to read Google's job listings once. "Search on" shows an "Allow Google Jobs" link until then, and pressing "Find more jobs" asks in the same tap.

## 0.72.1: Clean job titles from Google Jobs

- **No leftover codes:** titles such as "AI Product Management Intern &#8211; Bengaluru" now read "AI Product Management Intern – Bengaluru".
- **No repeated company:** "Product Management Intern at Zoho" from Zoho is listed as "Product Management Intern", so it matches the same job from other sites.

## 0.72.0: Better search on the job sites other than LinkedIn, with Google Jobs and Internshala

Every site was checked live, logged out, on 13 Dec 2026. LinkedIn search is unchanged.

- **Google Jobs, Internshala and Unstop added.** None needs an account. Google's job listings gather Naukri, Indeed, LinkedIn and companies' own career pages in one search. Each listing is opened, its full description read (with "Show full description" expanded) and the company's own apply link kept.
- **Choose sites in the side panel:** "Search on" sits right above "Find more jobs" and in Settings. One tap turns a site on or off, a site that needs signing in says so with a link, and the panel suggests 2 or 3 sites.
- **Each site's own filters are used:** Google gets "internship", the city and "in the last month" in its words, as its own chips do. Naukri gets experience 0 and a freshness limit, foundit 0-1 years and freshness, Indeed a date limit. Internshala is searched by its role pages (its keyword search finds almost nothing). foundit and Cutshort search the role without "intern", which returned zero results.
- **Listings that cannot fit are left out before ranking,** with a count on the site's status: roles asking for 2+ years when you want an internship (3+ for entry level), senior titles, listings older than about 45 days, ones past their deadline, Unstop listings in other cities, anything from Shine, and sites that only republish other boards' listings (MyInternships.in, BeBee, JobLeads, Kit Job and similar).
- **Descriptions are the job's text:** Indeed's description was read with its CSS ("@layer htmlContent…") in front. Internshala and Unstop descriptions are read, and descriptions found while searching are kept, so ranking does not open those pages again.
- **Fields read correctly:** Naukri internships no longer show "6 months duration" as experience and "Starts in 1-3 months" as the posting date. Cutshort shows the hiring company, not the recruiting agency, plus the place, years and posting date it was missing. Posting dates like "30+ days ago", "a month ago" and "Few hours ago" are understood.
- **Rate limits named:** Internshala's rate-limit page and Google's "unusual traffic" page now stop that site's search with a message, instead of reading as zero results.
- **Sites that list only experienced roles** (Instahyre, Cutshort) are skipped for an internship search.

## 0.71.2: No false "Site security or rate-limit warning" while filling

- **The fill no longer stops on ChatGPT's own reply:** while waiting for an answer, the extension looked for security and rate-limit notices anywhere on the ChatGPT page, including the conversation. A reply or its reasoning that mentioned a form's "verify you are human" box or a "rate limit" stopped the fill with "HALT: Site security or rate-limit warning". The conversation is now left out of that check; ChatGPT's real limit messages are still caught.

## 0.71.1: Filling an application is faster

- **Short answers in seconds:** choices, yes/no, numbers and short facts go to ChatGPT in standard mode. Since 0.67 they used thinking mode, so every page of every form waited one to several minutes for answers read straight off your CV. Written answers (cover letters, "why us") keep thinking mode.
- **Less for ChatGPT to read:** each request carries the part of the page that holds the form, not the whole page. Menus, footers and other job listings ran to 30,000-200,000 characters on job sites and went with every request, on every page.
- **The job description on every page:** later pages of a company's form rarely repeat the job. The description from the first page, or the one read when the job was shortlisted, now goes with every page's request.
- **Fitting a word limit is quicker:** shortening an answer that is over the form's limit uses standard mode.

## 0.71.0: Apply stays in the job list, and Home leads with what needs you

- **Apply opens inside the job list:** "Apply now" no longer jumps to Home or starts typing. The form opens in a new tab, and that job's row opens in place on Jobs, with every other job still listed below. You choose: "Fill this application", "Skip it, see the next job" (closes the form tab, keeps the job under To decide and moves to the next one), or "Get a referral before applying" (starts the search and leaves the form open for later). Opening a job no longer needs your CV; only filling does.
- **Home leads with "Needs you":** the separate "Up next" list is gone. A referral agreed, a reply, an application queued, approvals and people who need you are one list, at the top, before the referral and search cards.
- **Each thing once:** approvals show once on Home. New jobs are reached by one line on the search card (the "Review all" button beside it did the same), and the bar at the bottom of the other tabs no longer repeats them.
- **Numbers that match:** a job waiting for your approval counts under "Needs you" on the tiles and on Jobs, so the tile and the list agree.
- **"Applications you sent":** the unnamed "Your applications" box above the greeting is now a folded section at the bottom of Home, with a line saying what it holds.
- **One name, plain words:** "Your turn" and "Needs approval" are now "Needs you" everywhere. People's filters read "Not contacted yet", "Waiting on them" and "Talking". Settings opens with "What you're looking for".
- **The job's page says things once:** no "Save · Not needed" step, no second row of referral steps, each person listed once (under "All people"), the heading says "Your referral" once someone agrees, and a person's answer shows only what was marked once it is set.
- **Buttons and reading:** Open profile, Skip and Delete are the same kind of button. Helper text is 13px, and small buttons and links answer a tap across 40px.
- **Settings save by themselves:** no "Save changes" button. Each change is saved when you leave the field. Roles and place are edited in the panel and kept in step with the dashboard.

## 0.70.2: New matches open on Jobs, and the reply check is in plain sight

- **"Best matches from your search" replaced on Home:** one line, "10 new matches to look at in Jobs · Best first: Zycus, Fykli, Ketto and 7 more", opens the list on Jobs.
- **"Who accepted? Who replied?" on Home, open:** it was folded inside "Your pipeline". It now stands on its own with what is waiting ("3 invitations waiting to be accepted · 2 messages waiting for a reply"), when it was last checked, and Check LinkedIn now.

## 0.70.1: Home is back as it was

- **Home layout restored to 0.69:** the job search card with its best matches, the queue, the pipeline and the latest activity are on Home again, where decisions are made. Everything else from 0.70.0 stays, including "Contact the top person at each", the docked progress bar, no default limits and one-pass ranking.

## 0.70.0: A shorter Home, no limits of its own, and every job ranked in one pass

- **Every job ranked in one ChatGPT call (`shared/jobsearch.ts` `RANK_ONE_PASS`, `background/network.ts`):** up to 48 jobs are read and ranked together, in thinking mode on every plan, with the job pages and your background in an attached `job-listings.txt`, the way an application page is sent. Batches of 16 used to judge each batch on its own, in up to three rounds.
- **"Contact the top person at each" (`background/network-messages.ts` `pickTopEach`):** when several jobs wait for your pick, one button contacts the person ranked first at each. The confirmation names every person, and only they are contacted.
- **Home keeps three things:** Up next, Needs you and the referral summary. The search card moved to Jobs (Home keeps one line about it), the queue and pipeline to People, and the live log to Activity. "Best matches" no longer repeats the jobs already under To decide. *(Reverted in 0.70.1.)*
- **The progress bar no longer covers the page:** it is docked flush above the tabs, the page keeps room for it, and it is hidden on the first-run setup screen.
- **No sending limits of its own:** invitations and messages have no daily or weekly cap by default; LinkedIn's own notice stops sending. A limit set in Settings still applies, and only then is a meter shown. The old default caps (30 or 15 a day, 80 a week, 20 messages a day) are cleared once.
- **"LinkedIn stopped responding" is handled for you:** a message whose send could not be confirmed is checked again by itself after two minutes. If the exact message is in the chat it counts as sent; it is never typed twice.
- **Dashboard:** one status line at the top, not two.
- **"Apply now" opens the job you picked (`shared/apply.ts` `sameApplication`):** two jobs on one job board (Naukri, Indeed) are told apart by their job ids, and "Apply on company site" is pressed as the way into the application, never read as its Submit.
- **Referral asks reach old chats:** a connection you last messaged 30 or more days ago gets the referral ask in that chat; a chat active in the last 30 days is still left to you.

## 0.69.0: version bump for the stores

- Same features as 0.68.0, published under a new version number.

## 0.68.0: You pick who to contact, the referral search is visible, and messages read like a person

- **You pick who to contact (`ui/journey-panel.ts`, `background/network-messages.ts` `pickReferrers`):** every finished referral search ends in a pick list grouped by recruiters and HR, the hiring team and others, with the strongest ticked. Nothing is sent until you press Contact.
- **The search is visible while it runs:** each LinkedIn search for a job is listed with what it found ("3 shown · 2 new · 1 already listed"), what could not be read and what is coming up. People found appear as they are found, and a finished search shows a short summary.
- **Searches like a person would (`shared/referral.ts` `referralPlan`):** four short searches per company (recruiters, a second page only when the first is full, the hiring team for the job's own kind of work, people you know and your school's alumni) instead of nine long ones. "Find better referrers" looks further at recruiters and senior managers, stays on the job and never jumps back to Home. The search you asked for runs before ChatGPT plans other companies.
- **LinkedIn's own page is shown, never guessed (`background/network-browser.ts`):** when a LinkedIn search page shows a notice (such as its search limit) or cannot be read, that search stops and the tab is kept as LinkedIn left it, with "Open the LinkedIn tab" on the job. No search is refused or held back in advance, and a search already run is run again when asked.
- **Who is asked:** recruiters and the hiring team go first; people who have only an offer (not yet joined) are never asked.
- **After you apply:** a clear "You applied" state, and the referral search for the job shown step by step.
- **Home stays short with many jobs:** one "Finding referrers" summary instead of a card per job: up to three searches waiting for your pick, one line for the searches running and one for the people being contacted, with links to the Jobs tab's new "Ready to pick" and "Finding referrers" filters. The full card is on the job's own screen.
- **Side panel:** "View job" on every job row; search, filter and sort on the Jobs tab; on a LinkedIn job page the job and the rest of Home are shown, not only the form card.
- **Outreach:** existing connections are messaged instead of parked under "Needs you"; messaging a connection works again; no waiting between invitations; acceptance checks wait until the queue is empty; connection notes name the role and one line of background, without "Totally fine if not".
- **Messages read like a person, not a CV.** Root cause (`shared/race.ts`): every ChatGPT message prompt shared rules that asked for "domain execution", "concrete impact" and "core-banking depth", plus a pasted meta-prompt about "what a top professional would do". Every note, follow-up and reply came back as a cover letter. The shared rules now describe a short, plain LinkedIn message with one purpose and one easy ask, with good and bad examples. Sender facts are limited to one plain fact, and never tools, numbers or awards unless asked.
- **Never agree on the person's behalf:** a reply never says yes to a duration, start date, location, relocation or stipend the data does not state; it leaves a bracketed gap to fill instead.
- **Built-in templates (`shared/referral.ts`, `shared/network.ts`, `shared/reply-copilot.ts`, `shared/hiring-outreach.ts`):** no pasted headline credentials, everyday job names instead of full posting titles, and plain asks. Old default templates saved in settings are replaced automatically.
- **Guards (`shared/outreach-validator.ts`, `shared/jobsearch.ts`):** a first message that uses CV words (stakeholders, workflows, pipelines, percentile, "50+") or runs past 450 characters is refused and redrafted; campaign templates over 600 characters or with that jargon are dropped.
- **Checked on ChatGPT, old prompt vs new:** first message 590 characters of Oracle detail became one plain line of 123 characters; the follow-up became "would you be open to referring me for the APM intern role? Totally fine if not."; a recruiter asking about background and a Bangalore start got a short answer with the location left for the person to confirm.

## 0.67.0: ChatGPT reads the whole application page and fills every field it can from the CV

- **ChatGPT was never asked on most real forms (`background/apply.ts`):** Greenhouse, Lever, Ashby and Workable carry an invisible reCAPTCHA on every application. The fill read that as a security gate and handed every field back to the person to type, without ever asking ChatGPT. A security check on the page now only stops submission (which was never automatic); the rest of the form is filled. Fills started by the person are no longer held back by the background allowance, and use thinking mode on every plan (the page falls back to the standard model where a plan has no thinking).
- **The whole page goes to ChatGPT as an attached file (`shared/attachment.ts`, `content/network-ai.ts`, `shared/apply.ts`):** `application-page.txt` holds the whole page as cleaned HTML (each field tagged with its id), every field with its options, the full job description and the full CV, uncut. It is attached through the composer's file input, so nothing is cut to fit the message box; the API transport reads it inline. Checked live in ChatGPT: a 200,000-character file was read in full.
- **Fill aggressively, never invent (`shared/apply.ts`):** the prompt now fills every field the CV or the page supports, including inferred answers (notice period, work authorisation, "how did you hear"), marked low confidence for review. Only passwords, security checks and one-time codes go back to the person; consent boxes are ticked and a typed signature gets the full name, both checked by the person before they submit. Diversity questions take their decline option by default.
- **Two bugs found by real runs:** a search-box answer given only as `{ query, expect }` failed validation and threw away ChatGPT's whole reply; it is now read as its value. A school box chose "Royal Melbourne Institute of Technology" for "Institute of Management Technology Ghaziabad" because a fallback took any suggestion containing the answer's first word; a longer suggestion is now taken only when every part of it is said in the answer or is a known state or country (`shared/normalize.ts`, `sameThingLonger`).
- **The CV is attached on Keka and other forms whose only resume box also auto-fills (`content/apply.ts`):** a box saying "This will auto-fill the fields below" was skipped as an optional autofill uploader, leaving the required resume empty. Such a box is now skipped only when the form has a separate resume field. A file box is no longer named after a hidden error message or another field's label, and the CV goes into one resume box per form. Checked live on a Keka application (nothing submitted).
- **Dates are written the way each form wants them (`shared/dates.ts`, `content/apply.ts`, `shared/apply.ts`):** Keka's date boxes are text boxes with a date picker and an example placeholder ("16 June 2014"); they were not read as dates, and a date typed in another shape was rejected, so they stayed empty. A text box is now a date when its label or placeholder says so, and the date is written like its example or stated format ("1 August 2023", "01/08/2023", "Aug 2023"); a box with no example uses the form's other date boxes. End dates locked until their start date is set are read and filled after it, and the picker is closed after typing. The prompt states today's date and stricter date rules: YYYY-MM-DD always, each date from the CV entry the field belongs to, a month alone is its 1st, no end date for an ongoing role, date of birth only from the person's details. Checked live on Keka: all five dates filled.
- **Labels:** a field is no longer named after a label that belongs to a different control, while a `for` pointing at an id that is not on the page (Keka) is still read as the field's own label.
- **Prompt review (`shared/apply.ts`):** the written-answer rules said salary, notice period and availability were "facts only, otherwise ask", contradicting the fill-every-field rule; both now say infer with low confidence. End dates written with a month only mean the month's last day; a course still running gets its expected end date (forms ask for it) while a job still running gets none; an incoming internship is never entered as experience; a single experience or education card gets the latest entry that has started.
- **Required diversity questions (`background/apply.ts`):** a required Gender question with no way to decline (Keka) was left blank, so the form could not be sent. It is now asked once in the side panel, and the person's own answer is reused on later forms; it is never guessed.
- **Outreach never stops because a few people in a row failed (`background/network.ts`):** three failures in a row paused outreach or held all sending for an hour, which stopped invitations LinkedIn would have accepted. Each person's failure now stays theirs (retried, then set aside), the rest carry on, and a failing pass waits 2, 4, 8 up to 15 minutes before trying again. A slow LinkedIn page no longer pauses everything; only a sign-out, a checkpoint or a different account do.
- **Messages to connections work again, and people already messaged are recognised (`content/network.ts` `openComposeFor`):** LinkedIn's message page (Dec 2026) names the recipient only by member id (/in/ACoA…), never by profile address, so every message page was refused with "the message composer did not open" and the person was finally skipped, including people you had already messaged. The recipient is now matched by the member id the profile's own Message link carried; links inside earlier messages (often your own) are ignored. An existing conversation is filed as "in conversation", with nothing typed. People skipped by this bug are queued again when outreach starts.
- **A profile whose buttons had not loaded is looked at again (`background/network.ts`):** it went straight to Needs you with an error, though Connect was usually there. It is now checked again 20 minutes later, and only asks you if LinkedIn still shows nothing.
- **Multi-page forms follow the person (`content/apply.ts` `watchSteps`, `background/apply.ts`):** pressing the site's own Next while Referral Scout waited left the panel on the old step, and its Next step button then pressed Next again on the new, empty step, skipping it. The page now tells the extension when its step changes (a new page, the site's Next, questions that appear), and the extension reads it and fills what is new, without moving on by itself, since the person may have gone back to fix something. The panel's button (now "Go to next step") first checks whether the page already moved on and fills that step instead of pressing Next twice. The panel says the site's own Next works as well.
- **Measured with a real ChatGPT (thinking mode, temporary chats) on live forms, via `eval/live-sites.mjs --dump/--plan` and `eval/ai-prompts.ts`:** see the release notes in the project thread for the per-site numbers. Not measured: Workday and iCIMS (need accounts), and the extension's own background run end to end in a loaded Chrome.

## 0.66.0: Autofill that holds up on real application pages, referrals for jobs from any job site, and a calmer side panel

- **Autofill engine rebuilt around how real sites behave (`content/interact.ts`, `content/apply.ts`, `background/apply.ts`):** clicks are full pointer and mouse sequences (Greenhouse's dropdowns open on mouseup and search on keyup); text goes in as trusted input with a native-setter fallback; every dropdown, typeahead and listbox goes through one engine that opens it, waits for the options to settle, chooses, verifies the shown value and closes the list. A dropdown that shows no options is opened once and read before ChatGPT is asked. Files are attached first and the form is re-read by field signature, because Ashby and Lever re-draw the form after a CV upload. A final pass re-reads every field and retries once. Ashby's Yes/No button rows, LinkedIn's unlabelled Month/Year selects and fields scrolled inside the Easy Apply window are now read; an open dropdown or cookie banner is never mistaken for the form, and "Autofill from resume" uploaders are skipped. Nothing is ever submitted.
- **Measured on live pages with `eval/live-sites.mjs` (fields filled of fields answered):** Greenhouse 69% → 100%, Lever 90% → 98%, Ashby 14% → 97%, Workable 20/21 → 21/21, LinkedIn Easy Apply (two jobs, every step, in a real signed-in Chrome, drafts discarded) 73% → 100%. Not measured after the change: SmartRecruiters (now shows a CAPTCHA, baseline 73%), Naukri apply (its Apply button can submit), Workday and iCIMS (need accounts).
- **Jobs from Naukri, Indeed and the other boards can be taken into Referrals (`shared/network.ts`, `background/network.ts`, `background/job-memory.ts`):** the shortlist accepted only numeric LinkedIn ids, so ticking a job from another board failed with "Not saved". Other boards' ids now carry the board's name, are never recorded as LinkedIn ids in job history (where a Naukri number could collide with a LinkedIn one), and go through the LinkedIn company lookup and the same people search. The Referrals card says "via Naukri".
- **Side panel (`ui/side-panel/floating-hud.ts`, `ui/sidepanel.ts`, `ui/network.css`):** the floating bar showed made-up percentages (72%, 82%) for things that were waiting on the person; it now shows how many things are waiting, and steps aside on the screen it points to. The job shortlist scrolls with the page instead of inside its own box.

## 0.65.0: A clearer setup, nothing on LinkedIn until it is done, and search across seven more job sites

- **Permissions and risks, rebuilt (`ui/workbench/screens/welcome.ts`, `app.css`):** the section was one long block mixing data facts, a legal risk, optional switches and access notes with no hierarchy. It is now four labelled parts: what stays on this computer, the one thing to accept (the LinkedIn automation risk, in its own box with a labelled checkbox), your optional choices, and what Referral Scout can reach. Once saved it folds to a one-line summary with "Review or change". Setup steps are marked Required or Optional and the header counts the required ones done.
- **Nothing on LinkedIn until setup is finished (`content/runtime.ts`, `content/setup-entry.ts`, `background/setup-status.ts`, `shared/setup-status.ts`):** the Remember, Ask for referrals, reply copilot, hiring-post and progress controls used to appear on LinkedIn before the person had accepted the risk those actions carry. Until the privacy step and a search goal are done, a LinkedIn page now gets one thing: a "Finish setup" tab on the right edge that lists the steps left and opens setup. Status is mirrored to `chrome.storage.local` so content scripts can read it, and the controls switch on in open tabs the moment setup completes, without a reload.
- **Search more job sites, with the person's own sign-in (`shared/job-sites.ts`, `background/job-sites.ts`, `connectors/job-sources/page-extractors.ts`, `ui/workbench/components/job-sites-panel.ts`):** Naukri, foundit, Indeed India, Instahyre, Wellfound, Cutshort and Glassdoor (beta) can be turned on in setup step 4 or in Settings. Referral Scout never sees or stores a password: the person signs in on the site in their own browser, and the extension only checks whether that browser is already signed in (no cookies at all, an open signed-in tab, or an account page that does not bounce to sign-in). Access is requested per site through Chrome's own prompt when it is turned on (`optional_host_permissions` plus the optional `cookies` permission) and handed back when it is turned off. Signed-in sites are searched in the background work window alongside LinkedIn, one tab at a time under the shared worker ceiling, and a "Try" button runs a one-page test search.
- **Merged and de-duplicated results (`shared/jobsearch.ts`, `background/network.ts`, `background/bridge.ts`):** results from every board go through `mergeFoundJob`, which matches on company, normalised title and city. The LinkedIn copy wins and the others are kept as "Also on Naukri, Indeed" links on the Jobs screen and in the side panel; non-LinkedIn rows show their source. Ranking reads non-LinkedIn job descriptions from the site's JSON-LD `JobPosting` first.
- **Why it was rebuilt rather than restored:** the earlier external search lives on the unmerged `v0.62.0-upgrade` branch (commit `4509750`). It searched public ATS APIs rather than signed-in boards, and the same commit removed large parts of the LinkedIn flow, so it was not merged; its de-duplication ideas carried over.
- **Verification:** 1,289 tests across 81 files, including readers tested against trimmed live captures of each site and the merge rules. Loaded unpacked in Chrome: the LinkedIn setup gate and the live switch-over, the consent flow, per-site permission prompts, signed-out detection, and live test searches returning listings from Naukri, Indeed India, foundit, Instahyre, Wellfound and Cutshort. Not verified: Glassdoor (it shows a bot check to automated browsers) and searches with a real signed-in account.

## 0.64.0: LinkedIn discovery runs on the connector architecture, and reads past page one

- **LinkedIn is now a registered source adapter, and the only search path (`background/network.ts`, `connectors/job-sources/index.ts`):** `findJobsStep` built its own `networkTab` + `networkCommand` pair while the adapter layer in `connectors/job-sources` sat fully written, tested, and called from nothing but its own test file — `registry()`, `searchAll()` and `linkedinAdapter()` had no production call sites at all, and production imported only four parser helpers from that module. Two implementations of one job is how they drift, and they had: the dormant adapter already knew how to paginate and report health, and the shipping product had neither. Discovery now goes `searchAll` → `registry` → `linkedinAdapter` → `collectLinkedinCards`, which is the single remaining place a LinkedIn result page is read. The per-tick cursor model is kept deliberately: the adapter is handed a one-term query per engine tick rather than looping every term, so a service worker that dies mid-search still resumes on the term it was on.
- **Searches read up to three result pages per title instead of one (`shared/jobsearch.ts`, `connectors/job-sources/index.ts`):** `jobRows(document)` was called once per term and the rest of LinkedIn's results were never seen; six terms at twenty-five cards was the entire discovery ceiling before `shortlist` cut it to one job per company. `jobsSearchUrl(term, location, page)` now offsets later pages by LinkedIn's own page size, and page 0 keeps the exact URL shape it has always had. Three stop conditions, because an exhausted offset is answered in more than one way: an empty page, a page identical to the one before it, and the caller's result limit. Bounded at five pages however it is configured, and settable per person through `settings.jobPages` (default 3).
- **Exhaustion is judged per term, not against everything found so far:** the first implementation of this shared one `seen` set across terms, which looked right and was badly wrong. Parallel titles overlap by design — "product intern" and "product operations intern" return many of the same listings — so a term whose first page was entirely jobs another term had already found looked exhausted and stopped. Almost every term would have stopped at page one and pagination would have bought nothing. Each term now has its own page-signature clock.
- **A failed page no longer discards the pages that succeeded:** a mid-pagination failure threw out of the adapter and `searchAll` reported zero cards, losing everything already read. A failure with nothing yet in hand still reaches the caller, which is how an account-level problem such as a verification demand still surfaces; once there are results, a failed page ends that term quietly and what was read is returned.
- **`searchAll` schedules by capability instead of `Promise.all` (`connectors/job-sources/contract.ts`):** every adapter was started at once regardless of what it needed. A tab is a renderer process, the ceiling is two or three depending on free memory, and the description-ranking pass already competes for them, so four tab adapters started together would have opened eight tabs and read none of them reliably. Adapters now declare `kind: 'fetch' | 'tab'`; fetch adapters run together, tab adapters queue behind a permit count the caller passes from the live worker ceiling. Runs come back in the order the adapters were given whatever order they finished in, each with a `tookMs` and a `RunOutcome` of `ok | skipped | error | timeout | cancelled` — because an empty `cards` array means two entirely different things, and reporting a broken adapter as "no jobs found" is how it stays broken for a month. Timeouts are distinguished from failures, a stopped search starts no further sources, and `onRun` reports each source as it settles so results can be shown while slower ones are still running.
- **The employer's requisition number is now the strongest identity signal (`shared/domain/job.ts`, `shared/domain/job-memory.ts`):** `Job.employerRequisitionId` is optional and additive, needs no database version change, and is carried through `toJob` from any source that publishes one. `dedupeKey` gains it as its top arm, scoped to the employer — requisition numbering is per-employer, and "REQ-1024" at two companies is two different jobs — above the board's own listing id, because every board carrying one vacancy invents its own listing id and quotes the same requisition.
- **Cross-source matching does not rest on employer names agreeing:** scoping a requisition by canonical employer name solves false merges and breaks the case the field exists for, since `canonicalCompany` strips "Pvt Ltd" but not "Software", so Greenhouse's "Razorpay Software Private Limited" and LinkedIn's "Razorpay" never meet. A second, name-free key matches on the requisition, the normalised role and the city together, and then requires the two employer names to be compatible by token containment. Three things must agree, the requisition must be at least three characters, and "acme" and "globex" are still refused. It reports `high` confidence rather than `exact`, because that is what the evidence is.
- **One shared schema.org `JobPosting` reader (`shared/domain/job-posting-ld.ts`):** `content/apply.ts` walked JSON-LD twice, in two places, re-implementing the same awkward parts (object-or-array root, `@graph` wrapper, `@type` that may itself be an array) and producing prompt text rather than fields. There is now one dependency-free reader returning a typed record — title, employer, description, locality, posting and expiry dates, employment type, structured salary, remote flag, and the `identifier` that carries the requisition — and both call sites use it. Google requires this markup for a job page to be eligible for its job-search results, so publishers emit it deliberately, which makes it the one extraction route that behaves the same on an employer careers page, an ATS posting and many boards without a parser per site. It invents nothing: an unparseable date stays undefined rather than becoming today.
- **No new sources ship in this release, by design.** Naukri, Internshala, Instahyre, Wellfound, Greenhouse, Lever and Ashby remain unimplemented and continue to report `not-implemented` honestly. This release is the foundation they need: a capability-aware orchestrator, centralised registration, observable per-source health, normalisation that preserves source identifiers and requisition numbers, isolated per-source failure, and cross-source deduplication operating on the canonical job model.
- **Verification:** 1,164 tests across 73 files, up from 1,090 across 70. New coverage for adapter registration and the single production path, fetch parallelism and tab-pool limits under one and two simultaneous searches, cancellation leaving nothing queued, timeout versus failure, multi-page extraction with repeated-page and empty-page detection, cross-page duplicates, tracking-URL variants, partial results after a page failure, the per-term exhaustion regression, the page ceiling, requisition identity including the over-merge refusals, storage compatibility for records written before the field existed, and the JSON-LD reader. Eight of those run the real engine tick and assert on the URLs the browser layer was asked to open, which is the only evidence that the adapter path is the one in use rather than an unused helper. `pnpm verify:runtime` passes in real Chromium with zero console errors. Typecheck, Prettier and the MV3 build gate are clean at 0.64.0.

## 0.63.0 (never cut from source; ships as part of 0.64.0): Discovery memory — a search no longer re-offers jobs you have already judged

- **Repeat exposure across searches (`background/network.ts`, `shared/domain/job-memory.ts`, `background/job-memory.ts`, `storage/database.ts`):** The only history a search consulted was `referralJobs`, the jobs the person _ticked_ — `findJobsStep` called `shortlist(search.found, [], s.referralJobs ?? [])` with `alreadyPursued` hardcoded empty. A job that was displayed and not ticked left no trace anywhere the search could read, so every later search offered it again; the `jobs` store accumulated correctly all along but nothing ever read it back. Suppression was keyed on _pursuit_ when the product needs it keyed on _presentation_. A new `seenJobs` store (DB v5) records one fact at one moment — the listing entered the list the person was asked to choose from — and `triageFound` consults it before the ranking pass, so page loads and ChatGPT calls are no longer spent reading descriptions of jobs about to be hidden.
- **Identity resolution reuses `dedupeKey` rather than inventing a second scheme (`shared/domain/job-memory.ts`):** Each listing gets an `identityKey` from the existing hierarchy (the board's own id, then the canonical URL) and a `groupKey` from the same function with those signals withheld, so the fingerprint arm answers. Nothing is keyed on LinkedIn ids: `source` is a field, and a Naukri or Greenhouse listing resolves through the identical path.
- **A fingerprint match alone never hides a job:** two genuine requisitions for one title at one employer in one city share a fingerprint whenever neither carries a description hash, so a fingerprint match only suppresses when both sides have a description hash and the hashes agree. Short of that the listing is classified `possible-duplicate`, kept in the results and badged — preserved, never silently discarded. Measured on a 12-pair labelled set: precision 1.0, recall 1.0, zero false suppressions.
- **Discovered is not presented (`shared/domain/job-memory.ts`):** a record retrieved by the background worker but dropped by ranking reports `new`, because a row in a store proves the worker saw a listing and never that the person did. Existing installations therefore start with an empty history: presentation cannot be reconstructed from records that carry no evidence of it, so the first search after upgrading re-offers what came before, once, rather than inventing a history that would hide jobs nobody was shown.
- **Reposts and updates are not fresh finds (`shared/domain/job-memory.ts`):** a new listing id for an opening already presented, with a matching description, carries the earlier history forward and increments `repostCount` instead of starting a second record; a description that changed since it was shown reports `updated`. Neither re-enters the new-opportunities list. No expiry is applied to presentation history at any point.
- **The person is told why the list is short (`ui/jobs.ts`, `shared/domain/job-memory.ts`):** "Found 18 matching opportunities. 12 were previously shown and have been excluded. 6 new opportunities are available." Where the shortlist's one-job-per-company rule makes the number on screen smaller than the number new to memory, the sentence says so rather than quoting a total the person can disprove by counting the cards. A search that finds only jobs already judged renders `allSeenPanel` instead of nothing at all, and the held-back listings are folded away beneath the list with the reason for each, so suppression can be audited rather than taken on trust. "Search again including jobs you have seen" re-runs the search with history included; it is opt-in per run and never becomes the default.
- **Crash and concurrency behaviour:** presentation is recorded only at the transition to `choosing`, never while scraping, so an interrupted search marks nothing as shown; writes are keyed by identity and replaying a `runId` is a no-op, so the retry that follows a service-worker death cannot double-count; the write happens after the list is published, because a crash in that window costs the person a second glance at one job rather than hiding a job they never saw. A history that cannot be read degrades to showing everything.
- **Verification:** 34 acceptance tests covering section 13's A–L matrix plus the correctness and performance measurements, 3 upgrade tests that build a real v4 database with records in it and open it with the new build, and `pnpm verify:runtime` — real Chromium, real IndexedDB, real DOM, the project's own bundled modules — covering the upgrade, three overlapping searches, a tracking-URL variant, survival across a reload and the rendered text. 1,090 tests pass; `shortlist` itself is unchanged and pinned by `tests/shortlist-history-baseline.test.ts`. Not covered: the LinkedIn scrape and the ChatGPT ranking pass, which need a signed-in profile.

## 0.62.0: Form perception beyond `<input>`, measured answers, per-field model routing

- **Controls that are not `<input>` (`content/apply.ts`, `shared/apply.ts`):** The scanner read `input, select, textarea, [contenteditable], [role="combobox"]` and walked past everything else, so a Google Forms multiple-choice question, a Typeform screen, a Workday dropdown and a date split across three `[role="spinbutton"]` boxes were not filled badly — they did not exist in the page model at all, and the step was reported complete with its questions unanswered. `scan()` now walks a widget registry (`[role=radio|checkbox|switch|listbox|combobox|spinbutton|slider|textbox]`) through `deepQueryAll`, so open Shadow DOM is included, and each widget class has its own write strategy that verifies through the page's own ARIA state rather than assuming a scripted click on a div landed.
- **Collapsed sections are opened before reading (`content/apply.ts`):** `expandSections()` presses `[aria-expanded="false"]` controls whose region holds form fields, once each, never a submit and never a dropdown. A collapsed accordion used to contribute zero fields.
- **Word limits are read and measured (`shared/limits.ts`, `shared/apply.ts`, `background/apply.ts`):** "Answer in a maximum of 250 words" is the common way a form states a limit and nothing read it: `maxWords`/`minWords` are now parsed from the label, help text, placeholder and the note beside the box. Answers are counted in code after generation; an answer over its limit is sent back once with the measured number ("it is 400 words and the limit is 250"), and only after that correction fails is it cut, flagged `overLimit`, and shown as such. `verifyPlan()` also catches banned phrases, placeholders such as `[Company]`, and a number in a written answer that appears in neither the cited evidence nor the applicant's background.
- **Per-field model routing (`shared/apply.ts` `routeFields`, `background/apply.ts`):** One page-level flag meant a single "describe your role" one-liner put a whole page of contact fields on an eight-minute thinking budget, while ten mechanical fields still made a full model call. Fields are now sorted into `local` / `fast` / `thinking` / `ask`; essays get their own request with reasoning time (`essayPrompt`), everything else one fast request, and a step whose fields all resolve from the person's own records makes no model call at all.
- **Thinking mode is reported honestly (`shared/apply.ts` `modeLine`, `background/network-ai.ts` `thinkingAvailable`):** The budget layer refuses thinking mode on plans that do not include it, and that refusal was applied _after_ the panel had been told "thinking · up to 2 min". The real mode is resolved first, and a downgrade now says so.
- **Addresses are records, and current is not permanent (`shared/address.ts`, `shared/apply.ts`, `background/profileStorage.ts`):** One free-text address meant line 1 received the street, area, city, state, PIN and country together, line 2 got nothing, and "Permanent address" was answered with where the person lives now. Addresses are parsed into `{line1, line2, locality, state, postalCode, country, poBox}`, held separately for current and permanent, and each form box takes only its own piece. `autocomplete` tokens (`address-line1`, `postal-code`, `address-level1`…) are read ahead of label text. Profile approval now mirrors address, postal code and country into the autofill store, which it never did.
- **Option matching knows what the value means (`shared/normalize.ts`):** "Uttar Pradesh" selects "UP", "India" selects "IN", "B.Tech" selects "Bachelor of Technology", diacritics fold — and "India" never selects "Indiana", because two values the alias tables both know and that are not the same answer are definitively different whatever their spelling shares.
- **A preview that types nothing (`background/apply.ts`, `ui/apply.ts`):** The review list audited writes that had already happened. "Preview first" works out every answer, outlines the fields it would fill, and types nothing; confirming re-runs the same step, reusing the saved ChatGPT answer, so agreeing costs no second request.
- **Undo survives advancing (`content/apply.ts`):** The undo buffer was emptied by every Next and every click, so a four-step application had no undo at all. It is kept per step now, capped at ten, and `undo('step')` puts back just the step on screen.
- **Non-English forms (`shared/fields.ts`, `content/apply.ts`):** Next and Submit are recognised in twelve more languages, weak labels ("OK", "Done") move a step on only when the page offers nothing clearer, and a confirmation page is recognised by its wording in those languages or structurally by its address plus the absence of any remaining field — a German or Japanese thank-you page used to leave the application unrecorded and the referral step unstarted.
- **Page text reaches the model as data (`validators/security.ts` `untrustedBlock`, `content/apply.ts`):** Job text and form markup go inside `<untrusted>` tags with a stated trust boundary, text hidden from the reader is dropped before anything is sent, and a line that tries to issue instructions is marked rather than deleted so it stays visible. `data()`/`cleanData()` had never been called anywhere despite the rule requiring them.
- **Keyboard shortcuts (`manifest.json`, `service-worker.ts`):** `Alt+Shift+R` opens Referral Scout and `Alt+Shift+F` fills the application in the current tab. There were none.
- **Usage counting is actually anonymous (`background/usage.ts`, `manifest.json`, `settings.ts`, `docs/privacy.md`):** The opt-in ping sent the person's LinkedIn display name and public handle under a setting labelled "anonymous", to a host the manifest never declared, and swallowed the failure. It now sends one random install id, asks for `referral-scout.vercel.app` at consent time, and reports the outcome.
- **Smaller fixes:** per-answer word/character counters in the review list and written answers shown in full (they were cut at 220 characters, so the answer could not be read); the choice pills announce as a radio group _and_ behave like one (roving `tabindex`, arrow keys); `operation()` retries once when an IndexedDB upgrade closes the handle mid-call instead of surfacing `InvalidStateError`; the LinkedIn reply watcher paces itself and releases its observers instead of holding a subtree observer on every shadow root for the tab's life; the panel clocks stop while the surface is hidden; the step signature includes section and field count so repeated entries are told apart; removed the dead `distillPageForAI`/`executeUidAction` page model and the duplicated ATS selector list.

## 0.61.0: Unified Campaign Queue, Autopilot Trust Gates, Receipts & Mission Screen

- **Unified Apply Queue & v7 Migration (`migration-v7.ts`, `network-messages.ts`, `ui/jobs.ts`, `service-worker.ts`):** Retired the legacy `NetworkState.applyQueue` manual queue and unified all job applications onto the restart-safe `applications` IDB store and campaign runner. Added idempotent `migrateV6ToV7()` to migrate legacy `applyQueue`, `apply-history`, and `ReferralJob.applied` records.
- **Wired All Campaign Rules (`campaign.ts`, `runner.ts`, `bridge.ts`, `workspace.ts`):** Wired `autoAdmit` (auto-queueing shortlisted jobs on sync/judgement), `referralTrigger` (`on-queue` / `on-submit` / `never`), `strategyOrder` (`parallel` / `referral-first` / `apply-first`), and two-way `judgeJob` sync between dashboard and side panel.
- **Autopilot Trust Gates, Consent Safety & Receipts (`shared/autopilot.ts`, `background/apply.ts`, `background/runner.ts`):**
  - Enforced `evaluateAutopilotGates()` in the runner: explicit risk opt-in, one-time Pre-flight Preview approval, unified daily cap (default 15, hard ceiling 25), active-hours window, randomized pacing gaps (45s–120s), failure-streak auto-pause (3 consecutive failures), and reliable-route filtering.
  - Stopped auto-ticking required terms/privacy checkboxes by default; added an explicit opt-in (`allowConsentAutoTick`).
  - Added per-submission `ApplicationReceipt` records (job, time, route, ATS, resume used, answers sent) viewable from the Pipeline screen.
- **Mission Screen & Error Recovery (`ui/workbench/screens/setup.ts`, `applications.ts`, `answers.ts`, `profile.ts`, `welcome.ts`, `ui/side-panel/campaign-card.ts`):** Upgraded Campaign setup into the Mission screen (`Discover only` / `Guided` / `Autopilot` modes, Pre-flight Preview, risk disclosure), added `aria-live` status updates, and replaced dead-end reload prompts with recoverable `Retry` actions.
- **ChatGPT Incognito (Temporary Chat) Mode (`chatgpt-mode.ts`, `background/network-ai.ts`, `content/network-ai.ts`, `welcome.ts`, `settings.ts`, `setup.ts`):** Added a ChatGPT mode setting defaulting to **Incognito (Temporary chat)** (`?temporary-chat=true` and live `button[aria-label="Temporary chat"]` toggle) so job searches, ranking, and drafts do not clutter the user's normal ChatGPT chat history, with a selector during onboarding and in Settings.
- **Cross-Surface Consistency & UX Review Fixes (`campaign.ts`, `overview.ts`, `jobs.ts`, `applications.ts`, `people.ts`, `profile.ts`, `settings.ts`, `progress-store.ts`, `targeting.ts`):**
  - Fixed Overview KPI & stage progress discrepancies (`found`, `qualified`, `Shortlisted jobs`, and `replies` across IDB + `NetworkState`).
  - Fixed Application queue empty state dead end to offer `Queue N shortlisted` directly when shortlisted jobs exist.
  - Replaced misleading `0/100` / `Fit 0` badges on unranked referral imports with `Unscored`, fixed `100%` progress pill inflation before queueing/submitting, and fixed curly-apostrophe matching (`Founder’s Office Associate`) so non-founders are not misclassified as Founders.
  - Reduced visual noise on People (clamped headlines, primary `Open profile ↗`, quiet `Never contact`), Profile (consistent `Verified` provenance on approved records), Overview header (`Overview` breadcrumb instead of repeating campaign title), and Settings (collapsed manual job boards).
- **Publishing & Store Readiness Hardening (`manifest.json`, `gmail.ts`, `service-worker.ts`, `content/apply.ts`, `network-messages.ts`, `workspace.ts`, `apply.ts`, `welcome.ts`, `profile.ts`, `guided-review.ts`, `check-build.mjs`, `install/*`):**
  - Removed the unused `power` permission from `manifest.json` and orphaned `chrome.power.releaseKeepAwake()` call; added explicit `action.default_icon` entries and guarded `chrome.storage.session.setAccessLevel`.
  - Enforced `trustedExtension` sender verification on `registerGmailMessages()` for `{ kind: 'gmail', ... }` requests.
  - Replaced JSON-LD HTML description `.innerHTML =` parsing in `src/content/apply.ts` with `DOMParser`.
  - Enabled offline CV upload, Guided Review, and external ATS application prep without requiring LinkedIn sign-in first so store reviewers and offline users can verify CV parsing end-to-end.
  - Synchronized `install/install-mac.sh`, `install/install-windows.ps1`, `README.md`, `SECURITY.md`, `docs/architecture.md`, `docs/development.md`, `docs/privacy.md`, `docs/store-submission-chrome-edge.md`, and `scripts/check-build.mjs` store-asset & installer checks to `0.61.0`.

## 0.60.0: Unified Side-Panel-First Architecture, Clickable Links, Companion Dashboard Rebuild & Diagnostics

- **Unified Data Bridge & Migration (`bridge.ts`, `migration-v6.ts`, `service-worker.ts`):** Extended `importJobs()` to sync `referralJobs` (including `applied` status) alongside `jobSearch.found`, added `ensureDefaultCampaignFromNetwork()` so the companion dashboard never shows false `"No campaign yet"` states when active data exists, and added idempotent `migrateV5ToV6()` on startup.
- **Dashboard Rebuild (`shell.ts`, `dom.ts`, `jobs.ts`, `people.ts`, `applications.ts`, `overview.ts`, `settings.ts`, `activity.ts`):**
  - Streamlined navigation from 11 destinations to 7 (`Overview`, `Jobs`, `People`, `Pipeline`, `Needs you`, `Profile & Answers`, `Settings & Help`) while preserving legacy route compatibility.
  - Added validated `<a href target="_blank" rel="noopener noreferrer">` links (`externalLink`) and 1-click `Copy` buttons (`copyLinkButton`) across Jobs, People, Applications, and Overview.
  - Added pagination (`paginateControls`, 50/page) for 1,000+ row performance, job sorting (`Fit`, `Newest`, `Company`), CSV export, recoverable `errorStateWithRetry` views, and a non-PII `Copy diagnostics` button in Settings.
- **Side Panel Power & Polling Hygiene (`ui/sidepanel.ts`, `ui/apply.ts`):** Paused background polling timers while the side panel is hidden (`document.visibilityState === 'hidden'`) and refreshed immediately on return.

## 0.59.0: Persistent Discovery Run Summary, 5-Step Arc & Integrated Apply Workflow

- **Persistent Run Summary (`run-summary.ts`, `live.ts`, `network.ts`, `sidepanel.ts`):** Replaced the volatile in-memory `ui.done` card with a persisted `NetworkState.lastRun` summary that survives panel closes and MV3 service-worker restarts, displays the full 5-step arc (`Discover -> Shortlist -> Referrers -> Reach out -> Apply`), highlights top matches with "Why this job" explanations, provides concrete recovery tips on empty/error runs, and collapses cleanly into a re-entry chip on dismissal.
- **First-Class Apply Action & Unified Status (`apply-status.ts`, `jobs.ts`, `apply.ts`, `pipeline.ts`):** Added `Apply with Referral Scout` and batch-safe `Queue` controls directly on every job card, added `startForJob` tab-launch & autofill handoff, unified `ReferralJob.applied`, `apply-history`, and active `ApplySession` into one status resolver (`resolveJobApplyStatus`), and added a user-overridable strategy order selector (`referral-first` default).
- **Friction & Migration Improvements (`migration-v5.ts`, `ui/apply.ts`):** Replaced permanent `rs-apply-setup-skipped` lock-out with a 7-day snooze and CV/profile smart defaults, and added non-destructive `migrateV4ToV5` backfill on startup.

## 0.58.2: End-to-End UX, Guided AI Review, 6-Stage HUD, 3-Tier Answer Bank & Store Release Readiness

- **3-Tier Student-Friendly Answer Bank (`answers.ts`, `facts.ts`, `profileStorage.ts`):** Replaced upfront corporate interrogation walls with Tier 1 Core Essentials (`1`-click pill presets & auto-save), Tier 2 adapted Role/Compensation preferences, `Student / Fresher Mode` smart-defaults, full CV/education hydration into Answer Bank facts, and a collapsible Tier 3 accordion showing `Auto-learned` ATS application answers.
- **Upgraded Guided CV Review & 6-Stage Macro HUD (`guided-review.ts`, `progress-store.ts`, `floating-hud.ts`):** Added conflict-free fast-path & `"Looks Good — Save All"` confirmation, progressive role/missing-info disclosure, cross-tab Live Bridge recovery, Answer Bank quick-fill sync back into `CandidateProfile`, and `resolveMacroJourney()` to advance users cleanly from setup through job discovery and queue/referrals.
- **Company Ranking, Pin Priority & Self-Healing Queue (`allocator.ts`, `referrals.ts`, `jobs.ts`, `people.ts`, `runner.ts`, `campaign.ts`):** Replaced hardcoded `70` contact opportunity fit with canonical company-matched job scores, added `rankCompanies()` explanations + 1-click `Pin company` boosts, fixed `uncertain -> queued` `"It did not"` transition, resolved stale `submission-uncertain` inbox entries on confirm/reconcile, and added `staleNeedsYou()` self-healing.
- **Release & Store Compliance Hardening:** Synchronized installers, added version parity / zero source-map / CSP / asset checks to `scripts/check-build.mjs`, added SHA-256 package output to `scripts/package-extension.mjs`, and finalized store-ready documentation (`docs/privacy.md`, `SECURITY.md`, `README.md`, `docs/store-submission-chrome-edge.md`).

## 0.58.1: Cross-Context Progress HUD, Onboarding Launchpad & Profile Approval Durability

- Fixed React/Workbench form-restoration snapshot overwrite bug so approved ChatGPT identity values persist durably across IndexedDB, Answer Bank `facts`, legacy `ApplyProfile`, and `chrome.storage.local` snapshots.
- Added persistent cross-context `<FloatingProgressHUD />` across Workbench tabs, Side Panel, and Closed-Shadow-DOM host page overlays plus 3-Step Overview Launchpad and live LinkedIn handoff bridge.

## 0.58.0: ChatGPT-Mediated CV + LinkedIn Profile Reconciliation & V3 Schema Normalizer

- Introduced defensive V3/legacy ChatGPT profile reconciliation (`normalizeChatGptProfile.ts`) keeping raw LinkedIn/CV captures read-only until explicit user approval.

## 0.57.0: Campaign Architecture, Workbench Overhaul & Answer Bank Scope Safety

- Launched Workbench multi-screen workspace (`Overview`, `Jobs`, `Applications`, `Needs you`, `Referrals`, `People`, `Answer Bank`, `Profile`, `Setup`, `Activity`, `Settings`) with lease-backed background runner and semantic scoping.

## 0.56.3: progress you can follow, actions that cannot double-fire, and honest partial saves

- LinkedIn profile import now reports its actual background milestones to the dashboard: opening the profile, checking the signed-in identity, reading profile details, and saving locally.
- Import success is only shown after the response contains a verified LinkedIn profile and capture timestamp. If the profile record saves but the Candidate profile view cannot refresh, the dashboard says so and gives the recovery step.
- Asynchronous buttons now change their label, show a spinner, expose `aria-busy`, and prevent duplicate mutating actions while work is in flight. Navigation remains available during long actions.
- CV uploads use the same visible action feedback and duplicate-action guard from both Get started and Candidate profile.
- Campaign creation/update no longer hides a partially completed save behind a generic failure. The campaign remains available and the dashboard lists which secondary preference/rules sync needs attention.
- Candidate Profile and Settings show when the LinkedIn profile was last captured, and clarify that a saved profile record is not proof of a currently active LinkedIn session.
- The first-run hero is shorter so the actionable setup cards appear sooner on typical laptop viewports.

All versions below were built on 11 November 2026 on the `cleanup/linkedin-only` branch.
What is and is not proven on the live site is recorded in `docs/live-verification.md`.

## 0.56.2: entries marked "Fields to fix" are opened and completed; optional uploads are not asked

- Oracle's application (and others like it) imports your CV into closed cards: one per degree and job, each marked "Fields to fix: 3" in red. Their fields are hidden until a card is opened, so nothing could fill them. Now:
  - ChatGPT sees the cards as buttons and names the ones that need attention.
  - The extension opens them one at a time and fills the fields that appear.
  - When an entry is open with its own Save or Done button, ChatGPT's choice of that button wins over the page's Next, so the entry is saved rather than abandoned.
  - Up to ten entries per application; each card is opened once; remove (×) buttons are never pressed.
- An optional upload other than the CV (a cover letter on Oracle's first step) is left out instead of becoming a question that stops the run.
- Home address, state and PIN / postal code are now saved details (Settings). An address or PIN code you type into the panel once is saved there and filled on later applications.

## 0.56.1: a job page is applied to, not reported as "nothing to fill"

- On Indeed's results page, Fill read the search bar ("What", "Where") as the application. It found those fields already filled and stopped with "Nothing needed filling here". Two fixes:
  - A job board's search bar is never read as a form.
  - Whenever a page has nothing to fill and no Next or Submit button the rules recognise, ChatGPT reads the page and its buttons and picks what to press. On a job page that is its Apply button. It then follows the application (a new tab included) and fills it.
- "Apply with Indeed" on Indeed, like any "Apply with" button on that site itself, is the site's own Apply button and may be pressed. "Apply with LinkedIn" (or another site) on a company's page is still never offered, since it hands the application and its sign-in to someone else.
- On a page with many buttons (thirty job cards, each with Save and Not interested), the buttons that move an application on come first. A label repeated on every card is sent at most twice, so the job's Apply button is never crowded out.

## 0.56.0: ChatGPT moves the application on, and an optional hands-free submit

- **Any job page, not only known buttons:** when a page shows no form the rules recognise (a job page whose button says "I'm interested", an "apply manually or import your CV" chooser, a pop-up over the form), the page's own buttons and links are sent to ChatGPT with the page text. It answers without thinking mode, so this takes seconds. It says what the page is (job, form, review, sign-in, confirmation, or unrelated) and names the one button to press. At most five such pages per application, so it cannot wander.
- **Unusual Next buttons:** on a form step where no Next or Continue button is recognised, ChatGPT's choice (for example "Save and continue") is used to move on.
- **What is never pressed:** only buttons from the last read of the page, checked again at the moment of pressing. Sign-in, register, "apply with" another site, save, share, job alerts and cookie settings are refused whatever ChatGPT picks. A button that sends the application is refused unless hands-free mode is on and every check passed. Links to other sites are not followed.
- **Sign-in is always yours:** a login or account page (found by the rules, or by ChatGPT reading the page) stops and waits for you. Filling carries on by itself once the form shows. Passwords are never typed.
- **Hands-free submit (Settings → "When every step is filled", off by default):** Referral Scout presses Submit only when:
  - nothing failed to fill;
  - no question is waiting for you;
  - no required signature, declaration or other personal field is left;
  - there is no security check;
  - fewer than 25 applications were sent today.

  It ticks required "I agree to the terms / privacy policy" boxes, and only in this mode. It presses Submit once per application, then confirms from the site's own message or by ChatGPT reading the page that follows. If neither confirms, it says so and offers "I've sent it". A site that rejects the submission (fields marked in red) stops it for you to fix.

- **Custom dropdowns (Greenhouse, Lever and similar):** these open on a press of their outer box, not the input. The extension now presses that box, types the answer (then a shorter search if nothing lists), and chooses the matching option. It falls back to Enter on the highlighted option. It checks that the choice shows in the box.
- Content script version 11: an open tab picks up the new script on the next Fill.

## 0.55.2: lists filled in one quick answer, and ChatGPT replies no longer "lost"

- **Faster lists:** ChatGPT now returns each list entry with its details (title, organisation, dates, type, what you did, tools) in its first answer, without thinking mode. The extension presses "Add" for the missing entries and types those details straight in, with no second ChatGPT question. Entries of a list never switch thinking mode on.
- **Answers no longer lost:** ChatGPT redraws the conversation when a new chat moves to its own address (and when a thinking answer is replaced by the final one), so the sent message briefly disappears. The extension stopped there with "its answer could not be read back" although ChatGPT had answered. It now waits up to 20 seconds for the message to reappear, 60 seconds to confirm the send, and up to 10 minutes for a long answer.

## 0.55.1: lists are completed, not described

- On a step with only "Add a course" (MailerMen's empty Education step) ChatGPT replied that nothing needed filling. The prompt sent no page text for such a step (its title and instructions were dropped with the site header), framed the work as "go through every field" (there were none), and left lists to a cautious rule. Now:
  - the step's own title, instructions and markup are sent ("Degrees, diplomas and schooling, highest first");
  - the prompt says to complete the step, handles lists first, and says what each list holds whatever its button is called (a degree is a course);
  - ChatGPT must name the matching items from your background for each list; the extension adds the missing entries and fills them, instead of trusting a bare number;
  - when a list is left empty the panel says which list and why, never "Nothing needed filling here".

## 0.55.0: lists on a form (add a role, add education) are filled too

- Profile and application forms often start with an empty list and only an "Add a role" (or "Add education", "Add a project") button. Before, Referral Scout found no fields and stopped ("No form fields were found"), or moved past the step. Now these buttons are given to ChatGPT with your background; it says how many entries your CV supports, Referral Scout presses the button that many times, and the new entries are filled in the next pass, each from a different job (most recent first).
- Only "add an entry" buttons are ever pressed this way, checked again at the moment of pressing; never Save, Submit, Remove or Delete. Each list is extended once per step, at most six entries, so it cannot loop.
- Each entry's fields are named ("Experience › Role 1"), so answers go to the right entry.
- Month boxes get YYYY-MM; tag boxes ("Type one and press Enter", or with their own Add button) get one item at a time.
- A newsletter form or security check in the page footer is no longer mistaken for the application.

## 0.54.2: no false "Open ChatGPT in the signed-in account"

- ChatGPT tasks could stop with "Open ChatGPT in the signed-in account before proceeding" while ChatGPT was signed in. A finished task's tab is emptied (about:blank) and reused when it is the work window's last tab; a later task still pointed at it, and its blank address was read as "not on ChatGPT". A task now only uses its old tab if that tab still shows ChatGPT, and otherwise opens ChatGPT again.
- A tab that is still loading ChatGPT is waited for (its destination is checked, not its old address). Only a real sign-in page says you are signed out, with a plain message.

## 0.54.1: Delete everything works again

- "Delete everything" (and Pause) failed with "Value must be at least 0" once the background LinkedIn tab had been closed: the stored "no tab" marker (-1) was passed to Chrome, which rejects it before anything else happens. It is now skipped.

## 0.54.0: the panel leads you to your next step

- **Choosing companies happens on Home.** When the job search finishes, the company list appears on Home right under the status, with the button at the end of the list. Before, a "Choose companies" button had to be noticed and pressed first.
- **It takes you there.** The moment it becomes your turn (companies to choose, a question about a company), the panel switches to Home, scrolls to it and says so, including when you open the panel after the search finished.
- **The toolbar icon shows a count** while something waits for you (companies to choose, messages to approve, people needing attention, a question, reminders), so you notice it with the panel closed. Its tooltip says how many.
- **"Your turn" is a button:** pressing it scrolls to what needs you.
- **"Needs you" sits right under the status**, above the progress details.
- **No more "Paused" when you paused nothing:** with people lined up and reaching out off, the status reads "Ready to reach out" and its main button starts it; otherwise "All caught up".
- **People opens on "Needs you"** when someone needs you, until you pick a filter yourself.
- New messages awaiting approval are announced.

## 0.53.0: nothing you saved disappears on its own

- **Jobs are no longer dropped.** The job list kept only the newest 100 jobs; with applications starting a referral search each, older jobs (and their people's progress) vanished after a few days. Every job is now kept until you remove it.
- **Your changes to a person are no longer overwritten.** Outreach worked on a copy of a contact (while reading the profile or drafting) and saved the whole copy back, erasing anything you changed meanwhile, such as "Will refer me", an edited draft or an approval. Only the fields outreach changed are saved now.
- **Longer history:** the activity log keeps 500 entries (100 shown, was 60 kept and 30 shown), applications 5,000 (was 200), remembered jobs and people 5,000 (was 500).
- **The browser will not clear the extension's data to free space** (`unlimitedStorage`).
- **Old ChatGPT tasks are tidied:** finished tasks older than 14 days are removed (each kept the full prompt with your profile and CV); running tasks and the newest dossier stay.

## 0.52.0: application filling made dependable on real company sites

- **Privacy:** on an ordinary website the panel shows one quiet "Is this page a job application?" line and reads nothing on the page until you press it, even with all job sites allowed. Before, it read every page you visited while the panel was open.
- **No lost progress:** every change to a tab's application record goes through one queue, so a late ChatGPT progress note can no longer overwrite the filled answers.
- **Saved details go only where they belong:** questions about someone else (referrer, manager, reference) never get your email, phone or LinkedIn; your city only goes into "current city", not preferred, job or college location; a Yes / No is answered by ChatGPT from your details rather than forced from saved text.
- **Only short facts are remembered:** an answer tied to one company or place ("Why Acme?", "our Pune office") is used for that application only; long saved answers are no longer reused.
- **A field counts as filled only if the site kept it:** values are read back after the site's own scripts react (a mask's reformat is accepted), a dropdown needs a chosen option, and an upload is checked for the site's own error.
- **New questions revealed by an answer are filled** on the same step (up to two extra passes) before Next is pressed.
- **Hidden trap fields are skipped**, and fields are filled at a person's pace (longer before uploads and long answers).
- **Records are cleared when the browser starts**, so an old record can't attach itself to an unrelated tab; closing the company's tab updates the LinkedIn card.
- **Slow sites:** up to 25 seconds for the next step, stopping early only when the site shows errors.
- **Sent applications:** more confirmation wordings are recognised, and the final card has "I've sent it" for the rest.
- **Redirect links:** permission is asked on the company's real site, not on a tracking domain.
- **Forms:** number fields get a number ("2+ years" becomes 2), minimum lengths are checked, segmented and read-only date boxes are filled, the CV is attached where the field appears only after "Attach" or through a drag-and-drop area, and a phone number goes into a site's country-code picker plus the number box without the code twice.
- **New tabs:** a form that opens in another tab is followed there.
- **Submit stays yours:** outside LinkedIn's Easy Apply, a page that looks like a final review is never moved on from, even if its button says "Continue".

## 0.15.3

- Remember button was invisible in browsers with an ad blocker. Blockers such as Stands AdBlocker hide any `div` placed directly under `<html>` that has an inline `z-index` (rule `head ~ div[style*="z-index"]`). The button is now its own element in `<body>`, with no inline style, positioned from a stylesheet inside its shadow root.
- If something still hides it, it is moved once and the page console says so.
- The button is built with DOM calls only. LinkedIn enforces Trusted Types, which blocks `innerHTML` and stopped the original version from ever creating the button.

## 0.15.2

- Remember button: now shown on every LinkedIn profile and job page (except your own profile), even when LinkedIn's layout can't be read. Before, it stayed hidden unless the top card was recognised exactly.
- Click it, write a note (for example the role that is open at their company), press Save. The note box is part of the button, not a second step.
- A failed save now says so ("Refresh this LinkedIn tab and try again") instead of doing nothing.
- Typing a note no longer triggers LinkedIn keyboard shortcuts. A top card left over from the previous profile is ignored when LinkedIn changes page without reloading.
- Not yet confirmed on the live site; see `docs/live-verification.md`.

## 0.42.0: approve while paused, see which job a person is for, and search people

- **The Approve button now shows even when outreach is paused or not started.** Before, a paused run (for example after a few failed sends) replaced it with “Press Start outreach to approve”, so there was no way to approve — approving now resumes outreach and sends.
- **Each person card shows which job the referral is for** (“Referral for: <role> · <company>”), not just their headline.
- **The People tab has a search box** — filter by name, role, or company.
- The direct-message window detection waits longer (18s) for a slow overlay or full-page thread before giving up.

## 0.41.11: “draft a reply with ChatGPT” no longer fails on a differently-shaped answer

- Drafting a reply failed with a validation error (“expected string, received undefined”) whenever ChatGPT returned the text under a different key than “reply”, or as plain prose instead of JSON. It now accepts the reply under any common key (reply/text/message/…) or as a bare string, and truncates an over-long reply instead of erroring.

## 0.41.10: message a connection even when LinkedIn opens the full-page thread

- On some profiles the “Message” control is a link that navigates to the full messaging page (/messaging/thread/…) instead of opening an overlay bubble — so direct messages failed with “The message window for this person did not open”. The extension now also recognises and sends in the full-page thread, but only after confirming the open thread is the right recipient (name match plus LinkedIn’s encoded member id), so a message can never land in the wrong thread. Overlay sending is unchanged.

## 0.41.9: the “ask who you know?” card now names the people

- The “You already know N people at <company>” decision under “Needs you” now lists who they are (e.g. “— Radhakanth Kodukula, Vinay Krishna Gupta”), so you can see exactly who you’d be asking before choosing “Only them” or “Look wider”.

## 0.41.8: fixed a false “only lets you follow” on profiles where Connect is under More

- Some profiles (3rd-degree, and others) show Message + More as the top buttons and keep **Connect inside the More menu**, while a hidden “Follow <name>” control also exists. The relationship check opened More but read its items once, immediately — and the menu’s Connect paints a beat later — so it missed Connect and wrongly reported “LinkedIn only lets you follow…”. It now waits for the menu item to render before deciding, and the Connect-click and Follow paths wait the same way. A genuine follow-only profile (Follow, and no Connect anywhere) is still detected correctly.

## 0.41.7: the live tracker stops pretending to work while it is waiting on you

- A company that is paused on your “ask who you know, or also find stronger referrers?” decision used to show the same spinning marker as a company that is actively being searched — so several blocked companies looked like they were endlessly working. They now show a clear amber “your turn” marker (no spinner), the row is tappable to jump straight to the decision under “Needs you”, and when every open company is blocked on you the tracker’s heading reads “Waiting for your answer” instead of “Finding who can refer you”. The decision buttons already live under “Needs you” on the home page.

## 0.41.6: job list respects internship vs full-time

- **The shortlist now filters by employment type.** If you are after an internship (either set explicitly, or because your role text says “internship”), full-time and permanent roles that LinkedIn mixes into the results — “Product Manager”, “Senior Product Manager”, “Associate Product Manager” and the like — are now removed, and the reverse for a full-time search. This is enforced in code from the job title (LinkedIn names internships in the title), so it holds even when ChatGPT is off, and it is not limited by the “never remove more than half” guard. The ChatGPT review prompt was also fixed: it used to say a full-time role was “fine to keep” for an internship seeker.

## 0.41.5: messaging an existing connection always waits for your approval

- A direct message to someone you are **already connected to** is now always held as an editable draft that you approve before it sends, regardless of your follow-up setting. Before, it followed `followupMode`, so turning follow-ups to automatic would also have auto-sent messages to existing connections — higher-stakes than a note or a post-acceptance follow-up. The message itself is the role-matched template (openings for recruiters, a light ask for leaders/founders), which you can edit before approving.

## 0.41.4: connection notes no longer flatten the role-matched ask

- **Fixed: with ChatGPT personalisation on, a recruiter or HR contact got a vague “I’d love to connect and learn about your work/experience” note** — the opposite of what to say to someone who hires. The invitation prompt was instructing the model to rewrite the note into “learn about the recipient’s work” and forbidding any mention of openings, which overrode the role-aware ask the template had already built. The prompt now preserves the base note’s closing ask (openings for people who hire; a light interest in the team or what they are building for leaders and founders) and only lets the model fit a word or two to the recipient. Template mode was already correct; this aligns the ChatGPT path with it.

## 0.41.1: first message to a connection wrongly reported as "window did not open"

- **Fixed: messaging a 1st-degree connection for the first time often failed with "The message window for this person did not open, so the message was NOT sent."** Clicking Message on a profile with no prior thread opens LinkedIn's **"New message" compose overlay**, whose header reads "New message" rather than the person's name. The extension only recognised a chat window by the name in its header (or a profile link that a fresh overlay may not have rendered yet), so it could not tell the open overlay was the right one and timed out. It now also matches the recipient by the name LinkedIn puts in the compose overlay's recipient pill, the avatar's alt text, and the profile link's aria-label — confirmed against the live site (14 November 2026).

## 0.41.0: connection requests sent to profiles that load their buttons late

- **Fixed the real cause of people landing in "Needs you" with "could not determine connection controls".** LinkedIn renders a profile's Connect / Follow buttons a moment AFTER the page reports finished loading, so the extension often judged the profile before the Connect button existed and gave up. It now waits (up to 8 s) for the action bar — a Connect, Pending or Follow control, or a 1st-degree badge — before deciding, so these people now get a proper connection request.
- **"Follow-only" profiles are handled honestly.** A creator / follow-first profile that genuinely offers only Follow (no Connect anywhere, even under More) is now labelled as such with a one-click **Follow** button, instead of a vague error with a pointless "Try again".
- A true read failure now says "Could not read LinkedIn's buttons — the page may not have finished loading" and keeps "Try again".
- **Fixed: a message that was sent could land in "Needs you".** The send was confirmed only by matching the exact message text, which LinkedIn sometimes re-renders, so a delivered message timed out as "Critical selector/state did not become ready." It now confirms tolerantly — a new bubble, the text echoed, or the composer clearing all count as sent.
- **Email-required connections now go to "Needs you" with a clear reason.** Some profiles make LinkedIn ask for the person's email before connecting, which can't be automated; these are surfaced with "LinkedIn is asking for their email to confirm the connection" and an Open-on-LinkedIn button, instead of being silently skipped or retried forever.

## 0.40.0: usage consent gate

- A one-time consent screen is shown before anything else. You cannot read your profile or use the extension until you accept. It states plainly what is recorded: your LinkedIn profile handle, once, and nothing else. An expandable "What exactly is recorded?" gives the detail; nothing is hidden in fine print.
- After you accept and read your profile, your handle is sent once to the usage endpoint (`src/background/usage.ts`). Until that endpoint is configured nothing is sent. The dashboard that shows the counts, its Cloudflare Worker endpoint and the Pages action live on the separate `usage-dashboard` branch.

## 0.39.0: the seven workflow gaps from the user audit

1. **Home is short.** It shows what is happening (status and live tracker), the queue switch, and what needs you. Your pipeline (with the LinkedIn check), the suggestions and the latest activity are folded into three lines you can open.
2. **A "done" moment.** When the last company has been searched, Home comes forward with "Search finished: N people are lined up at M companies", and buttons to see them or start reaching out.
3. **A way forward under "Needs you".** Each person there has "Open on LinkedIn" and "Try again", which puts them back in the queue at the step they had reached.
4. **Preview what will be sent.** Every company card shows the exact connection note, message to people you know and follow-up, filled in for a sample person.
5. **Settings are never locked.** They can be changed and saved while reaching out is on. This also fixes "Find more jobs" failing with "Pause outreach before editing settings" while reaching out was on.
6. **Undo.** "Stop asking here" and "Skip all" can be taken back for ten minutes from a bar on Home. Anyone contacted in the meantime is left alone.
7. **Choosing companies is one job.** While you choose, the list comes first with its confirm button always in view, and everything already in progress is folded underneath.

## 0.38.0: people you already talk to, job duplicates, visible filters

- **Fixed: someone you already have a conversation with ended up under "Needs you"** with "Critical selector/state did not become ready". Two causes. The chat window of an existing conversation shows only LinkedIn's encoded id, so the extension did not recognise the window it had just opened; it is now also recognised by the name in its header, or as the one window that opened. And an existing conversation is no longer an error: the person is filed as "You already have a conversation with them, so nothing was sent", nothing is typed, and it does not count against the daily limit.
- When a message window really does not open, the person is retried and then skipped with "was NOT sent", not left under "Needs you" with a doubt about whether it went out.
- **The same opening is never taken on twice**, including a repost of the same title at the same company under a new address. A different job at a company you already pursued is now offered (before, the whole company was hidden).
- **People filters wrap onto more lines**, so "Needs you" and the others are always visible. Before, the row scrolled sideways with no scrollbar.

## 0.37.2: checks wait their turn; no "Resume" on a panel that never started

- **The automatic check for acceptances and replies no longer runs in the middle of other work.** It runs about every 2 hours only when no job search is running, no company is being searched and nobody is waiting to be contacted, or straight away when you press **Check LinkedIn now**. It also runs when reaching out is switched off, as long as you are not paused.
- **Fixed: a "Resume" button on first load.** Installing or reloading the extension used to mark it as paused with "Ready when you are… press Start". Nothing is paused on install or update now, and a panel left in that state is cleared once.

## 0.37.1: marking a reply clears "Needs you"; the conversation card stays on the page

- **Fixed: someone under "Needs you" stayed there after you pressed "They replied".** Marking what happened (replied, will refer, cannot help) now moves the person to Introduced with "You are in conversation with them", and nothing automatic is sent to them any more.
- **Conversations you carried on yourself are recognised.** When you open a conversation where they answered or you wrote something beyond the invitation note, the same happens by itself: no automatic follow-up on top of your own messages, and no "Needs you". The invitation note on its own does not count, so the planned follow-up still goes out.
- The same applies when the LinkedIn check finds a reply.
- **The card in LinkedIn messaging is put back if LinkedIn removes it** while rebuilding the page, which is the likely reason it did not appear. The page console now says "[Referral Scout] Watching LinkedIn conversations on this tab" when it is running.

## 0.37.0: "Needs you" stays current

- **Old invitations no longer sit there for ever.** The LinkedIn check now also reads your sent invitations. Anyone still marked "invited" who is neither a connection nor on that list any more (withdrawn or declined) is closed, so they stop counting as waiting or as "unanswered for over 3 weeks". Nothing is concluded unless the whole list was read, and invitations sent in the last 15 minutes are left alone. The sent-invitations page was checked live on 12 November 2026 (ten per page with a "Load more" button, profile addresses shown).
- **People needing attention can be cleared in one press** ("Skip all N" next to "Show"). Someone who needed attention but has since accepted moves to Accepted at the next check.
- A company you already answered, or one that was closed, no longer keeps asking "ask only them, or look wider?".

## 0.36.0: your people are recognised in LinkedIn messages; reaching out has its own switch

- **A card in the conversation.** When you open a conversation with someone the extension invited or messaged, a card at the bottom left says "<Name> is on your Referral Scout list", which job you reached out about (with a link to it), and what has happened (invited, accepted, messaged, replied). It holds the **Draft a reply with ChatGPT** button and can be made small. Nobody else gets a card.
- **Recognised exactly, not by name.** A profile address ends in a name that is unique to the person (`abhishek-purushottam-54128535a`); that address is already the key for every person in the extension. LinkedIn messaging does not show it: it shows its own encoded id. The extension now learns that id for each connection from the connections page (every row there has both), during the regular check and "Check LinkedIn now", so conversations are matched exactly. Until the first check a conversation is matched by name, only when one contacted person has that name.
- Chat windows that open over other LinkedIn pages are read too, using the same markup; their header has not been checked live yet.
- **Reaching out has its own switch on Home**: "N people in the queue", whether reaching out is on, who is next, and one button, "Reach out to these N people" or "Stop reaching out". Stopping it keeps the queue and lets searches carry on; "Pause everything" is still the full stop. This replaces the old "Resume sending" button.
- **"Who accepted? Who replied?"** is now its own card on Home with a **Check LinkedIn now** button and the time of the last check, shown whenever you have anyone on your list.

## 0.35.0: replies in your LinkedIn messages

- **The extension knows whose conversation is open.** When you open a conversation in LinkedIn messaging with someone the extension invited or messaged, it recognises them (by LinkedIn's own id once learned, otherwise by a name only one of them has) and quietly keeps the last 20 messages of that conversation on your device. Conversations are never shown in the side panel and never sent to it.
- **A message from them counts as a reply the moment the conversation is seen**, whether or not you have read or answered it. They move to Replied.
- **"Draft a reply with ChatGPT"** appears at the bottom left of that conversation, and only for those people. ChatGPT reads the conversation, the job and your background and writes your next message; the draft is placed in LinkedIn's message box for you to edit. You add any attachment and press Send yourself: the extension never sends it. If the box already has text it asks before replacing it.
- The conversation page was checked live on 12 November 2026 (header link, message items, message box). The button and the draft have not been tried in Edge yet.

## 0.34.1: reply and acceptance checks validated

- **Fixed: "Check for replies now" failed while sending was off.** The acceptance check refused to run unless outreach was active, which stopped the whole check and paused everything. It now runs on request whatever the sending state. Found by a new end-to-end test of the check.
- **Fixed: a person whose name carries a credential ("Priya Sharma, MBA") was treated as a group chat** and skipped. Only real group chats ("… and 2 others") and sponsored messages are left out now.
- Both readers were run against the live pages on 12 November 2026: the messaging list (three conversations: names and "latest message is mine" read correctly) and the connections page (three connections, three profile addresses, newest first).
- New tests: the messaging list from a fixture shaped like the live page, name matching with credentials and pronouns, the connections page, and one check that marks an acceptance and a reply together.

## 0.34.0: you stay in command; replies are checked for you

- **Leave any stage.** During a job search: "Stop here and choose from the N jobs found", or cancel. While people are being found: "Stop searching, reach out to who was found" on Home, and per company "Stop searching here". While reaching out: per company "Stop asking here" takes everyone not yet contacted out of the queue; people already asked are untouched. Pause and Resume work as before.
- **Searching and sending take turns.** People already found at one company are contacted while other companies are still being searched, instead of waiting for every search to finish.
- **Replies are read for you.** Every 2 hours while sending is on, and whenever you press **Check for replies now** on Home, the extension looks at your connections list and at LinkedIn messaging and marks who accepted and who wrote back. It reads the conversation list only (names, and whether the latest message is yours), not the messages. People with the same name as another person you asked are left for you to mark. The messaging list was checked against the live page on 12 November 2026.
- **Clear hand-overs.** When a job search finishes, the panel opens the company list by itself, labelled "Step 2 of 4 · your turn"; Home says "Your turn: Choose your companies". After you confirm companies you are taken back to Home, where the search for people is tracked.
- **People inside a job are one line each**, grouped as Replied, Needs you, Asked and waiting, In the queue, Found, Skipped. Open a line for the message, actions and outcome.

## 0.33.0: new defaults and a clear account warning

- **Ten companies are ticked by default** in the shortlist (was 15); you can still tick up to 20.
- **The daily invitation limit defaults to 30** (was 15). An install still on the old default moves to 30 once; a value you chose yourself is kept. The weekly limit stays at 80.
- **Warnings where the decision is made.** Settings explains that LinkedIn does not allow automated activity and restricts accounts that send too much, and shows a red warning the moment a limit goes above 30 a day or 100 a week, has no limit, or the pause drops under 20 seconds. The shortlist shows how many invitations your choice adds up to and warns above 10 companies or a day's worth.

## 0.32.0: setup ends on Home

- After you answer "what are you looking for?", the panel always opens on **Home**. Before, it could land on Settings if that was the last screen open (for example after "Delete everything").
- **Save changes** in Settings returns to Home.
- Home suggests the optional next steps itself: **Add your CV** and, before the first search, **Check your messages**. A third, **Use your OpenAI API key**, is shown until a key is saved. Each opens Settings at that section; the CV suggestion stays until a CV is added.

## 0.31.0: code split, formatting, README

- **The side panel is no longer one file.** `src/ui/sidepanel.ts` is split into `core` (helpers and shared state), `live` (status and tracker), `setup`, `jobs`, `people`, `activity` and `pipeline`; `sidepanel` keeps only the screen itself. No behaviour changed: the split was done by script and all tests pass unchanged.
- **Prettier formats the whole codebase** (140 columns). The dense one-line style is gone; `pnpm check` and CI now fail on unformatted code. `pnpm format` reformats.
- ESLint was not added: typescript-eslint does not support the project's TypeScript 7 yet. The TypeScript compiler's strict and unused-code checks remain the lint step.
- The pipeline board shows each company on its own line with its five stages under it, so company names are readable in a narrow panel.
- The README describes the current product, with new screenshots.

## 0.30.0: outcome tracking, optional API key, one work window

- **Pipeline.** Home shows the whole way to a referral in six numbers: Companies, Asked, Accepted, Replied, Referred, Applied. Jobs shows the same per company as a board. On anyone you have asked, one press marks "They replied", "Will refer me" or "Can't help"; on a job, "I applied". People has Replied and Will refer filters. Replies are marked by you: the extension does not read your LinkedIn inbox.
- **Optional OpenAI API key** (Settings, ChatGPT connection). With a key and a model name, questions go straight to the API: no ChatGPT tab, no page reading. The default is still the ChatGPT website with nothing to set up. Access to api.openai.com is requested only when you save a key. The key is stored on this device only, is never sent back to the side panel, and is left out of exports. No model name is pre-filled because they change. Not yet tried with a real key.
- **One work window.** LinkedIn and ChatGPT now share a single background window; ChatGPT opens as a tab in it and is closed when its answer is read. The window closes by itself when you pause or when nothing is left to do, and a ChatGPT window left by an older version is closed.
- A request that is refused (for example a job search before a profile is read) no longer lifts a pause.
- Ten new tests cover the handlers behind the buttons: pause, resume, job search, the per-company question, outcomes, the API key, validation errors, skip and approve all.

## 0.29.0: ChatGPT's answer is now read back

- **Fixed: ChatGPT answered but the extension never picked the answer up** ("ChatGPT took too long to answer" while the reply was on screen). The reader depended on ChatGPT's markup: it gave up when turns were nested more than eight levels deep, and read only the first content block of a reply, which is empty when a "thinking" block comes first.
- The reply is now also read **by position**: everything between the end of our own prompt and the message box, whatever the markup looks like. All content blocks of a reply are read, not the first.
- An answer counts as finished as soon as it holds one complete JSON object and has stopped changing for 1.5 seconds. A stray "Stop" control on the page can no longer hold it back.
- LinkedIn's "Verify in 2 minutes" prompt is no longer sent to ChatGPT as your headline.
- Reproduced with two new fake-page tests that fail on the old reader and pass on the new one. Not yet confirmed against the live ChatGPT page.

## 0.28.0: Resume restores exactly what was running

- Pause remembers what was running (sending on or off, referrals only or general outreach). **Resume brings back exactly that**; before, it always switched sending on in referrals-only mode, whatever you had been doing.
- While paused, Home lists what Resume will continue: the job search and how far it got, companies still to search, messages queued, companies waiting for your answer. Pressing Resume confirms the same list.
- Pause followed straight away by Resume no longer does nothing for up to a minute: a request that arrives while the interrupted step is still stopping now runs right after it.
- A problem that pauses things after you had already paused keeps your original state, so Resume still restores it.

## 0.27.0: setup asks what you are looking for

- After your profile is read, setup asks one question, "what are you looking for?" (role and place), instead of assuming "Product Management internship" in India. Home appears only after you answer.
- Existing installs that already have jobs or people are not asked again.
- Home shows the target role large, in its own card with an Edit button.

## 0.26.0: the Current company filter is used even when the job hides the company page

- When a job does not give the company's LinkedIn page, the company is now looked up through LinkedIn's own company search (exact name, preferring the one in the job's location). Its number is then read from the company page, so people searches use LinkedIn's **Current company** filter instead of a bare name search that also returns "ex-" and volunteer mentions.
- Checked live on 12 November 2026 for Ketto: company search rows and the company page link (`currentCompany=["3686501"]`, "201-500 employees") read correctly.
- Only when no company page has exactly that name does the search fall back to the name, and then only people whose current employer matches are kept; the status says so.

## 0.25.0: no quiet hours by default; ChatGPT checks the job list

- **Set hours are off by default** and were switched off once for existing installs. You can still choose "Only 08:00 to 22:00" under Settings, Pace, limits and safety; when work is waiting for those hours, Home shows **Run now anyway**.
- **The shortlist is checked by ChatGPT before you see it.** One prompt removes paid courses and placement schemes, vague agency listings, the wrong function and the wrong level. Removed listings are listed with the reason under the shortlist, never dropped silently. A reply that removes most of the list is ignored, and if ChatGPT is unavailable the list is shown unfiltered and says so.
- LinkedIn's "Promoted" listings are detected, ranked below organic matches and labelled in the shortlist. The "Promoted" label has not been checked against the live page yet.
- A run now uses at most three ChatGPT prompts: search titles, the job list check, who to ask at each company.

## 0.24.0: Pause really pauses; nothing opens by itself

- **Pause everything now stops everything**: job searches, company planning and people searches as well as sending. Before, it only stopped sending and searches kept running. It is offered whenever anything is running, not only while sending.
- **Resume** is the main button while paused and continues from the exact step that was interrupted. Starting something new (a job search, choosing companies, a referral from a job page) also lifts the pause.
- An account-level problem (signed out of LinkedIn, a LinkedIn checkpoint) pauses everything once with the reason, instead of being retried every minute.
- A company whose pages cannot be read no longer blocks the others or a new job search: it is retried, then closed with whatever was found, and the card says so.
- Job cards and settings sections stay closed until you open them. Only a draft waiting for your approval is shown open.

## 0.23.0: live progress tracker, shorter ChatGPT wait

- **Home shows a live tracker** whenever work is running: the step in progress, the steps done and left (each job title being searched, each company being worked), a running clock, how long it normally takes and why, and when the last update arrived. The clock ticks every second so the panel never looks frozen.
- **ChatGPT can no longer hold a run up for 4.5 minutes.** Planning prompts give up after 40 seconds if the question never reached ChatGPT (usually: not signed in) and after 2 minutes in all, close the unused tab, and continue on the built-in plan. Each ChatGPT stage (opening, question sent, writing, answer read) is shown as it happens.
- Larger text on the Home status card and step labels. The panel refreshes every 2.5 seconds instead of 4.
- Job titles in the shortlist are links; the open button reads "View job".
- Not yet run in Edge.

## 0.22.0: renamed to Referral Scout

- The extension is now **Referral Scout**, because its job is finding jobs and the people who can refer you, not cold outreach. Name, description, toolbar title, icons, welcome screen, the button on LinkedIn pages, the export file name and the docs all use it.
- Your saved data is untouched: the local database keeps its old internal name so nothing is lost on update.
- The GitHub repository is still `cold-contact-pro`; rename it in the repository settings when convenient (GitHub redirects the old address).

## 0.21.0: redesigned side panel

- **Home is the landing screen.** One status card shows where you are (Find jobs, Choose, Find people, Reach out), what is happening now, the one next action, and today's and this week's invitation budget.
- **Needs you** lists every decision in one place with the action on the row: approve messages, "Only them / Look wider" for a company where you already know people, reminders, people needing attention. When it is empty the panel says you can close it.
- **Bottom navigation**: Home, Jobs, People, Saved, Activity. A red badge appears only where something needs you. Settings moved behind the icon at the top; troubleshooting and data export moved into Settings.
- The status card, counters and notices no longer repeat on every screen. Each screen has its own title and one job.
- Settings opens with only the target role and location; messages, limits, CV and general outreach are collapsed. Save stays visible while you scroll.
- New visual system: stronger hierarchy, pill buttons, clickable pipeline counters, selected state on chosen companies, light and dark themes, reduced-motion support.
- Checked by rendering nine screen states in headless Chrome with sample data; not yet looked at inside Edge's side panel.

## 0.20.0: ChatGPT decides who to ask at each company

- After you confirm the companies, **one ChatGPT prompt covers all of them**. For each company it says what kind of company it is (enterprise, mid-size, scale-up, startup), which job titles to search for, which titles not to approach as a stranger, and how to word the note, the message to people you already know, and the follow-up.
- The prompt carries worked examples: at Microsoft a Sales Intern applicant should reach campus recruiters and sales managers, not the CEO or CFO; at a 40-person startup the founder and head of the function are the right people.
- Recruiters, talent acquisition and HR are searched at every company regardless of the plan.
- The reply is checked, not trusted: top-executive titles are removed for any company ChatGPT itself calls an enterprise, and wording without the required placeholders is discarded in favour of the built-in text.
- If ChatGPT is signed out or gives no usable reply, the status line says so and the search continues on the built-in rules by company size. ChatGPT is asked at most twice per run: once for search terms, once for the companies.
- Each job card shows the plan (company type, who is being asked, who is not).
- Not yet run in Edge; see `docs/live-verification.md`.

## 0.19.0: job search and referral pipeline

The product is now built around jobs, not general outreach.

- **Find jobs and referrals** is the main button. It plans the search, reads LinkedIn job results for your target role and its parallel titles (an "operations intern" search also tries supply chain, logistics, procurement and so on), and offers one job per company, best first.
- **You confirm the companies.** The best matches are pre-ticked; companies where LinkedIn says you have connections or alumni rank higher. You choose 3, 4 or 5 invitations per company.
- **One ChatGPT prompt per set of target roles**, cached: parallel job titles, which titles to approach at large, mid-size and small companies, and the wording of the note and messages. If ChatGPT is unavailable the built-in plan is used and you are told.
- **Company size decides who is asked.** The size is read from the company page. At a large company strangers who are founders, directors or VPs are dropped; recruiters, HR, team leads, senior consultants and associates are targeted. At a small company founders and heads are.
- **People you already know come first.** If you know anyone at a company the extension stops and asks: ask only them, or also look for stronger referrers.
- General networking outreach is no longer on the home screen; it is under Setup.
- Checked live: the LinkedIn job list (25 rows read with title, company, location and the "connections work here" hint). Not yet run in Edge end to end.

## 0.18.0

- **Ask for referrals now acts.** When the search finishes, the strongest 8 people are contacted without a second approval: people you already know get a message, the others an invitation, paced and within the daily limits. Everyone else stays listed with an "Invite and ask" button.
- If outreach was paused, the click switches on **referral outreach only**: general searching and general contacts stay untouched until you press "Also start general outreach". Pause still stops everything.

## 0.17.2 (referral audit)

- Recruiter searches and recognition now cover HR, HRBP, human resources, people partners and operations, TA, sourcers, campus and early-careers teams. The same wider wording is used in general outreach searches.
- Interns, trainees, students and people marked open to work are left out even when they work at the company.
- A second page of recruiters and HR is read when the first is full; a job title with no clear function no longer causes a repeated search.
- People LinkedIn lists on the job page under "People you can reach out to" are read and ranked by the same rules; a school alum gets a boost and the reason says so.
- The company page link is found on layouts without the About block.
- Someone already found for another job at the same company is shown under each of those jobs.

## 0.17.1

- General outreach now uses LinkedIn's **Locations** filter for the target country instead of typing the place as a keyword (checked live for India). The country is no longer repeated in the keywords, which had been hiding everyone who does not spell it out in their profile.
- LinkedIn's title filter was tried and is ignored for this account, so role terms stay in the keywords.

## 0.17.0

- Referral searches now use LinkedIn's **Current company** filter. The company's number is read once from its company page (the employee-count link), then every search is limited to people who work there now. Checked live on DeHaat: 10 results per page, all at the company, including the person LinkedIn itself suggested.
- Fixed: a headline containing "Ex Tata Group" ruled the person out even though they now work at the target company. Only "ex-<this company>" does.
- New rank "Same team" for people in the job's own function with a mutual connection; unrelated strangers are still dropped.
- Pressing a referral button again on a finished job searches again.
- 0.16.1 and 0.16.2: referral buttons now show in the split job-search view; people-team and senior titles are kept.

## 0.16.0

- **Referrals.** On a LinkedIn job page, two new buttons next to Remember:
  - **Ask for referrals** searches that company for recruiters, the hiring team, founders and people you already know there, ranks them by whose word counts, and prepares a job-specific message (1st degree) or invitation (2nd and 3rd).
  - **My connections here** only lists your 1st-degree connections at that company, strongest first, and contacts nobody until you press Ask for a referral.
- New **Referrals** tab: one card per job with its ranked people, kept separate from general outreach. They also appear in People once queued.
- A referral search runs straight away, even while outreach is paused; sending still follows your approval and limits.
- Checked against two saved LinkedIn pages (a Barclays job and its suggested people): 9 of LinkedIn's 10 suggestions worked somewhere else, which the company check now filters out. The result rows match the people-search reader.
- Not yet run on live LinkedIn: the company keyword search and the job-page buttons.

## 0.15.1

- Settings no longer fail to save silently; the rejected field is named.
- Gap between sends can be set from 5 seconds upward.

## 0.15.0

- Acceptance check every 2 hours from My Network > Connections (one page load for all pending invitations).
- Search uses LinkedIn's degree filter; 1st-degree matches get a direct message, 2nd and 3rd+ get an invitation.
- Connect under the More menu; "Invitation sent to NAME" counts as proof of sending.

## 0.14.0

- Follows LinkedIn's real two-step invitation dialog; sends without a note when the monthly free notes run out.
- One failed send no longer pauses outreach: certain failures retry, slow confirmations are re-checked, never sent twice.

## 0.13.0

- Approve queues instantly; Cancel sending; Approve all. ChatGPT runs in its own window.

## 0.12.x

- Saved tab: job progress, reminders, requests unanswered for 3+ weeks, notes.
- Drafts are editable, with Rewrite with ChatGPT and Use my template.
- CV "processing" step removed; ChatGPT reads the saved CV text directly. Stuck unsent prompts are cleared.

## 0.11.x

- Remember button on LinkedIn profile and job pages.
- Closing line of the first note depends on who is contacted (recruiter, team leader, founder).

## 0.10.x

- Fixed everyone being skipped as "already connected" (hidden "1st" label on profiles).
- Pages open in a separate, unfocused window. Steps follow each other in seconds, each one announced.
- Templates are the default; ChatGPT may only lightly adapt them. Default gap between sends is 30 seconds.

## 0.9.0

- Every LinkedIn reader rebuilt against the live site: by role, label and text instead of class names.
- Removed 43 unreachable source files from the retired Gmail tool, Jobs mode and 14 of 16 storage tables.

## 0.57.0 — 2026-11-25

- Important background milestones now appear as floating notifications in the dashboard and side panel, with OS notifications when no visible extension surface can show the event.
- Dashboard job discovery actions now invoke the LinkedIn search pipeline directly; application-queue start is clearly separated and labelled.
- Overview and Jobs show live search/ranking progress and a finish-with-current-results action.
- ChatGPT fit ranking now runs against full LinkedIn/CV evidence without requiring a manually selected specialisation.
- Fit score and rationale are retained in canonical job records; unassessed results are labelled honestly instead of showing a false zero.
- Matching also uses employment technologies and project skills; stale AI scores are hidden after profile version changes.
- Jobs defaults to All results and no longer warns that there is no evidence when LinkedIn/CV source material is already present.
