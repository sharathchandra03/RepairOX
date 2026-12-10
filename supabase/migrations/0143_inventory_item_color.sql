-- 0143 — Colour on an inventory item. Part of the item description
--        (Brand → Model → Item → Quality → Colour) used to build the item name.
--        Additive and idempotent.
alter table public.inventory_items add column if not exists color text;
