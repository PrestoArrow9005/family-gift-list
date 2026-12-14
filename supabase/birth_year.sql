-- Year-only birthdays ("born 2023, date unknown"). Applied as migration `birth_year`.
-- Used only while `birthday` is empty; saving a full date clears it again. Same rules as `birthday`:
-- everyone in the family can read it, you can set your own, the admin can set anyone's.
alter table public.members add column birth_year smallint check (birth_year between 1900 and 2100);
grant select (birth_year), insert (birth_year), update (birth_year) on public.members to anon;
