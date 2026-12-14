import { showOops } from './oops.js';
import { report, here } from './report.js';

showOops(document.querySelector('#app'));
report('not-found', `Opened an address that doesn't exist: ${here()}`);
