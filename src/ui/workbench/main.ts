import { watchShownInApp } from '../dev-mode';
/** The workbench page inside the extension. */
import { mount } from './shell';

void mount();
// Developer mode: what the dashboard shows, for comparing with the worker's log.
watchShownInApp('dashboard');
