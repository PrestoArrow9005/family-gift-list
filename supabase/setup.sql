-- ═══════════════════════════════════════════════════════════════════════════
--  Family Gift List: one-time database setup
--  Supabase → SQL Editor → New query → paste ALL of this file.
--  Scroll to the very bottom, change 'Your name', then press Run.
--  The result is the end of your admin link (see README, step 3).
-- ═══════════════════════════════════════════════════════════════════════════

-- Family Christmas List.
-- Nobody logs in: each person's secret key travels in the `x-family-key` request header,
-- and every rule below asks "whose key is this?" via me().
-- The site only ever uses the `anon` role; `authenticated` gets nothing.

-- ── Tables ──────────────────────────────────────────────────────────────

create table public.members (
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) > 0),
  key text not null unique default replace(gen_random_uuid()::text, '-', ''),
  is_admin boolean not null default false,
  birthday date  -- optional; year 0004 means "year not given" (a leap year, so 29 Feb works)
);

-- ── Who is asking? ──────────────────────────────────────────────────────
-- security definer: these read members.key, which the API itself can never select.

create function public.me() returns bigint
language sql stable security definer set search_path = '' as $$
  select m.id from public.members m
  where m.key = nullif(current_setting('request.headers', true), '')::json ->> 'x-family-key'
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.is_admin from public.members m where m.id = public.me()), false)
$$;

create function public.whoami() returns table (id bigint, name text, is_admin boolean)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name, m.is_admin from public.members m where m.id = public.me()
$$;

create function public.member_links() returns table (id bigint, name text, key text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name, m.key from public.members m where public.is_admin() order by m.name
$$;

-- Admin names for the "contact an admin" error message: family members only, never strangers.
create function public.admin_names() returns setof text
language sql stable security definer set search_path = '' as $$
  select m.name from public.members m where m.is_admin and public.me() is not null order by m.name
$$;

create function public.reset_link(target bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare new_key text;
begin
  if not public.is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.members set key = replace(gen_random_uuid()::text, '-', '')
  where id = target returning key into new_key;
  return new_key;
end $$;

create table public.items (
  id bigint generated always as identity primary key,
  owner_id bigint not null references public.members on delete cascade,  -- whose list
  added_by bigint not null default public.me() references public.members on delete cascade,
  title text not null check (length(trim(title)) > 0),
  url text,
  notes text,  -- unused by the site since "Gift and description" replaced it
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Claims live in their own table because RLS hides rows, not columns:
-- a `claimed` column on items would be visible to the item's owner.
create table public.claims (
  item_id bigint primary key references public.items on delete cascade,  -- one claim per item
  claimer_id bigint not null default public.me() references public.members on delete cascade,
  created_at timestamptz not null default now()
);

create index on public.items (owner_id);
create index on public.items (added_by);
create index on public.claims (claimer_id);

-- updated_at only moves when the gift itself changes, so "changed since you claimed it" means something.
create function public.touch_item() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.title, new.url, new.notes) is distinct from (old.title, old.url, old.notes) then
    new.updated_at := clock_timestamp();
  end if;
  return new;
end $$;

create trigger items_touch before update on public.items
for each row execute function public.touch_item();

-- ── What the API may touch at all (column level) ────────────────────────

revoke all on public.members, public.items, public.claims from anon, authenticated;

grant select (id, name, birthday) on public.members to anon;    -- never `key` or `is_admin`
grant insert (name, birthday), update (name, birthday), delete on public.members to anon;  -- RLS: self (update) or admin
grant select, delete on public.items to anon;                   -- RLS: delete your own, or admin
grant insert (owner_id, title, url, notes) on public.items to anon;
grant update (title, url, notes) on public.items to anon;
grant select, delete on public.claims to anon;
grant insert (item_id) on public.claims to anon;

revoke execute on function public.touch_item() from public, anon, authenticated;

-- The site only uses `anon`. Supabase's advisor will still flag these as "anon can run a security
-- definer function": that's intended — each one only ever answers for the caller's own key.
revoke execute on function public.me(), public.is_admin(), public.whoami(), public.member_links(),
  public.reset_link(bigint), public.admin_names() from public, authenticated;
grant execute on function public.me(), public.is_admin(), public.whoami(), public.member_links(),
  public.reset_link(bigint), public.admin_names() to anon;

-- ── Row level security ──────────────────────────────────────────────────
-- me() is null for a missing/wrong key, which makes every rule below false.

alter table public.members enable row level security;
alter table public.items enable row level security;
alter table public.claims enable row level security;

create policy members_read on public.members for select to anon
  using (public.me() is not null);
create policy members_admin_insert on public.members for insert to anon
  with check (public.is_admin());
-- Rename yourself (column grants allow only `name`); the admin can rename anyone.
create policy members_update on public.members for update to anon
  using (id = public.me() or public.is_admin()) with check (id = public.me() or public.is_admin());
create policy members_admin_delete on public.members for delete to anon
  using (public.is_admin());

-- You never see secret ideas others added to your own list.
create policy items_read on public.items for select to anon
  using (owner_id <> public.me() or added_by = public.me() or public.is_admin());
create policy items_insert on public.items for insert to anon
  with check (added_by = public.me());
create policy items_update on public.items for update to anon
  using (added_by = public.me() or public.is_admin())
  with check (added_by = public.me() or public.is_admin());
-- Removing is a real delete (no trash); claims on it cascade away.
create policy items_delete on public.items for delete to anon
  using (added_by = public.me() or public.is_admin());

-- The heart of it: claims on your own items are invisible to you.
create policy claims_read on public.claims for select to anon
  using (public.is_admin() or exists (
    select 1 from public.items i where i.id = claims.item_id and i.owner_id <> public.me()));
-- Owners can't even try to claim their own items. RLS runs before the unique check,
-- so a duplicate-key error can never reveal "already claimed" to the owner.
create policy claims_insert on public.claims for insert to anon
  with check (claimer_id = public.me() and exists (
    select 1 from public.items i
    where i.id = claims.item_id and i.owner_id <> public.me()));
create policy claims_delete on public.claims for delete to anon
  using (claimer_id = public.me() or public.is_admin());

-- ── Security log and honeypots ──────────────────────────────────────────
-- Applied after this file as migration honeypot_incidents: see supabase/honeypot.sql.
-- It also replaces member_links() and reset_link() so non-admin calls are logged instead of erroring.
-- Taking over someone else's claim: see supabase/take_over_claim.sql (migration take_over_claim).
-- Birthdays-only relatives (calendar, no gift list): see supabase/birthdays.sql (migration extra_birthdays).

-- Honeypots + security log. Applied as migration `honeypot_incidents`; also folded into schema.sql.
--
-- Anything suspicious lands in public.incidents, which only the admin can read or clear.
-- Sources: decoy API functions nobody legitimate calls, admin functions called without admin rights,
-- wrong/old links, trap pages, and unknown addresses (reported by the site's own pages).

create table public.incidents (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  detail text,
  member_id bigint references public.members on delete set null,  -- who, if their link was valid
  key_hint text,      -- first 4 characters of a wrong link, to spot old or mistyped links
  ip text,
  country text,
  user_agent text,
  origin text,
  referer text
);
create index on public.incidents (at);

-- New tables in this project are open to anon/authenticated by default: lock this one down.
revoke all on public.incidents from public, anon, authenticated;
grant select, delete on public.incidents to anon;  -- RLS below: admin only
alter table public.incidents enable row level security;
create policy incidents_admin_read on public.incidents for select to anon using (public.is_admin());
create policy incidents_admin_delete on public.incidents for delete to anon using (public.is_admin());

-- Internal recorder: never callable through the API.
create function public.record_incident(kind text, detail text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  h json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}');
  k text := h ->> 'x-family-key';
  who bigint := public.me();
begin
  -- Flood guard: keep at most 300 per hour and 2000 in total.
  if (select count(*) from public.incidents where at > now() - interval '1 hour') >= 300 then return; end if;
  delete from public.incidents where id <= (select max(id) - 2000 from public.incidents);
  insert into public.incidents (kind, detail, member_id, key_hint, ip, country, user_agent, origin, referer)
  values (
    left(kind, 40), left(detail, 1000), who,
    case when who is null and coalesce(k, '') <> '' then left(k, 4) || '… (' || length(k) || ' characters)' end,
    left(coalesce(h ->> 'cf-connecting-ip', split_part(h ->> 'x-forwarded-for', ',', 1), h ->> 'x-real-ip'), 64),
    left(h ->> 'cf-ipcountry', 8), left(h ->> 'user-agent', 400), left(h ->> 'origin', 200), left(h ->> 'referer', 400));
end $$;

-- What the site's pages may report (anyone can call it; only these kinds are kept).
create function public.report_incident(kind text, detail text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if kind in ('bad-link', 'not-found', 'trap-page', 'trap-login') then
    perform public.record_incident(kind, detail);
  end if;
end $$;

-- ── Decoys: tempting names in the public API list. Nothing legitimate ever calls them. ──
create function public.admin_login(username text default null, password text default null) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform public.record_incident('decoy-admin-login',
    format('Tried to log in as %L (password of %s characters; the password itself is not stored)',
      left(username, 60), coalesce(length(password), 0)));
  return json_build_object('ok', false, 'error', 'invalid credentials');
end $$;

create function public.export_all_keys() returns setof text
language plpgsql security definer set search_path = '' as $$
begin
  perform public.record_incident('decoy-export-keys', 'Asked for every member''s secret link');
  return;
end $$;

create function public.debug_sql(query text default null) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform public.record_incident('decoy-debug-sql', 'Tried to run SQL: ' || left(coalesce(query, '(none)'), 500));
  return json_build_object('ok', false, 'error', 'permission denied');
end $$;

-- ── Real admin functions now log non-admin attempts (and quietly return nothing). ──
create or replace function public.member_links() returns table (id bigint, name text, key text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    perform public.record_incident('admin-probe', 'Tried to list everyone''s links without admin rights');
    return;
  end if;
  return query select m.id, m.name, m.key from public.members m order by m.name;
end $$;

-- No error for non-admins any more: an error would roll back the log entry.
create or replace function public.reset_link(target bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare new_key text;
begin
  if not public.is_admin() then
    perform public.record_incident('admin-probe', format('Tried to reset member %s''s link without admin rights', target));
    return null;
  end if;
  update public.members set key = replace(gen_random_uuid()::text, '-', '')
  where id = target returning key into new_key;
  return new_key;
end $$;

revoke execute on function public.record_incident(text, text) from public, anon, authenticated;
revoke execute on function public.report_incident(text, text), public.admin_login(text, text),
  public.export_all_keys(), public.debug_sql(text) from public, authenticated;
grant execute on function public.report_incident(text, text), public.admin_login(text, text),
  public.export_all_keys(), public.debug_sql(text) to anon;

-- "Taken by Sam" → Take over this claim. Applied as migration `take_over_claim`.
-- Moves a gift's claim to the caller (or claims it, if it was just unclaimed). The previous claimer's
-- site tells them it's no longer theirs to get. Never on your own list: you can't even see those claims.
create function public.take_over_claim(target bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
declare who bigint := public.me();
begin
  if who is null or not exists (select 1 from public.items i where i.id = target and i.owner_id <> who) then
    return false;
  end if;
  insert into public.claims (item_id, claimer_id) values (target, who)
  on conflict (item_id) do update set claimer_id = excluded.claimer_id, created_at = now();
  return true;
end $$;

revoke execute on function public.take_over_claim(bigint) from public, authenticated;
grant execute on function public.take_over_claim(bigint) to anon;

-- Birthdays-only people (extended family): on the birthday calendar, no gift list, no link.
-- Applied as migration `extra_birthdays`. Family can read; only the admin can change them.
create table public.extra_birthdays (
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) > 0),
  birthday date not null  -- year 0004 means "year not given", as on members
);

alter table public.extra_birthdays enable row level security;
revoke all on public.extra_birthdays from anon, authenticated;
grant select, delete on public.extra_birthdays to anon;
grant insert (name, birthday), update (name, birthday) on public.extra_birthdays to anon;

create policy extra_birthdays_read on public.extra_birthdays for select to anon
  using (public.me() is not null);
create policy extra_birthdays_admin_insert on public.extra_birthdays for insert to anon
  with check (public.is_admin());
create policy extra_birthdays_admin_update on public.extra_birthdays for update to anon
  using (public.is_admin()) with check (public.is_admin());
create policy extra_birthdays_admin_delete on public.extra_birthdays for delete to anon
  using (public.is_admin());


-- Other celebratory dates (anniversaries etc.) for the Birthdays page. Applied as migration `celebrations`.
-- Family can read; only the admin can add, change or remove them.
create table public.celebrations (
  id bigint generated always as identity primary key,
  title text not null check (length(trim(title)) > 0),
  date date not null  -- year 0004 means "year not given", as for birthdays
);

alter table public.celebrations enable row level security;
revoke all on public.celebrations from anon, authenticated;
grant select, delete on public.celebrations to anon;
grant insert (title, date), update (title, date) on public.celebrations to anon;

create policy celebrations_read on public.celebrations for select to anon
  using (public.me() is not null);
create policy celebrations_admin_insert on public.celebrations for insert to anon
  with check (public.is_admin());
create policy celebrations_admin_update on public.celebrations for update to anon
  using (public.is_admin()) with check (public.is_admin());
create policy celebrations_admin_delete on public.celebrations for delete to anon
  using (public.is_admin());

-- Year-only birthdays ("born 2023, date unknown"). Applied as migration `birth_year`.
-- Used only while `birthday` is empty; saving a full date clears it again. Same rules as `birthday`:
-- everyone in the family can read it, you can set your own, the admin can set anyone's.
alter table public.members add column birth_year smallint check (birth_year between 1900 and 2100);
grant select (birth_year), insert (birth_year), update (birth_year) on public.members to anon;

-- Year-only celebratory dates ("Mum & Dad's wedding (2001)"). Applied as migration `celebration_year`.
-- Either a full date, or just a year (used only while `date` is empty); never neither.
alter table public.celebrations alter column date drop not null;
alter table public.celebrations add column year smallint check (year between 1900 and 2100);
alter table public.celebrations add constraint celebrations_date_or_year check (date is not null or year is not null);
grant insert (year), update (year) on public.celebrations to anon;

-- ═══════════════════════════════════════════════════════════════════════════
--  ✏  YOUR ADMIN ACCOUNT: change 'Your name' to your name (keep the quotes),
--     then press Run. Copy the result (it starts with #k=). It is the end of
--     your admin link, so keep it secret, like a password.
-- ═══════════════════════════════════════════════════════════════════════════
insert into public.members (name, is_admin) values ('Your name', true)
returning '#k=' || key as add_this_to_the_end_of_your_site_address;
