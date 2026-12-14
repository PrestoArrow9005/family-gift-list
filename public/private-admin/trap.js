import { report, here } from '../report.js';

// Honeypot: nothing links here except a hidden link and robots.txt, so only snoops and bad bots arrive.
report('trap-page', `Opened the fake admin login: ${here()}`);
const form = document.querySelector('form');
form.onsubmit = (e) => {
  e.preventDefault();
  const f = new FormData(form);
  // The password itself is never sent anywhere: only how long it was.
  report('trap-login', `Tried the fake admin login as "${String(f.get('username')).slice(0, 60)}" (password of ${String(f.get('password')).length} characters)`);
  document.querySelector('#err').hidden = false;
  form.reset();
};
