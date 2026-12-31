-- Itinerary band: journey fields, who's on a booking, personal confirmation codes and personal files
-- (docs/superpowers/specs/2026-12-30-itinerary-band-design.md, "Data" and "Writing personal data").
-- Additive only. A booking with no traveler rows means everyone on the trip, so existing bookings keep working.
-- Personal codes and files are readable only by the travelers on their booking.

-- Journey fields ---------------------------------------------------------------

-- Departure and landing times are the reservation start and end. Flight places are IATA codes; train stations and
-- ferry ports are names.
alter table public.booking
  add column kind text constraint booking_kind check (kind in ('flight', 'train', 'ferry', 'car_rental')),
  add column service_number text not null default '' constraint booking_service_number check (char_length(service_number) <= 40),
  add column depart_place text not null default '' constraint booking_depart_place check (char_length(depart_place) <= 80),
  add column arrive_place text not null default '' constraint booking_arrive_place check (char_length(arrive_place) <= 80),
  add constraint booking_flight_places check (kind is distinct from 'flight'
    or ((depart_place = '' or depart_place ~ '^[A-Z]{3}$') and (arrive_place = '' or arrive_place ~ '^[A-Z]{3}$')));

grant insert (kind, service_number, depart_place, arrive_place) on table public.booking to authenticated;
grant update (kind, service_number, depart_place, arrive_place) on table public.booking to authenticated;

-- The importer titled every rental "Car rental".
update public.booking set kind = 'car_rental' where category = 'transport' and lower(title) = 'car rental';

-- Travelers and personal codes ---------------------------------------------------

create table public.booking_traveler (
  trip_id uuid not null,
  booking_id uuid not null,
  member_id uuid not null,
  primary key (booking_id, member_id),
  constraint booking_traveler_booking foreign key (trip_id, booking_id) references public.booking (trip_id, id) on delete cascade,
  constraint booking_traveler_member foreign key (trip_id, member_id) references public.trip_member (trip_id, id)
);
create index booking_traveler_member_idx on public.booking_traveler (member_id);

create table public.traveler_code (
  trip_id uuid not null,
  booking_id uuid not null,
  member_id uuid not null,
  code text not null default '' check (char_length(code) <= 120),
  version integer not null default 1,
  primary key (booking_id, member_id),
  constraint traveler_code_booking foreign key (trip_id, booking_id) references public.booking (trip_id, id) on delete cascade,
  constraint traveler_code_member foreign key (trip_id, member_id) references public.trip_member (trip_id, id)
);
create index traveler_code_member_idx on public.traveler_code (member_id);

alter table public.attachment add column member_id uuid,
  add constraint attachment_member foreign key (trip_id, member_id) references public.trip_member (trip_id, id);
create index attachment_member_idx on public.attachment (member_id) where member_id is not null;

-- A member is on a booking when they're active on its trip and the booking lists them, or lists nobody.
create function public.is_traveler(p_booking uuid, p_member uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.booking b join public.trip_member m on m.trip_id = b.trip_id
    where b.id = p_booking and m.id = p_member and m.state = 'active'
      and (not exists (select 1 from public.booking_traveler t where t.booking_id = b.id)
        or exists (select 1 from public.booking_traveler t where t.booking_id = b.id and t.member_id = m.id)))
$$;

-- Whether the caller is on the booking. Every personal-data policy calls this.
create function public.on_booking(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select public.is_traveler(p_booking, m.id) from public.booking b join public.trip_member m on m.trip_id = b.trip_id
    where b.id = p_booking and m.user_id = (select auth.uid()) and m.state = 'active'), false)
$$;

-- Codes keep their keys; only the code changes.
create function public.traveler_code_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.trip_id := old.trip_id;
  new.booking_id := old.booking_id;
  new.member_id := old.member_id;
  new.version := old.version + 1;
  return new;
end $$;

create trigger traveler_code_before_update before update on public.traveler_code
  for each row execute function public.traveler_code_before_update();
create trigger booking_traveler_bump_revision after insert or update or delete on public.booking_traveler
  for each row execute function public.bump_trip_revision();
create trigger traveler_code_bump_revision after insert or update or delete on public.traveler_code
  for each row execute function public.bump_trip_revision();

alter table public.booking_traveler enable row level security;
alter table public.traveler_code enable row level security;
revoke all on table public.booking_traveler, public.traveler_code from anon, authenticated;
-- Who's on a booking is shared and changes only through set_booking_travelers and leave_booking.
grant select on table public.booking_traveler to authenticated;
grant select, delete on table public.traveler_code to authenticated;
grant insert (trip_id, booking_id, member_id, code) on table public.traveler_code to authenticated;
grant update (code) on table public.traveler_code to authenticated;
grant insert (member_id) on table public.attachment to authenticated;

create policy booking_traveler_read on public.booking_traveler for select to authenticated using (public.auth_role(trip_id) is not null);

-- An editor or organizer on the booking writes the codes of anyone on it; viewers write nothing.
create policy traveler_code_read on public.traveler_code for select to authenticated using (public.on_booking(booking_id));
create policy traveler_code_insert on public.traveler_code for insert to authenticated
  with check (public.auth_role(trip_id) in ('editor', 'organizer') and public.on_booking(booking_id) and public.is_traveler(booking_id, member_id));
create policy traveler_code_update on public.traveler_code for update to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer') and public.on_booking(booking_id))
  with check (public.auth_role(trip_id) in ('editor', 'organizer') and public.on_booking(booking_id) and public.is_traveler(booking_id, member_id));
create policy traveler_code_delete on public.traveler_code for delete to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer') and public.on_booking(booking_id));

-- Personal files (member_id set) follow the same rule; shared files stay as they were.
drop policy attachment_read on public.attachment;
create policy attachment_read on public.attachment for select to authenticated
  using (public.auth_role(trip_id) is not null and (member_id is null or public.on_booking(booking_id)));
drop policy attachment_insert on public.attachment;
create policy attachment_insert on public.attachment for insert to authenticated
  with check (public.auth_role(trip_id) in ('editor', 'organizer') and state = 'uploading'
    and (member_id is null or (public.on_booking(booking_id) and public.is_traveler(booking_id, member_id))));

-- Tickets bucket -------------------------------------------------------------------

-- An object is readable through its attachment row: a shared file by any member, a personal one by its travelers.
-- Objects whose row is gone are no longer readable.
create function public.ticket_read_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attachment a
    where a.storage_key = p_name and public.auth_role(a.trip_id) is not null and (a.member_id is null or public.on_booking(a.booking_id)))
$$;

create or replace function public.ticket_upload_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attachment a
    where a.storage_key = p_name and a.state = 'uploading' and public.auth_role(a.trip_id) in ('editor', 'organizer')
      and (a.member_id is null or public.on_booking(a.booking_id)))
$$;

drop policy tickets_read on storage.objects;
create policy tickets_read on storage.objects for select to authenticated
  using (bucket_id = 'tickets' and public.ticket_read_allowed(name));

-- RPCs ---------------------------------------------------------------------------

-- Replaces who's on a booking, a shared edit for any editor. Codes and personal file rows of travelers taken off
-- go with them; the client deletes those files from storage first. Definer, because the caller may not be on the
-- booking and so can't see the codes it removes.
create function public.set_booking_travelers(p_booking uuid, p_members uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_trip uuid;
begin
  select trip_id into v_trip from public.booking where id = p_booking for update;
  perform public.require_editor(v_trip);
  if coalesce(cardinality(p_members), 0) = 0 or exists (select 1 from unnest(p_members) x(id) where not exists (
      select 1 from public.trip_member m where m.trip_id = v_trip and m.id = x.id and m.state = 'active')) then
    raise exception 'invalid_members' using errcode = '22023';
  end if;
  delete from public.booking_traveler where booking_id = p_booking and member_id <> all (p_members);
  insert into public.booking_traveler (trip_id, booking_id, member_id)
    select distinct v_trip, p_booking, x.id from unnest(p_members) x(id) on conflict do nothing;
  delete from public.traveler_code where booking_id = p_booking and member_id <> all (p_members);
  delete from public.attachment where booking_id = p_booking and member_id is not null and member_id <> all (p_members);
end $$;

-- Remove me: takes the caller off a booking with their code and personal files. A booking that listed nobody
-- first lists everyone else. Deletes the booking when nobody is left and returns true.
create function public.leave_booking(p_booking uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_trip uuid;
  v_member uuid;
begin
  select trip_id into v_trip from public.booking where id = p_booking for update;
  perform public.require_editor(v_trip);
  if not public.on_booking(p_booking) then raise exception 'forbidden' using errcode = '42501'; end if;
  select id into v_member from public.trip_member where trip_id = v_trip and user_id = auth.uid() and state = 'active';
  if not exists (select 1 from public.booking_traveler where booking_id = p_booking) then
    insert into public.booking_traveler (trip_id, booking_id, member_id)
      select v_trip, p_booking, m.id from public.trip_member m where m.trip_id = v_trip and m.state = 'active' and m.id <> v_member;
  end if;
  delete from public.booking_traveler where booking_id = p_booking and member_id = v_member;
  delete from public.traveler_code where booking_id = p_booking and member_id = v_member;
  delete from public.attachment where booking_id = p_booking and member_id = v_member;
  if not exists (select 1 from public.booking_traveler where booking_id = p_booking) then
    delete from public.booking where id = p_booking;
    return true;
  end if;
  return false;
end $$;

-- Removed members leave every booking. A journey they were the last traveler on is deleted.
create function public.member_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.booking b where b.kind in ('flight', 'train', 'ferry')
    and exists (select 1 from public.booking_traveler t where t.booking_id = b.id and t.member_id = new.id)
    and not exists (select 1 from public.booking_traveler t where t.booking_id = b.id and t.member_id <> new.id);
  delete from public.booking_traveler where member_id = new.id;
  delete from public.traveler_code where member_id = new.id;
  delete from public.attachment where member_id = new.id;
  return null;
end $$;

create trigger member_removed after update of state on public.trip_member
  for each row when (new.state = 'removed' and old.state is distinct from 'removed') execute function public.member_removed();

-- Snapshot -------------------------------------------------------------------------

-- Phase 4 bookings_json plus journey fields and travelers. Codes and personal files pass through RLS, so callers
-- get only those for bookings they're on.
create or replace function public.bookings_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'category', b.category, 'status', b.status,
    'soldOutAt', b.sold_out_reported_at, 'stopId', coalesce(b.stop_id::text, ''), 'date', coalesce(b.itinerary_date::text, ''),
    'bookingStart', coalesce(b.reservation_start::text, ''), 'bookingStartTime', coalesce(b.reservation_start_time, ''),
    'bookingEnd', coalesce(b.reservation_end::text, ''), 'bookingEndTime', coalesce(b.reservation_end_time, ''),
    'city', b.city, 'partySize', b.party_size, 'reference', b.confirmation_code, 'provider', b.provider,
    'url', coalesce(b.booking_url, ''), 'notes', b.notes, 'version', b.version,
    'kind', coalesce(b.kind, ''), 'number', b.service_number, 'from', b.depart_place, 'to', b.arrive_place,
    'travelers', (select coalesce(jsonb_agg(t.member_id::text order by m.joined_at, m.id), '[]'::jsonb)
      from public.booking_traveler t join public.trip_member m on m.id = t.member_id where t.booking_id = b.id),
    'codes', (select coalesce(jsonb_object_agg(c.member_id::text, c.code), '{}'::jsonb) from public.traveler_code c where c.booking_id = b.id),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'type', a.media_type, 'size', a.byte_size,
      'memberId', coalesce(a.member_id::text, '')) order by a.created_at, a.id), '[]'::jsonb)
      from public.attachment a where a.booking_id = b.id and a.state = 'ready'))
    order by b.created_at, b.id), '[]'::jsonb)
  from public.booking b where b.trip_id = p_trip
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_traveler(uuid, uuid), public.on_booking(uuid), public.ticket_read_allowed(text),
  public.set_booking_travelers(uuid, uuid[]), public.leave_booking(uuid) to authenticated;
