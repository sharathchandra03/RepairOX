-- ============================================================================
-- 0165 — Support requests (topbar → Contact Support → Report Bug / Share An Idea).
-- One row per submission, scoped to the company. Writes go only through the
-- server route /api/support (service role), so organization_id and the author
-- can't be forged. Staff can read their own submissions; admins read the company's.
-- Additive + idempotent.
-- ============================================================================
create table if not exists public.support_requests (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind            text not null check (kind in ('bug', 'idea')),
  title           text not null check (char_length(btrim(title)) between 3 and 140),
  details         text not null check (char_length(btrim(details)) between 5 and 4000),
  severity        text check (severity in ('low', 'medium', 'high')),
  page_url        text,
  user_agent      text,
  staff_id        uuid references public.staff(id) on delete set null,
  staff_name      text,
  staff_email     text,
  status          text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  created_at      timestamptz not null default now()
);
create index if not exists support_requests_org_created_idx
  on public.support_requests (organization_id, created_at desc);

alter table public.support_requests enable row level security;

drop policy if exists support_requests_sel on public.support_requests;
create policy support_requests_sel on public.support_requests for select to authenticated
using (
  public.auth_member_of_org(organization_id)
  and (staff_id = public.auth_staff_id() or public.is_admin())
);

grant select on public.support_requests to authenticated;
