-- ============================================================================
-- 0168 — Cash & Bank (Accounts & Finance).
--
--  One place that answers "how much money do we hold, and where?".
--  An ACCOUNT is a row of finance_accounts (0141): the single "Cash in hand" box, plus bank / UPI / card
--  accounts. Money moves through them in four ways:
--    • customer payments in      (invoice payments)           → account_entries   kind payment_in
--    • our own payments out      (expenses, refunds to customers) → account_entries kind expense / refund / payment_out
--    • supplier payments/refunds (Payables, 0139/0141)        → already carry account_id, NOT copied here
--    • manual moves              (transfer between accounts, add / reduce money) → account_entries
--  Balance = opening balance + entries in − entries out − supplier payments + supplier refunds (void rows ignored).
--  Entries with no account are "Unlinked transactions": they show in Total Balance and can be moved to an
--  account with cash_bank_move_all().
--
--  Adds bank details to finance_accounts, the account_entries table and RPCs. Additive + idempotent.
--  No new permission key: view = view_financial_reports | manage_payments, manage = manage_payments
--  (CAP.cashBank in capabilities.ts lists the same arrays as cb_key_ok() below).
-- ============================================================================
-- ── 1. Account details ──────────────────────────────────────────────────────
alter table public.finance_accounts
  add column if not exists holder_name     text,
  add column if not exists account_number  text,
  add column if not exists ifsc            text,
  add column if not exists bank_name       text,
  add column if not exists branch_name     text,
  add column if not exists upi_id          text,
  add column if not exists opening_date    date,
  add column if not exists is_cash_in_hand boolean not null default false;
create unique index if not exists finance_accounts_cash_in_hand_uq on public.finance_accounts(organization_id) where is_cash_in_hand;
-- Every company has exactly one "Cash in hand" box.
insert into public.finance_accounts (id, organization_id, name, kind, opening_balance, active, is_cash_in_hand)
select 'FA-CASH', o.id, 'Cash in hand', 'cash', 0, true, true from public.organizations o
on conflict do nothing;
-- ── 2. Permission helper ────────────────────────────────────────────────────
create or replace function public.cb_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case p_key
    when 'view'   then public.auth_has_any(array['view_financial_reports','manage_payments'])
    when 'manage' then public.auth_has_any(array['manage_payments'])
    -- anyone who records money in the course of their job (invoice payments, expenses, refunds)
    when 'post'   then public.auth_has_any(array['manage_payments','manage_invoices','manage_sales','manage_tickets','create_expense','edit_expense','delete_expense'])
    else false end, false);
$$;
revoke all on function public.cb_key_ok(text) from public, anon;
grant execute on function public.cb_key_ok(text) to authenticated;
-- ── 3. Entries ──────────────────────────────────────────────────────────────
create table if not exists public.account_entries (
  id              text not null,                                      -- CB-00001
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  account_id      text,                                               -- null = Unlinked transactions
  entry_date      date not null default current_date,
  kind            text not null check (kind in ('payment_in','payment_out','expense','refund','transfer_in','transfer_out','adjust_add','adjust_reduce')),
  direction       text not null check (direction in ('in','out')),
  amount          numeric not null check (amount > 0),
  mode            text,                                               -- cash / upi / bank_transfer / card / cheque …
  party           text,                                               -- customer, supplier, other account …
  ref_type        text,                                               -- invoice | expense | refund
  ref_id          text,                                               -- id of the source record
  ref_label       text,                                               -- the number people see (INV-0012, EXP-20260101-001)
  source_key      text,                                               -- idempotency key for auto-posted rows
  remarks         text,
  transfer_group  text,
  status          text not null default 'posted' check (status in ('posted','void')),
  void_reason     text,
  created_by_name text,
  created_at      timestamptz not null default now(),
  primary key (organization_id, id),
  foreign key (organization_id, account_id) references public.finance_accounts(organization_id, id) on delete restrict
);
create unique index if not exists account_entries_source_uq on public.account_entries(organization_id, source_key) where source_key is not null;
create index if not exists account_entries_account_idx on public.account_entries(organization_id, account_id, entry_date desc);
create index if not exists account_entries_ref_idx on public.account_entries(organization_id, ref_type, ref_id);
alter table public.account_entries enable row level security;
drop policy if exists account_entries_sel on public.account_entries;
create policy account_entries_sel on public.account_entries for select using (public.auth_member_of_org(organization_id) and public.cb_key_ok('view'));
-- written only by the RPCs below.
drop trigger if exists a0_company_access_guard on public.account_entries;
create trigger a0_company_access_guard before insert or update or delete on public.account_entries
  for each row execute function public.tenant_write_guard();
-- ── 4. Helpers ──────────────────────────────────────────────────────────────
create or replace function public.cb_next_id(p_org uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('cb:' || p_org::text));
  select coalesce(max(substring(id from 4)::int), 0) + 1 into v_n from public.account_entries where organization_id = p_org and id ~ '^CB-[0-9]+$';
  return 'CB-' || lpad(v_n::text, 5, '0');
end;
$$;
revoke all on function public.cb_next_id(uuid) from public, anon, authenticated;
-- The company's "Cash in hand" account (created if a company somehow has none).
create or replace function public.cash_bank_ensure_cash()
returns text language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_id text;
begin
  if v_org is null or not (public.cb_key_ok('post') or public.cb_key_ok('view')) then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  select id into v_id from public.finance_accounts where organization_id = v_org and is_cash_in_hand;
  if v_id is null then
    insert into public.finance_accounts (id, organization_id, name, kind, opening_balance, active, is_cash_in_hand)
    values ('FA-CASH', v_org, 'Cash in hand', 'cash', 0, true, true) on conflict do nothing;
    select id into v_id from public.finance_accounts where organization_id = v_org and is_cash_in_hand;
  end if;
  return v_id;
end;
$$;
revoke all on function public.cash_bank_ensure_cash() from public, anon;
grant execute on function public.cash_bank_ensure_cash() to authenticated;
-- Money in an account right now (the one formula; the app computes the same thing).
create or replace function public.cash_bank_balance(p_account text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select opening_balance from public.finance_accounts where id = p_account and organization_id = public.auth_org_id()), 0)
    + coalesce((select sum(case when direction = 'in' then amount else -amount end) from public.account_entries
                 where organization_id = public.auth_org_id() and account_id = p_account and status = 'posted'), 0)
    - coalesce((select sum(amount) from public.supplier_payments where organization_id = public.auth_org_id() and account_id = p_account and status = 'posted'), 0)
    + coalesce((select sum(amount) from public.supplier_refunds  where organization_id = public.auth_org_id() and account_id = p_account and status = 'posted'), 0);
$$;
revoke all on function public.cash_bank_balance(text) from public, anon;
grant execute on function public.cash_bank_balance(text) to authenticated;
-- ── 5. Automatic posting (invoice payments, expenses, refunds) ──────────────
-- Idempotent on source_key. Cash with no account named goes to "Cash in hand"; any other mode with no
-- account lands in Unlinked transactions until someone moves it.
create or replace function public.cash_bank_post(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_kind text := p ->> 'kind'; v_dir text := p ->> 'direction'; v_amt numeric := (p ->> 'amount')::numeric;
  v_mode text := lower(coalesce(nullif(p ->> 'mode', ''), ''));
  v_acc text := nullif(p ->> 'account_id', ''); v_key text := nullif(p ->> 'source_key', '');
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
  select name into v_name from public.staff where id = public.auth_staff_id();
  v_id := public.cb_next_id(v_org);
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, mode, party, ref_type, ref_id, ref_label, source_key, remarks, created_by_name)
  values (v_id, v_org, v_acc, coalesce(nullif(p ->> 'date', '')::date, current_date), v_kind, v_dir, v_amt, nullif(p ->> 'mode', ''), nullif(p ->> 'party', ''),
          nullif(p ->> 'ref_type', ''), nullif(p ->> 'ref_id', ''), nullif(p ->> 'ref_label', ''), v_key, nullif(p ->> 'remarks', ''), v_name)
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.cash_bank_post(jsonb) from public, anon;
grant execute on function public.cash_bank_post(jsonb) to authenticated;
-- A cancelled expense / reversed payment takes its row out of the books again.
create or replace function public.cash_bank_void_source(p_ref_type text, p_ref_id text, p_reason text)
returns int language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_n int;
begin
  if v_org is null or not public.cb_key_ok('post') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  update public.account_entries set status = 'void', void_reason = coalesce(nullif(btrim(p_reason), ''), 'Source record changed')
   where organization_id = v_org and ref_type = p_ref_type and ref_id = p_ref_id and status = 'posted';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.cash_bank_void_source(text, text, text) from public, anon;
grant execute on function public.cash_bank_void_source(text, text, text) to authenticated;
-- ── 6. Transfer between two accounts (both legs or neither) ─────────────────
create or replace function public.cash_bank_transfer(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_from text := p ->> 'from_id'; v_to text := p ->> 'to_id'; v_amt numeric := (p ->> 'amount')::numeric;
  v_date date := coalesce(nullif(p ->> 'date', '')::date, current_date);
  v_rem text := nullif(btrim(coalesce(p ->> 'remarks', '')), '');
  v_fn text; v_tn text; v_name text; v_out text; v_in text; v_grp text;
begin
  if v_org is null or not public.cb_key_ok('manage') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'cash_bank_bad_amount' using errcode = '22023'; end if;
  if v_from is null or v_to is null or v_from = v_to then raise exception 'cash_bank_same_account' using errcode = '22023'; end if;
  select name into v_fn from public.finance_accounts where id = v_from and organization_id = v_org and active;
  select name into v_tn from public.finance_accounts where id = v_to   and organization_id = v_org and active;
  if v_fn is null or v_tn is null then raise exception 'cash_bank_account_invalid' using errcode = '22023'; end if;
  if public.cash_bank_balance(v_from) < v_amt - 0.005 then raise exception 'cash_bank_insufficient: only % available', round(public.cash_bank_balance(v_from), 2) using errcode = '22023'; end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  v_out := public.cb_next_id(v_org);
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, party, remarks, transfer_group, created_by_name)
    values (v_out, v_org, v_from, v_date, 'transfer_out', 'out', v_amt, v_tn, v_rem, v_out, v_name);
  v_in := public.cb_next_id(v_org);
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, party, remarks, transfer_group, created_by_name)
    values (v_in, v_org, v_to, v_date, 'transfer_in', 'in', v_amt, v_fn, v_rem, v_out, v_name);
  return jsonb_build_object('group', v_out, 'out_id', v_out, 'in_id', v_in);
end;
$$;
revoke all on function public.cash_bank_transfer(jsonb) from public, anon;
grant execute on function public.cash_bank_transfer(jsonb) to authenticated;
-- ── 7. Add / reduce money (a correction with a note) ────────────────────────
create or replace function public.cash_bank_adjust(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_acc text := p ->> 'account_id'; v_amt numeric := (p ->> 'amount')::numeric; v_op text := p ->> 'op';
  v_date date := coalesce(nullif(p ->> 'date', '')::date, current_date);
  v_name text; v_row public.account_entries;
begin
  if v_org is null or not public.cb_key_ok('manage') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'cash_bank_bad_amount' using errcode = '22023'; end if;
  if v_op not in ('add','reduce') then raise exception 'cash_bank_bad_kind' using errcode = '22023'; end if;
  if v_acc is null or not exists (select 1 from public.finance_accounts where id = v_acc and organization_id = v_org and active) then raise exception 'cash_bank_account_invalid' using errcode = '22023'; end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  insert into public.account_entries (id, organization_id, account_id, entry_date, kind, direction, amount, remarks, created_by_name)
    values (public.cb_next_id(v_org), v_org, v_acc, v_date, case when v_op = 'add' then 'adjust_add' else 'adjust_reduce' end, case when v_op = 'add' then 'in' else 'out' end,
            v_amt, nullif(btrim(coalesce(p ->> 'remarks', '')), ''), v_name)
    returning * into v_row;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.cash_bank_adjust(jsonb) from public, anon;
grant execute on function public.cash_bank_adjust(jsonb) to authenticated;
-- ── 8. Void a manual row (a transfer is voided on both legs) ────────────────
create or replace function public.cash_bank_void(p_id text, p_reason text)
returns int language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); e public.account_entries; v_n int;
begin
  if v_org is null or not public.cb_key_ok('manage') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'cash_bank_reason_required' using errcode = '22023'; end if;
  select * into e from public.account_entries where id = p_id and organization_id = v_org for update;
  if not found or e.status = 'void' then raise exception 'cash_bank_not_found' using errcode = 'P0002'; end if;
  if e.kind not in ('adjust_add','adjust_reduce','transfer_in','transfer_out') then raise exception 'cash_bank_not_manual' using errcode = '22023'; end if;
  update public.account_entries set status = 'void', void_reason = btrim(p_reason)
   where organization_id = v_org and status = 'posted' and (id = e.id or (e.transfer_group is not null and transfer_group = e.transfer_group));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.cash_bank_void(text, text) from public, anon;
grant execute on function public.cash_bank_void(text, text) to authenticated;
-- ── 9. Move every transaction of one account (or Unlinked) to another ───────
create or replace function public.cash_bank_move_all(p_from text, p_to text)
returns int language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_from text := nullif(p_from, ''); v_n int := 0; v_k int;
begin
  if v_org is null or not public.cb_key_ok('manage') then raise exception 'cash_bank_forbidden' using errcode = '42501'; end if;
  if p_to is null or p_to = '' or coalesce(v_from, '') = p_to then raise exception 'cash_bank_same_account' using errcode = '22023'; end if;
  if not exists (select 1 from public.finance_accounts where id = p_to and organization_id = v_org and active) then raise exception 'cash_bank_account_invalid' using errcode = '22023'; end if;
  update public.account_entries set account_id = p_to where organization_id = v_org and coalesce(account_id, '') = coalesce(v_from, '');
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  update public.supplier_payments set account_id = p_to where organization_id = v_org and coalesce(account_id, '') = coalesce(v_from, '');
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  update public.supplier_refunds set account_id = p_to where organization_id = v_org and coalesce(account_id, '') = coalesce(v_from, '');
  get diagnostics v_k = row_count; v_n := v_n + v_k;
  return v_n;
end;
$$;
revoke all on function public.cash_bank_move_all(text, text) from public, anon;
grant execute on function public.cash_bank_move_all(text, text) to authenticated;
-- ── 10. Realtime ────────────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin execute 'alter publication supabase_realtime add table public.account_entries';
    exception when duplicate_object then null; end;
  end if;
end $$;
