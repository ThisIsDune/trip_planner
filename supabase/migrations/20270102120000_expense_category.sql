-- Expense categories (design/expenses-categories.html, version 1). Additive only: existing expenses become `other`.
-- save_expense gains p_category. The old nine-argument save_expense stays as a wrapper for app copies still cached
-- by the service worker; it keeps an edited expense's category and files new ones under `other`.

alter table public.expense add column category text not null default 'other'
  constraint expense_category check (category in ('food', 'groceries', 'transport', 'stay', 'sightseeing', 'entertainment', 'shopping', 'other'));

-- Same rules as the Phase 5 save_expense (20270101120000_ledger.sql), plus the category.
create function public.save_expense(p_trip uuid, p_expense uuid, p_version integer, p_description text, p_currency text,
  p_amount bigint, p_payer uuid, p_split text, p_shares jsonb, p_category text) returns integer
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
  if p_category is null or p_category not in ('food', 'groceries', 'transport', 'stay', 'sightseeing', 'entertainment', 'shopping', 'other') then
    raise exception 'invalid_category' using errcode = '22023';
  end if;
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
    insert into public.expense (id, trip_id, payer_member, description, currency, amount, split, category)
      values (p_expense, p_trip, p_payer, btrim(p_description), p_currency, p_amount, p_split, p_category);
    v_version := 1;
  else
    if not found then raise exception 'not_available' using errcode = 'P0002'; end if;
    if v_existing.version <> p_version then return null; end if;
    update public.expense set payer_member = p_payer, description = btrim(p_description), currency = p_currency,
      amount = p_amount, split = p_split, category = p_category, updated_at = now() where id = p_expense returning version into v_version;
    delete from public.expense_share where expense_id = p_expense;
  end if;
  insert into public.expense_share (expense_id, trip_id, member_id, share)
    select p_expense, p_trip, x.member, x.share from jsonb_to_recordset(p_shares) as x(member uuid, share bigint);
  return v_version;
end $$;

-- Older app copies: keep the expense's current category, or `other` for a new one.
create or replace function public.save_expense(p_trip uuid, p_expense uuid, p_version integer, p_description text, p_currency text,
  p_amount bigint, p_payer uuid, p_split text, p_shares jsonb) returns integer
language sql security definer set search_path = '' as $$
  select public.save_expense(p_trip, p_expense, p_version, p_description, p_currency, p_amount, p_payer, p_split, p_shares,
    coalesce((select x.category from public.expense x where x.id = p_expense and x.trip_id = p_trip), 'other'))
$$;

create or replace function public.expenses_json(p_trip uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'description', x.description, 'category', x.category, 'currency', x.currency,
    'amount', x.amount, 'payerId', x.payer_member, 'split', x.split, 'version', x.version, 'createdAt', x.created_at,
    'shares', (select coalesce(jsonb_agg(jsonb_build_object('memberId', s.member_id, 'share', s.share) order by m.joined_at, m.id), '[]'::jsonb)
      from public.expense_share s join public.trip_member m on m.id = s.member_id where s.expense_id = x.id))
    order by x.created_at, x.id), '[]'::jsonb)
  from public.expense x where x.trip_id = p_trip
$$;

revoke execute on function public.save_expense(uuid, uuid, integer, text, text, bigint, uuid, text, jsonb, text) from public, anon;
grant execute on function public.save_expense(uuid, uuid, integer, text, text, bigint, uuid, text, jsonb, text) to authenticated;
