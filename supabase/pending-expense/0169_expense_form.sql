-- ============================================================================
-- 0169 — Expense form: items, GST, original invoice no., numbering settings.
--
--  expenses.items            line items [{id,name,qty,rate,gstRate}] (the form's "Add Item" rows)
--  expenses.gst_enabled      "Expense With GST" switch
--  expenses.tax_amount       GST part of `amount` (amount stays the grand total, so ledger,
--                            Cash & Bank, reports and payroll keep reading one number)
--  expenses.original_invoice_no   the supplier's own bill number
--  expense_items             master list of reusable expense items (Add Expense Items dialog)
--  expense_settings          one row per company: custom prefix + sequence, GST default
--
-- Additive + idempotent. New tables follow the multi-company standard: organization_id, composite
-- uniqueness, RLS by company membership + the same permission keys the expenses table uses,
-- and the a0_company_access_guard trigger.
-- ============================================================================
alter table public.expenses
  add column if not exists items               jsonb   not null default '[]'::jsonb,
  add column if not exists gst_enabled         boolean not null default false,
  add column if not exists tax_amount          numeric not null default 0,
  add column if not exists original_invoice_no text;
create table if not exists public.expense_items (
  id              uuid not null default gen_random_uuid(),
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  name            text not null,
  default_rate    numeric not null default 0 check (default_rate >= 0),
  gst_rate        numeric not null default 0 check (gst_rate >= 0 and gst_rate <= 100),
  category        text,
  active          boolean not null default true,
  created_by      uuid default public.auth_staff_id() references public.staff(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, id)
);
create unique index if not exists expense_items_name_uq on public.expense_items (organization_id, lower(name));
create table if not exists public.expense_settings (
  organization_id uuid primary key default public.auth_org_id() references public.organizations(id) on delete cascade,
  prefix_enabled  boolean not null default false,
  prefix          text    not null default 'EXP',
  next_number     integer not null default 1 check (next_number >= 1),
  gst_default     boolean not null default false,
  updated_by      uuid references public.staff(id) on delete set null,
  updated_at      timestamptz not null default now()
);
-- RLS: read = anyone who can see expenses; write = anyone who may create / edit them (same keys as the expenses table).
do $$
declare t text;
begin
  foreach t in array array['expense_items','expense_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_sel', t);
    execute format($p$create policy %I on public.%I for select using (public.auth_member_of_org(organization_id) and public.auth_has_any(array['view_expenses','create_expense','edit_expense','manage_payments','view_financial_reports']))$p$, t || '_sel', t);
    execute format('drop policy if exists %I on public.%I', t || '_ins', t);
    execute format($p$create policy %I on public.%I for insert with check (public.auth_member_of_org(organization_id) and public.auth_has_any(array['create_expense','edit_expense','manage_payments','manage_settings']))$p$, t || '_ins', t);
    execute format('drop policy if exists %I on public.%I', t || '_upd', t);
    execute format($p$create policy %I on public.%I for update using (public.auth_member_of_org(organization_id) and public.auth_has_any(array['create_expense','edit_expense','manage_payments','manage_settings'])) with check (public.auth_member_of_org(organization_id))$p$, t || '_upd', t);
    execute format('drop policy if exists %I on public.%I', t || '_del', t);
    execute format($p$create policy %I on public.%I for delete using (public.auth_member_of_org(organization_id) and public.auth_has_any(array['edit_expense','delete_expense','manage_payments','manage_settings']))$p$, t || '_del', t);
    execute format('drop trigger if exists a0_company_access_guard on public.%I', t);
    execute format('create trigger a0_company_access_guard before insert or update or delete on public.%I for each row execute function public.tenant_write_guard()', t);
  end loop;
end $$;
-- Live updates for the form's item list and settings.
do $$ begin
  begin alter publication supabase_realtime add table public.expense_items; exception when others then null; end;
  begin alter publication supabase_realtime add table public.expense_settings; exception when others then null; end;
end $$;
