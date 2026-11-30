-- ############################################################################
-- 0132 — Customer ORIGIN STORE
--
-- Adds `origin_branch_id` to public.customers: the store where the person first
-- became a customer. Immutable provenance (like capture_source).
--
-- Why a new column and not customers.branch_id?
--   • branch_id is the RLS visibility store and defaults to the CREATING USER'S
--     HOME store, which is wrong for a centralized sales team or a multi-store
--     user working inside another store.
--   • origin_branch_id is stamped by the app from the store the user is actually
--     working in (the lead's store for a lead), so store-level customer
--     segmentation is accurate.
--
-- Also adds `customer_origin_probe(phone, email)`: because customers are RLS-
-- scoped by branch, a single-store user cannot SELECT a customer another store
-- created, so the app could never warn "this person is already a customer of
-- another store". The probe answers only: found? + (origin store id ONLY when
-- the caller is authorised for that store) — never name/phone/history.
--
-- Backfill: earliest linked record's store (ticket / invoice / walk-in / lead /
-- field job / quotation), else the customer's own branch_id. Only rows with a
-- NULL origin are touched. Idempotent + safe to re-run.
-- ############################################################################
alter table public.customers
  add column if not exists origin_branch_id uuid references public.branches(id) on delete set null;
create index if not exists customers_origin_branch_idx
  on public.customers (organization_id, origin_branch_id);
comment on column public.customers.origin_branch_id is
  'Store where this person first became a customer. Immutable provenance, stamped by the app from the working store (falls back to branch_id). Separate from branch_id (RLS visibility store) and from per-transaction stores.';
-- ── Guard: default on insert, immutable once set ─────────────────────────────
create or replace function public.customers_origin_store_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.origin_branch_id is null then
      new.origin_branch_id := coalesce(new.branch_id, public.auth_branch_id());
    end if;
  elsif tg_op = 'UPDATE' then
    -- Once set, the origin store never changes (null → value is allowed so the
    -- backfill / a first stamp can still land).
    if old.origin_branch_id is not null then
      new.origin_branch_id := old.origin_branch_id;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists customers_origin_store_guard_trg on public.customers;
create trigger customers_origin_store_guard_trg
  before insert or update on public.customers
  for each row execute function public.customers_origin_store_guard();
-- ── Backfill (earliest linked record's store, else own branch) ───────────────
with firsts as (
  select customer_id, branch_id, created_at from public.tickets    where customer_id is not null and branch_id is not null
  union all
  select customer_id, branch_id, created_at from public.invoices   where customer_id is not null and branch_id is not null
  union all
  select customer_id, branch_id, created_at from public.walk_ins   where customer_id is not null and branch_id is not null
  union all
  select customer_id, branch_id, created_at from public.leads      where customer_id is not null and branch_id is not null
  union all
  select customer_id, branch_id, created_at from public.field_jobs where customer_id is not null and branch_id is not null
  union all
  select customer_id, branch_id, created_at from public.quotations where customer_id is not null and branch_id is not null
), earliest as (
  select distinct on (customer_id) customer_id, branch_id
  from firsts
  order by customer_id, created_at asc
)
update public.customers c
   set origin_branch_id = e.branch_id
  from earliest e
 where c.id = e.customer_id
   and c.origin_branch_id is null;
update public.customers
   set origin_branch_id = branch_id
 where origin_branch_id is null
   and branch_id is not null;
-- ── Probe: "is this identity already a customer anywhere in the org?" ────────
-- SECURITY DEFINER so it can see rows RLS hides from a single-store user, but
-- it returns the MINIMUM: a found flag, the customer id + origin store ONLY if
-- the caller may see that store. Never name / phone / email / history.
create or replace function public.customer_origin_probe(p_phone text, p_email text default null)
returns table (found boolean, customer_id text, origin_branch_id uuid, origin_visible boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  v_org uuid := public.auth_org_id();
  v_phone text := public.normalize_customer_mobile(p_phone);
  v_email text := public.normalize_customer_email(p_email);
  r record;
begin
  if v_org is null or coalesce(public.auth_staff_id() is null, true) then
    return;
  end if;
  -- Any capture-capable user may probe (leads, customers, tickets, invoices…).
  if not coalesce(public.auth_has_any(array[
      'view_customers','create_customer','manage_customers',
      'leads_view','leads_create','leads_edit','leads_search','leads_assign_intake','manage_sales',
      'create_ticket','manage_repair_jobs','manage_invoices','create_invoice','use_pos'
    ]), false) then
    return;
  end if;
  if v_phone is null and v_email is null then
    return;
  end if;
  select c.id, c.origin_branch_id, c.branch_id into r
    from public.customers c
   where c.organization_id = v_org
     and c.deleted_at is null
     and (
          (v_phone is not null and (c.mobile_normalized = v_phone or c.alt_mobile_normalized = v_phone))
       or (v_email is not null and c.email_normalized = v_email)
     )
   order by (v_phone is not null and c.mobile_normalized = v_phone) desc, c.created_at asc
   limit 1;
  if not found then
    return;
  end if;
  found := true;
  customer_id := case when public.auth_branch_visible(r.branch_id) then r.id else null end;
  origin_visible := coalesce(r.origin_branch_id, r.branch_id) is null
                    or public.auth_branch_visible(coalesce(r.origin_branch_id, r.branch_id));
  origin_branch_id := case when origin_visible then coalesce(r.origin_branch_id, r.branch_id) else null end;
  return next;
end;
$$;
grant execute on function public.customer_origin_probe(text, text) to authenticated;
