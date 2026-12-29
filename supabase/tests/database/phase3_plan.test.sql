-- Phase 3 checks: stops, ideas, scheduling, removal, trip-date shrink and draft import (IMPLEMENTATION.md §6.3, §6.4, §10).
-- Run with: sh scripts/test-db.sh   (one transaction, never committed)
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', 'org3@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000b1', 'view3@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000c1', 'out3@example.test', 'authenticated', 'authenticated', '{}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_user || '@example.test')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;

-- Draft import: dated stops, ideas, to-dos; a replay adds nothing.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a1'); end $$;
do $$ begin perform set_config('test.trip', public.import_draft('22222222-2222-4222-8222-222222222222', $j${
  "title": "Milan and Venice", "destination": "Italy", "start": "2027-05-10", "end": "2027-05-14", "currency": "EUR",
  "stops": [
    {"ref": "duomo", "title": "Milan Cathedral", "date": "2027-05-10", "time": "09:00", "city": "Milan", "latitude": 45.4642, "longitude": 9.1916},
    {"ref": "walk", "title": "Brera walk", "date": "2027-05-10", "city": "Milan"},
    {"ref": "hotel", "title": "Hotel check-in", "date": "2027-05-12", "city": "Venice"},
    {"ref": "cafe", "title": "Find a café", "city": "Venice"}
  ],
  "bookingTasks": [
    {"title": "Book a Venice hotel", "category": "stay", "stopRef": "hotel", "bookingStart": "2027-05-12", "bookingEnd": "2027-05-14"},
    {"title": "Café table", "category": "attraction", "stopRef": "cafe"}
  ]}$j$::jsonb)::text, true); end $$;
select is(public.import_draft('22222222-2222-4222-8222-222222222222', '{"stops": []}'::jsonb)::text, current_setting('test.trip'), 'replayed import returns the first trip');
select is(jsonb_array_length(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'stops'), 3, 'dated stops imported once');
select is(jsonb_array_length(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'ideas'), 1, 'undated stop became an idea');
select is(jsonb_array_length(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'bookings'), 2, 'to-dos imported once');
select is((select stop_id is not null from public.booking where title = 'Book a Venice hotel'), true, 'to-do linked to its dated stop');
select is((select stop_id is null and itinerary_date is null from public.booking where title = 'Café table'), true, 'to-do for an undated stop stays unlinked');
select is(public.auth_role(current_setting('test.trip')::uuid), 'organizer', 'importer is organizer');
select throws_ok($$select public.import_draft(gen_random_uuid(), '{"title":"Bad","start":"2027-01-01","end":"2027-01-02","stops":[{"ref":"a","title":"A","date":"2027-02-01"}]}')$$,
  'P0001', 'date_outside_trip', 'import rejects a stop outside the trip');
select is((select count(*)::int from public.trip where title = 'Bad'), 0, 'a failed import leaves nothing behind');

-- Positions and ordering.
do $$ begin perform set_config('test.duomo', (select id::text from public.stop where title = 'Milan Cathedral'), true);
  perform set_config('test.walk', (select id::text from public.stop where title = 'Brera walk'), true);
  perform set_config('test.hotel', (select id::text from public.stop where title = 'Hotel check-in'), true);
  perform set_config('test.cafe', (select id::text from public.idea where title = 'Find a café'), true); end $$;
select is((select array_agg(position order by position) from public.stop where trip_id = current_setting('test.trip')::uuid and date = '2027-05-10'), array[0, 1], 'new stops go to the end of their day');
do $$ begin perform set_config('test.extra', '33333333-3333-4333-8333-333333333333', true); end $$;
insert into public.stop (id, trip_id, date, title, city) values (current_setting('test.extra')::uuid, current_setting('test.trip')::uuid, '2027-05-10', 'Gelato', 'Milan');
select throws_ok(format('insert into public.stop (id, trip_id, date, title) values (%L, %L, %L, %L)', current_setting('test.extra'), current_setting('test.trip'), '2027-05-10', 'Again'),
  '23505', null, 'a retried insert with the same client ID cannot duplicate the stop');
select throws_ok(format('insert into public.stop (trip_id, date, title) values (%L, %L, %L)', current_setting('test.trip'), '2027-06-01', 'Late'),
  'P0001', 'date_outside_trip', 'a stop must be inside the trip dates');
select throws_ok(format('insert into public.stop (trip_id, date, title, latitude) values (%L, %L, %L, 45)', current_setting('test.trip'), '2027-05-10', 'Half'),
  '23514', null, 'coordinates come in pairs');
select lives_ok(format('select public.reorder_stops(%L, %L, array[%L, %L]::uuid[])', current_setting('test.trip'), '2027-05-10', current_setting('test.extra'), current_setting('test.walk')), 'editor reorders flexible stops');
select is((select array_agg(title order by position) from public.stop where trip_id = current_setting('test.trip')::uuid and date = '2027-05-10' and time is null), array['Gelato', 'Brera walk'], 'flexible order saved');

-- Move keeps bookings and their reservation dates; a stale version moves nothing.
select isnt(public.move_stop(current_setting('test.hotel')::uuid, 1, '2027-05-13', '15:00'), null, 'editor moves a stop');
select is((select date::text || ' ' || time from public.stop where id = current_setting('test.hotel')::uuid), '2027-05-13 15:00', 'stop moved');
select is((select stop_id::text || ' ' || reservation_start from public.booking where title = 'Book a Venice hotel'), current_setting('test.hotel') || ' 2027-05-12', 'booking stays linked with its own date');
select is(public.move_stop(current_setting('test.hotel')::uuid, 1, '2027-05-11', ''), null, 'stale version moves nothing');

-- Scheduling an idea twice yields one stop.
select is(public.schedule_idea(current_setting('test.cafe')::uuid, '2027-05-12', '') ->> 'existing', 'false', 'idea scheduled');
select is(public.schedule_idea(current_setting('test.cafe')::uuid, '2027-05-13', '10:00') ->> 'existing', 'true', 'second scheduling returns the existing stop');
select is((select count(*)::int from public.stop where source_idea_id = current_setting('test.cafe')::uuid), 1, 'one stop per idea');
select isnt(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'ideas' -> 0 ->> 'scheduledStopId', null, 'snapshot shows the idea as scheduled');

-- Removing stops: bookings keep the day; a source idea comes back; others can be kept as ideas.
select is(public.remove_stop(current_setting('test.hotel')::uuid), null, 'stop removed');
select is((select coalesce(stop_id::text, '') || '|' || itinerary_date from public.booking where title = 'Book a Venice hotel'), '|2027-05-13', 'booking keeps the removed stop''s day');
select lives_ok(format('select public.remove_stop(id) from public.stop where source_idea_id = %L', current_setting('test.cafe')), 'scheduled idea''s stop removed');
select is((select count(*)::int from public.stop where source_idea_id = current_setting('test.cafe')::uuid), 0, 'idea is available again');
select is((select count(*)::int from public.idea where id = current_setting('test.cafe')::uuid), 1, 'the idea itself remains');
select isnt(public.remove_stop(current_setting('test.extra')::uuid, true), null, 'stop kept as a new idea');
select is((select suggested_date::text from public.idea where title = 'Gelato'), '2027-05-10', 'kept idea suggests its old day');

-- Shrinking trip dates moves stops to Idea Hub and keeps bookings' dates.
insert into public.stop (trip_id, date, title) values (current_setting('test.trip')::uuid, '2027-05-14', 'Last lunch');
select throws_ok(format('update public.trip set end_date = %L where id = %L', '2027-05-10', current_setting('test.trip')), 'P0001', 'dates_in_use', 'a plain update cannot strand stops');
do $$ begin perform set_config('test.version', (select version::text from public.trip where id = current_setting('test.trip')::uuid), true); end $$;
select is(public.set_trip_dates(current_setting('test.trip')::uuid, current_setting('test.version')::int - 1, '2027-05-10', '2027-05-11'), null, 'stale trip version changes nothing');
select is(public.set_trip_dates(current_setting('test.trip')::uuid, current_setting('test.version')::int, '2027-05-10', '2027-05-11') ->> 'moved', '1', 'out-of-range stop moved');
select is((select count(*)::int from public.idea where title = 'Last lunch'), 1, 'moved stop is now an idea');
select is((select reservation_start::text from public.booking where title = 'Book a Venice hotel'), '2027-05-12', 'booking keeps its reservation date outside the trip');

-- Viewers and outsiders.
do $$ begin perform set_config('test.token', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b1'); perform public.redeem_invite(current_setting('test.token')); end $$;
select isnt_empty('select id from public.stop', 'viewer reads stops');
select throws_ok(format('insert into public.stop (trip_id, date, title) values (%L, %L, %L)', current_setting('test.trip'), '2027-05-10', 'Viewer stop'), '42501', null, 'viewer cannot add stops');
select is_empty(format('update public.stop set title = %L where trip_id = %L returning 1', 'Viewer', current_setting('test.trip')), 'viewer cannot edit stops');
select is_empty(format('delete from public.idea where trip_id = %L returning 1', current_setting('test.trip')), 'viewer cannot delete ideas');
select throws_ok(format('select public.schedule_idea(%L, %L, %L)', current_setting('test.cafe'), '2027-05-10', ''), '42501', null, 'viewer cannot schedule ideas');
select throws_ok(format('select public.remove_stop(id) from public.stop where trip_id = %L limit 1', current_setting('test.trip')), '42501', null, 'viewer cannot remove stops');
select throws_ok(format('update public.booking set title = %L', 'x'), '42501', null, 'booking fields are not editable yet');
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000c1'); end $$;
select is_empty('select id from public.stop', 'outsider reads no stops');
select is_empty('select id from public.idea', 'outsider reads no ideas');
select is_empty('select id from public.booking', 'outsider reads no bookings');

select * from finish();
rollback;
