-- ============================================================================
-- 0167 — Automated Bills (recurring invoices) + per-company messaging channels.
--
--  organization_messaging   Each company's OWN Email (SMTP), WhatsApp (Meta Cloud
--                           API) and SMS (MSG91) credentials. Secret values are
--                           encrypted by the server before they are stored.
--  automated_bills          One recurring-bill schedule per row.
--  automated_bill_invoices  Which invoices a schedule generated (drives reminders).
--  automated_bill_messages  Send trail: every email / WhatsApp / SMS attempt.
--
-- RLS is ON with NO policies, so only the server (service role) can touch these.
-- Every route checks permission + company first (same model as 0145 share links).
-- Additive + idempotent.
-- ============================================================================
create table if not exists public.organization_messaging (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  email           jsonb not null default '{}'::jsonb,
  whatsapp        jsonb not null default '{}'::jsonb,
  sms             jsonb not null default '{}'::jsonb,
  updated_by      uuid references public.staff(id) on delete set null,
  updated_at      timestamptz not null default now()
);
alter table public.organization_messaging enable row level security;

create table if not exists public.automated_bills (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations(id) on delete cascade,
  branch_id           uuid references public.branches(id) on delete set null,
  customer_id         text,
  customer_name       text not null,
  phone               text,
  email               text,
  items               jsonb not null default '[]'::jsonb,
  tax_rate            numeric not null default 0 check (tax_rate >= 0 and tax_rate <= 100),
  discount            numeric not null default 0 check (discount >= 0),
  notes               text,
  terms               text,
  start_date          date not null,
  end_date            date,
  repeat_every        integer not null default 1 check (repeat_every between 1 and 365),
  repeat_unit         text not null default 'month' check (repeat_unit in ('day', 'week', 'month')),
  payment_terms_days  integer not null default 7 check (payment_terms_days between 0 and 365),
  next_run_date       date,
  status              text not null default 'active' check (status in ('active', 'paused', 'completed')),
  channels            jsonb not null default '{"email":false,"whatsapp":false,"sms":false}'::jsonb,
  reminders           jsonb not null default '{"enabled":false,"beforeDays":2,"onDue":true,"afterDays":[3]}'::jsonb,
  occurrence_index    integer not null default 0,   -- next schedule slot to bill (0 = the start date)
  invoices_generated  integer not null default 0,
  last_run_at         timestamptz,
  last_error          text,
  created_by          uuid references public.staff(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz
);
create index if not exists automated_bills_org_idx on public.automated_bills (organization_id, created_at desc);
create index if not exists automated_bills_due_idx on public.automated_bills (next_run_date) where status = 'active' and deleted_at is null;
alter table public.automated_bills enable row level security;

create table if not exists public.automated_bill_invoices (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  bill_id         uuid not null references public.automated_bills(id) on delete cascade,
  invoice_id      text not null,
  due_date        date not null,
  created_at      timestamptz not null default now(),
  unique (organization_id, bill_id, invoice_id)
);
create index if not exists automated_bill_invoices_due_idx on public.automated_bill_invoices (due_date);
alter table public.automated_bill_invoices enable row level security;

create table if not exists public.automated_bill_messages (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  bill_id         uuid references public.automated_bills(id) on delete cascade,
  invoice_id      text,
  kind            text not null,                       -- invoice | reminder_before | reminder_due | reminder_after_<n>
  channel         text not null check (channel in ('email', 'whatsapp', 'sms')),
  to_address      text,
  status          text not null check (status in ('sent', 'failed', 'skipped')),
  error           text,
  dedupe_key      text,
  created_at      timestamptz not null default now()
);
create unique index if not exists automated_bill_messages_sent_once
  on public.automated_bill_messages (organization_id, dedupe_key) where status = 'sent' and dedupe_key is not null;
create index if not exists automated_bill_messages_bill_idx on public.automated_bill_messages (organization_id, bill_id, created_at desc);
alter table public.automated_bill_messages enable row level security;
