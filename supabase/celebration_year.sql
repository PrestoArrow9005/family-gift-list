-- Year-only celebratory dates ("Mum & Dad's wedding (2001)"). Applied as migration `celebration_year`.
-- Either a full date, or just a year (used only while `date` is empty); never neither.
alter table public.celebrations alter column date drop not null;
alter table public.celebrations add column year smallint check (year between 1900 and 2100);
alter table public.celebrations add constraint celebrations_date_or_year check (date is not null or year is not null);
grant insert (year), update (year) on public.celebrations to anon;
