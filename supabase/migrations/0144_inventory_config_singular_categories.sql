-- 0144 — Inventory settings + singular item names.
--  1. organization_settings.inventory_config (jsonb): custom item lists (categories, units,
--     qualities, colours, loss / damage reasons) and item defaults. Additive, idempotent.
--  2. Item categories are singular ("Camera", not "Cameras"). Rename the legacy plural values
--     on existing items. Only exact legacy matches are touched; idempotent.
alter table public.organization_settings add column if not exists inventory_config jsonb;
comment on column public.organization_settings.inventory_config is
  'Inventory settings: { categories, units, grades, colours, lossReasons, damageReasons, defaults{}, rules{} }. Edited in Settings → Inventory.';

update public.inventory_items set category = case category
  when 'Display Modules'      then 'Display Module'
  when 'Batteries'            then 'Battery'
  when 'Charging Ports'       then 'Charging Port'
  when 'Cameras'              then 'Camera'
  when 'Logic Boards'         then 'Logic Board'
  when 'Accessories'          then 'Accessory'
  when 'Tools & Consumables'  then 'Tool & Consumable'
  when 'Speakers & Mics'      then 'Speaker & Mic'
  when 'Services'             then 'Service'
  else category end
where category in ('Display Modules','Batteries','Charging Ports','Cameras','Logic Boards','Accessories','Tools & Consumables','Speakers & Mics','Services');
