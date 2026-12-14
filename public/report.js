import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// Sends a security note to the admin's log (Admin → Security log). The database adds who/where;
// only a few kinds are accepted, and floods are capped there. Never throws.
export async function report(kind, detail) {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/rpc/report_incident`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'content-type': 'application/json', 'x-family-key': localStorage.getItem('familyKey') ?? '' },
      body: JSON.stringify({ kind, detail: String(detail).slice(0, 1000) }),
    });
  } catch { /* offline: nothing to do */ }
}

// Where the visitor is (never the #fragment: that's where links keep their key) and where they came from.
export const here = () => location.pathname + location.search + (document.referrer ? ` (came from ${document.referrer})` : '');
