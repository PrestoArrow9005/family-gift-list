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
