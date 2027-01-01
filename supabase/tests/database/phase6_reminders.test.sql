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

select * from finish();
rollback;
