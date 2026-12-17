-- 0147 — Services are counted in HOURS by default in the usage log.
-- A service item whose unit is empty or only the generic "Unit/Piece" is logged as Hour; a service
-- with its own unit (Job, Visit, Day, …) keeps it. Parts are unchanged. Idempotent.
create or replace function public.iu_uom(p_kind text, p_uom text)
returns text language sql immutable as $$
  select case
    when p_kind = 'service' then
      case when lower(btrim(coalesce(p_uom, ''))) in ('', 'unit', 'units', 'piece', 'pieces', 'pcs', 'pc', 'nos', 'no') then 'Hour' else btrim(p_uom) end
    else coalesce(nullif(btrim(p_uom), ''), 'Piece')
  end;
$$;
update public.inventory_usage u
   set uom = public.iu_uom(u.item_kind, i.uom)
  from public.inventory_items i
 where i.id = u.item_id and i.organization_id = u.organization_id and u.item_kind = 'service';
