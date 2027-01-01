-- Opening-time checks run in one transaction on a database with the Phase 6 migration.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a6', 'opening-organizer@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000e6', 'opening-editor@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000b6', 'opening-viewer@example.test', 'authenticated', 'authenticated', '{}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;
do $$ begin
  perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a6');
  perform set_config('test.trip', public.create_trip(gen_random_uuid(), 'TEST opening', '', '2027-11-12', '2027-11-13')::text, true);
  perform set_config('test.editor', public.create_invite(current_setting('test.trip')::uuid, 'editor') ->> 'token', true);
  perform set_config('test.viewer', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true);
  perform pg_temp.act_as('00000000-0000-4000-8000-0000000000e6');
  perform public.redeem_invite(current_setting('test.editor'));
end $$;

select lives_ok(format($q$insert into public.booking (trip_id, title, category, opens_at_local, opens_zone, opens_at)
  values (%L, 'Test Dinner', 'restaurant', '2027-11-07 01:30', 'America/Toronto', '2027-11-07 05:30+00')$q$,
  current_setting('test.trip')), 'editor can save the first overlap instant');
select lives_ok(format($q$update public.booking set opens_at = '2027-11-07 06:30+00' where trip_id = %L$q$,
  current_setting('test.trip')), 'editor can select the second overlap instant');
select throws_ok(format($q$update public.booking set opens_at = '2027-11-07 07:30+00' where trip_id = %L$q$,
  current_setting('test.trip')), '23514', null, 'an instant that does not match the wall time is rejected');

do $$ begin
  perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b6');
  perform public.redeem_invite(current_setting('test.viewer'));
end $$;
select is((select jsonb_build_array(b->>'opensAtLocal', b->>'opensZone', ((b->>'opensAt')::timestamptz at time zone 'UTC')::text)
  from jsonb_array_elements(public.trip_snapshot(current_setting('test.trip')::uuid)->'bookings') b),
  '["2027-11-07T01:30", "America/Toronto", "2027-11-07 06:30:00"]'::jsonb, 'viewer sees the wall time, zone and chosen instant');
select is_empty(format($q$update public.booking set opens_at = null, opens_at_local = null, opens_zone = null where trip_id = %L returning id$q$,
  current_setting('test.trip')), 'viewer cannot update an opening time');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000e6'); end $$;
select lives_ok(format($q$update public.booking set opens_at = null, opens_at_local = null, opens_zone = null where trip_id = %L$q$,
  current_setting('test.trip')), 'editor can clear an opening time');
select ok(exists(select 1 from public.booking where trip_id = current_setting('test.trip')::uuid and opens_at is null
  and opens_at_local is null and opens_zone is null), 'all three opening fields were cleared');

update public.booking set opens_at_local = '2027-11-07 01:30', opens_zone = 'America/Toronto', opens_at = '2027-11-07 06:30+00'
  where trip_id = current_setting('test.trip')::uuid;
do $$ begin
  perform set_config('test.booking', (select id::text from public.booking where trip_id = current_setting('test.trip')::uuid), true);
end $$;

select lives_ok(format($q$insert into public.booking_reminder (id, trip_id, booking_id, booking_key, calendar_subject, event_id,
  event_at, source_opening_at, offsets, state) values (gen_random_uuid(), %L, %L, %L, 'editor-subject', 'editor0',
  '2027-11-07 06:30+00', '2027-11-07 06:30+00', array[10, 0], 'requested')$q$,
  current_setting('test.trip'), current_setting('test.booking'), current_setting('test.booking')), 'editor can create a personal reminder');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b6'); end $$;
select is_empty('select id from public.booking_reminder', 'viewer cannot read the editor reminder');
select lives_ok(format($q$insert into public.booking_reminder (id, trip_id, booking_id, booking_key, calendar_subject, event_id,
  event_at, source_opening_at, offsets, state) values (gen_random_uuid(), %L, %L, %L, 'viewer-subject', 'traveler0',
  '2027-11-07 06:30+00', '2027-11-07 06:30+00', array[0], 'requested')$q$,
  current_setting('test.trip'), current_setting('test.booking'), current_setting('test.booking')), 'viewer can create their own reminder');
select ok((select count(*) = 1 from public.booking_reminder where calendar_subject = 'viewer-subject'), 'viewer reads only their reminder');
select throws_ok(format($q$insert into public.booking_reminder (id, trip_id, booking_id, booking_key, calendar_subject, event_id,
  event_at, source_opening_at, offsets, state) values (gen_random_uuid(), gen_random_uuid(), %L, %L, 'viewer-subject', 'traveler1',
  '2027-11-07 06:30+00', '2027-11-07 06:30+00', array[0], 'requested')$q$,
  current_setting('test.booking'), current_setting('test.booking')), '42501', null, 'cannot schedule for a booking in another trip');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000e6'); end $$;
update public.booking set opens_at = '2027-11-07 05:30+00' where id = current_setting('test.booking')::uuid;
select ok(exists(select 1 from public.booking_reminder where state = 'needs_review'), 'changing the opening flags the editor reminder');
delete from public.booking where id = current_setting('test.booking')::uuid;

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b6'); end $$;
select ok(exists(select 1 from public.booking_reminder where booking_id is null and state = 'needs_review'), 'viewer retains a private cleanup record after deletion');
select lives_ok($q$update public.booking_reminder set state = 'removed'$q$, 'viewer can mark the orphaned reminder removed');

select * from finish();
rollback;
