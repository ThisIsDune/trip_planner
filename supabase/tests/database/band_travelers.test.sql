-- Itinerary band checks: who's on a booking, personal confirmation codes and personal files (spec 2026-12-30, "Data").
-- Run with: sh scripts/test-db.sh   (one transaction, never committed)
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- A organizes, E edits, V views, O is an outsider with a trip of their own.
insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a7', 'org7@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000e7', 'edit7@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000b7', 'view7@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000c7', 'out7@example.test', 'authenticated', 'authenticated', '{}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_user || '@example.test')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000c7');
  perform set_config('test.other_trip', public.create_trip(gen_random_uuid(), 'TEST elsewhere', '', '2027-06-01', '2027-06-03')::text, true);
  perform set_config('test.m_out', (select id::text from public.trip_member where trip_id = current_setting('test.other_trip')::uuid), true); end $$;

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a7');
  perform set_config('test.trip', public.create_trip(gen_random_uuid(), 'TEST band', '', '2027-01-20', '2027-01-26')::text, true);
  perform set_config('test.edit_token', public.create_invite(current_setting('test.trip')::uuid, 'editor') ->> 'token', true);
  perform set_config('test.view_token', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true);
  perform set_config('test.booking', '77777777-7777-4777-8777-777777777771', true);
  perform set_config('test.shared_file', '77777777-7777-4777-8777-777777777772', true);
  perform set_config('test.personal_file', '77777777-7777-4777-8777-777777777773', true); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000e7'); perform public.redeem_invite(current_setting('test.edit_token')); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b7'); perform public.redeem_invite(current_setting('test.view_token')); end $$;

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a7');
  perform set_config('test.m_a', (select id::text from public.trip_member where trip_id = current_setting('test.trip')::uuid
    and user_id = '00000000-0000-4000-8000-0000000000a7'), true);
  perform set_config('test.m_v', (select id::text from public.trip_member where trip_id = current_setting('test.trip')::uuid
    and user_id = '00000000-0000-4000-8000-0000000000b7'), true);
  insert into public.booking (id, trip_id, title, category, kind, service_number, depart_place, arrive_place, reservation_start, reservation_end)
    values (current_setting('test.booking')::uuid, current_setting('test.trip')::uuid, 'BA 2584 VCE', 'transport', 'flight', 'BA 2584', 'LHR', 'VCE',
      '2027-01-23', '2027-01-23');
  insert into public.traveler_code (trip_id, booking_id, member_id, code)
    values (current_setting('test.trip')::uuid, current_setting('test.booking')::uuid, current_setting('test.m_v')::uuid, 'V-CODE');
  insert into public.attachment (id, trip_id, booking_id, name, media_type, byte_size)
    values (current_setting('test.shared_file')::uuid, current_setting('test.trip')::uuid, current_setting('test.booking')::uuid, 'itinerary.pdf', 'application/pdf', 100);
  insert into public.attachment (id, trip_id, booking_id, member_id, name, media_type, byte_size)
    values (current_setting('test.personal_file')::uuid, current_setting('test.trip')::uuid, current_setting('test.booking')::uuid,
      current_setting('test.m_v')::uuid, 'pass.pdf', 'application/pdf', 100);
  insert into storage.objects (bucket_id, name, metadata)
    values ('tickets', 'trips/' || current_setting('test.trip') || '/' || current_setting('test.personal_file'), '{"size":100,"mimetype":"application/pdf"}'); end $$;

-- With no traveler rows, everyone on the trip is on the booking.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b7'); end $$;
select isnt_empty(format('select 1 from public.traveler_code where booking_id = %L', current_setting('test.booking')), 'legacy booking: everyone is on it');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a7');
  perform public.set_booking_travelers(current_setting('test.booking')::uuid, array[current_setting('test.m_a'), current_setting('test.m_v')]::uuid[]); end $$;
select is((select code from public.traveler_code where booking_id = current_setting('test.booking')::uuid and member_id = current_setting('test.m_v')::uuid),
  'V-CODE', 'traveler sees codes');

-- E edits the trip but isn't on the flight.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000e7'); end $$;
select is((select count(*)::int from public.traveler_code where booking_id = current_setting('test.booking')::uuid), 0, 'non-traveler sees no codes');
select is((select array_agg(id::text) from public.attachment where booking_id = current_setting('test.booking')::uuid),
  array[current_setting('test.shared_file')], 'non-traveler cannot read personal file');
select is_empty(format('select 1 from storage.objects where bucket_id = %L and name = %L', 'tickets',
  'trips/' || current_setting('test.trip') || '/' || current_setting('test.personal_file')), 'non-traveler cannot open the personal ticket');
select throws_ok(format('insert into public.traveler_code (trip_id, booking_id, member_id, code) values (%L, %L, %L, %L)',
  current_setting('test.trip'), current_setting('test.booking'), current_setting('test.m_a'), 'E-WRITE'), '42501', null, 'editor off the flight cannot write codes');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b7'); end $$;
select isnt_empty(format('select 1 from storage.objects where bucket_id = %L and name = %L', 'tickets',
  'trips/' || current_setting('test.trip') || '/' || current_setting('test.personal_file')), 'traveler opens the personal ticket');
select throws_ok(format('insert into public.traveler_code (trip_id, booking_id, member_id, code) values (%L, %L, %L, %L)',
  current_setting('test.trip'), current_setting('test.booking'), current_setting('test.m_v'), 'MINE'), '42501', null, 'viewer cannot write own code');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a7'); end $$;
select throws_ok(format('select public.set_booking_travelers(%L, array[%L, %L]::uuid[])', current_setting('test.booking'),
  current_setting('test.m_a'), current_setting('test.m_out')), '22023', null, 'travelers list must be active members');

do $$ begin perform set_config('test.left', public.leave_booking(current_setting('test.booking')::uuid)::text, true); end $$;
select ok(current_setting('test.left') = 'false'
  and exists (select 1 from public.booking where id = current_setting('test.booking')::uuid)
  and (select array_agg(member_id::text) from public.booking_traveler where booking_id = current_setting('test.booking')::uuid) = array[current_setting('test.m_v')],
  'leave keeps the flight for others');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b7'); end $$;
select ok((select b -> 'kind' = '"flight"' and b -> 'travelers' = jsonb_build_array(current_setting('test.m_v'))
    and b -> 'codes' = jsonb_build_object(current_setting('test.m_v'), 'V-CODE')
  from jsonb_array_elements(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'bookings') b
  where b ->> 'id' = current_setting('test.booking')), 'snapshot carries journey fields');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a7'); end $$;
select throws_ok(format('update public.booking set depart_place = %L where id = %L', 'London', current_setting('test.booking')),
  '23514', null, 'flight places must be IATA');

update public.trip_member set state = 'removed' where id = current_setting('test.m_v')::uuid;
select is_empty(format('select 1 from public.booking where id = %L', current_setting('test.booking')), 'removing the only traveler deletes the flight');

select * from finish();
rollback;
