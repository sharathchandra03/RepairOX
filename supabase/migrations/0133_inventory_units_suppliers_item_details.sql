-- ──────────────────────────────────────────────────────────────────────────
-- 0133 — Per-unit IDs, multiple suppliers per SKU, richer item details.
--
--  1. UNIT IDs. A SKU is the part (what it is). A UNIT is one physical piece.
--     Items with track_units = true get one row in inventory_serials per piece
--     received, with an auto unit_code  <PRT-000012>-U0001, -U0002 …  The serial /
--     IMEI is optional and can be attached later, so `serial` becomes nullable.
--     The per-item counter (inventory_items.unit_seq) is bumped atomically by
--     issue_unit_codes(), so two receivers can never get the same ID.
--  2. SUPPLIERS. inventory_item_suppliers links one SKU to many vendors (supplier
--     part number, last/agreed cost, lead time, preferred flag). Cost lives here,
--     so the table follows the purchasing keys exactly like inventory_vendors.
--     inventory_items.vendor stays as the display label of the preferred supplier.
--  3. ITEM DETAILS. condition, physical location (shelf/bin), repair-service fields (average job time, flag
--     note, attached parts, POS / widget visibility).
-- Additive and idempotent.
-- ──────────────────────────────────────────────────────────────────────────

-- ── 1. Item columns ─────────────────────────────────────────────────────────
alter table public.inventory_items add column if not exists condition         text;
alter table public.inventory_items add column if not exists physical_location text;
alter table public.inventory_items add column if not exists track_units       boolean not null default false;
alter table public.inventory_items add column if not exists unit_seq          integer not null default 0;
alter table public.inventory_items add column if not exists avg_job_minutes   integer;
alter table public.inventory_items add column if not exists flag_note         text;
alter table public.inventory_items add column if not exists attached_parts    jsonb not null default '[]'::jsonb;
alter table public.inventory_items add column if not exists show_on_pos       boolean not null default true;
alter table public.inventory_items add column if not exists show_on_widget    boolean not null default true;

-- ── 2. Unit IDs on the serial register ──────────────────────────────────────
alter table public.inventory_serials alter column serial drop not null;
alter table public.inventory_serials add column if not exists unit_code text;
alter table public.inventory_serials add column if not exists condition text;
alter table public.inventory_serials add column if not exists location  text;

drop index if exists public.inventory_serials_org_serial_uq;
create unique index if not exists inventory_serials_org_serial_uq
  on public.inventory_serials(organization_id, lower(serial))
  where serial is not null and serial <> '';
create unique index if not exists inventory_serials_org_unit_uq
  on public.inventory_serials(organization_id, unit_code)
  where unit_code is not null;

-- Reserve N consecutive unit codes for an item. SECURITY DEFINER so a goods-in
-- clerk who cannot edit the item master can still receive stock, but only for
-- items in their own organization and only with an inventory-touching key.
create or replace function public.issue_unit_codes(p_item_id text, p_count integer)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code  text;
  v_start integer;
begin
  if coalesce(p_count, 0) < 1 or p_count > 2000 then
    raise exception 'unit_count_out_of_range' using errcode = '22023';
  end if;
  if not coalesce(public.auth_has_any(array['manage_inventory','adjust_stock','manage_purchases','create_item','edit_item']), false) then
    raise exception 'unit_issue_forbidden' using errcode = '42501';
  end if;
  update public.inventory_items
     set unit_seq = unit_seq + p_count
   where id = p_item_id
     and organization_id = public.auth_org_id()
  returning coalesce(nullif(item_code, ''), id), unit_seq - p_count
       into v_code, v_start;
  if v_code is null then
    raise exception 'item_not_found' using errcode = 'P0002';
  end if;
  return array(
    select v_code || '-U' || lpad((v_start + g)::text, 4, '0')
    from generate_series(1, p_count) g
  );
end;
$$;
grant execute on function public.issue_unit_codes(text, integer) to authenticated;

-- ── 3. Many suppliers per SKU ───────────────────────────────────────────────
create table if not exists public.inventory_item_suppliers (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  item_id           text not null references public.inventory_items(id) on delete cascade,
  vendor_id         text,
  vendor_name       text not null,
  supplier_sku      text,
  unit_cost         numeric,
  lead_time_days    integer,
  is_preferred      boolean not null default false,
  last_purchased_at timestamptz,
  notes             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index if not exists inventory_item_suppliers_item_vendor_uq
  on public.inventory_item_suppliers(item_id, lower(vendor_name));
create unique index if not exists inventory_item_suppliers_one_preferred
  on public.inventory_item_suppliers(item_id) where is_preferred;
create index if not exists inventory_item_suppliers_org_idx on public.inventory_item_suppliers(organization_id);

alter table public.inventory_item_suppliers enable row level security;
drop policy if exists inventory_item_suppliers_sel on public.inventory_item_suppliers;
create policy inventory_item_suppliers_sel on public.inventory_item_suppliers for select using (
  public.auth_member_of_org(organization_id) and public.inv_doc_allowed('purchase_order', false)
);
drop policy if exists inventory_item_suppliers_ins on public.inventory_item_suppliers;
create policy inventory_item_suppliers_ins on public.inventory_item_suppliers for insert with check (
  public.auth_member_of_org(organization_id) and public.inv_doc_allowed('purchase_order', true)
);
drop policy if exists inventory_item_suppliers_upd on public.inventory_item_suppliers;
create policy inventory_item_suppliers_upd on public.inventory_item_suppliers for update using (
  public.auth_member_of_org(organization_id) and public.inv_doc_allowed('purchase_order', true)
) with check (
  public.auth_member_of_org(organization_id) and public.inv_doc_allowed('purchase_order', true)
);
drop policy if exists inventory_item_suppliers_del on public.inventory_item_suppliers;
create policy inventory_item_suppliers_del on public.inventory_item_suppliers for delete using (
  public.auth_member_of_org(organization_id) and public.inv_doc_allowed('purchase_order', true)
);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.inventory_item_suppliers;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
