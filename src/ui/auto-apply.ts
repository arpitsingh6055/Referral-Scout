/*
 * The "Auto apply" button shown beside LinkedIn's Easy Apply / Apply (see content/auto-apply-button.ts).
 *
 * It is the extension's own page in a frame, not a button drawn by the content script, for one reason: only an
 * extension page can ask the browser for a site permission when it is pressed. A job applied for on the company's
 * site needs that permission there, and its address is not known until LinkedIn's Apply has been followed, so the
 * button asks once for every https site (Chrome's own prompt) and the fill then runs to the end without stopping.
 */
const params = new URLSearchParams(location.search);
const externalJob = params.get('mode') === 'external';
const ALL_SITES = { origins: ['https://*/*'] };

const style = document.createElement('style');
style.textContent = `
html,body{margin:0;padding:0;background:transparent;overflow:hidden;font:600 16px/1.2 system-ui,-apple-system,'Segoe UI',sans-serif}
button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 16px;border-radius:18px;
background:#6d4aff;color:#fff;cursor:pointer;white-space:nowrap;font:inherit}
button:hover{background:#5a37f0}
button:focus-visible{outline:2px solid #fff;outline-offset:-4px}
button[disabled]{opacity:.75;cursor:default}
p{width:300px;margin:4px 2px 0;font:500 12px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif;color:#c0392b;white-space:normal}
@media (prefers-color-scheme:dark){p{color:#ff8a80}}`;
document.head.append(style);

const button = document.createElement('button');
button.type = 'button';
button.textContent = '⚡ Auto apply';
button.title = externalJob
  ? 'Opens the company’s application, gets past its landing page and fills it. You press Submit.'
  : 'Opens Easy Apply and fills it. You press Submit.';
const note = document.createElement('p');
note.hidden = true;
document.body.append(button, note);

/** Tells the LinkedIn page how big this frame must be, so an error message is not cut off. */
function resize(): void {
  parent.postMessage(
    { rsAutoApply: 'size', width: Math.ceil(document.body.scrollWidth), height: Math.ceil(document.body.scrollHeight) },
    '*',
  );
}

// Known before the click: the permission prompt must be asked for in the click itself, with no wait before it.
let allSites = false;
void chrome.permissions
  .contains(ALL_SITES)
  .then(v => (allSites = v))
  .catch(() => undefined);

function show(label: string, error = ''): void {
  button.textContent = label;
  note.textContent = error;
  note.hidden = !error;
  resize();
}

button.addEventListener('click', () => {
  if (button.disabled) return;
  button.disabled = true;
  show('Starting…');
  // Refused or dismissed, the fill still starts: the company's tab then asks for that one site, as before.
  const asked = externalJob && !allSites ? chrome.permissions.request(ALL_SITES).catch(() => false) : Promise.resolve(true);
  void asked
    .then(granted => {
      if (granted) allSites = true;
      return chrome.runtime.sendMessage({ kind: 'apply-auto' }) as Promise<
        { ok?: boolean; started?: boolean; message?: string; error?: string } | undefined
      >;
    })
    .then(reply => {
      if (!reply?.ok) throw new Error(reply?.error || 'Referral Scout did not answer. Reload the page and try again.');
      show('Filling…');
      // Pressable again after a while, for a second try once this one has finished or stopped.
      setTimeout(() => {
        button.disabled = false;
        show('⚡ Auto apply');
      }, 20000);
    })
    .catch((e: unknown) => {
      button.disabled = false;
      show('⚡ Auto apply', e instanceof Error ? e.message : String(e));
    });
});
resize();
export {};
