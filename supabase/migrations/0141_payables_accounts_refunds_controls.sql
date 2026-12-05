-- ============================================================================
-- 0141 — Payables: real pay-from ACCOUNTS, supplier REFUNDS, and purchasing CONTROLS.
--
--  1. finance_accounts     Bank / cash / UPI / card accounts. A payment names the account it left from,
--                          so every account has a true balance: opening − payments + refunds received.
--  2. supplier_refunds     Cash the supplier pays BACK (a credit note settled in money, not offset).
--                          Append-only; mistakes are voided. A refund consumes a credit note's balance.
--  3. supplier_bills.settle_as   'offset' (use against an invoice) | 'refund' (supplier will pay it back).
--  4. PO approval          organization_settings.po_approval_limit. Above it a PO must be approved by a
--                          different person (owners may approve their own, flagged) before it can be sent.
--                          An approved / waiting PO cannot be edited, so the amount cannot change after approval.
--  5. Over-receipt guard   A GRN cannot be posted for more than the PO ordered, unless an approver gives a reason.
--
--  Additive + idempotent. Re-creates supplier_alloc_guard / payables_record_payment / payables_void_bill
--  from 0139 (same behaviour plus the new rules).
-- ============================================================================

-- ── 1. Accounts ─────────────────────────────────────────────────────────────
create table if not exists public.finance_accounts (
  id              text primary key,                                   -- FA-0001
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  name            text not null,
  kind            text not null check (kind in ('bank','cash','upi','card','other')),
  detail          text,                                               -- bank name / last 4 digits
  opening_balance numeric not null default 0,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists finance_accounts_name_uq on public.finance_accounts(organization_id, lower(name));
alter table public.finance_accounts enable row level security;
drop policy if exists finance_accounts_sel on public.finance_accounts;
create policy finance_accounts_sel on public.finance_accounts for select using (public.auth_member_of_org(organization_id) and public.pay_key_ok('view'));
drop policy if exists finance_accounts_ins on public.finance_accounts;
create policy finance_accounts_ins on public.finance_accounts for insert with check (public.auth_member_of_org(organization_id) and public.pay_key_ok('pay'));
drop policy if exists finance_accounts_upd on public.finance_accounts;
create policy finance_accounts_upd on public.finance_accounts for update using (public.auth_member_of_org(organization_id) and public.pay_key_ok('pay'))
  with check (public.auth_member_of_org(organization_id));
-- (no delete: an account that has history is deactivated)

alter table public.supplier_payments add column if not exists account_id text references public.finance_accounts(id) on delete restrict;
create index if not exists supplier_payments_account_idx on public.supplier_payments(account_id);

-- ── 2. Credit notes can be refunded in cash ─────────────────────────────────
alter table public.supplier_bills add column if not exists settle_as text not null default 'offset' check (settle_as in ('offset','refund'));

create table if not exists public.supplier_refunds (
  id              text primary key,                                   -- SR-0001
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  branch_id       uuid default public.auth_branch_id() references public.branches(id) on delete set null,
  vendor_name     text not null,
  credit_note_id  text not null references public.supplier_bills(id) on delete restrict,
  amount          numeric not null check (amount > 0),
  mode            text not null check (mode in ('cash','upi','bank_transfer','cheque','card','other')),
  account_id      text references public.finance_accounts(id) on delete restrict,
  reference       text,
  received_at     timestamptz not null default now(),
  note            text,
  status          text not null default 'posted' check (status in ('posted','void')),
  void_reason     text,
  created_by_name text,
  created_at      timestamptz not null default now()
);
create index if not exists supplier_refunds_cn_idx on public.supplier_refunds(credit_note_id);
alter table public.supplier_refunds enable row level security;
drop policy if exists supplier_refunds_sel on public.supplier_refunds;
create policy supplier_refunds_sel on public.supplier_refunds for select using (public.auth_member_of_org(organization_id) and public.auth_branch_visible(branch_id) and public.pay_key_ok('view'));
-- written only by the RPCs below.

-- ── 3. Allocation guard: a credit note's balance also excludes refunds taken in cash ──
create or replace function public.supplier_alloc_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  b public.supplier_bills;
  v_src numeric; v_src_vendor text; v_src_void boolean;
  v_used_bill numeric; v_used_src numeric; v_refunded numeric := 0;
begin
  select * into b from public.supplier_bills where id = new.bill_id for update;
  if not found or b.organization_id <> new.organization_id then raise exception 'payables_bill_missing' using errcode = 'P0002'; end if;
  if b.kind <> 'invoice' or b.status = 'void' then raise exception 'payables_bill_not_payable' using errcode = '22023'; end if;
  if new.source_type = 'payment' then
    select amount, vendor_name, status = 'void' into v_src, v_src_vendor, v_src_void from public.supplier_payments where id = new.source_id and organization_id = new.organization_id for update;
  else
    select total, vendor_name, status = 'void' into v_src, v_src_vendor, v_src_void from public.supplier_bills where id = new.source_id and kind = 'credit_note' and organization_id = new.organization_id for update;
    select coalesce(sum(amount), 0) into v_refunded from public.supplier_refunds where credit_note_id = new.source_id and status = 'posted';
  end if;
  if v_src is null then raise exception 'payables_source_missing' using errcode = 'P0002'; end if;
  if v_src_void then raise exception 'payables_source_void' using errcode = '22023'; end if;
  if lower(btrim(v_src_vendor)) <> lower(btrim(b.vendor_name)) then raise exception 'payables_vendor_mismatch' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_used_bill from public.supplier_allocations where bill_id = new.bill_id;
  if v_used_bill + new.amount > b.total + 0.005 then raise exception 'payables_over_allocated_bill: only % outstanding', round(b.total - v_used_bill, 2) using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_used_src from public.supplier_allocations where source_type = new.source_type and source_id = new.source_id;
  if v_used_src + v_refunded + new.amount > v_src + 0.005 then raise exception 'payables_over_allocated_source: only % unallocated', round(v_src - v_used_src - v_refunded, 2) using errcode = '22023'; end if;
  return new;
end;
$$;

-- ── 4. Payment RPC now names the account it was paid from ───────────────────
create or replace function public.payables_record_payment(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_name text; v_alloc jsonb; v_sum numeric := 0; v_amt numeric := (p ->> 'amount')::numeric;
  v_acc text := nullif(p ->> 'account_id', '');
  row_ public.supplier_payments;
begin
  if not public.pay_key_ok('pay') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'payables_bad_amount' using errcode = '22023'; end if;
  if coalesce(btrim(p ->> 'vendor_name'), '') = '' then raise exception 'payables_vendor_required' using errcode = '22023'; end if;
  if v_acc is not null and not exists (select 1 from public.finance_accounts where id = v_acc and organization_id = v_org and active) then
    raise exception 'payables_account_invalid' using errcode = '22023';
  end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  insert into public.supplier_payments (id, organization_id, vendor_id, vendor_name, amount, mode, account, account_id, reference, paid_at, po_ref, proforma_id, note, created_by_name)
  values (p ->> 'id', v_org, nullif(p ->> 'vendor_id', ''), p ->> 'vendor_name', v_amt, coalesce(p ->> 'mode', 'bank_transfer'), nullif(p ->> 'account', ''), v_acc,
          nullif(p ->> 'reference', ''), coalesce(nullif(p ->> 'paid_at', '')::timestamptz, now()), nullif(p ->> 'po_ref', ''), nullif(p ->> 'proforma_id', ''), nullif(p ->> 'note', ''), v_name)
  returning * into row_;
  for v_alloc in select * from jsonb_array_elements(coalesce(p -> 'allocations', '[]'::jsonb)) loop
    v_sum := v_sum + (v_alloc ->> 'amount')::numeric;
    insert into public.supplier_allocations (organization_id, source_type, source_id, bill_id, amount, created_by_name)
      values (v_org, 'payment', row_.id, v_alloc ->> 'bill_id', (v_alloc ->> 'amount')::numeric, v_name);
  end loop;
  if v_sum > v_amt + 0.005 then raise exception 'payables_over_allocated_source' using errcode = '22023'; end if;
  return to_jsonb(row_);
end;
$$;
revoke all on function public.payables_record_payment(jsonb) from public;
grant execute on function public.payables_record_payment(jsonb) to authenticated;

-- ── 5. Refund received from a supplier ──────────────────────────────────────
create or replace function public.payables_record_refund(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_name text; v_amt numeric := (p ->> 'amount')::numeric; v_acc text := nullif(p ->> 'account_id', '');
  cn public.supplier_bills; v_used numeric; v_ref numeric; row_ public.supplier_refunds;
begin
  if not public.pay_key_ok('pay') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'payables_bad_amount' using errcode = '22023'; end if;
  select * into cn from public.supplier_bills where id = p ->> 'credit_note_id' and organization_id = v_org for update;
  if not found or cn.kind <> 'credit_note' or cn.status = 'void' then raise exception 'payables_source_missing' using errcode = 'P0002'; end if;
  if v_acc is not null and not exists (select 1 from public.finance_accounts where id = v_acc and organization_id = v_org and active) then
    raise exception 'payables_account_invalid' using errcode = '22023';
  end if;
  select coalesce(sum(amount), 0) into v_used from public.supplier_allocations where source_type = 'credit_note' and source_id = cn.id;
  select coalesce(sum(amount), 0) into v_ref from public.supplier_refunds where credit_note_id = cn.id and status = 'posted';
  if v_used + v_ref + v_amt > cn.total + 0.005 then raise exception 'payables_over_allocated_source: only % left', round(cn.total - v_used - v_ref, 2) using errcode = '22023'; end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  insert into public.supplier_refunds (id, organization_id, vendor_name, credit_note_id, amount, mode, account_id, reference, received_at, note, created_by_name)
  values (p ->> 'id', v_org, cn.vendor_name, cn.id, v_amt, coalesce(p ->> 'mode', 'bank_transfer'), v_acc, nullif(p ->> 'reference', ''),
          coalesce(nullif(p ->> 'received_at', '')::timestamptz, now()), nullif(p ->> 'note', ''), v_name)
  returning * into row_;
  return to_jsonb(row_);
end;
$$;
revoke all on function public.payables_record_refund(jsonb) from public;
grant execute on function public.payables_record_refund(jsonb) to authenticated;

create or replace function public.payables_void_refund(p_id text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pay_key_ok('void') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'payables_reason_required' using errcode = '22023'; end if;
  update public.supplier_refunds set status = 'void', void_reason = p_reason where id = p_id and organization_id = public.auth_org_id() and status = 'posted';
  if not found then raise exception 'payables_payment_not_found' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.payables_void_refund(text, text) from public;
grant execute on function public.payables_void_refund(text, text) to authenticated;

-- A bill (credit note) that has been refunded cannot be voided until the refund is voided.
create or replace function public.payables_void_bill(p_id text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pay_key_ok('void') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'payables_reason_required' using errcode = '22023'; end if;
  if exists (select 1 from public.supplier_allocations where bill_id = p_id or (source_type = 'credit_note' and source_id = p_id))
     or exists (select 1 from public.supplier_refunds where credit_note_id = p_id and status = 'posted') then
    raise exception 'payables_bill_has_payments' using errcode = '22023';
  end if;
  update public.supplier_bills set status = 'void', void_reason = p_reason, updated_at = now()
   where id = p_id and organization_id = public.auth_org_id() and status <> 'void';
  if not found then raise exception 'payables_bill_not_found' using errcode = 'P0002'; end if;
  update public.supplier_bills set status = 'open' where kind = 'proforma' and status = 'invoiced' and id = (select proforma_id from public.supplier_bills where id = p_id);
end;
$$;
revoke all on function public.payables_void_bill(text, text) from public;
grant execute on function public.payables_void_bill(text, text) to authenticated;

-- ── 6. Purchase order approval ──────────────────────────────────────────────
alter table public.organization_settings add column if not exists po_approval_limit numeric check (po_approval_limit is null or po_approval_limit > 0);

create or replace function public.po_total(d public.inventory_docs)
returns numeric language sql immutable as $$
  select coalesce(nullif(d.data ->> 'grandTotal', '')::numeric,
    (select coalesce(sum(coalesce((l ->> 'qty')::numeric, 0) * coalesce((l ->> 'unitCost')::numeric, 0)), 0) from jsonb_array_elements(d.lines) l));
$$;

create or replace function public.po_approval_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_limit numeric; v_me uuid := public.auth_staff_id(); v_name text;
  v_total numeric; v_can_approve boolean; v_owner boolean;
begin
  if auth.uid() is null or new.doc_type <> 'purchase_order' then return new; end if;
  v_total := public.po_total(new);
  select po_approval_limit into v_limit from public.organization_settings where organization_id = new.organization_id;
  -- A brand-new order (an upsert of an existing id is judged by the UPDATE trigger that follows).
  if tg_op = 'INSERT' then
    if exists (select 1 from public.inventory_docs where id = new.id) then return new; end if;
    if new.status not in ('draft', 'sent') then raise exception 'po_bad_transition: a new order starts as a draft' using errcode = '22023'; end if;
    if new.status = 'sent' and v_limit is not null and v_total > v_limit then
      raise exception 'po_needs_approval: orders above % need approval before they are sent', v_limit using errcode = '42501';
    end if;
    return new;
  end if;

  -- Once waiting for approval or approved, the amount and items are frozen.
  if old.status in ('pending_approval', 'approved') and new.status in ('pending_approval', 'approved', 'sent')
     and (public.po_total(old) <> v_total or old.lines is distinct from new.lines or old.party is distinct from new.party) then
    raise exception 'po_locked_after_approval: send it back to draft to change it' using errcode = '22023';
  end if;
  if new.status = old.status then return new; end if;

  v_can_approve := coalesce(public.auth_has_any(array['approve_inventory','manage_inventory']), false);
  -- auth_has_any() with a key nobody holds is true ONLY for owners / admins (same trick as migration 0127).
  v_owner := coalesce(public.auth_has_any(array['po_owner_override_never_granted']), false);
  select name into v_name from public.staff where id = v_me;

  if new.status = 'sent' and old.status = 'draft' and v_limit is not null and v_total > v_limit then
    raise exception 'po_needs_approval: orders above % need approval before they are sent', v_limit using errcode = '42501';
  end if;
  if new.status = 'sent' and old.status = 'pending_approval' then
    raise exception 'po_needs_approval: wait for approval' using errcode = '42501';
  end if;
  if new.status = 'pending_approval' and old.status not in ('draft') then
    raise exception 'po_bad_transition' using errcode = '22023';
  end if;
  if new.status = 'approved' then
    if old.status <> 'pending_approval' then raise exception 'po_bad_transition' using errcode = '22023'; end if;
    if not v_can_approve then raise exception 'po_forbidden: you cannot approve purchase orders' using errcode = '42501'; end if;
    if old.created_by is not distinct from v_me and not v_owner then
      raise exception 'po_self_approval_forbidden: another approver has to approve your order' using errcode = '42501';
    end if;
    new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object('approvedBy', v_name, 'approvedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
                || case when old.created_by is not distinct from v_me then jsonb_build_object('selfApproved', true) else '{}'::jsonb end;
  end if;
  if old.status = 'pending_approval' and new.status = 'draft' and not v_can_approve then
    raise exception 'po_forbidden: only an approver can send it back' using errcode = '42501';
  end if;
  if new.status = 'sent' and old.status = 'approved' and not coalesce(public.auth_has_any(array['manage_purchases','manage_inventory']), false) then
    raise exception 'po_forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists po_approval_guard_trg on public.inventory_docs;
create trigger po_approval_guard_trg before insert or update on public.inventory_docs for each row execute function public.po_approval_guard();

-- ── 7. Over-receipt guard ───────────────────────────────────────────────────
create or replace function public.grn_over_receipt_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  po public.inventory_docs; r record; v_before numeric;
begin
  if auth.uid() is null or new.doc_type <> 'grn' or new.status <> 'posted' or coalesce(new.ref, '') = '' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'posted' then return new; end if;
  select * into po from public.inventory_docs where id = new.ref and doc_type = 'purchase_order' and organization_id = new.organization_id;
  if not found then return new; end if;
  for r in
    select g.item_id, sum(g.qty) as qty,
           (select coalesce(sum((l ->> 'qty')::numeric), 0) from jsonb_array_elements(po.lines) l where l ->> 'itemId' = g.item_id) as ordered
      from (select l ->> 'itemId' as item_id, coalesce((l ->> 'qty')::numeric, 0) as qty from jsonb_array_elements(new.lines) l) g
     group by g.item_id
  loop
    select coalesce(sum((l ->> 'qty')::numeric), 0) into v_before
      from public.inventory_docs o, jsonb_array_elements(o.lines) l
     where o.doc_type = 'grn' and o.ref = new.ref and o.status = 'posted' and o.id <> new.id and o.organization_id = new.organization_id and l ->> 'itemId' = r.item_id;
    if v_before + r.qty > r.ordered + 0.0001 then
      if coalesce(btrim(new.data ->> 'overReceiveReason'), '') = '' or not coalesce(public.auth_has_any(array['approve_inventory','manage_inventory']), false) then
        raise exception 'grn_over_receipt: % ordered %, already received %, this receipt %', r.item_id, r.ordered, v_before, r.qty using errcode = '22023';
      end if;
    end if;
  end loop;
  return new;
end;
$$;
drop trigger if exists grn_over_receipt_guard_trg on public.inventory_docs;
create trigger grn_over_receipt_guard_trg before insert or update on public.inventory_docs for each row execute function public.grn_over_receipt_guard();

-- Account balances for the UI come from the rows above; nothing is stored twice.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['finance_accounts','supplier_refunds'] loop
      begin execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null; end;
    end loop;
  end if;
end $$;
