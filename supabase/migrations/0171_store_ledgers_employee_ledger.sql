-- ============================================================================
-- 0171 — Store-wise books + Employee ledger.
--
--  1. Every Cash & Bank row carries the STORE it belongs to (account_entries.store_id). Automatic postings take the
--     store of their source (invoice / expense / refund), then the poster's own store. Transfers and add / reduce
--     money take the store chosen on the form.
--  2. account_entries is readable by a user with multi-store access (or the company owner) in full, and by everyone
--     else only for the stores they may work in. The Daily Ledger therefore shows each person only their stores.
--  3. employee_ledger_entries: one ledger per employee (salary due, salary paid, advances, loans, repayments).
--     Money moves through employee_ledger_post(), which writes the employee row and the Cash & Bank row in ONE
--     transaction, so the two can never disagree.
--  Additive + idempotent. No new permission key: view = view_financial_reports | manage_payments | manage_users,
--  manage = manage_payments (CAP.employeeLedger in capabilities.ts lists the same arrays as el_key_ok()).
-- ============================================================================

-- ── 1. Store column: composite FK (multi-company standard) ──────────────────
alter table public.account_entries drop constraint if exists account_entries_store_id_fkey;
do $$ begin
  alter table public.account_entries add constraint account_entries_store_fk
    foreign key (organization_id, store_id) references public.branches(organization_id, id) on delete set null (store_id);
exception when duplicate_object then null; end $$;

-- Backfill: the store of the source record, then the company's only store.
update public.account_entries e set store_id = i.branch_id
  from public.invoices i
 where e.store_id is null and e.ref_type = 'invoice' and i.organization_id = e.organization_id and i.id = e.ref_id and i.branch_id is not null;
update public.account_entries e set store_id = x.branch_id
  from public.expenses x
 where e.store_id is null and e.ref_type = 'expense' and x.organization_id = e.organization_id and x.id = e.ref_id and x.branch_id is not null;
update public.account_entries e set store_id = r.branch_id
  from public.invoice_refunds r
 where e.store_id is null and e.ref_type = 'refund' and r.organization_id = e.organization_id and r.refund_no = e.ref_id and r.branch_id is not null;
update public.account_entries e set store_id = (select b.id from public.branches b where b.organization_id = e.organization_id)
 where e.store_id is null and (select count(*) from public.branches b where b.organization_id = e.organization_id) = 1;

-- ── 2. Helpers ──────────────────────────────────────────────────────────────
-- A store the caller may book against: one of their company's stores, and one they may work in.
create or replace function public.cb_store_ok(p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_store is not null
     and exists (select 1 from public.branches b where b.id = p_store and b.organization_id = public.auth_org_id())
     and (public.auth_can_cross_branch() or p_store = any(public.auth_store_ids()));
$$;
revoke all on function public.cb_store_ok(uuid) from public, anon;
grant execute on function public.cb_store_ok(uuid) to authenticated;

create or replace function public.el_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case p_key
    when 'view'   then public.auth_has_any(array['view_financial_reports','manage_payments','manage_users'])
    when 'manage' then public.auth_has_any(array['manage_payments'])
    else false end, false);
$$;
revoke all on function public.el_key_ok(text) from public, anon;
grant execute on function public.el_key_ok(text) to authenticated;

-- ── 3. Cash & Bank rows are store-scoped ────────────────────────────────────
drop policy if exists account_entries_sel on public.account_entries;
create policy account_entries_sel on public.account_entries for select
  using (public.auth_member_of_org(organization_id) and public.cb_key_ok('view')
         and (public.auth_can_cross_branch() or store_id = any(public.auth_store_ids())));
create index if not exists account_entries_store_idx on public.account_entries(organization_id, store_id, entry_date desc);

-- ── 4. Automatic posting keeps the store ────────────────────────────────────
create or replace function public.cash_bank_post(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_kind text := p ->> 'kind'; v_dir text := p ->> 'direction'; v_amt numeric := (p ->> 'amount')::numeric;
  v_mode text := lower(coalesce(nullif(p ->> 'mode', ''), ''));
  v_acc text := nullif(p ->> 'account_id', ''); v_key text := nullif(p ->> 'source_key', '');
  v_rt text := nullif(p ->> 'ref_type', ''); v_rid text := nullif(p ->> 'ref_id', '');
  v_store uuid := nullif(p ->> 'store_id', '')::uuid;
  v_name text; v_row public.account_entries; v_id text;
begin
  if v_org is null or not public.cb_key_ok('post') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  if v_kind not in ('payment_in','payment_out','expense','refund') then raise exception 'cash_bank_bad_kind' using errcode = '22023'; end if;
  if v_dir not in ('in','out') then raise exception 'cash_bank_bad_direction' using errcode = '22023'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'cash_bank_bad_amount' using errcode = '22023'; end if;
  if v_key is not null then
    select * into v_row from public.account_entries where organization_id = v_org and source_key = v_key;
    if found then return to_jsonb(v_row); end if;
  end if;
  if v_acc is null and v_mode = 'cash' then v_acc := public.cash_bank_ensure_cash(); end if;
  if v_acc is not null and not exists (select 1 from public.finance_accounts where id = v_acc and organization_id = v_org and active) then
    raise exception 'cash_bank_account_invalid' using errcode = '22023';
  end if;
  -- Store: an explicit, allowed store; else the source record's store; else the poster's own store.
  if v_store is not null and not public.cb_store_ok(v_store) then v_store := null; end if;
  if v_store is null and v_rt = 'invoice' and v_rid is not null then
    select branch_id into v_store from public.invoices where organization_id = v_org and id = v_rid;
  elsif v_store is null and v_rt = 'expense' and v_rid is not null then
    select branch_id into v_store from public.expenses where organization_id = v_org and id = v_rid;
  elsif v_store is null and v_rt = 'refund' and v_rid is not null then
    select branch_id into v_store from public.invoice_refunds where organization_id = v_org and refund_no = v_rid limit 1;
  end if;
  if v_store is null then v_store := public.auth_branch_id(); end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  v_id := public.cb_next_id(v_org);
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, mode, party, ref_type, ref_id, ref_label, source_key, remarks, store_id, category, created_by_name)
  values (v_id, v_org, v_acc, coalesce(nullif(p ->> 'date', '')::date, current_date), v_kind, v_dir, v_amt, nullif(p ->> 'mode', ''), nullif(p ->> 'party', ''),
          v_rt, v_rid, nullif(p ->> 'ref_label', ''), v_key, nullif(p ->> 'remarks', ''), v_store, nullif(btrim(coalesce(p ->> 'category', '')), ''), v_name)
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.cash_bank_post(jsonb) from public, anon;
grant execute on function public.cash_bank_post(jsonb) to authenticated;

-- Transfer: both legs belong to one store (the one on the form, else the poster's own).
create or replace function public.cash_bank_transfer(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_from text := p ->> 'from_id'; v_to text := p ->> 'to_id'; v_amt numeric := (p ->> 'amount')::numeric;
  v_date date := coalesce(nullif(p ->> 'date', '')::date, current_date);
  v_rem text := nullif(btrim(coalesce(p ->> 'remarks', '')), '');
  v_store uuid := nullif(p ->> 'store_id', '')::uuid;
  v_fn text; v_tn text; v_name text; v_out text; v_in text;
begin
  if v_org is null or not public.cb_key_ok('manage') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'cash_bank_bad_amount' using errcode = '22023'; end if;
  if v_from is null or v_to is null or v_from = v_to then raise exception 'cash_bank_same_account' using errcode = '22023'; end if;
  select name into v_fn from public.finance_accounts where id = v_from and organization_id = v_org and active;
  select name into v_tn from public.finance_accounts where id = v_to   and organization_id = v_org and active;
  if v_fn is null or v_tn is null then raise exception 'cash_bank_account_invalid' using errcode = '22023'; end if;
  if v_store is not null and not public.cb_store_ok(v_store) then raise exception 'cash_bank_store_invalid' using errcode = '22023'; end if;
  if v_store is null then v_store := public.auth_branch_id(); end if;
  if public.cash_bank_balance(v_from) < v_amt - 0.005 then raise exception 'cash_bank_insufficient: only % available', round(public.cash_bank_balance(v_from), 2) using errcode = '22023'; end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  v_out := public.cb_next_id(v_org);
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, party, remarks, transfer_group, store_id, created_by_name)
    values (v_out, v_org, v_from, v_date, 'transfer_out', 'out', v_amt, v_tn, v_rem, v_out, v_store, v_name);
  v_in := public.cb_next_id(v_org);
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, party, remarks, transfer_group, store_id, created_by_name)
    values (v_in, v_org, v_to, v_date, 'transfer_in', 'in', v_amt, v_fn, v_rem, v_out, v_store, v_name);
  return jsonb_build_object('group', v_out, 'out_id', v_out, 'in_id', v_in);
end;
$$;
revoke all on function public.cash_bank_transfer(jsonb) from public, anon;
grant execute on function public.cash_bank_transfer(jsonb) to authenticated;

-- Add / reduce money: the poster's own store when none is chosen.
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
  if v_store is not null and not public.cb_store_ok(v_store) then raise exception 'cash_bank_store_invalid' using errcode = '22023'; end if;
  if v_store is null then v_store := public.auth_branch_id(); end if;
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

-- ── 5. Employee ledger ──────────────────────────────────────────────────────
--  Balance = debits − credits. DEBIT = money the company paid out to / is owed by the employee
--  (salary paid, advance, loan); CREDIT = what the company owes the employee (salary due) or what the employee
--  paid back (repayment). A debit balance is money to recover from the employee, a credit balance is salary to pay.
create table if not exists public.employee_ledger_entries (
  id               text not null,                                   -- EL-00001
  organization_id  uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  staff_id         uuid not null,
  entry_date       date not null default current_date,
  kind             text not null check (kind in ('salary_due','salary_paid','advance','loan','repayment','adjustment')),
  direction        text not null check (direction in ('dr','cr')),
  amount           numeric not null check (amount > 0),
  period           text,                                            -- YYYY-MM for salary rows
  mode             text,
  account_id       text,                                            -- the Cash & Bank account money moved through
  account_entry_id text,                                            -- the Cash & Bank row it created
  store_id         uuid,
  remarks          text,
  status           text not null default 'posted' check (status in ('posted','void')),
  void_reason      text,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  primary key (organization_id, id),
  foreign key (organization_id, staff_id) references public.staff(organization_id, id) on delete cascade,
  foreign key (organization_id, account_id) references public.finance_accounts(organization_id, id) on delete restrict,
  foreign key (organization_id, store_id) references public.branches(organization_id, id) on delete set null (store_id)
);
create unique index if not exists employee_ledger_salary_due_uq on public.employee_ledger_entries(organization_id, staff_id, period) where kind = 'salary_due' and status = 'posted';
create index if not exists employee_ledger_staff_idx on public.employee_ledger_entries(organization_id, staff_id, entry_date desc);
create index if not exists employee_ledger_store_idx on public.employee_ledger_entries(organization_id, store_id, entry_date desc);
alter table public.employee_ledger_entries enable row level security;
drop policy if exists employee_ledger_sel on public.employee_ledger_entries;
create policy employee_ledger_sel on public.employee_ledger_entries for select
  using (public.auth_member_of_org(organization_id) and public.el_key_ok('view')
         and (public.auth_can_cross_branch() or store_id = any(public.auth_store_ids())));
-- written only by the RPCs below.
drop trigger if exists a0_company_access_guard on public.employee_ledger_entries;
create trigger a0_company_access_guard before insert or update or delete on public.employee_ledger_entries
  for each row execute function public.tenant_write_guard();

create or replace function public.el_next_id(p_org uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('el:' || p_org::text));
  select coalesce(max(substring(id from 4)::int), 0) + 1 into v_n from public.employee_ledger_entries where organization_id = p_org and id ~ '^EL-[0-9]+$';
  return 'EL-' || lpad(v_n::text, 5, '0');
end;
$$;
revoke all on function public.el_next_id(uuid) from public, anon, authenticated;

create or replace function public.employee_ledger_post(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_staff uuid := nullif(p ->> 'staff_id', '')::uuid;
  v_kind text := p ->> 'kind'; v_amt numeric := (p ->> 'amount')::numeric;
  v_date date := coalesce(nullif(p ->> 'date', '')::date, current_date);
  v_period text := nullif(btrim(coalesce(p ->> 'period', '')), '');
  v_mode text := lower(coalesce(nullif(p ->> 'mode', ''), 'cash'));
  v_acc text := nullif(p ->> 'account_id', '');
  v_store uuid := nullif(p ->> 'store_id', '')::uuid;
  v_dir text; v_cash text; v_cat text;
  v_sname text; v_sbranch uuid; v_actor text; v_id text; v_cb text; v_row public.employee_ledger_entries;
begin
  if v_org is null or not public.el_key_ok('manage') then raise exception 'employee_ledger_forbidden' using errcode = '42501'; end if;
  if v_kind not in ('salary_due','salary_paid','advance','loan','repayment','adjustment') then raise exception 'employee_ledger_bad_kind' using errcode = '22023'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'employee_ledger_bad_amount' using errcode = '22023'; end if;
  select name, branch_id into v_sname, v_sbranch from public.staff where id = v_staff and organization_id = v_org;
  if v_sname is null then raise exception 'employee_ledger_staff_invalid' using errcode = '22023'; end if;
  v_dir := case v_kind when 'salary_due' then 'cr' when 'repayment' then 'cr' when 'adjustment' then coalesce(nullif(p ->> 'direction', ''), 'dr') else 'dr' end;
  if v_dir not in ('dr','cr') then raise exception 'employee_ledger_bad_kind' using errcode = '22023'; end if;
  v_cash := case when v_kind in ('salary_paid','advance','loan') then 'out' when v_kind = 'repayment' then 'in' else null end;
  if v_kind = 'salary_due' then
    if v_period is null or v_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'employee_ledger_period_required' using errcode = '22023'; end if;
    if exists (select 1 from public.employee_ledger_entries where organization_id = v_org and staff_id = v_staff and period = v_period and kind = 'salary_due' and status = 'posted') then
      raise exception 'employee_ledger_salary_exists' using errcode = '23505';
    end if;
  end if;
  -- store: the form's store (if allowed), else the employee's home store
  if v_store is not null and not public.cb_store_ok(v_store) then raise exception 'cash_bank_store_invalid' using errcode = '22023'; end if;
  if v_store is null then v_store := coalesce(v_sbranch, public.auth_branch_id()); end if;
  select name into v_actor from public.staff where id = public.auth_staff_id();
  v_id := public.el_next_id(v_org);
  if v_cash is not null then
    if v_mode = 'cash' and v_acc is null then v_acc := public.cash_bank_ensure_cash(); end if;
    if v_acc is null or not exists (select 1 from public.finance_accounts where id = v_acc and organization_id = v_org and active) then raise exception 'cash_bank_account_invalid' using errcode = '22023'; end if;
    if v_cash = 'out' and public.cash_bank_balance(v_acc) < v_amt - 0.005 then raise exception 'cash_bank_insufficient: only % available', round(public.cash_bank_balance(v_acc), 2) using errcode = '22023'; end if;
    v_cat := case v_kind when 'salary_paid' then 'Salary' when 'advance' then 'Salary advance' when 'loan' then 'Staff loan' else 'Loan / advance repayment' end;
    v_cb := public.cb_next_id(v_org);
    insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, mode, party, ref_type, ref_id, ref_label, source_key, remarks, store_id, category, created_by_name)
    values (v_cb, v_org, v_acc, v_date, case when v_cash = 'out' then 'payment_out' else 'payment_in' end, v_cash, v_amt, v_mode, v_sname, 'employee', v_staff::text, v_id,
            'el:' || v_id, nullif(btrim(coalesce(p ->> 'remarks', '')), ''), v_store, v_cat, v_actor);
  else
    v_acc := null;
  end if;
  insert into public.employee_ledger_entries (id, organization_id, staff_id, entry_date, kind, direction, amount, period, mode, account_id, account_entry_id, store_id, remarks, created_by_name)
  values (v_id, v_org, v_staff, v_date, v_kind, v_dir, v_amt, v_period, case when v_cash is not null then v_mode end, v_acc, v_cb, v_store, nullif(btrim(coalesce(p ->> 'remarks', '')), ''), v_actor)
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.employee_ledger_post(jsonb) from public, anon;
grant execute on function public.employee_ledger_post(jsonb) to authenticated;

create or replace function public.employee_ledger_void(p_id text, p_reason text)
returns int language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); e public.employee_ledger_entries;
begin
  if v_org is null or not public.el_key_ok('manage') then raise exception 'employee_ledger_forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'employee_ledger_reason_required' using errcode = '22023'; end if;
  select * into e from public.employee_ledger_entries where organization_id = v_org and id = p_id for update;
  if not found or e.status = 'void' then raise exception 'employee_ledger_not_found' using errcode = 'P0002'; end if;
  update public.employee_ledger_entries set status = 'void', void_reason = btrim(p_reason) where organization_id = v_org and id = p_id;
  if e.account_entry_id is not null then
    update public.account_entries set status = 'void', void_reason = 'Employee ledger entry voided: ' || btrim(p_reason)
     where organization_id = v_org and id = e.account_entry_id and status = 'posted';
  end if;
  return 1;
end;
$$;
revoke all on function public.employee_ledger_void(text, text) from public, anon;
grant execute on function public.employee_ledger_void(text, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin execute 'alter publication supabase_realtime add table public.employee_ledger_entries';
    exception when duplicate_object then null; end;
  end if;
end $$;
