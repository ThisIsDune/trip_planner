-- Keep the venue wall time and the exact instant chosen during a clock overlap.
alter table public.booking
  add column opens_at timestamptz,
  add constraint booking_opening_time check (
    opens_at is null or (
      opens_at_local is not null and opens_zone is not null
      and opens_zone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$'
      and timezone(opens_zone, opens_at) = opens_at_local
    )
  );

grant insert (opens_at, opens_at_local, opens_zone) on table public.booking to authenticated;
grant update (opens_at, opens_at_local, opens_zone) on table public.booking to authenticated;

create or replace function public.bookings_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'category', b.category, 'status', b.status,
    'soldOutAt', b.sold_out_reported_at, 'stopId', coalesce(b.stop_id::text, ''), 'date', coalesce(b.itinerary_date::text, ''),
    'bookingStart', coalesce(b.reservation_start::text, ''), 'bookingStartTime', coalesce(b.reservation_start_time, ''),
    'bookingEnd', coalesce(b.reservation_end::text, ''), 'bookingEndTime', coalesce(b.reservation_end_time, ''),
    'city', b.city, 'address', b.address, 'partySize', b.party_size, 'reference', b.confirmation_code, 'provider', b.provider,
    'url', coalesce(b.booking_url, ''), 'notes', b.notes, 'version', b.version,
    'opensAt', b.opens_at, 'opensAtLocal', coalesce(to_char(b.opens_at_local, 'YYYY-MM-DD"T"HH24:MI'), ''),
    'opensZone', coalesce(b.opens_zone, ''),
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
