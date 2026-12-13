/** Referral Scout side panel: draws the current screen and keeps it up to date. */
import { askSiteAccess, jobSitePicker } from './job-site-picker';
import { watchShownInApp, watchYourActions } from './dev-mode';
import { searchOutcome } from '../shared/referral-progress';
import './network.css';
import { aiSwitchControl, switchAi } from './ai-switch';
import { AI_SITES } from '../shared/ai-sites';
import { referralPeople, stageCounts, STAGES } from './pipeline';
import { errorText, preserveViewportState, shouldSkipRenderWhileEditing } from './render';
import {
  unfinished,
  defaultSettings,
  withinActiveHours,
  type ContactState,
  type NetworkState,
  dueReminders,
  staleRequests,
} from '../shared/network';
import {
  type Tab,
  ui,
  page,
  toaster,
  node,
  icon,
  ago,
  request,
  notify,
  button,
  act,
  flags,
  onRedraw,
  accordion,
  openDashboard,
} from './core';
import { runStatus, usage, journey, meter, tick, live, readyToContact, runSummaryCard } from './live';
import { welcome, buildSetup } from './setup';
import { buildSaved, buildReferrals, jobChooser, syncChosenFromExternal } from './jobs';
import { buildPeople } from './people';
import { buildActivity } from './activity';
import { applyHome, applyHistory, refreshCard, latestApplyDetect, startApplyForJob } from './apply';
import { openWorkbench, renderCampaignCard } from './side-panel/campaign-card';
import {
  applyGuide,
  bindNavigation,
  jobScreen,
  jobsList,
  journeySummary,
  panelJourneys,
  setAsideRest,
  showJobs,
  thisJobCard,
  referralTracker,
  applyNow,
  applyInJobs,
  openJob,
} from './journey-panel';
import { SELECTED_JOB_KEY, searchInbox } from '../shared/journey';
import { computePanelHudState, createSidePanelHud, hudLeadsTo, type PanelHudAction } from './side-panel/floating-hud';
import type { CampaignView } from '../background/campaign';
import {
  clearAllProgressTasks,
  getCachedActiveMission,
  getCachedProgressTasks,
  readActiveMission,
  readProgressTasks,
  subscribeActiveMission,
  subscribeProgressTasks,
  type ActiveMissionState,
  type ProcessId,
  type ProgressTask,
} from '../shared/progress-store';

/** Where the compact campaign card is drawn; it survives redraws so the panel does not flicker. */
const campaignHost = node('div', '', 'rs-campaign-host');
/** The application steps above the fill card; redrawn whenever the card changes, without redrawing the panel. */
const guideHost = node('div', '', 'jr-guide-host');
const redrawGuide = (): void => {
  if (!flags.last) return;
  const guide = applyGuide(latestApplyDetect(), panelJourneys(flags.last));
  guideHost.replaceChildren(...(guide ? [guide] : []));
};
const panelHud = createSidePanelHud(document.body);
let cachedCampaignView: CampaignView | null = null;
let cachedProgressTasks: Partial<Record<ProcessId, ProgressTask>> = getCachedProgressTasks();
let cachedMission: ActiveMissionState = getCachedActiveMission();

try {
  (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.connect?.({ name: 'sidepanel-lifecycle' });
} catch {
  // Ignore outside extension runtime.
}

const handlePanelHudAction = (action: PanelHudAction): void => {
  if (action.kind === 'retry-apply') {
    void chrome.runtime
      .sendMessage({
        kind: 'apply',
        action: 'start',
        ...(action.tabId !== undefined ? { tabId: action.tabId } : {}),
        ...(action.url ? { url: action.url } : {}),
        again: true,
      })
      .catch(e => notify('error', errorText(e)));
    return;
  }
  if (action.kind === 'focus-tab') {
    void chrome.runtime
      .sendMessage({
        kind: 'surface',
        action: 'focus-tab',
        ...(action.tabId !== undefined ? { tabId: action.tabId } : {}),
        ...(action.url ? { url: action.url } : {}),
      })
      .catch(e => notify('error', errorText(e)));
    return;
  }
  if (action.kind === 'open-dashboard') {
    void openDashboard(action.route ?? 'overview').catch(e => notify('error', errorText(e)));
    return;
  }
  if (action.kind === 'tab-referrals') {
    ui.tab = 'referrals';
    if (flags.last) render(flags.last);
    return;
  }
  if (action.kind === 'tab-people-needs') {
    ui.filter = 'needs';
    ui.tab = 'people';
    if (flags.last) render(flags.last);
    return;
  }
  if (action.kind === 'tab-home-turn') {
    ui.tab = 'home';
    if (flags.last) render(flags.last);
    requestAnimationFrame(() => document.querySelector('.home-turn, .todos')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }
};

const updateTopPill = (pill: HTMLButtonElement, s: NetworkState): void => {
  const applyTask = cachedProgressTasks.apply_autofill;
  const applyLive = !!applyTask && (applyTask.status === 'running' || applyTask.status === 'waiting' || applyTask.status === 'error');
  if (applyLive) {
    pill.textContent =
      applyTask.status === 'waiting' ? 'Needs you' : applyTask.status === 'error' ? 'Paused' : `Filling · ${applyTask.percent}%`;
    pill.className = `pill ${applyTask.status === 'waiting' ? 'warn' : applyTask.status === 'error' ? 'bad' : 'ok'}`;
    pill.title = applyTask.label;
    return;
  }
  const st = runStatus(s);
  pill.textContent = st.pill;
  pill.className = `pill ${st.tone}`;
  pill.title = st.tone === 'warn' ? 'Show what needs you' : st.title;
};

const syncPanelHud = (): void => {
  const activeCardVisible = ui.tab === 'home' && !!document.querySelector('.apply-card:not([hidden])');
  const activeApplySession =
    ui.tab === 'home' &&
    !!document.querySelector('.apply-card:not([hidden]):not(.quiet)') &&
    cachedProgressTasks.apply_autofill?.status === 'running';
  document.body?.classList?.toggle('rs-apply-active', activeApplySession);
  const livePill = document.querySelector<HTMLButtonElement>('.top .pill');
  if (livePill && flags.last) updateTopPill(livePill, flags.last);
  if (activeCardVisible || document.body?.classList?.contains('rs-first-run')) {
    panelHud.update(null, handlePanelHudAction);
    return;
  }
  const state = computePanelHudState({
    network: flags.last,
    campaign: cachedCampaignView,
    persistedTasks: cachedProgressTasks,
  });
  // A to-do pointing at the very screen the person is looking at only covers it. The shortlist is shown on Home and
  // on Jobs alike.
  const leadsTo = state?.count !== undefined ? hudLeadsTo(state.action) : null;
  const choosing = !!flags.last && !!searchInbox(flags.last)?.unseen;
  // New results are announced on Home and badged on Jobs, so the floating reminder only appears elsewhere.
  const onScreen =
    !!leadsTo &&
    (leadsTo === ui.tab ||
      (leadsTo === 'referrals' && (ui.tab === 'job' || ui.tab === 'home')) ||
      (leadsTo === 'home' && choosing && ui.tab === 'referrals'));
  panelHud.update(onScreen ? null : state, handlePanelHudAction);
};

/** The running build, so it is easy to tell whether the extension was reloaded after an update. */
const version = (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.getManifest?.().version ?? '';
function render(s: NetworkState): void {
  announcedUpTo = Math.max(announcedUpTo, (s.log ?? []).at(-1)?.at ?? 0);
  flags.last = s;
  flags.signature = JSON.stringify(s);
  flags.dirty = false;
  flags.uid = 0;
  preserveViewportState(page, () => {
    page.replaceChildren();
    if (!s.profile || (!s.targetSet && !s.contacts.length && !(s.referralJobs ?? []).length && !s.jobSearch)) {
      ui.tab = 'home';
      ui.open.clear();
      ui.done = null;
      ui.filter = 'all';
      ui.filterChosen = false;
      flags.dirty = false;
      campaignHost.replaceChildren();
      page.append(applyHome(), welcome(s));
      // The setup screen is itself the setup steps, and it has no tab bar: the progress bar would only repeat
      // "Step 1: Connect LinkedIn" over its privacy note.
      document.body?.classList?.add('rs-first-run');
      panelHud.update(null, handlePanelHudAction);
      return;
    }
    document.body?.classList?.remove('rs-first-run');
    // The compact campaign card used to sit above the panel's own header, repeating "Find jobs" a second time. The
    // search card on Home owns those controls now.
    const status = runStatus(s),
      settings = s.settings ?? defaultSettings,
      search = s.jobSearch,
      jobs = s.referralJobs ?? [];
    const count = (st: ContactState): number => s.contacts.filter(p => p.state === st).length;

    /* Every screen is built on each render and only one is shown, so nothing typed in Settings is lost by moving around. */
    const setup = buildSetup(s, settings),
      activity = buildActivity(s),
      home = node('div'),
      people = node('div');
    setup.panel.append(node('h2', 'Help and your data', 'section-title'), ...flags.maintenance);
    const panels: Record<Tab, HTMLElement> = {
      setup: setup.panel,
      home,
      referrals: node('div'),
      people,
      saved: buildSaved(s),
      activity,
      job: jobScreen(s),
    };
    const allJourneys = panelJourneys(s);
    const peopleList = node('div'),
      refreshPeople = (): void => {
        buildPeople(s, peopleList, refreshPeople);
      };
    people.append(peopleList);
    for (const [tab, title, sub] of [
      ['setup', 'Outreach settings', `Your messages, qualification signals and outreach limits.${version ? ` Version ${version}.` : ''}`],
      ['referrals', 'Jobs', 'Every job you have found, saved or applied to, grouped by what to do next.'],
      ['people', 'People', 'Everyone queued, invited or contacted.'],
      ['saved', 'Saved from LinkedIn', 'Hiring posts, jobs and people you remembered on LinkedIn.'],
      ['activity', 'Activity', 'Everything the extension did for you.'],
    ] as const) {
      const head = node('div', '', 'view-head');
      head.append(node('h1', title, 'view-title'), node('p', sub, 'view-sub'));
      panels[tab].prepend(head);
    }

    /* navigation: five places at the bottom, settings behind the icon at the top */
    const tabs = node('nav', '', 'tabs'),
      tabButtons = new Map<Tab, HTMLElement>();
    tabs.setAttribute('role', 'tablist');
    const setTab = (tab: Tab, top = false): void => {
      ui.tab = tab;
      for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== tab;
      // A job's own screen belongs to Jobs, and Saved is reached from Jobs, so Jobs stays highlighted on both.
      const lit = tab === 'job' || tab === 'saved' ? 'referrals' : tab;
      for (const [name, b] of tabButtons) b.setAttribute(name === 'setup' ? 'aria-pressed' : 'aria-selected', String(name === lit));
      syncPanelHud();
      if (top) document.scrollingElement?.scrollTo({ top: 0 });
      // Looking at the list once is what ends "Your turn" for a finished search.
      if (tab === 'referrals' && flags.last?.jobSearch && searchInbox(flags.last)?.unseen)
        void request({ kind: 'network', action: 'seenJobSearch' }).catch(() => undefined);
    };
    bindNavigation(t => setTab(t, true));
    const toApprove = s.contacts.filter(p => p.state === 'review' && !p.approved).length,
      attention = count('attention');
    const waiting = jobs.filter(j => j.waiting && j.finishedAt === undefined),
      // The last search's list. It is the person's turn only until they have looked at it once; after that it is a
      // list to work through at their pace, and nothing else waits for it.
      inbox = s.paused ? null : searchInbox(s),
      choosing = !!inbox?.unseen;
    // A badge means "something here needs you", never a plain total.
    for (const [tab, label, glyph, n] of [
      ['home', 'Home', 'home', 0],
      [
        'referrals',
        'Jobs',
        'jobs',
        waiting.length + (choosing ? 1 : 0) + allJourneys.filter(j => j.stage === 'referred' || j.stage === 'talking').length,
      ],
      ['people', 'People', 'people', toApprove + attention],
      ['activity', 'Activity', 'activity', 0],
    ] as const) {
      const b = node('button', '', 'tab'),
        wrap = node('span', '', 'tab-ico');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      wrap.append(icon(glyph));
      if (n) wrap.append(node('span', String(n), 'count'));
      b.append(wrap, node('span', label, 'tab-label'));
      b.addEventListener('click', () => {
        // People opens where the person is needed first, until they choose a filter themselves.
        if (tab === 'people' && !ui.filterChosen) {
          ui.filter = toApprove + attention ? 'needs' : 'all';
          refreshPeople();
        }
        setTab(tab, true);
      });
      tabButtons.set(tab, b);
      tabs.append(b);
    }
    const gear = node('button', '', 'icon-btn');
    gear.type = 'button';
    gear.title = 'Settings';
    gear.setAttribute('aria-label', 'Settings');
    gear.append(icon('settings'));
    gear.addEventListener('click', () => setTab(ui.tab === 'setup' ? 'home' : 'setup', true));
    tabButtons.set('setup', gear);
    const top = node('header', '', 'top');
    const applyTask = cachedProgressTasks.apply_autofill;
    const applyLive = !!applyTask && (applyTask.status === 'running' || applyTask.status === 'waiting' || applyTask.status === 'error');
    const applyDetect = latestApplyDetect();
    // The rest of Home steps aside only while a fill is actually typing into the page. Before that, on any job page,
    // everything stays: hiding it left the person with one card and no way to see their search or other jobs.
    const hasActiveApplyCard = applyTask?.status === 'running';
    void applyDetect;
    const pill = node('button', '', 'pill');
    pill.type = 'button';
    updateTopPill(pill, s);
    // "Your turn" always leads straight to the thing waiting for the person.
    pill.addEventListener('click', () => {
      setTab('home');
      (
        (applyLive ? document.querySelector('.apply-card:not([hidden])') : null) ??
        document.querySelector('.home-turn') ??
        document.querySelector('.todos')
      )?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
    // Short enough that the wordmark beside it is not clipped to "Ref…" at the panel's narrowest.
    const dashboard = node('button', 'Dashboard', 'dashboard-link');
    dashboard.title = 'Open the full dashboard in a tab';
    dashboard.type = 'button';
    dashboard.addEventListener('click', () => {
      void openDashboard(cachedMission.activeRoute || 'overview').catch(e => notify('error', errorText(e)));
    });
    top.append(node('div', 'RS', 'mark'), node('span', 'Referral Scout', 'name'), dashboard, pill, gear);
    const openPeople = (filter: string): void => {
      ui.filter = filter;
      refreshPeople();
      setTab('people', true);
    };

    /* ----- home ----- */
    // What is being searched for is the most important setting, so it is shown large, with its own Edit button.
    const hello = node('div', '', 'view-head apply-defer'),
      target = node('div', '', 'target'),
      targetText = node('div'),
      change = node('button', 'Edit campaign', 'btn sm');
    change.type = 'button';
    change.addEventListener('click', () => {
      void openDashboard('setup').catch(e => notify('error', errorText(e)));
    });
    targetText.append(
      node('span', 'You are looking for', 'target-label'),
      node('b', `${settings.roles[0] ?? s.target}${settings.roles.length > 1 ? ` +${settings.roles.length - 1} more` : ''}`, 'target-role'),
    );
    if (s.location) targetText.append(node('span', `in ${s.location}`, 'target-place'));
    target.append(targetText, change);
    // The greeting carried the least information on the screen and had the largest type, two cards below the
    // controls it was introducing. It stays, small and above, and the heading is now what the person is here for.
    const firstName = (s.profile?.name ?? '').split(/\s+/)[0] ?? '';
    if (firstName) hello.append(node('p', `Hi ${firstName}`, 'view-greeting'));
    // Home is about the person's jobs; the search goal is a setting of the search, shown inside its card below.
    hello.append(node('h1', 'Your jobs', 'view-title'));
    // Which AI answers, one tap from Home: people switch when one site is down or out of messages, so it is not
    // left three screens deep in Settings.
    const aiRow = node('div', '', 'ai-row');
    aiRow.append(
      node('span', 'AI', 'ai-row-label'),
      aiSwitchControl(s.aiService ?? 'chatgpt', service => {
        void switchAi(service).then(async res => {
          if (!res.ok) return notify('error', res.error ?? 'Could not switch.');
          await act({ kind: 'network', action: 'status' }, res.message ?? `${AI_SITES[service].name} now answers every AI question.`);
        });
      }),
    );
    hello.append(aiRow);
    void target;

    // While new results wait under Jobs the search itself is idle: the card stays calm and points there.
    const run = node('section', '', `card run apply-defer ${choosing ? 'idle' : status.tone}`),
      stage = journey(s),
      stepper = node('ol', '', 'journey');
    run.setAttribute('role', 'status');
    run.setAttribute('aria-live', 'polite');
    if (hasActiveApplyCard) {
      hello.hidden = true;
      run.hidden = true;
    }
    ['Discover', 'Shortlist', 'Referrers', 'Reach out', 'Apply'].forEach((label, i) => {
      const li = node('li', '', i < stage ? 'done' : i === stage ? 'now' : ''),
        dot = node('i');
      if (i < stage) dot.append(icon('check'));
      else dot.textContent = String(i + 1);
      li.append(dot, node('span', label));
      stepper.append(li);
    });
    // The five-step stepper (Discover → Shortlist → Referrers → Reach out → Apply) put applying last, behind referrals.
    // Applying is the main path, so the search card now only says what the search is doing.
    void stepper;
    const goal = node('p', '', 'jr-target');
    goal.append(
      `Looking for ${settings.roles[0] ?? s.target}${settings.roles.length > 1 ? ` +${settings.roles.length - 1} more` : ''}${s.location ? ` in ${s.location}` : ''} · `,
      change,
    );
    change.className = 'linkish';
    change.textContent = 'Change';
    // After a search: what it found and what is left, the best few right here, and always a way to move on.
    const results = !s.paused && !!inbox && inbox.found > 0;
    const undecided = results ? allJourneys.filter(j => j.stage === 'new' && j.fromSearch) : [];
    const resultsTitle = !results
      ? status.title
      : undecided.length
        ? inbox!.unseen
          ? `${undecided.length} new job${undecided.length === 1 ? '' : 's'} found`
          : `${undecided.length} job${undecided.length === 1 ? '' : 's'} still to look at`
        : 'Nothing left to decide from your last search';
    const resultsSub = !results
      ? status.sub
      : undecided.length
        ? `Best matches first. Apply, ask for a referral, or press Not for me on any of them, in any order. Nothing else waits for this list.`
        : 'Each one is applied to, saved, being asked about, or set aside. Search again for more.';
    run.append(
      node('p', results && inbox!.finishedAt ? `Job search · finished ${ago(inbox!.finishedAt)}` : 'Job search', 'jr-eyebrow'),
      node('h2', resultsTitle, 'run-title'),
      node('p', resultsSub, 'run-sub'),
      goal,
    );
    // The best few, right under the search card, each with Apply / Ask for a referral / Not for me on the row.
    let best: HTMLElement | null = null;
    if (results && undecided.length) {
      best = node('section', '', 'jr-section jr-best apply-defer');
      if (hasActiveApplyCard) best.hidden = true;
      // One line that opens the list on Jobs, not the list itself (13 Dec 2026): the rows were the same jobs Jobs
      // shows under "To decide".
      const top = [...undecided].sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1));
      const names = [...new Set(top.map(j => j.company))].slice(0, 3);
      const go = node('button', '', 'jr-jobs-link');
      go.type = 'button';
      const words = node('span', '', 'jr-jobs-link-text');
      words.append(
        node('b', `${undecided.length} new ${undecided.length === 1 ? 'match' : 'matches'} to look at in Jobs`),
        node(
          'span',
          `Best first: ${names.join(', ')}${undecided.length > names.length ? ` and ${undecided.length - names.length} more` : ''}`,
          'jr-jobs-link-sub',
        ),
      );
      go.append(words, node('span', 'Open Jobs →', 'jr-jobs-link-cta'));
      go.addEventListener('click', () => showJobs('new'));
      best.append(go);
    }
    // One main action at a time. General networking outreach lives in Settings.
    // Pause stops searches as well as sending; Resume picks everything up where it stopped.
    // One primary action at a time; secondary actions are folded under "More" so the card stays readable.
    const working = s.active || search?.status === 'finding' || jobs.some(j => !j.finishedAt && !j.waiting);
    const ranking = search?.status === 'finding' ? search.ranking : undefined;
    const extra: HTMLElement[] = [];
    if (s.paused) {
      const left = unfinished(s);
      /*
       * Resume cannot clear an unacknowledged pause, so it must not be the button on offer.
       *
       * `processContact` refuses to touch LinkedIn until the risk acknowledgement exists, and resuming only
       * un-pauses: the very next contact re-pauses with the same sentence. The person presses the one prominent
       * control, nothing changes, and there is no way out of it from this panel. When the acknowledgement is
       * missing the only action that leads anywhere is the one shown.
       */
      if (!s.outreachRiskAckAt)
        run.append(
          node(
            'p',
            'This one is not a pause you can resume: outreach stays off until you have read what automated LinkedIn activity risks for your account. It is asked once.',
            'field-help',
          ),
          button('Read and accept LinkedIn terms →', async () => openWorkbench('setup'), 'btn primary block'),
        );
      else
        run.append(
          node('p', left.length ? `Resume continues: ${left.join('; ')}.` : 'Nothing was left unfinished.', 'field-help'),
          button('Resume', () => act({ kind: 'network', action: 'resume' }), 'btn primary block'),
        );
    } else if (search?.status === 'finding') {
      run.append(
        node(
          'p',
          ranking
            ? `Reading and ranking job descriptions against your qualifications: ${ranking.done} of ${ranking.total}. You can keep using your browser.`
            : 'You can keep using your browser. Results appear under Jobs.',
          'field-help',
        ),
      );
      // Once pressed, the button says so and cannot be pressed again (it was pressed four times on 13 Dec 2026,
      // because nothing on screen changed while the search wound down).
      const stopping = ranking ? !!search.rankStop : search.cursor >= Number.MAX_SAFE_INTEGER;
      if (search.found.length) {
        const stop = button(
          stopping
            ? ranking
              ? 'Showing the list…'
              : 'Stopping, then ranking what was found…'
            : ranking
              ? 'Choose now with what is ranked so far'
              : `Stop here and choose from ${search.found.length} jobs found`,
          () => act({ kind: 'network', action: 'finishJobSearch' }),
          'btn block',
        );
        if (stopping) stop.setAttribute('disabled', '');
        run.append(stop);
      }
      extra.push(
        button(
          'Cancel this search',
          () => act({ kind: 'network', action: 'cancelJobSearch' }, 'Job search cancelled. Companies you already chose are kept.'),
          'btn block',
        ),
      );
    } else if (results && undecided.length) {
      const ready = readyToContact(s);
      if (ready)
        run.append(
          button(
            `Reach out to ${ready === 1 ? 'this person' : `these ${ready} people`}`,
            () => act({ kind: 'network', action: 'resume' }, 'Reaching out. People are contacted one at a time, within your daily limit.'),
            'btn primary block',
          ),
        );
      // The one way to the new jobs: a line naming the best few that opens them on Jobs. A "Review all" button next to
      // it did the same thing (13 Dec 2026).
      if (best) run.append(best);
      run.append(
        jobSitePicker(),
        button(
          'Find more jobs',
          async () => {
            const access = askSiteAccess();
            await setup.save();
            await access;
            await act(
              { kind: 'network', action: 'findJobs' },
              `Job search started. Your ${undecided.length} undecided ${undecided.length === 1 ? 'job stays' : 'jobs stay'} on the list.`,
            );
          },
          'btn block',
        ),
      );
      if (undecided.length > 1)
        extra.push(button(`Set aside all ${undecided.length} undecided`, () => setAsideRest(undecided.length), 'btn block'));
    } else {
      // People are lined up and nobody is being contacted: that is the next step, so it is the main button.
      const ready = readyToContact(s);
      if (ready)
        run.append(
          button(
            `Reach out to ${ready === 1 ? 'this person' : `these ${ready} people`}`,
            () => act({ kind: 'network', action: 'resume' }, 'Reaching out. People are contacted one at a time, within your daily limit.'),
            'btn primary block',
          ),
        );
      run.append(
        jobSitePicker(),
        button(
          jobs.length ? 'Find more jobs' : 'Find jobs and referrals',
          async () => {
            const access = askSiteAccess();
            await setup.save();
            await access;
            await act(
              { kind: 'network', action: 'findJobs' },
              'Job search started. First the search is planned, then LinkedIn jobs are read.',
            );
          },
          readyToContact(s) ? 'btn block' : 'btn primary block',
        ),
      );
    }
    // You are never locked into a stage: stop looking for more people and go with those already found.
    if (!s.paused && jobs.some(j => j.finishedAt === undefined) && s.contacts.some(p => p.referralJob))
      extra.push(button('Stop searching, reach out to who was found', () => act({ kind: 'network', action: 'finishScans' }), 'btn block'));
    if (!s.paused && working)
      extra.push(
        button(
          'Pause everything',
          () => act({ kind: 'network', action: 'pause' }, 'Paused. Searches and sending have stopped; your progress is kept.'),
          'btn block',
        ),
      );
    if (extra.length) {
      const more = node('details', '', 'inline');
      more.append(node('summary', 'More'), ...extra);
      run.append(more);
    }
    const used = usage(s);
    // A meter only when a limit was set in Settings: with none, "0 / 30" described a limit that no longer exists.
    if (settings.dailyInvites || settings.weeklyInvites) {
      const meters = node('div', '', 'meters');
      if (settings.dailyInvites) meters.append(meter('Invitations today', used.today, settings.dailyInvites));
      if (settings.weeklyInvites) meters.append(meter('This week', used.week, settings.weeklyInvites));
      run.append(meters);
    }
    const foot = node('div', '', 'meta');
    if (used.next) foot.append(node('span', used.next, 'chip'));
    if (s.active && !withinActiveHours(settings))
      foot.append(
        button(
          'Run now anyway',
          async () => {
            await request({
              kind: 'network',
              action: 'save',
              target: s.target,
              location: s.location,
              template: s.template,
              settings: { ...settings, activeHours: null },
            });
            await act({ kind: 'network', action: 'status' }, 'Quiet hours turned off. Outreach continues now.');
          },
          'btn sm',
        ),
      );
    if (foot.childNodes.length) run.append(foot);

    /* what needs the person, in one list, with the action on the row */
    const todos = node('section', '', 'todos');
    const todo = (tone: 'warn' | 'bad' | 'info', text: string, ...actions: HTMLElement[]): void => {
      const row = node('div', '', `todo ${tone}`),
        buttons = node('div', '', 'todo-actions');
      buttons.append(...actions);
      row.append(node('span', text), buttons);
      todos.append(row);
    };
    // Jobs waiting on the person, most urgent first: a referral agreed, a reply, an application queued. These used
    // to be a separate "Up next" list above, which repeated the approvals listed here (13 Dec 2026).
    const order = ['referred', 'talking', 'applying'] as const;
    for (const j of allJourneys
      .filter(x => (order as readonly string[]).includes(x.stage))
      .sort((a, b) => order.indexOf(a.stage as (typeof order)[number]) - order.indexOf(b.stage as (typeof order)[number]))
      .slice(0, 4)) {
      const open = button(
        'Open job',
        async () => {
          openJob(j.key);
          flags.spoke = true; // moving to the job is its own answer; no "done" toast
        },
        'btn sm',
      );
      todo(
        j.stage === 'referred' ? 'warn' : 'info',
        `${j.title} at ${j.company}: ${j.next.why}`,
        ...(j.stage === 'talking' ? [open] : [button('Apply now', () => applyNow(j), 'btn sm primary'), open]),
      );
    }
    for (const job of waiting.slice(0, 4)) {
      const knownNames = s.contacts
        .filter(p => p.referralJob === job.url && p.direct)
        .map(p => p.name)
        .filter(Boolean);
      const count = job.known ?? knownNames.length;
      const who = knownNames.length
        ? ` — ${knownNames.slice(0, 4).join(', ')}${knownNames.length > 4 ? `, +${knownNames.length - 4} more` : ''}`
        : '';
      todo(
        'info',
        `You already know ${count} ${count === 1 ? 'person' : 'people'} at ${job.company}${who}. Ask only them, or also look for stronger referrers?`,
        button(
          'Only them',
          () =>
            act(
              { kind: 'network', action: 'referralDecision', url: job.url, widen: false },
              `${job.company}: messaging the people you know.`,
            ),
          'btn sm primary',
        ),
        button(
          'Look wider',
          () =>
            act(
              { kind: 'network', action: 'referralDecision', url: job.url, widen: true },
              `${job.company}: looking for stronger referrers too.`,
            ),
          'btn sm',
        ),
      );
    }
    if (toApprove)
      todo(
        'warn',
        `${toApprove} ${toApprove === 1 ? 'message needs' : 'messages need'} your approval before anything is sent.`,
        button('Review', async () => openPeople('needs'), 'btn sm primary'),
        ...(toApprove > 1
          ? [
              button(
                `Approve all ${toApprove}`,
                () =>
                  act(
                    { kind: 'network', action: 'approve', url: '*' },
                    `${toApprove} messages approved. They are sent one after another, a few seconds apart.`,
                  ),
                'btn sm',
              ),
            ]
          : []),
      );
    if (attention)
      todo(
        'bad',
        `${attention} ${attention === 1 ? 'person needs' : 'people need'} your attention.`,
        button('Show', async () => openPeople('needs'), 'btn sm'),
        button(
          attention === 1 ? 'Skip them' : `Skip all ${attention}`,
          () => act({ kind: 'network', action: 'skipAttention' }),
          'btn sm ghost',
        ),
      );
    const dueCount = dueReminders(s).length,
      staleCount = staleRequests(s).length,
      feedPosts = (s.saved ?? []).filter(i => i.type === 'post' && (!i.status || i.status === 'saved'));
    if (feedPosts.length)
      todo(
        'info',
        `${feedPosts.length} saved feed hiring ${feedPosts.length === 1 ? 'post awaits' : 'posts await'} your outreach.`,
        button(
          'Open saved',
          async () => {
            setTab('saved', true);
          },
          'btn sm primary',
        ),
      );
    if (dueCount)
      todo(
        'warn',
        `${dueCount} ${dueCount === 1 ? 'reminder is' : 'reminders are'} due.`,
        button(
          'Show',
          async () => {
            setTab('saved', true);
          },
          'btn sm',
        ),
      );
    if (staleCount)
      todo(
        'info',
        `${staleCount} connection ${staleCount === 1 ? 'request has' : 'requests have'} been unanswered for over 3 weeks. Withdraw them on LinkedIn; they drop off here at the next check.`,
        button(
          'Show',
          async () => {
            setTab('saved', true);
          },
          'btn sm',
        ),
      );
    const needs = todos.childElementCount;
    // No number here: the "Needs you" tile above counts jobs, and two different counts under one name only confused.
    todos.prepend(node('h2', 'Needs you', 'section-title'));
    if (!needs)
      todos.append(
        node(
          'p',
          s.active ? 'Nothing right now. You can close this panel; work continues in the background.' : 'Nothing right now.',
          'all-clear',
        ),
      );

    // The whole way to a referral in six numbers: each opens the list behind it.
    const kpis = node('div', '', 'kpis'),
      counts = stageCounts(referralPeople(s), jobs, latestApplyDetect()?.history ?? []);
    const opens = [
      () => openPeople('all'),
      () => openPeople('connected'),
      () => openPeople('replied'),
      () => openPeople('referred'),
      () => setTab('referrals', true),
    ];
    for (const [label, value, go] of [
      ['Companies', jobs.length, () => setTab('referrals', true)],
      ...STAGES.map((label, i) => [label, counts[i]!, opens[i]!] as const),
    ] as const) {
      const k = node('button', '', `kpi${value && (label === 'Referred' || label === 'Applied') ? ' win' : ''}`);
      k.type = 'button';
      k.append(node('b', String(value)), node('span', label));
      k.addEventListener('click', go);
      kpis.append(k);
    }
    // Home reads top to bottom as: the application in this tab (with its steps), what is waiting on you, then the search.
    guideHost.replaceChildren();
    const guide = applyGuide(latestApplyDetect(), allJourneys);
    if (guide) guideHost.append(guide);
    const here = thisJobCard(latestApplyDetect(), allJourneys);
    home.append(guideHost, ...(here ? [here] : []), ...(applyInJobs() ? [] : [applyHome()]), hello);
    const tiles = journeySummary(allJourneys);
    if (tiles) {
      tiles.classList.add('apply-defer');
      if (hasActiveApplyCard) tiles.hidden = true;
      home.append(tiles);
    }
    // What waits on the person comes first, before anything that is only progress.
    if (needs) home.append(todos);
    // What happens after applying (or asking): the search for referrers and the outreach that follows, live.
    const refs = referralTracker(s);
    if (refs) {
      refs.classList.add('apply-defer');
      if (hasActiveApplyCard) refs.hidden = true;
      home.append(refs);
    }
    home.append(run);
    /*
     * While a fill types into a page the search card steps aside, but a search that is still running keeps one line
     * with its own Stop (13 Dec 2026: the search vanished from Home during a fill, and seemed to have stopped).
     */
    if (hasActiveApplyCard && search?.status === 'finding') {
      const mini = node('section', '', 'card run-mini');
      mini.setAttribute('role', 'status');
      const searching = search.ranking
        ? `Job search: ranking ${search.ranking.done} of ${search.ranking.total}`
        : `Job search running · ${search.found.length} found so far`;
      mini.append(node('p', searching, 'run-mini-text'));
      const stopping = search.ranking ? !!search.rankStop : search.cursor >= Number.MAX_SAFE_INTEGER;
      if (search.found.length) {
        const stop = button(
          stopping ? 'Stopping…' : 'Stop and choose',
          () => act({ kind: 'network', action: 'finishJobSearch' }),
          'btn small',
        );
        if (stopping) stop.setAttribute('disabled', '');
        mini.append(stop);
      }
      home.append(mini);
    }

    /* ----- jobs ----- */
    const referralBox = accordion(
      'referral-searches',
      choosing ? 'Ask for referrals at several companies at once' : 'Referral searches by company',
      String(choosing ? search!.found.length : jobs.length),
    );
    referralBox.body.append(buildReferrals(s));
    const savedLink = node('button', `Saved from LinkedIn (${(s.saved ?? []).length}) →`, 'linkish jr-saved-link');
    savedLink.type = 'button';
    savedLink.addEventListener('click', () => setTab('saved', true));
    panels.referrals.append(
      jobsList(s, { ...(jobs.length || choosing || search ? { referrals: referralBox.box } : {}), saved: savedLink }),
    );
    void jobChooser;
    const tracker = live(s, stage);
    if (tracker) {
      tracker.classList.add('apply-defer');
      if (hasActiveApplyCard) tracker.hidden = true;
      home.append(tracker);
    }
    if (s.undo && Date.now() - s.undo.at < 10 * 60000) {
      const undoBar = (): HTMLElement => {
        const bar = node('div', '', 'todo info undo');
        bar.append(
          node('span', `${s.undo!.label}.`),
          button('Undo', () => act({ kind: 'network', action: 'undo' }), 'btn sm'),
        );
        return bar;
      };
      home.append(undoBar());
      // Setting jobs aside happens on Jobs, so its Undo is there too, right under the heading.
      panels.referrals.querySelector('.view-head')?.after(undoBar());
    }
    const summaryCard = runSummaryCard(s, {
      onOpenJobs: () => openDashboard('jobs'),
      onApplyTop: async job => {
        await startApplyForJob(job);
        notify('info', `Opening ${job.company} to fill your application…`);
      },
      ...(cachedCampaignView?.shortlisted?.length ? { shortlistedFromWorkbench: cachedCampaignView.shortlisted } : {}),
      ...(cachedCampaignView?.shortlisted?.length
        ? {
            onQueueShortlisted: async () => {
              const res = (await chrome.runtime?.sendMessage?.({ kind: 'workspace', action: 'enqueueShortlisted' })) as
                { ok?: boolean; message?: string; error?: string } | undefined;
              if (res && !res.ok && res.error) throw new Error(res.error);
              notify('success', res?.message || 'Shortlisted jobs added to application queue.');
              await refresh(true);
            },
          }
        : {}),
    });
    // Right after a search the search card above already says what was found and offers the best matches; a second
    // card with the same results in other words (and other numbers) only made Home longer and harder to read.
    if (summaryCard && s.lastRun?.phase === 'shortlist' && !s.lastRun.dismissedAt && inbox && inbox.found > 0) summaryCard.hidden = true;
    if (summaryCard) {
      summaryCard.classList.add('apply-defer');
      if (hasActiveApplyCard) summaryCard.hidden = true;
      home.append(summaryCard);
    }
    // Suggestions that make the results better, shown on Home instead of sending a new user into Settings.
    const openSetting = (key: string, title: string): void => {
      ui.open.add(key);
      ui.tab = 'setup';
      render(s);
      [...document.querySelectorAll<HTMLElement>('details.acc')]
        .find(d => d.querySelector('summary')?.textContent?.startsWith(title))
        ?.scrollIntoView?.({ block: 'start' });
    };
    const below: HTMLElement[] = []; // secondary sections, folded, after what is happening and what is needed
    const tips: [string, string, string, () => void][] = [];
    if (!s.cv)
      tips.push([
        'Add your CV',
        `${AI_SITES[s.aiService ?? 'chatgpt'].name} can then mention your real background when it writes to people. It stays on this device.`,
        'Add CV',
        () => openSetting('chatgpt', 'Your CV'),
      ]);
    if (stage < 0)
      tips.push([
        'Check your messages',
        'The connection note and the follow-up sent in your name. Read them once before anything goes out.',
        'Review',
        () => openSetting('words', 'Your messages'),
      ]);
    const aiSite = AI_SITES[s.aiService ?? 'chatgpt'];
    if (!s.api)
      tips.push([
        `Use your ${aiSite.api.label}`,
        `Optional. If you have one, answers come straight from the API: faster, and no ${aiSite.name} tab is opened. Without it the ${aiSite.name} website is used.`,
        'Set up',
        () => openSetting('api', 'AI connection'),
      ]);
    if (tips.length) {
      const tipsBox = accordion('tips', stage < 0 ? 'Before you start (optional)' : 'Make your messages stronger', String(tips.length)),
        card = tipsBox.body;
      card.classList.add('tips');
      if (stage < 0) tipsBox.box.open = true; // a new user sees the suggestions; afterwards they stay folded
      below.push(tipsBox.box);
      for (const [title, text, label, go] of tips) {
        const row = node('div', '', 'tip'),
          words = node('div'),
          open = node('button', label, 'btn sm');
        open.type = 'button';
        open.addEventListener('click', go);
        words.append(node('b', title), node('span', text));
        row.append(words, open);
        card.append(row);
      }
    }
    if (needs || s.active || jobs.length || s.contacts.length) {
      // Reaching out has its own switch, separate from searching: the queue, whether sending is on, and one button.
      const scope = s.scope === 'referrals' ? s.contacts.filter(p => p.referralJob) : s.contacts,
        queue = scope.filter(
          p =>
            ['shortlisted', 'requesting', 'messaging'].includes(p.state) ||
            (p.state === 'review' && p.approved) ||
            (p.state === 'connected' && !p.messagedAt),
        ),
        first = queue[0];
      // When reaching out is off and referral contacts are lined up, the status card above already offers it.
      if (!s.paused && (s.active || (queue.length && !readyToContact(s)))) {
        const card = node('section', '', 'card sending apply-defer'),
          words = node('div');
        if (hasActiveApplyCard) card.hidden = true;
        words.append(
          node(
            'b',
            queue.length ? `${queue.length} ${queue.length === 1 ? 'person' : 'people'} in the queue` : 'Nobody is waiting to be contacted',
            'sending-title',
          ),
          node(
            'span',
            s.active
              ? first
                ? `Reaching out is on. Next: ${first.name}${first.companyName ? ` at ${first.companyName}` : ''}${used.next ? ` · ${used.next.toLowerCase()}` : ''}.`
                : 'Reaching out is on. New people are contacted as they are found.'
              : 'Reaching out is off, so nobody is being contacted.',
          ),
        );
        card.append(
          words,
          s.active
            ? button('Stop reaching out', () => act({ kind: 'network', action: 'stopSending' }), 'btn sm')
            : button(
                `Reach out to ${queue.length === 1 ? 'this person' : `these ${queue.length} people`}`,
                () => act({ kind: 'network', action: 'resume' }),
                'btn sm primary',
              ),
        );
        home.append(card);
      }
      const pipe = accordion('pipeline', 'Your pipeline', `${counts[0]} asked · ${counts[2]} replied`);
      pipe.body.append(kpis);
      if (!needs) home.append(todos);
      below.unshift(pipe.box);
      /*
       * Acceptances and replies: on Home, open, with what is waiting for an answer and one clear button. It used to sit
       * inside the folded pipeline, where nobody saw it (13 Dec 2026).
       */
      const waitingInvites = s.contacts.filter(p => p.state === 'pending').length,
        waitingReplies = s.contacts.filter(p => p.state === 'messaged' && !p.outcome).length;
      if (s.contacts.length) {
        const check = node('section', '', 'card sending check-replies apply-defer'),
          words = node('div');
        if (hasActiveApplyCard) check.hidden = true;
        const waiting = [
          waitingInvites ? `${waitingInvites} ${waitingInvites === 1 ? 'invitation' : 'invitations'} waiting to be accepted` : '',
          waitingReplies ? `${waitingReplies} ${waitingReplies === 1 ? 'message' : 'messages'} waiting for a reply` : '',
        ].filter(Boolean);
        words.append(
          node('b', 'Who accepted? Who replied?', 'sending-title'),
          ...(waiting.length ? [node('span', waiting.join(' · '))] : []),
          node(
            'span',
            `${s.repliesCheckedAt ? `Last checked ${ago(s.repliesCheckedAt)}. ` : 'Not checked yet. '}Checked by itself about every 2 hours when nothing else is running.`,
            'check-replies-when',
          ),
        );
        check.append(
          words,
          button('Check LinkedIn now', () => act({ kind: 'network', action: 'checkNow' }), 'btn sm primary'),
        );
        home.append(check);
      }
    }
    const log = [...(s.log ?? [])].reverse().slice(0, 3);
    if (log.length) {
      const latest = accordion('latest', 'Latest activity', ago(log[0]!.at)),
        all = node('button', 'See all', 'linkish');
      all.type = 'button';
      all.addEventListener('click', () => setTab('activity', true));
      for (const e of log) {
        const row = node('p', '', `recent-row ${e.kind}`);
        row.append(node('span', e.text), node('time', ago(e.at)));
        latest.body.append(row);
      }
      latest.body.append(all);
      below.push(latest.box);
    } else if (stage < 0) {
      const how = node('section', '', 'card how');
      how.append(node('h2', 'How it works', 'card-title'));
      for (const [n, text] of [
        ['1', 'We search LinkedIn and your signed-in job sites for your role and similar titles.'],
        ['2', 'You tick the companies worth going after.'],
        ['3', 'At each one we find who can refer you and reach out, a few people a day.'],
      ] as const) {
        const row = node('p', '', 'how-row');
        row.append(node('b', n), node('span', text));
        how.append(row);
      }
      home.append(how);
    }

    // Applications sent from the panel, folded with the other look-back sections instead of above the greeting.
    const sentList = applyHistory();
    if (sentList) below.push(sentList);
    home.append(...below);
    page.append(top, panels.setup, panels.home, panels.referrals, panels.job, panels.people, panels.saved, panels.activity, tabs);
    refreshPeople();
    setTab(ui.tab);
    tick();
    syncPanelHud();
  });
}

/* ---------- refresh ---------- */
async function refresh(force = false): Promise<void> {
  if (flags.busy || (!force && flags.dirty) || shouldSkipRenderWhileEditing(page)) return; // never throw away what the user is typing
  const [current, campReply, tasks] = await Promise.all([
    request({ kind: 'network', action: 'status' }),
    chrome.runtime?.sendMessage?.({ kind: 'campaign', action: 'view' })?.catch?.(() => undefined) as Promise<
      { ok?: boolean; view?: CampaignView } | undefined
    >,
    readProgressTasks().catch(() => cachedProgressTasks),
  ]);
  if (campReply?.ok && campReply.view) cachedCampaignView = campReply.view;
  cachedProgressTasks = tasks;
  announce(current);
  const before = flags.last;
  // The moment it becomes the person's turn, take them there and say so, instead of leaving a button to be noticed.
  const blocking = (x: NetworkState | null): string =>
    !x || x.paused
      ? ''
      : x.jobSearch?.status === 'choosing' && x.jobSearch.found.length
        ? `${x.jobSearch.found.length} new job${x.jobSearch.found.length === 1 ? '' : 's'} found. Open Jobs to apply, ask for a referral or save each one.`
        : (x.referralJobs ?? []).some(j => j.waiting && j.finishedAt === undefined)
          ? 'Needs you: one question about a company before the search carries on.'
          : '';
  const turn = blocking(current);
  // Said once, without moving the person: being pulled off the screen they are reading was one of the most
  // disorienting things the panel did.
  if (turn && turn !== blocking(before) && ui.tab !== 'setup') toaster.show('info', turn);
  const approvals = (x: NetworkState | null): number => (x?.contacts ?? []).filter(p => p.state === 'review' && !p.approved).length;
  if (before && approvals(current) > approvals(before))
    toaster.show(
      'info',
      `${approvals(current)} ${approvals(current) === 1 ? 'message is' : 'messages are'} ready for your approval. Nothing is sent before you approve.`,
    );
  // A referral search that just ended is said once, where the person already is. It used to switch the panel to Home,
  // which threw people off the job they had just pressed "Find better referrers" on, seconds later and unexplained
  // (12 Dec 2026).
  for (const j of current.referralJobs ?? []) {
    const was = before?.referralJobs?.find(x => x.url === j.url);
    if (was && was.finishedAt === undefined && j.finishedAt !== undefined) toaster.show('info', searchOutcome(j));
  }
  if (JSON.stringify(current) !== flags.signature) render(current);
  else {
    if (campaignHost.isConnected) void renderCampaignCard(campaignHost).catch(() => undefined);
    syncPanelHud();
  }
}
/* Work done in the background (a search, a draft, a send, a ChatGPT fallback) is announced as a notification too,
   not only written to the Activity tab. Actions the user just pressed already notify on their own. */
let announcedUpTo = -1;
const broadcastMessages: string[] = [];
function announce(s: NetworkState): void {
  const log = s.log ?? [],
    newest = log.at(-1)?.at ?? 0;
  const activeApplyUi = ui.tab === 'home' && !!document.querySelector('.apply-card:not([hidden])');
  if (announcedUpTo >= 0 && !activeApplyUi)
    for (const entry of log.filter(e => e.at > announcedUpTo).slice(-3)) {
      const alreadyFloated = broadcastMessages.indexOf(entry.text);
      if (alreadyFloated >= 0) broadcastMessages.splice(alreadyFloated, 1);
      else toaster.show(entry.kind === 'ok' ? 'success' : entry.kind === 'warn' ? 'error' : 'info', entry.text);
    }
  announcedUpTo = Math.max(announcedUpTo, newest);
}
const showLoadError = (e: unknown): void => {
  if (!flags.last) notify('error', errorText(e));
};
const panelSkeleton = (): HTMLElement => {
  const wrap = node('div', '', 'panel-skeleton');
  wrap.setAttribute('aria-busy', 'true');
  for (const h of ['54px', '128px', '88px', '88px']) {
    const b = node('span', '', 'panel-skel-block');
    b.style.height = h;
    wrap.append(b);
  }
  return wrap;
};
if (!flags.last) page.replaceChildren(panelSkeleton());
void refresh().catch(showLoadError);
const timer = setInterval(() => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  void refresh().catch(showLoadError);
}, 2500);
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refresh().catch(showLoadError);
  });
}
addEventListener('pagehide', () => clearInterval(timer), { once: true });

void readActiveMission()
  .then(m => {
    cachedMission = m;
  })
  .catch(() => undefined);
subscribeActiveMission(m => {
  cachedMission = m;
});

onRedraw(render);
subscribeProgressTasks(tasks => {
  cachedProgressTasks = tasks;
  syncPanelHud();
});
if (typeof window !== 'undefined') {
  window.addEventListener('rs-apply-card-updated', syncPanelHud);
  window.addEventListener('rs-apply-card-updated', redrawGuide);
  // A job picked on the dashboard is the selected job here too; the screens showing a selection follow it.
  window.addEventListener('storage', e => {
    if (e.key !== SELECTED_JOB_KEY || !flags.last) return;
    if (ui.tab === 'job' || ui.tab === 'referrals') render(flags.last);
  });
}

// Important milestones are broadcast by the service worker so the side panel and dashboard share one feedback model.
chrome.runtime?.onMessage?.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') return false;
  const payload = message as { kind?: unknown; message?: unknown; tone?: unknown; title?: unknown };
  if (payload.kind === 'ui.cleared') {
    announcedUpTo = -1;
    flags.dirty = false;
    cachedCampaignView = null;
    cachedProgressTasks = {};
    void clearAllProgressTasks();
    try {
      localStorage.clear();
    } catch {
      // Ignore storage restrictions.
    }
    cachedMission = getCachedActiveMission();
    sendResponse({ shown: document.visibilityState === 'visible' });
    void refresh().catch(showLoadError);
    void refreshCard(true).catch(() => undefined);
    return false;
  }
  if (payload.kind === 'ui.shortlistSynced') {
    const m = message as { jobId?: unknown; canonicalUrl?: unknown; company?: unknown; picked?: unknown };
    if (typeof m.picked === 'boolean' && flags.last?.jobSearch?.found) {
      syncChosenFromExternal(
        {
          ...(typeof m.jobId === 'string' ? { jobId: m.jobId } : {}),
          ...(typeof m.canonicalUrl === 'string' ? { canonicalUrl: m.canonicalUrl } : {}),
          ...(typeof m.company === 'string' ? { company: m.company } : {}),
          picked: m.picked,
        },
        flags.last.jobSearch.found,
      );
    }
    void refresh(true).catch(showLoadError);
    return false;
  }
  if (payload.kind !== 'ui.toast' || typeof payload.message !== 'string') return false;
  const activeApplyUi = ui.tab === 'home' && !!document.querySelector('.apply-card:not([hidden])');
  const fullToast = `${typeof payload.title === 'string' ? `${payload.title}: ` : ''}${payload.message}`;
  if (activeApplyUi && !/application|autofill|form/i.test(fullToast)) {
    sendResponse({ shown: false });
    return false;
  }
  broadcastMessages.push(payload.message);
  toaster.show(payload.tone === 'error' ? 'error' : payload.tone === 'info' ? 'info' : 'success', fullToast);
  sendResponse({ shown: document.visibilityState === 'visible' });
  return false;
});

// Developer mode: your clicks and what they asked for.
watchYourActions('side panel', () => ui.tab);
// Developer mode: what this panel shows, beside the data it was drawn from, for comparing with the worker's log.
watchShownInApp('side panel', () => {
  const s = flags.last;
  if (!s) return null;
  return {
    tab: ui.tab,
    status: s.status,
    jobSearch: s.jobSearch
      ? {
          status: s.jobSearch.status,
          found: s.jobSearch.found.map((j, i) => ({
            order: i + 1,
            title: j.title,
            company: j.company,
            fit: j.fit,
            picked: j.picked,
            source: j.source,
          })),
          dropped: s.jobSearch.dropped,
        }
      : null,
    referralJobs: (s.referralJobs ?? []).map(j => ({ title: j.title, company: j.company, found: j.found, finishedAt: j.finishedAt })),
    contacts: s.contacts.length,
  };
});
