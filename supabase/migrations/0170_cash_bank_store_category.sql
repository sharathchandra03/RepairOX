-- ============================================================================
-- 0170 — Cash & Bank: store + voucher category on Add / reduce money.
--
--  account_entries.store_id  the store (branches row) the money belongs to. NULL = company-wide / not tied to a store
--                            (customer payments, expenses and transfers posted before this keep NULL).
--  account_entries.category  the voucher category chosen on Add / reduce money (Owner capital, Bank charges …).
--  cash_bank_adjust() now takes optional store_id + category. The store must be one of the caller's own stores.
--  Additive + idempotent.
-- ============================================================================
alter table public.account_entries
  add column if not exists store_id uuid references public.branches(id) on delete set null,
  add column if not exists category text;
create index if not exists account_entries_store_idx on public.account_entries(organization_id, store_id, entry_date desc);

create or replace function public.cash_bank_adjust(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_acc text := p ->> 'account_id'; v_amt numeric := (p ->> 'amount')::numeric; v_op text := p ->> 'op';
  v_date date := coalesce(nullif(p ->> 'date', '')::date, current_date);
  v_store uuid := nullif(p ->> 'store_id', '')::uuid;
  v_cat text := nullif(btrim(coalesce(p ->> 'category', '')), '');
  v_name text; v_row public.account_entries;
begin
  if v_org is null or not public.cb_key_ok('manage') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'cash_bank_bad_amount' using errcode = '22023'; end if;
  if v_op not in ('add','reduce') then raise exception 'cash_bank_bad_kind' using errcode = '22023'; end if;
  if v_acc is null or not exists (select 1 from public.finance_accounts where id = v_acc and organization_id = v_org and active) then raise exception 'cash_bank_account_invalid' using errcode = '22023'; end if;
  if v_store is not null and not (
       exists (select 1 from public.branches b where b.id = v_store and b.organization_id = v_org)
       and (public.auth_can_cross_branch() or public.is_admin() or v_store = any(public.auth_store_ids()))
     ) then
    raise exception 'cash_bank_store_invalid' using errcode = '22023';
  end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, remarks, store_id, category, created_by_name)
    values (public.cb_next_id(v_org), v_org, v_acc, v_date, case when v_op = 'add' then 'adjust_add' else 'adjust_reduce' end, case when v_op = 'add' then 'in' else 'out' end,
            v_amt, nullif(btrim(coalesce(p ->> 'remarks', '')), ''), v_store, v_cat, v_name)
    returning * into v_row;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.cash_bank_adjust(jsonb) from public, anon;
grant execute on function public.cash_bank_adjust(jsonb) to authenticated;
