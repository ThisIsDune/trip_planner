-- Bookings tab checks: Restaurant and Other categories, and the booking address (design/bookings-tab-decisions.md 8, 12).
-- Run with: sh scripts/test-db.sh supabase/tests/database/booking_kinds.test.sql   (one transaction, never committed)
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a8', 'org8@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000e8', 'edit8@example.test', 'authenticated', 'authenticated', '{}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_user || '@example.test')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a8');
  perform set_config('test.trip', public.create_trip(gen_random_uuid(), 'TEST kinds', '', '2027-01-23', '2027-01-29')::text, true); end $$;

select lives_ok(format($q$insert into public.booking (trip_id, title, category, itinerary_date, reservation_start, reservation_start_time, address)
  values (%L, 'Ristorante Fink', 'restaurant', '2027-01-27', '2027-01-27', '19:30', 'Via Portici Minori 4, 39042 Bressanone')$q$, current_setting('test.trip')),
  'an editor saves a restaurant with an address');
select lives_ok(format($q$insert into public.booking (trip_id, title, category, itinerary_date) values (%L, 'Ski school', 'other', '2027-01-26')$q$,
  current_setting('test.trip')), 'an editor saves an Other booking');
select throws_ok(format($q$insert into public.booking (trip_id, title, category) values (%L, 'Spa', 'wellness')$q$, current_setting('test.trip')),
  '23514', null, 'an unknown category is refused');
select throws_ok(format($q$insert into public.booking (trip_id, title, category, address) values (%L, 'Long', 'other', %L)$q$,
  current_setting('test.trip'), repeat('x', 251)), '23514', null, 'an address over 250 characters is refused');
select is((select b ->> 'address' from jsonb_array_elements(public.bookings_json(current_setting('test.trip')::uuid)) b
  where b ->> 'title' = 'Ristorante Fink'), 'Via Portici Minori 4, 39042 Bressanone', 'the trip snapshot carries the address');

do $$ begin
  perform set_config('test.edit_token', public.create_invite(current_setting('test.trip')::uuid, 'editor') ->> 'token', true);
  perform pg_temp.act_as('00000000-0000-4000-8000-0000000000e8');
  perform public.redeem_invite(current_setting('test.edit_token'));
end $$;

select lives_ok(format($q$insert into public.booking (trip_id, title, category, kind, service_number) values (%L, 'Airport bus', 'transport', 'bus', 'UK066')$q$,
  current_setting('test.trip')), 'an editor saves a bus');
select throws_ok(format($q$insert into public.booking (trip_id, title, category, kind) values (%L, 'Tram', 'transport', 'tram')$q$,
  current_setting('test.trip')), '23514', null, 'an unknown journey kind is refused');

do $$ begin
  perform public.set_booking_travelers((select id from public.booking where title = 'Airport bus' and trip_id = current_setting('test.trip')::uuid),
    array[(select id from public.trip_member where trip_id = current_setting('test.trip')::uuid and user_id = '00000000-0000-4000-8000-0000000000e8')]::uuid[]);
  perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a8');
end $$;
select ok(public.can_delete_booking((select id from public.booking where title = 'Airport bus' and trip_id = current_setting('test.trip')::uuid)),
  'the organizer may delete a bus they are not on');

do $$ begin
  perform public.set_booking_travelers((select id from public.booking where title = 'Airport bus' and trip_id = current_setting('test.trip')::uuid),
    array[(select id from public.trip_member where trip_id = current_setting('test.trip')::uuid and user_id = '00000000-0000-4000-8000-0000000000a8')]::uuid[]);
  perform pg_temp.act_as('00000000-0000-4000-8000-0000000000e8');
end $$;
select ok(not public.can_delete_booking((select id from public.booking where title = 'Airport bus' and trip_id = current_setting('test.trip')::uuid)),
  'an editor who is not on the bus cannot delete it');

select * from finish();
rollback;
