/**
 * Local stand-in DOM pages served via CDP request interception under real extension hostnames
 * (www.linkedin.com, mail.google.com, chatgpt.com) with ZERO live network traffic or real accounts.
 */

export function linkedinProfilePage({
  urlPath = '/in/ananya-sharma-rp/',
  name = 'Ananya Sharma',
  headline = 'Talent Acquisition Lead at Razorpay',
  relation = 'not-connected', // 'not-connected' | 'pending' | 'connected' | 'follow-only'
  inviteMode = 'note-available', // 'note-available' | 'upgrade-no-note' | 'email-required' | 'weekly-limit'
  noteMaxLength = 200,
  preFilledNote = '',
  messagePreFilled = '',
  existingWindowClash = false,
  withMessagingHistory = false,
  fullPageThread = false,
  hiringPostMode = false,
}) {
  const degree = relation === 'connected' ? '1st' : '2nd';
  const buttons =
    relation === 'connected'
      ? `<button type="button">Message</button><button type="button">More</button>`
      : relation === 'pending'
        ? `<button type="button" aria-label="Pending">Pending</button>`
        : relation === 'follow-only'
          ? `<button type="button">Follow</button><button type="button" aria-label="More actions">More</button>
             <div class="artdeco-dropdown__content" style="display:none" role="menu"><div role="menuitem">Report / Block</div></div>`
          : `<button type="button" id="connect-btn">Connect</button><button type="button">More</button>`;

  const messagingShadowScript = `
    (() => {
      const host = document.getElementById('interop-outlet');
      if (!host || host.shadowRoot) return;
      const sr = host.attachShadow({ mode: 'open' });
      window.__rsAuditSentMessages = [];
      window.__rsAuditInvites = [];
      sr.innerHTML = '<style>.bubble{border:1px solid #ccc;padding:10px;width:320px;background:#fff}.hidden{display:none}</style><div id="chat-area"></div>';
      const area = sr.getElementById('chat-area');

      function openChatWindow(opts) {
        const titleText = opts?.title ?? ${JSON.stringify(name)};
        const bubble = document.createElement('div');
        bubble.className = 'msg-overlay-conversation-bubble';
        bubble.setAttribute('role', 'dialog');
        bubble.setAttribute('aria-label', 'Messaging');
        bubble.innerHTML = \`
          <div class="msg-overlay-bubble-header__title">\${titleText}</div>
          \${titleText === 'New message' ? \`<span class="artdeco-pill">\${${JSON.stringify(name)}}</span>\` : ''}
          <a href="https://www.linkedin.com\${${JSON.stringify(urlPath)}}" aria-label="\${${JSON.stringify(name)}}">Profile</a>
          <div class="thread">\${opts?.historyHtml || ''}</div>
          <div class="msg-form__contenteditable" role="textbox" contenteditable="true">\${${JSON.stringify(messagePreFilled)}}</div>
          <button type="button" class="msg-send-btn">Send</button>
        \`;
        bubble.querySelector('.msg-send-btn').addEventListener('click', () => {
          const box = bubble.querySelector('[role="textbox"]');
          const val = (box.innerText || box.textContent || '').trim();
          window.__rsAuditSentMessages.push({ to: ${JSON.stringify(name)}, text: val, at: Date.now() });
          const item = document.createElement('div');
          item.className = 'msg-s-event-listitem__body';
          item.textContent = val;
          bubble.querySelector('.thread').appendChild(item);
          box.innerHTML = '';
        });
        area.appendChild(bubble);
      }

      if (${existingWindowClash}) {
        openChatWindow({ title: ${JSON.stringify(name)}, historyHtml: '' });
        openChatWindow({ title: 'Different Person Entirely', historyHtml: '' });
      }
      if (${withMessagingHistory}) {
        openChatWindow({ title: ${JSON.stringify(name)}, historyHtml: '<div class="msg-s-event-listitem__body">Hi there earlier message</div>' });
      }
      document.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (/^Message$/i.test(b.textContent.trim())) {
          if (${fullPageThread}) {
            history.pushState({}, '', '/messaging/thread/abc123/?recipient=ACoAAABBB');
            document.getElementById('fullpage-thread').style.display = 'block';
            return;
          }
          if (!area.querySelector('.msg-overlay-conversation-bubble')) openChatWindow({ title: 'New message' });
        }
        if (/^More$/i.test(b.textContent.trim())) {
          const m = document.querySelector('.artdeco-dropdown__content');
          if (m) m.style.display = 'block';
        }
        if (/^Connect$/i.test(b.textContent.trim())) {
          if ('${inviteMode}' === 'weekly-limit') {
            document.body.insertAdjacentHTML('beforeend', '<div role="dialog">You have reached the weekly invitation limit.</div>');
            return;
          }
          if (sr.getElementById('inv-modal')) return;
          const modal = document.createElement('div');
          modal.id = 'inv-modal';
          modal.setAttribute('role', 'dialog');
          if ('${inviteMode}' === 'email-required') {
            modal.innerHTML = '<label>Email</label><input type="email"><button type="button">Send</button>';
          } else {
            modal.innerHTML = \`
              <p>You can customize this invitation</p>
              <button type="button" id="add-note-btn">Add a note</button>
              <button type="button" id="send-no-note-btn">Send without a note</button>
              <button type="button" aria-label="Dismiss">Dismiss</button>
            \`;
          }
          modal.addEventListener('click', ev => {
            const btn = ev.target.closest('button');
            if (!btn) return;
            const txt = btn.textContent.trim();
            if (txt === 'Add a note') {
              modal.innerHTML = '${inviteMode}' === 'upgrade-no-note'
                ? '<p>Upgrade to Premium to add more personalized notes</p><button type="button" aria-label="Dismiss">Dismiss</button>'
                : \`<p>Add a note to your invitation</p><textarea name="message" maxlength="${noteMaxLength}">${preFilledNote}</textarea><button type="button">Send</button><button type="button" aria-label="Dismiss">Dismiss</button>\`;
              return;
            }
            if (btn.getAttribute('aria-label') === 'Dismiss') {
              modal.remove();
              return;
            }
            if (/^Send/i.test(txt)) {
              const ta = modal.querySelector('textarea');
              window.__rsAuditInvites.push({ url: location.href, note: ta ? ta.value : null, noteSent: !!ta, button: txt });
              modal.remove();
              const cb = document.getElementById('connect-btn');
              if (cb) cb.textContent = 'Pending';
              document.body.insertAdjacentHTML('beforeend', '<div role="status">Invitation sent to ${name.split(' ')[0]}</div>');
            }
          });
          sr.appendChild(modal);
        }
      });
    })();
  `;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${name} | LinkedIn</title></head><body>
    <main>
      <section class="pv-top-card" componentkey="com.linkedin.sdui.profile.Topcard" style="padding:16px">
        <a href="https://www.linkedin.com${urlPath}"><h1>${name}</h1></a>
        <div class="text-body-medium">${headline}</div>
        <a href="https://www.linkedin.com${urlPath}overlay/contact-info/">Contact info</a>
        <p>${degree}</p>
        <div>${buttons}</div>
      </section>
      <div id="fullpage-thread" style="display:none">
        <div class="msg-entity-lockup__entity-title">${name}</div>
        <a class="msg-thread__link-to-profile" href="https://www.linkedin.com/in/ACoAAABBB/">${name}</a>
        <div class="msg-form__contenteditable" role="textbox" contenteditable="true"></div>
        <button type="button">Send</button>
      </div>
      ${hiringPostMode ? `<article data-urn="urn:li:activity:999"><div class="feed-shared-actor__name">${name}</div><div class="feed-shared-text">We are hiring a Product Management Intern at FinEdge! Send your CV to talent@finedge.io or DM me.</div><button aria-label="Open control menu">More</button></article>` : ''}
    </main>
    <div id="interop-outlet"></div>
    <script>${messagingShadowScript}</script>
  </body></html>`;
}

export function gmailStandinPage({
  signedInEmail = 'arpit.audit@gmail.com',
  preOpenedComposeWrongRecipient = '',
  autoSignatureHtml = '',
  threads = [],
}) {
  const rowsHtml = threads
    .map(
      t => `<tr class="zA ${t.unread ? 'zE' : ''}" data-legacy-thread-id="${t.threadId}">
        <td class="yW"><span name="${t.fromName}" email="${t.fromEmail}">${t.fromName}</span></td>
        <td class="y6"><span class="bog">${t.subject}</span><span class="y2"> - ${t.snippet}</span></td>
        <td class="xW"><span title="${t.dateText}">${t.dateText}</span></td>
      </tr>`,
    )
    .join('\n');

  const preDialog = preOpenedComposeWrongRecipient
    ? `<div role="dialog" class="compose-dlg" style="border:1px solid #999;padding:8px">
        <div aria-label="To"><span data-hovercard-id="${preOpenedComposeWrongRecipient}" email="${preOpenedComposeWrongRecipient}">${preOpenedComposeWrongRecipient}</span><input aria-label="To recipients" type="text"></div>
        <input name="subjectbox" aria-label="Subject" value="Old Subject">
        <div role="textbox" aria-label="Message Body" contenteditable="true">${autoSignatureHtml}</div>
        <div role="button" aria-label="Send">Send</div>
        <button type="button" aria-label="Save & close">Close</button>
      </div>`
    : '';

  return `<!doctype html><html><head><meta charset="utf-8"><title>Gmail — ${signedInEmail}</title></head><body>
    <a aria-label="Google Account: Arpit (${signedInEmail})" href="#acct">Account</a>
    <input aria-label="Search mail" type="text">
    <div role="button" gh="cm" aria-label="Compose" id="gmail-compose-btn" tabindex="0">Compose</div>
    <div role="main"><table role="grid">${rowsHtml}</table></div>
    <div id="thread-view"></div>
    <div id="compose-host">${preDialog}</div>
    <div id="toast-host"></div>
    <script>
      window.__rsAuditGmailSent = [];
      const sig = ${JSON.stringify(autoSignatureHtml)};
      const threadsData = ${JSON.stringify(threads)};
      document.getElementById('gmail-compose-btn').addEventListener('click', () => {
        const d = document.createElement('div');
        d.setAttribute('role', 'dialog');
        d.className = 'compose-dlg';
        d.innerHTML = \`
          <div><input aria-label="To recipients" type="text"></div>
          <input name="subjectbox" aria-label="Subject">
          <div role="textbox" aria-label="Message Body" contenteditable="true">\${sig}</div>
          <div role="button" aria-label="Send" tabindex="0">Send</div>
          <div role="button" aria-label="Save & close" tabindex="0">Close</div>
        \`;
        wireDialog(d);
        document.getElementById('compose-host').appendChild(d);
      });
      function wireDialog(d) {
        const toInput = d.querySelector('[aria-label="To recipients"]');
        if (toInput) {
          toInput.addEventListener('keydown', e => {
            if (e.key === 'Enter' && toInput.value.trim()) {
              const chip = document.createElement('span');
              chip.setAttribute('email', toInput.value.trim());
              chip.setAttribute('data-hovercard-id', toInput.value.trim());
              chip.textContent = toInput.value.trim();
              toInput.parentElement.insertBefore(chip, toInput);
              toInput.value = '';
            }
          });
        }
        const sendBtn = d.querySelector('[aria-label="Send"]');
        if (sendBtn) sendBtn.addEventListener('click', () => {
          const chips = [...d.querySelectorAll('span[email]')].map(s => s.getAttribute('email'));
          const sub = d.querySelector('input[name="subjectbox"]')?.value || '';
          const body = d.querySelector('[role="textbox"]')?.innerText || '';
          window.__rsAuditGmailSent.push({ chips, toRaw: toInput?.value || '', sub, body, at: Date.now() });
          d.remove();
          document.getElementById('toast-host').innerHTML = '<div role="alert">Message sent. Undo View message</div>';
        });
        const closeBtn = d.querySelector('[aria-label*="close" i]');
        if (closeBtn) closeBtn.addEventListener('click', () => d.remove());
      }
      document.querySelectorAll('.compose-dlg').forEach(wireDialog);
      document.querySelectorAll('tr.zA').forEach(row => {
        row.addEventListener('click', () => {
          const tid = row.getAttribute('data-legacy-thread-id');
          const t = threadsData.find(x => x.threadId === tid);
          if (!t) return;
          document.getElementById('thread-view').innerHTML = '<h2 class="hP">' + t.subject + '</h2>' +
            t.messages.map(m => '<div class="adn ads" data-message-id="' + m.id + '"><span class="gD" name="' + m.fromName + '" email="' + m.fromEmail + '">' + m.fromName + '</span><span class="g3" title="' + m.dateText + '">' + m.dateText + '</span><div class="a3s">' + m.bodyHtml + '</div></div>').join('');
        });
      });
    </script>
  </body></html>`;
}

export function chatgptStandinPage({
  mode = 'normal',
  replyJson = '{"text":"Hi Ananya, applying for PM at Razorpay. Would love to connect."}',
}) {
  const rateBanner =
    mode === 'rate_limit'
      ? `<div role="alert" class="text-token-text-error">You've reached your usage limit for GPT-4o. Please try again later.</div>`
      : '';
  const loginBanner = mode === 'signed_out' ? `<button type="button" data-testid="login-button">Log in</button>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>ChatGPT</title></head><body>
    ${rateBanner}
    ${loginBanner}
    <main id="thread"></main>
    ${
      mode === 'signed_out'
        ? ''
        : `<form>
            <div id="prompt-textarea" class="ProseMirror" role="textbox" contenteditable="true"></div>
            <button type="button" data-testid="send-button" aria-label="Send prompt">Send</button>
          </form>`
    }
    <script>
      window.__rsAuditPrompts = [];
      const replyPayload = ${JSON.stringify(replyJson)};
      const btn = document.querySelector('[data-testid="send-button"]');
      if (btn) btn.addEventListener('click', () => {
        const ed = document.getElementById('prompt-textarea');
        const promptText = ed ? (ed.innerText || ed.textContent || '') : '';
        window.__rsAuditPrompts.push(promptText);
        if (ed) ed.innerHTML = '';
        if ('${mode}' === 'rate_limit') return;
        const thread = document.getElementById('thread');
        const userDiv = document.createElement('div');
        userDiv.setAttribute('data-message-author-role', 'user');
        userDiv.setAttribute('data-turn', 'user');
        userDiv.textContent = promptText;
        thread.appendChild(userDiv);
        setTimeout(() => {
          const asst = document.createElement('div');
          asst.setAttribute('data-message-author-role', 'assistant');
          asst.setAttribute('data-turn', 'assistant');
          asst.innerHTML = '<div class="markdown"></div>';
          const md = asst.querySelector('.markdown');
          thread.appendChild(asst);
          if ('${mode}' === 'empty_reply') return;
          md.textContent = replyPayload;
        }, 120);
      });
    </script>
  </body></html>`;
}
