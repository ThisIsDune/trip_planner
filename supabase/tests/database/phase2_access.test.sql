-- Phase 2 access checks (IMPLEMENTATION.md §3, §10 Access and Concurrency).
-- Run with: supabase test db --remote   (everything happens in one transaction and is rolled back)
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-00000000000a', 'olivia@example.test', 'authenticated', 'authenticated', '{"full_name":"Olivia"}'),
  ('00000000-0000-4000-8000-00000000000b', 'ben@example.test', 'authenticated', 'authenticated', '{"full_name":"Ben"}'),
  ('00000000-0000-4000-8000-00000000000c', 'chen@example.test', 'authenticated', 'authenticated', '{"full_name":"Chen"}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated',
    'email', p_user || '@example.test', 'user_metadata', json_build_object('full_name', 'Traveler ' || right(p_user, 1)))::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

-- Organizer creates a trip; a replayed request ID returns the same trip.
set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000a'); end $$;
do $$ begin perform set_config('test.trip', public.create_trip('11111111-1111-4111-8111-111111111111', 'Milan and Venice', 'Italy', '2027-05-10', '2027-05-14')::text, true); end $$;
select is(public.create_trip('11111111-1111-4111-8111-111111111111', 'Milan and Venice', 'Italy', '2027-05-10', '2027-05-14')::text,
  current_setting('test.trip'), 'replayed create_trip returns the first trip');
select is(jsonb_array_length(public.list_trips()), 1, 'organizer lists the trip');
select is(public.auth_role(current_setting('test.trip')::uuid), 'organizer', 'creator is organizer');
select is(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'members' -> 0 ->> 'name', 'Traveler a', 'organizer name comes from the profile');
select throws_ok($$insert into public.trip (title, start_date, end_date, created_by, request_id)
  values ('x', '2027-01-01', '2027-01-01', auth.uid(), gen_random_uuid())$$, '42501', null, 'trips are created only through create_trip');
select throws_ok($$select token_digest from public.invite$$, '42501', null, 'invite digests are never readable');
select throws_ok($$select public.create_trip(gen_random_uuid(), 'Bad', '', '2027-05-10', '2027-05-01')$$, '23514', null, 'end before start is rejected');
do $$ begin perform set_config('test.view_token', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true); end $$;
do $$ begin perform set_config('test.spare_token', public.create_invite(current_setting('test.trip')::uuid, 'editor') ->> 'token', true); end $$;
select throws_ok(format('select public.create_invite(%L, %L)', current_setting('test.trip'), 'organizer'), '22023', null, 'invites cannot grant organizer');

-- An outsider sees nothing and can change nothing.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000b'); end $$;
select is(jsonb_array_length(public.list_trips()), 0, 'outsider lists no trips');
select is(public.trip_snapshot(current_setting('test.trip')::uuid), null, 'outsider gets no snapshot');
select is_empty(format('update public.trip set title = %L where id = %L returning 1', 'Hacked', current_setting('test.trip')), 'outsider cannot update the trip');
select throws_ok(format('select public.create_invite(%L, %L)', current_setting('test.trip'), 'viewer'), '42501', null, 'outsider cannot create invites');

-- Joining: peek, redeem, replay, reuse by someone else.
select is(public.peek_invite(current_setting('test.view_token')) ->> 'title', 'Milan and Venice', 'peek shows the trip title for a valid link');
select is(public.peek_invite(repeat('0', 64)) ->> 'status', 'invalid', 'unknown token is invalid');
select is(public.peek_invite('not-a-token') ->> 'status', 'invalid', 'malformed token is invalid');
select is(public.redeem_invite(current_setting('test.view_token')) ->> 'status', 'joined', 'viewer joins');
select is(public.redeem_invite(current_setting('test.view_token')) ->> 'status', 'member', 'replayed redemption returns the membership');
select is(public.auth_role(current_setting('test.trip')::uuid), 'viewer', 'joined as viewer');
select is(public.redeem_invite(current_setting('test.spare_token')) ->> 'status', 'member', 'another link does not change the role');
select is(public.auth_role(current_setting('test.trip')::uuid), 'viewer', 'role unchanged by a second link');

-- Viewer can read but not write.
select is(jsonb_array_length(public.list_trips()), 1, 'viewer lists the trip');
select is_empty(format('update public.trip set title = %L where id = %L returning 1', 'Viewer edit', current_setting('test.trip')), 'viewer cannot update the trip');
select is_empty(format('update public.trip_member set role = %L where trip_id = %L returning 1', 'editor', current_setting('test.trip')), 'viewer cannot change roles');
select is_empty('select id from public.invite', 'viewer cannot list invites');
select is_empty(format('delete from public.trip where id = %L returning 1', current_setting('test.trip')), 'viewer cannot delete the trip');
select is(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'invites', '[]'::jsonb, 'viewer snapshot has no invites');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000c'); end $$;
select is(public.redeem_invite(current_setting('test.view_token')) ->> 'status', 'used', 'a used link cannot be redeemed by someone else');
select is(public.peek_invite(current_setting('test.view_token')) ->> 'title', null, 'peek hides the title of a used link');

-- Organizer promotes the viewer, guarded by version; organizer row is fixed.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000a'); end $$;
do $$ begin perform set_config('test.rev', (select revision::text from public.trip where id = current_setting('test.trip')::uuid), true); end $$;
select isnt_empty(format('update public.trip_member set role = %L where trip_id = %L and user_id = %L and version = 1 returning 1',
  'editor', current_setting('test.trip'), '00000000-0000-4000-8000-00000000000b'), 'organizer changes a role');
select ok((select revision from public.trip where id = current_setting('test.trip')::uuid) > current_setting('test.rev')::bigint, 'role change bumps the revision');
select is_empty(format('update public.trip_member set role = %L where trip_id = %L and user_id = %L and version = 1 returning 1',
  'viewer', current_setting('test.trip'), '00000000-0000-4000-8000-00000000000b'), 'stale member version updates nothing');
select throws_ok(format('update public.trip_member set role = %L where trip_id = %L and user_id = %L',
  'editor', current_setting('test.trip'), '00000000-0000-4000-8000-00000000000a'), 'P0001', 'organizer_fixed', 'organizer cannot change own role');
select throws_ok(format('update public.trip_member set role = %L where trip_id = %L and user_id = %L',
  'organizer', current_setting('test.trip'), '00000000-0000-4000-8000-00000000000b'), 'P0001', 'organizer_fixed', 'no organizer transfer');

-- Editor edits with a version filter; a stale version is a conflict.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000b'); end $$;
select isnt_empty(format('update public.trip set title = %L where id = %L and version = 1 returning 1', 'Milan, Venice', current_setting('test.trip')), 'editor updates the trip');
select is((select version from public.trip where id = current_setting('test.trip')::uuid), 2, 'update bumps the version');
select is_empty(format('update public.trip set title = %L where id = %L and version = 1 returning 1', 'Stale', current_setting('test.trip')), 'stale trip version updates nothing');
select throws_ok(format('update public.trip set revision = 1 where id = %L', current_setting('test.trip')), '42501', null, 'revision is not client-writable');
select is_empty(format('delete from public.trip where id = %L returning 1', current_setting('test.trip')), 'editor cannot delete the trip');
select throws_ok(format('select public.create_invite(%L, %L)', current_setting('test.trip'), 'viewer'), '42501', null, 'editor cannot create invites');

-- Revoked and expired links.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000a'); end $$;
do $$ begin perform set_config('test.revoked', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true); end $$;
select isnt_empty(format('update public.invite set revoked_at = now() where trip_id = %L and role = %L and redeemed_at is null and revoked_at is null returning 1',
  current_setting('test.trip'), 'viewer'), 'organizer revokes a link');
do $$ begin perform set_config('test.expired', public.create_invite(current_setting('test.trip')::uuid, 'editor') ->> 'token', true); end $$;
reset role;
update public.invite set expires_at = now() - interval '1 minute' where token_digest = public.invite_digest(current_setting('test.expired'));
set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000c'); end $$;
select is(public.redeem_invite(current_setting('test.revoked')) ->> 'status', 'revoked', 'a revoked link is refused');
select is(public.redeem_invite(current_setting('test.expired')) ->> 'status', 'expired', 'an expired link is refused');
select is(public.auth_role(current_setting('test.trip')::uuid), null, 'refused links grant nothing');

-- Removal ends access; a new link lets the traveler back in.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000a'); end $$;
select isnt_empty(format('update public.trip_member set state = %L where trip_id = %L and user_id = %L returning 1',
  'removed', current_setting('test.trip'), '00000000-0000-4000-8000-00000000000b'), 'organizer removes a member');
do $$ begin perform set_config('test.rejoin', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000b'); end $$;
select is(jsonb_array_length(public.list_trips()), 0, 'removed member lists no trips');
select is(public.trip_snapshot(current_setting('test.trip')::uuid), null, 'removed member gets no snapshot');
select is(public.redeem_invite(current_setting('test.rejoin')) ->> 'status', 'joined', 'removed member can rejoin with a new link');
select is(public.auth_role(current_setting('test.trip')::uuid), 'viewer', 'rejoined with the new link role');

-- Anonymous callers get nothing.
reset role;
set local role anon;
select throws_ok('select id from public.trip', '42501', null, 'anon cannot read trips');
select throws_ok('select public.list_trips()', '42501', null, 'anon cannot call RPCs');

-- Organizer deletes the trip; memberships and invites go with it.
reset role;
set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-00000000000a'); end $$;
select isnt_empty(format('delete from public.trip where id = %L returning 1', current_setting('test.trip')), 'organizer deletes the trip');
reset role;
select is((select count(*)::int from public.trip_member where trip_id = current_setting('test.trip')::uuid), 0, 'memberships deleted with the trip');

select * from finish();
rollback;
