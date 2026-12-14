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
