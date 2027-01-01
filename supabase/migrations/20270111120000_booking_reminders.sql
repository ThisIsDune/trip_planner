-- The provider event stays private to the traveler who scheduled it.
create table public.booking_reminder (
  id uuid primary key,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  trip_id uuid not null,
  booking_id uuid,
  booking_key uuid not null,
  calendar_id text not null default 'primary' check (calendar_id = 'primary'),
  calendar_subject text not null check (char_length(calendar_subject) between 1 and 255),
  event_id text not null check (char_length(event_id) between 5 and 1024 and event_id ~ '^[0-9a-v]+$'),
  event_at timestamptz not null,
  source_opening_at timestamptz not null,
  offsets integer[] not null check (cardinality(offsets) between 1 and 5 and array_position(offsets, null) is null
    and 0 <= all(offsets) and 40320 >= all(offsets)),
  state text not null check (state in ('requested', 'applied', 'needs_review', 'removed')),
  event_link text not null default '' check (char_length(event_link) <= 2000),
  event_confirmed boolean not null default false,
  last_error text not null default '' check (char_length(last_error) <= 64),
  version integer not null default 1,
  unique (owner, booking_key),
  check (booking_id is null or booking_id = booking_key),
  foreign key (trip_id, booking_id) references public.booking (trip_id, id) on delete set null (booking_id)
);
create index booking_reminder_booking_idx on public.booking_reminder (trip_id, booking_id);

alter table public.booking_reminder enable row level security;
revoke all on public.booking_reminder from public, anon, authenticated;
grant select on public.booking_reminder to authenticated;
grant insert (id, trip_id, booking_id, booking_key, calendar_subject, event_id, event_at, source_opening_at,
  offsets, state, event_link, event_confirmed, last_error) on public.booking_reminder to authenticated;
grant update (calendar_subject, event_id, event_at, source_opening_at, offsets, state, event_link, event_confirmed,
  last_error) on public.booking_reminder to authenticated;

create policy reminder_read on public.booking_reminder for select to authenticated using (owner = (select auth.uid()));
create policy reminder_insert on public.booking_reminder for insert to authenticated with check (
  owner = (select auth.uid()) and state = 'requested' and exists (
    select 1 from public.booking b where b.id = booking_id and b.trip_id = booking_reminder.trip_id
      and b.status = 'todo' and b.opens_at = source_opening_at));
create policy reminder_update on public.booking_reminder for update to authenticated using (owner = (select auth.uid())) with check (
  owner = (select auth.uid()) and (state = 'removed' or exists (
    select 1 from public.booking b where b.id = booking_id and b.trip_id = booking_reminder.trip_id
      and b.status = 'todo' and b.opens_at = source_opening_at)));

create function public.booking_reminder_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.version := old.version + 1;
  if old.booking_id is not null and new.booking_id is null and new.state <> 'removed' then
    new.state := 'needs_review';
  end if;
  return new;
end $$;
create trigger booking_reminder_before_update before update on public.booking_reminder
  for each row execute function public.booking_reminder_before_update();

create function public.review_booking_reminders() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.booking_reminder set state = 'needs_review'
    where booking_id = new.id and state in ('applied', 'requested');
  return null;
end $$;
create trigger review_booking_reminders after update on public.booking
  for each row when (old.opens_at is distinct from new.opens_at or old.status is distinct from new.status
    or old.reservation_start is distinct from new.reservation_start or old.reservation_start_time is distinct from new.reservation_start_time
    or old.stop_id is distinct from new.stop_id or old.itinerary_date is distinct from new.itinerary_date)
  execute function public.review_booking_reminders();

revoke execute on function public.booking_reminder_before_update(), public.review_booking_reminders() from public, anon, authenticated;
