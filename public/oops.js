import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// The one "something went wrong" message, used by the 404 page and when the app can't load.
// Admin names come from the database only for visitors holding a valid family link; strangers see none.
export async function showOops(container) {
  let names = [];
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/admin_names`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'content-type': 'application/json', 'x-family-key': localStorage.getItem('familyKey') ?? '' },
      body: '{}',
    });
    if (res.ok) names = await res.json();
  } catch { /* offline or database down: show the message without names */ }

  const el = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text, ...props });
  const card = el('section', '', { className: 'card oops' });
  card.append(
    el('h2', 'Oops, something went wrong'),
    el('p', 'Try again in a new tab, or contact an admin.'),
    ...(names.length ? [el('p', `Admins are currently: ${names.join(', ')}.`)] : []),
    el('a', 'Back to the gift list', { href: '/' }),
  );
  container.replaceChildren(card);
}
