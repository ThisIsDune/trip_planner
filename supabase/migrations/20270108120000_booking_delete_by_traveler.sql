-- Who may delete a booking (decision 2026-12-31). Additive: replaces helpers from 20270104120000_traveler_privacy.sql.
--
-- A journey (flight, train, ferry) is deleted by anyone on its Who's on it list, or by the trip's organizer. Before,
-- only its sole traveler could. Other bookings keep the editor rule. The booking_delete policy still requires an
-- editor or organizer role, so a viewer on a flight can't delete it.
--
-- Deleting a shared journey also removes the other travelers' personal tickets. The deleter can't read those rows,
-- so booking_file_ids hands over the booking's file IDs, and ticket_delete_allowed lets the deleter remove them.

create or replace function public.can_delete_booking(p_booking uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_trip uuid;
  v_kind text;
begin
  select trip_id, kind into v_trip, v_kind from public.booking where id = p_booking;
  if not found then return false; end if;
  if public.auth_role(v_trip) is null then return false; end if;
  if v_kind is null or v_kind not in ('flight', 'train', 'ferry') then return true; end if;
  return public.auth_role(v_trip) = 'organizer' or public.on_booking(p_booking);
end $$;

-- Every file ID on a booking, personal ones included, for a caller about to delete it. Refused (42501) otherwise.
create function public.booking_file_ids(p_booking uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v_trip uuid;
begin
  select trip_id into v_trip from public.booking where id = p_booking;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if public.auth_role(v_trip) not in ('editor', 'organizer') or not public.can_delete_booking(p_booking) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((select array_agg(id) from public.attachment where booking_id = p_booking), '{}');
end $$;

-- An editor deletes trip objects. Another member's personal ticket only goes with its booking, by someone who may
-- delete that booking.
create or replace function public.ticket_delete_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.auth_role(public.ticket_trip(p_name)) in ('editor', 'organizer')
    and not exists (select 1 from public.attachment a where a.storage_key = p_name and a.member_id is not null
      and a.member_id is distinct from public.my_member(a.trip_id) and not public.can_delete_booking(a.booking_id))
$$;

revoke execute on function public.booking_file_ids(uuid) from public, anon;
grant execute on function public.booking_file_ids(uuid) to authenticated;
