-- ============================================================================
-- 0139 — Supplier payables (Accounts & Finance): proforma → invoice → payment.
--
--   supplier_bills        One table for the supplier's paper: kind = proforma | invoice | credit_note.
--                         Only an INVOICE is a liability. A proforma is a payment request / quote; a
--                         credit note reduces what we owe.
--   supplier_payments     Money we pay a supplier. Append-only: a mistake is VOIDED (reason kept), never edited.
--                         A payment may carry po_ref / proforma_id (an advance) and sit unallocated until an
--                         invoice arrives.
--   supplier_allocations  Which payment (or credit note) settles which invoice, and how much. This is what
--                         makes partial payments, advances and credit notes exact.
--
--   Outstanding(invoice) = total − Σ allocations to it.
--   Advance held         = payment amount − Σ its allocations.
--
-- Atomic RPCs: payables_record_payment, payables_allocate, payables_void_payment, payables_void_bill.
-- A trigger refuses over-allocation however the rows are written.
-- Keys: payables_view · payables_record (bills) · payables_pay (payments, allocations) · payables_void.
--   CAP.payables.* in capabilities.ts must list the same arrays as pay_key_ok() below.
-- Additive + idempotent. No existing table is changed.
-- ============================================================================

-- ── 1. Seed keys so today's purchasing / finance roles keep access ───────────
insert into public.role_permissions (role_id, permission_key)
select distinct rp.role_id, k.perm
  from public.role_permissions rp
  join (values
    ('payables_view',   array['view_financial_reports','manage_purchases','manage_inventory','manage_payments','full_access','*']),
    ('payables_record', array['manage_purchases','manage_inventory','manage_payments','full_access','*']),
    ('payables_pay',    array['manage_payments','manage_inventory','full_access','*']),
    ('payables_void',   array['manage_inventory','manage_payments','full_access','*'])
  ) as k(perm, src) on rp.permission_key = any (k.src)
 where rp.role_id <> 'ninja'
on conflict (role_id, permission_key) do nothing;

create or replace function public.pay_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case p_key
    when 'view'   then public.auth_has_any(array['payables_view','payables_record','payables_pay','payables_void','view_financial_reports','manage_purchases','manage_inventory','manage_payments'])
    when 'record' then public.auth_has_any(array['payables_record','manage_purchases','manage_inventory','manage_payments'])
    when 'pay'    then public.auth_has_any(array['payables_pay','manage_payments','manage_inventory'])
    when 'void'   then public.auth_has_any(array['payables_void','manage_inventory','manage_payments'])
    else false end, false);
$$;
grant execute on function public.pay_key_ok(text) to authenticated;

-- ── 2. Tables ───────────────────────────────────────────────────────────────
create table if not exists public.supplier_bills (
  id              text primary key,                                   -- PF-0001 / SI-0001 / SCN-0001
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  branch_id       uuid default public.auth_branch_id() references public.branches(id) on delete set null,
  kind            text not null check (kind in ('proforma','invoice','credit_note')),
  vendor_id       text,
  vendor_name     text not null,
  supplier_ref    text not null default '',                           -- the number printed on THEIR document
  bill_date       date not null default current_date,
  due_date        date,
  po_ref          text,
  grn_refs        jsonb not null default '[]'::jsonb,
  return_ref      text,                                               -- purchase return a credit note belongs to
  proforma_id     text,                                               -- invoice raised from this proforma
  subtotal        numeric not null default 0 check (subtotal >= 0),
  tax             numeric not null default 0 check (tax >= 0),
  total           numeric not null check (total >= 0),
  status          text not null default 'open' check (status in ('open','invoiced','void')),
  void_reason     text,
  file_url        text,
  notes           text,
  created_by      uuid default public.auth_staff_id() references public.staff(id) on delete set null,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists supplier_bills_org_idx    on public.supplier_bills(organization_id, kind, bill_date desc);
create index if not exists supplier_bills_vendor_idx on public.supplier_bills(organization_id, lower(vendor_name));
create index if not exists supplier_bills_po_idx     on public.supplier_bills(organization_id, po_ref);
-- The same supplier invoice number cannot be entered twice.
create unique index if not exists supplier_bills_invoice_no_uq
  on public.supplier_bills(organization_id, lower(vendor_name), lower(supplier_ref), kind)
  where status <> 'void' and supplier_ref <> '';

create table if not exists public.supplier_payments (
  id              text primary key,                                   -- SP-0001
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  branch_id       uuid default public.auth_branch_id() references public.branches(id) on delete set null,
  vendor_id       text,
  vendor_name     text not null,
  amount          numeric not null check (amount > 0),
  mode            text not null check (mode in ('cash','upi','bank_transfer','cheque','card','other')),
  account         text,                                               -- which bank / cash account paid
  reference       text,                                               -- UTR / cheque no. / txn id
  paid_at         timestamptz not null default now(),
  po_ref          text,                                               -- set when this is an advance for a PO
  proforma_id     text,                                               -- set when it pays a proforma
  note            text,
  status          text not null default 'posted' check (status in ('posted','void')),
  void_reason     text,
  created_by      uuid default public.auth_staff_id() references public.staff(id) on delete set null,
  created_by_name text,
  created_at      timestamptz not null default now()
);
create index if not exists supplier_payments_org_idx on public.supplier_payments(organization_id, paid_at desc);
create index if not exists supplier_payments_vendor_idx on public.supplier_payments(organization_id, lower(vendor_name));

create table if not exists public.supplier_allocations (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  source_type     text not null check (source_type in ('payment','credit_note')),
  source_id       text not null,
  bill_id         text not null references public.supplier_bills(id) on delete restrict,
  amount          numeric not null check (amount > 0),
  created_by_name text,
  created_at      timestamptz not null default now()
);
create index if not exists supplier_alloc_bill_idx   on public.supplier_allocations(bill_id);
create index if not exists supplier_alloc_source_idx on public.supplier_allocations(source_type, source_id);

-- ── 3. Guards ───────────────────────────────────────────────────────────────
-- Over-allocation is impossible, however the row arrives.
create or replace function public.supplier_alloc_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  b public.supplier_bills;
  v_src numeric; v_src_vendor text; v_src_void boolean;
  v_used_bill numeric; v_used_src numeric;
begin
  select * into b from public.supplier_bills where id = new.bill_id for update;
  if not found or b.organization_id <> new.organization_id then raise exception 'payables_bill_missing' using errcode = 'P0002'; end if;
  if b.kind <> 'invoice' or b.status = 'void' then raise exception 'payables_bill_not_payable' using errcode = '22023'; end if;
  if new.source_type = 'payment' then
    select amount, vendor_name, status = 'void' into v_src, v_src_vendor, v_src_void from public.supplier_payments where id = new.source_id and organization_id = new.organization_id for update;
  else
    select total, vendor_name, status = 'void' into v_src, v_src_vendor, v_src_void from public.supplier_bills where id = new.source_id and kind = 'credit_note' and organization_id = new.organization_id for update;
  end if;
  if v_src is null then raise exception 'payables_source_missing' using errcode = 'P0002'; end if;
  if v_src_void then raise exception 'payables_source_void' using errcode = '22023'; end if;
  if lower(btrim(v_src_vendor)) <> lower(btrim(b.vendor_name)) then raise exception 'payables_vendor_mismatch' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_used_bill from public.supplier_allocations where bill_id = new.bill_id;
  if v_used_bill + new.amount > b.total + 0.005 then raise exception 'payables_over_allocated_bill: only % outstanding', round(b.total - v_used_bill, 2) using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_used_src from public.supplier_allocations where source_type = new.source_type and source_id = new.source_id;
  if v_used_src + new.amount > v_src + 0.005 then raise exception 'payables_over_allocated_source: only % unallocated', round(v_src - v_used_src, 2) using errcode = '22023'; end if;
  return new;
end;
$$;
drop trigger if exists supplier_alloc_guard_trg on public.supplier_allocations;
create trigger supplier_alloc_guard_trg before insert on public.supplier_allocations for each row execute function public.supplier_alloc_guard();

-- A bill's amount cannot change once money is applied; a void bill is frozen.
create or replace function public.supplier_bill_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'void' then raise exception 'payables_bill_void' using errcode = '22023'; end if;
    if (new.total <> old.total or new.vendor_name <> old.vendor_name or new.kind <> old.kind)
       and exists (select 1 from public.supplier_allocations a where a.bill_id = old.id or (a.source_type = 'credit_note' and a.source_id = old.id)) then
      raise exception 'payables_bill_has_payments' using errcode = '22023';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists supplier_bill_guard_trg on public.supplier_bills;
create trigger supplier_bill_guard_trg before insert or update on public.supplier_bills for each row execute function public.supplier_bill_guard();

-- ── 4. RLS ──────────────────────────────────────────────────────────────────
alter table public.supplier_bills       enable row level security;
alter table public.supplier_payments    enable row level security;
alter table public.supplier_allocations enable row level security;

drop policy if exists supplier_bills_sel on public.supplier_bills;
create policy supplier_bills_sel on public.supplier_bills for select using (
  public.auth_member_of_org(organization_id) and public.auth_branch_visible(branch_id) and public.pay_key_ok('view'));
drop policy if exists supplier_bills_ins on public.supplier_bills;
create policy supplier_bills_ins on public.supplier_bills for insert with check (
  public.auth_member_of_org(organization_id) and public.auth_branch_visible(branch_id) and public.pay_key_ok('record') and status = 'open');
drop policy if exists supplier_bills_upd on public.supplier_bills;
create policy supplier_bills_upd on public.supplier_bills for update using (
  public.auth_member_of_org(organization_id) and public.auth_branch_visible(branch_id) and public.pay_key_ok('record'))
  with check (public.auth_member_of_org(organization_id) and status <> 'void');   -- void goes through payables_void_bill

drop policy if exists supplier_payments_sel on public.supplier_payments;
create policy supplier_payments_sel on public.supplier_payments for select using (
  public.auth_member_of_org(organization_id) and public.auth_branch_visible(branch_id) and public.pay_key_ok('view'));
-- no insert / update / delete policy: payments are written only by the RPCs below.

drop policy if exists supplier_allocations_sel on public.supplier_allocations;
create policy supplier_allocations_sel on public.supplier_allocations for select using (
  public.auth_member_of_org(organization_id) and public.pay_key_ok('view'));

-- ── 5. RPCs (atomic) ────────────────────────────────────────────────────────
-- p: { id, vendor_id, vendor_name, amount, mode, account, reference, paid_at, po_ref, proforma_id, note,
--      allocations: [{ bill_id, amount }] }
create or replace function public.payables_record_payment(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_name text; v_alloc jsonb; v_sum numeric := 0; v_amt numeric := (p ->> 'amount')::numeric;
  row_ public.supplier_payments;
begin
  if not public.pay_key_ok('pay') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'payables_bad_amount' using errcode = '22023'; end if;
  if coalesce(btrim(p ->> 'vendor_name'), '') = '' then raise exception 'payables_vendor_required' using errcode = '22023'; end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  insert into public.supplier_payments (id, organization_id, vendor_id, vendor_name, amount, mode, account, reference, paid_at, po_ref, proforma_id, note, created_by_name)
  values (p ->> 'id', v_org, nullif(p ->> 'vendor_id', ''), p ->> 'vendor_name', v_amt, coalesce(p ->> 'mode', 'bank_transfer'), nullif(p ->> 'account', ''),
          nullif(p ->> 'reference', ''), coalesce(nullif(p ->> 'paid_at', '')::timestamptz, now()), nullif(p ->> 'po_ref', ''), nullif(p ->> 'proforma_id', ''), nullif(p ->> 'note', ''), v_name)
  returning * into row_;
  for v_alloc in select * from jsonb_array_elements(coalesce(p -> 'allocations', '[]'::jsonb)) loop
    v_sum := v_sum + (v_alloc ->> 'amount')::numeric;
    insert into public.supplier_allocations (organization_id, source_type, source_id, bill_id, amount, created_by_name)
      values (v_org, 'payment', row_.id, v_alloc ->> 'bill_id', (v_alloc ->> 'amount')::numeric, v_name);   -- guard trigger validates
  end loop;
  if v_sum > v_amt + 0.005 then raise exception 'payables_over_allocated_source' using errcode = '22023'; end if;
  return to_jsonb(row_);
end;
$$;
revoke all on function public.payables_record_payment(jsonb) from public;
grant execute on function public.payables_record_payment(jsonb) to authenticated;

-- Apply an advance or a credit note to invoices later. p_allocs: [{ bill_id, amount }]
create or replace function public.payables_allocate(p_source_type text, p_source_id text, p_allocs jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_name text; a jsonb;
begin
  if not public.pay_key_ok('pay') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  for a in select * from jsonb_array_elements(coalesce(p_allocs, '[]'::jsonb)) loop
    insert into public.supplier_allocations (organization_id, source_type, source_id, bill_id, amount, created_by_name)
      values (v_org, p_source_type, p_source_id, a ->> 'bill_id', (a ->> 'amount')::numeric, v_name);
  end loop;
end;
$$;
revoke all on function public.payables_allocate(text, text, jsonb) from public;
grant execute on function public.payables_allocate(text, text, jsonb) to authenticated;

-- Void a payment: the row and reason stay for audit; what it settled becomes outstanding again.
create or replace function public.payables_void_payment(p_id text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pay_key_ok('void') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'payables_reason_required' using errcode = '22023'; end if;
  update public.supplier_payments set status = 'void', void_reason = p_reason
   where id = p_id and organization_id = public.auth_org_id() and status = 'posted';
  if not found then raise exception 'payables_payment_not_found' using errcode = 'P0002'; end if;
  delete from public.supplier_allocations where source_type = 'payment' and source_id = p_id and organization_id = public.auth_org_id();
end;
$$;
revoke all on function public.payables_void_payment(text, text) from public;
grant execute on function public.payables_void_payment(text, text) to authenticated;

-- Void a bill that has nothing applied to it (void the payments first).
create or replace function public.payables_void_bill(p_id text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pay_key_ok('void') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'payables_reason_required' using errcode = '22023'; end if;
  if exists (select 1 from public.supplier_allocations where bill_id = p_id or (source_type = 'credit_note' and source_id = p_id)) then
    raise exception 'payables_bill_has_payments' using errcode = '22023';
  end if;
  update public.supplier_bills set status = 'void', void_reason = p_reason, updated_at = now()
   where id = p_id and organization_id = public.auth_org_id() and status <> 'void';
  if not found then raise exception 'payables_bill_not_found' using errcode = 'P0002'; end if;
  -- a proforma that was converted becomes open again if its invoice is voided
  update public.supplier_bills set status = 'open' where kind = 'proforma' and status = 'invoiced' and id = (select proforma_id from public.supplier_bills where id = p_id);
end;
$$;
revoke all on function public.payables_void_bill(text, text) from public;
grant execute on function public.payables_void_bill(text, text) to authenticated;

-- ── 6. Realtime ─────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['supplier_bills','supplier_payments','supplier_allocations'] loop
      begin execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null; end;
    end loop;
  end if;
end $$;
