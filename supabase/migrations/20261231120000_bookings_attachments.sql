-- Phase 4: booking editing, attachments and the private tickets bucket (IMPLEMENTATION.md §3.2, §6.4, §6.5).
-- Additive only: the Phase 3 app keeps working against this schema.

-- Bookings become editable by editors ---------------------------------------

grant insert (id, trip_id, title, category, status, stop_id, itinerary_date, reservation_start, reservation_start_time,
  reservation_end, reservation_end_time, city, party_size, confirmation_code, provider, booking_url, notes) on table public.booking to authenticated;
grant update (title, category, status, itinerary_date, reservation_start, reservation_start_time, reservation_end,
  reservation_end_time, city, party_size, confirmation_code, provider, booking_url, notes) on table public.booking to authenticated;
grant delete on table public.booking to authenticated;

create policy booking_insert on public.booking for insert to authenticated with check (public.auth_role(trip_id) in ('editor', 'organizer'));
create policy booking_delete on public.booking for delete to authenticated using (public.auth_role(trip_id) in ('editor', 'organizer'));

-- Attachments ----------------------------------------------------------------

create table public.attachment (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip (id) on delete cascade,
  booking_id uuid not null,
  storage_key text generated always as ('trips/' || trip_id::text || '/' || id::text) stored,
  name text not null check (char_length(name) between 1 and 255),
  media_type text not null check (media_type in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  byte_size integer not null check (byte_size between 1 and 10485760),
  state text not null default 'uploading' check (state in ('uploading', 'ready')),
  version integer not null default 1,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  constraint attachment_trip unique (trip_id, id),
  constraint attachment_key unique (storage_key),
  constraint attachment_booking foreign key (trip_id, booking_id) references public.booking (trip_id, id) on delete cascade
);
create index attachment_booking_idx on public.attachment (booking_id);

create trigger attachment_before_update before update on public.attachment
  for each row execute function public.record_before_update();
create trigger attachment_bump_revision after insert or update or delete on public.attachment
  for each row execute function public.bump_trip_revision();

alter table public.attachment enable row level security;
revoke all on table public.attachment from anon, authenticated;
-- Rows start as `uploading`; only finish_attachment marks them ready, after checking the stored object.
grant select, delete on table public.attachment to authenticated;
grant insert (id, trip_id, booking_id, name, media_type, byte_size) on table public.attachment to authenticated;

create policy attachment_read on public.attachment for select to authenticated using (public.auth_role(trip_id) is not null);
create policy attachment_insert on public.attachment for insert to authenticated
  with check (public.auth_role(trip_id) in ('editor', 'organizer') and state = 'uploading');
create policy attachment_delete on public.attachment for delete to authenticated using (public.auth_role(trip_id) in ('editor', 'organizer'));

-- Private bucket; MIME types and size are a second check on top of the table constraints (§6.5).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tickets', 'tickets', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- The trip in an object path trips/{trip_id}/{attachment_id}, or null for any other path.
create function public.ticket_trip(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_name ~ '^trips/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 2)::uuid end
$$;

-- An upload is accepted only for an attachment row that is still uploading, by an editor of its trip.
create function public.ticket_upload_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attachment a
    where a.storage_key = p_name and a.state = 'uploading' and public.auth_role(a.trip_id) in ('editor', 'organizer'))
$$;

create policy tickets_read on storage.objects for select to authenticated
  using (bucket_id = 'tickets' and public.auth_role(public.ticket_trip(name)) is not null);
create policy tickets_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'tickets' and public.ticket_upload_allowed(name));
create policy tickets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'tickets' and public.auth_role(public.ticket_trip(name)) in ('editor', 'organizer'));

-- Marks an attachment ready once its object exists with the declared size and type (§6.5).
create function public.finish_attachment(p_attachment uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_attachment public.attachment;
  v_size bigint;
  v_type text;
begin
  select * into v_attachment from public.attachment where id = p_attachment for update;
  if not found then return false; end if;
  perform public.require_editor(v_attachment.trip_id);
  if v_attachment.state = 'ready' then return true; end if;
  select (o.metadata ->> 'size')::bigint, o.metadata ->> 'mimetype' into v_size, v_type
  from storage.objects o where o.bucket_id = 'tickets' and o.name = v_attachment.storage_key;
  if v_size is null or v_size <> v_attachment.byte_size or v_type <> v_attachment.media_type then return false; end if;
  update public.attachment set state = 'ready' where id = p_attachment;
  return true;
end $$;

-- Snapshot: ready files per booking, and (for editors) uploads that never finished, so the client can clean up.
create or replace function public.bookings_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'category', b.category, 'status', b.status,
    'soldOutAt', b.sold_out_reported_at, 'stopId', coalesce(b.stop_id::text, ''), 'date', coalesce(b.itinerary_date::text, ''),
    'bookingStart', coalesce(b.reservation_start::text, ''), 'bookingStartTime', coalesce(b.reservation_start_time, ''),
    'bookingEnd', coalesce(b.reservation_end::text, ''), 'bookingEndTime', coalesce(b.reservation_end_time, ''),
    'city', b.city, 'partySize', b.party_size, 'reference', b.confirmation_code, 'provider', b.provider,
    'url', coalesce(b.booking_url, ''), 'notes', b.notes, 'version', b.version,
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'type', a.media_type, 'size', a.byte_size)
      order by a.created_at, a.id), '[]'::jsonb) from public.attachment a where a.booking_id = b.id and a.state = 'ready'))
    order by b.created_at, b.id), '[]'::jsonb)
  from public.booking b where b.trip_id = p_trip
$$;

create or replace function public.trip_snapshot(p_trip uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_trip public.trip;
  v_role text := public.auth_role(p_trip);
begin
  select * into v_trip from public.trip where id = p_trip;
  if not found or v_role is null then return null; end if;
  return jsonb_build_object(
    'trip', public.trip_json(v_trip),
    'members', public.members_json(p_trip),
    'stops', public.stops_json(p_trip),
    'ideas', public.ideas_json(p_trip),
    'bookings', public.bookings_json(p_trip),
    'staleUploads', case when v_role in ('editor', 'organizer') then (
      select coalesce(jsonb_agg(a.id), '[]'::jsonb) from public.attachment a
      where a.trip_id = p_trip and a.state = 'uploading' and a.created_at < now() - interval '15 minutes') else '[]'::jsonb end,
    'invites', case when v_role = 'organizer' then (
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'role', i.role, 'createdAt', i.created_at,
        'expiresAt', i.expires_at, 'redeemedAt', i.redeemed_at, 'revokedAt', i.revoked_at) order by i.created_at desc), '[]'::jsonb)
      from public.invite i where i.trip_id = p_trip) else '[]'::jsonb end);
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.finish_attachment(uuid), public.ticket_trip(text), public.ticket_upload_allowed(text) to authenticated;
