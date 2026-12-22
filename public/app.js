import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { showOops } from './oops.js';
import { report, here } from './report.js';

// A personal link looks like https://site/#k=<key>. Keep the key, then wipe it from the address bar.
// It lives after the # so it is never sent to any server (or to link-preview bots).
const linkKey = new URLSearchParams(location.hash.slice(1)).get('k');
if (linkKey) {
  localStorage.setItem('familyKey', linkKey);
  history.replaceState(null, '', location.pathname + location.search);
}
// Pasting a link into a tab that already has the site open only changes the #, which doesn't reload.
addEventListener('hashchange', () => location.reload());

const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { headers: { 'x-family-key': localStorage.getItem('familyKey') ?? '' } },
});

const $ = (sel) => document.querySelector(sel);
let me = null, people = [], items = [], links = [], incidents = [], extras = [], events = []; // extras: birthdays-only relatives; events: other celebratory dates
let eventsOpen = false; // the "Other celebratory dates" dropdown stays open across redraws
// The open page survives a refresh (per browser tab, via sessionStorage).
let tab = sessionStorage.getItem('tab') || 'mine', editing = null, adminPerson = null, picked = [], ideaFor = null; // picked: highlighted on the Birthdays page

// h('button', { onclick }, 'text'): children are added as text, never parsed as HTML.
function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.flat().filter((k) => k != null && k !== false && k !== ''));
  return el;
}

const nameOf = (id) => people.find((p) => p.id === id)?.name ?? 'someone';
const claimOf = (item) => [item.claims].flat()[0] ?? null; // one claim per item; PostgREST may send object or array
const addedOn = (item) => 'Added ' + new Date(item.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
const safeUrl = (u) => (/^https?:\/\//i.test(u ?? '') ? u : null);
const fixUrl = (u) => (u && !/^https?:\/\//i.test(u) ? 'https://' + u : u) || null;
const linkFor = (key) => `${location.origin}${location.pathname}#k=${key}`;

function say(text) {
  $('#msg').textContent = text;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => ($('#msg').textContent = ''), 4000);
}

// Runs a change, tells everyone else's open copy of the site, then reloads. Success is silent:
// messages only for errors, clashes and things that didn't save.
// `noteMsg`: a warning shown even on success (e.g. your edit replaced someone else's).
// `goneMsg`: shown when the query (which must end in .select()) touched nothing, i.e. someone got there first.
async function run(query, noteMsg, goneMsg) {
  const { data, error } = await query;
  if (error) say(`Sorry, that didn't work: ${error.message}`);
  else if (goneMsg && Array.isArray(data) && !data.length) say(goneMsg);
  else { if (noteMsg) say(noteMsg); ping(); }
  await load();
}

// Fetches everything this person may see. false = couldn't reach the database.
async function fetchAll() {
  const [who, ppl, its, ext, cel] = await Promise.all([
    db.rpc('whoami'),
    db.from('members').select('id,name,birthday,birth_year').order('name'),
    db.from('items').select('*, claims(claimer_id, created_at)').order('created_at'),
    db.from('extra_birthdays').select('id,name,birthday'),
    db.from('celebrations').select('id,title,date,year'),
  ]);
  if (who.error || ppl.error || its.error) return false;
  me = who.data[0] ?? null;
  if (!me) return true;
  people = ppl.data;
  items = its.data;
  extras = (ext.data ?? []).map((x) => ({ ...x, id: `x${x.id}` })); // string ids never clash with members'
  // Shaped like a person so the Birthdays page can list and mark them the same way.
  events = (cel.data ?? []).map((c) => ({ id: `c${c.id}`, dbId: c.id, name: c.title, birthday: c.date, year: c.year, event: true }));
  if (me.is_admin) {
    const [l, inc] = await Promise.all([
      db.rpc('member_links'),
      db.from('incidents').select('*').order('id', { ascending: false }).limit(200),
    ]);
    links = l.data ?? [];
    incidents = inc.data ?? [];
  }
  return true;
}

async function load() {
  if (!(await fetchAll())) return showOops($('#app'));
  if (!me) {
    if (localStorage.getItem('familyKey')) report('bad-link', `Opened the site with a link that matches nobody: ${here()}`);
    return needLink();
  }
  if (!seen) loadSeen();
  render();
}

// ── Live updates ────────────────────────────────────────────────────────
// After any change the app sends a "changed" ping on a Realtime channel; every other open copy re-fetches.
// The ping carries no data, so the privacy rules still decide what each person sees.
const live = db.channel('family-changes');
let refreshTimer;
live.on('broadcast', { event: 'changed' }, () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 400); }).subscribe();
const ping = () => live.send({ type: 'broadcast', event: 'changed', payload: {} });
// Pings missed while the phone was asleep or the tab hidden: catch up on return.
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

let stale = false; // new data arrived while the person was typing; show it when they're done
async function refresh() {
  if (!me) return;
  const mine = items.filter((i) => claimOf(i)?.claimer_id === me.id);
  if (!(await fetchAll()) || !me) return; // network blip: keep showing what we have
  // A gift you were getting was removed or unclaimed by someone else: say so, it changes your shopping.
  const lost = mine.filter((i) => claimOf(items.find((x) => x.id === i.id) ?? {})?.claimer_id !== me.id);
  if (lost.length) {
    const i = lost[0], now = items.find((x) => x.id === i.id), by = now && claimOf(now)?.claimer_id;
    const still = !!now;
    say(by ? `${nameOf(by)} took over "${i.title}", so you don't need to get it.`
      : still ? `"${i.title}" is no longer marked as yours to get.`
      : `"${i.title}" was removed from ${nameOf(i.owner_id)}'s list, so you don't need to get it.`);
  }
  if (busy()) stale = true; else render();
}
// Don't redraw under someone mid-typing, mid-"Confirm?", or with the name menu open.
const busy = () => editing !== null
  || !!document.querySelector('.confirming, .menu-panel:not([hidden]), dialog[open]')
  || [...document.querySelectorAll('#app form textarea, #app form input')].some((f) => f.value)
  || !!document.activeElement?.matches('#app input, #app textarea, #app select');
setInterval(() => { if (stale && !busy()) render(); }, 2000);

function needLink() {
  $('#me').replaceChildren();
  $('#tabs').replaceChildren();
  $('#app').replaceChildren(h('section', { className: 'card' },
    h('h2', {}, 'This page needs your personal link'),
    h('p', {}, 'Ask whoever runs the family list to send you your link, then open it on this device.')));
}

function render() {
  stale = false;
  // Keep any open "Add a secret idea" sections open across redraws.
  const open = [...document.querySelectorAll('#app details[open] summary')].map((s) => s.textContent);
  const views = { mine: myList, others: othersLists, birthdays: birthdaysView, admin: adminView };
  if (!views[tab] || (tab === 'admin' && !me.is_admin)) tab = 'mine';
  $('#me').replaceChildren(...userMenu());
  renderTabs();
  $('#app').replaceChildren(views[tab]());
  document.querySelectorAll('#app details').forEach((d) => { if (open.includes(d.querySelector('summary')?.textContent)) d.open = true; });
  watchNew();
}

const goTo = (id) => { tab = id; sessionStorage.setItem('tab', id); editing = null; render(); };
const incidentsSeen = () => Number(localStorage.getItem('incidentsSeen') ?? 0);
let newSince = null; // the "seen" mark when the admin opened the Admin page
function renderTabs() {
  if (tab === 'admin' && me.is_admin) {
    newSince ??= incidentsSeen();
    if (incidents.length) localStorage.setItem('incidentsSeen', String(Math.max(incidentsSeen(), incidents[0].id)));
  } else newSince = null;
  const fresh = items.filter(isNew).length;
  const tabs = [['mine', 'My List'], ['others', "Others' lists"], ['birthdays', 'Birthdays']];
  if (me.is_admin) tabs.push(['admin', 'Admin']);
  const alerts = incidents.filter((i) => i.id > incidentsSeen()).length;
  $('#tabs').replaceChildren(...tabs.map(([id, label]) => h('button', {
    className: id === tab ? 'tab on' : 'tab',
    ariaCurrent: id === tab ? 'page' : null,
    onclick: () => goTo(id),
  }, label,
  id === 'others' && fresh > 0 && h('span', { className: 'badge', ariaLabel: `${fresh} new` }, 'new'),
  id === 'admin' && alerts > 0 && h('span', { className: 'badge alert', ariaLabel: `${alerts} new security incidents` }, String(alerts)))));
}

// ── New gifts: a glowing dot until the gift has been on screen for 8 seconds ──
// Remembered per browser in localStorage. On the very first visit nothing counts as new.
let seen = null, watcher = null;
const seenTimers = new Map();
function loadSeen() {
  const saved = localStorage.getItem('seenItems');
  seen = new Set(saved ? JSON.parse(saved) : items.map((i) => String(i.id)));
  saveSeen();
}
const saveSeen = () => localStorage.setItem('seenItems',
  JSON.stringify([...seen].filter((id) => items.some((i) => String(i.id) === id)))); // forget deleted gifts
const isNew = (i) => i.owner_id !== me.id && i.added_by !== me.id && !seen?.has(String(i.id));
function watchNew() {
  watcher?.disconnect();
  seenTimers.forEach(clearTimeout); seenTimers.clear();
  if (document.hidden) return; // only count time the page is actually in front of someone
  watcher = new IntersectionObserver((entries) => entries.forEach(({ target: el, isIntersecting }) => {
    clearTimeout(seenTimers.get(el));
    if (isIntersecting) seenTimers.set(el, setTimeout(() => markSeen(el), 8000));
  }), { threshold: 0.6 });
  document.querySelectorAll('#app .item.new').forEach((el) => watcher.observe(el));
}
function markSeen(el) {
  seen.add(el.id.replace('item-', ''));
  saveSeen();
  el.classList.remove('new');
  watcher.unobserve(el);
  renderTabs();
  // Drop this person's chip badge once nothing of theirs is new.
  const owner = items.find((i) => `item-${i.id}` === el.id)?.owner_id;
  const badge = document.querySelector(`#chip-${owner} .badge`);
  const left = items.filter((i) => i.owner_id === owner && isNew(i)).length;
  if (badge && !left) badge.remove(); else badge?.setAttribute('aria-label', `${left} new`);
}
document.addEventListener('visibilitychange', watchNew);

// ── Your name button → settings dropdown (dark mode, rename) ────────────

function userMenu() {
  // Theme: System (no saved choice; follows the device), Dark or Light.
  const choice = () => localStorage.getItem('theme') ?? 'system';
  const themeButtons = [['system', 'System'], ['dark', '🌙 Dark'], ['light', '☀ Light']].map(([id, label]) =>
    h('button', { type: 'button', ariaPressed: String(choice() === id), onclick: () => {
      if (id === 'system') localStorage.removeItem('theme'); else localStorage.setItem('theme', id);
      applyTheme();
      themeButtons.forEach((b, i) => { b.ariaPressed = String(i === ['system', 'dark', 'light'].indexOf(id)); });
    } }, label));
  const themeButton = h('div', { className: 'theme-switch', role: 'group', ariaLabel: 'Theme' }, themeButtons);
  const bday = birthdayFields(bdayOf(people.find((p) => p.id === me.id)), 'Your birthday');
  const rename = h('form', {},
    h('label', {}, 'Your name', h('input', { name: 'name', required: true, maxLength: 60, value: me.name })),
    h('div', { className: 'bday-field' }, h('span', {}, 'Your birthday (year optional)'), bday),
    h('button', { type: 'submit' }, 'Save'));
  rename.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(rename);
    const name = f.get('name').trim(), birthday = bday.read();
    if (birthday === undefined) return say(BDAY_HELP);
    if (name) run(db.from('members').update({ name, ...bdaySave(birthday) }).eq('id', me.id));
  };
  const panel = h('div', { className: 'menu-panel', hidden: true }, themeButton, rename);
  const toggle = h('button', { className: 'tab', ariaExpanded: 'false', ariaHasPopup: 'true' }, `${me.name} ▾`);
  toggle.onclick = () => { panel.hidden = !panel.hidden; toggle.ariaExpanded = String(!panel.hidden); };
  return [toggle, panel];
}

const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = localStorage.getItem('theme');
  document.documentElement.dataset.theme = t ?? (systemDark.matches ? 'dark' : 'light');
}
systemDark.addEventListener('change', applyTheme); // on System, follow the device switching light/dark live

// Close the dropdown when tapping elsewhere or pressing Escape.
const closeMenu = () => { const p = $('#me .menu-panel'); if (p) { p.hidden = true; $('#me .tab').ariaExpanded = 'false'; } };
document.addEventListener('click', (e) => { if (!e.target.closest('#me')) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
// Birthdays: tapping anywhere except a birthday row or dot clears the highlight (the name menu is left alone).
document.addEventListener('click', (e) => {
  if (!picked.length || e.target.closest('.bday-row, .dot.bday, #me')) return;
  picked = [];
  if (tab === 'birthdays') render();
});

// ── Shared pieces ───────────────────────────────────────────────────────

function itemForm(label, onSave, item = {}) {
  const form = h('form', { className: 'item-form' },
    h('label', {}, 'Gift and description', h('textarea', { name: 'title', required: true, rows: 2, maxLength: 500, value: item.title ?? '' })),
    h('label', {}, 'Link (optional)', h('input', { name: 'url', inputMode: 'url', value: item.url ?? '' })),
    h('div', { className: 'row' },
      h('button', { type: 'submit' }, label),
      item.id && h('button', { type: 'button', className: 'quiet', onclick: () => { editing = null; render(); } }, 'Cancel')));
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(form);
    onSave({ title: f.get('title').trim(), url: fixUrl(f.get('url').trim()) });
  };
  return form;
}

function itemCard(item, ...extras) {
  if (editing === item.id) {
    return h('li', {}, itemForm('Save', (v) => {
      editing = null;
      saveEdit(item, v);
    }, item));
  }
  const url = safeUrl(item.url);
  // Labels (idea tags, warnings) sit under the gift; status and buttons sit to the right.
  const isLabel = (e) => e && /\b(tag|warn)\b/.test(e.className);
  return h('li', { className: isNew(item) ? 'item new' : 'item', id: `item-${item.id}` },
    h('div', { className: 'info' },
      h('h3', {}, url
        ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', title: 'Opens in a new tab' },
          item.title, h('span', { className: 'ext', ariaLabel: '(opens in a new tab)' }, ' ↗'))
        : item.title),
      // Others' lists show a short date beside the button instead, and only while unclaimed (see giftStatus).
      tab !== 'others' && h('p', { className: 'meta' }, addedOn(item)),
      extras.filter(isLabel)),
    h('div', { className: 'side' }, extras.filter((e) => e && !isLabel(e))));
}

// Saves only if nobody changed the gift since this form opened; if they did, says so and still saves.
async function saveEdit(item, v) {
  const gone = 'Too late: that gift was removed before your change saved.';
  const first = await db.from('items').update(v).eq('id', item.id).eq('updated_at', item.updated_at).select('id');
  if (first.error || first.data.length) return run(Promise.resolve(first));
  if (!(await db.from('items').select('id').eq('id', item.id)).data?.length) { say(gone); return load(); }
  run(db.from('items').update(v).eq('id', item.id).select('id'),
    'Someone else changed this gift while you were editing; your version replaced theirs.', gone);
}

const editButton = (item) => h('button', { className: 'icon', ariaLabel: 'Edit', title: 'Edit', onclick: () => { editing = item.id; render(); } }, '✎');
// Tap once: the button turns into "Confirm?". Tap again within 5 seconds to do it;
// waiting, or tapping anywhere else, turns it back.
function confirmButton(label, action, className = 'quiet', name = label) {
  const btn = h('button', { className, ariaLabel: name, title: name }, label);
  let timer = null;
  const away = (e) => { if (!btn.contains(e.target)) reset(); };
  const reset = () => {
    clearTimeout(timer); timer = null;
    document.removeEventListener('click', away);
    btn.textContent = label; btn.classList.remove('confirming');
  };
  btn.onclick = () => {
    if (timer) { reset(); return action(); }
    btn.textContent = 'Confirm?';
    btn.classList.add('confirming');
    timer = setTimeout(reset, 5000);
    document.addEventListener('click', away);
  };
  return btn;
}

// Deletes for good (no trash); any claim on it goes too.
const removeButton = (item) => confirmButton('✕', () => run(db.from('items').delete().eq('id', item.id).select('id'), null, 'Someone already removed that one.'), 'icon', 'Remove');
const unclaimButton = (item) => h('button', {
  className: 'quiet',
  onclick: () => run(db.from('claims').delete().eq('item_id', item.id).select('item_id'), null, 'That was already unclaimed.'),
}, 'Undo');

// ── My list: only what I added myself, never any claim info ─────────────

function myList() {
  const mine = items.filter((i) => i.owner_id === me.id && i.added_by === me.id);
  return h('section', {},
    birthdayNudges(),
    h('h2', {}, 'My List'),
    h('p', { className: 'hint' }, "Add what you'd like. You'll never see what's been bought."),
    itemForm('Add to my list', (v) => run(db.from('items').insert({ ...v, owner_id: me.id }))),
    h('ul', { className: 'notes compact' }, mine.map((i) => itemCard(i, h('div', { className: 'row' }, editButton(i), removeButton(i))))),
    !mine.length && h('p', { className: 'hint' }, 'Nothing here yet.'));
}

// ── Everyone else's lists, one after another ────────────────────────────

function othersLists() {
  const others = people.filter((p) => p.id !== me.id);
  if (!others.length) return h('p', { className: 'hint' }, 'Nobody else is on the family list yet.');
  const hasList = (p) => items.some((i) => i.owner_id === p.id);
  const full = others.filter(hasList), empty = others.filter((p) => !hasList(p));
  if (!empty.some((p) => p.id === ideaFor)) ideaFor = null;
  return h('div', {},
    birthdayNudges(),
    full.length > 1 && h('nav', { className: 'jump', ariaLabel: 'Jump to a list' }, full.map((p) => {
      const fresh = items.filter((i) => i.owner_id === p.id && isNew(i)).length;
      return h('button', { className: 'chip', id: `chip-${p.id}`, onclick: () => showList(p.id) },
        p.name, fresh > 0 && h('span', { className: 'badge', ariaLabel: `${fresh} new` }, 'new'));
    })),
    full.map((p) => theirList(p.id)),
    empty.length > 0 && h('section', { className: 'person', id: 'no-gifts' },
      h('p', { className: 'empty-line' }, h('strong', {}, 'No list yet:'), ...empty.map((p) => h('button', {
        className: p.id === ideaFor ? 'chip on' : 'chip', ariaExpanded: String(p.id === ideaFor),
        onclick: () => { ideaFor = ideaFor === p.id ? null : p.id; render(); },
      }, p.name))),
      ideaFor === null
        ? h('p', { className: 'hint' }, 'Tap a name to add a secret idea for them.')
        : [h('p', { className: 'hint' }, `Secret idea for ${nameOf(ideaFor)}. Everyone except ${nameOf(ideaFor)} will see it.`),
          itemForm('Add idea', (v) => run(db.from('items').insert({ ...v, owner_id: ideaFor })))]));
}

// Opens Others' lists at this person (an empty list opens its "add idea" form instead).
function showList(id) {
  const empty = !items.some((i) => i.owner_id === id);
  if (empty) ideaFor = id;
  if (!empty) setFolded(id, false, document.getElementById(`list-${id}`)); // jumping to a list opens it
  if (tab !== 'others' || empty) goTo('others');
  document.getElementById(empty ? 'no-gifts' : `list-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Birthdays in the next two weeks, with how much of their list is still up for grabs.
// Never your own: you can't see claims on your list, so the count would be wrong (and a spoiler).
function birthdayNudges() {
  const today = new Date();
  const soon = people.filter((p) => p.id !== me.id && p.birthday)
    .map((p) => ({ ...p, days: daysUntil(p.birthday, today) }))
    .filter((p) => p.days <= 14).sort((a, b) => a.days - b.days);
  if (!soon.length) return null;
  return h('ul', { className: 'nudges' }, soon.map((p) => {
    const list = items.filter((i) => i.owner_id === p.id), open = list.filter((i) => !claimOf(i)).length;
    const age = ageTurning(p.birthday, p.days, today);
    const when = p.days === 0 ? 'today' : p.days === 1 ? 'tomorrow' : `in ${p.days} days`;
    const status = !list.length ? 'Nothing on their list yet.'
      : open ? `${open} gift${open === 1 ? ' is' : 's are'} still unclaimed.` : 'Every gift on their list is claimed.';
    return h('li', {}, h('button', { className: 'nudge', onclick: () => showList(p.id) },
      '🎂 ', h('strong', {}, age === null ? `${p.name}'s birthday is ${when}.` : `${p.name} turns ${age} ${when}.`), ' ', status));
  }));
}

// Lists folded away on Others' lists, remembered on this device. Open by default.
const folded = new Set(JSON.parse(localStorage.getItem('foldedLists') || '[]'));
function setFolded(id, fold, section) {
  if (fold) folded.add(id); else folded.delete(id);
  localStorage.setItem('foldedLists', JSON.stringify([...folded]));
  section?.classList.toggle('folded', fold);
  section?.querySelector('.fold')?.setAttribute('aria-expanded', String(!fold));
}

function theirList(id) {
  const who = nameOf(id);
  const list = items.filter((i) => i.owner_id === id);
  const open = !folded.has(id);
  const section = h('section', { className: open ? 'person' : 'person folded', id: `list-${id}` },
    h('h2', {}, h('button', {
      className: 'fold', ariaExpanded: String(open),
      onclick: () => setFolded(id, !folded.has(id), section),
    }, h('span', { className: 'arrow', ariaHidden: 'true' }, '▾'), `${who}'s list`,
    h('span', { className: 'meta count' }, ` (${list.length})`))),
    h('div', { className: 'list-body', id: `list-body-${id}` },
    h('ul', { className: 'notes' }, list.map((i) => itemCard(i, ...giftStatus(i, who)))),
    !list.length && h('p', { className: 'hint' }, `${who} hasn't added anything yet.`),
    h('details', {},
      h('summary', {}, `Add a secret idea for ${who}`),
      h('p', { className: 'hint' }, `Everyone except ${who} will see it.`),
      itemForm('Add idea', (v) => run(db.from('items').insert({ ...v, owner_id: id }))))));
  return section;
}

// Two people tapping "I'll get this" at once: the database keeps one claim per gift, so the second
// insert fails. Re-read and tell the loser who won (or that the gift is gone).
async function claimGift(item, who) {
  const { error } = await db.from('claims').insert({ item_id: item.id });
  if (!error) { ping(); return load(); }
  await load();
  const now = items.find((i) => i.id === item.id), c = now && claimOf(now);
  say(!now ? `Too late: "${item.title}" was just removed from ${who}'s list.`
    : c?.claimer_id === me.id ? "You've already claimed this one."
    : c ? `${nameOf(c.claimer_id)} claimed it before you could!`
    : `Sorry, that didn't work: ${error.message}`);
}

// Popup: when it was claimed, and a way to take the claim over (after sorting it out with them).
function claimDialog(item, claim) {
  const them = nameOf(claim.claimer_id);
  const dlg = h('dialog', { className: 'claim-dialog', ariaLabel: `Claim on ${item.title}` },
    h('h3', {}, item.title),
    h('p', {}, h('strong', {}, `Claimed by ${them}`)),
    h('p', { className: 'meta' }, new Date(claim.created_at).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })),
    h('p', { className: 'hint' }, `Sorted it out with ${them}? Take it over and they'll be told it's no longer theirs to get.`),
    h('div', { className: 'row' },
      confirmButton('Take over this claim', () => { dlg.close(); takeOver(item, claim); }, 'quiet danger'),
      h('button', { className: 'quiet', onclick: () => dlg.close() }, 'Close')));
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // tap outside the box
  document.body.append(dlg);
  dlg.showModal();
}

async function takeOver(item, claim) {
  const { data, error } = await db.rpc('take_over_claim', { target: item.id });
  if (error || !data) {
    await load();
    return say(error ? `Sorry, that didn't work: ${error.message}` : `Too late: "${item.title}" was just removed.`);
  }
  ping();
  load();
}

function giftStatus(item, who) {
  const claim = claimOf(item);
  const out = [];
  if (item.added_by !== item.owner_id) {
    const from = item.added_by === me.id ? 'you' : nameOf(item.added_by);
    out.push(h('p', { className: 'tag' }, `💡 Idea from ${from}. ${who} can't see this.`));
  }
  if (!claim) out.push(h('span', { className: 'meta date', title: addedOn(item) },
    new Date(item.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })));
  if (!claim) {
    out.push(h('button', {
      onclick: () => claimGift(item, who),
    }, "I'll get this"));
  } else if (claim.claimer_id === me.id) {
    out.push(h('p', { className: 'yours' }, "✓ You're getting this ", unclaimButton(item)));
    if (new Date(item.updated_at) > new Date(claim.created_at)) {
      out.push(h('p', { className: 'warn' }, '✎ Changed since you claimed it. Check the details.'));
    }
  } else {
    out.push(h('button', { className: 'link taken', title: 'When it was claimed, and taking it over',
      onclick: () => claimDialog(item, claim) }, `Taken by ${nameOf(claim.claimer_id)}`));
  }
  if (item.added_by === me.id) out.push(h('div', { className: 'row' }, editButton(item), removeButton(item)));
  return out;
}

// ── Birthdays: countdown list + one dot per day for the next 365 days ───

const startOfDay = (t) => new Date(t.getFullYear(), t.getMonth(), t.getDate());
// Days from `today` until the next time this 'YYYY-MM-DD' birthday comes round (0 = today).
// shortcut: 29 Feb birthdays count as 1 Mar in non-leap years.
function daysUntil(birthday, today) {
  const [, m, d] = birthday.split('-').map(Number);
  const t = startOfDay(today);
  let next = new Date(t.getFullYear(), m - 1, d);
  if (next < t) next = new Date(t.getFullYear() + 1, m - 1, d);
  return Math.round((next - t) / 864e5); // round: daylight-saving days are 23 or 25 hours
}
// Age at their next birthday (`days` away). null when the birth year can't be real (e.g. 0001 from a typo).
function ageTurning(birthday, days, today) {
  const born = Number(birthday.slice(0, 4));
  if (born < 1900) return null;
  const t = startOfDay(today);
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() + days).getFullYear() - born;
}
// January to December of `year`: one row per month, one entry per day (so day N is always column N).
function yearByMonth(year) {
  return Array.from({ length: 12 }, (_, m) => ({
    month: m,
    days: Array.from({ length: new Date(year, m + 1, 0).getDate() }, (_, i) => new Date(year, m, i + 1)),
  }));
}
// Calendar key for a birthday in `year`; 29 Feb sits on 1 Mar when the year has no 29th.
function dayKey(birthday, year) {
  const [m, d] = birthday.split('-').slice(1).map(Number);
  const date = new Date(year, m - 1, d); // new Date rolls 29 Feb over to 1 Mar by itself
  return `${date.getMonth()}-${date.getDate()}`;
}

// ── Birthday entry: day + month, year optional ──
// No year is stored as year 0004 (a leap year, so 29 Feb is allowed); ageTurning() treats any year
// before 1900 as unknown, so ages are simply left out.
const NO_YEAR = '0004';
const BDAY_HELP = 'Birthday needs a day and a month that exist, or just a year (years 1900 to this year).';
// A birthday as the date boxes see it: 'YYYY-MM-DD', just 'YYYY' (day and month unknown), or null.
const bdayOf = (p) => p?.birthday ?? (p?.birth_year ? String(p.birth_year) : null);
// The columns to save for a value from the boxes: a year on its own goes in birth_year.
const bdaySave = (v) => (v && !v.includes('-') ? { birthday: null, birth_year: Number(v) } : { birthday: v, birth_year: null });
function birthdayFields(birthday, name) {
  const [y, m, d] = birthday ? birthday.split('-').map(Number) : [];
  const pick = (label, opts, current) => h('select', { ariaLabel: `${name}: ${label.toLowerCase()}` },
    h('option', { value: '' }, label), opts.map(([v, text]) => h('option', { value: v, selected: v === current }, text)));
  const day = pick('Day', Array.from({ length: 31 }, (_, i) => [i + 1, String(i + 1)]), d);
  const month = pick('Month', Array.from({ length: 12 }, (_, i) =>
    [i + 1, new Date(2000, i, 1).toLocaleDateString(undefined, { month: 'short' })]), m);
  const year = h('input', {
    type: 'number', inputMode: 'numeric', min: 1900, max: new Date().getFullYear(), placeholder: 'Year',
    ariaLabel: `${name}: year (optional)`, value: y >= 1900 ? String(y) : '',
  });
  const box = h('span', { className: 'bday-fields', role: 'group', ariaLabel: name }, day, month, year);
  // 'YYYY-MM-DD', 'YYYY' (year only), null when all three are empty, or undefined when incomplete or impossible.
  box.read = () => {
    const dd = Number(day.value), mm = Number(month.value), yy = year.value.trim();
    if (!dd && !mm && !yy) return null;
    if (!dd && !mm) { // year only
      const yr = Number(yy);
      return Number.isInteger(yr) && yr >= 1900 && yr <= new Date().getFullYear() ? String(yr) : undefined;
    }
    if (!dd || !mm) return undefined;
    const yr = yy ? Number(yy) : 2004; // check the day against a leap year when there's no year
    if (yy && !(Number.isInteger(yr) && yr >= 1900 && yr <= new Date().getFullYear())) return undefined;
    if (new Date(yr, mm - 1, dd).getMonth() !== mm - 1) return undefined; // 31 Apr, or 29 Feb in a non-leap year
    return `${yy ? String(yr) : NO_YEAR}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  };
  return box;
}
// Admin rows save as soon as the date is complete: a day/month pick saves at once, the year when its box is left
// ('change', not 'input', so a year isn't saved digit by digit). Leaving it half-done shows the help.
const bdayDrafts = new Map(); // row key → [day, month, year] typed in Admin but not saved yet
// key: survives redraws (member id, or 'c3' for a celebration); current(): saved value; save(value): runs the update.
// canClear: whether emptying all three boxes is a valid value (a birthday can be removed; a celebration needs a date).
function adminDateBoxes(key, label, current, save, help, canClear = true) {
  const box = birthdayFields(current(), label);
  box.classList.add('bday');
  const fields = [...box.querySelectorAll('select, input')];
  bdayDrafts.get(key)?.forEach((v, i) => { fields[i].value = v; });
  const value = () => { const v = box.read(); return v === null && !canClear ? undefined : v; };
  box.addEventListener('input', () => bdayDrafts.set(key, fields.map((f) => f.value)));
  box.addEventListener('change', () => {
    const v = value();
    if (v === undefined) return; // not finished yet
    bdayDrafts.delete(key); // valid: saved below (or unchanged), so the database copy is the truth again
    if (v !== current()) save(v);
  });
  box.addEventListener('focusout', (e) => {
    if (!box.contains(e.relatedTarget) && value() === undefined) say(`${label}: ${help}`);
  });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  return box;
}
const adminBirthday = (p) => adminDateBoxes(p.id, `${p.name}'s birthday`,
  () => bdayOf(people.find((x) => x.id === p.id)),
  (v) => run(db.from('members').update(bdaySave(v)).eq('id', p.id)), BDAY_HELP);
const CEL_HELP = 'The date needs a day and a month, or just a year.';
const adminEventDate = (e) => adminDateBoxes(e.id, e.name,
  () => { const c = events.find((x) => x.id === e.id); return c?.birthday ?? (c?.year ? String(c.year) : null); },
  (v) => { const { birthday: date, birth_year: year } = bdaySave(v); run(db.from('celebrations').update({ date, year }).eq('id', e.dbId)); },
  CEL_HELP, false);
const fmtDay = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const monthDay = (birthday) => birthday.split('-').slice(1).map(Number); // [month 1-12, day]
// "Turns 21 tomorrow" / "Turns 27 in 108 days"; just "Tomorrow" when the age is unknown.
const countdown = (n, age) => {
  const text = `${age === null ? '' : `turns ${age} `}${n === 0 ? 'today 🎂' : n === 1 ? 'tomorrow' : `in ${n} days`}`;
  return text[0].toUpperCase() + text.slice(1);
};

function birthdaysView() {
  const today = new Date();
  const withBday = [...people, ...extras].filter((p) => p.birthday).map((p) => ({ ...p, days: daysUntil(p.birthday, today) }));
  const mine = withBday.find((p) => p.id === me.id);
  const soonest = [...withBday].sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
  const missing = people.filter((p) => !p.birthday && !p.birth_year);
  const yearOnly = people.filter((p) => !p.birthday && p.birth_year);
  const undated = events.filter((e) => !e.birthday); // year only: listed after the dated ones, no countdown or dot
  const dated = events.filter((e) => e.birthday).map((e) => ({ ...e, days: daysUntil(e.birthday, today) }))
    .sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));

  // Which names fall on each day of this year, keyed by "month-day".
  const year = today.getFullYear(), t0 = startOfDay(today).getTime();
  const onDay = new Map();
  for (const p of [...withBday, ...dated]) {
    const k = dayKey(p.birthday, year);
    onDay.set(k, [...(onDay.get(k) ?? []), p]);
  }

  // Tapping a row or birthday dot highlights those people in both places; tapping again clears it.
  const pick = (ids) => {
    picked = ids.every((id) => picked.includes(id)) && ids.length === picked.length ? [] : ids;
    render();
  };
  const clickable = (ids, label) => ({
    role: 'button', tabIndex: 0, ariaPressed: String(ids.some((id) => picked.includes(id))), ariaLabel: label,
    onclick: () => pick(ids),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(ids); } },
  });

  const row = (p) => {
    const isMe = p.id === me.id, age = ageTurning(p.birthday, p.days, today);
    const cls = ['card', 'bday-row', isMe && 'me', picked.includes(p.id) && 'selected'].filter(Boolean).join(' ');
    return h('li', { className: cls, ...clickable([p.id], `Highlight ${p.name} on the calendar`) },
      h('strong', {}, isMe ? `${p.name} (you)` : p.name),
      h('span', { className: 'meta' }, fmtDay(new Date(2000, monthDay(p.birthday)[0] - 1, monthDay(p.birthday)[1]))),
      h('span', { className: p.days <= 7 ? 'soon' : 'meta' }, p.event ? eventCountdown(p.days, age) : countdown(p.days, age)));
  };

  return h('section', {},
    h('h2', {}, 'Birthdays'),
    !mine && h('p', { className: 'hint' }, 'Add your own birthday from the menu under your name (top right).'),
    h('ul', {}, soonest.map(row)),
    h('details', { className: 'events', open: eventsOpen, ontoggle: (e) => { eventsOpen = e.target.open; } },
      // A purple dot was tapped while this is closed: light up the button so people know where the date is listed.
      h('summary', { className: !eventsOpen && events.some((e) => picked.includes(e.id)) ? 'nudge' : '' }, `Other celebratory dates${events.length ? ` (${events.length})` : ''}`),
      events.length > 0 && h('ul', {}, dated.map(row),
        // Year only: same row, no countdown, and not tappable (there's no calendar dot to light up).
        undated.map((e) => h('li', { className: 'card bday-row' },
          h('strong', {}, e.name), h('span', { className: 'meta' }, String(e.year)), h('span', { className: 'meta' }, 'Day not known')))),
      !events.length && h('p', { className: 'hint' }, me.is_admin ? 'None yet. Add anniversaries and other dates in Admin.' : 'None yet.')),
    h('h3', {}, String(year)),
    h('div', { className: 'dots', ariaLabel: `Calendar of ${year} with birthdays marked; today is highlighted` },
      // Day numbers along the top, in the same 31 columns as the dots.
      h('div', { className: 'dot-row dot-axis', ariaHidden: 'true' }, h('span'),
        h('div', { className: 'dot-days' }, Array.from({ length: 31 }, (_, i) =>
          h('span', { className: [1, 5, 10, 15, 20, 25, 31].includes(i + 1) ? 'axis key' : 'axis' }, String(i + 1))))),
      yearByMonth(year).map((r) => h('div', { className: 'dot-row' },
        h('span', { className: 'dot-month' }, new Date(year, r.month, 1).toLocaleDateString(undefined, { month: 'short' })),
        h('div', { className: 'dot-days' }, r.days.map((day) => {
          const who = onDay.get(`${day.getMonth()}-${day.getDate()}`);
          const when = day.getTime() === t0 ? 'today' : day.getTime() < t0 && 'past';
          const cls = ['dot', who && 'bday', who?.every((p) => p.event) && 'event', who?.some((p) => p.id === me.id) && 'mine', when,
            who?.some((p) => picked.includes(p.id)) && 'selected'].filter(Boolean).join(' ');
          const label = `${fmtDay(day)}${who ? ': ' + who.map((p) => p.name).join(', ') : ''}`;
          return h('span', { className: cls, title: label, ...(who && clickable(who.map((p) => p.id), label)) },
            who ? who[0].name[0] : '');
        }))))),
    yearOnly.length > 0 && h('p', { className: 'hint' },
      `Date not known yet: ${yearOnly.map((p) => `${p.name} (born ${p.birth_year})`).join(', ')}.`),
    missing.length > 0 && h('p', { className: 'hint' }, `No birthday set yet: ${missing.map((p) => p.name).join(', ')}.`));
}

// Anniversaries: "25 years in 108 days"; just the countdown when the first year is unknown.
const eventCountdown = (n, years) => {
  const when = n === 0 ? 'today 🎉' : n === 1 ? 'tomorrow' : `in ${n} days`;
  const text = !(years >= 1) ? when : `${years} year${years === 1 ? '' : 's'} ${when}`;
  return text[0].toUpperCase() + text.slice(1);
};

// ── Admin: everything, spoilers included ────────────────────────────────

function adminView() {
  const part = (...kids) => h('div', { className: 'admin-part' }, ...kids); // grey line between parts
  return h('section', {}, part(
    h('h3', {}, 'People'),
    h('ul', {}, links.map((p) => h('li', { className: 'card person-row' },
      h('strong', {}, p.name),
      adminBirthday(p),
      h('div', { className: 'row' },
        h('button', { onclick: () => copy(linkFor(p.key)) }, 'Copy link'),
        h('button', { className: 'quiet', onclick: () => rename(p) }, 'Rename'),
        confirmButton('New link', () => newLink(p)),  // old link stops working
        // Removing a person also deletes their list, ideas and claims.
        p.id !== me.id && confirmButton('Remove', () => run(db.from('members').delete().eq('id', p.id)), 'quiet danger'))))),
    addPersonForm()),
    part(adminEvents()),
    part(adminList()),
    part(securityLog()),
    part(h('h3', {}, 'Backup'),
      h('p', { className: 'hint' }, "Downloads everyone, every list, idea and claim, and everyone's links, as a file. Keep it private."),
      h('button', { className: 'quiet', onclick: downloadBackup }, 'Download backup')));
}

// Everything the admin can see, as one JSON file. Removing gifts is permanent, so this is the only way back.
function downloadBackup() {
  const members = links.map((l) => ({ ...people.find((p) => p.id === l.id), ...l }));
  const data = { exported_at: new Date().toISOString(), members, items };
  const a = h('a', {
    href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })),
    download: `family-gift-list-backup-${new Date().toLocaleDateString('en-CA')}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Security log: honeypots, wrong links, admin probes, unknown addresses ──
const INCIDENT = {
  'decoy-admin-login': ['high', 'Used a decoy API login'],
  'decoy-export-keys': ['high', 'Asked the API for everyone\'s links (decoy)'],
  'decoy-debug-sql': ['high', 'Tried to run SQL through the API (decoy)'],
  'admin-probe': ['high', 'Used an admin function without admin rights'],
  'trap-login': ['high', 'Tried the fake admin login page'],
  'trap-page': ['high', 'Opened the fake admin login page'],
  'bad-link': ['medium', 'Opened the site with a wrong or old link'],
  'not-found': ['low', 'Opened an address that doesn\'t exist'],
};
function securityLog() {
  const fresh = incidents.filter((i) => i.id > (newSince ?? 0)).length;
  const row = (i) => {
    const [level, label] = INCIDENT[i.kind] ?? ['high', i.kind];
    const who = i.member_id ? nameOf(i.member_id) : `Stranger${i.key_hint ? `, link starting ${i.key_hint}` : ''}`;
    const where = [i.ip, i.country].filter(Boolean).join(', ') || 'unknown address';
    return h('li', { className: `incident ${level}${i.id > (newSince ?? 0) ? ' new' : ''}` },
      h('p', {}, h('strong', {}, label), ' · ', new Date(i.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })),
      h('p', { className: 'meta' }, `${who} · ${where}`),
      i.detail && h('p', { className: 'meta' }, i.detail),
      h('p', { className: 'meta ua' }, [i.user_agent, i.origin && `from ${i.origin}`].filter(Boolean).join(' · ') || 'no browser details'));
  };
  return h('section', { className: 'card security' },
    h('h3', {}, '🛡 Security log'),
    h('p', { className: fresh ? 'warn' : 'meta' }, !incidents.length ? 'Nothing suspicious logged.'
      : `${incidents.length} incident${incidents.length === 1 ? '' : 's'} logged` + (fresh ? `, ${fresh} new since you last looked.` : '.')),
    incidents.length > 0 && h('details', { open: fresh > 0 },
      h('summary', {}, 'Show details'),
      h('ul', { className: 'incidents' }, incidents.map(row)),
      confirmButton('Clear log', () => run(db.from('incidents').delete().gte('id', 0).select('id')), 'quiet danger')));
}

// One person's full list at a time. Starts on nobody, so spoilers only show when you pick someone.
function adminList() {
  if (!people.some((p) => p.id === adminPerson)) adminPerson = null;
  const list = items.filter((i) => i.owner_id === adminPerson);
  return h('div', {},
    h('label', { className: 'pick' }, 'Show list for',
      h('select', { onchange: (e) => { adminPerson = Number(e.target.value) || null; editing = null; render(); } },
        h('option', { value: '', selected: adminPerson === null }, 'Choose a person…'),
        people.map((p) => h('option', { value: p.id, selected: p.id === adminPerson }, p.name)))),
    h('p', { className: 'warn' }, '⚠ Spoilers: lists here show everything, including what has been bought for you.'),
    adminPerson !== null && h('ul', { className: 'notes' }, list.map((i) => itemCard(i, ...adminControls(i)))),
    adminPerson !== null && !list.length && h('p', { className: 'hint' }, 'Nothing on this list yet.'));
}

function adminControls(item) {
  const claim = claimOf(item);
  return [
    item.added_by !== item.owner_id && h('p', { className: 'tag' }, `💡 Idea from ${nameOf(item.added_by)}`),
    claim
      ? h('p', { className: 'taken' }, `Claimed by ${nameOf(claim.claimer_id)} `, unclaimButton(item))
      : h('p', { className: 'meta' }, 'Not claimed'),
    h('div', { className: 'row' }, editButton(item), removeButton(item)),
  ];
}

function addPersonForm() {
  const form = h('form', { className: 'row' },
    h('label', {}, 'Add a person', h('input', { name: 'name', required: true, maxLength: 60 })),
    h('button', { type: 'submit' }, 'Add'));
  form.onsubmit = (e) => {
    e.preventDefault();
    const name = new FormData(form).get('name').trim();
    if (name) run(db.from('members').insert({ name }));
  };
  return form;
}

// Other celebratory dates: shown in a dropdown under the Birthdays list, with their own colour on the calendar.
function adminEvents() {
  const date = birthdayFields(null, 'Date');
  const form = h('form', { className: 'row' },
    h('label', {}, 'What', h('input', { name: 'title', required: true, maxLength: 80, placeholder: "e.g. Mum & Dad's anniversary" })),
    h('div', { className: 'bday-field' }, h('span', {}, 'Date (or just a year)'), date),
    h('button', { type: 'submit' }, 'Add'));
  form.onsubmit = (e) => {
    e.preventDefault();
    const title = new FormData(form).get('title').trim(), when = date.read();
    if (!when) return say(CEL_HELP);
    const { birthday: d, birth_year: y } = bdaySave(when); // same split as birthdays: a lone year goes in `year`
    if (title) run(db.from('celebrations').insert({ title, date: d, year: y }));
  };
  return h('div', {},
    h('h3', {}, 'Other celebratory dates'),
    h('ul', {}, events.map((e) => h('li', { className: 'card person-row' },
      h('strong', {}, e.name),
      adminEventDate(e),
      h('div', { className: 'row' },
        h('button', { className: 'quiet', onclick: () => renameEvent(e) }, 'Rename'),
        confirmButton('Remove', () => run(db.from('celebrations').delete().eq('id', e.dbId)), 'quiet danger'))))),
    form);
}

function renameEvent(e) {
  const title = prompt(`New name for ${e.name}`, e.name)?.trim();
  if (title && title !== e.name) run(db.from('celebrations').update({ title }).eq('id', e.dbId));
}

function rename(p) {
  const name = prompt(`New name for ${p.name}`, p.name)?.trim();
  if (name) run(db.from('members').update({ name }).eq('id', p.id));
}

async function newLink(p) {
  const { data, error } = await db.rpc('reset_link', { target: p.id });
  if (error) return say(`Sorry, that didn't work: ${error.message}`);
  if (p.id === me.id) { // my own key changed: switch to it straight away
    localStorage.setItem('familyKey', data);
    return location.reload();
  }
  load();
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { say("Couldn't copy the link. Use Share instead, or copy it from the Backup file."); }
}

load();
