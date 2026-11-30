import './network';
import './gmail';
import './network-ai';
import './remember';
import './reply';
import { initInPageWayfindingHud } from './floating-hud';
import { startHiringPostCapture } from './hiring-post';

initInPageWayfindingHud();

// Feed hiring posts: only on LinkedIn, only in the top frame, and guarded so a re-injected script does not
// install a second observer on the same tab.
const hiringGuard = globalThis as typeof globalThis & { __referralScoutHiringPosts?: boolean };
if (!hiringGuard.__referralScoutHiringPosts && location.hostname.endsWith('linkedin.com') && window.top === window) {
  hiringGuard.__referralScoutHiringPosts = true;
  startHiringPostCapture();
}
