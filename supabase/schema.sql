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
