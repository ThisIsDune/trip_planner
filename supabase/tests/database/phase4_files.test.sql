-- Phase 4 checks: booking writes, attachments and the private tickets bucket (IMPLEMENTATION.md §3, §6.5, §10).
-- Run with: sh scripts/test-db.sh   (one transaction, never committed)
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a4', 'org4@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000b4', 'view4@example.test', 'authenticated', 'authenticated', '{}'),
  ('00000000-0000-4000-8000-0000000000c4', 'out4@example.test', 'authenticated', 'authenticated', '{}');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_user || '@example.test')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a4');
  perform set_config('test.trip', public.create_trip(gen_random_uuid(), 'TEST tickets', '', '2027-05-10', '2027-05-14')::text, true);
  perform set_config('test.booking', '44444444-4444-4444-8444-444444444444', true);
  perform set_config('test.file', '55555555-5555-4555-8555-555555555555', true);
  perform set_config('test.key', 'trips/' || current_setting('test.trip') || '/55555555-5555-4555-8555-555555555555', true); end $$;

-- Editors write bookings with client IDs and versions.
select lives_ok(format('insert into public.booking (id, trip_id, title, category, reservation_start, confirmation_code) values (%L, %L, %L, %L, %L, %L)',
  current_setting('test.booking'), current_setting('test.trip'), 'Uffizi', 'attraction', '2027-05-11', 'ABC123'), 'editor adds a booking');
select isnt_empty(format('update public.booking set status = %L where id = %L and version = 1 returning 1', 'booked', current_setting('test.booking')), 'editor marks it booked');
select is_empty(format('update public.booking set status = %L where id = %L and version = 1 returning 1', 'todo', current_setting('test.booking')), 'stale booking version updates nothing');
select throws_ok(format('update public.booking set booking_url = %L where id = %L', 'http://insecure.example', current_setting('test.booking')), '23514', null, 'booking links must be https');

-- Attachments start as uploading; only an upload for that row is accepted; finishing checks the object.
select throws_ok(format('insert into public.attachment (id, trip_id, booking_id, name, media_type, byte_size, state) values (%L, %L, %L, %L, %L, 100, %L)',
  current_setting('test.file'), current_setting('test.trip'), current_setting('test.booking'), 'ticket.pdf', 'application/pdf', 'ready'), '42501', null, 'clients cannot mark files ready');
select throws_ok(format('insert into public.attachment (trip_id, booking_id, name, media_type, byte_size) values (%L, %L, %L, %L, 20000000)',
  current_setting('test.trip'), current_setting('test.booking'), 'big.pdf', 'application/pdf'), '23514', null, 'files over 10 MB are rejected');
select throws_ok(format('insert into public.attachment (trip_id, booking_id, name, media_type, byte_size) values (%L, %L, %L, %L, 100)',
  current_setting('test.trip'), current_setting('test.booking'), 'photo.heic', 'image/heic'), '23514', null, 'unsupported types are rejected');
select lives_ok(format('insert into public.attachment (id, trip_id, booking_id, name, media_type, byte_size) values (%L, %L, %L, %L, %L, 100)',
  current_setting('test.file'), current_setting('test.trip'), current_setting('test.booking'), 'ticket.pdf', 'application/pdf'), 'editor starts an upload');
select is((select storage_key from public.attachment where id = current_setting('test.file')::uuid), current_setting('test.key'), 'object path is trips/{trip}/{attachment}');
select is(public.finish_attachment(current_setting('test.file')::uuid), false, 'cannot finish before the object exists');
select throws_ok(format('insert into storage.objects (bucket_id, name, metadata) values (%L, %L, %L)', 'tickets',
  'trips/' || current_setting('test.trip') || '/66666666-6666-4666-8666-666666666666', '{"size":100,"mimetype":"application/pdf"}'), '42501', null, 'uploads without an attachment row are refused');
select lives_ok(format('insert into storage.objects (bucket_id, name, metadata) values (%L, %L, %L)', 'tickets', current_setting('test.key'),
  '{"size":100,"mimetype":"application/pdf"}'), 'upload for the attachment row is accepted');
select is(public.finish_attachment(current_setting('test.file')::uuid), true, 'finished once the object matches');
select is(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'bookings' -> 0 -> 'files' -> 0 ->> 'name', 'ticket.pdf', 'ready file appears in the snapshot');

do $$ begin perform set_config('test.stale', '77777777-7777-4777-8777-777777777777', true); end $$;
-- created_at is protected from updates, so the stale row is written directly with an old timestamp.
reset role;
insert into public.attachment (id, trip_id, booking_id, name, media_type, byte_size, created_by, created_at) values
  (current_setting('test.stale')::uuid, current_setting('test.trip')::uuid, current_setting('test.booking')::uuid, 'lost.png', 'image/png', 50,
   '00000000-0000-4000-8000-0000000000a4', now() - interval '1 hour');
set local role authenticated;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a4'); end $$;
select is(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'staleUploads', jsonb_build_array(current_setting('test.stale')), 'unfinished uploads are listed for cleanup');
select is(jsonb_array_length(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'bookings' -> 0 -> 'files'), 1, 'unfinished uploads stay out of shared results');

-- Viewers read files but change nothing; outsiders see nothing.
do $$ begin perform set_config('test.token', public.create_invite(current_setting('test.trip')::uuid, 'viewer') ->> 'token', true); end $$;
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000b4'); perform public.redeem_invite(current_setting('test.token')); end $$;
select isnt_empty(format('select 1 from storage.objects where bucket_id = %L and name = %L', 'tickets', current_setting('test.key')), 'viewer can read the ticket');
select is_empty(format('update public.booking set title = %L where id = %L returning 1', 'Viewer', current_setting('test.booking')), 'viewer cannot edit the booking');
select throws_ok(format('insert into public.booking (trip_id, title, category) values (%L, %L, %L)', current_setting('test.trip'), 'Viewer', 'stay'), '42501', null, 'viewer cannot add bookings');
select throws_ok(format('insert into public.attachment (trip_id, booking_id, name, media_type, byte_size) values (%L, %L, %L, %L, 10)',
  current_setting('test.trip'), current_setting('test.booking'), 'v.pdf', 'application/pdf'), '42501', null, 'viewer cannot upload');
select is_empty(format('delete from public.attachment where id = %L returning 1', current_setting('test.file')), 'viewer cannot delete files');
select throws_ok(format('select public.finish_attachment(%L)', current_setting('test.stale')), '42501', null, 'viewer cannot finish uploads');
select is(public.trip_snapshot(current_setting('test.trip')::uuid) -> 'staleUploads', '[]'::jsonb, 'viewers get no cleanup list');

do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000c4'); end $$;
select is_empty(format('select 1 from storage.objects where bucket_id = %L and name = %L', 'tickets', current_setting('test.key')), 'outsider cannot read the ticket');
select is_empty('select id from public.attachment', 'outsider sees no attachment rows');

-- Deleting a booking removes its attachment rows.
do $$ begin perform pg_temp.act_as('00000000-0000-4000-8000-0000000000a4'); end $$;
select isnt_empty(format('delete from public.booking where id = %L returning 1', current_setting('test.booking')), 'editor deletes the booking');
select is((select count(*)::int from public.attachment where booking_id = current_setting('test.booking')::uuid), 0, 'its attachment rows go with it');

select * from finish();
rollback;
