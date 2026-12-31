-- Buses are a journey kind beside flight, train and ferry. Additive: widens the booking_kind check and adds 'bus'
-- to the two functions that list the journey kinds.

alter table public.booking drop constraint booking_kind;
alter table public.booking add constraint booking_kind check (kind in ('flight', 'train', 'ferry', 'bus', 'car_rental'));

-- A journey (flight, train, ferry, bus) is deleted by anyone on its Who's on it list, or by the trip's organizer.
create or replace function public.can_delete_booking(p_booking uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_trip uuid;
  v_kind text;
begin
  select trip_id, kind into v_trip, v_kind from public.booking where id = p_booking;
  if not found then return false; end if;
  if public.auth_role(v_trip) is null then return false; end if;
  if v_kind is null or v_kind not in ('flight', 'train', 'ferry', 'bus') then return true; end if;
  return public.auth_role(v_trip) = 'organizer' or public.on_booking(p_booking);
end $$;

-- Removed members leave every booking. A journey they were the last traveler on is deleted.
create or replace function public.member_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.booking b where b.kind in ('flight', 'train', 'ferry', 'bus')
    and exists (select 1 from public.booking_traveler t where t.booking_id = b.id and t.member_id = new.id)
    and not exists (select 1 from public.booking_traveler t where t.booking_id = b.id and t.member_id <> new.id);
  delete from public.booking_traveler where member_id = new.id;
  delete from public.traveler_code where member_id = new.id;
  delete from public.attachment where member_id = new.id;
  return null;
end $$;
