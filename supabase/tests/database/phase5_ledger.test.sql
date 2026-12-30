-- Phase 5 checks: expenses, shares and settlements (IMPLEMENTATION.md §6.6, §10 Ledger).
-- Run with: sh scripts/test-db.sh   (one transaction, never committed)
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a5', 'org5@example.test', 'authenticated', 'authenticated', '{"full_name":"Org"}'),
  ('00000000-0000-4000-8000-0000000000b5', 'edit5@example.test', 'authenticated', 'authenticated', '{"full_name":"Ed"}'),
  ('00000000-0000-4000-8000-0000000000c5', 'view5@example.test', 'authenticated', 'authenticated', '{"full_name":"Vi"}'),
  ('00000000-0000-4000-8000-0000000000d5', 'out5@example.test', 'authenticated', 'authenticated', '{}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_user || '@example.test')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a5');
  perform set_config('test.trip', public.create_trip(gen_random_uuid(), 'TEST ledger', '', '2027-05-10', '2027-05-14', 'EUR')::text, true);
  perform set_config('test.edit_token', public.create_invite(current_setting('test.trip')::uuid, 'editor') ->> 'token', true);
  perform set_config('test.view_token', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b5'); perform public.redeem_invite(current_setting('test.edit_token')); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000c5'); perform public.redeem_invite(current_setting('test.view_token')); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a5');
  perform set_config('test.org', (select id::text from public.trip_member where trip_id = current_setting('test.trip')::uuid and role = 'organizer'), true);
  perform set_config('test.ed', (select id::text from public.trip_member where trip_id = current_setting('test.trip')::uuid and role = 'editor'), true);
  perform set_config('test.vi', (select id::text from public.trip_member where trip_id = current_setting('test.trip')::uuid and role = 'viewer'), true);
  perform set_config('test.x1', '51111111-1111-4111-8111-111111111111', true);
  perform set_config('test.x2', '52222222-2222-4222-8222-222222222222', true); end $$;

-- Everyone joined in this one transaction; give them distinct join times so member order is the real order.
-- joined_at is protected by member_before_update, so the trigger is off for this one setup statement.
reset role;
alter table public.trip_member disable trigger member_before_update;
update public.trip_member set joined_at = now() - case role when 'organizer' then interval '3 hours' when 'editor' then interval '2 hours' else interval '1 hour' end
  where trip_id = current_setting('test.trip')::uuid;
alter table public.trip_member enable trigger member_before_update;
set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a5'); end $$;

create function pg_temp.shares(p_pairs text[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('member', split_part(pair, '=', 1), 'share', split_part(pair, '=', 2)::bigint)) from unnest(p_pairs) pair
$$;
grant execute on function pg_temp.shares(text[]) to authenticated;
create function pg_temp.save(p_id text, p_version integer, p_currency text, p_amount bigint, p_payer text, p_split text, p_pairs text[]) returns integer language sql as $$
  select public.save_expense(current_setting('test.trip')::uuid, p_id::uuid, p_version, 'Dinner', p_currency, p_amount, p_payer::uuid, p_split, pg_temp.shares(p_pairs))
$$;
grant execute on function pg_temp.save(text, integer, text, bigint, text, text, text[]) to authenticated;

-- Equal split: 10.00 EUR over three, the extra cent to the first member in join order.
select is(pg_temp.save(current_setting('test.x1'), null, 'EUR', 1000, current_setting('test.org'), 'equal',
  array[current_setting('test.org') || '=334', current_setting('test.ed') || '=333', current_setting('test.vi') || '=333']), 1, 'equal split with remainder saves');
select is((select array_agg(share order by share desc) from public.expense_share where expense_id = current_setting('test.x1')::uuid), array[334, 333, 333]::bigint[], 'shares stored');
select throws_ok(format('select pg_temp.save(%L, null, %L, 1000, %L, %L, %L)', gen_random_uuid(), 'EUR', current_setting('test.org'), 'equal',
  array[current_setting('test.org') || '=333', current_setting('test.ed') || '=334', current_setting('test.vi') || '=333']), '22023', 'invalid_shares',
  'the remainder must follow member order');
select is(pg_temp.save(current_setting('test.x1'), null, 'EUR', 1000, current_setting('test.org'), 'equal',
  array[current_setting('test.org') || '=334', current_setting('test.ed') || '=333', current_setting('test.vi') || '=333']), 1, 'a replayed new expense returns the first save');
select is((select count(*)::integer from public.expense_share where expense_id = current_setting('test.x1')::uuid), 3, 'replay adds no shares');

-- Exact split with the payer excluded; shares must sum to the amount.
select throws_ok(format('select pg_temp.save(%L, null, %L, 900, %L, %L, %L)', gen_random_uuid(), 'EUR', current_setting('test.ed'), 'exact',
  array[current_setting('test.org') || '=500', current_setting('test.vi') || '=300']), '22023', 'invalid_shares', 'exact shares must add up');
select is(pg_temp.save(current_setting('test.x2'), null, 'EUR', 900, current_setting('test.ed'), 'exact',
  array[current_setting('test.org') || '=600', current_setting('test.vi') || '=300']), 1, 'payer can be left out of an exact split');
select throws_ok(format('select pg_temp.save(%L, null, %L, 900, %L, %L, %L)', gen_random_uuid(), 'EUR', current_setting('test.ed'), 'exact',
  array[current_setting('test.org') || '=1000', current_setting('test.vi') || '=-100']), '22023', 'invalid_shares', 'negative shares are rejected');

-- Currencies: zero and three decimals, and the range limit.
select is(pg_temp.save(gen_random_uuid()::text, null, 'JPY', 1500, current_setting('test.org'), 'equal',
  array[current_setting('test.org') || '=750', current_setting('test.ed') || '=750']), 1, 'JPY in whole yen');
select throws_ok(format('select pg_temp.save(%L, null, %L, 1000000, %L, %L, %L)', gen_random_uuid(), 'JPY', current_setting('test.org'), 'exact',
  array[current_setting('test.org') || '=1000000']), '22023', 'invalid_amount', '1,000,000 yen is out of range');
select is(pg_temp.save(gen_random_uuid()::text, null, 'KWD', 1001, current_setting('test.org'), 'equal',
  array[current_setting('test.org') || '=501', current_setting('test.ed') || '=500']), 1, 'three-decimal KWD');
select throws_ok(format('select pg_temp.save(%L, null, %L, 0, %L, %L, %L)', gen_random_uuid(), 'EUR', current_setting('test.org'), 'exact',
  array[current_setting('test.org') || '=0']), '22023', 'invalid_amount', 'zero amounts are rejected');

-- Editing against a version.
select is(public.save_expense(current_setting('test.trip')::uuid, current_setting('test.x2')::uuid, 1, 'Museum', 'EUR', 900,
  current_setting('test.ed')::uuid, 'exact', pg_temp.shares(array[current_setting('test.org') || '=450', current_setting('test.vi') || '=450'])), 2, 'edit bumps the version');
select is(public.save_expense(current_setting('test.trip')::uuid, current_setting('test.x2')::uuid, 1, 'Late', 'EUR', 900,
  current_setting('test.ed')::uuid, 'exact', pg_temp.shares(array[current_setting('test.org') || '=900'])), null, 'a stale edit is a conflict');
select is((select description from public.expense where id = current_setting('test.x2')::uuid), 'Museum', 'the conflicting edit changed nothing');

-- Clients cannot write ledger tables directly.
select throws_ok(format('insert into public.expense (id, trip_id, payer_member, description, currency, amount, split) values (%L, %L, %L, %L, %L, 1, %L)',
  gen_random_uuid(), current_setting('test.trip'), current_setting('test.org'), 'Direct', 'EUR', 'exact'), '42501', null, 'no direct expense inserts');
select throws_ok(format('update public.expense_share set share = 0 where expense_id = %L', current_setting('test.x1')), '42501', null, 'no direct share edits');

-- Settlements: against the displayed revision, once per request ID.
do $$ begin perform set_config('test.req', '53333333-3333-4333-8333-333333333333', true);
  perform set_config('test.rev', (select revision::text from public.trip where id = current_setting('test.trip')::uuid), true); end $$;
select throws_ok(format('select public.record_settlement(%L, %L, %s, %L, %L, %L, 333)', current_setting('test.trip'), gen_random_uuid(),
  current_setting('test.rev')::bigint - 1, current_setting('test.vi'), current_setting('test.org'), 'EUR'), 'P0001', 'stale_suggestion', 'a stale suggestion is refused');
select is(public.record_settlement(current_setting('test.trip')::uuid, current_setting('test.req')::uuid, current_setting('test.rev')::bigint,
  current_setting('test.vi')::uuid, current_setting('test.org')::uuid, 'EUR', 333) ->> 'replayed', 'false', 'settlement recorded');
select is(public.record_settlement(current_setting('test.trip')::uuid, current_setting('test.req')::uuid, current_setting('test.rev')::bigint,
  current_setting('test.vi')::uuid, current_setting('test.org')::uuid, 'EUR', 333) ->> 'replayed', 'true', 'a replayed settlement returns the first');
select is((select count(*)::integer from public.settlement where trip_id = current_setting('test.trip')::uuid), 1, 'replay records once');
select throws_ok(format('select public.record_settlement(%L, %L, %s, %L, %L, %L, 10)', current_setting('test.trip'), gen_random_uuid(),
  (select revision from public.trip where id = current_setting('test.trip')::uuid), current_setting('test.org'), current_setting('test.org'), 'EUR'),
  '22023', 'invalid_member', 'sender and recipient differ');

-- Reversal: an opposite entry linked to the original, once.
do $$ begin perform set_config('test.paid', (select id::text from public.settlement where request_id = current_setting('test.req')::uuid), true); end $$;
select is(public.reverse_settlement(current_setting('test.paid')::uuid, gen_random_uuid()) ->> 'replayed', 'false', 'payment reversed');
select is(public.reverse_settlement(current_setting('test.paid')::uuid, gen_random_uuid()) ->> 'replayed', 'true', 'a second reversal returns the first');
select is((select sender_member::text || '>' || recipient_member::text from public.settlement where reverses = current_setting('test.paid')::uuid),
  current_setting('test.org') || '>' || current_setting('test.vi'), 'reversal swaps sender and recipient');
select throws_ok(format('select public.reverse_settlement(%L, %L)', (select id from public.settlement where reverses = current_setting('test.paid')::uuid), gen_random_uuid()),
  '22023', 'invalid_reversal', 'a reversal cannot be reversed');

-- Snapshot carries the ledger.
select is(jsonb_array_length(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'expenses'), 4, 'expenses in the snapshot');
select is((select x -> 'shares' from jsonb_array_elements(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'expenses') x where x ->> 'id' = current_setting('test.x1')),
  jsonb_build_array(jsonb_build_object('memberId', current_setting('test.org'), 'share', 334), jsonb_build_object('memberId', current_setting('test.ed'), 'share', 333),
    jsonb_build_object('memberId', current_setting('test.vi'), 'share', 333)), 'shares in member order');
select is((select count(*)::integer from jsonb_array_elements(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'settlements') s where (s ->> 'reversed')::boolean), 1, 'reversed payments are marked');

-- Categories (20270102120000_expense_category.sql): validated, stored, kept by the older nine-argument save, in the snapshot.
do $$ begin perform set_config('test.x3', '54444444-4444-4444-8444-444444444444', true); end $$;
select is((select category from public.expense where id = current_setting('test.x1')::uuid), 'other', 'expenses saved without a category are Other');
select is(public.save_expense(current_setting('test.trip')::uuid, current_setting('test.x3')::uuid, null, 'Tram', 'EUR', 300,
  current_setting('test.org')::uuid, 'exact', pg_temp.shares(array[current_setting('test.org') || '=300']), 'transport'), 1, 'expense saved with a category');
select is((select category from public.expense where id = current_setting('test.x3')::uuid), 'transport', 'category stored');
select throws_ok(format('select public.save_expense(%L, %L, null, %L, %L, 300, %L, %L, %L::jsonb, %L)', current_setting('test.trip'), gen_random_uuid(),
  'Tram', 'EUR', current_setting('test.org'), 'exact', pg_temp.shares(array[current_setting('test.org') || '=300'])::text, 'flights'),
  '22023', 'invalid_category', 'unknown categories are rejected');
select is(public.save_expense(current_setting('test.trip')::uuid, current_setting('test.x3')::uuid, 1, 'Tram', 'EUR', 300,
  current_setting('test.org')::uuid, 'exact', pg_temp.shares(array[current_setting('test.org') || '=300']), 'food'), 2, 'editing changes the category');
select is(pg_temp.save(current_setting('test.x3'), 2, 'EUR', 300, current_setting('test.org'), 'exact', array[current_setting('test.org') || '=300']), 3,
  'an older app copy can still edit');
select is((select category from public.expense where id = current_setting('test.x3')::uuid), 'food', 'an older app edit keeps the category');
select is((select x ->> 'category' from jsonb_array_elements(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'expenses') x
  where x ->> 'id' = current_setting('test.x3')), 'food', 'snapshot carries the category');

-- Viewers and outsiders.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000c5'); end $$;
select isnt_empty('select 1 from public.expense where trip_id = ' || quote_literal(current_setting('test.trip')), 'viewer reads expenses');
select throws_ok(format('select pg_temp.save(%L, null, %L, 100, %L, %L, %L)', gen_random_uuid(), 'EUR', current_setting('test.vi'), 'exact',
  array[current_setting('test.vi') || '=100']), '42501', null, 'viewer cannot add expenses');
select throws_ok(format('select public.record_settlement(%L, %L, 1, %L, %L, %L, 1)', current_setting('test.trip'), gen_random_uuid(),
  current_setting('test.vi'), current_setting('test.org'), 'EUR'), '42501', null, 'viewer cannot record payments');
select throws_ok(format('select public.delete_expense(%L)', current_setting('test.x1')), '42501', null, 'viewer cannot delete expenses');
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000d5'); end $$;
select is_empty('select 1 from public.expense where trip_id = ' || quote_literal(current_setting('test.trip')), 'outsiders see no expenses');
select is_empty('select 1 from public.settlement where trip_id = ' || quote_literal(current_setting('test.trip')), 'outsiders see no settlements');

-- Removed members keep their history and can settle, but are not new participants.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a5');
  update public.trip_member set state = 'removed' where id = current_setting('test.vi')::uuid; end $$;
select throws_ok(format('select pg_temp.save(%L, null, %L, 100, %L, %L, %L)', gen_random_uuid(), 'EUR', current_setting('test.org'), 'exact',
  array[current_setting('test.vi') || '=100']), '22023', 'invalid_member', 'removed members are not new participants');
select is((select count(*)::integer from public.expense_share where member_id = current_setting('test.vi')::uuid), 2, 'removed member keeps their shares');
select is(public.record_settlement(current_setting('test.trip')::uuid, gen_random_uuid(), (select revision from public.trip where id = current_setting('test.trip')::uuid),
  current_setting('test.vi')::uuid, current_setting('test.org')::uuid, 'EUR', 100) ->> 'replayed', 'false', 'a removed member can still settle');

-- Deleting an expense removes its shares and bumps the revision.
do $$ begin perform set_config('test.rev', (select revision::text from public.trip where id = current_setting('test.trip')::uuid), true); end $$;
select lives_ok(format('select public.delete_expense(%L)', current_setting('test.x2')), 'editor deletes an expense');
select is_empty(format('select 1 from public.expense_share where expense_id = %L', current_setting('test.x2')), 'its shares go with it');
select cmp_ok((select revision from public.trip where id = current_setting('test.trip')::uuid), '>', current_setting('test.rev')::bigint, 'revision bumped');

select * from finish();
rollback;
