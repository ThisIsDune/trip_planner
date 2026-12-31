-- New trips start in euros (model.js DEFAULT_CURRENCY). The trip editor no longer asks for a currency;
-- each expense still carries its own. Existing trips keep their currency.

alter table public.trip alter column currency set default 'EUR';

-- Same signature as 20261229120000, so the existing grant carries over. Only the two 'USD' fallbacks change.
create or replace function public.create_trip(p_request_id uuid, p_title text, p_destination text, p_start date, p_end date, p_currency text default 'EUR')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  insert into public.trip (title, destination, start_date, end_date, currency, created_by, request_id)
  values (btrim(p_title), coalesce(btrim(p_destination), ''), p_start, p_end, coalesce(p_currency, 'EUR'), v_user, p_request_id)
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
