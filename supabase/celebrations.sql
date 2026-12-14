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
