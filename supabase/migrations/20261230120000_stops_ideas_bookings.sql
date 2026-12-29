-- Phase 3: stops, ideas and the booking records they link to (IMPLEMENTATION.md §2.2, §6.3, §6.4).
-- Booking editing, attachments and reminders arrive in Phase 4; this phase needs bookings for draft import and
-- for keeping a booking's date when its stop is removed.

-- Tables ---------------------------------------------------------------------

create table public.idea (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120 and title = btrim(title)),
  city text not null default '' check (char_length(city) <= 150),
  address text not null default '' check (char_length(address) <= 250),
  notes text not null default '' check (char_length(notes) <= 4000),
  suggested_date date,
  latitude double precision check (latitude between -85.051129 and 85.051129),
  longitude double precision check (longitude between -180 and 180),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  constraint idea_coordinates check ((latitude is null) = (longitude is null)),
  constraint idea_trip unique (trip_id, id)
);

create table public.stop (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip (id) on delete cascade,
  date date not null,
  time text check (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  title text not null check (char_length(title) between 1 and 120 and title = btrim(title)),
  city text not null default '' check (char_length(city) <= 150),
  address text not null default '' check (char_length(address) <= 250),
  notes text not null default '' check (char_length(notes) <= 4000),
  latitude double precision check (latitude between -85.051129 and 85.051129),
  longitude double precision check (longitude between -180 and 180),
  position integer not null default 0,
  source_idea_id uuid,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  constraint stop_coordinates check ((latitude is null) = (longitude is null)),
  constraint stop_trip unique (trip_id, id),
  constraint stop_source_idea foreign key (trip_id, source_idea_id) references public.idea (trip_id, id) on delete set null (source_idea_id)
);
-- An idea is scheduled at most once (§4.1 double scheduling).
create unique index stop_one_per_idea on public.stop (source_idea_id) where source_idea_id is not null;
create index stop_trip_day on public.stop (trip_id, date, position);

create table public.booking (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120 and title = btrim(title)),
  category text not null check (category in ('transport', 'stay', 'attraction')),
  status text not null default 'todo' check (status in ('todo', 'booked')),
  sold_out_reported_at timestamptz,
  stop_id uuid,
  itinerary_date date,
  reservation_start date,
  reservation_start_time text check (reservation_start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  reservation_end date,
  reservation_end_time text check (reservation_end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  city text not null default '' check (char_length(city) <= 150),
  party_size integer check (party_size between 1 and 99),
  confirmation_code text not null default '' check (char_length(confirmation_code) <= 120),
  provider text not null default '' check (char_length(provider) <= 120),
  booking_url text check (booking_url ~ '^https://' and char_length(booking_url) <= 2000),
  opens_at_local timestamp,
  opens_zone text check (char_length(opens_zone) <= 64),
  notes text not null default '' check (char_length(notes) <= 4000),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  constraint booking_reservation check (reservation_end is null or reservation_start is null or reservation_end >= reservation_start),
  constraint booking_trip unique (trip_id, id),
  constraint booking_stop foreign key (trip_id, stop_id) references public.stop (trip_id, id) on delete set null (stop_id)
);
create index booking_trip_idx on public.booking (trip_id);

-- Triggers -------------------------------------------------------------------

create function public.record_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.id := old.id;
  new.trip_id := old.trip_id;
  new.created_at := old.created_at;
  new.version := old.version + 1;
  return new;
end $$;

-- A stop's day must be inside the trip. New stops go to the end of their day.
create function public.stop_before_write() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_trip public.trip;
begin
  select * into v_trip from public.trip where id = new.trip_id;
  if new.date < v_trip.start_date or new.date > v_trip.end_date then
    raise exception 'date_outside_trip' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' or new.date is distinct from old.date then
    new.position := coalesce((select max(position) + 1 from public.stop where trip_id = new.trip_id and date = new.date and id <> new.id), 0);
  end if;
  return new;
end $$;

-- Removing a stop keeps its bookings on the same itinerary day (§6.3), however the stop is deleted.
create function public.stop_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.booking set itinerary_date = coalesce(itinerary_date, old.date), stop_id = null
  where trip_id = old.trip_id and stop_id = old.id;
  return old;
end $$;

-- Trip dates can't shrink past existing stops; set_trip_dates moves them to Idea Hub first.
create function public.trip_dates_in_use() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.start_date, new.end_date) is distinct from (old.start_date, old.end_date)
    and exists (select 1 from public.stop where trip_id = new.id and (date < new.start_date or date > new.end_date)) then
    raise exception 'dates_in_use' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger trip_dates_in_use before update on public.trip
  for each row execute function public.trip_dates_in_use();
create trigger stop_before_write before insert or update on public.stop
  for each row execute function public.stop_before_write();
create trigger stop_before_delete before delete on public.stop
  for each row execute function public.stop_before_delete();
create trigger stop_before_update before update on public.stop
  for each row execute function public.record_before_update();
create trigger idea_before_update before update on public.idea
  for each row execute function public.record_before_update();
create trigger booking_before_update before update on public.booking
  for each row execute function public.record_before_update();
create trigger stop_bump_revision after insert or update or delete on public.stop
  for each row execute function public.bump_trip_revision();
create trigger idea_bump_revision after insert or update or delete on public.idea
  for each row execute function public.bump_trip_revision();
create trigger booking_bump_revision after insert or update or delete on public.booking
  for each row execute function public.bump_trip_revision();

-- Privileges and policies ----------------------------------------------------

alter table public.stop enable row level security;
alter table public.idea enable row level security;
alter table public.booking enable row level security;
revoke all on table public.stop, public.idea, public.booking from anon, authenticated;

-- Clients assign IDs, so a retried insert can't create a second record.
grant select, delete on table public.stop to authenticated;
grant insert (id, trip_id, date, time, title, city, address, notes, latitude, longitude, source_idea_id) on table public.stop to authenticated;
grant update (date, time, title, city, address, notes, latitude, longitude, position) on table public.stop to authenticated;
grant select, delete on table public.idea to authenticated;
grant insert (id, trip_id, title, city, address, notes, suggested_date, latitude, longitude) on table public.idea to authenticated;
grant update (title, city, address, notes, suggested_date, latitude, longitude) on table public.idea to authenticated;
-- Phase 4 adds booking editing. Until then members read bookings, and stop changes relink them.
grant select on table public.booking to authenticated;
grant update (stop_id, itinerary_date) on table public.booking to authenticated;

create policy stop_read on public.stop for select to authenticated using (public.auth_role(trip_id) is not null);
create policy stop_insert on public.stop for insert to authenticated with check (public.auth_role(trip_id) in ('editor', 'organizer'));
create policy stop_update on public.stop for update to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer')) with check (public.auth_role(trip_id) in ('editor', 'organizer'));
create policy stop_delete on public.stop for delete to authenticated using (public.auth_role(trip_id) in ('editor', 'organizer'));

create policy idea_read on public.idea for select to authenticated using (public.auth_role(trip_id) is not null);
create policy idea_insert on public.idea for insert to authenticated with check (public.auth_role(trip_id) in ('editor', 'organizer'));
create policy idea_update on public.idea for update to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer')) with check (public.auth_role(trip_id) in ('editor', 'organizer'));
create policy idea_delete on public.idea for delete to authenticated using (public.auth_role(trip_id) in ('editor', 'organizer'));

create policy booking_read on public.booking for select to authenticated using (public.auth_role(trip_id) is not null);
create policy booking_relink on public.booking for update to authenticated
  using (public.auth_role(trip_id) in ('editor', 'organizer')) with check (public.auth_role(trip_id) in ('editor', 'organizer'));

-- Snapshot -------------------------------------------------------------------

create function public.require_editor(p_trip uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if public.auth_role(p_trip) is null or public.auth_role(p_trip) not in ('editor', 'organizer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

create function public.stops_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'date', s.date, 'time', coalesce(s.time, ''), 'title', s.title,
    'city', s.city, 'address', s.address, 'notes', s.notes, 'latitude', s.latitude, 'longitude', s.longitude,
    'position', s.position, 'sourceIdeaId', s.source_idea_id, 'version', s.version)
    order by s.date, s.position, s.created_at, s.id), '[]'::jsonb)
  from public.stop s where s.trip_id = p_trip
$$;

create function public.ideas_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'city', i.city, 'address', i.address,
    'notes', i.notes, 'suggested', coalesce(i.suggested_date::text, ''), 'latitude', i.latitude, 'longitude', i.longitude,
    'version', i.version, 'scheduledStopId', s.id, 'scheduledDate', s.date)
    order by i.created_at, i.id), '[]'::jsonb)
  from public.idea i left join public.stop s on s.source_idea_id = i.id
  where i.trip_id = p_trip
$$;

create function public.bookings_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'category', b.category, 'status', b.status,
    'soldOutAt', b.sold_out_reported_at, 'stopId', coalesce(b.stop_id::text, ''), 'date', coalesce(b.itinerary_date::text, ''),
    'bookingStart', coalesce(b.reservation_start::text, ''), 'bookingStartTime', coalesce(b.reservation_start_time, ''),
    'bookingEnd', coalesce(b.reservation_end::text, ''), 'bookingEndTime', coalesce(b.reservation_end_time, ''),
    'city', b.city, 'partySize', b.party_size, 'reference', b.confirmation_code, 'provider', b.provider,
    'url', coalesce(b.booking_url, ''), 'notes', b.notes, 'version', b.version, 'files', '[]'::jsonb)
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
    'invites', case when v_role = 'organizer' then (
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'role', i.role, 'createdAt', i.created_at,
        'expiresAt', i.expires_at, 'redeemedAt', i.redeemed_at, 'revokedAt', i.revoked_at) order by i.created_at desc), '[]'::jsonb)
      from public.invite i where i.trip_id = p_trip) else '[]'::jsonb end);
end $$;

-- RPCs (all run as the invoker; RLS and require_editor decide) ---------------

-- Moves a stop to another day and time, at the end of that day. Bookings stay linked and keep their own
-- reservation dates (§6.3). Returns the new version, or null when the version is stale.
create function public.move_stop(p_stop uuid, p_version integer, p_date date, p_time text) returns integer
language plpgsql set search_path = '' as $$
declare
  v_trip uuid;
  v_version integer;
begin
  select trip_id into v_trip from public.stop where id = p_stop;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform public.require_editor(v_trip);
  update public.stop set date = p_date, time = nullif(p_time, '')
  where id = p_stop and version = p_version
  returning version into v_version;
  return v_version;
end $$;

-- Orders the flexible stops of one day as listed.
create function public.reorder_stops(p_trip uuid, p_date date, p_ids uuid[]) returns void
language plpgsql set search_path = '' as $$
begin
  perform public.require_editor(p_trip);
  update public.stop s set position = o.n - 1
  from unnest(p_ids) with ordinality as o(id, n)
  where s.id = o.id and s.trip_id = p_trip and s.date = p_date and s.time is null and s.position <> o.n - 1;
end $$;

-- Removes a stop. Its bookings keep its date; a source idea becomes available again. A stop without a source
-- idea can be kept as a new idea. Returns the new idea's ID, if any.
create function public.remove_stop(p_stop uuid, p_keep_idea boolean default false) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_stop public.stop;
  v_idea uuid;
begin
  select * into v_stop from public.stop where id = p_stop;
  if not found then return null; end if;
  perform public.require_editor(v_stop.trip_id);
  if p_keep_idea and v_stop.source_idea_id is null then
    insert into public.idea (trip_id, title, city, address, notes, suggested_date, latitude, longitude)
    values (v_stop.trip_id, v_stop.title, v_stop.city, v_stop.address, v_stop.notes, v_stop.date, v_stop.latitude, v_stop.longitude)
    returning id into v_idea;
  end if;
  delete from public.stop where id = p_stop;
  return v_idea;
end $$;

-- Schedules an idea once. A second call (a retry, or another traveler at the same time) returns the existing stop.
create function public.schedule_idea(p_idea uuid, p_date date, p_time text, p_stop uuid default gen_random_uuid()) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_idea public.idea;
  v_stop public.stop;
begin
  select * into v_idea from public.idea where id = p_idea;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform public.require_editor(v_idea.trip_id);
  insert into public.stop (id, trip_id, date, time, title, city, address, notes, latitude, longitude, source_idea_id)
  values (p_stop, v_idea.trip_id, p_date, nullif(p_time, ''), v_idea.title, v_idea.city, v_idea.address, v_idea.notes,
    v_idea.latitude, v_idea.longitude, v_idea.id)
  on conflict (source_idea_id) where source_idea_id is not null do nothing;
  select * into v_stop from public.stop where source_idea_id = p_idea;
  return jsonb_build_object('stopId', v_stop.id, 'date', v_stop.date, 'existing', v_stop.id <> p_stop);
end $$;

-- Changes trip dates. Stops outside the new range go back to Idea Hub: their source idea is restored, or a new
-- idea is created. Their bookings keep their reservation dates (§6.3). Returns the new version, or null when stale.
create function public.set_trip_dates(p_trip uuid, p_version integer, p_start date, p_end date) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_trip public.trip;
  v_moved integer;
begin
  perform public.require_editor(p_trip);
  select * into v_trip from public.trip where id = p_trip for update;
  if v_trip.version <> p_version then return null; end if;
  insert into public.idea (trip_id, title, city, address, notes, suggested_date, latitude, longitude)
  select s.trip_id, s.title, s.city, s.address, s.notes, null, s.latitude, s.longitude
  from public.stop s where s.trip_id = p_trip and s.source_idea_id is null and (s.date < p_start or s.date > p_end);
  delete from public.stop where trip_id = p_trip and (date < p_start or date > p_end);
  get diagnostics v_moved = row_count;
  update public.trip set start_date = p_start, end_date = p_end where id = p_trip;
  return jsonb_build_object('version', (select version from public.trip where id = p_trip), 'moved', v_moved);
end $$;

-- Creates a trip from a reviewed version 1 draft in one transaction (§6.4). Dated stops become stops, undated ones
-- ideas, and booking tasks to-dos. A replayed request ID returns the first trip without adding anything.
-- Runs as definer for the same reason as create_trip: the caller isn't a member yet.
create function public.import_draft(p_request_id uuid, p_draft jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_trip uuid;
  v_refs jsonb := '{}'::jsonb;
  v_item jsonb;
  v_id uuid;
  v_n integer := 0;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select id into v_trip from public.trip where created_by = auth.uid() and request_id = p_request_id;
  if found then return v_trip; end if;
  if jsonb_typeof(p_draft -> 'stops') <> 'array' or jsonb_array_length(p_draft -> 'stops') > 500
    or jsonb_typeof(coalesce(p_draft -> 'bookingTasks', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_draft -> 'bookingTasks', '[]'::jsonb)) > 500 then
    raise exception 'invalid_draft' using errcode = '22023';
  end if;
  v_trip := public.create_trip(p_request_id, p_draft ->> 'title', p_draft ->> 'destination',
    (p_draft ->> 'start')::date, (p_draft ->> 'end')::date, p_draft ->> 'currency');

  for v_item in select value from jsonb_array_elements(p_draft -> 'stops') loop
    v_n := v_n + 1;
    if v_refs ? (v_item ->> 'ref') then raise exception 'duplicate_ref' using errcode = '22023'; end if;
    if coalesce(v_item ->> 'date', '') = '' then
      insert into public.idea (trip_id, title, city, address, notes, latitude, longitude)
      values (v_trip, btrim(v_item ->> 'title'), coalesce(v_item ->> 'city', ''), coalesce(v_item ->> 'address', ''),
        coalesce(v_item ->> 'notes', ''), (v_item ->> 'latitude')::double precision, (v_item ->> 'longitude')::double precision)
      returning id into v_id;
      v_refs := v_refs || jsonb_build_object(v_item ->> 'ref', jsonb_build_object('idea', v_id));
    else
      insert into public.stop (trip_id, date, time, title, city, address, notes, latitude, longitude)
      values (v_trip, (v_item ->> 'date')::date, nullif(v_item ->> 'time', ''), btrim(v_item ->> 'title'),
        coalesce(v_item ->> 'city', ''), coalesce(v_item ->> 'address', ''), coalesce(v_item ->> 'notes', ''),
        (v_item ->> 'latitude')::double precision, (v_item ->> 'longitude')::double precision)
      returning id into v_id;
      v_refs := v_refs || jsonb_build_object(v_item ->> 'ref', jsonb_build_object('stop', v_id));
    end if;
  end loop;

  -- A to-do whose stopRef points to an undated stop (now an idea) keeps its own date, or stays unlinked.
  for v_item in select value from jsonb_array_elements(coalesce(p_draft -> 'bookingTasks', '[]'::jsonb)) loop
    if coalesce(v_item ->> 'stopRef', '') <> '' and not v_refs ? (v_item ->> 'stopRef') then
      raise exception 'unknown_ref' using errcode = '22023';
    end if;
    insert into public.booking (trip_id, title, category, stop_id, itinerary_date, reservation_start, reservation_end, notes)
    values (v_trip, btrim(v_item ->> 'title'), v_item ->> 'category',
      (v_refs -> (v_item ->> 'stopRef') ->> 'stop')::uuid, nullif(v_item ->> 'date', '')::date,
      nullif(v_item ->> 'bookingStart', '')::date, nullif(v_item ->> 'bookingEnd', '')::date, coalesce(v_item ->> 'notes', ''));
  end loop;
  return v_trip;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.move_stop(uuid, integer, date, text), public.reorder_stops(uuid, date, uuid[]),
  public.remove_stop(uuid, boolean), public.schedule_idea(uuid, date, text, uuid),
  public.set_trip_dates(uuid, integer, date, date), public.import_draft(uuid, jsonb),
  public.require_editor(uuid), public.stops_json(uuid), public.ideas_json(uuid), public.bookings_json(uuid)
  to authenticated;
