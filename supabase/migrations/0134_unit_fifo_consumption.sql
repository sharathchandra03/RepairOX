-- ──────────────────────────────────────────────────────────────────────────
-- 0134 — Unit IDs are used oldest-first (FIFO).
--
-- A part with track_units = true has one inventory_serials row per piece. When
-- stock leaves (ticket part used, direct invoice sale, write-off, audit loss …)
-- the OLDEST in-stock units are marked used, in order of arrival.
--
--  1. consume_units_fifo(item, qty, status, ref, ref_type): explicit, idempotent
--     per (item, ref). Ticket and invoice flows call it BEFORE they lower
--     current_stock, so the unit records WHICH ticket / invoice took it.
--  2. A safety-net trigger on inventory_items.current_stock keeps the invariant
--     "in-stock units <= stock on hand" for every other path (write-off, vendor
--     return, audit, transfer out …). Any excess oldest units become 'removed'.
--     When step 1 already ran there is nothing left to do, so the two never
--     double-consume.
--  3. New unit status 'removed' (stock left without a linked sale / ticket), and
--     used_at / used_ref_type on the unit.
-- Additive and idempotent.
-- ──────────────────────────────────────────────────────────────────────────

alter table public.inventory_serials add column if not exists used_at       timestamptz;
alter table public.inventory_serials add column if not exists used_ref_type text;

alter table public.inventory_serials drop constraint if exists inventory_serials_status_check;
alter table public.inventory_serials add constraint inventory_serials_status_check
  check (status in ('in_stock','installed','sold','returned','rma','scrapped','removed'));

create index if not exists inventory_serials_fifo_idx
  on public.inventory_serials(item_id, created_at) where status = 'in_stock';

-- ── 1. Explicit FIFO consumption ────────────────────────────────────────────
create or replace function public.consume_units_fifo(
  p_item_id  text,
  p_qty      integer,
  p_status   text,
  p_ref      text,
  p_ref_type text default null
)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org    uuid;
  v_track  boolean;
  v_done   integer;
  v_need   integer;
  v_codes  text[];
begin
  if p_status not in ('installed','sold') then
    raise exception 'unit_status_invalid' using errcode = '22023';
  end if;
  if coalesce(p_qty, 0) < 1 or coalesce(p_ref, '') = '' then
    return array[]::text[];
  end if;
  select organization_id, track_units into v_org, v_track from public.inventory_items where id = p_item_id;
  if v_org is null then
    raise exception 'item_not_found' using errcode = 'P0002';
  end if;
  -- End users must hold an inventory-touching key and belong to the item's org.
  -- The service role (finalize route) has no end-user JWT.
  if auth.uid() is not null then
    if v_org <> public.auth_org_id()
       or not coalesce(public.auth_has_any(array['manage_inventory','adjust_stock','manage_purchases','create_item','edit_item','manage_repair_jobs','manage_invoices','use_pos','manage_sales','view_inventory']), false) then
      raise exception 'unit_consume_forbidden' using errcode = '42501';
    end if;
  end if;
  if not coalesce(v_track, false) then
    return array[]::text[];
  end if;

  -- Idempotent: units already taken for this ticket / invoice count toward the quantity.
  select count(*) into v_done from public.inventory_serials
   where item_id = p_item_id and ticket_id = p_ref and status in ('installed','sold');
  v_need := p_qty - v_done;
  if v_need > 0 then
    with pick as (
      select id from public.inventory_serials
       where item_id = p_item_id and status = 'in_stock'
       order by created_at, length(coalesce(unit_code, '')), unit_code
       limit v_need
       for update skip locked
    )
    update public.inventory_serials s
       set status = p_status, ticket_id = p_ref, used_at = now(), used_ref_type = p_ref_type, updated_at = now()
      from pick where s.id = pick.id;
  end if;
  select coalesce(array_agg(unit_code order by created_at, length(coalesce(unit_code, '')), unit_code), array[]::text[]) into v_codes
    from public.inventory_serials where item_id = p_item_id and ticket_id = p_ref and status in ('installed','sold');
  return v_codes;
end;
$$;
revoke all on function public.consume_units_fifo(text, integer, text, text, text) from public;
grant execute on function public.consume_units_fifo(text, integer, text, text, text) to authenticated, service_role;

-- ── 2. Safety net: units never exceed stock on hand ─────────────────────────
create or replace function public.inventory_units_follow_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_in     integer;
  v_excess integer;
begin
  select count(*) into v_in from public.inventory_serials where item_id = new.id and status = 'in_stock';
  v_excess := v_in - greatest(coalesce(new.current_stock, 0), 0)::integer;
  if v_excess > 0 then
    update public.inventory_serials s
       set status = 'removed', used_at = now(), updated_at = now(),
           notes = case when coalesce(s.notes, '') = '' then 'Stock reduced without a linked sale or ticket' else s.notes end
     where s.id in (
       select id from public.inventory_serials
        where item_id = new.id and status = 'in_stock'
        order by created_at, length(coalesce(unit_code, '')), unit_code
        limit v_excess
     );
  end if;
  return null;
end;
$$;

drop trigger if exists inventory_units_follow_stock_trg on public.inventory_items;
create trigger inventory_units_follow_stock_trg
  after update of current_stock on public.inventory_items
  for each row
  when (new.track_units and old.current_stock is distinct from new.current_stock)
  execute function public.inventory_units_follow_stock();
