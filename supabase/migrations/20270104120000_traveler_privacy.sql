-- Itinerary band, final fixes (docs/superpowers/specs/2026-12-30-itinerary-band-design.md, "Writing personal data").
-- Additive: replaces policies and helpers from 20270103120000_booking_travelers.sql, which is already applied.
--
-- 1. Each traveler sees and edits only their own confirmation code and personal ticket. The journey itself (number,
--    places, times, who's on it) stays shared with the trip. Decision 2026-12-30 in design/itinerary-band-decisions.md.
-- 2. A journey (flight, train, ferry) is deleted only by its sole traveler, matching the app's Delete button
--    (travelers.js sheetButtons). Anyone else on it uses Remove me (leave_booking). Other bookings keep the editor rule.

-- Helpers ------------------------------------------------------------------------

-- The caller's active member id on a trip, or null.
create function public.my_member(p_trip uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.trip_member m where m.trip_id = p_trip and m.user_id = (select auth.uid()) and m.state = 'active'
$$;

-- Whether the caller may delete the booking, apart from the role check. Any booking that isn't a journey: yes. A
-- journey: only when the caller is on it and nobody else is. With traveler rows, no row may name another member;
-- with none (everyone on the trip), the caller must be the trip's only active member.
create function public.can_delete_booking(p_booking uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_trip uuid;
  v_kind text;
  v_member uuid;
begin
  select trip_id, kind into v_trip, v_kind from public.booking where id = p_booking;
  if not found then return false; end if;
  if public.auth_role(v_trip) is null then return false; end if;
  if v_kind is null or v_kind not in ('flight', 'train', 'ferry') then return true; end if;
  if not public.on_booking(p_booking) then return false; end if;
  v_member := public.my_member(v_trip);
  if exists (select 1 from public.booking_traveler where booking_id = p_booking) then
    return not exists (select 1 from public.booking_traveler where booking_id = p_booking and member_id <> v_member);
  end if;
  return (select count(*) from public.trip_member where trip_id = v_trip and state = 'active') = 1;
end $$;

-- Deleting bookings ------------------------------------------------------------------

drop policy booking_delete on public.booking;
create policy booking_delete on public.booking for delete to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer') and public.can_delete_booking(id));

-- Personal codes: the caller's own only ---------------------------------------------

drop policy traveler_code_read on public.traveler_code;
drop policy traveler_code_insert on public.traveler_code;
drop policy traveler_code_update on public.traveler_code;
drop policy traveler_code_delete on public.traveler_code;
create policy traveler_code_read on public.traveler_code for select to authenticated
  using (member_id = public.my_member(trip_id) and public.on_booking(booking_id));
create policy traveler_code_insert on public.traveler_code for insert to authenticated
  with check (public.auth_role(trip_id) in ('editor', 'organizer') and member_id = public.my_member(trip_id) and public.on_booking(booking_id));
create policy traveler_code_update on public.traveler_code for update to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer') and member_id = public.my_member(trip_id) and public.on_booking(booking_id))
  with check (public.auth_role(trip_id) in ('editor', 'organizer') and member_id = public.my_member(trip_id) and public.on_booking(booking_id));
create policy traveler_code_delete on public.traveler_code for delete to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer') and member_id = public.my_member(trip_id) and public.on_booking(booking_id));

-- Personal files: the caller's own only; shared files stay as they were ---------------

drop policy attachment_read on public.attachment;
create policy attachment_read on public.attachment for select to authenticated
  using (public.auth_role(trip_id) is not null
    and (member_id is null or (member_id = public.my_member(trip_id) and public.on_booking(booking_id))));
drop policy attachment_insert on public.attachment;
create policy attachment_insert on public.attachment for insert to authenticated
  with check (public.auth_role(trip_id) in ('editor', 'organizer') and state = 'uploading'
    and (member_id is null or (member_id = public.my_member(trip_id) and public.on_booking(booking_id))));
drop policy attachment_delete on public.attachment;
create policy attachment_delete on public.attachment for delete to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer') and (member_id is null or member_id = public.my_member(trip_id)));

-- Tickets bucket ----------------------------------------------------------------------

create or replace function public.ticket_read_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attachment a
    where a.storage_key = p_name and public.auth_role(a.trip_id) is not null
      and (a.member_id is null or (a.member_id = public.my_member(a.trip_id) and public.on_booking(a.booking_id))))
$$;

create or replace function public.ticket_upload_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attachment a
    where a.storage_key = p_name and a.state = 'uploading' and public.auth_role(a.trip_id) in ('editor', 'organizer')
      and (a.member_id is null or (a.member_id = public.my_member(a.trip_id) and public.on_booking(a.booking_id))))
$$;

-- An editor deletes trip objects, except another member's personal ticket.
create function public.ticket_delete_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.auth_role(public.ticket_trip(p_name)) in ('editor', 'organizer')
    and not exists (select 1 from public.attachment a where a.storage_key = p_name and a.member_id is not null
      and a.member_id is distinct from public.my_member(a.trip_id))
$$;

drop policy tickets_delete on storage.objects;
create policy tickets_delete on storage.objects for delete to authenticated
  using (bucket_id = 'tickets' and public.ticket_delete_allowed(name));

-- bookings_json and trip_snapshot are SECURITY INVOKER, so with these policies a snapshot carries only the caller's
-- own code and own personal files. set_booking_travelers, leave_booking and member_removed are definers and still
-- delete the codes and personal file rows of travelers taken off a booking.

revoke execute on all functions in schema public from public, anon;
grant execute on function public.my_member(uuid), public.can_delete_booking(uuid), public.ticket_delete_allowed(text) to authenticated;
