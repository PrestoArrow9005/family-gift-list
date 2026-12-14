-- ═══════════════════════════════════════════════════════════════════════════
--  Upgrade from v1.0 to v1.1. Only if you set the site up with v1.0!
--  (A new setup just runs setup.sql, which already includes all of this.)
--  Supabase → SQL Editor → New query → paste ALL of this file → Run. Run it once only.
-- ═══════════════════════════════════════════════════════════════════════════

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
