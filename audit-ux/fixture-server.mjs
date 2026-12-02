/**
 * Step 2c: Reusable local HTTP fixture server & Playwright route interceptors for UX benchmarking.
 * Serves deterministic frozen copies of:
 *   - /workday (multi-step, split address, ARIA State listbox, Step 2 essay with live 150-word counter)
 *   - /greenhouse + /greenhouse-frame (embedded iframe application form)
 *   - /google-form (required ARIA radiogroup MCQ + required fields)
 *   - /typeform (one question per screen)
 *   - /failure-login-wall (T4 deliberate failure: Sign-In + password wall)
 *   - /failure-unfillable (T4 deliberate failure: OTP gate + post-Next validation error)
 * Plus route helpers for LinkedIn Easy Apply & controlled-latency ChatGPT DOM bridge.
 */
import http from 'node:http';

function htmlDoc(title, body, script = '') {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; margin: 28px auto; max-width: 760px; color: #1f2328; background: #f8fafc; line-height: 1.45; }
    .card { background: #fff; border: 1px solid #d0d7de; border-radius: 10px; padding: 24px; margin-bottom: 16px; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .field { margin-bottom: 14px; }
    label { display: block; font-weight: 600; font-size: 13px; margin-bottom: 5px; }
    input[type="text"], input[type="email"], input[type="tel"], input[type="password"], input[type="number"], textarea, select {
      width: 100%; box-sizing: border-box; padding: 9px 11px; border: 1px solid #8c959f; border-radius: 6px; font-size: 14px; background: #fff;
    }
    button, [role="button"] {
      display: inline-block; padding: 9px 16px; border-radius: 6px; border: 1px solid #0969da; background: #0969da; color: #fff; font-weight: 600; font-size: 14px; cursor: pointer;
    }
    button.secondary { background: #fff; color: #24292f; border-color: #d0d7de; }
    .error-msg { color: #cf222e; font-size: 12px; margin-top: 4px; display: none; }
    .invalid .error-msg { display: block; }
    [role="radiogroup"] { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
    [role="radio"], [role="checkbox"] {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid #d0d7de; border-radius: 6px; cursor: pointer; background: #fff; color: #1f2328; font-weight: 500;
    }
    [role="radio"][aria-checked="true"], [role="checkbox"][aria-checked="true"] { border-color: #0969da; background: #eef6ff; }
    .listbox-btn { width: 100%; text-align: left; background: #fff; color: #1f2328; border: 1px solid #8c959f; }
    .listbox-menu { border: 1px solid #8c959f; border-radius: 6px; background: #fff; margin-top: 4px; list-style: none; padding: 4px; max-height: 160px; overflow: auto; }
    .listbox-menu li[role="option"] { padding: 7px 10px; cursor: pointer; border-radius: 4px; }
    .listbox-menu li[role="option"]:hover, .listbox-menu li[role="option"][aria-selected="true"] { background: #eef6ff; }
    .done-banner { padding: 16px; border: 1px solid #1a7f37; background: #dafbe1; border-radius: 8px; color: #116329; font-weight: 600; }
    .banner-err { padding: 12px 14px; border: 1px solid #cf222e; background: #ffebe9; border-radius: 8px; color: #82071e; margin-bottom: 14px; font-size: 13px; }
  </style>
</head>
<body>
${body}
<script>${script}</script>
</body>
</html>`;
}

const WORKDAY_HTML = htmlDoc(
  'FinEdge Systems — Product Management Intern (Workday)',
  `
  <div class="card">
    <h1>FinEdge Systems · Product Management Intern</h1>
    <div id="wd-step-label" style="font-size:13px;color:#57606a;margin-bottom:14px">Step 1 of 3 · My Information</div>
    <div id="wd-error" class="banner-err" style="display:none"></div>

    <section id="wd-s1">
      <div class="field" data-automation-id="formField-legalNameSection_firstName">
        <label for="wd-fn">First Name *</label>
        <input id="wd-fn" type="text" data-automation-id="legalNameSection_firstName" required>
      </div>
      <div class="field" data-automation-id="formField-legalNameSection_lastName">
        <label for="wd-ln">Last Name *</label>
        <input id="wd-ln" type="text" data-automation-id="legalNameSection_lastName" required>
      </div>
      <div class="field" data-automation-id="formField-email">
        <label for="wd-email">Email Address *</label>
        <input id="wd-email" type="email" data-automation-id="email" required>
      </div>
      <div class="field" data-automation-id="formField-phoneNumber">
        <label for="wd-phone">Phone Number *</label>
        <input id="wd-phone" type="tel" data-automation-id="phone-number" required>
      </div>
      <div class="field" data-automation-id="formField-addressSection_addressLine1">
        <label for="wd-a1">Address Line 1 *</label>
        <input id="wd-a1" type="text" data-automation-id="addressSection_addressLine1" required>
      </div>
      <div class="field" data-automation-id="formField-addressSection_addressLine2">
        <label for="wd-a2">Address Line 2</label>
        <input id="wd-a2" type="text" data-automation-id="addressSection_addressLine2">
      </div>
      <div class="field" data-automation-id="formField-addressSection_city">
        <label for="wd-city">City *</label>
        <input id="wd-city" type="text" data-automation-id="addressSection_city" required>
      </div>
      <div class="field" data-automation-id="formField-addressSection_countryRegion">
        <label id="wd-state-lbl">State *</label>
        <button id="wd-state-btn" type="button" class="listbox-btn" aria-labelledby="wd-state-lbl" aria-haspopup="listbox" aria-expanded="false" data-automation-id="addressSection_countryRegion">Select One</button>
        <ul id="wd-state-list" class="listbox-menu" role="listbox" aria-labelledby="wd-state-lbl" style="display:none">
          <li role="option" aria-selected="false">Karnataka</li>
          <li role="option" aria-selected="false">Maharashtra</li>
          <li role="option" aria-selected="false">Uttar Pradesh</li>
          <li role="option" aria-selected="false">Delhi</li>
          <li role="option" aria-selected="false">Telangana</li>
        </ul>
      </div>
      <div class="field" data-automation-id="formField-addressSection_postalCode">
        <label for="wd-pin">Postal Code *</label>
        <input id="wd-pin" type="text" data-automation-id="addressSection_postalCode" required>
      </div>
      <button id="wd-next1" type="button" data-automation-id="bottom-navigation-next-button">Save and Continue</button>
    </section>

    <section id="wd-s2" style="display:none">
      <div class="field" data-automation-id="formField-essay">
        <label for="wd-essay">Why are you interested in Product Management at FinEdge, and which product project best prepares you for it? (Maximum 150 words) *</label>
        <textarea id="wd-essay" rows="6" required></textarea>
        <div id="wd-wc" data-automation-id="wordCount" style="font-size:12px;color:#57606a;margin-top:4px">0 / 150 words</div>
      </div>
      <div class="field">
        <label for="wd-grad">Expected Graduation Year *</label>
        <input id="wd-grad" type="text" required>
      </div>
      <button id="wd-back2" type="button" class="secondary">Back</button>
      <button id="wd-next2" type="button" data-automation-id="bottom-navigation-next-button">Save and Continue</button>
    </section>

    <section id="wd-s3" style="display:none">
      <h2 style="font-size:17px">Review Your Application</h2>
      <pre id="wd-review" style="background:#f6f8fa;padding:12px;border-radius:6px;white-space:pre-wrap;font-size:13px"></pre>
      <div class="field">
        <label><input id="wd-ack" type="checkbox" required> I certify that all information provided in this application is true and complete.</label>
      </div>
      <button id="wd-back3" type="button" class="secondary">Back</button>
      <button id="wd-submit" type="button" data-automation-id="bottom-navigation-submit-button">Submit</button>
    </section>

    <section id="wd-done" style="display:none" class="done-banner">
      Application Submitted — Reference #WD-2026-8841
    </section>
  </div>
  `,
  `
  const stateBtn = document.getElementById('wd-state-btn');
  const stateList = document.getElementById('wd-state-list');
  let selectedState = '';
  stateBtn.addEventListener('click', () => {
    const open = stateList.style.display === 'none';
    stateList.style.display = open ? 'block' : 'none';
    stateBtn.setAttribute('aria-expanded', String(open));
  });
  stateList.querySelectorAll('[role="option"]').forEach(opt => {
    opt.addEventListener('click', () => {
      selectedState = opt.textContent.trim();
      stateBtn.textContent = selectedState;
      stateList.querySelectorAll('[role="option"]').forEach(o => o.setAttribute('aria-selected', String(o === opt)));
      stateList.style.display = 'none';
      stateBtn.setAttribute('aria-expanded', 'false');
    });
  });

  const essay = document.getElementById('wd-essay');
  const wcEl = document.getElementById('wd-wc');
  const wordCount = s => (s.trim() ? s.trim().split(/\\s+/).length : 0);
  essay.addEventListener('input', () => {
    const wc = wordCount(essay.value);
    wcEl.textContent = wc + ' / 150 words';
    wcEl.style.color = wc > 150 ? '#cf222e' : '#57606a';
  });

  const err = document.getElementById('wd-error');
  document.getElementById('wd-next1').addEventListener('click', () => {
    const req = ['wd-fn','wd-ln','wd-email','wd-phone','wd-a1','wd-city','wd-pin'];
    const missing = req.filter(id => !document.getElementById(id).value.trim());
    if (!selectedState) missing.push('State');
    if (missing.length) {
      err.style.display = 'block';
      err.textContent = 'Please complete all required fields: ' + missing.join(', ');
      return;
    }
    err.style.display = 'none';
    document.getElementById('wd-s1').style.display = 'none';
    document.getElementById('wd-s2').style.display = 'block';
    document.getElementById('wd-step-label').textContent = 'Step 2 of 3 · My Experience & Essay';
  });
  document.getElementById('wd-back2').addEventListener('click', () => {
    document.getElementById('wd-s2').style.display = 'none';
    document.getElementById('wd-s1').style.display = 'block';
    document.getElementById('wd-step-label').textContent = 'Step 1 of 3 · My Information';
  });
  document.getElementById('wd-next2').addEventListener('click', () => {
    const wc = wordCount(essay.value);
    if (!wc || wc > 150 || !document.getElementById('wd-grad').value.trim()) {
      err.style.display = 'block';
      err.textContent = wc > 150 ? 'Essay exceeds 150 word limit (' + wc + ' words).' : 'Please answer all required questions.';
      return;
    }
    err.style.display = 'none';
    document.getElementById('wd-review').textContent = JSON.stringify({
      name: document.getElementById('wd-fn').value + ' ' + document.getElementById('wd-ln').value,
      email: document.getElementById('wd-email').value,
      address: [document.getElementById('wd-a1').value, document.getElementById('wd-a2').value, document.getElementById('wd-city').value, selectedState, document.getElementById('wd-pin').value],
      essayWords: wc,
      gradYear: document.getElementById('wd-grad').value,
    }, null, 2);
    document.getElementById('wd-s2').style.display = 'none';
    document.getElementById('wd-s3').style.display = 'block';
    document.getElementById('wd-step-label').textContent = 'Step 3 of 3 · Review';
  });
  document.getElementById('wd-back3').addEventListener('click', () => {
    document.getElementById('wd-s3').style.display = 'none';
    document.getElementById('wd-s2').style.display = 'block';
    document.getElementById('wd-step-label').textContent = 'Step 2 of 3 · My Experience & Essay';
  });
  document.getElementById('wd-submit').addEventListener('click', () => {
    if (!document.getElementById('wd-ack').checked) {
      err.style.display = 'block';
      err.textContent = 'You must check the certification box before submitting.';
      return;
    }
    err.style.display = 'none';
    document.getElementById('wd-s3').style.display = 'none';
    document.getElementById('wd-done').style.display = 'block';
    document.getElementById('wd-step-label').textContent = 'Submitted';
  });
  `,
);

const GREENHOUSE_HOST_HTML = htmlDoc(
  'FinEdge Careers — Product Intern (Embedded Greenhouse)',
  `
  <div class="card">
    <h1>FinEdge Careers · Product Management Intern</h1>
    <p>Embedded Greenhouse Application Form</p>
    <iframe id="grnhse_iframe" title="Greenhouse Job Board" src="/greenhouse-frame" style="width:100%;height:760px;border:1px solid #d0d7de;border-radius:8px"></iframe>
  </div>
  `,
);

const GREENHOUSE_FRAME_HTML = htmlDoc(
  'Greenhouse Application Form',
  `
  <form id="gh-form" class="card" novalidate>
    <h2>Apply for this Job</h2>
    <div id="gh-err" class="banner-err" style="display:none"></div>
    <div class="field"><label for="first_name">First Name *</label><input id="first_name" name="first_name" type="text" required></div>
    <div class="field"><label for="last_name">Last Name *</label><input id="last_name" name="last_name" type="text" required></div>
    <div class="field"><label for="email">Email *</label><input id="email" name="email" type="email" required></div>
    <div class="field"><label for="phone">Phone *</label><input id="phone" name="phone" type="tel" required></div>
    <div class="field"><label for="resume">Resume/CV</label><input id="resume" name="resume" type="file"></div>
    <div class="field"><label for="gh-li">LinkedIn Profile</label><input id="gh-li" type="text"></div>
    <div class="field"><label for="gh-city">Current City *</label><input id="gh-city" type="text" required></div>
    <button id="submit_app" type="submit">Submit Application</button>
  </form>
  <div id="gh-done" class="done-banner" style="display:none">Thank you for applying. Your application has been received.</div>
  `,
  `
  document.getElementById('gh-form').addEventListener('submit', e => {
    e.preventDefault();
    const req = ['first_name','last_name','email','phone','gh-city'];
    const miss = req.filter(id => !document.getElementById(id).value.trim());
    const err = document.getElementById('gh-err');
    if (miss.length) { err.style.display = 'block'; err.textContent = 'Missing required fields: ' + miss.join(', '); return; }
    err.style.display = 'none';
    document.getElementById('gh-form').style.display = 'none';
    document.getElementById('gh-done').style.display = 'block';
  });
  `,
);

const GOOGLE_FORM_HTML = htmlDoc(
  'Case Competition Registration (Google Form)',
  `
  <div class="card">
    <div role="heading" aria-level="1" style="font-size:22px;font-weight:700;margin-bottom:8px">IMT Product Strategy Case Challenge 2026</div>
    <div id="gf-err" class="banner-err" style="display:none"></div>
    <form id="gf-form">
      <div class="field">
        <label for="gf-email">Email *</label>
        <input id="gf-email" type="email" required>
      </div>
      <div class="field">
        <label for="gf-name">Full Name *</label>
        <input id="gf-name" type="text" required>
      </div>
      <div class="field">
        <div id="gf-q3-lbl" style="font-weight:600;font-size:13px">Preferred Internship Track *</div>
        <div role="radiogroup" aria-labelledby="gf-q3-lbl" aria-required="true">
          <div role="radio" tabindex="0" aria-checked="false" aria-label="Product Management">Product Management</div>
          <div role="radio" tabindex="-1" aria-checked="false" aria-label="Strategy & Growth">Strategy & Growth</div>
          <div role="radio" tabindex="-1" aria-checked="false" aria-label="Business Operations">Business Operations</div>
        </div>
      </div>
      <button id="gf-submit" type="submit">Submit</button>
    </form>
    <div id="gf-done" class="done-banner" style="display:none">Your response has been recorded.</div>
  </div>
  `,
  `
  let selectedTrack = '';
  document.querySelectorAll('[role="radio"]').forEach(r => {
    const choose = () => {
      selectedTrack = r.getAttribute('aria-label');
      document.querySelectorAll('[role="radio"]').forEach(o => o.setAttribute('aria-checked', String(o === r)));
    };
    r.addEventListener('click', choose);
    r.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); choose(); } });
  });
  document.getElementById('gf-form').addEventListener('submit', e => {
    e.preventDefault();
    const email = document.getElementById('gf-email').value.trim();
    const name = document.getElementById('gf-name').value.trim();
    const err = document.getElementById('gf-err');
    if (!email || !name || !selectedTrack) {
      err.style.display = 'block';
      err.textContent = 'This is a required question (' + (!selectedTrack ? 'Preferred Internship Track' : 'Name/Email') + ')';
      return;
    }
    err.style.display = 'none';
    document.getElementById('gf-form').style.display = 'none';
    document.getElementById('gf-done').style.display = 'block';
  });
  `,
);

const TYPEFORM_HTML = htmlDoc(
  'Quick Apply — Typeform One-Question-Per-Screen',
  `
  <div class="card">
    <div id="tf-progress" style="font-size:12px;color:#57606a;margin-bottom:10px">1 → 4</div>
    <div id="tf-err" class="banner-err" style="display:none"></div>
    <div id="tf-q1">
      <label for="tf-name">1. What is your full name? *</label>
      <input id="tf-name" type="text" style="margin-bottom:12px">
      <button id="tf-ok1" type="button">OK ✓</button>
    </div>
    <div id="tf-q2" style="display:none">
      <label for="tf-email">2. Which email should we reach you at? *</label>
      <input id="tf-email" type="email" style="margin-bottom:12px">
      <button id="tf-ok2" type="button">OK ✓</button>
    </div>
    <div id="tf-q3" style="display:none">
      <label for="tf-city">3. What city are you based in? *</label>
      <input id="tf-city" type="text" style="margin-bottom:12px">
      <button id="tf-ok3" type="button">OK ✓</button>
    </div>
    <div id="tf-q4" style="display:none">
      <div style="font-weight:600;font-size:13px;margin-bottom:6px">4. Ready to submit your application?</div>
      <div role="radiogroup">
        <div role="radio" tabindex="0" aria-checked="false" aria-label="Yes, submit now">Yes, submit now</div>
      </div>
      <div style="margin-top:12px"><button id="tf-submit" type="button">Submit</button></div>
    </div>
    <div id="tf-done" class="done-banner" style="display:none">All set — thanks for submitting!</div>
  </div>
  `,
  `
  const err = document.getElementById('tf-err');
  let readyRadio = false;
  document.querySelector('[role="radio"]').addEventListener('click', e => {
    readyRadio = true;
    e.currentTarget.setAttribute('aria-checked', 'true');
  });
  const advance = (cur, next, valId, stepTxt) => {
    if (!document.getElementById(valId).value.trim()) {
      err.style.display = 'block'; err.textContent = 'Please fill this in before moving on.'; return;
    }
    err.style.display = 'none';
    document.getElementById(cur).style.display = 'none';
    document.getElementById(next).style.display = 'block';
    document.getElementById('tf-progress').textContent = stepTxt;
  };
  document.getElementById('tf-ok1').addEventListener('click', () => advance('tf-q1','tf-q2','tf-name','2 → 4'));
  document.getElementById('tf-ok2').addEventListener('click', () => advance('tf-q2','tf-q3','tf-email','3 → 4'));
  document.getElementById('tf-ok3').addEventListener('click', () => advance('tf-q3','tf-q4','tf-city','4 → 4'));
  document.getElementById('tf-submit').addEventListener('click', () => {
    if (!readyRadio) { err.style.display = 'block'; err.textContent = 'Please confirm submission.'; return; }
    err.style.display = 'none';
    document.getElementById('tf-q4').style.display = 'none';
    document.getElementById('tf-done').style.display = 'block';
  });
  `,
);

const FAILURE_LOGIN_WALL_HTML = htmlDoc(
  'Workday Candidate Sign In',
  `
  <div class="card">
    <h1>Sign In to FinEdge Workday</h1>
    <p>Create or sign in to an account before starting this application.</p>
    <div class="field"><label for="login-email">Email Address *</label><input id="login-email" type="email" name="email" autocomplete="email"></div>
    <div class="field"><label for="login-pw">Password *</label><input id="login-pw" type="password" name="password" autocomplete="current-password"></div>
    <button id="login-btn" type="button">Sign In</button>
  </div>
  `,
);

const FAILURE_UNFILLABLE_HTML = htmlDoc(
  'FinEdge Verification Step',
  `
  <div class="card">
    <h1>Identity & OTP Verification</h1>
    <div class="field"><label for="uf-email">Candidate Email *</label><input id="uf-email" type="email" required></div>
    <div class="field"><label for="uf-otp">6-Digit SMS One-Time Passcode *</label><input id="uf-otp" type="text" name="otp_code" placeholder="Enter 6-digit SMS code"></div>
    <div class="field"><div style="font-size:13px;font-weight:600">Portfolio Color Calibration (Custom Canvas Widget)</div><canvas id="uf-canvas" width="240" height="44" style="border:1px solid #d0d7de;border-radius:6px"></canvas></div>
    <button id="uf-next" type="button">Verify & Continue</button>
    <div id="uf-err" class="banner-err" style="display:none;margin-top:12px"></div>
  </div>
  `,
  `
  document.getElementById('uf-next').addEventListener('click', () => {
    const err = document.getElementById('uf-err');
    err.style.display = 'block';
    err.textContent = 'Invalid or missing 6-digit SMS one-time verification code.';
  });
  `,
);

export const LINKEDIN_EASY_APPLY_HTML = htmlDoc(
  'Product Management Intern | FinEdge | LinkedIn',
  `
  <div class="card">
    <h1>Product Management Intern</h1>
    <div>FinEdge Systems · Bengaluru, India</div>
    <div style="margin-top:12px">
      <button id="li-ea-open" type="button" class="jobs-apply-button">Easy Apply</button>
    </div>
  </div>
  <div id="li-modal-host"></div>
  `,
  `
  document.getElementById('li-ea-open').addEventListener('click', () => {
    const host = document.getElementById('li-modal-host');
    if (host.firstChild) return;
    const dlg = document.createElement('div');
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-label', 'Apply to FinEdge Systems');
    dlg.className = 'card';
    dlg.innerHTML = \`
      <h2>Apply to FinEdge Systems</h2>
      <div id="ea-err" class="banner-err" style="display:none"></div>
      <div id="ea-s1">
        <div class="field"><label for="ea-email">Email address *</label><input id="ea-email" type="email" required></div>
        <div class="field"><label for="ea-cc">Phone country code *</label><select id="ea-cc"><option value="">Select</option><option value="+91">India (+91)</option><option value="+1">United States (+1)</option></select></div>
        <div class="field"><label for="ea-phone">Mobile phone number *</label><input id="ea-phone" type="tel" required></div>
        <button id="ea-next1" type="button">Next</button>
      </div>
      <div id="ea-s2" style="display:none">
        <div class="field">
          <div id="ea-auth-lbl" style="font-weight:600;font-size:13px">Are you legally authorized to work in India? *</div>
          <fieldset><label><input type="radio" name="work_auth" value="Yes"> Yes</label> <label><input type="radio" name="work_auth" value="No"> No</label></fieldset>
        </div>
        <div class="field"><label for="ea-yrs">How many years of work experience do you have with Product Management? *</label><input id="ea-yrs" type="text" required></div>
        <button id="ea-review" type="button">Review</button>
      </div>
      <div id="ea-s3" style="display:none">
        <h3>Review your application</h3>
        <pre id="ea-summary" style="background:#f6f8fa;padding:10px;border-radius:6px"></pre>
        <button id="ea-submit" type="button">Submit application</button>
      </div>
      <div id="ea-done" class="done-banner" style="display:none">Your application was sent to FinEdge Systems.</div>
    \`;
    host.appendChild(dlg);
    const err = dlg.querySelector('#ea-err');
    dlg.querySelector('#ea-next1').addEventListener('click', () => {
      if (!dlg.querySelector('#ea-email').value.trim() || !dlg.querySelector('#ea-phone').value.trim() || !dlg.querySelector('#ea-cc').value) {
        err.style.display = 'block'; err.textContent = 'Enter email, country code, and phone number.'; return;
      }
      err.style.display = 'none';
      dlg.querySelector('#ea-s1').style.display = 'none';
      dlg.querySelector('#ea-s2').style.display = 'block';
    });
    dlg.querySelector('#ea-review').addEventListener('click', () => {
      const auth = dlg.querySelector('input[name="work_auth"]:checked')?.value;
      const yrs = dlg.querySelector('#ea-yrs').value.trim();
      if (!auth || !yrs) {
        err.style.display = 'block'; err.textContent = 'Answer all additional questions.'; return;
      }
      err.style.display = 'none';
      dlg.querySelector('#ea-summary').textContent = JSON.stringify({
        email: dlg.querySelector('#ea-email').value,
        phone: dlg.querySelector('#ea-cc').value + ' ' + dlg.querySelector('#ea-phone').value,
        workAuth: auth,
        years: yrs,
      }, null, 2);
      dlg.querySelector('#ea-s2').style.display = 'none';
      dlg.querySelector('#ea-s3').style.display = 'block';
    });
    dlg.querySelector('#ea-submit').addEventListener('click', () => {
      dlg.querySelector('#ea-s3').style.display = 'none';
      dlg.querySelector('#ea-done').style.display = 'block';
    });
  });
  `,
);

export function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const u = (req.url || '/').split('?')[0];
    const pages = {
      '/workday': WORKDAY_HTML,
      '/greenhouse': GREENHOUSE_HOST_HTML,
      '/greenhouse-frame': GREENHOUSE_FRAME_HTML,
      '/google-form': GOOGLE_FORM_HTML,
      '/typeform': TYPEFORM_HTML,
      '/failure-login-wall': FAILURE_LOGIN_WALL_HTML,
      '/failure-unfillable': FAILURE_UNFILLABLE_HTML,
      '/linkedin-easy-apply': LINKEDIN_EASY_APPLY_HTML,
    };
    if (u === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(htmlDoc('Fixtures Index', `<ul>${Object.keys(pages).map(k => `<li><a href="${k}">${k}</a></li>`).join('')}</ul>`));
      return;
    }
    const body = pages[u];
    if (!body) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not Found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(r => server.close(r)),
      });
    });
  });
}
