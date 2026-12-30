-- Phase 5: the shared ledger. Expenses with their shares, and settlements (IMPLEMENTATION.md §2, §6.6).
-- Additive only. All writes go through RPCs, so shares always sum to the amount and a replayed settlement
-- records once; the tables themselves are read-only to clients.

-- Minor-unit digits per ISO 4217 code, matching Intl.NumberFormat in the browser. Codes not listed use 2.
create function public.currency_digits(p_currency text) returns integer
language sql immutable set search_path = '' as $$
  select case
    when p_currency in ('BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF') then 0
    when p_currency in ('BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND') then 3
    when p_currency in ('CLF', 'UYW') then 4
    else 2 end
$$;

-- At least one minor unit and below 1,000,000 major units (§6.6).
create function public.valid_amount(p_amount bigint, p_currency text) returns boolean
language sql immutable set search_path = '' as $$
  select p_amount >= 1 and p_amount < 1000000 * (10::bigint ^ public.currency_digits(p_currency))::bigint
$$;

-- Tables -----------------------------------------------------------------------

create table public.expense (
  id uuid primary key,
  trip_id uuid not null references public.trip (id) on delete cascade,
  author uuid not null default auth.uid() references auth.users (id),
  payer_member uuid not null,
  description text not null check (char_length(description) between 1 and 48 and description = btrim(description)),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount bigint not null,
  split text not null check (split in ('equal', 'exact')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expense_amount check (public.valid_amount(amount, currency)),
  constraint expense_trip unique (trip_id, id),
  constraint expense_payer foreign key (trip_id, payer_member) references public.trip_member (trip_id, id)
);
create index expense_trip_idx on public.expense (trip_id);

create table public.expense_share (
  expense_id uuid not null,
  trip_id uuid not null,
  member_id uuid not null,
  share bigint not null check (share >= 0),
  primary key (expense_id, member_id),
  constraint expense_share_expense foreign key (trip_id, expense_id) references public.expense (trip_id, id) on delete cascade,
  constraint expense_share_member foreign key (trip_id, member_id) references public.trip_member (trip_id, id)
);

create table public.settlement (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trip (id) on delete cascade,
  author uuid not null default auth.uid() references auth.users (id),
  sender_member uuid not null,
  recipient_member uuid not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  amount bigint not null,
  recorded_at timestamptz not null default now(),
  request_id uuid not null,
  reverses uuid,
  constraint settlement_amount check (public.valid_amount(amount, currency)),
  constraint settlement_parties check (sender_member <> recipient_member),
  constraint settlement_request unique (trip_id, request_id),
  constraint settlement_trip unique (trip_id, id),
  -- A payment is corrected at most once, by a reversal linked to it.
  constraint settlement_reversed_once unique (reverses),
  constraint settlement_sender foreign key (trip_id, sender_member) references public.trip_member (trip_id, id),
  constraint settlement_recipient foreign key (trip_id, recipient_member) references public.trip_member (trip_id, id),
  constraint settlement_reverses foreign key (trip_id, reverses) references public.settlement (trip_id, id)
);
create index settlement_trip_idx on public.settlement (trip_id);

create trigger expense_before_update before update on public.expense
  for each row execute function public.record_before_update();
create trigger expense_bump_revision after insert or update or delete on public.expense
  for each row execute function public.bump_trip_revision();
create trigger expense_share_bump_revision after insert or update or delete on public.expense_share
  for each row execute function public.bump_trip_revision();
create trigger settlement_bump_revision after insert or update or delete on public.settlement
  for each row execute function public.bump_trip_revision();

alter table public.expense enable row level security;
alter table public.expense_share enable row level security;
alter table public.settlement enable row level security;
revoke all on table public.expense, public.expense_share, public.settlement from anon, authenticated;
grant select on table public.expense, public.expense_share, public.settlement to authenticated;

create policy expense_read on public.expense for select to authenticated using (public.auth_role(trip_id) is not null);
create policy expense_share_read on public.expense_share for select to authenticated using (public.auth_role(trip_id) is not null);
create policy settlement_read on public.settlement for select to authenticated using (public.auth_role(trip_id) is not null);

-- RPCs -------------------------------------------------------------------------

-- Saves an expense and its shares in one transaction. A new expense uses its client ID, so a retry returns the
-- first save. An edit names the version it started from; null means someone saved first (editConflict).
-- Equal splits must match the split the app shows: the remainder goes one unit at a time in member join order.
create function public.save_expense(p_trip uuid, p_expense uuid, p_version integer, p_description text, p_currency text,
  p_amount bigint, p_payer uuid, p_split text, p_shares jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.expense;
  v_count integer;
  v_distinct integer;
  v_sum bigint;
  v_version integer;
begin
  perform public.require_editor(p_trip);
  if p_currency !~ '^[A-Z]{3}$' or not public.valid_amount(p_amount, p_currency) then raise exception 'invalid_amount' using errcode = '22023'; end if;
  if p_split not in ('equal', 'exact') then raise exception 'invalid_split' using errcode = '22023'; end if;
  if not exists (select 1 from public.trip_member where trip_id = p_trip and id = p_payer and state = 'active') then
    raise exception 'invalid_member' using errcode = '22023';
  end if;

  -- Shares: one per participant, each an active member, nonnegative, summing to the amount.
  begin
    select count(*), count(distinct x.member), coalesce(sum(x.share), 0) into v_count, v_distinct, v_sum
    from jsonb_to_recordset(p_shares) as x(member uuid, share bigint);
  exception when others then raise exception 'invalid_shares' using errcode = '22023';
  end;
  if v_count = 0 or v_distinct <> v_count or v_sum <> p_amount
    or exists (select 1 from jsonb_to_recordset(p_shares) as x(member uuid, share bigint) where x.share is null or x.share < 0 or x.member is null) then
    raise exception 'invalid_shares' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_shares) as x(member uuid, share bigint) where not exists (
      select 1 from public.trip_member m where m.trip_id = p_trip and m.id = x.member and m.state = 'active')) then
    raise exception 'invalid_member' using errcode = '22023';
  end if;
  if p_split = 'equal' and exists (
      select 1 from (
        select x.share, row_number() over (order by m.joined_at, m.id) - 1 as rank
        from jsonb_to_recordset(p_shares) as x(member uuid, share bigint) join public.trip_member m on m.id = x.member) ranked
      where ranked.share <> p_amount / v_count + case when ranked.rank < p_amount % v_count then 1 else 0 end) then
    raise exception 'invalid_shares' using errcode = '22023';
  end if;

  select * into v_existing from public.expense where id = p_expense for update;
  if found and v_existing.trip_id <> p_trip then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_version is null then
    if found then return v_existing.version; end if;
    insert into public.expense (id, trip_id, payer_member, description, currency, amount, split)
      values (p_expense, p_trip, p_payer, btrim(p_description), p_currency, p_amount, p_split);
    v_version := 1;
  else
    if not found then raise exception 'not_available' using errcode = 'P0002'; end if;
    if v_existing.version <> p_version then return null; end if;
    update public.expense set payer_member = p_payer, description = btrim(p_description), currency = p_currency,
      amount = p_amount, split = p_split, updated_at = now() where id = p_expense returning version into v_version;
    delete from public.expense_share where expense_id = p_expense;
  end if;
  insert into public.expense_share (expense_id, trip_id, member_id, share)
    select p_expense, p_trip, x.member, x.share from jsonb_to_recordset(p_shares) as x(member uuid, share bigint);
  return v_version;
end $$;

create function public.delete_expense(p_expense uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_trip uuid;
begin
  select trip_id into v_trip from public.expense where id = p_expense;
  if not found then return; end if;
  perform public.require_editor(v_trip);
  delete from public.expense where id = p_expense;
end $$;

-- Records "{from} paid {amount} to {to}". A replayed request ID returns the first settlement. Otherwise the
-- suggestion must come from the current revision of the trip; if anything changed since, the app refreshes
-- and asks again (§6.6). Removed members can still settle what they owe or are owed.
create function public.record_settlement(p_trip uuid, p_request uuid, p_revision bigint, p_from uuid, p_to uuid,
  p_currency text, p_amount bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_settlement public.settlement;
begin
  perform public.require_editor(p_trip);
  select * into v_settlement from public.settlement where trip_id = p_trip and request_id = p_request;
  if found then return jsonb_build_object('id', v_settlement.id, 'replayed', true); end if;
  if (select revision from public.trip where id = p_trip) <> p_revision then raise exception 'stale_suggestion' using errcode = 'P0001'; end if;
  if p_currency !~ '^[A-Z]{3}$' or not public.valid_amount(p_amount, p_currency) then raise exception 'invalid_amount' using errcode = '22023'; end if;
  if p_from = p_to or (select count(*) from public.trip_member where trip_id = p_trip and id in (p_from, p_to)) <> 2 then
    raise exception 'invalid_member' using errcode = '22023';
  end if;
  insert into public.settlement (trip_id, sender_member, recipient_member, currency, amount, request_id)
    values (p_trip, p_from, p_to, p_currency, p_amount, p_request) returning * into v_settlement;
  return jsonb_build_object('id', v_settlement.id, 'replayed', false);
end $$;

-- Corrects a recorded payment with an opposite entry linked to it, leaving both in history.
create function public.reverse_settlement(p_settlement uuid, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_original public.settlement;
  v_reversal public.settlement;
begin
  select * into v_original from public.settlement where id = p_settlement;
  if not found then raise exception 'not_available' using errcode = 'P0002'; end if;
  perform public.require_editor(v_original.trip_id);
  select * into v_reversal from public.settlement where trip_id = v_original.trip_id and (request_id = p_request or reverses = p_settlement);
  if found then return jsonb_build_object('id', v_reversal.id, 'replayed', true); end if;
  if v_original.reverses is not null then raise exception 'invalid_reversal' using errcode = '22023'; end if;
  insert into public.settlement (trip_id, sender_member, recipient_member, currency, amount, request_id, reverses)
    values (v_original.trip_id, v_original.recipient_member, v_original.sender_member, v_original.currency, v_original.amount, p_request, p_settlement)
    returning * into v_reversal;
  return jsonb_build_object('id', v_reversal.id, 'replayed', false);
end $$;

-- Snapshot ---------------------------------------------------------------------

create function public.expenses_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'description', x.description, 'currency', x.currency,
    'amount', x.amount, 'payerId', x.payer_member, 'split', x.split, 'version', x.version, 'createdAt', x.created_at,
    'shares', (select coalesce(jsonb_agg(jsonb_build_object('memberId', s.member_id, 'share', s.share) order by m.joined_at, m.id), '[]'::jsonb)
      from public.expense_share s join public.trip_member m on m.id = s.member_id where s.expense_id = x.id))
    order by x.created_at, x.id), '[]'::jsonb)
  from public.expense x where x.trip_id = p_trip
$$;

create function public.settlements_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'fromId', s.sender_member, 'toId', s.recipient_member,
    'currency', s.currency, 'amount', s.amount, 'recordedAt', s.recorded_at, 'reverses', s.reverses,
    'reversed', exists (select 1 from public.settlement r where r.reverses = s.id))
    order by s.recorded_at, s.id), '[]'::jsonb)
  from public.settlement s where s.trip_id = p_trip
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
    'expenses', public.expenses_json(p_trip),
    'settlements', public.settlements_json(p_trip),
    'staleUploads', case when v_role in ('editor', 'organizer') then (
      select coalesce(jsonb_agg(a.id), '[]'::jsonb) from public.attachment a
      where a.trip_id = p_trip and a.state = 'uploading' and a.created_at < now() - interval '15 minutes') else '[]'::jsonb end,
    'invites', case when v_role = 'organizer' then (
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'role', i.role, 'createdAt', i.created_at,
        'expiresAt', i.expires_at, 'redeemedAt', i.redeemed_at, 'revokedAt', i.revoked_at) order by i.created_at desc), '[]'::jsonb)
      from public.invite i where i.trip_id = p_trip) else '[]'::jsonb end);
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.save_expense(uuid, uuid, integer, text, text, bigint, uuid, text, jsonb), public.delete_expense(uuid),
  public.record_settlement(uuid, uuid, bigint, uuid, uuid, text, bigint), public.reverse_settlement(uuid, uuid),
  public.currency_digits(text), public.valid_amount(bigint, text), public.expenses_json(uuid), public.settlements_json(uuid) to authenticated;
