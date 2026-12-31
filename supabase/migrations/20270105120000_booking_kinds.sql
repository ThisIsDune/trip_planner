-- Bookings tab: Restaurant and Other kinds, and an address on bookings (design/bookings-tab-decisions.md 8 and 12).
-- Additive. Transport bookings saved without a kind (a bus or a taxi) become Other, which is how the new forms show them.

alter table public.booking drop constraint booking_category_check;
alter table public.booking
  add constraint booking_category check (category in ('transport', 'stay', 'attraction', 'restaurant', 'other')),
  -- A stay's address, or a ticket's or table's place when it isn't a stop. The town goes in city.
  add column address text not null default '' constraint booking_address check (char_length(address) <= 250);

grant insert (address) on table public.booking to authenticated;
grant update (address) on table public.booking to authenticated;

update public.booking set category = 'other' where category = 'transport' and kind is null;

-- 20270103120000 bookings_json plus the address.
create or replace function public.bookings_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'category', b.category, 'status', b.status,
    'soldOutAt', b.sold_out_reported_at, 'stopId', coalesce(b.stop_id::text, ''), 'date', coalesce(b.itinerary_date::text, ''),
    'bookingStart', coalesce(b.reservation_start::text, ''), 'bookingStartTime', coalesce(b.reservation_start_time, ''),
    'bookingEnd', coalesce(b.reservation_end::text, ''), 'bookingEndTime', coalesce(b.reservation_end_time, ''),
    'city', b.city, 'address', b.address, 'partySize', b.party_size, 'reference', b.confirmation_code, 'provider', b.provider,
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
grant execute on function public.bookings_json(uuid) to authenticated;
