/**
 * Screen 03 — Needs you and the Answer Bank (specification 16.5).
 *
 * The rule the whole screen is built around: before a saved answer reaches several applications, the person sees
 * exactly which ones will get it. Bulk-applying a fact is the single most useful thing the product does and the
 * easiest place to put a wrong value onto a dozen real applications, so the preview is not optional and the
 * selection defaults to visible rather than implied.
 */

import { button, card, div, emptyState, input as makeInput, pill, plural, setFieldError, text } from '../dom';
import type { Ctx } from '../shell';
import type { InboxRow } from '../../../background/campaign';

const TONE: Record<string, 'violet' | 'green' | 'amber' | 'red' | 'grey' | 'blue'> = {
  'reusable-fact': 'violet',
  'job-choice': 'violet',
  'written-review': 'blue',
  auth: 'amber',
  security: 'amber',
  'page-failure': 'red',
  'submission-uncertain': 'amber',
  'profile-gap': 'grey',
};

/** Which applications receive the value, shown and chosen before anything is saved. */
function preview(item: InboxRow): { node: HTMLElement; selected: () => string[] } {
  const boxes: HTMLInputElement[] = [];
  const list = div(
    '',
    item.affected.map(a => {
      const box = makeInput('', { type: 'checkbox', checked: true, style: 'min-width:auto' }) as HTMLInputElement;
      box.dataset.id = a.applicationId;
      boxes.push(box);
      return div('inline', [box, text('span', 'cell-muted', `${a.company} · ${a.title}`)]);
    }),
  );
  return { node: list, selected: () => boxes.filter(b => b.checked).map(b => b.dataset.id!) };
}

function itemCard(item: InboxRow, ctx: Ctx): HTMLElement {
  const urgent = item.kind === 'submission-uncertain';
  const body = div('', [text('div', 'inbox-q', item.prompt)]);
  const meta: string[] = [plural(item.affected.length, 'application') + ' waiting'];
  if (item.matchedAs) meta.push(`Matched to: ${item.matchedAs}`);
  body.append(text('div', 'inbox-meta', meta.join(' · ')));

  const action = div('inbox-answer');

  if (item.resolution === 'answer' || item.resolution === 'choose') {
    const box = makeInput(item.suggestedValue ?? '', { placeholder: 'Your answer', 'aria-label': item.prompt });
    box.addEventListener('input', () => setFieldError(box));
    const chooser = preview(item);
    const details = document.createElement('details');
    details.append(document.createElement('summary'));
    details.querySelector('summary')!.textContent = `Apply to ${plural(item.affected.length, 'application')}`;
    details.append(chooser.node);
    body.append(details);
    const submitAnswer = async (): Promise<void> => {
      const value = box.value.trim();
      if (!value) {
        setFieldError(box, 'Enter an answer before saving.');
        box.focus();
        ctx.fail('Enter an answer before saving.');
        return;
      }
      setFieldError(box);
      await ctx.run({
        kind: 'campaign',
        action: 'resolve',
        exceptionId: item.id,
        value,
        applyTo: chooser.selected(),
        // A fact the person typed once is worth keeping; a per-job decision is not saved globally.
        saveToBank: item.resolution === 'answer',
        then: 'resume',
      });
    };
    box.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void submitAnswer();
      }
    });
    action.append(box, button('Save', 'btn btn-primary btn-sm', submitAnswer));
  } else if (item.resolution === 'confirm') {
    body.append(
      div('note', [
        text(
          'p',
          '',
          'Check the page or your email before answering. “It went through” records it as submitted and stops the queue touching it again; “It did not” puts it back in the queue to be filled from the start.',
        ),
      ]),
    );
    action.append(
      button('Open page', 'btn btn-sm', () => ctx.run({ kind: 'campaign', action: 'open', id: item.affected[0]!.applicationId })),
      button('It went through', 'btn btn-sm btn-primary', () =>
        ctx.run({ kind: 'campaign', action: 'confirm', id: item.affected[0]!.applicationId, outcome: 'submitted' }),
      ),
      button('It did not', 'btn btn-sm', () =>
        ctx.run({ kind: 'campaign', action: 'confirm', id: item.affected[0]!.applicationId, outcome: 'not-submitted' }),
      ),
    );
  } else if (item.resolution === 'open-tab') {
    body.append(
      div('note', [
        text(
          'p',
          '',
          item.kind === 'security'
            ? 'Referral Scout never solves security checks. Complete it in the open tab, then click Done — resume.'
            : 'Sign in on the employer portal tab, then click Done — resume so Referral Scout continues automatically.',
        ),
      ]),
    );
    action.append(
      button('Open tab', 'btn btn-sm', () => ctx.run({ kind: 'campaign', action: 'open', id: item.affected[0]!.applicationId })),
      button('Done — resume', 'btn btn-primary btn-sm', () =>
        ctx.run({ kind: 'campaign', action: 'resolve', exceptionId: item.id, saveToBank: false, then: 'resume' }),
      ),
      button('Skip', 'btn btn-ghost btn-sm', () => ctx.run({ kind: 'campaign', action: 'skip', id: item.affected[0]!.applicationId })),
    );
  } else if (item.resolution === 'review') {
    body.append(
      div('note note-violet', [
        text('p', '', 'Every field is filled and waiting for your final check on the application page before Submit is pressed.'),
      ]),
    );
    action.append(
      button('Open application', 'btn btn-sm', () => ctx.run({ kind: 'campaign', action: 'open', id: item.affected[0]!.applicationId })),
      button('Reviewed', 'btn btn-primary btn-sm', () =>
        ctx.run({ kind: 'campaign', action: 'resolve', exceptionId: item.id, saveToBank: false, then: 'resume' }),
      ),
      button('Skip', 'btn btn-ghost btn-sm', () => ctx.run({ kind: 'campaign', action: 'skip', id: item.affected[0]!.applicationId })),
    );
  } else {
    action.append(
      button('Retry', 'btn btn-primary btn-sm', () => ctx.run({ kind: 'campaign', action: 'retry', id: item.affected[0]!.applicationId })),
      button('Open page', 'btn btn-sm', () => ctx.run({ kind: 'campaign', action: 'open', id: item.affected[0]!.applicationId })),
      button('Skip', 'btn btn-ghost btn-sm', () => ctx.run({ kind: 'campaign', action: 'skip', id: item.affected[0]!.applicationId })),
    );
  }

  return div(urgent ? 'inbox-item urgent' : 'inbox-item', [
    div('inbox-item-head', [pill(item.kindLabel, TONE[item.kind] ?? 'grey')]),
    body,
    action,
  ]);
}

export function needsYou(ctx: Ctx): HTMLElement {
  const { inbox, inboxCounts, factSections, completeness, campaign } = ctx.view;
  if (!campaign)
    return emptyState({
      icon: 'bell',
      title: 'No campaign yet',
      description: 'Questions from your applications collect here once a campaign is running.',
      action: button('Create a campaign', 'btn btn-primary', () => ctx.go('setup')),
    });

  // Only until the finished list has been looked at once: after that it is a list to work through, not a blocker.
  const choosingJobs = !!ctx.workspace?.jobSearch?.unseen;
  const applyTask = ctx.persistedTasks?.apply_autofill;
  const activeTabBlocker = !!applyTask && (applyTask.status === 'waiting' || applyTask.status === 'error');
  const openCount = inboxCounts.open + (activeTabBlocker ? 1 : 0);
  const inboxCard = card('Needs you inbox', {
    sub: 'Exceptions are isolated; unrelated applications carry on.',
    link: openCount ? pill(`${openCount} open`, 'amber') : pill('All clear', 'green'),
    body: [
      activeTabBlocker
        ? div('inbox-item urgent', [
            div('inbox-item-head', [pill(applyTask.status === 'error' ? 'Paused on tab' : 'Needs input on page', 'amber')]),
            div('', [text('div', 'rule-name', applyTask.label), applyTask.detail ? text('div', 'rule-note', applyTask.detail) : null]),
            div('inline', [
              button('Inspect active tab →', 'btn btn-primary btn-sm', () => {
                if (applyTask.tabId !== undefined || applyTask.tabUrl) {
                  void chrome.runtime
                    .sendMessage({
                      kind: 'surface',
                      action: 'focus-tab',
                      ...(applyTask.tabId !== undefined ? { tabId: applyTask.tabId } : {}),
                      ...(applyTask.tabUrl ? { url: applyTask.tabUrl } : {}),
                    })
                    .catch(() => {
                      if (applyTask.tabUrl) ctx.openExternal(applyTask.tabUrl);
                    });
                }
              }),
            ]),
          ])
        : null,
      choosingJobs
        ? div('banner banner-note', [
            pill('Outreach search', 'violet'),
            text(
              'span',
              '',
              `Your search found ${ctx.workspace!.jobSearch!.undecided ?? ctx.workspace!.jobSearch!.found} jobs. Best matches are at the top.`,
            ),
            button('See the jobs →', 'btn btn-sm btn-primary', () => ctx.go('jobs')),
          ])
        : null,
      inbox.length
        ? div(
            '',
            inbox.map(i => itemCard(i, ctx)),
          )
        : !activeTabBlocker
          ? emptyState({
              icon: 'check',
              title: 'Nothing is waiting on you',
              description: 'The queue will bring anything it cannot decide for itself here.',
            })
          : null,
    ],
  });

  const bank = card('Candidate Answer Bank', {
    sub: 'One verified profile, reused across applications.',
    body: [
      div('bank-head', [
        div('', [
          text('div', 'bank-count', `${completeness.complete} / ${completeness.total}`),
          text('div', 'cell-muted', 'common facts complete'),
        ]),
        text(
          'div',
          'cell-muted',
          completeness.missing.length
            ? `${plural(completeness.missing.length, 'core fact')} still to confirm`
            : 'Every core fact is confirmed.',
        ),
      ]),
      ...factSections.map(s =>
        div('section-row', [
          div('', [text('div', 'rule-name', s.label), text('div', 'rule-note', `${s.filled} of ${s.total} saved`)]),
          div('', [
            pill(
              s.status === 'verified'
                ? 'Verified'
                : s.status === 'stale'
                  ? 'Needs refresh'
                  : s.status === 'empty'
                    ? 'Not started'
                    : 'Needs review',
              s.status === 'verified' ? 'green' : s.status === 'stale' ? 'red' : s.status === 'empty' ? 'grey' : 'amber',
            ),
          ]),
        ]),
      ),
      div('note', [
        text(
          'p',
          '',
          'Only questions that mean the same thing are filled from one answer. Current pay is never reused as expected pay, and a work-authorisation answer given for one country is asked again for another.',
        ),
      ]),
    ],
  });

  return div('grid split-wide', [inboxCard, bank]);
}

export const needsYouHeader = (ctx: Ctx): { title: string; sub: string; status?: HTMLElement } => ({
  title: 'Needs you',
  sub: 'Answer a recurring fact once, resolve waiting applications, and manage your Answer Bank.',
  ...(ctx.view.inboxCounts.blocked
    ? { status: pill(`${plural(ctx.view.inboxCounts.blocked, 'application')} paused for you`, 'amber') }
    : {}),
});
