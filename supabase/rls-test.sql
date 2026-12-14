-- Proves the privacy rules by acting as different family members through the same `anon`
-- role the website uses. Everything happens in a sub-transaction that is always rolled back,
-- so no test data is left behind. Success = the final row says ALL RLS CHECKS PASSED;
-- any broken rule stops with an "assertion failed" error naming it.
do $$
declare
  a bigint; b bigint; c bigint; adm bigint;   -- members
  ka text; kb text; kc text; kadm text;       -- their secret keys
  a1 bigint; a2 bigint; idea bigint; spare bigint;  -- items
  n int;
  newkey text;
  t1 timestamptz; t2 timestamptz;
begin
  begin
    insert into public.members (name) values ('Test A') returning id, key into a, ka;
    insert into public.members (name) values ('Test B') returning id, key into b, kb;
    insert into public.members (name) values ('Test C') returning id, key into c, kc;
    insert into public.members (name, is_admin) values ('Test Admin', true) returning id, key into adm, kadm;

    perform set_config('role', 'anon', true);  -- from here on, exactly what the website can do

    -- ── A: own list ──
    perform set_config('request.headers', json_build_object('x-family-key', ka)::text, true);
    select count(*) into n from public.whoami() w where w.name = 'Test A' and not w.is_admin;
    assert n = 1, 'whoami does not identify A';
    insert into public.items (owner_id, title) values (a, 'scarf') returning id into a1;
    insert into public.items (owner_id, title) values (a, 'book') returning id into a2;

    -- ── B: claims A's scarf, adds a secret idea to A's list ──
    perform set_config('request.headers', json_build_object('x-family-key', kb)::text, true);
    insert into public.claims (item_id) values (a1);
    insert into public.items (owner_id, title) values (a, 'surprise') returning id into idea;
    update public.items set notes = 'blue' where id = idea;
    get diagnostics n = row_count;
    assert n = 1, 'B cannot edit own secret idea';

    -- ── A can't see any of that ──
    perform set_config('request.headers', json_build_object('x-family-key', ka)::text, true);
    select count(*) into n from public.claims where item_id in (a1, a2, idea);  -- only test rows: real claims may exist
    assert n = 0, 'LEAK: owner can see claims on own items';
    select count(*) into n from public.items where owner_id = a;
    assert n = 2, 'LEAK: owner can see secret ideas on own list';
    update public.items set title = 'hacked' where id = idea;
    get diagnostics n = row_count;
    assert n = 0, 'owner can edit a hidden secret idea';
    begin
      insert into public.claims (item_id) values (a1);  -- already claimed: must fail on RLS, not on the unique key
      assert false, 'LEAK: owner could claim own item';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.claims (item_id) values (a2);
      assert false, 'owner could claim own unclaimed item';
    exception when insufficient_privilege then null;
    end;
    begin
      perform key from public.members;
      assert false, 'LEAK: API can read members.key';
    exception when insufficient_privilege then null;
    end;

    -- ── A edits and deletes own items, but can't delete the hidden idea ──
    select updated_at into t1 from public.items where id = a1;
    update public.items set title = 'red scarf' where id = a1;
    select updated_at into t2 from public.items where id = a1;
    assert t2 > t1, 'editing does not move updated_at';
    delete from public.items where id = a2;
    get diagnostics n = row_count;
    assert n = 1, 'owner cannot delete own item';
    delete from public.items where id = idea;
    get diagnostics n = row_count;
    assert n = 0, 'owner deleted a hidden secret idea';

    -- ── C: sees B's claim and the idea, but can't touch them ──
    perform set_config('request.headers', json_build_object('x-family-key', kc)::text, true);
    select count(*) into n from public.claims where item_id = a1 and claimer_id = b;
    assert n = 1, 'others cannot see claims';
    select count(*) into n from public.items where id = idea;
    assert n = 1, 'others cannot see secret ideas';
    insert into public.claims (item_id) values (idea);
    begin
      insert into public.claims (item_id) values (idea);
      assert false, 'double claim allowed';
    exception when unique_violation then null;
    end;
    delete from public.claims where item_id = a1;
    get diagnostics n = row_count;
    assert n = 0, 'C removed B''s claim';
    update public.items set title = 'x' where id = idea;
    get diagnostics n = row_count;
    assert n = 0, 'C edited B''s idea';
    delete from public.items where id = a1;
    get diagnostics n = row_count;
    assert n = 0, 'C deleted someone else''s item';

    -- ── C is not an admin ──
    select count(*) into n from public.member_links();
    assert n = 0, 'LEAK: non-admin can list links';
    assert public.reset_link(b) is null, 'non-admin reset a link';  -- logged as an admin probe, no error
    select count(*) into n from public.incidents;
    assert n = 0, 'LEAK: non-admin can read the security log';
    begin
      insert into public.incidents (kind) values ('fake');
      assert false, 'non-admin wrote to the security log directly';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.record_incident('fake', 'x');
      assert false, 'API can call the internal incident recorder';
    exception when insufficient_privilege then null;
    end;
    perform public.report_incident('made-up-kind', 'ignored');
    begin
      insert into public.members (name) values ('Intruder');
      assert false, 'non-admin added a member';
    exception when insufficient_privilege then null;
    end;
    update public.members set name = 'x' where id = b;
    get diagnostics n = row_count;
    assert n = 0, 'non-admin renamed a member';
    update public.members set name = 'Test C renamed' where id = c;
    get diagnostics n = row_count;
    assert n = 1, 'member cannot rename themselves';
    update public.members set birthday = '1990-03-14' where id = c;
    get diagnostics n = row_count;
    assert n = 1, 'member cannot set own birthday';
    update public.members set birthday = '1990-03-14' where id = b;
    get diagnostics n = row_count;
    assert n = 0, 'member set someone else''s birthday';
    select count(*) into n from public.members where id = c and birthday = '1990-03-14';
    assert n = 1, 'members cannot read birthdays';
    delete from public.members where id = b;
    get diagnostics n = row_count;
    assert n = 0, 'non-admin removed a member';

    -- ── No key / wrong key: sees nothing, can do nothing ──
    foreach newkey in array array['{}', '{"x-family-key":"not-a-real-key"}'] loop
      perform set_config('request.headers', newkey, true);
      select count(*) into n from public.whoami();
      assert n = 0, 'stranger is recognised';
      select count(*) into n from public.members;
      assert n = 0, 'stranger can see members';
      select count(*) into n from public.items;
      assert n = 0, 'stranger can see items';
      select count(*) into n from public.claims;
      assert n = 0, 'stranger can see claims';
      select count(*) into n from public.admin_names();
      assert n = 0, 'stranger can see admin names';
      select count(*) into n from public.incidents;
      assert n = 0, 'stranger can read the security log';
      delete from public.incidents;
      get diagnostics n = row_count;
      assert n = 0, 'stranger cleared the security log';
      begin
        insert into public.items (owner_id, title) values (a, 'spam');
        assert false, 'stranger added an item';
      exception when insufficient_privilege or not_null_violation then null;
      end;
    end loop;

    -- ── Taking over a claim ──
    -- B holds the claim on A's scarf (a1) at this point.
    perform set_config('request.headers', json_build_object('x-family-key', kc)::text, true);
    assert public.take_over_claim(a1), 'C cannot take over B''s claim';
    select count(*) into n from public.claims where item_id = a1 and claimer_id = c;
    assert n = 1, 'take-over did not move the claim to C';
    perform set_config('request.headers', json_build_object('x-family-key', ka)::text, true);
    assert not public.take_over_claim(a1), 'LEAK: owner could take over a claim on own item';
    perform set_config('request.headers', '{"x-family-key":"not-a-real-key"}', true);
    assert not public.take_over_claim(a1), 'stranger took over a claim';
    perform set_config('request.headers', json_build_object('x-family-key', kb)::text, true);
    assert public.take_over_claim(a1), 'B cannot take the claim back';  -- leave it with B for the admin checks below

    -- Strangers poking at decoys and trap pages get logged.
    perform set_config('request.headers', '{"x-family-key":"zzzzwrongkey","user-agent":"rls-test"}', true);
    perform public.admin_login('admin', 'hunter2');
    perform public.export_all_keys();
    perform public.debug_sql('select 1');
    perform public.report_incident('trap-page', 'rls-test');

    -- ── Admin sees and edits everything ──
    perform set_config('request.headers', json_build_object('x-family-key', kadm)::text, true);
    select count(*) into n from public.incidents where member_id = c and kind = 'admin-probe';
    assert n = 2, 'admin probes by a member were not logged';
    select count(*) into n from public.incidents where kind = 'made-up-kind';
    assert n = 0, 'report_incident accepted an unknown kind';
    select count(*) into n from public.incidents where user_agent = 'rls-test' and key_hint = 'zzzz… (12 characters)'
      and kind in ('decoy-admin-login', 'decoy-export-keys', 'decoy-debug-sql', 'trap-page');
    assert n = 4, 'decoys or trap page not logged with details';
    select count(*) into n from public.incidents where detail like '%hunter2%';
    assert n = 0, 'LEAK: decoy login stored a password';
    delete from public.incidents where user_agent = 'rls-test' or member_id = c;
    get diagnostics n = row_count;
    assert n = 6, 'admin cannot clear the security log';
    select count(*) into n from public.claims where item_id in (a1, idea);
    assert n = 2, 'admin cannot see all claims';
    select count(*) into n from public.items where owner_id = a;
    assert n = 2, 'admin cannot see all items';
    select count(*) into n from public.member_links() where id in (a, b, c, adm);
    assert n = 4, 'admin cannot list links';
    update public.items set notes = 'admin edit' where id = a1;
    get diagnostics n = row_count;
    assert n = 1, 'admin cannot edit items';
    delete from public.claims where item_id = a1;
    get diagnostics n = row_count;
    assert n = 1, 'admin cannot unclaim';
    insert into public.items (owner_id, title) values (b, 'spare') returning id into spare;
    delete from public.items where id = spare;
    get diagnostics n = row_count;
    assert n = 1, 'admin cannot delete items';
    insert into public.members (name) values ('Test D');
    update public.members set name = 'Test D2' where name = 'Test D';
    get diagnostics n = row_count;
    assert n = 1, 'admin cannot rename';
    delete from public.members where name = 'Test D2';
    get diagnostics n = row_count;
    assert n = 1, 'admin cannot remove people';
    newkey := public.reset_link(b);
    assert newkey is not null and newkey <> kb, 'admin cannot reset links';

    -- B's old link is dead, new one works
    perform set_config('request.headers', json_build_object('x-family-key', kb)::text, true);
    select count(*) into n from public.whoami();
    assert n = 0, 'old link still works after reset';
    perform set_config('request.headers', json_build_object('x-family-key', newkey)::text, true);
    select count(*) into n from public.whoami();
    assert n = 1, 'new link does not work';

    raise exception 'rollback';  -- undo all test data
  exception when raise_exception then
    if sqlerrm <> 'rollback' then raise; end if;
  end;
end $$;

select 'ALL RLS CHECKS PASSED' as result;
