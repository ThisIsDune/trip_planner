-- Avatars: each person picks a face from the app's set (avatars.js) in Account, and everyone on their trips sees it.
-- One row per user, not per membership, so a choice reaches every trip, including ones joined later.
-- The column holds the app's key only; a key this app version doesn't know falls back to the person's default face.

create table public.profile (
  user_id uuid primary key references auth.users (id) on delete cascade,
  avatar text check (avatar ~ '^[a-z][a-z0-9-]{0,31}$'),
  updated_at timestamptz not null default now()
);

alter table public.profile enable row level security;
revoke all on table public.profile from anon, authenticated;
-- Written only through set_avatar, which also tells the caller's trips to refresh.
grant select on table public.profile to authenticated;

-- Your own row, and the rows of people who share a trip with you.
create policy profile_read on public.profile for select to authenticated
  using (user_id = (select auth.uid()) or exists (
    select 1 from public.trip_member m
    where m.user_id = profile.user_id and m.state = 'active' and public.auth_role(m.trip_id) is not null));

-- Saves the caller's face (null goes back to the default) and bumps the revision of each trip they're on,
-- so the other members' polls pick it up. Returns the saved key.
create function public.set_avatar(p_avatar text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  insert into public.profile (user_id, avatar) values (v_user, p_avatar)
  on conflict (user_id) do update set avatar = excluded.avatar, updated_at = now()
  where public.profile.avatar is distinct from excluded.avatar;
  if found then
    update public.trip set revision = revision + 1
    where id in (select m.trip_id from public.trip_member m where m.user_id = v_user and m.state = 'active');
  end if;
  return p_avatar;
end $$;

revoke all on function public.set_avatar(text) from public, anon;
grant execute on function public.set_avatar(text) to authenticated;

-- Members now carry their avatar key (null when they haven't picked one).
create or replace function public.members_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'userId', m.user_id, 'name', m.display_name,
    'avatar', (select p.avatar from public.profile p where p.user_id = m.user_id),
    'role', m.role, 'state', m.state, 'version', m.version) order by m.joined_at, m.id), '[]'::jsonb)
  from public.trip_member m where m.trip_id = p_trip
$$;
