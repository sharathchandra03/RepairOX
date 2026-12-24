-- Walk-In settings (sources + "require a sales person") become organisation-wide.
-- They were stored in each browser's localStorage, so every employee saw a different list.
-- NULL = use the built-in defaults.
alter table public.organization_settings add column if not exists walk_in_config jsonb;
comment on column public.organization_settings.walk_in_config is
  'Walk-In module config: { "sources": text[], "requireSalesPerson": boolean }. NULL = built-in defaults.';
