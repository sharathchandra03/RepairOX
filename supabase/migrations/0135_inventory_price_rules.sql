-- ──────────────────────────────────────────────────────────────────────────
-- 0135 — Price rules, commission, photos and variants on the item master.
--
--  promo_price / promo_start / promo_end   promotional selling price (before GST)
--                                          active only between the two dates
--  min_price                                lowest unit price a bill may use
--  group_prices                             { "<customer_group_id>": price } fixed
--                                          price for members of a customer group
--  commission_type / commission_value       none | percent of the line | fixed per unit
--  images                                   photo URLs, first one is the main photo
--  variant_label                            what makes this SKU different inside its
--                                          variant group (e.g. "Red · 256GB");
--                                          the group itself is the existing variant_group
--  invoice_line_costs.commission_amount     commission earned on the line, frozen
--                                          when the invoice is finalized (cost-gated
--                                          table, so only cost-capable roles see it)
-- Additive and idempotent.
-- ──────────────────────────────────────────────────────────────────────────
alter table public.inventory_items add column if not exists promo_price      numeric;
alter table public.inventory_items add column if not exists promo_start      date;
alter table public.inventory_items add column if not exists promo_end        date;
alter table public.inventory_items add column if not exists min_price        numeric;
alter table public.inventory_items add column if not exists group_prices     jsonb not null default '{}'::jsonb;
alter table public.inventory_items add column if not exists commission_type  text not null default 'none';
alter table public.inventory_items add column if not exists commission_value numeric not null default 0;
alter table public.inventory_items add column if not exists images           text[] not null default '{}';
alter table public.inventory_items add column if not exists variant_label    text;

alter table public.inventory_items drop constraint if exists inventory_items_commission_type_check;
alter table public.inventory_items add constraint inventory_items_commission_type_check
  check (commission_type in ('none','percent','fixed'));
alter table public.inventory_items drop constraint if exists inventory_items_price_rules_check;
alter table public.inventory_items add constraint inventory_items_price_rules_check
  check (
    (promo_price is null or promo_price >= 0)
    and (min_price is null or min_price >= 0)
    and commission_value >= 0
    and (commission_type <> 'percent' or commission_value <= 100)
    and (promo_start is null or promo_end is null or promo_end >= promo_start)
  ) not valid;

alter table public.invoice_line_costs add column if not exists commission_amount numeric;
