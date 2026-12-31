-- Avatar checks: the chosen face reaches trip-mates through the snapshot, outsiders can't read it, and only set_avatar writes it.
-- Run with: sh scripts/test-db.sh supabase/tests/database/avatars.test.sql   (one transaction, never committed)
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000b1', 'orgb1@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000b2', 'mateb2@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000b3', 'outb3@example.test', 'authenticated', 'authenticated', '{}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_user || '@example.test')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b1');
  perform set_config('test.trip', public.create_trip(gen_random_uuid(), 'TEST avatars', '', '2027-02-01', '2027-02-05')::text, true);
  perform set_config('test.token', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b2');
  perform public.redeem_invite(current_setting('test.token')); end $$;

-- The organizer picks a face.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b1');
  perform set_config('test.rev', (select revision::text from public.trip where id = current_setting('test.trip')::uuid), true); end $$;
select is(public.set_avatar('sun-hat'), 'sun-hat', 'set_avatar saves a key');
select cmp_ok((select revision from public.trip where id = current_setting('test.trip')::uuid), '>', current_setting('test.rev')::bigint,
  'choosing a face bumps the revision of the caller''s trips');
select throws_ok($q$select public.set_avatar('Not A Key!')$q$, '23514', null, 'a malformed key is refused');
select throws_ok($q$insert into public.profile (user_id, avatar) values ('00000000-0000-4000-8000-0000000000b1', 'cap')$q$,
  '42501', null, 'clients cannot write profile rows directly');

-- A trip-mate sees it in the snapshot; their own unset face is null.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b2'); end $$;
select is((select m ->> 'avatar' from jsonb_array_elements(public.members_json(current_setting('test.trip')::uuid)) m
  where m ->> 'userId' = '00000000-0000-4000-8000-0000000000b1'), 'sun-hat', 'trip-mates see the chosen face');
select is((select m ->> 'avatar' from jsonb_array_elements(public.members_json(current_setting('test.trip')::uuid)) m
  where m ->> 'userId' = '00000000-0000-4000-8000-0000000000b2'), null, 'a member who never picked has no key');

-- Someone with no shared trip can't read it.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b3'); end $$;
select is_empty($q$select avatar from public.profile where user_id = '00000000-0000-4000-8000-0000000000b1'$q$,
  'outsiders cannot read another person''s face');

-- Clearing goes back to the default.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b1'); end $$;
select is(public.set_avatar(null), null, 'set_avatar(null) clears the choice');
select is((select avatar from public.profile where user_id = '00000000-0000-4000-8000-0000000000b1'), null, 'the cleared row reads null');

select * from finish();
rollback;
