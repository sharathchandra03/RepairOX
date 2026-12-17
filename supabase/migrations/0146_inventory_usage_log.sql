-- ============================================================================
-- 0146 — Inventory usage log (what was used, where, by whom, how much).
--
-- ONE append-only table, public.inventory_usage. A row says: "item X (a Part or a
-- Service) moved in/out by qty Q because of document D, in store S, by person P".
-- Parts are counted in their unit (default Piece). Services are counted in HOURS by
-- default (or the service's own unit); a fixed-price service simply has qty = number
-- of jobs. NO cost or price columns: this table is readable by everyone who can read
-- inventory, so money stays in the cost-restricted tables.
--
-- Events (direction)
--   ticket_use            out  parts / services used on a ticket
--   invoice_sale          out  parts / services billed on an invoice that no ticket already covers
--   customer_return       in   a customer returned an item (restocked flag = it went back on the shelf)
--   purchase_return       out  stock sent back to the supplier (Purchase Return dispatched)
--   replacement_received  in   supplier sent a replacement for a returned item
--
-- Nobody writes this table directly (no insert/update/delete policy). Rows come from
-- the SECURITY DEFINER functions / triggers below, which read the real ticket, invoice,
-- return or purchase-return row, so the log cannot be forged from the browser.
-- Every write is idempotent: source_key is unique per organization.
-- Store scope: branch_id is the store of the DOCUMENT that used the item, so every store
-- logs its own usage and owners with multi-store access see all of it (RLS below).
-- Additive + idempotent. Ends with a backfill of existing tickets, invoices, customer
-- returns, purchase returns and replacements.
-- ============================================================================
create table if not exists public.inventory_usage (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id       uuid references public.branches(id) on delete set null,
  item_id         text not null,
  item_name       text not null default '',
  item_kind       text not null default 'part' check (item_kind in ('part', 'service')),
  event           text not null check (event in ('ticket_use', 'invoice_sale', 'customer_return', 'purchase_return', 'replacement_received')),
  direction       text not null check (direction in ('out', 'in')),
  qty             numeric not null check (qty > 0),
  uom             text not null default 'Piece',
  ticket_id       text,
  invoice_id      text,
  doc_id          text,                      -- purchase return (RMA-…) or other inventory document
  return_id       text,                      -- customer return (invoice_item_returns.id)
  unit_codes      text[] not null default '{}',
  used_by         uuid references public.staff(id) on delete set null,
  used_by_name    text not null default '',
  technician      text not null default '',
  restocked       boolean,                   -- customer_return only: back on the shelf yet?
  note            text not null default '',
  backfilled      boolean not null default false,
  source_key      text not null,
  occurred_at     timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  unique (organization_id, source_key)
);
create index if not exists inventory_usage_item_idx    on public.inventory_usage (organization_id, item_id, occurred_at desc);
create index if not exists inventory_usage_ticket_idx  on public.inventory_usage (ticket_id) where ticket_id is not null;
create index if not exists inventory_usage_invoice_idx on public.inventory_usage (invoice_id) where invoice_id is not null;
create index if not exists inventory_usage_branch_idx  on public.inventory_usage (organization_id, branch_id, occurred_at desc);
alter table public.inventory_usage enable row level security;
drop policy if exists inventory_usage_sel on public.inventory_usage;
create policy inventory_usage_sel on public.inventory_usage for select to authenticated using (
  public.auth_member_of_org(organization_id)
  and public.auth_branch_visible(branch_id)
  and coalesce(public.auth_has_any(array['view_inventory','manage_inventory','create_item','edit_item','adjust_stock','stock_movement',
                                         'view_inventory_reports','view_reports','manage_reports','manage_purchases','full_access','*']), false)
);
grant select on public.inventory_usage to authenticated;
-- ── helpers ─────────────────────────────────────────────────────────────────
create or replace function public.iu_uom(p_kind text, p_uom text)
returns text language sql immutable as $$
  select coalesce(nullif(btrim(p_uom), ''), case when p_kind = 'service' then 'Hour' else 'Piece' end);
$$;
create or replace function public.iu_staff_name(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select name from public.staff where id = p_id), '');
$$;
-- ── 1. Ticket usage ─────────────────────────────────────────────────────────
-- Logs every part / service marked "used" on the ticket, one row per item.
-- Called right after the ticket's parts flip to "used" (and by the backfill).
create or replace function public.inv_usage_log_ticket(p_ticket_id text, p_occurred timestamptz default now(), p_backfill boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  t       public.tickets;
  it      public.inventory_items;
  r       record;
  v_arr   jsonb;
  v_actor uuid;
  v_codes text[];
  n       integer := 0;
begin
  select * into t from public.tickets where id = p_ticket_id;
  if not found then return 0; end if;
  if auth.uid() is not null and not (public.auth_member_of_org(t.organization_id) and public.auth_branch_visible(t.branch_id)) then
    raise exception 'inventory_usage_forbidden' using errcode = '42501';
  end if;
  v_actor := coalesce(public.auth_staff_id(), t.created_by);
  if jsonb_typeof(t.devices) = 'array' and jsonb_array_length(t.devices) > 0 then
    select coalesce(jsonb_agg(pp), '[]'::jsonb) into v_arr
      from jsonb_array_elements(t.devices) d, jsonb_array_elements(coalesce(d -> 'parts', '[]'::jsonb)) pp;
  else
    v_arr := case when jsonb_typeof(t.parts) = 'array' then t.parts else '[]'::jsonb end;
  end if;
  for r in
    select p ->> 'inventoryId' as item_id, sum(coalesce((p ->> 'qty')::numeric, 0)) as q
      from jsonb_array_elements(v_arr) p
     where p ->> 'status' = 'used' and nullif(p ->> 'inventoryId', '') is not null
     group by 1
  loop
    continue when r.q is null or r.q <= 0;
    select * into it from public.inventory_items where id = r.item_id and organization_id = t.organization_id;
    continue when not found;
    select coalesce(array_agg(unit_code order by unit_code), '{}') into v_codes
      from public.inventory_serials where item_id = it.id and ticket_id = t.id;
    insert into public.inventory_usage
      (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, ticket_id, unit_codes,
       used_by, used_by_name, technician, backfilled, source_key, occurred_at)
    values
      (t.organization_id, t.branch_id, it.id, it.name, coalesce(it.item_kind, 'part'), 'ticket_use', 'out', r.q,
       public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), t.id, coalesce(v_codes, '{}'), v_actor, public.iu_staff_name(v_actor),
       coalesce(t.technician, ''), p_backfill, 'ticket:' || t.id || ':item:' || it.id, p_occurred)
    on conflict (organization_id, source_key) do update
      set qty = excluded.qty, unit_codes = excluded.unit_codes;
    n := n + 1;
    -- An invoice that was finalized BEFORE the ticket parts were used logged these as invoice_sale; the ticket owns them now.
    delete from public.inventory_usage
     where organization_id = t.organization_id and event = 'invoice_sale' and ticket_id = t.id and item_id = it.id and qty <= r.q;
  end loop;
  -- Tie the ticket's usage to the invoice billed for it.
  update public.inventory_usage u set invoice_id = i.id
    from (select id from public.invoices where ticket_id = t.id and deleted_at is null order by created_at limit 1) i
   where u.organization_id = t.organization_id and u.ticket_id = t.id and u.event = 'ticket_use' and u.invoice_id is null;
  return n;
end;
$$;
revoke all on function public.inv_usage_log_ticket(text, timestamptz, boolean) from public;
grant execute on function public.inv_usage_log_ticket(text, timestamptz, boolean) to authenticated, service_role;
-- ── 2. Invoice usage ────────────────────────────────────────────────────────
-- Direct invoice: parts are logged from what the stock chokepoint really consumed
-- (stock_consumption_log), services from the billed quantity (hours by default).
-- Ticket-linked invoice: the ticket already logged what it used; only the quantity
-- billed ABOVE that is logged here, so nothing is counted twice.
create or replace function public.inv_usage_log_invoice(p_invoice_id text, p_actor uuid default null, p_occurred timestamptz default now(), p_backfill boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  i       public.invoices;
  it      public.inventory_items;
  r       record;
  v_raw   jsonb;
  v_arr   jsonb;
  v_lines jsonb;
  v_actor uuid;
  v_qty   numeric;
  v_have  numeric;
  v_codes text[];
  n       integer := 0;
begin
  select * into i from public.invoices where id = p_invoice_id and deleted_at is null;
  if not found then return 0; end if;
  if auth.uid() is not null and not (public.auth_member_of_org(i.organization_id) and public.auth_branch_visible(i.branch_id)) then
    raise exception 'inventory_usage_forbidden' using errcode = '42501';
  end if;
  v_actor := coalesce(p_actor, public.auth_staff_id(), i.created_by);
  v_raw := i.devices;
  v_arr := case when jsonb_typeof(v_raw) = 'object' then coalesce(v_raw -> 'records', '[]'::jsonb)
                when jsonb_typeof(v_raw) = 'array' then v_raw else '[]'::jsonb end;
  if jsonb_array_length(v_arr) > 0 then
    select coalesce(jsonb_agg(pp), '[]'::jsonb) into v_lines
      from jsonb_array_elements(v_arr) d, jsonb_array_elements(coalesce(d -> 'parts', '[]'::jsonb)) pp;
  else
    v_lines := case when jsonb_typeof(i.items) = 'array' then i.items else '[]'::jsonb end;
  end if;
  for r in
    select p ->> 'sku' as item_id, sum(coalesce((p ->> 'qty')::numeric, 0)) as q, bool_or(p ->> 'kind' = 'service') as svc
      from jsonb_array_elements(v_lines) p
     where nullif(p ->> 'sku', '') is not null
     group by 1
  loop
    select * into it from public.inventory_items where id = r.item_id and organization_id = i.organization_id;
    continue when not found;
    if i.ticket_id is null then
      if coalesce(it.item_kind, 'part') = 'service' or r.svc then
        v_qty := r.q;
      else
        select coalesce(sum(qty), 0) into v_qty from public.stock_consumption_log where invoice_id = i.id and item_id = it.id;
      end if;
    else
      select coalesce(sum(qty), 0) into v_have from public.inventory_usage
        where organization_id = i.organization_id and ticket_id = i.ticket_id and item_id = it.id and event = 'ticket_use';
      v_qty := r.q - v_have;
    end if;
    continue when v_qty is null or v_qty <= 0;
    select coalesce(array_agg(unit_code order by unit_code), '{}') into v_codes
      from public.inventory_serials where item_id = it.id and ticket_id = i.id;
    insert into public.inventory_usage
      (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, ticket_id, invoice_id, unit_codes,
       used_by, used_by_name, backfilled, source_key, occurred_at)
    values
      (i.organization_id, i.branch_id, it.id, it.name, case when coalesce(it.item_kind, 'part') = 'service' or r.svc then 'service' else 'part' end,
       'invoice_sale', 'out', v_qty, public.iu_uom(case when coalesce(it.item_kind, 'part') = 'service' or r.svc then 'service' else 'part' end, it.uom),
       i.ticket_id, i.id, coalesce(v_codes, '{}'), v_actor, public.iu_staff_name(v_actor), p_backfill,
       'invoice:' || i.id || ':item:' || it.id, p_occurred)
    on conflict (organization_id, source_key) do update
      set qty = excluded.qty, unit_codes = excluded.unit_codes;
    n := n + 1;
  end loop;
  if i.ticket_id is not null then
    update public.inventory_usage set invoice_id = i.id
     where organization_id = i.organization_id and ticket_id = i.ticket_id and event = 'ticket_use' and invoice_id is null;
  end if;
  return n;
end;
$$;
revoke all on function public.inv_usage_log_invoice(text, uuid, timestamptz, boolean) from public;
grant execute on function public.inv_usage_log_invoice(text, uuid, timestamptz, boolean) to authenticated, service_role;
-- ── 3. Customer returns ─────────────────────────────────────────────────────
create or replace function public.inv_usage_customer_return_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  it public.inventory_items;
  v_ticket text;
  v_by uuid;
begin
  if tg_op = 'UPDATE' then
    update public.inventory_usage
       set restocked = (new.restocked_at is not null),
           note = case when new.restocked_at is not null then 'Restocked' else note end
     where organization_id = new.organization_id and source_key = 'return:' || new.id::text;
    return new;
  end if;
  if new.sku is null or coalesce(new.return_qty, 0) <= 0 or coalesce(new.returned, true) = false then return new; end if;
  select * into it from public.inventory_items where id = new.sku and organization_id = new.organization_id;
  if not found then return new; end if;
  select ticket_id into v_ticket from public.invoices where id = new.invoice_id;
  v_by := new.received_by;
  insert into public.inventory_usage
    (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, ticket_id, invoice_id, return_id,
     used_by, used_by_name, restocked, note, source_key, occurred_at)
  values
    (new.organization_id, coalesce(new.branch_id, it.branch_id), it.id, it.name, coalesce(it.item_kind, 'part'), 'customer_return', 'in', new.return_qty,
     public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), v_ticket, new.invoice_id, new.id::text, v_by,
     coalesce(nullif(new.received_by_name, ''), public.iu_staff_name(v_by)), new.restocked_at is not null,
     coalesce(new.return_no, ''), 'return:' || new.id::text, coalesce(new.received_at, now()))
  on conflict (organization_id, source_key) do nothing;
  return new;
end;
$$;
drop trigger if exists inv_usage_customer_return on public.invoice_item_returns;
create trigger inv_usage_customer_return after insert or update of restocked_at on public.invoice_item_returns
  for each row execute function public.inv_usage_customer_return_trg();
-- ── 4. Purchase returns + replacements ──────────────────────────────────────
-- p_old = the row before the change; p_has_old is false when backfilling a document that is already past that step.
-- (A composite's own `IS NULL` is true only when EVERY column is null, so a separate flag is used.)
create or replace function public.inv_usage_vendor_return_sync(p_new public.inventory_docs, p_old public.inventory_docs, p_has_old boolean, p_backfill boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it      public.inventory_items;
  r       record;
  v_when  timestamptz;
  v_by    text;
  v_codes text[];
  v_pre   constant text[] := array['draft', 'pending_approval', 'approval_rejected', 'return_pending', 'cancelled'];
  v_old_l jsonb;
begin
  if p_new.doc_type <> 'vendor_return' then return; end if;
  v_by := coalesce(nullif(p_new.data ->> 'dispatchedBy', ''), public.iu_staff_name(public.auth_staff_id()));
  -- OUT: the return left the shop.
  if (not p_has_old and not (p_new.status = any (v_pre)))
     or (p_has_old and p_new.status = 'sent' and p_old.status <> 'sent') then
    v_when := case when p_backfill then coalesce(nullif(p_new.data ->> 'dispatchedAt', '')::timestamptz, p_new.updated_at) else now() end;
    for r in
      select coalesce(e ->> 'itemId', e ->> 'sku', e ->> 'item_id') as item_id,
             sum(coalesce(nullif(e ->> 'qty', '')::numeric, 1)) as q,
             coalesce(array_agg(e #>> '{unit,unitCode}') filter (where e #>> '{unit,unitCode}' is not null), '{}') as codes
        from jsonb_array_elements(case when jsonb_typeof(p_new.lines) = 'array' then p_new.lines else '[]'::jsonb end) e
       group by 1
    loop
      continue when r.item_id is null or r.q <= 0;
      select * into it from public.inventory_items where id = r.item_id and organization_id = p_new.organization_id;
      continue when not found;
      insert into public.inventory_usage
        (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, doc_id, unit_codes,
         used_by, used_by_name, note, backfilled, source_key, occurred_at)
      values
        (p_new.organization_id, p_new.branch_id, it.id, it.name, coalesce(it.item_kind, 'part'), 'purchase_return', 'out', r.q,
         public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), p_new.id, r.codes, public.auth_staff_id(), coalesce(v_by, ''),
         coalesce(p_new.party, ''), p_backfill, 'rma:' || p_new.id || ':out:' || it.id, v_when)
      on conflict (organization_id, source_key) do nothing;
    end loop;
  end if;
  -- IN: the supplier replaced it. v2 returns record this per line; legacy returns flip to "replaced".
  if coalesce(p_new.data ->> 'v2', '') = 'true' then
    for r in
      select e.value as l, e.ord
        from jsonb_array_elements(case when jsonb_typeof(p_new.lines) = 'array' then p_new.lines else '[]'::jsonb end) with ordinality e(value, ord)
       where e.value ->> 'outcome' = 'replacement_received'
    loop
      v_old_l := null;
      if p_has_old then
        select o.value into v_old_l
          from jsonb_array_elements(case when jsonb_typeof(p_old.lines) = 'array' then p_old.lines else '[]'::jsonb end) o(value)
         where o.value ->> 'key' = r.l ->> 'key' limit 1;
        continue when v_old_l is not null and v_old_l ->> 'outcome' = 'replacement_received';
      end if;
      select * into it from public.inventory_items where id = r.l ->> 'itemId' and organization_id = p_new.organization_id;
      continue when not found;
      select coalesce(array_agg(x), '{}') into v_codes from jsonb_array_elements_text(coalesce(r.l #> '{replacement,unitCodes}', '[]'::jsonb)) x;
      insert into public.inventory_usage
        (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, doc_id, unit_codes,
         used_by, used_by_name, note, backfilled, source_key, occurred_at)
      values
        (p_new.organization_id, p_new.branch_id, it.id, it.name, coalesce(it.item_kind, 'part'), 'replacement_received', 'in',
         greatest(coalesce(nullif(r.l ->> 'qty', '')::numeric, 1), 1), public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), p_new.id, v_codes,
         public.auth_staff_id(), coalesce(nullif(r.l #>> '{replacement,by}', ''), public.iu_staff_name(public.auth_staff_id())),
         coalesce(p_new.party, ''), p_backfill, 'rma:' || p_new.id || ':in:' || coalesce(r.l ->> 'key', r.ord::text),
         case when p_backfill then coalesce(nullif(r.l #>> '{replacement,at}', '')::timestamptz, p_new.updated_at) else now() end)
      on conflict (organization_id, source_key) do nothing;
    end loop;
  elsif p_new.status = 'replaced' and (not p_has_old or p_old.status <> 'replaced') then
    for r in
      select coalesce(e ->> 'itemId', e ->> 'sku', e ->> 'item_id') as item_id, sum(coalesce(nullif(e ->> 'qty', '')::numeric, 1)) as q
        from jsonb_array_elements(case when jsonb_typeof(p_new.lines) = 'array' then p_new.lines else '[]'::jsonb end) e
       group by 1
    loop
      continue when r.item_id is null or r.q <= 0;
      select * into it from public.inventory_items where id = r.item_id and organization_id = p_new.organization_id;
      continue when not found;
      insert into public.inventory_usage
        (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, doc_id,
         used_by, used_by_name, note, backfilled, source_key, occurred_at)
      values
        (p_new.organization_id, p_new.branch_id, it.id, it.name, coalesce(it.item_kind, 'part'), 'replacement_received', 'in', r.q,
         public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), p_new.id, public.auth_staff_id(), public.iu_staff_name(public.auth_staff_id()),
         coalesce(p_new.party, ''), p_backfill, 'rma:' || p_new.id || ':in:' || it.id,
         case when p_backfill then p_new.updated_at else now() end)
      on conflict (organization_id, source_key) do nothing;
    end loop;
  end if;
end;
$$;
create or replace function public.inv_usage_vendor_return_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.inv_usage_vendor_return_sync(new, old, true, false);
  return new;
end;
$$;
drop trigger if exists inv_usage_vendor_return on public.inventory_docs;
create trigger inv_usage_vendor_return after update of status, lines on public.inventory_docs
  for each row when (new.doc_type = 'vendor_return') execute function public.inv_usage_vendor_return_trg();
-- ── 5. Backfill (idempotent: source_key conflicts are skipped / refreshed) ──
do $$
declare
  r record;
  d public.inventory_docs;
begin
  for r in select id, updated_at from public.tickets where deleted_at is null loop
    perform public.inv_usage_log_ticket(r.id, r.updated_at, true);
  end loop;
  -- Invoices that went through finalize-costing (every real, saved invoice has cost-snapshot rows).
  for r in select i.id, i.created_at from public.invoices i
            where i.deleted_at is null and exists (select 1 from public.invoice_line_costs c where c.invoice_id = i.id) loop
    perform public.inv_usage_log_invoice(r.id, null, r.created_at, true);
  end loop;
  -- Customer returns already received.
  insert into public.inventory_usage
    (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, ticket_id, invoice_id, return_id,
     used_by, used_by_name, restocked, note, backfilled, source_key, occurred_at)
  select x.organization_id, coalesce(x.branch_id, it.branch_id), it.id, it.name, coalesce(it.item_kind, 'part'), 'customer_return', 'in', x.return_qty,
         public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), inv.ticket_id, x.invoice_id, x.id::text, x.received_by,
         coalesce(nullif(x.received_by_name, ''), public.iu_staff_name(x.received_by)), x.restocked_at is not null, coalesce(x.return_no, ''),
         true, 'return:' || x.id::text, coalesce(x.received_at, x.created_at)
    from public.invoice_item_returns x
    join public.inventory_items it on it.id = x.sku and it.organization_id = x.organization_id
    left join public.invoices inv on inv.id = x.invoice_id
   where x.sku is not null and coalesce(x.return_qty, 0) > 0 and coalesce(x.returned, true)
  on conflict (organization_id, source_key) do nothing;
  -- Purchase returns that already left the shop, and replacements already received.
  for d in select * from public.inventory_docs where doc_type = 'vendor_return' loop
    perform public.inv_usage_vendor_return_sync(d, null, false, true);
  end loop;
end $$;
