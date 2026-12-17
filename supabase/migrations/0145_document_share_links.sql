-- 0145_document_share_links.sql
-- Customer-facing share links for invoices, tickets/estimates and quotations.
-- A link lets a customer VIEW one document (no login) at /d/<token>.
--   * One active link per (document, format); re-sharing reuses it.
--   * Links do not expire (product decision); staff can revoke.
--   * RLS is ON with NO policies => only the service role (server routes) can
--     read/write. Issuing goes through POST /api/share/link (permission +
--     org + store scope checked); viewing through GET /api/share/<token>.
-- Additive + idempotent.

create table if not exists public.document_share_links (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  branch_id        uuid references public.branches(id) on delete set null,
  doc_type         text not null check (doc_type in ('invoice','ticket','quotation')),
  doc_id           text not null,
  format           text not null default 'a4' check (format in ('a4','thermal')),
  token            text not null unique,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  revoked_at       timestamptz,
  last_opened_at   timestamptz,
  open_count       integer not null default 0
);

create unique index if not exists document_share_links_one_active
  on public.document_share_links (organization_id, doc_type, doc_id, format)
  where revoked_at is null;

create index if not exists document_share_links_doc
  on public.document_share_links (organization_id, doc_type, doc_id);

alter table public.document_share_links enable row level security;
-- no policies: service role only.

-- Email send trail (who sent which document to which address, and the result).
create table if not exists public.document_share_emails (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  doc_type         text not null,
  doc_id           text not null,
  link_id          uuid references public.document_share_links(id) on delete set null,
  to_email         text not null,
  sent_by          uuid,
  status           text not null check (status in ('sent','failed')),
  error            text,
  created_at       timestamptz not null default now()
);

alter table public.document_share_emails enable row level security;
-- no policies: service role only.
