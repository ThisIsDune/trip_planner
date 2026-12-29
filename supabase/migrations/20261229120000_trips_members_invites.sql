-- Phase 2: trips, memberships and invites (IMPLEMENTATION.md §2.2, §3, §4.1, §6.2).
-- Every rule is enforced here: RLS on every table, column-level grants, and a few RPCs.

create extension if not exists pgcrypto with schema extensions;

-- Tables ---------------------------------------------------------------------

create table public.trip (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120 and title = btrim(title)),
  destination text not null default '' check (char_length(destination) <= 150),
  start_date date not null,
  end_date date not null,
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  image_url text check (image_url ~ '^https://'),
  revision bigint not null default 1,
  version integer not null default 1,
  created_by uuid not null references auth.users (id),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  constraint trip_dates check (end_date >= start_date and end_date - start_date <= 365),
  constraint trip_request unique (created_by, request_id)
);

create table public.trip_member (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip (id) on delete cascade,
  user_id uuid not null references auth.users (id),
  display_name text not null default '' check (char_length(display_name) <= 80),
  avatar_url text check (avatar_url ~ '^https://'),
  role text not null check (role in ('viewer', 'editor', 'organizer')),
  state text not null default 'active' check (state in ('active', 'removed')),
  version integer not null default 1,
  joined_at timestamptz not null default now(),
  constraint trip_member_user unique (trip_id, user_id),
  constraint trip_member_trip unique (trip_id, id)
);
-- Exactly one active organizer: the organizer row is created with the trip and can't change (no transfer, §11).
create unique index trip_member_one_organizer on public.trip_member (trip_id) where role = 'organizer' and state = 'active';
create index trip_member_user_idx on public.trip_member (user_id) where state = 'active';

create table public.invite (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip (id) on delete cascade,
  role text not null check (role in ('viewer', 'editor')),
  token_digest bytea not null unique,
  issued_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  redeemed_by uuid references auth.users (id),
  redeemed_at timestamptz,
  revoked_at timestamptz,
  constraint invite_trip unique (trip_id, id),
  constraint invite_redeemed check ((redeemed_by is null) = (redeemed_at is null))
);
create index invite_trip_idx on public.invite (trip_id);

-- Access helper --------------------------------------------------------------

-- The caller's active role on a trip, or null. Every policy calls this (§3.2).
create function public.auth_role(p_trip uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.trip_member m
  where m.trip_id = p_trip and m.user_id = (select auth.uid()) and m.state = 'active'
$$;

-- Display name and avatar from the Google profile in the caller's JWT.
create function public.profile_name() returns text
language sql stable set search_path = '' as $$
  select left(coalesce(
    nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
    nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
    split_part(auth.jwt() ->> 'email', '@', 1),
    ''), 80)
$$;

create function public.profile_avatar() returns text
language sql stable set search_path = '' as $$
  select case when auth.jwt() -> 'user_metadata' ->> 'avatar_url' ~ '^https://'
    then auth.jwt() -> 'user_metadata' ->> 'avatar_url' end
$$;

-- Triggers -------------------------------------------------------------------

-- Any change to a trip's records bumps trip.revision, so clients poll one number (§4.2).
create function public.bump_trip_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.trip set revision = revision + 1 where id = coalesce(new.trip_id, old.trip_id);
  return null;
end $$;

create function public.trip_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.id := old.id;
  new.created_by := old.created_by;
  new.request_id := old.request_id;
  new.created_at := old.created_at;
  new.revision := old.revision + 1;
  new.version := old.version + case when
    (new.title, new.destination, new.start_date, new.end_date, new.currency, new.image_url) is distinct from
    (old.title, old.destination, old.start_date, old.end_date, old.currency, old.image_url) then 1 else 0 end;
  return new;
end $$;

create function public.member_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.role = 'organizer' and (new.role <> 'organizer' or new.state <> 'active') then
    raise exception 'organizer_fixed' using errcode = 'P0001', hint = 'The organizer can''t change role or leave the trip.';
  end if;
  if new.role = 'organizer' and old.role <> 'organizer' then
    raise exception 'organizer_fixed' using errcode = 'P0001', hint = 'Organizer transfer isn''t supported.';
  end if;
  new.id := old.id;
  new.trip_id := old.trip_id;
  new.user_id := old.user_id;
  new.joined_at := old.joined_at;
  new.version := old.version + case when
    (new.role, new.state, new.display_name, new.avatar_url) is distinct from
    (old.role, old.state, old.display_name, old.avatar_url) then 1 else 0 end;
  return new;
end $$;

-- Clients may only revoke an invite (once); redemption fields are written by redeem_invite.
create function public.invite_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.revoked_at is distinct from old.revoked_at then
    new.revoked_at := coalesce(old.revoked_at, now());
  end if;
  return new;
end $$;

create trigger trip_before_update before update on public.trip
  for each row execute function public.trip_before_update();
create trigger member_before_update before update on public.trip_member
  for each row execute function public.member_before_update();
create trigger invite_before_update before update on public.invite
  for each row execute function public.invite_before_update();
create trigger member_bump_revision after insert or update or delete on public.trip_member
  for each row execute function public.bump_trip_revision();
create trigger invite_bump_revision after insert or update or delete on public.invite
  for each row execute function public.bump_trip_revision();

-- Privileges and policies ----------------------------------------------------

alter table public.trip enable row level security;
alter table public.trip_member enable row level security;
alter table public.invite enable row level security;

revoke all on table public.trip, public.trip_member, public.invite from anon, authenticated;

-- Trips are created only through create_trip, which also creates the organizer membership.
grant select, delete on table public.trip to authenticated;
grant update (title, destination, start_date, end_date, currency, image_url) on table public.trip to authenticated;
grant select on table public.trip_member to authenticated;
grant update (role, state) on table public.trip_member to authenticated;
-- The token digest is never readable by clients.
grant select (id, trip_id, role, issued_by, created_at, expires_at, redeemed_by, redeemed_at, revoked_at) on table public.invite to authenticated;
grant update (revoked_at) on table public.invite to authenticated;

create policy trip_read on public.trip for select to authenticated
  using (public.auth_role(id) is not null);
create policy trip_edit on public.trip for update to authenticated
  using (public.auth_role(id) in ('editor', 'organizer'))
  with check (public.auth_role(id) in ('editor', 'organizer'));
create policy trip_delete on public.trip for delete to authenticated
  using (public.auth_role(id) = 'organizer');

create policy member_read on public.trip_member for select to authenticated
  using (public.auth_role(trip_id) is not null);
create policy member_manage on public.trip_member for update to authenticated
  using (public.auth_role(trip_id) = 'organizer')
  with check (public.auth_role(trip_id) = 'organizer');

create policy invite_read on public.invite for select to authenticated
  using (public.auth_role(trip_id) = 'organizer');
create policy invite_revoke on public.invite for update to authenticated
  using (public.auth_role(trip_id) = 'organizer')
  with check (public.auth_role(trip_id) = 'organizer');

-- JSON shapes shared by the RPCs (client field names) ------------------------

create function public.trip_json(t public.trip) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'title', t.title, 'destination', t.destination,
    'start', t.start_date, 'end', t.end_date, 'currency', t.currency, 'image', t.image_url,
    'revision', t.revision, 'version', t.version, 'role', public.auth_role(t.id))
$$;

create function public.members_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'userId', m.user_id, 'name', m.display_name,
    'role', m.role, 'state', m.state, 'version', m.version) order by m.joined_at, m.id), '[]'::jsonb)
  from public.trip_member m where m.trip_id = p_trip
$$;

-- RPCs -----------------------------------------------------------------------

-- Creates a trip and its organizer membership in one transaction. A replayed request ID returns the first trip.
-- Runs as definer because the caller isn't a member until the membership row exists.
create function public.create_trip(p_request_id uuid, p_title text, p_destination text, p_start date, p_end date, p_currency text default 'USD')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  insert into public.trip (title, destination, start_date, end_date, currency, created_by, request_id)
  values (btrim(p_title), coalesce(btrim(p_destination), ''), p_start, p_end, coalesce(p_currency, 'USD'), v_user, p_request_id)
  on conflict on constraint trip_request do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.trip where created_by = v_user and request_id = p_request_id;
    return v_id;
  end if;
  insert into public.trip_member (trip_id, user_id, display_name, avatar_url, role)
  values (v_id, v_user, public.profile_name(), public.profile_avatar(), 'organizer');
  return v_id;
end $$;

-- The trips the caller belongs to, with roster names for the My trips avatars.
create function public.list_trips() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(public.trip_json(t) || jsonb_build_object('members', public.members_json(t.id))
    order by t.start_date, t.id), '[]'::jsonb)
  from public.trip t
$$;

-- Everything a member needs to render a trip. Null when the caller has no access (§3.2).
create function public.trip_snapshot(p_trip uuid) returns jsonb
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
    'invites', case when v_role = 'organizer' then (
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'role', i.role, 'createdAt', i.created_at,
        'expiresAt', i.expires_at, 'redeemedAt', i.redeemed_at, 'revokedAt', i.revoked_at) order by i.created_at desc), '[]'::jsonb)
      from public.invite i where i.trip_id = p_trip) else '[]'::jsonb end);
end $$;

create function public.invite_digest(p_token text) returns bytea
language sql immutable set search_path = '' as $$
  select case when p_token ~ '^[0-9a-f]{64}$' then sha256(decode(p_token, 'hex')) end
$$;

-- Creates a single-use invite and returns its token once. Only the digest is stored (§6.2).
create function public.create_invite(p_trip uuid, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_token bytea := extensions.gen_random_bytes(32);
  v_invite public.invite;
begin
  if public.auth_role(p_trip) is distinct from 'organizer' then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_role is null or p_role not in ('viewer', 'editor') then raise exception 'invalid_role' using errcode = '22023'; end if;
  if (select count(*) from public.invite where trip_id = p_trip and redeemed_at is null and revoked_at is null and expires_at > now()) >= 50 then
    raise exception 'too_many_invites' using errcode = 'P0001';
  end if;
  insert into public.invite (trip_id, role, token_digest, issued_by)
  values (p_trip, p_role, sha256(v_token), auth.uid())
  returning * into v_invite;
  return jsonb_build_object('id', v_invite.id, 'token', encode(v_token, 'hex'), 'role', v_invite.role, 'expiresAt', v_invite.expires_at);
end $$;

create function public.invite_status(i public.invite) returns text
language sql stable set search_path = '' as $$
  select case when i.revoked_at is not null then 'revoked' when i.redeemed_at is not null then 'used'
    when i.expires_at <= now() then 'expired' else 'valid' end
$$;

-- What the join page shows after sign-in. The trip title is revealed only for a usable link.
create function public.peek_invite(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_invite public.invite;
  v_member public.trip_member;
  v_status text;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into v_invite from public.invite where token_digest = public.invite_digest(p_token);
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  select * into v_member from public.trip_member where trip_id = v_invite.trip_id and user_id = auth.uid() and state = 'active';
  if found then
    return jsonb_build_object('status', 'member', 'tripId', v_invite.trip_id, 'role', v_member.role,
      'title', (select title from public.trip where id = v_invite.trip_id));
  end if;
  v_status := public.invite_status(v_invite);
  return jsonb_build_object('status', v_status, 'role', v_invite.role,
    'title', case when v_status = 'valid' then (select title from public.trip where id = v_invite.trip_id) end);
end $$;

-- Joins the trip. Locks the invite so two redemptions can't both succeed. An existing member keeps their role
-- and the link stays unused for its intended traveler. A removed traveler can rejoin with a new link.
create function public.redeem_invite(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_invite public.invite;
  v_member public.trip_member;
  v_status text;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into v_invite from public.invite where token_digest = public.invite_digest(p_token) for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  select * into v_member from public.trip_member where trip_id = v_invite.trip_id and user_id = auth.uid() and state = 'active';
  if found then return jsonb_build_object('status', 'member', 'tripId', v_invite.trip_id, 'role', v_member.role); end if;
  v_status := public.invite_status(v_invite);
  if v_status <> 'valid' then return jsonb_build_object('status', v_status); end if;
  insert into public.trip_member (trip_id, user_id, display_name, avatar_url, role)
  values (v_invite.trip_id, auth.uid(), public.profile_name(), public.profile_avatar(), v_invite.role)
  on conflict on constraint trip_member_user do update
    set state = 'active', role = excluded.role, display_name = excluded.display_name, avatar_url = excluded.avatar_url;
  update public.invite set redeemed_by = auth.uid(), redeemed_at = now() where id = v_invite.id;
  return jsonb_build_object('status', 'joined', 'tripId', v_invite.trip_id, 'role', v_invite.role);
end $$;

-- Function privileges: nothing for anonymous callers.
revoke execute on all functions in schema public from public, anon;
grant execute on function public.auth_role(uuid), public.create_trip(uuid, text, text, date, date, text), public.list_trips(),
  public.trip_snapshot(uuid), public.create_invite(uuid, text), public.peek_invite(text), public.redeem_invite(text)
  to authenticated;
-- Helpers called inside policies and RPCs that run as the invoker.
grant execute on function public.profile_name(), public.profile_avatar(), public.trip_json(public.trip),
  public.members_json(uuid), public.invite_digest(text), public.invite_status(public.invite) to authenticated;
