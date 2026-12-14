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
