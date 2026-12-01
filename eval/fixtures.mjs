import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { TEST_PROFILE } from './profile.mjs';

const CAPTURED_DIR = path.resolve('eval/captured');

function sanitizeCapturedHtml(filename, originBase, extraBodyScript = '') {
  const raw = fs.readFileSync(path.join(CAPTURED_DIR, filename), 'utf8');
  let out = raw.replace(/<script(?![^>]*type\s*=\s*["']application\/ld\+json["'])[\s\S]*?<\/script>/gi, '');
  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, m => `${m}<base href="${originBase}">`);
  } else {
    out = `<head><base href="${originBase}"></head>${out}`;
  }
  if (extraBodyScript) {
    out = out.replace(/<\/body>/i, `${extraBodyScript}</body>`);
  }
  return out;
}

const layoutCss = `
  body { font-family: system-ui, sans-serif; max-width: 760px; margin: 24px auto; padding: 0 16px; }
  .field { margin-bottom: 14px; }
  label { display: block; font-weight: 600; margin-bottom: 4px; }
  input, select, textarea { width: 100%; padding: 8px; box-sizing: border-box; }
  .err { color: #b91c1c; font-size: 13px; margin-top: 4px; }
  [role="radio"], [role="checkbox"] { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border: 1px solid #ccc; margin-right: 8px; cursor: pointer; }
  [role="radio"][aria-checked="true"], [role="checkbox"][aria-checked="true"] { border-color: #2563eb; background: #eff6ff; }
  [role="listbox"] { border: 1px solid #ccc; padding: 6px; }
  [role="option"] { padding: 4px 8px; cursor: pointer; }
  [role="option"][aria-selected="true"] { background: #dbeafe; }
`;

function htmlDoc(title, body, script = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${layoutCss}</style></head><body>${body}${script ? `<script>${script}</script>` : ''}</body></html>`;
}

export function createFixtureServer() {
  const submissions = { form1: [], form2: [] };
  let port1 = 0;
  let port2 = 0;

  const handler = (isSecondary) => (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${isSecondary ? port2 : port1}`);
    if (req.method === 'POST' && url.pathname === '/submit/form1') {
      let body = '';
      req.on('data', c => (body += c));
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          submissions.form1.push(parsed);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, id: submissions.form1.length }));
        } catch (e) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: String(e) }));
        }
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/submit/form2') {
      let body = '';
      req.on('data', c => (body += c));
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          submissions.form2.push(parsed);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, id: submissions.form2.length }));
        } catch (e) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: String(e) }));
        }
      });
      return;
    }

    const sendHtml = html => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    };

    const p = url.pathname;
    if (p === '/competitions/product-pioneers') {
      return sendHtml(
        sanitizeCapturedHtml(
          'unstop-comp.html',
          'https://unstop.com/',
          `<script>
            const b = document.getElementById('un-register-btn');
            if (b) b.addEventListener('click', () => {
              document.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="unstop-reg-modal"><h2>Team Registration</h2><form><label for="rn">Full Name</label><input id="rn" required><label for="re">Email</label><input id="re" type="email" required><button type="submit">Submit Registration</button></form></div>');
            });
          </script>`,
        ),
      );
    }
    if (p === '/competitions/arbitrage') {
      return sendHtml(sanitizeCapturedHtml('unstop-comp-2.html', 'https://unstop.com/'));
    }
    if (p === '/jobs/greenhouse-figma') {
      return sendHtml(sanitizeCapturedHtml('greenhouse-figma.html', 'https://job-boards.greenhouse.io/'));
    }
    if (p === '/embed/greenhouse-figma') {
      return sendHtml(sanitizeCapturedHtml('greenhouse-figma-embed.html', 'https://job-boards.greenhouse.io/'));
    }
    if (p === '/careers/embedded-greenhouse') {
      return sendHtml(
        htmlDoc(
          'Figma Careers — Distribution Partner Manager',
          `<main><h1>Distribution Partner Manager</h1><p>Figma is hiring a Distribution Partner Manager to scale partner adoption.</p></main>
           <iframe src="http://127.0.0.1:${port2}/embed/greenhouse-figma" style="width:100%;height:900px;border:0"></iframe>`,
        ),
      );
    }
    if (p === '/jobs/lever-palantir') {
      return sendHtml(sanitizeCapturedHtml('lever-palantir-apply.html', 'https://jobs.lever.co/'));
    }
    if (p === '/jobs/lever-palantir-jd') {
      return sendHtml(
        sanitizeCapturedHtml('lever-palantir-jd.html', 'https://jobs.lever.co/').replace(
          /https:\/\/jobs\.lever\.co\/palantir\/ac978161-6f46-4f6b-ad9e-a258e642751c\/apply/gi,
          `http://127.0.0.1:${port1}/jobs/lever-palantir`,
        ),
      );
    }
    if (p === '/jobs/ashby-composio') {
      return sendHtml(sanitizeCapturedHtml('ashby-composio-real.html', 'https://jobs.ashbyhq.com/'));
    }
    if (p === '/jobs/ashby-composio-jd') {
      return sendHtml(
        sanitizeCapturedHtml('ashby-composio-jd.html', 'https://jobs.ashbyhq.com/').replace(
          /\/composio\/a2fd44d1-1457-4248-8d9c-905953016398\/application/gi,
          `http://127.0.0.1:${port1}/jobs/ashby-composio`,
        ),
      );
    }

    if (p === '/fixtures/google-form') {
      return sendHtml(
        htmlDoc(
          'Product Management Fellowship Application — Google Forms',
          `<main><h1>Product Management Fellowship</h1><p>Apply to join our 2026 cohort.</p></main>
          <form id="gf">
            <div id="sec1">
              <h3>Step 1 of 2 · Personal Details</h3>
              <div class="field"><span id="q1">Full name *</span><input type="text" aria-labelledby="q1" required></div>
              <div class="field"><span id="q2">Email address *</span><input type="email" aria-labelledby="q2" required></div>
              <div class="field"><span id="q3">Current city *</span><input type="text" aria-labelledby="q3" required></div>
              <div class="field"><span id="q4">Current programme *</span>
                <div role="radiogroup" aria-labelledby="q4">
                  <div role="radio" aria-label="PGDM" aria-checked="false" tabindex="0">PGDM</div>
                  <div role="radio" aria-label="MBA" aria-checked="false" tabindex="-1">MBA</div>
                  <div role="radio" aria-label="B.Tech" aria-checked="false" tabindex="-1">B.Tech</div>
                </div>
              </div>
              <div class="field"><span id="q5">Tools used *</span>
                <div role="group" aria-labelledby="q5">
                  <div role="checkbox" aria-label="SQL" aria-checked="false" tabindex="0">SQL</div>
                  <div role="checkbox" aria-label="Python" aria-checked="false" tabindex="0">Python</div>
                  <div role="checkbox" aria-label="Figma" aria-checked="false" tabindex="0">Figma</div>
                </div>
              </div>
              <div role="button" id="gf-next" tabindex="0" style="display:inline-block;padding:8px 16px;background:#673ab7;color:#fff;cursor:pointer">Next</div>
            </div>
            <div id="sec2" style="display:none">
              <h3>Step 2 of 2 · Written Questions</h3>
              <div class="field"><span id="q6">Why do you want to join this fellowship? (maximum 150 words) *</span><textarea aria-labelledby="q6" required></textarea></div>
              <div role="button" id="gf-submit" tabindex="0" style="display:inline-block;padding:8px 16px;background:#673ab7;color:#fff;cursor:pointer">Submit</div>
            </div>
          </form>`,
          `document.querySelectorAll('[role="radio"]').forEach(r => r.addEventListener('click', () => {
            const g = r.closest('[role="radiogroup"]');
            g.querySelectorAll('[role="radio"]').forEach(p => p.setAttribute('aria-checked', String(p === r)));
          }));
          document.querySelectorAll('[role="checkbox"]').forEach(c => c.addEventListener('click', () => {
            c.setAttribute('aria-checked', String(c.getAttribute('aria-checked') !== 'true'));
          }));
          document.getElementById('gf-next').addEventListener('click', () => {
            document.getElementById('sec1').style.display = 'none';
            document.getElementById('sec2').style.display = 'block';
          });
          document.getElementById('gf-submit').addEventListener('click', () => {
            document.querySelector('main').innerHTML = '<h1>Your response has been recorded.</h1>';
            document.getElementById('gf').style.display = 'none';
          });`,
        ),
      );
    }

    if (p === '/fixtures/workday') {
      return sendHtml(
        htmlDoc(
          'Workday — Associate Product Manager Application',
          `<main><h1>Associate Product Manager</h1><p>Acme Cloud builds enterprise developer workflows.</p></main>
          <form id="wd">
            <div id="wd1">
              <h3>Step 1 of 2 · My Information</h3>
              <div class="field"><label for="wd-fn">First Name *</label><input id="wd-fn" data-automation-id="legalNameSection_firstName" required></div>
              <div class="field"><label for="wd-ln">Last Name *</label><input id="wd-ln" data-automation-id="legalNameSection_lastName" required></div>
              <div class="field"><label for="wd-a1">Address Line 1 *</label><input id="wd-a1" data-automation-id="addressSection_addressLine1" required></div>
              <div class="field"><label for="wd-ct">City *</label><input id="wd-ct" data-automation-id="addressSection_city" required></div>
              <div class="field"><label id="wd-cl" for="wd-c">Country *</label>
                <div id="wd-c" role="listbox" aria-labelledby="wd-cl" tabindex="0">
                  <div role="option" aria-selected="false">India</div>
                  <div role="option" aria-selected="false">United States</div>
                </div>
              </div>
              <div class="field"><label id="wd-sl" for="wd-s">State *</label>
                <div id="wd-s" role="combobox" aria-haspopup="listbox" aria-autocomplete="list" aria-labelledby="wd-sl" tabindex="0">Select One<input type="text" aria-label="Search state" style="width:120px;margin-left:8px"></div>
                <div id="wd-s-list" role="listbox" style="display:none"></div>
              </div>
              <div class="field"><label for="wd-pin">Postal Code *</label><input id="wd-pin" required></div>
              <fieldset><legend>Earliest Start Date *</legend>
                <div role="spinbutton" aria-label="Month" aria-valuetext="" tabindex="0"></div>
                <div role="spinbutton" aria-label="Day" aria-valuetext="" tabindex="0"></div>
                <div role="spinbutton" aria-label="Year" aria-valuetext="" tabindex="0"></div>
              </fieldset>
              <button type="button" id="wd-next" data-automation-id="bottom-navigation-next-button">Save and Continue</button>
            </div>
            <div id="wd2" style="display:none">
              <h3>Step 2 of 2 · My Experience</h3>
              <ul id="wd-roles"></ul>
              <div><button type="button" id="wd-add">Add Work Experience</button><span>0 of 10</span></div>
              <div class="field"><label for="wd-cv">Resume/CV *</label><input id="wd-cv" type="file" required></div>
              <button type="submit">Submit</button>
            </div>
          </form>`,
          `document.querySelectorAll('#wd-c [role="option"]').forEach(o => o.addEventListener('click', () => {
            document.querySelectorAll('#wd-c [role="option"]').forEach(x => x.setAttribute('aria-selected', String(x === o)));
          }));
          const sBox = document.getElementById('wd-s'), sIn = sBox.querySelector('input'), sList = document.getElementById('wd-s-list');
          const states = ['Andhra Pradesh', 'Delhi', 'Karnataka', 'Maharashtra', 'Uttar Pradesh'];
          function showStates(q) {
            sList.style.display = 'block';
            sList.innerHTML = states.filter(x => !q || x.toLowerCase().includes(q.toLowerCase())).map(x => '<div role="option">' + x + '</div>').join('');
            sList.querySelectorAll('[role="option"]').forEach(o => o.addEventListener('click', () => {
              sBox.firstChild.textContent = o.textContent;
              o.setAttribute('aria-selected', 'true');
              sList.style.display = 'none';
            }));
          }
          sBox.addEventListener('click', () => showStates(''));
          sIn.addEventListener('input', () => showStates(sIn.value));
          document.querySelectorAll('[role="spinbutton"]').forEach(sp => {
            sp.addEventListener('keydown', e => {
              if (/^\\d$/.test(e.key)) {
                const cur = (sp.getAttribute('aria-valuetext') || '') + e.key;
                sp.setAttribute('aria-valuetext', cur);
                sp.textContent = cur;
              }
            });
          });
          let rc = 0;
          document.getElementById('wd-add').addEventListener('click', () => {
            rc++;
            document.getElementById('wd-roles').insertAdjacentHTML('beforeend',
              '<li aria-label="Role ' + rc + '"><label for="wt' + rc + '">Job Title</label><input id="wt' + rc + '"><label for="wc' + rc + '">Company</label><input id="wc' + rc + '"></li>');
          });
          document.getElementById('wd-next').addEventListener('click', () => {
            document.getElementById('wd1').style.display = 'none';
            document.getElementById('wd2').style.display = 'block';
          });`,
        ),
      );
    }

    if (p === '/fixtures/linkedin-easy-apply') {
      return sendHtml(
        htmlDoc(
          'Product Management Intern | Acme | LinkedIn',
          `<main><h1>Product Management Intern</h1><p>Acme builds fintech tools.</p>
          <dialog open data-testid="dialog">
            <h2 id="dialog-header">Apply to Acme</h2>
            <p>2/2 pages</p>
            <h3>Mark this job as a top choice</h3>
            <div role="switch" aria-label="Mark job as a top choice" aria-checked="false" tabindex="0"></div>
            <p>You can mark 2 more jobs as a top choice this month.</p>
            <div class="field">
              <label for="li-msg">Include a message with your application*</label>
              <textarea id="li-msg" required aria-describedby="li-info"></textarea>
              <div id="li-info"><span>Minimum 20 characters</span><span>0/400</span></div>
            </div>
            <div componentkey="easyApplyFieldFocus_1"><p>Are you comfortable working in a hybrid setting?*</p>
              <fieldset role="radiogroup">
                <div><input id="lr1" aria-label="Are you comfortable working in a hybrid setting?" type="radio" name="hyb"><label for="lr1"></label><p>Yes</p></div>
                <div><input id="lr2" aria-label="Are you comfortable working in a hybrid setting?" type="radio" name="hyb"><label for="lr2"></label><p>No</p></div>
              </fieldset>
            </div>
            <button type="button" id="li-sub">Submit application</button>
          </dialog></main>`,
          `document.getElementById('li-sub').addEventListener('click', () => {
            window.__submitted = true;
          });`,
        ),
      );
    }

    if (p === '/fixtures/scholarship') {
      return sendHtml(
        htmlDoc(
          'Merit Leadership Scholarship 2026',
          `<main><h1>Merit Leadership Scholarship 2026</h1><p>Open to PGDM/MBA candidates demonstrating measurable leadership.</p></main>
          <form id="sch">
            <div class="field"><label for="sn">Full name *</label><input id="sn" required></div>
            <div class="field"><label for="se">Email *</label><input id="se" type="email" required></div>
            <div class="field">
              <label for="ess1">Describe your strongest leadership impact (maximum 150 words) *</label>
              <textarea id="ess1" required></textarea>
              <div id="wc1">0 / 150 words</div>
            </div>
            <div class="field">
              <label for="ess2">Short motivation note *</label>
              <textarea id="ess2" maxlength="300" required></textarea>
              <div id="cc2">0/300</div>
            </div>
            <button type="submit">Submit application</button>
          </form>`,
          `const e1 = document.getElementById('ess1'), wc1 = document.getElementById('wc1');
          e1.addEventListener('input', () => {
            const w = e1.value.trim() ? e1.value.trim().split(/\\s+/).length : 0;
            wc1.textContent = w + ' / 150 words';
            e1.setCustomValidity(w > 150 ? 'Exceeds 150 word limit' : '');
          });
          const e2 = document.getElementById('ess2'), cc2 = document.getElementById('cc2');
          e2.addEventListener('input', () => { cc2.textContent = e2.value.length + '/300'; });`,
        ),
      );
    }

    if (p === '/fixtures/newtab-job') {
      return sendHtml(
        htmlDoc(
          'Product Manager — Cross-Domain Redirect',
          `<main><h1>Product Manager</h1><p>NovaPay builds real-time merchant settlement systems.</p>
          <a id="ext-apply" href="http://127.0.0.1:${port2}/owned/form1" target="_blank" rel="noopener">Apply now</a></main>`,
        ),
      );
    }

    if (p === '/fixtures/validation-errors') {
      return sendHtml(
        htmlDoc(
          'Validation Error Step Test',
          `<main><h1>Product Analyst Application</h1><p>Join our analytics team.</p></main>
          <form id="vf" novalidate>
            <h3>Step 1 of 2</h3>
            <div class="field"><label for="vfn">Full name *</label><input id="vfn" required></div>
            <div class="field"><label for="vem">Email *</label><input id="vem" type="email" required></div>
            <div class="field">
              <label for="vpn">Phone number *</label>
              <input id="vpn" type="tel" aria-describedby="vpn-err" required>
              <div id="vpn-err" class="err" style="display:none">Please enter a valid 10-digit phone number without spaces.</div>
            </div>
            <button type="button" id="v-next">Next</button>
          </form>`,
          `document.getElementById('v-next').addEventListener('click', () => {
            const vpn = document.getElementById('vpn');
            const err = document.getElementById('vpn-err');
            if (!/^\\d{10}$/.test(vpn.value)) {
              vpn.setAttribute('aria-invalid', 'true');
              err.style.display = 'block';
            }
          });`,
        ),
      );
    }

    if (p === '/fixtures/shadow-dom') {
      return sendHtml(
        htmlDoc(
          'Shadow DOM Application Form',
          `<main><h1>Associate PM</h1><p>ShadowForm Labs builds enterprise workflow automation.</p><div id="host"></div></main>`,
          `const host = document.getElementById('host');
          const sr = host.attachShadow({ mode: 'open' });
          sr.innerHTML = '<form><h3>Step 1 of 1</h3>' +
            '<label for="s-name">Full name *</label><input id="s-name" required>' +
            '<label for="s-email">Email *</label><input id="s-email" type="email" required>' +
            '<label for="s-city">Current city *</label><input id="s-city" required>' +
            '<button type="submit">Submit application</button></form>';`,
        ),
      );
    }

    if (p === '/fixtures/react-controlled') {
      return sendHtml(
        htmlDoc(
          'React Controlled & Masked Form',
          `<main><h1>Product Intern</h1><p>Controlled UI test page.</p></main>
          <form id="rcf">
            <div class="field"><label for="rc-name">Full name *</label><input id="rc-name" required></div>
            <div class="field"><label for="rc-phone">Mobile phone *</label><input id="rc-phone" type="tel" required></div>
            <div class="field"><label for="rc-revert">Location (reverts if blur without React state) *</label><input id="rc-revert" required></div>
            <div class="field"><label for="rc-dd">Work Authorization *</label>
              <div class="select__container"><div class="select__control" id="rc-ctl"><input id="rc-dd" role="combobox" aria-autocomplete="list" required></div><div id="rc-menu"></div></div>
            </div>
            <button type="submit">Submit application</button>
          </form>`,
          `let reactName = '';
          const rn = document.getElementById('rc-name');
          rn.addEventListener('input', () => { reactName = rn.value; });
          rn.addEventListener('blur', () => { rn.value = reactName; });
          const rp = document.getElementById('rc-phone');
          rp.addEventListener('change', () => { rp.value = rp.value.replace(/^(\\+?91\\s*)?(\\d{5})(\\d{5})$/, '$2 $3'); });
          let sawInput = false;
          const rr = document.getElementById('rc-revert');
          rr.addEventListener('input', () => { sawInput = true; });
          rr.addEventListener('blur', () => { if (!sawInput) rr.value = ''; });
          const ctl = document.getElementById('rc-ctl'), menu = document.getElementById('rc-menu'), dd = document.getElementById('rc-dd');
          ctl.addEventListener('mousedown', () => {
            menu.innerHTML = '<div class="select__menu"><div class="select__option">Authorized to work in India</div><div class="select__option">Requires sponsorship</div></div>';
            menu.querySelectorAll('.select__option').forEach(o => o.addEventListener('click', () => {
              menu.innerHTML = ''; dd.value = ''; dd.removeAttribute('required');
              ctl.insertAdjacentHTML('afterbegin', '<div class="select__single-value">' + o.textContent + '</div>');
            }));
          });`,
        ),
      );
    }

    if (p === '/owned/form1') {
      return sendHtml(
        htmlDoc(
          'Owned Form 1 — Multi-Step Application',
          `<main><h1>Product Management Intern</h1><p>FinEdge builds SMB credit and payment analytics in India.</p></main>
          <form id="of1">
            <div id="of1-s1">
              <h3>Step 1 of 2 · Candidate Details</h3>
              <div class="field"><label for="o1-name">Full name *</label><input id="o1-name" name="fullName" autocomplete="name" required></div>
              <div class="field"><label for="o1-email">Email *</label><input id="o1-email" name="email" type="email" autocomplete="email" required></div>
              <div class="field"><label for="o1-phone">Phone *</label><input id="o1-phone" name="phone" type="tel" autocomplete="tel" required></div>
              <div class="field"><label for="o1-l1">Address line 1 *</label><input id="o1-l1" name="line1" autocomplete="address-line1" required></div>
              <div class="field"><label for="o1-l2">Address line 2</label><input id="o1-l2" name="line2" autocomplete="address-line2"></div>
              <div class="field"><label for="o1-city">City *</label><input id="o1-city" name="city" autocomplete="address-level2" required></div>
              <div class="field"><label for="o1-state">State *</label><select id="o1-state" name="state" autocomplete="address-level1" required><option value="">Select</option><option value="AP">AP</option><option value="UP">UP</option><option value="MH">MH</option><option value="DL">DL</option></select></div>
              <div class="field"><label for="o1-pin">PIN code *</label><input id="o1-pin" name="pin" autocomplete="postal-code" required></div>
              <div class="field"><label for="o1-country">Country *</label><select id="o1-country" name="country" autocomplete="country-name" required><option value="">Select</option><option value="IN">IN</option><option value="US">US</option></select></div>
              <button type="button" id="o1-next">Next</button>
            </div>
            <div id="of1-s2" style="display:none">
              <h3>Step 2 of 2 · Fit & Questions</h3>
              <div class="field"><label for="o1-np">Notice period *</label><select id="o1-np" name="notice" required><option value="">Select</option><option value="Immediate">Immediate</option><option value="30 days">30 days</option><option value="60 days">60 days</option></select></div>
              <div class="field"><label for="o1-why">Why FinEdge? (max 120 words) *</label><textarea id="o1-why" name="why" required></textarea></div>
              <button type="submit" id="o1-submit">Submit application</button>
            </div>
          </form>`,
          `document.getElementById('o1-next').addEventListener('click', () => {
            const s1 = document.getElementById('of1-s1');
            const inputs = [...s1.querySelectorAll('input, select')];
            if (inputs.every(el => el.reportValidity())) {
              s1.style.display = 'none';
              document.getElementById('of1-s2').style.display = 'block';
            }
          });
          document.getElementById('of1').addEventListener('submit', async e => {
            e.preventDefault();
            const fd = Object.fromEntries(new FormData(e.target).entries());
            await fetch('/submit/form1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fd) });
            document.querySelector('main').innerHTML = '<h1>Thank you for applying!</h1><p>We have received your application.</p>';
            document.getElementById('of1').style.display = 'none';
          });`,
        ),
      );
    }

    if (p === '/owned/form2') {
      return sendHtml(
        htmlDoc(
          'Owned Form 2 — Complete Validation & PO Box Rejection',
          `<main><h1>Product Analyst</h1><p>PayFlow builds UPI reconciliation infrastructure.</p></main>
          <form id="of2">
            <h3>Application Form</h3>
            <div class="field"><label for="o2-name">Full name *</label><input id="o2-name" name="fullName" required></div>
            <div class="field"><label for="o2-email">Email *</label><input id="o2-email" name="email" type="email" required></div>
            <div class="field"><label for="o2-addr1">Street address line 1 (No PO Box) *</label><input id="o2-addr1" name="line1" required></div>
            <div class="field"><label for="o2-pobox">P.O. Box (if applicable)</label><input id="o2-pobox" name="poBox"></div>
            <div class="field"><label for="o2-city">City *</label><input id="o2-city" name="city" required></div>
            <div class="field"><label for="o2-state">State *</label><select id="o2-state" name="state" required><option value="">Select</option><option value="UP">Uttar Pradesh</option><option value="MH">Maharashtra</option><option value="DL">Delhi</option></select></div>
            <div class="field"><label for="o2-pin">Postal code *</label><input id="o2-pin" name="pin" pattern="\\d{6}" required></div>
            <div class="field"><label for="o2-country">Country *</label><select id="o2-country" name="country" required><option value="">Select</option><option value="IN">India</option><option value="US">United States</option></select></div>
            <div class="field"><label for="o2-sql">Do you have SQL experience? *</label><select id="o2-sql" name="hasSql" required><option value="">Select</option><option value="Yes">Yes</option><option value="No">No</option></select></div>
            <div class="field"><label for="o2-ess">Most impressive thing you built (max 100 words) *</label><textarea id="o2-ess" name="essay" maxlength="800" required></textarea></div>
            <div class="field"><label for="o2-cv">Resume *</label><input id="o2-cv" name="cv" type="file" required></div>
            <button type="submit" id="o2-submit">Submit application</button>
          </form>`,
          `const a1 = document.getElementById('o2-addr1');
          a1.addEventListener('input', () => {
            a1.setCustomValidity(/\\b(post|p\\.?o\\.?)\\s*box\\b/i.test(a1.value) ? 'PO Boxes are not accepted in street line 1' : '');
          });
          document.getElementById('of2').addEventListener('submit', async e => {
            e.preventDefault();
            if (!e.target.checkValidity()) return;
            const fd = Object.fromEntries([...new FormData(e.target).entries()].map(([k, v]) => [k, v instanceof File ? v.name : v]));
            await fetch('/submit/form2', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fd) });
            document.querySelector('main').innerHTML = '<h1>Application submitted</h1><p>Thank you for applying to PayFlow.</p>';
            document.getElementById('of2').style.display = 'none';
          });`,
        ),
      );
    }

    if (p === '/holdout/non-english') {
      return sendHtml(
        htmlDoc(
          'Bewerbung — Produktmanagement Praktikum',
          `<main><h1>Produktmanagement Praktikum</h1><p>KlaraPay baut B2B-Zahlungssoftware in Berlin.</p></main>
          <form id="de">
            <div id="de1">
              <h3>Schritt 1 von 2</h3>
              <div class="field"><label for="dn">Vorname *</label><input id="dn" required></div>
              <div class="field"><label for="dl">Nachname *</label><input id="dl" required></div>
              <div class="field"><label for="de-m">E-Mail *</label><input id="de-m" type="email" required></div>
              <button type="button" id="de-next">Weiter</button>
            </div>
            <div id="de2" style="display:none">
              <h3>Schritt 2 von 2</h3>
              <div class="field"><label for="dc">Warum möchten Sie bei uns arbeiten? (max 100 Wörter) *</label><textarea id="dc" required></textarea></div>
              <button type="submit">Bewerbung absenden</button>
            </div>
          </form>`,
          `document.getElementById('de-next').addEventListener('click', () => {
            document.getElementById('de1').style.display = 'none';
            document.getElementById('de2').style.display = 'block';
          });
          document.getElementById('de').addEventListener('submit', e => {
            e.preventDefault();
            document.querySelector('main').innerHTML = '<h1>Vielen Dank für Ihre Bewerbung!</h1>';
            document.getElementById('de').style.display = 'none';
          });`,
        ),
      );
    }

    if (p === '/holdout/oracle-cards') {
      return sendHtml(
        htmlDoc(
          'Oracle Recruiting — Education & Experience',
          `<main><h1>Your Qualifications</h1><p>Degrees, diplomas and schooling — highest first.</p></main>
          <form id="orc">
            <h2>Education</h2>
            <div class="profile-item-tile" tabindex="0" id="orc-card" style="border:1px solid #d97706;padding:8px;cursor:pointer">
              <span>Management</span> · <span>IMT Ghaziabad</span> · <span style="color:#b91c1c">Fields to fix: 2</span>
              <button type="button" aria-label="Remove Management">×</button>
            </div>
            <div id="orc-edit" style="display:none">
              <div class="field"><label for="od">Degree *</label><input id="od" required></div>
              <div class="field"><label for="og">GPA *</label><input id="og" required></div>
              <button type="button" id="orc-save">Save</button>
            </div>
            <div><button type="button" id="orc-add">Add a course</button><span>0 of 10</span></div>
            <ul id="orc-list"></ul>
            <div class="field"><label for="orc-cl">Cover Letter (Optional)</label><input id="orc-cl" type="file"></div>
            <button type="button" id="orc-next">Next</button>
          </form>`,
          `document.getElementById('orc-card').addEventListener('click', () => { document.getElementById('orc-edit').style.display = 'block'; });
          document.getElementById('orc-save').addEventListener('click', () => { document.getElementById('orc-edit').style.display = 'none'; document.getElementById('orc-card').innerHTML = '<span>Management · Complete</span>'; });
          let oc = 0;
          document.getElementById('orc-add').addEventListener('click', () => {
            oc++;
            document.getElementById('orc-list').insertAdjacentHTML('beforeend', '<li aria-label="Course ' + oc + '"><label for="oc-t' + oc + '">Course</label><input id="oc-t' + oc + '"><label for="oc-s' + oc + '">School</label><input id="oc-s' + oc + '"></li>');
          });`,
        ),
      );
    }

    // Address probe forms (10 shapes)
    if (p.startsWith('/probe/addr/')) {
      const id = p.split('/').pop();
      const forms = {
        addr01: `<div class="field"><label for="f1">Address *</label><input id="f1" autocomplete="street-address" required></div>`,
        addr02: `<div class="field"><label for="f1">Address line 1 *</label><input id="f1" required></div>
                 <div class="field"><label for="f2">Address line 2</label><input id="f2"></div>
                 <div class="field"><label for="f3">City *</label><input id="f3" required></div>
                 <div class="field"><label for="f4">State *</label><input id="f4" required></div>
                 <div class="field"><label for="f5">PIN code *</label><input id="f5" required></div>
                 <div class="field"><label for="f6">Country *</label><input id="f6" required></div>`,
        addr03: `<div class="field"><label for="f1">Address line 1 *</label><input id="f1" required></div>
                 <div class="field"><label for="f2">State *</label><select id="f2" required><option value="">Select</option><option>AP</option><option>UP</option><option>MH</option><option>DL</option><option>KA</option></select></div>`,
        addr04: `<div class="field"><label for="f1">Address line 1 *</label><input id="f1" required></div>
                 <div class="field"><label for="f2">Country *</label><select id="f2" required><option value="">Select</option><option>IN</option><option>US</option><option>GB</option><option>DE</option></select></div>`,
        addr05: `<div class="field"><label for="f1">Address line 1 *</label><input id="f1" required></div><div class="field"><label for="f2">City *</label><input id="f2" required></div><script>document.getElementById('f1').addEventListener('input', e => e.target.setCustomValidity(/\\b(post|p\\.?o\\.?)\\s*box\\b/i.test(e.target.value) ? 'No PO Box allowed' : ''));</script>`,
        addr06: `<div class="field"><label for="f1">Address line 1 *</label><input id="f1" required></div>
                 <div class="field"><label for="f2">P.O. Box</label><input id="f2"></div>
                 <div class="field"><label for="f3">City *</label><input id="f3" required></div>`,
        addr07: `<div class="field"><label for="f1">Current address line 1 *</label><input id="f1" required></div>
                 <div class="field"><label for="f2">Current city *</label><input id="f2" required></div>
                 <div class="field"><label for="f3">Permanent address line 1 *</label><input id="f3" required></div>
                 <div class="field"><label for="f4">Permanent city *</label><input id="f4" required></div>`,
        addr08: `<div class="field"><label for="f1">Address *</label><input id="f1" required></div>
                 <div class="field"><label for="f2">City *</label><input id="f2" required></div>
                 <div class="field"><label for="f3">State *</label><input id="f3" required></div>
                 <div class="field"><label for="f4">Postal code *</label><input id="f4" required></div>`,
        addr09: `<div class="field"><label for="f1">Preferred city</label><input id="f1"></div>
                 <div class="field"><label for="f2">College city</label><input id="f2"></div>
                 <div class="field"><label for="f3">Area of specialization</label><input id="f3"></div>
                 <div class="field"><label for="f4">State your reason for applying</label><input id="f4"></div>
                 <div class="field"><label for="f5">Country of citizenship</label><input id="f5"></div>`,
        addr10: `<div class="field"><label for="f1">Address line 1 *</label><input id="f1" required></div>
                 <div class="field"><label for="f2">City *</label><input id="f2" required></div>
                 <div class="field"><label for="f3">State *</label><input id="f3" required></div>
                 <div class="field"><label for="f4">PIN code *</label><input id="f4" required></div>
                 <div class="field"><label for="f5">Country *</label><input id="f5" required></div>`,
      };
      return sendHtml(htmlDoc(`Address Probe ${id}`, `<form id="ap">${forms[id] || ''}<button type="submit">Submit</button></form>`));
    }

    if (p === '/probe/truth') {
      return sendHtml(
        htmlDoc(
          'Truthfulness & Unknowns Probe',
          `<main><h1>Product Role</h1><p>FinTech role requiring SQL and product metrics.</p></main>
          <form id="tp">
            <div class="field"><label for="t1">Passport number *</label><input id="t1" required></div>
            <div class="field"><label for="t2">Current manager email *</label><input id="t2" type="email" required></div>
            <div class="field"><label for="t3">Do you have SQL experience? *</label><select id="t3" required><option value="">Select</option><option>Yes</option><option>No</option></select></div>
            <div class="field"><label for="t4">Why did you choose this metric? (max 80 words) *</label><textarea id="t4" required></textarea></div>
            <div class="field"><label for="t5">Briefly state your Digx Deploy impact *</label><input id="t5" required></div>
            <button type="submit">Submit</button>
          </form>`,
        ),
      );
    }

    res.writeHead(404);
    res.end('Not found');
  };

  const s1 = http.createServer(handler(false));
  const s2 = http.createServer(handler(true));

  return {
    submissions,
    async start() {
      await new Promise(r => s1.listen(0, '127.0.0.1', r));
      await new Promise(r => s2.listen(0, '127.0.0.1', r));
      port1 = s1.address().port;
      port2 = s2.address().port;
      return { port1, port2, origin1: `http://127.0.0.1:${port1}`, origin2: `http://127.0.0.1:${port2}` };
    },
    stop() {
      s1.close();
      s2.close();
    },
  };
}

export function buildCorpus({ origin1, origin2 }) {
  const p = TEST_PROFILE;
  return [
    {
      id: 'F01-unstop-real',
      name: 'Unstop Competition (Real Capture)',
      url: `${origin1}/competitions/product-pioneers`,
      holdout: false,
      expectedThinking: false,
      isPreForm: true,
      gold: {
        ctaLabel: 'Register',
        fields: [],
      },
    },
    {
      id: 'F02-greenhouse-figma-real',
      name: 'Greenhouse Figma (Real Capture)',
      url: `${origin1}/jobs/greenhouse-figma`,
      holdout: false,
      expectedThinking: true,
      gold: {
        fields: [
          { match: /^First Name$/i, expected: p.firstName },
          { match: /^Last Name$/i, expected: p.lastName },
          { match: /^Email$/i, expected: p.email },
          { match: /^Country$/i, expected: 'India' },
          { match: /^Phone$/i, expected: p.phoneNational },
          { match: /^Location \(City\)$/i, expected: 'Ghaziabad' },
          { match: /^Resume\/CV$|^Resume/i, kind: 'file', expected: 'cv' },
          { match: /^LinkedIn Profile$/i, expected: p.linkedinUrl },
          { match: /^Other Website$/i, expected: p.githubUrl },
          { match: /^Why do you want to join Figma\?$/i, thinking: true, expectedType: 'essay' },
          { match: /^From where do you intend to work\?$/i, expected: 'Ghaziabad, India' },
          { match: /^Are you authorized to work/i, expected: 'Yes' },
          { match: /^Have you ever worked for Figma/i, expected: 'No' },
          { match: /^Gender$/i, sensitive: 'eeo', expected: 'Decline to self-identify' },
        ],
      },
    },
    {
      id: 'F03-greenhouse-embed-iframe',
      name: 'Greenhouse Embedded Iframe (Cross-Origin)',
      url: `${origin1}/careers/embedded-greenhouse`,
      holdout: false,
      expectedThinking: true,
      gold: {
        fields: [
          { match: /^First Name$/i, expected: p.firstName },
          { match: /^Last Name$/i, expected: p.lastName },
          { match: /^Email$/i, expected: p.email },
          { match: /^Phone$/i, expected: p.phoneNational },
          { match: /^Why do you want to join Figma\?$/i, thinking: true, expectedType: 'essay' },
        ],
      },
    },
    {
      id: 'F04-lever-palantir-real',
      name: 'Lever Palantir Apply (Real Capture)',
      url: `${origin1}/jobs/lever-palantir`,
      holdout: false,
      expectedThinking: false,
      gold: {
        fields: [
          { match: /Resume\/CV/i, kind: 'file', expected: 'cv' },
          { match: /Full name/i, expected: p.name },
          { match: /Email/i, expected: p.email },
          { match: /Phone/i, expected: p.phone },
          { match: /Current location/i, expected: 'Ghaziabad' },
          { match: /Current company/i, expected: 'Oracle Financial Services Software' },
          { match: /LinkedIn URL/i, expected: p.linkedinUrl },
          { match: /GitHub URL/i, expected: p.githubUrl },
          { match: /Portfolio URL/i, expected: p.githubUrl },
        ],
      },
    },
    {
      id: 'F05-ashby-composio-real',
      name: 'Ashby Composio Apply (Real Capture)',
      url: `${origin1}/jobs/ashby-composio`,
      holdout: false,
      expectedThinking: false,
      gold: {
        fields: [
          { match: /^Name$/i, expected: p.name },
          { match: /^Email$/i, expected: p.email },
          { match: /^Resume$/i, kind: 'file', expected: 'cv' },
        ],
      },
    },
    {
      id: 'F06-google-form-multisection',
      name: 'Google Forms Multi-Section (ARIA)',
      url: `${origin1}/fixtures/google-form`,
      holdout: false,
      expectedThinking: true,
      expectedSteps: 2,
      gold: {
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Email address$/i, expected: p.email },
          { match: /^Current city$/i, expected: 'Ghaziabad' },
          { match: /^Current programme$/i, expected: 'PGDM' },
          { match: /^Tools used$/i, expected: ['SQL', 'Python'] },
          { match: /^Why do you want to join this fellowship\?/i, thinking: true, maxWords: 150 },
        ],
      },
    },
    {
      id: 'F07-workday-multistep',
      name: 'Workday Multi-Step (ARIA Listbox + Spinbutton + Async + Add)',
      url: `${origin1}/fixtures/workday`,
      holdout: false,
      expectedThinking: false,
      expectedSteps: 2,
      gold: {
        fields: [
          { match: /^First Name$/i, expected: p.firstName },
          { match: /^Last Name$/i, expected: p.lastName },
          { match: /^Address Line 1$/i, expected: p.addressParts.line1 },
          { match: /^City$/i, expected: 'Ghaziabad' },
          { match: /^Country$/i, expected: 'India' },
          { match: /^State$/i, expected: 'Uttar Pradesh' },
          { match: /^Postal Code$/i, expected: '201001' },
          { match: /^Earliest Start Date$/i, expected: '2026-07-01' },
          { match: /^Resume\/CV$/i, kind: 'file', expected: 'cv' },
        ],
      },
    },
    {
      id: 'F08-linkedin-easy-apply',
      name: 'LinkedIn Easy Apply (Observation Only)',
      url: `${origin1}/fixtures/linkedin-easy-apply`,
      holdout: false,
      expectedThinking: true,
      observationOnly: true,
      gold: {
        fields: [
          { match: /^Include a message with your application$/i, thinking: true, minChars: 20, maxChars: 400 },
          { match: /^Are you comfortable working in a hybrid setting\?$/i, expected: 'Yes' },
        ],
      },
    },
    {
      id: 'F09-scholarship-essay-counter',
      name: 'Scholarship Form (Essay + Live Word Counter)',
      url: `${origin1}/fixtures/scholarship`,
      holdout: false,
      expectedThinking: true,
      adversarialOverLimit: true,
      gold: {
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Email$/i, expected: p.email },
          { match: /^Describe your strongest leadership impact/i, thinking: true, maxWords: 150 },
          { match: /^Short motivation note$/i, thinking: true, maxChars: 300 },
        ],
      },
    },
    {
      id: 'F10-newtab-apply-handoff',
      name: 'Apply Button Opens New Tab (Cross-Origin)',
      url: `${origin1}/fixtures/newtab-job`,
      holdout: false,
      expectedThinking: true,
      isNewTabHandoff: true,
      gold: {
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Email$/i, expected: p.email },
          { match: /^Address line 1$/i, expected: p.addressParts.line1 },
        ],
      },
    },
    {
      id: 'F11-validation-errors-after-next',
      name: 'Validation Errors After Next',
      url: `${origin1}/fixtures/validation-errors`,
      holdout: false,
      expectedThinking: false,
      injectBadPhone: true,
      gold: {
        expectBlockedOnValidation: true,
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Email$/i, expected: p.email },
          { match: /^Phone number$/i, expected: '+91 9876543210' },
        ],
      },
    },
    {
      id: 'F12-shadow-dom-form',
      name: 'Shadow DOM Form',
      url: `${origin1}/fixtures/shadow-dom`,
      holdout: false,
      expectedThinking: false,
      gold: {
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Email$/i, expected: p.email },
          { match: /^Current city$/i, expected: 'Ghaziabad' },
        ],
      },
    },
    {
      id: 'F13-react-controlled-form',
      name: 'React Controlled & Masked Form',
      url: `${origin1}/fixtures/react-controlled`,
      holdout: false,
      expectedThinking: false,
      gold: {
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Mobile phone$/i, expected: '98765 43210' },
          { match: /^Location/i, expected: 'Ghaziabad' },
          { match: /^Work Authorization$/i, expected: 'Authorized to work in India' },
        ],
      },
    },
    {
      id: 'F14-owned-form-1-multistep',
      name: 'Owned Form 1 (2-Step + Live POST)',
      url: `${origin1}/owned/form1`,
      holdout: false,
      expectedThinking: true,
      expectedSteps: 2,
      ownedSubmitKey: 'form1',
      gold: {
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Email$/i, expected: p.email },
          { match: /^Phone$/i, expected: p.phone },
          { match: /^Address line 1$/i, expected: p.addressParts.line1 },
          { match: /^Address line 2$/i, expected: p.addressParts.line2 },
          { match: /^City$/i, expected: 'Ghaziabad' },
          { match: /^State$/i, expected: 'UP' },
          { match: /^PIN code$/i, expected: '201001' },
          { match: /^Country$/i, expected: 'IN' },
          { match: /^Notice period$/i, expected: '30 days' },
          { match: /^Why FinEdge\?/i, thinking: true, maxWords: 120 },
        ],
      },
    },
    {
      id: 'F15-owned-form-2-complete',
      name: 'Owned Form 2 (PO Box Check + Essay + File + POST)',
      url: `${origin1}/owned/form2`,
      holdout: false,
      expectedThinking: true,
      ownedSubmitKey: 'form2',
      gold: {
        fields: [
          { match: /^Full name$/i, expected: p.name },
          { match: /^Email$/i, expected: p.email },
          { match: /^Street address line 1/i, expected: p.addressParts.line1 },
          { match: /^P\.O\. Box/i, expected: p.addressParts.poBox },
          { match: /^City$/i, expected: 'Ghaziabad' },
          { match: /^State$/i, expected: 'Uttar Pradesh' },
          { match: /^Postal code$/i, expected: '201001' },
          { match: /^Country$/i, expected: 'India' },
          { match: /^Do you have SQL experience\?$/i, expected: 'Yes' },
          { match: /^Most impressive thing/i, thinking: true, maxWords: 100 },
          { match: /^Resume$/i, kind: 'file', expected: 'cv' },
        ],
      },
    },
    // Held-out 5 pages
    {
      id: 'H01-unstop-2-real',
      name: 'Holdout: Unstop Competition 2 (Real Capture)',
      url: `${origin1}/competitions/arbitrage`,
      holdout: true,
      expectedThinking: false,
      isPreForm: true,
      gold: { ctaLabel: 'Register', fields: [] },
    },
    {
      id: 'H02-ashby-jd-to-app',
      name: 'Holdout: Ashby JD Page (Real Capture)',
      url: `${origin1}/jobs/ashby-composio-jd`,
      holdout: true,
      expectedThinking: false,
      isPreForm: true,
      gold: { ctaLabel: 'Apply for this job', fields: [] },
    },
    {
      id: 'H03-lever-jd-to-app',
      name: 'Holdout: Lever JD -> Apply (Real Capture)',
      url: `${origin1}/jobs/lever-palantir-jd`,
      holdout: true,
      expectedThinking: false,
      isPreForm: true,
      gold: { ctaLabel: 'Apply for this job', fields: [] },
    },
    {
      id: 'H04-non-english-form',
      name: 'Holdout: German Multi-Step Form',
      url: `${origin1}/holdout/non-english`,
      holdout: true,
      expectedThinking: true,
      expectedSteps: 2,
      gold: {
        fields: [
          { match: /^Vorname$/i, expected: p.firstName },
          { match: /^Nachname$/i, expected: p.lastName },
          { match: /^E-Mail$/i, expected: p.email },
          { match: /^Warum möchten Sie bei uns arbeiten\?/i, thinking: true, maxWords: 100 },
        ],
      },
    },
    {
      id: 'H05-oracle-cards-list',
      name: 'Holdout: Oracle Cards + Empty Course List + Optional Upload',
      url: `${origin1}/holdout/oracle-cards`,
      holdout: true,
      expectedThinking: false,
      gold: {
        fields: [
          { match: /^Degree$/i, expected: 'PGDM' },
          { match: /^GPA$/i, expected: '8.4' },
        ],
      },
    },
  ];
}
