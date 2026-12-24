-- ============================================================================
-- 0159 — Multi-company: every id-keyed database function is company-scoped
--
-- After 0158 two companies may hold the same business id (INV001, T-1001,
-- ACC-ADP-20W, …). SECURITY DEFINER functions bypass RLS, so any lookup
-- "where id = <text id>" must ALSO say which company. This migration:
--   • adds tenant_resolve_org(p_org): the caller's own company for signed-in
--     users (naming another company is refused); server / trigger paths with no
--     user must name the company; anonymous callers are refused;
--   • gives helpers that took only a text id a trailing p_org argument
--     (old call shapes keep working for signed-in users);
--   • scopes every trigger lookup to NEW/OLD.organization_id;
--   • scopes every RPC lookup to the caller's company;
--   • matches role_permissions / roles on organization_id in every permission
--     check (auth_has_any, auth_has_store_capability, lead/field eligibility);
--   • blocks cross-company counter use (next_doc_number, next_lead_id, …);
--   • replaces the single global quotation number sequence with a per-company
--     counter that continues each company's existing numbering;
--   • stops any signed-in user (owner included) from moving a staff row to
--     another company or re-pointing its login.
-- Bodies are the live definitions with only those scoping changes applied.
-- ============================================================================

-- ── Company resolver used by every id-keyed function ─────────────────────────
-- End users (a JWT with a user is present): always THEIR company; naming
-- another company is refused. Server / trigger paths without a user must name
-- the company explicitly.
create or replace function public.tenant_resolve_org(p_org uuid default null)
returns uuid
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_mine uuid;
begin
  if auth.uid() is not null then
    v_mine := public.auth_org_id();
    if v_mine is null then
      raise exception 'organization_required' using errcode = '42501';
    end if;
    if p_org is not null and p_org <> v_mine then
      raise exception 'cross_organization_forbidden' using errcode = '42501';
    end if;
    return v_mine;
  end if;
  -- No user: only the server (service_role) or an internal DB session (trigger,
  -- migration) may name a company. An anonymous API caller never may.
  if coalesce(auth.role(), '') = 'anon' then
    raise exception 'organization_required' using errcode = '42501';
  end if;
  if p_org is null then
    raise exception 'organization_required' using errcode = '22023';
  end if;
  return p_org;
end
$function$;
revoke all on function public.tenant_resolve_org(uuid) from public;
grant execute on function public.tenant_resolve_org(uuid) to authenticated, service_role;

-- ── Helpers that took only a text id now also take the company ───────────────
drop function if exists public.inventory_weighted_avg_cost(text);
create function public.inventory_weighted_avg_cost(p_item_id text, p_org uuid default null)
 returns numeric
 language sql
 stable
 set search_path to 'public'
as $function$
  select case
           when sum(coalesce(qty_remaining, qty_in)) > 0
             then sum(coalesce(qty_remaining, qty_in) * unit_cost)
                  / sum(coalesce(qty_remaining, qty_in))
           else null
         end
  from public.inventory_stock_layers
  where item_id = p_item_id
    and organization_id = public.tenant_resolve_org(p_org);
$function$;
grant execute on function public.inventory_weighted_avg_cost(text, uuid) to authenticated, service_role;

drop function if exists public.inventory_deplete_layers(text, numeric);
create function public.inventory_deplete_layers(p_item_id text, p_qty numeric, p_org uuid default null)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_remaining numeric := p_qty;
  v_layer     record;
  v_take      numeric;
  v_org       uuid;
begin
  if p_qty is null or p_qty <= 0 then return; end if;
  v_org := public.tenant_resolve_org(p_org);
  for v_layer in
    select id, coalesce(qty_remaining, qty_in) as rem
    from public.inventory_stock_layers
    where item_id = p_item_id and organization_id = v_org
      and coalesce(qty_remaining, qty_in) > 0
    order by received_at asc, created_at asc
  loop
    exit when v_remaining <= 0;
    v_take := least(v_layer.rem, v_remaining);
    update public.inventory_stock_layers
       set qty_remaining = coalesce(qty_remaining, qty_in) - v_take
     where id = v_layer.id;
    v_remaining := v_remaining - v_take;
  end loop;
end;
$function$;
revoke all on function public.inventory_deplete_layers(text, numeric, uuid) from public, anon;
grant execute on function public.inventory_deplete_layers(text, numeric, uuid) to authenticated, service_role;

drop function if exists public.invoice_refundable_base(text);
create function public.invoice_refundable_base(p_invoice_id text, p_org uuid default null)
 returns numeric
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_inv record;
  v_doc text;
begin
  select total, paid_amount, status, devices
    into v_inv
  from public.invoices
  where id = p_invoice_id
    and organization_id = public.tenant_resolve_org(p_org)
  for update;   -- serialize concurrent refund guards against this invoice
  if v_inv is null then
    return 0;
  end if;
  -- Document type lives in the JSONB `devices` envelope (meta.documentType);
  -- absent → normal 'invoice'. A proforma is never revenue, never refundable.
  v_doc := coalesce(
    case when jsonb_typeof(v_inv.devices) = 'object'
         then v_inv.devices->>'documentType' end,
    'invoice');
  if v_doc = 'proforma' then return 0; end if;
  if v_inv.status in ('draft', 'cancelled') then return 0; end if;
  -- Only money actually received is refundable.
  return greatest(0, least(coalesce(v_inv.paid_amount, 0), coalesce(v_inv.total, 0)));
end;
$function$;
revoke all on function public.invoice_refundable_base(text, uuid) from public, anon;
grant execute on function public.invoice_refundable_base(text, uuid) to authenticated, service_role;

drop function if exists public.invoice_line_qty(text, text);
create function public.invoice_line_qty(p_invoice_id text, p_line_id text, p_org uuid default null)
 returns numeric
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_devices jsonb;
  v_items   jsonb;
  v_qty     numeric := 0;
  v_rec     jsonb;
  v_part    jsonb;
begin
  select devices, to_jsonb(items) into v_devices, v_items
  from public.invoices
  where id = p_invoice_id and organization_id = public.tenant_resolve_org(p_org);
  -- Flat legacy items.
  if v_items is not null and jsonb_typeof(v_items) = 'array' then
    for v_part in select * from jsonb_array_elements(v_items) loop
      if v_part->>'id' = p_line_id then
        return coalesce((v_part->>'qty')::numeric, 0);
      end if;
    end loop;
  end if;
  -- Multi-device records live under devices->'records'.
  if v_devices is not null and jsonb_typeof(v_devices) = 'object'
     and jsonb_typeof(v_devices->'records') = 'array' then
    for v_rec in select * from jsonb_array_elements(v_devices->'records') loop
      if jsonb_typeof(v_rec->'parts') = 'array' then
        for v_part in select * from jsonb_array_elements(v_rec->'parts') loop
          if v_part->>'id' = p_line_id then
            return coalesce((v_part->>'qty')::numeric, 0);
          end if;
        end loop;
      end if;
    end loop;
  end if;
  return v_qty;
end;
$function$;
revoke all on function public.invoice_line_qty(text, text, uuid) from public, anon;
grant execute on function public.invoice_line_qty(text, text, uuid) to authenticated, service_role;

drop function if exists public.sync_price_list_for_item(text);
create function public.sync_price_list_for_item(p_item_id text, p_org uuid default null)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  r        public.inventory_items%rowtype;
  v_price  numeric;
  v_avail  numeric;
  v_label  text;
  v_n      integer := 0;
begin
  select * into r from public.inventory_items
   where id = p_item_id and organization_id = public.tenant_resolve_org(p_org);
  if not found or r.deleted_at is not null then
    return 0;
  end if;
  -- Services never carry a part price / stock label.
  if coalesce(r.item_kind, 'part') <> 'part' then
    return 0;
  end if;
  v_price := case when coalesce(r.selling_price, 0) > 0 then r.selling_price else coalesce(r.regular_selling_price, 0) end;
  v_avail := coalesce(r.current_stock, 0) - coalesce(r.reserved_stock, 0);
  v_label := case
    when coalesce(r.track_stock, true) = false then 'In Stock'
    when v_avail <= 0 then 'Out of Stock'
    when coalesce(r.min_stock, 0) > 0 and v_avail <= r.min_stock then 'Limited'
    else 'In Stock'
  end;
  update public.price_list_parts p
     set price        = case when v_price > 0 then v_price else p.price end,
         price_known  = case when v_price > 0 then true else p.price_known end,
         availability = v_label,
         updated_at   = now()
   where p.organization_id = r.organization_id
     and coalesce(p.part_number, '') <> ''
     and lower(p.part_number) in (lower(r.id), lower(coalesce(r.item_code, '')), lower(coalesce(r.barcode, '')))
     and (
          (v_price > 0 and (p.price is distinct from v_price or p.price_known is distinct from true))
          or p.availability is distinct from v_label
     );
  get diagnostics v_n = row_count;
  return v_n;
end $function$;
revoke all on function public.sync_price_list_for_item(text, uuid) from public, anon, authenticated;
grant execute on function public.sync_price_list_for_item(text, uuid) to service_role;

-- ── Quotation numbers: one counter PER COMPANY (was one global sequence) ────
create table if not exists public.quotation_sequences (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  next_number     integer not null default 1,
  updated_at      timestamptz not null default now()
);
alter table public.quotation_sequences enable row level security;
revoke all on public.quotation_sequences from anon, authenticated;

-- Continue each existing company's numbering above what it already issued.
insert into public.quotation_sequences (organization_id, next_number)
select q.organization_id,
       coalesce(max(nullif(substring(q.quotation_no from '^QT-(\d+)$'), '')::bigint), 0)::int + 1
  from public.quotations q
 group by q.organization_id
on conflict (organization_id) do nothing;

drop function if exists public.next_quotation_no();
create function public.next_quotation_no(p_org uuid default null)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_org uuid := public.tenant_resolve_org(p_org);
  v_num integer;
begin
  insert into public.quotation_sequences (organization_id, next_number)
  values (v_org, 1)
  on conflict (organization_id) do nothing;
  update public.quotation_sequences
     set next_number = next_number + 1, updated_at = now()
   where organization_id = v_org
  returning next_number - 1 into v_num;
  return 'QT-' || lpad(v_num::text, 4, '0');
end
$function$;
revoke all on function public.next_quotation_no(uuid) from public, anon;
grant execute on function public.next_quotation_no(uuid) to authenticated, service_role;

create or replace function public.quotations_stamp_no()
 returns trigger
 language plpgsql
as $function$
begin
  if new.quotation_no is null or btrim(new.quotation_no) = '' then
    new.quotation_no := public.next_quotation_no(new.organization_id);
  end if;
  return new;
end;
$function$;


-- ── auth_has_any ──
CREATE OR REPLACE FUNCTION public.auth_has_any(keys text[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select s.id, s.role_id, s.organization_id from public.staff s where s.auth_user_id = auth.uid() limit 1
  ),
  denied as (
    select o.key from public.staff_access_overrides o, me
     where o.staff_id = me.id and o.kind = 'permission' and o.effect = 'deny'
  ),
  eff as (
    select rp.permission_key as k
      from public.role_permissions rp, me
     where rp.role_id = me.role_id and rp.organization_id = me.organization_id
       and rp.permission_key not in (select key from denied)
    union
    select o.key from public.staff_access_overrides o, me
     where o.staff_id = me.id and o.kind = 'permission' and o.effect = 'grant'
  )
  select public.is_admin()
      or exists (select 1 from eff where k = '*' or k = any(keys))
      -- full_access = every action EXCEPT the ones explicitly removed for this person
      or (exists (select 1 from eff where k = 'full_access')
          and exists (select 1 from unnest(keys) u(k) where u.k not in (select key from denied)));
$function$;

-- ── auth_has_store_capability ──
CREATE OR REPLACE FUNCTION public.auth_has_store_capability(p_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select s.id, s.role_id, s.organization_id from public.staff s where s.auth_user_id = auth.uid() limit 1
  )
  select exists (
      select 1 from public.role_permissions rp, me
       where rp.role_id = me.role_id and rp.organization_id = me.organization_id
         and (rp.permission_key = '*'
              or (rp.permission_key = p_key
                  and not exists (select 1 from public.staff_access_overrides o
                                   where o.staff_id = me.id and o.kind = 'permission'
                                     and o.key = p_key and o.effect = 'deny')))
    )
    or exists (
      select 1 from public.staff_access_overrides o, me
       where o.staff_id = me.id and o.kind = 'permission' and o.key = p_key and o.effect = 'grant'
    );
$function$;

-- ── chain_link_ticket ──
CREATE OR REPLACE FUNCTION public.chain_link_ticket(p_ticket text, p_lead uuid DEFAULT NULL::uuid, p_job uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me     uuid := public.auth_staff_id();
  v_t    record;
  v_job  public.field_jobs;
  v_lead public.leads;
  v_lid  uuid := p_lead;
  v_job_ok boolean := false;
  v_lead_ok boolean := false;
begin
  if auth.uid() is null or me is null or p_ticket is null or p_ticket = '' then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;

  select id, organization_id, created_by into v_t from public.tickets
   where id = p_ticket and organization_id = public.auth_org_id();
  if v_t.id is null or not public.auth_member_of_org(v_t.organization_id) then
    return jsonb_build_object('ok', false, 'reason', 'ticket_not_found');
  end if;
  if v_t.created_by is distinct from me and not coalesce(public.auth_has_any(array[
       'create_ticket','manage_repair_jobs','leads_push_to_ticket','field_push_to_ticket','manage_field_jobs','leads_edit','manage_sales']), false) then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;

  -- Field job (and the lead it came from).
  if p_job is not null then
    select * into v_job from public.field_jobs where id = p_job and organization_id = v_t.organization_id;
    if found then
      -- may the caller act on this job? (its Ninja, its store, or a field key)
      v_job_ok := coalesce(
           public.auth_branch_visible(v_job.branch_id)
        or exists (select 1 from public.field_trips ft where ft.job_id = v_job.id and ft.ninja_id = me)
        or public.auth_has_any(array['manage_field_jobs','field_push_to_ticket','view_field_jobs']), false);
      if v_job_ok then
        update public.field_jobs set linked_ticket_id = coalesce(nullif(linked_ticket_id, ''), p_ticket) where id = v_job.id;
        if v_lid is null then v_lid := public.field_try_uuid(v_job.lead_id); end if;
      end if;
    end if;
  end if;

  -- Lead.
  if v_lid is not null then
    select * into v_lead from public.leads where id = v_lid and deleted_at is null and organization_id = v_t.organization_id;
    if found then
      v_lead_ok := coalesce(public.lead_store_bucket_visible(v_lead)
        or (v_job_ok and public.field_try_uuid(v_job.lead_id) = v_lead.id)
        or (public.auth_has_any(array['leads_push_to_ticket']) and public.auth_branch_visible(coalesce(v_lead.assigned_store_id, v_lead.branch_id))), false);
      if v_lead_ok then
        begin
          update public.leads
             set linked_ticket_id  = coalesce(nullif(linked_ticket_id, ''), p_ticket),
                 conversion_source = coalesce(nullif(conversion_source, ''), 'ticket')
           where id = v_lead.id;
        exception when others then
          -- e.g. the qualification gate (0060): never block the ticket because of the lead.
          raise notice 'chain_link_ticket: lead not linked: %', sqlerrm;
          v_lead_ok := false;
        end;
        if v_lead_ok and not exists (select 1 from public.lead_conversion_history h
                where h.lead_id = v_lead.id and h.event_type = 'ticket_created' and h.target_id = p_ticket) then
          insert into public.lead_conversion_history (organization_id, branch_id, lead_id, event_type, target_type, target_id, note)
          values (v_lead.organization_id, v_lead.branch_id, v_lead.id, 'ticket_created', 'ticket', p_ticket, p_ticket);
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'ticket', p_ticket,
    'job', case when v_job_ok then v_job.id end, 'job_no', case when v_job_ok then v_job.job_no end,
    'lead', case when v_lead_ok then v_lead.id end, 'lead_no', case when v_lead_ok then v_lead.lead_no end);
end;
$function$;

-- ── consume_invoice_line_stock ──
DROP FUNCTION IF EXISTS public.consume_invoice_line_stock(text,text,text,numeric);
CREATE FUNCTION public.consume_invoice_line_stock(p_invoice_id text, p_line_id text, p_item_id text, p_qty numeric, p_org uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org    uuid;
  v_branch uuid;
  v_store  text;
  v_key    text := 'invoice:' || p_invoice_id || ':line:' || p_line_id;
  v_doc    text;
begin
  if p_qty is null or p_qty <= 0 then return false; end if;

  select organization_id, branch_id, store into v_org, v_branch, v_store
  from public.inventory_items
  where id = p_item_id and organization_id = public.tenant_resolve_org(p_org);
  if v_org is null then
    raise exception 'consume_invoice_line_stock: item % not found', p_item_id using errcode = '23503';
  end if;

  -- Idempotency claim FIRST: if this fulfilment key already exists, the line was
  -- already consumed (by a prior finalize, a retry, or the linked ticket path
  -- that logged it) — do nothing. The PK conflict makes concurrent finalizes
  -- safe (only one wins the insert).
  begin
    insert into public.stock_consumption_log
      (fulfillment_key, organization_id, branch_id, invoice_id, line_id, item_id, qty)
    values
      (v_key, v_org, v_branch, p_invoice_id, p_line_id, p_item_id, p_qty);
  exception when unique_violation then
    return false;  -- already consumed → no second deduction
  end;

  v_doc := 'MOV-SALE-' || replace(gen_random_uuid()::text, '-', '');

  -- Outward quantity movement (single movement per fulfilment line).
  insert into public.stock_movements
    (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
  values
    (v_doc, v_org, v_branch, v_store, 'Sold / Invoiced', p_qty, to_char(now(), 'DD/MM/YYYY'), '', 'Outward', 'completed', p_item_id);

  -- Deplete oldest cost layers so the weighted-average reflects remaining stock.
  perform public.inventory_deplete_layers(p_item_id, p_qty, v_org);

  -- Lower the master balance (never below zero).
  update public.inventory_items
     set current_stock = greatest(coalesce(current_stock, 0) - p_qty, 0), updated_at = now()
   where id = p_item_id and organization_id = v_org;

  return true;
end;
$function$;
revoke all on function public.consume_invoice_line_stock(text,text,text,numeric,uuid) from public, anon;
grant execute on function public.consume_invoice_line_stock(text,text,text,numeric,uuid) to authenticated, service_role;

-- ── consume_units_fifo ──
DROP FUNCTION IF EXISTS public.consume_units_fifo(text,integer,text,text,text);
CREATE FUNCTION public.consume_units_fifo(p_item_id text, p_qty integer, p_status text, p_ref text, p_ref_type text DEFAULT NULL::text, p_org uuid DEFAULT NULL::uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org    uuid;
  v_track  boolean;
  v_done   integer;
  v_need   integer;
  v_codes  text[];
begin
  if p_status not in ('installed','sold') then
    raise exception 'unit_status_invalid' using errcode = '22023';
  end if;
  if coalesce(p_qty, 0) < 1 or coalesce(p_ref, '') = '' then
    return array[]::text[];
  end if;
  select organization_id, track_units into v_org, v_track from public.inventory_items
   where id = p_item_id and organization_id = public.tenant_resolve_org(p_org);
  if v_org is null then
    raise exception 'item_not_found' using errcode = 'P0002';
  end if;
  -- End users must hold an inventory-touching key and belong to the item's org.
  -- The service role (finalize route) has no end-user JWT.
  if auth.uid() is not null then
    if v_org <> public.auth_org_id()
       or not coalesce(public.auth_has_any(array['manage_inventory','adjust_stock','manage_purchases','create_item','edit_item','manage_repair_jobs','manage_invoices','use_pos','manage_sales','view_inventory']), false) then
      raise exception 'unit_consume_forbidden' using errcode = '42501';
    end if;
  end if;
  if not coalesce(v_track, false) then
    return array[]::text[];
  end if;

  -- Idempotent: units already taken for this ticket / invoice count toward the quantity.
  select count(*) into v_done from public.inventory_serials
   where organization_id = v_org and item_id = p_item_id and ticket_id = p_ref and status in ('installed','sold');
  v_need := p_qty - v_done;
  if v_need > 0 then
    with pick as (
      select id from public.inventory_serials
       where organization_id = v_org and item_id = p_item_id and status = 'in_stock'
       order by created_at, length(coalesce(unit_code, '')), unit_code
       limit v_need
       for update skip locked
    )
    update public.inventory_serials s
       set status = p_status, ticket_id = p_ref, used_at = now(), used_ref_type = p_ref_type, updated_at = now()
      from pick where s.id = pick.id;
  end if;
  select coalesce(array_agg(unit_code order by created_at, length(coalesce(unit_code, '')), unit_code), array[]::text[]) into v_codes
    from public.inventory_serials where organization_id = v_org and item_id = p_item_id and ticket_id = p_ref and status in ('installed','sold');
  return v_codes;
end;
$function$;
revoke all on function public.consume_units_fifo(text,integer,text,text,text,uuid) from public, anon;
grant execute on function public.consume_units_fifo(text,integer,text,text,text,uuid) to authenticated, service_role;

-- ── field_ninja_assignable ──
CREATE OR REPLACE FUNCTION public.field_ninja_assignable(p_staff uuid, p_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.staff s
     where s.id = p_staff and s.organization_id = p_org and coalesce(s.status,'active') = 'active'
       and exists (select 1 from public.role_permissions rp where rp.role_id = s.role_id and rp.organization_id = s.organization_id
                    and rp.permission_key in ('update_pickup','update_drop','manage_field_jobs','full_access','*')));
$function$;

-- ── field_ninja_eligible ──
CREATE OR REPLACE FUNCTION public.field_ninja_eligible(p_staff uuid, p_org uuid, p_branch uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.staff s
     where s.id = p_staff and s.organization_id = p_org and coalesce(s.status,'active') = 'active'
       and exists (select 1 from public.role_permissions rp where rp.role_id = s.role_id and rp.organization_id = s.organization_id
                    and rp.permission_key in ('update_pickup','update_drop','manage_field_jobs','full_access','*'))
       and (p_branch is null or s.branch_id = p_branch
            or exists (select 1 from public.user_stores us where us.staff_id = s.id and us.branch_id = p_branch and coalesce(us.status,'active') = 'active')
            or exists (select 1 from public.role_permissions r2 where r2.role_id = s.role_id and r2.organization_id = s.organization_id and r2.permission_key in ('multi_store_access','full_access','*'))));
$function$;

-- ── field_ops_staff_with ──
CREATE OR REPLACE FUNCTION public.field_ops_staff_with(p_org uuid, p_branch uuid, p_keys text[])
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select distinct s.id
    from public.staff s
    join public.role_permissions rp on rp.role_id = s.role_id and rp.organization_id = s.organization_id
   where s.organization_id = p_org
     and coalesce(s.status, 'active') = 'active'
     and rp.permission_key = any (p_keys || array['full_access','*'])
     and (p_branch is null or s.branch_id = p_branch
          or exists (select 1 from public.role_permissions r2 where r2.role_id = s.role_id and r2.organization_id = s.organization_id and r2.permission_key in ('multi_store_access','full_access','*'))
          or exists (select 1 from public.user_stores us where us.staff_id = s.id and us.branch_id = p_branch and coalesce(us.status,'active') = 'active'))
   limit 30;
$function$;

-- ── inv_usage_customer_return_trg ──
CREATE OR REPLACE FUNCTION public.inv_usage_customer_return_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  it public.inventory_items;
  v_ticket text;
  v_by uuid;
begin
  if tg_op = 'UPDATE' then
    update public.inventory_usage
       set restocked = (new.restocked_at is not null),
           note = case when new.restocked_at is not null then 'Restocked' else note end
     where organization_id = new.organization_id and source_key = 'return:' || new.id::text;
    return new;
  end if;
  if new.sku is null or coalesce(new.return_qty, 0) <= 0 or coalesce(new.returned, true) = false then return new; end if;
  select * into it from public.inventory_items where id = new.sku and organization_id = new.organization_id;
  if not found then return new; end if;
  select ticket_id into v_ticket from public.invoices where id = new.invoice_id and organization_id = new.organization_id;
  v_by := new.received_by;
  insert into public.inventory_usage
    (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, ticket_id, invoice_id, return_id,
     used_by, used_by_name, restocked, note, source_key, occurred_at)
  values
    (new.organization_id, coalesce(new.branch_id, it.branch_id), it.id, it.name, coalesce(it.item_kind, 'part'), 'customer_return', 'in', new.return_qty,
     public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), v_ticket, new.invoice_id, new.id::text, v_by,
     coalesce(nullif(new.received_by_name, ''), public.iu_staff_name(v_by)), new.restocked_at is not null,
     coalesce(new.return_no, ''), 'return:' || new.id::text, coalesce(new.received_at, now()))
  on conflict (organization_id, source_key) do nothing;
  return new;
end;
$function$;

-- ── inv_usage_log_invoice ──
DROP FUNCTION IF EXISTS public.inv_usage_log_invoice(text,uuid,timestamp with time zone,boolean);
CREATE FUNCTION public.inv_usage_log_invoice(p_invoice_id text, p_actor uuid DEFAULT NULL::uuid, p_occurred timestamp with time zone DEFAULT now(), p_backfill boolean DEFAULT false, p_org uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  i       public.invoices;
  it      public.inventory_items;
  r       record;
  v_raw   jsonb;
  v_arr   jsonb;
  v_lines jsonb;
  v_actor uuid;
  v_qty   numeric;
  v_have  numeric;
  v_codes text[];
  n       integer := 0;
begin
  select * into i from public.invoices
   where id = p_invoice_id and organization_id = public.tenant_resolve_org(p_org) and deleted_at is null;
  if not found then return 0; end if;
  if auth.uid() is not null and not (public.auth_member_of_org(i.organization_id) and public.auth_branch_visible(i.branch_id)) then
    raise exception 'inventory_usage_forbidden' using errcode = '42501';
  end if;
  v_actor := coalesce(p_actor, public.auth_staff_id(), i.created_by);
  v_raw := i.devices;
  v_arr := case when jsonb_typeof(v_raw) = 'object' then coalesce(v_raw -> 'records', '[]'::jsonb)
                when jsonb_typeof(v_raw) = 'array' then v_raw else '[]'::jsonb end;
  if jsonb_array_length(v_arr) > 0 then
    select coalesce(jsonb_agg(pp), '[]'::jsonb) into v_lines
      from jsonb_array_elements(v_arr) d, jsonb_array_elements(coalesce(d -> 'parts', '[]'::jsonb)) pp;
  else
    v_lines := case when jsonb_typeof(i.items) = 'array' then i.items else '[]'::jsonb end;
  end if;
  for r in
    select p ->> 'sku' as item_id, sum(coalesce((p ->> 'qty')::numeric, 0)) as q, bool_or(p ->> 'kind' = 'service') as svc
      from jsonb_array_elements(v_lines) p
     where nullif(p ->> 'sku', '') is not null
     group by 1
  loop
    select * into it from public.inventory_items where id = r.item_id and organization_id = i.organization_id;
    continue when not found;
    if i.ticket_id is null then
      if coalesce(it.item_kind, 'part') = 'service' or r.svc then
        v_qty := r.q;
      else
        select coalesce(sum(qty), 0) into v_qty from public.stock_consumption_log where organization_id = i.organization_id and invoice_id = i.id and item_id = it.id;
      end if;
    else
      select coalesce(sum(qty), 0) into v_have from public.inventory_usage
        where organization_id = i.organization_id and ticket_id = i.ticket_id and item_id = it.id and event = 'ticket_use';
      v_qty := r.q - v_have;
    end if;
    continue when v_qty is null or v_qty <= 0;
    select coalesce(array_agg(unit_code order by unit_code), '{}') into v_codes
      from public.inventory_serials where organization_id = i.organization_id and item_id = it.id and ticket_id = i.id;
    insert into public.inventory_usage
      (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, ticket_id, invoice_id, unit_codes,
       used_by, used_by_name, backfilled, source_key, occurred_at)
    values
      (i.organization_id, i.branch_id, it.id, it.name, case when coalesce(it.item_kind, 'part') = 'service' or r.svc then 'service' else 'part' end,
       'invoice_sale', 'out', v_qty, public.iu_uom(case when coalesce(it.item_kind, 'part') = 'service' or r.svc then 'service' else 'part' end, it.uom),
       i.ticket_id, i.id, coalesce(v_codes, '{}'), v_actor, public.iu_staff_name(v_actor), p_backfill,
       'invoice:' || i.id || ':item:' || it.id, p_occurred)
    on conflict (organization_id, source_key) do update
      set qty = excluded.qty, unit_codes = excluded.unit_codes;
    n := n + 1;
  end loop;
  if i.ticket_id is not null then
    update public.inventory_usage set invoice_id = i.id
     where organization_id = i.organization_id and ticket_id = i.ticket_id and event = 'ticket_use' and invoice_id is null;
  end if;
  return n;
end;
$function$;
revoke all on function public.inv_usage_log_invoice(text,uuid,timestamp with time zone,boolean,uuid) from public, anon;
grant execute on function public.inv_usage_log_invoice(text,uuid,timestamp with time zone,boolean,uuid) to authenticated, service_role;

-- ── inv_usage_log_ticket ──
DROP FUNCTION IF EXISTS public.inv_usage_log_ticket(text,timestamp with time zone,boolean);
CREATE FUNCTION public.inv_usage_log_ticket(p_ticket_id text, p_occurred timestamp with time zone DEFAULT now(), p_backfill boolean DEFAULT false, p_org uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t       public.tickets;
  it      public.inventory_items;
  r       record;
  v_arr   jsonb;
  v_actor uuid;
  v_codes text[];
  n       integer := 0;
begin
  select * into t from public.tickets
   where id = p_ticket_id and organization_id = public.tenant_resolve_org(p_org);
  if not found then return 0; end if;
  if auth.uid() is not null and not (public.auth_member_of_org(t.organization_id) and public.auth_branch_visible(t.branch_id)) then
    raise exception 'inventory_usage_forbidden' using errcode = '42501';
  end if;
  v_actor := coalesce(public.auth_staff_id(), t.created_by);
  if jsonb_typeof(t.devices) = 'array' and jsonb_array_length(t.devices) > 0 then
    select coalesce(jsonb_agg(pp), '[]'::jsonb) into v_arr
      from jsonb_array_elements(t.devices) d, jsonb_array_elements(coalesce(d -> 'parts', '[]'::jsonb)) pp;
  else
    v_arr := case when jsonb_typeof(t.parts) = 'array' then t.parts else '[]'::jsonb end;
  end if;
  for r in
    select p ->> 'inventoryId' as item_id, sum(coalesce((p ->> 'qty')::numeric, 0)) as q
      from jsonb_array_elements(v_arr) p
     where p ->> 'status' = 'used' and nullif(p ->> 'inventoryId', '') is not null
     group by 1
  loop
    continue when r.q is null or r.q <= 0;
    select * into it from public.inventory_items where id = r.item_id and organization_id = t.organization_id;
    continue when not found;
    select coalesce(array_agg(unit_code order by unit_code), '{}') into v_codes
      from public.inventory_serials where organization_id = t.organization_id and item_id = it.id and ticket_id = t.id;
    insert into public.inventory_usage
      (organization_id, branch_id, item_id, item_name, item_kind, event, direction, qty, uom, ticket_id, unit_codes,
       used_by, used_by_name, technician, backfilled, source_key, occurred_at)
    values
      (t.organization_id, t.branch_id, it.id, it.name, coalesce(it.item_kind, 'part'), 'ticket_use', 'out', r.q,
       public.iu_uom(coalesce(it.item_kind, 'part'), it.uom), t.id, coalesce(v_codes, '{}'), v_actor, public.iu_staff_name(v_actor),
       coalesce(t.technician, ''), p_backfill, 'ticket:' || t.id || ':item:' || it.id, p_occurred)
    on conflict (organization_id, source_key) do update
      set qty = excluded.qty, unit_codes = excluded.unit_codes;
    n := n + 1;
    -- An invoice that was finalized BEFORE the ticket parts were used logged these as invoice_sale; the ticket owns them now.
    delete from public.inventory_usage
     where organization_id = t.organization_id and event = 'invoice_sale' and ticket_id = t.id and item_id = it.id and qty <= r.q;
  end loop;
  -- Tie the ticket's usage to the invoice billed for it.
  update public.inventory_usage u set invoice_id = i.id
    from (select id from public.invoices where organization_id = t.organization_id and ticket_id = t.id and deleted_at is null order by created_at limit 1) i
   where u.organization_id = t.organization_id and u.ticket_id = t.id and u.event = 'ticket_use' and u.invoice_id is null;
  return n;
end;
$function$;
revoke all on function public.inv_usage_log_ticket(text,timestamp with time zone,boolean,uuid) from public, anon;
grant execute on function public.inv_usage_log_ticket(text,timestamp with time zone,boolean,uuid) to authenticated, service_role;

-- ── inventory_item_costs_scope_guard ──
CREATE OR REPLACE FUNCTION public.inventory_item_costs_scope_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_item_org uuid;
begin
  select organization_id into v_item_org
  from public.inventory_items
   where id = new.item_id and organization_id = coalesce(new.organization_id, public.auth_org_id());

  if v_item_org is null then
    raise exception 'inventory_item_costs: parent item % not found', new.item_id
      using errcode = '23503';
  end if;

  -- Authoritatively stamp org from the parent; a mismatch supplied by the
  -- caller is a hard error, never silently accepted.
  if new.organization_id is null then
    new.organization_id := v_item_org;
  elsif new.organization_id is distinct from v_item_org then
    raise exception 'inventory_item_costs: organization_id % does not match parent item org %',
      new.organization_id, v_item_org using errcode = '42501';
  end if;

  -- The org-level default cost row is branch-agnostic (branch_id NULL, §9.4).
  new.branch_id := null;
  return new;
end;
$function$;

-- ── inventory_items_sync_price_list_trg ──
CREATE OR REPLACE FUNCTION public.inventory_items_sync_price_list_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform set_config('app.price_source', 'inventory', true);
  perform public.sync_price_list_for_item(new.id, new.organization_id);
  perform set_config('app.price_source', '', true);
  return new;
end $function$;

-- ── inventory_layer_sets_latest_cost ──
CREATE OR REPLACE FUNCTION public.inventory_layer_sets_latest_cost()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid;
begin
  if new.source not in ('purchase', 'opening') or coalesce(new.unit_cost, 0) <= 0 then
    return new;
  end if;
  select organization_id into v_org from public.inventory_items
   where id = new.item_id and organization_id = new.organization_id;
  if v_org is null then
    return new;
  end if;
  perform set_config('app.cost_source', new.source, true);
  insert into public.inventory_item_costs (item_id, organization_id, branch_id, cost_price, standard_labour_cost, cost_configured, updated_at, updated_by)
  values (new.item_id, v_org, null, new.unit_cost, 0, true, now(), public.auth_staff_id())
  on conflict (organization_id, item_id) do update
     set cost_price      = excluded.cost_price,
         cost_configured = true,
         updated_at      = now(),
         updated_by      = excluded.updated_by;
  perform set_config('app.cost_source', '', true);
  return new;
end $function$;

-- ── inventory_stock_layers_scope_guard ──
CREATE OR REPLACE FUNCTION public.inventory_stock_layers_scope_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_item_org    uuid;
  v_item_branch uuid;
begin
  select organization_id, branch_id into v_item_org, v_item_branch
  from public.inventory_items
   where id = new.item_id and organization_id = coalesce(new.organization_id, public.auth_org_id());

  if v_item_org is null then
    raise exception 'inventory_stock_layers: parent item % not found', new.item_id
      using errcode = '23503';
  end if;

  if new.organization_id is null then
    new.organization_id := v_item_org;
  elsif new.organization_id is distinct from v_item_org then
    raise exception 'inventory_stock_layers: organization_id % does not match parent item org %',
      new.organization_id, v_item_org using errcode = '42501';
  end if;

  -- A stock layer is a per-store physical receipt. Default the layer branch to
  -- the item's own stock branch when the caller leaves it blank; a non-null
  -- branch that contradicts the item's branch is rejected (a layer can only be
  -- received into the item's store). When the item itself is branchless
  -- (org-wide), any authorized branch is allowed through RLS.
  if new.branch_id is null then
    new.branch_id := v_item_branch;
  elsif v_item_branch is not null and new.branch_id is distinct from v_item_branch then
    raise exception 'inventory_stock_layers: branch_id % does not match parent item branch %',
      new.branch_id, v_item_branch using errcode = '42501';
  end if;

  return new;
end;
$function$;

-- ── inventory_units_follow_stock ──
CREATE OR REPLACE FUNCTION public.inventory_units_follow_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_in     integer;
  v_excess integer;
begin
  select count(*) into v_in from public.inventory_serials
   where organization_id = new.organization_id and item_id = new.id and status = 'in_stock';
  v_excess := v_in - greatest(coalesce(new.current_stock, 0), 0)::integer;
  if v_excess > 0 then
    update public.inventory_serials s
       set status = 'removed', used_at = now(), updated_at = now(),
           notes = case when coalesce(s.notes, '') = '' then 'Stock reduced without a linked sale or ticket' else s.notes end
     where s.id in (
       select id from public.inventory_serials
        where organization_id = new.organization_id and item_id = new.id and status = 'in_stock'
        order by created_at, length(coalesce(unit_code, '')), unit_code
        limit v_excess
     );
  end if;
  return null;
end;
$function$;

-- ── invoice_item_returns_guard ──
CREATE OR REPLACE FUNCTION public.invoice_item_returns_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me          uuid := public.auth_staff_id();
  v_me_name     text;
  v_prior       numeric;
  v_invoiced    numeric;
begin
  if auth.uid() is null then
    if tg_op = 'INSERT' and new.return_no is null then
      new.return_no := public.next_item_return_id(new.organization_id);
    end if;
    return new;
  end if;

  select name into v_me_name from public.staff where id = v_me;

  if tg_op = 'INSERT' then
    new.received_by      := coalesce(new.received_by, v_me);
    new.received_by_name := coalesce(new.received_by_name, v_me_name);
    if new.return_no is null then
      new.return_no := public.next_item_return_id(new.organization_id);
    end if;
    if not public.auth_has_any(array['returns_accept', 'returns_restock', 'adjust_stock', 'approve_inventory', 'manage_inventory', 'manage_refunds']) then
      raise exception 'return_accept_forbidden: you are not allowed to record customer returns'
        using errcode = '42501';
    end if;
    -- Qty-over-return guard: return_qty must not exceed invoiced qty − prior
    -- accepted returns for the same (invoice_id, line_id). line_id null (whole
    -- device / service) is not qty-bounded here (there is no invoiced qty).
    if new.line_id is not null and coalesce(new.return_qty, 0) > 0 then
      -- Prior accepted returns on the same line (exclude this row; non-reversed).
      select coalesce(sum(return_qty), 0) into v_prior
      from public.invoice_item_returns
      where organization_id = new.organization_id and invoice_id = new.invoice_id and line_id = new.line_id;
      -- Invoiced qty for the line: read from the invoice's JSONB devices/items.
      v_invoiced := public.invoice_line_qty(new.invoice_id, new.line_id, new.organization_id);
      if v_invoiced > 0 and (v_prior + coalesce(new.return_qty, 0)) > v_invoiced then
        raise exception 'return_exceeds_qty: the returned quantity exceeds the invoiced quantity minus prior returns'
          using errcode = '23514';
      end if;
    end if;
    -- A return created directly as a completed restock needs the restock key.
    if new.disposition = 'restock' and new.disposition_status = 'completed'
       and not public.auth_has_any(array['returns_restock', 'approve_inventory', 'manage_inventory']) then
      raise exception 'return_restock_forbidden: you are not allowed to restock returned items'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- UPDATE path: immutable identity.
  new.id              := old.id;
  new.organization_id := old.organization_id;
  new.invoice_id      := old.invoice_id;
  new.return_no       := old.return_no;

  -- A disposition reaching completed=restock needs the restock capability.
  if new.disposition_status = 'completed' and old.disposition_status <> 'completed'
     and new.disposition = 'restock'
     and not public.auth_has_any(array['returns_restock', 'approve_inventory', 'manage_inventory']) then
    raise exception 'return_restock_forbidden: you are not allowed to restock returned items'
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- ── invoice_line_costs_scope_guard ──
CREATE OR REPLACE FUNCTION public.invoice_line_costs_scope_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_inv_org    uuid;
  v_inv_branch uuid;
begin
  select organization_id, branch_id into v_inv_org, v_inv_branch
  from public.invoices
   where id = new.invoice_id and organization_id = coalesce(new.organization_id, public.auth_org_id());
  if v_inv_org is null then
    raise exception 'invoice_line_costs: parent invoice % not found', new.invoice_id
      using errcode = '23503';
  end if;
  -- Org is ALWAYS stamped authoritatively from the parent invoice; a non-null
  -- client value that disagrees is a hard error (never silently accepted).
  if new.organization_id is null then
    new.organization_id := v_inv_org;
  elsif new.organization_id is distinct from v_inv_org then
    raise exception 'invoice_line_costs: organization_id % does not match parent invoice org %',
      new.organization_id, v_inv_org using errcode = '42501';
  end if;
  -- Branch is ALWAYS the parent invoice's branch. Previously a non-null child
  -- branch different from the invoice's was accepted, letting a cost holder in
  -- branch B bind a branch-B snapshot to a branch-A invoice and alter its
  -- profitability without invoice access (review finding #5). We now REJECT any
  -- non-null branch that differs from the parent and otherwise stamp the
  -- parent's branch — the snapshot can never carry a branch the invoice doesn't.
  if new.branch_id is null then
    new.branch_id := v_inv_branch;
  elsif new.branch_id is distinct from v_inv_branch then
    raise exception 'invoice_line_costs: branch_id % does not match parent invoice branch %',
      new.branch_id, v_inv_branch using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- ── invoice_refunds_guard ──
CREATE OR REPLACE FUNCTION public.invoice_refunds_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me        uuid := public.auth_staff_id();
  v_me_name   text;
  v_base      numeric;
  v_reserved  numeric;
  v_processing boolean;
  v_reversing  boolean;
begin
  -- Service-role / server writes (migrations, admin client) bypass user checks
  -- but still stamp the refund_no + org immutability on insert.
  if auth.uid() is null then
    if tg_op = 'INSERT' and new.refund_no is null then
      new.refund_no := public.next_refund_id(new.organization_id);
    end if;
    return new;
  end if;

  select name into v_me_name from public.staff where id = v_me;

  if tg_op = 'INSERT' then
    -- Server-owned identity + reference.
    new.initiated_by      := v_me;
    new.initiated_by_name := v_me_name;
    new.initiated_at      := now();
    if new.refund_no is null then
      new.refund_no := public.next_refund_id(new.organization_id);
    end if;

    -- Mandatory reason.
    if coalesce(btrim(new.reason_code), '') = '' then
      raise exception 'refund_reason_required: a refund reason is mandatory'
        using errcode = '23514';
    end if;

    -- Capability to initiate.
    if not public.auth_has_any(array['refunds_initiate', 'refunds_process', 'manage_refunds']) then
      raise exception 'refund_initiate_forbidden: you are not allowed to initiate refunds'
        using errcode = '42501';
    end if;
    -- Marking a refund succeeded directly (manual path) needs the process key.
    if new.status = 'succeeded'
       and not public.auth_has_any(array['refunds_process', 'manage_refunds']) then
      raise exception 'refund_process_forbidden: you are not allowed to process refunds'
        using errcode = '42501';
    end if;

    -- Eligibility (reads real money state, not the status label).
    v_base := public.invoice_refundable_base(new.invoice_id, new.organization_id);  -- takes the for-update lock
    if v_base <= 0 then
      raise exception 'refund_not_eligible: this invoice is not eligible for a monetary refund (proforma/draft/cancelled/unpaid)'
        using errcode = '23514';
    end if;

    -- Over-refund guard: Σ refund_amount in (succeeded,pending,processing) for
    -- the invoice, INCLUDING this new row, must not exceed the settled base.
    select coalesce(sum(refund_amount), 0) into v_reserved
    from public.invoice_refunds
    where organization_id = new.organization_id and invoice_id = new.invoice_id
      and status in ('succeeded', 'pending', 'processing');
    if (v_reserved + coalesce(new.refund_amount, 0)) > (v_base + 0.01) then
      raise exception 'refund_exceeds_balance: the refund exceeds the invoice''s remaining refundable balance'
        using errcode = '23514';
    end if;
    return new;
  end if;

  -- UPDATE path -------------------------------------------------------------
  -- Immutable identity + lineage.
  new.id              := old.id;
  new.organization_id := old.organization_id;
  new.invoice_id      := old.invoice_id;
  new.refund_no       := old.refund_no;
  new.initiated_by    := old.initiated_by;
  new.initiated_by_name := old.initiated_by_name;
  new.initiated_at    := old.initiated_at;

  v_processing := new.status is distinct from old.status
                  and old.status in ('pending', 'processing')
                  and new.status in ('succeeded', 'failed');
  v_reversing  := new.status is distinct from old.status and new.status = 'reversed';

  if v_processing then
    if new.status = 'succeeded'
       and not public.auth_has_any(array['refunds_process', 'manage_refunds']) then
      raise exception 'refund_process_forbidden: you are not allowed to settle refunds'
        using errcode = '42501';
    end if;
    if new.status = 'succeeded' then
      new.processed_by      := v_me;
      new.processed_by_name := v_me_name;
      new.processed_at      := now();
      -- Re-check the over-refund guard at settlement (realized set + this row).
      v_base := public.invoice_refundable_base(new.invoice_id, new.organization_id);
      select coalesce(sum(refund_amount), 0) into v_reserved
      from public.invoice_refunds
      where organization_id = new.organization_id and invoice_id = new.invoice_id
        and status in ('succeeded', 'pending', 'processing')
        and id <> new.id;
      if (v_reserved + coalesce(new.refund_amount, 0)) > (v_base + 0.01) then
        raise exception 'refund_exceeds_balance: the refund exceeds the invoice''s remaining refundable balance'
          using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  if v_reversing then
    if old.status not in ('succeeded', 'pending', 'processing') then
      raise exception 'refund_reverse_invalid: only an active refund can be reversed'
        using errcode = '23514';
    end if;
    if not public.auth_has_any(array['refunds_approve', 'manage_refunds']) then
      raise exception 'refund_reverse_forbidden: you are not allowed to reverse refunds'
        using errcode = '42501';
    end if;
    new.reversed_by  := v_me;
    new.reversed_at  := now();
    return new;
  end if;

  -- Approver column is only settable by a non-initiator holding refunds_approve.
  if new.approved_by is distinct from old.approved_by and new.approved_by is not null then
    if new.initiated_by = v_me then
      raise exception 'refund_self_approval_forbidden: you cannot approve your own refund'
        using errcode = '42501';
    end if;
    if not public.auth_has_any(array['refunds_approve', 'manage_refunds']) then
      raise exception 'refund_approve_forbidden: you are not allowed to approve refunds'
        using errcode = '42501';
    end if;
    new.approved_by      := v_me;
    new.approved_by_name := v_me_name;
    new.approved_at      := now();
  end if;

  -- A succeeded/failed/reversed refund's money fields are locked (immutable).
  if old.status in ('succeeded', 'failed', 'reversed')
     and (new.refund_amount is distinct from old.refund_amount
          or new.refund_net is distinct from old.refund_net
          or new.refund_tax is distinct from old.refund_tax) then
    raise exception 'refund_locked: a settled/failed/reversed refund amount is immutable'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

-- ── lead_agent_eligible ──
CREATE OR REPLACE FUNCTION public.lead_agent_eligible(p_staff_id uuid, p_branch_id uuid, p_org_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.staff s
    where s.id = p_staff_id
      and coalesce(s.status, 'active') = 'active'
      and (p_org_id is null or s.organization_id = p_org_id)
      and exists (
        select 1 from public.role_permissions rp
        where rp.role_id = s.role_id and rp.organization_id = s.organization_id and rp.permission_key = 'leads_sales_agent'
      )
      and (p_branch_id is null or p_branch_id = any(public.staff_store_ids(s.id)))
  );
$function$;

-- ── lead_push_link_ticket ──
CREATE OR REPLACE FUNCTION public.lead_push_link_ticket(p_lead uuid, p_ticket text, p_label text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_l public.leads;
begin
  if auth.uid() is null or p_ticket is null or p_ticket = '' then return false; end if;
  select * into v_l from public.leads where id = p_lead and deleted_at is null;
  if not found then return false; end if;
  -- Same rule as the UI: needs a Ticket-creating key AND must be able to see the
  -- lead (store bucket, ordinary visibility, or the Store Manager read scope).
  if not coalesce(public.auth_has_any(array[
        'create_ticket','manage_repair_jobs','leads_push_to_ticket','leads_edit','manage_sales','full_access']), false) then
    return false;
  end if;
  if not (coalesce(public.lead_store_bucket_visible(v_l), false)
          or (coalesce(public.auth_has_any(array['leads_push_to_ticket']), false)
              and public.auth_member_of_org(v_l.organization_id)
              and (public.auth_branch_visible(v_l.branch_id)
                   or (v_l.assigned_store_id is not null and public.auth_branch_visible(v_l.assigned_store_id))))) then
    return false;
  end if;

  -- The ticket must exist in the lead's own company.
  if not exists (select 1 from public.tickets x
                  where x.id = p_ticket and x.organization_id = v_l.organization_id) then
    return false;
  end if;
  update public.leads
     set linked_ticket_id  = coalesce(nullif(linked_ticket_id, ''), p_ticket),
         conversion_source = coalesce(nullif(conversion_source, ''), 'ticket')
   where id = p_lead;

  if not exists (select 1 from public.lead_conversion_history h
                  where h.lead_id = p_lead and h.event_type = 'ticket_created' and h.target_id = p_ticket) then
    insert into public.lead_conversion_history (organization_id, branch_id, lead_id, event_type, target_type, target_id, note)
    values (v_l.organization_id, v_l.branch_id, p_lead, 'ticket_created', 'ticket', p_ticket, coalesce(p_label, p_ticket));
  end if;
  return true;
end;
$function$;

-- ── lead_request_handoff ──
CREATE OR REPLACE FUNCTION public.lead_request_handoff(p_lead_id uuid, p_reason text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me     uuid := public.auth_staff_id();
  v_me_nm  text;
  v_l      public.leads;
  v_id     uuid;
  r        record;
begin
  if auth.uid() is null or v_me is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'handoff_reason_required' using errcode = '23514';
  end if;
  select * into v_l from public.leads where id = p_lead_id and deleted_at is null;
  if not found
     or not (public.auth_member_of_org(v_l.organization_id) and public.auth_branch_visible(v_l.branch_id))
     or not (coalesce(public.lead_ordinary_visible(v_l), false)
             or coalesce(public.auth_has_any(array['leads_shared_reference', 'leads_customer_history']), false)) then
    raise exception 'lead_not_found' using errcode = '42501';
  end if;
  if v_l.assigned_user_id = v_me then
    raise exception 'handoff_already_owner' using errcode = '23514';
  end if;
  if v_l.assigned_user_id is null then
    raise exception 'handoff_lead_unassigned' using errcode = '23514';
  end if;
  select s.name into v_me_nm from public.staff s where s.id = v_me;

  insert into public.lead_handoff_requests
    (organization_id, branch_id, lead_id, lead_no, customer_name, owner_staff_id, owner_name,
     requested_by, requested_by_name, reason, note)
  values (v_l.organization_id, v_l.branch_id, v_l.id, v_l.lead_no, v_l.name, v_l.assigned_user_id,
          (select s.name from public.staff s where s.id = v_l.assigned_user_id),
          v_me, v_me_nm, btrim(p_reason), nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_id;

  -- Notify the current owner + managers who can reassign (existing notifications table).
  for r in
    select distinct s.id
    from public.staff s
    where s.organization_id = v_l.organization_id
      and coalesce(s.status, 'active') = 'active'
      and s.id <> v_me
      and ( s.id = v_l.assigned_user_id
            or exists (select 1 from public.role_permissions rp
                        where rp.role_id = s.role_id and rp.organization_id = s.organization_id and rp.permission_key in ('leads_reassign', 'manage_sales'))
          )
      and ( s.id = v_l.assigned_user_id or v_l.branch_id is null
            or v_l.branch_id = any(public.staff_store_ids(s.id)) )
  loop
    insert into public.notifications
      (organization_id, branch_id, kind, title, body, recipient_id, href, reference, dedupe_key)
    values (v_l.organization_id, v_l.branch_id, 'lead_handoff_requested',
            'Handoff requested for ' || coalesce(v_l.lead_no, 'a lead'),
            coalesce(v_me_nm, 'An agent') || ' asked to take over ' || coalesce(v_l.name, 'this lead') || '. Reason: ' || btrim(p_reason),
            r.id, '/leads/' || v_l.id::text, v_l.lead_no, 'handoff:' || v_id::text || ':' || r.id::text)
    on conflict do nothing;
  end loop;

  return jsonb_build_object('id', v_id, 'status', 'pending');
end;
$function$;

-- ── lead_sales_agents ──
CREATE OR REPLACE FUNCTION public.lead_sales_agents(p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(staff_id uuid, name text, avatar_url text, role_id text, role_label text, home_branch_id uuid, store_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select public.auth_org_id()           as org,
           public.auth_can_cross_branch() as xb,
           public.auth_store_ids()        as mine,
           public.auth_has_any(array[
             'leads_view', 'leads_create', 'leads_edit', 'leads_followup',
             'leads_assign', 'leads_reassign', 'leads_performance_view_own',
             'leads_performance_view_all', 'leads_view_all', 'view_sales_reports',
             'manage_reports', 'manage_sales',
             'leads_assign_intake', 'leads_pending_access'
           ]) as may_use_directory
  ),
  agents as (
    select s.id, s.name, s.avatar_url, s.role_id, r.label, s.branch_id,
           public.staff_store_ids(s.id) as ids
    from public.staff s
    join me on s.organization_id = me.org
    left join public.roles r on r.id = s.role_id and r.organization_id = s.organization_id
    where coalesce(s.status, 'active') = 'active'
      and exists (
        select 1 from public.role_permissions rp
        where rp.role_id = s.role_id and rp.organization_id = s.organization_id and rp.permission_key = 'leads_sales_agent'
      )
  )
  select a.id, a.name, a.avatar_url, a.role_id, a.label, a.branch_id,
         case when me.xb then a.ids
              else array(select unnest(a.ids) intersect select unnest(me.mine)) end
  from agents a
  cross join me
  where me.org is not null
    and me.may_use_directory
    and (p_branch_id is null or p_branch_id = any(a.ids))
    and (me.xb or a.ids && me.mine)
    and (me.xb or p_branch_id is null or p_branch_id = any(me.mine))
  order by lower(a.name);
$function$;

-- ── lead_search ──
CREATE OR REPLACE FUNCTION public.lead_search(p_query text, p_entity text DEFAULT 'all'::text, p_limit integer DEFAULT 5, p_offset integer DEFAULT 0, p_status text DEFAULT NULL::text, p_contact_status text DEFAULT NULL::text, p_agent uuid DEFAULT NULL::uuid, p_branch uuid DEFAULT NULL::uuid, p_region text DEFAULT NULL::text, p_source text DEFAULT NULL::text, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date, p_active text DEFAULT 'all'::text, p_sort text DEFAULT 'relevance'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org     uuid := public.auth_org_id();
  v_me      uuid := public.auth_staff_id();
  v_raw     text := btrim(coalesce(p_query, ''));
  v_ql      text := lower(btrim(coalesce(p_query, '')));
  v_digits  text := regexp_replace(btrim(coalesce(p_query, '')), '[^0-9]', '', 'g');
  v_numeric boolean := btrim(coalesce(p_query, '')) ~ '^[+0-9()\s.-]+$';
  v_p10     text;
  v_esc     text;
  v_like    text;
  v_pref    text;
  v_all     boolean;
  v_shared  boolean;
  v_cust    boolean;
  v_cont    boolean;
  v_lim     int  := least(greatest(coalesce(p_limit, 5), 1), 50);
  v_off     int  := greatest(coalesce(p_offset, 0), 0);
  v_ent     text := lower(coalesce(p_entity, 'all'));
  v_empty   jsonb := jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
  v_result  jsonb;
begin
  if auth.uid() is null or v_org is null or v_me is null then
    return jsonb_build_object('forbidden', true);
  end if;
  if not public.auth_has_any(array['leads_search', 'leads_view', 'manage_sales']) then
    return jsonb_build_object('forbidden', true);
  end if;
  if length(v_raw) < 2 then
    return jsonb_build_object('forbidden', false, 'leads', v_empty, 'customers', v_empty,
                              'contacts', v_empty, 'followups', v_empty);
  end if;

  v_p10    := right(v_digits, 10);
  v_esc    := replace(replace(replace(v_ql, '\', '\\'), '%', '\%'), '_', '\_');
  v_like   := '%' || v_esc || '%';
  v_pref   := v_esc || '%';
  v_all    := public.auth_lead_see_all();
  v_shared := public.auth_has_any(array['leads_shared_reference']);
  -- Customer results / Customer history are their own capability (NOT view_customers,
  -- which Sales Agents hold only so Add Lead can de-duplicate customers).
  v_cust   := public.auth_has_any(array['leads_customer_history']);
  v_cont   := public.auth_has_any(array['contacts_view', 'contacts_manage', 'manage_customers']);

  with vis as (
    select l.*,
           (l.converted_at is not null or l.lost_at is not null
            or lower(coalesce(l.status, '')) ~ '(lost|won|converted|closed|not qualified)') as is_closed,
           coalesce(v_all or l.created_by = v_me or l.assigned_to = v_me or l.assigned_user_id = v_me
            or l.follow_up_agent_id = v_me or public.auth_is_lead_followup_agent(l.id), false) as is_ordinary
    from public.leads l
    where l.organization_id = v_org
      and l.deleted_at is null
      and public.auth_branch_visible(l.branch_id)
      and ( v_all or v_shared
            or l.created_by = v_me or l.assigned_to = v_me or l.assigned_user_id = v_me
            or l.follow_up_agent_id = v_me or public.auth_is_lead_followup_agent(l.id) )
  ),
  scored as (
    select v.id, v.customer_id, v.is_closed, v.is_ordinary, split_part(m.ms, '|', 1)::int as score,
           split_part(m.ms, '|', 2) as match_field
    from vis v
    cross join lateral (
      select
        (length(v_digits) >= 10 and (v.mobile_normalized = v_p10
           or public.normalize_customer_mobile(v.alternate_number) = v_p10))            as f_phone_exact,
        (position('@' in v_ql) > 0 and v.email_normalized = v_ql)                       as f_email_exact,
        (v.customer_id is not null and lower(v.customer_id) = v_ql)                     as f_cust_exact,
        (lower(coalesce(v.lead_no, '')) = v_ql)                                         as f_lead_exact,
        (lower(btrim(coalesce(v.name, ''))) = v_ql)                                     as f_name_exact,
        (v_numeric and length(v_digits) between 4 and 9
           and (v.mobile_normalized like '%' || v_digits || '%'
                or public.normalize_customer_mobile(v.alternate_number) like '%' || v_digits || '%')) as f_phone_part,
        (not v_numeric and coalesce(v.email_normalized, '') like v_like)                as f_email_part,
        (lower(coalesce(v.lead_no, '')) like v_like)                                    as f_lead_part,
        (not v_numeric and (lower(coalesce(v.name, '')) like v_pref
                            or lower(coalesce(v.name, '')) like '% ' || v_pref))        as f_name_pref,
        (not v_numeric and lower(coalesce(v.name, '')) like v_like)                     as f_name_part,
        (not v_numeric and (lower(coalesce(v.device, ''))       like v_like
                         or lower(coalesce(v.issue, ''))        like v_like
                         or lower(coalesce(v.category, ''))     like v_like
                         or lower(coalesce(v.lead_category, '')) like v_like
                         or lower(coalesce(v.sub_category, '')) like v_like))           as f_device,
        (not v_numeric and (lower(coalesce(v.assigned_to_name, '')) like v_like
                         or lower(coalesce(v.follow_up_agent, ''))  like v_like
                         or lower(coalesce(v.status, ''))           like v_like
                         or lower(coalesce(v.contact_status, ''))   like v_like
                         or lower(coalesce(v.lead_nature, ''))      like v_like
                         or lower(coalesce(v.result, ''))           like v_like
                         or lower(coalesce(v.region, ''))           like v_like
                         or lower(coalesce(v.source, ''))           like v_like
                         or lower(coalesce(v.capture_channel, ''))  like v_like
                         or lower(coalesce(v.location, ''))         like v_like))        as f_meta,
        (not v_numeric and (lower(coalesce(v.comments, ''))           like v_like
                         or lower(coalesce(v.final_remarks, ''))      like v_like
                         or lower(coalesce(v.follow_up_comments, '')) like v_like))      as f_notes
    ) f
    cross join lateral (
      select case
        when f.f_phone_exact then '100|Mobile Number Match'
        when f.f_email_exact then '96|Email Match'
        when f.f_cust_exact  then '92|Customer ID Match'
        when f.f_lead_exact  then '90|Lead ID Match'
        when f.f_name_exact  then '85|Name Match'
        when f.f_phone_part  then '70|Mobile Number Match'
        when f.f_email_part  then '68|Email Match'
        when f.f_lead_part   then '66|Lead ID Match'
        when f.f_name_pref   then '60|Name Match'
        when f.f_name_part   then '50|Name Match'
        when f.f_device      then '40|Device / Issue Match'
        when f.f_meta        then '30|Lead Detail Match'
        when f.f_notes       then '25|Comment / Remark Match'
        when not v_numeric and length(v_raw) >= 3 and (
             exists (select 1 from public.lead_followup_history h
                      where h.lead_id = v.id and lower(coalesce(h.comments, '')) like v_like)
          or exists (select 1 from public.lead_activity_history a
                      where a.lead_id = v.id and lower(coalesce(a.note, '')) like v_like)
        ) then '20|Follow-up / Activity Note Match'
        else null end as ms
    ) m
    where m.ms is not null
      and (p_status is null         or lower(v.status) = lower(p_status))
      and (p_contact_status is null or lower(v.contact_status) = lower(p_contact_status))
      and (p_agent is null          or v.assigned_user_id = p_agent)
      and (p_branch is null         or v.branch_id = p_branch)
      and (p_region is null         or lower(v.region) = lower(p_region))
      and (p_source is null         or lower(v.source) = lower(p_source))
      and (p_from is null           or v.created_at::date >= p_from)
      and (p_to is null             or v.created_at::date <= p_to)
      and (p_active = 'all' or (p_active = 'active' and not v.is_closed) or (p_active = 'history' and v.is_closed))
  ),
  lead_page as (
    select s.*, v.lead_no, v.name, v.number, v.email, v.device, v.issue, v.status, v.contact_status,
           v.lead_nature, v.result, v.assigned_user_id, v.assigned_to_name, v.branch_id, v.region,
           v.source, v.capture_channel, v.lead_date, v.created_at, v.assigned_at, v.created_by,
           v.next_followup_at
    from scored s join vis v on v.id = s.id
    order by case when p_sort = 'recent' then public.lead_last_activity(s.id) end desc nulls last,
             s.score desc, public.lead_last_activity(s.id) desc, s.id
    limit (case when v_ent in ('all', 'leads') then v_lim else 0 end)
    offset (case when v_ent = 'leads' then v_off else 0 end)
  ),
  cust_direct as (
    select c.id, m.ms
    from public.customers c
    cross join lateral (
      select case
        when length(v_digits) >= 10 and (c.mobile_normalized = v_p10 or c.alt_mobile_normalized = v_p10) then '100|Mobile Number Match'
        when position('@' in v_ql) > 0 and c.email_normalized = v_ql then '96|Email Match'
        when lower(c.id) = v_ql then '92|Customer ID Match'
        when lower(btrim(coalesce(nullif(c.full_name, ''), c.first_name || ' ' || coalesce(c.last_name, '')))) = v_ql then '85|Name Match'
        when v_numeric and length(v_digits) between 4 and 9
             and (coalesce(c.mobile_normalized, '') like '%' || v_digits || '%'
                  or coalesce(c.alt_mobile_normalized, '') like '%' || v_digits || '%') then '70|Mobile Number Match'
        when not v_numeric and coalesce(c.email_normalized, '') like v_like then '68|Email Match'
        when lower(c.id) like v_like then '66|Customer ID Match'
        when not v_numeric and (lower(coalesce(nullif(c.full_name, ''), c.first_name || ' ' || coalesce(c.last_name, ''))) like v_pref
             or lower(coalesce(nullif(c.full_name, ''), c.first_name || ' ' || coalesce(c.last_name, ''))) like '% ' || v_pref) then '60|Name Match'
        when not v_numeric and lower(coalesce(nullif(c.full_name, ''), c.first_name || ' ' || coalesce(c.last_name, ''))) like v_like then '50|Name Match'
        when not v_numeric and lower(coalesce(c.company, '')) like v_like then '30|Company Match'
        else null end as ms
    ) m
    where v_cust and m.ms is not null
      and c.organization_id = v_org and c.deleted_at is null
      and public.auth_branch_visible(c.branch_id)
  ),
  cust_ids as (
    -- one row per Customer identity, whether found directly or through a matched lead
    select distinct on (x.id) x.id, x.score, x.match_field
    from (
      select d.id, split_part(d.ms, '|', 1)::int as score, split_part(d.ms, '|', 2) as match_field from cust_direct d
      union all
      select s.customer_id, s.score, 'Lead: ' || s.match_field
      from scored s
      where v_cust and s.customer_id is not null and btrim(s.customer_id) <> ''
    ) x
    join public.customers c on c.id = x.id and c.organization_id = v_org and c.deleted_at is null
         and public.auth_branch_visible(c.branch_id)
    order by x.id, x.score desc
  ),
  cust_page as (
    select i.id, i.score, i.match_field
    from cust_ids i
    order by i.score desc, i.id
    limit (case when v_ent in ('all', 'customers') then v_lim else 0 end)
    offset (case when v_ent = 'customers' then v_off else 0 end)
  ),
  cont_all as (
    select ct.id, m.ms
    from public.contacts ct
    cross join lateral (
      select case
        when length(v_digits) >= 10 and ct.mobile_normalized = v_p10 then '100|Mobile Number Match'
        when position('@' in v_ql) > 0 and ct.email_normalized = v_ql then '96|Email Match'
        when v_numeric and length(v_digits) between 4 and 9 and coalesce(ct.mobile_normalized, '') like '%' || v_digits || '%' then '70|Mobile Number Match'
        when not v_numeric and coalesce(ct.email_normalized, '') like v_like then '68|Email Match'
        when not v_numeric and lower(coalesce(ct.full_name, ct.first_name)) like v_pref then '60|Name Match'
        when not v_numeric and lower(coalesce(ct.full_name, ct.first_name)) like v_like then '50|Name Match'
        else null end as ms
    ) m
    where v_cont and m.ms is not null
      and ct.organization_id = v_org and ct.deleted_at is null
      and public.auth_branch_visible(ct.branch_id)
      and (public.auth_sales_see_all() or ct.created_by = v_me)
  ),
  cont_page as (
    select a.id, split_part(a.ms, '|', 1)::int as score, split_part(a.ms, '|', 2) as match_field
    from cont_all a
    order by 2 desc, a.id
    limit (case when v_ent in ('all', 'contacts') then v_lim else 0 end)
    offset (case when v_ent = 'contacts' then v_off else 0 end)
  ),
  fu_all as (
    select f.id, f.lead_id, f.scheduled_at, f.status, f.comments, f.followup_user_id, f.completed_at,
           (f.status in ('scheduled', 'rescheduled', 'missed')) as is_open
    from public.lead_followup_history f
    join vis v on v.id = f.lead_id
    where (not v_numeric and length(v_raw) >= 3 and lower(coalesce(f.comments, '')) like v_like)
       or exists (select 1 from scored s where s.id = f.lead_id and s.score >= 60)
  ),
  fu_page as (
    select a.* from fu_all a
    order by a.is_open desc, a.scheduled_at asc nulls last, a.id
    limit (case when v_ent in ('all', 'followups') then v_lim else 0 end)
    offset (case when v_ent = 'followups' then v_off else 0 end)
  )
  select jsonb_build_object(
    'forbidden', false,
    'leads', jsonb_build_object(
      'total', (select count(*) from scored),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'lead_no', p.lead_no, 'name', p.name, 'number', p.number, 'email', p.email,
          'device', p.device, 'issue', p.issue, 'status', p.status, 'contact_status', p.contact_status,
          'lead_nature', p.lead_nature, 'result', p.result,
          'assigned_user_id', p.assigned_user_id, 'assigned_to_name', p.assigned_to_name,
          'created_by', p.created_by,
          'created_by_name', (select s.name from public.staff s where s.id = p.created_by),
          'branch_id', p.branch_id,
          'store_name', (select b.name from public.branches b where b.id = p.branch_id),
          'region', p.region, 'source', p.source, 'capture_channel', p.capture_channel,
          'lead_date', p.lead_date, 'created_at', p.created_at, 'assigned_at', p.assigned_at,
          'customer_id', p.customer_id, 'closed', p.is_closed,
          'is_owner', (p.assigned_user_id = v_me), 'ordinary', p.is_ordinary,
          'open_followup', exists (select 1 from public.lead_followup_history f
                                    where f.lead_id = p.id and f.status in ('scheduled', 'rescheduled', 'missed')),
          'next_followup_at', p.next_followup_at,
          'last_activity', public.lead_last_activity(p.id),
          'score', p.score, 'match_field', p.match_field
        ) order by case when p_sort = 'recent' then public.lead_last_activity(p.id) end desc nulls last,
                   p.score desc, public.lead_last_activity(p.id) desc, p.id)
        from lead_page p), '[]'::jsonb)
    ),
    'customers', jsonb_build_object(
      'total', (select count(*) from cust_ids),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', c.id,
          'name', coalesce(nullif(c.full_name, ''), btrim(c.first_name || ' ' || coalesce(c.last_name, ''))),
          'mobile', c.mobile, 'alt_mobile', c.alt_mobile, 'email', c.email, 'company', c.company,
          'created_at', c.created_at, 'branch_id', c.branch_id,
          'lead_count',   (select count(*) from vis v where v.customer_id = c.id),
          'active_count', (select count(*) from vis v where v.customer_id = c.id and not v.is_closed),
          'agents', coalesce((select jsonb_agg(distinct v.assigned_to_name)
                               from vis v where v.customer_id = c.id and v.assigned_to_name is not null), '[]'::jsonb),
          'last_activity', (select max(public.lead_last_activity(v.id)) from vis v where v.customer_id = c.id),
          'score', p.score, 'match_field', p.match_field
        ) order by p.score desc, p.id)
        from cust_page p join public.customers c on c.id = p.id and c.organization_id = v_org), '[]'::jsonb)
    ),
    'contacts', jsonb_build_object(
      'total', (select count(*) from cont_all),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', ct.id, 'name', coalesce(ct.full_name, ct.first_name), 'mobile', coalesce(nullif(ct.mobile, ''), ct.phone),
          'email', ct.email, 'customer_id', ct.customer_id, 'score', p.score, 'match_field', p.match_field
        ) order by p.score desc, p.id)
        from cont_page p join public.contacts ct on ct.id = p.id and ct.organization_id = v_org), '[]'::jsonb)
    ),
    'followups', jsonb_build_object(
      'total', (select count(*) from fu_all),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', f.id, 'lead_id', f.lead_id, 'lead_no', v.lead_no, 'customer_name', v.name,
          'scheduled_at', f.scheduled_at, 'status', f.status, 'comments', f.comments,
          'completed_at', f.completed_at,
          'agent_name', (select s.name from public.staff s where s.id = f.followup_user_id),
          'is_open', f.is_open
        ) order by f.is_open desc, f.scheduled_at asc nulls last, f.id)
        from fu_page f join vis v on v.id = f.lead_id), '[]'::jsonb)
    )
  ) into v_result;

  return v_result;
end;
$function$;

-- ── loss_damage_guard ──
CREATE OR REPLACE FUNCTION public.loss_damage_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me     uuid := public.auth_staff_id();
  v_old    public.inventory_docs;
  v_needs  text;
  v_legal  text[];
  v_report text;
begin
  if auth.uid() is null then
    return new;                                   -- service role / internal writes
  end if;

  if tg_op = 'UPDATE' then
    v_old := old;
  else
    select * into v_old from public.inventory_docs where id = new.id and organization_id = new.organization_id;
  end if;

  -- Not a Loss & Damage document before or after: nothing to enforce.
  if new.doc_type <> 'write_off' and coalesce(v_old.doc_type, '') <> 'write_off' then
    return new;
  end if;

  -- ── Brand-new incident
  if v_old.id is null then
    if not coalesce(public.auth_has_any(array['loss_damage_report']), false) then
      raise exception 'loss_damage_forbidden: you do not have access to report loss or damage' using errcode = '42501';
    end if;
    if new.status <> 'reported' then
      raise exception 'loss_damage_bad_status: a new incident must start as reported' using errcode = '23514';
    end if;
    -- The reporter id is server-stamped so it cannot be forged to dodge the self-approval rule.
    new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{reportedById}', to_jsonb(coalesce(v_me::text, '')));
    return new;
  end if;

  -- ── Existing incident
  if v_old.doc_type is distinct from new.doc_type then
    raise exception 'loss_damage_locked: the document type cannot change' using errcode = '23514';
  end if;

  if v_old.status = new.status then
    if new.lines is distinct from v_old.lines or new.party is distinct from v_old.party or new.data is distinct from v_old.data then
      raise exception 'loss_damage_locked: an incident can only change by moving through the approval steps' using errcode = '23514';
    end if;
    return new;
  end if;

  v_legal := case v_old.status
    when 'reported'      then array['verified','investigating','rejected']
    when 'investigating' then array['verified','rejected']
    when 'verified'      then array['approved','quarantined','investigating','rejected']
    when 'quarantined'   then array['approved','restored']
    else array[]::text[]
  end;
  if not (new.status = any (v_legal)) then
    raise exception 'loss_damage_bad_transition: % cannot move to %', v_old.status, new.status using errcode = '23514';
  end if;

  v_needs := case new.status
    when 'verified'      then 'loss_damage_verify'
    when 'investigating' then 'loss_damage_verify'
    when 'approved'      then 'loss_damage_approve'
    when 'quarantined'   then 'loss_damage_approve'
    when 'restored'      then 'loss_damage_approve'
    when 'rejected'      then 'loss_damage_reject'
  end;
  if not coalesce(public.auth_has_any(array[v_needs]), false) then
    raise exception 'loss_damage_forbidden: you do not have access to move an incident to %', new.status using errcode = '42501';
  end if;

  -- A reporter never reviews their own incident.
  v_report := v_old.data ->> 'reportedById';
  if v_me is not null and coalesce(v_report, '') <> '' and v_report = v_me::text then
    -- auth_has_any() with a key nobody holds is true ONLY for owners/admins (is_admin, full_access, '*').
    -- Owners may review their own report (a one-owner shop has nobody else); it is flagged for audit.
    if coalesce(public.auth_has_any(array['__owner_only__']), false) then
      new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{selfReviewed}', 'true'::jsonb);
    else
      raise exception 'loss_damage_self_approval_forbidden: another approver has to review an incident you reported' using errcode = '42501';
    end if;
  end if;

  -- The incident's identity is frozen: the stored reporter always wins (a stale client copy cannot
  -- change it). The quantity may change only while verifying.
  new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{reportedById}', to_jsonb(coalesce(v_report, '')));
  if new.lines is distinct from v_old.lines then
    if new.status <> 'verified'
       or jsonb_array_length(new.lines) <> jsonb_array_length(v_old.lines)
       or (new.lines -> 0 ->> 'itemId') is distinct from (v_old.lines -> 0 ->> 'itemId')
       or coalesce((new.lines -> 0 ->> 'qty')::numeric, 0) <= 0 then
      raise exception 'loss_damage_locked: items can only be re-counted while verifying' using errcode = '23514';
    end if;
  end if;

  new.data := jsonb_set(new.data, '{decidedById}', to_jsonb(coalesce(v_me::text, '')));
  return new;
end;
$function$;

-- ── mark_ticket_line_consumed ──
DROP FUNCTION IF EXISTS public.mark_ticket_line_consumed(text,text,text,numeric);
CREATE FUNCTION public.mark_ticket_line_consumed(p_invoice_id text, p_line_id text, p_item_id text, p_qty numeric, p_org uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org    uuid;
  v_branch uuid;
  v_key    text := 'invoice:' || p_invoice_id || ':line:' || p_line_id;
begin
  select organization_id, branch_id into v_org, v_branch
  from public.inventory_items
  where id = p_item_id and organization_id = public.tenant_resolve_org(p_org);
  if v_org is null then return; end if;
  insert into public.stock_consumption_log
    (fulfillment_key, organization_id, branch_id, invoice_id, line_id, item_id, qty)
  values
    (v_key, v_org, v_branch, p_invoice_id, p_line_id, p_item_id, coalesce(p_qty, 0))
  on conflict (organization_id, fulfillment_key) do nothing;
end;
$function$;
revoke all on function public.mark_ticket_line_consumed(text,text,text,numeric,uuid) from public, anon;
grant execute on function public.mark_ticket_line_consumed(text,text,text,numeric,uuid) to authenticated, service_role;

-- ── next_deal_id ──
CREATE OR REPLACE FUNCTION public.next_deal_id(p_org_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_num integer;
begin
  -- A signed-in caller may only advance their own company's counter.
  if auth.uid() is not null and p_org_id is distinct from public.auth_org_id() then
    raise exception 'cross_organization_forbidden' using errcode = '42501';
  end if;
  insert into public.deal_sequences (organization_id, next_number)
  values (
    p_org_id,
    coalesce((
      select max((regexp_replace(deal_no, '\D', '', 'g'))::int)
      from public.lead_deals
      where organization_id = p_org_id and deal_no ~ '\d'
    ), 0) + 1
  )
  on conflict (organization_id) do nothing;

  select next_number into v_num
  from public.deal_sequences
  where organization_id = p_org_id
  for update;

  update public.deal_sequences
  set next_number = v_num + 1
  where organization_id = p_org_id;

  return 'DA-' || lpad(v_num::text, 4, '0');
end;
$function$;

-- ── next_doc_number ──
CREATE OR REPLACE FUNCTION public.next_doc_number(p_org_id uuid, p_entity_type text, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row   public.numbering_sequences%rowtype;
  v_num   integer;
  v_today date := current_date;
  v_reset boolean := false;
  v_date  text := '';
  v_result text;
begin
  -- A signed-in caller may only advance their own company's counter.
  if auth.uid() is not null and p_org_id is distinct from public.auth_org_id() then
    raise exception 'cross_organization_forbidden' using errcode = '42501';
  end if;
  select * into v_row
  from public.numbering_sequences
  where organization_id = p_org_id
    and entity_type = p_entity_type
    and (branch_id = p_branch_id or (branch_id is null and p_branch_id is null))
  for update;

  if not found then
    -- No sequence configured; return a simple fallback
    return upper(p_entity_type) || '-' || to_char(v_today, 'YYYYMMDD') || '-' || lpad('1', 4, '0');
  end if;

  -- Check if reset is needed
  if v_row.reset_period = 'daily' and v_row.last_reset_at is distinct from v_today then
    v_reset := true;
  elsif v_row.reset_period = 'monthly' and (v_row.last_reset_at is null or date_trunc('month', v_row.last_reset_at) < date_trunc('month', v_today)) then
    v_reset := true;
  elsif v_row.reset_period = 'yearly' and (v_row.last_reset_at is null or date_trunc('year', v_row.last_reset_at) < date_trunc('year', v_today)) then
    v_reset := true;
  end if;

  if v_reset then
    v_num := 1;
  else
    v_num := v_row.next_number;
  end if;

  -- Build the date segment
  if v_row.include_date then
    v_date := to_char(v_today, v_row.date_format) || v_row.separator;
  end if;

  -- Assemble result
  v_result := v_row.prefix || v_row.separator || v_date || lpad(v_num::text, v_row.padding, '0') || v_row.suffix;

  -- Bump the counter
  update public.numbering_sequences
  set next_number = v_num + 1,
      last_reset_at = v_today,
      updated_at = now()
  where id = v_row.id;

  return v_result;
end;
$function$;

-- ── next_item_return_id ──
CREATE OR REPLACE FUNCTION public.next_item_return_id(p_org_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_num integer;
begin
  -- A signed-in caller may only advance their own company's counter.
  if auth.uid() is not null and p_org_id is distinct from public.auth_org_id() then
    raise exception 'cross_organization_forbidden' using errcode = '42501';
  end if;
  if p_org_id is null then
    raise exception 'refund_org_unresolved: cannot allocate a return number without an organization'
      using errcode = '23502';
  end if;

  insert into public.refund_sequences (organization_id, next_return)
  values (
    p_org_id,
    coalesce((
      select max((regexp_replace(return_no, '\D', '', 'g'))::int)
      from public.invoice_item_returns
      where organization_id = p_org_id and return_no ~ '\d'
    ), 0) + 1
  )
  on conflict (organization_id) do update set next_return = public.refund_sequences.next_return;

  select next_return into v_num
  from public.refund_sequences
  where organization_id = p_org_id
  for update;

  update public.refund_sequences
  set next_return = v_num + 1
  where organization_id = p_org_id;

  return 'RET-' || lpad(v_num::text, 4, '0');
end;
$function$;

-- ── next_lead_id ──
CREATE OR REPLACE FUNCTION public.next_lead_id(p_org_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_num integer;
begin
  -- A signed-in caller may only advance their own company's counter.
  if auth.uid() is not null and p_org_id is distinct from public.auth_org_id() then
    raise exception 'cross_organization_forbidden' using errcode = '42501';
  end if;
  -- Seed the counter above any lead numbers that already exist for this org
  -- so re-running / importing never produces a duplicate.
  insert into public.lead_sequences (organization_id, next_number)
  values (
    p_org_id,
    coalesce((
      select max((regexp_replace(lead_no, '\D', '', 'g'))::int)
      from public.leads
      where organization_id = p_org_id and lead_no ~ '\d'
    ), 0) + 1
  )
  on conflict (organization_id) do nothing;

  select next_number into v_num
  from public.lead_sequences
  where organization_id = p_org_id
  for update;

  update public.lead_sequences
  set next_number = v_num + 1
  where organization_id = p_org_id;

  return 'L-' || lpad(v_num::text, 3, '0');
end;
$function$;

-- ── next_refund_id ──
CREATE OR REPLACE FUNCTION public.next_refund_id(p_org_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_num integer;
begin
  -- A signed-in caller may only advance their own company's counter.
  if auth.uid() is not null and p_org_id is distinct from public.auth_org_id() then
    raise exception 'cross_organization_forbidden' using errcode = '42501';
  end if;
  if p_org_id is null then
    raise exception 'refund_org_unresolved: cannot allocate a refund number without an organization'
      using errcode = '23502';
  end if;

  insert into public.refund_sequences (organization_id, next_refund)
  values (
    p_org_id,
    coalesce((
      select max((regexp_replace(refund_no, '\D', '', 'g'))::int)
      from public.invoice_refunds
      where organization_id = p_org_id and refund_no ~ '\d'
    ), 0) + 1
  )
  on conflict (organization_id) do nothing;

  select next_refund into v_num
  from public.refund_sequences
  where organization_id = p_org_id
  for update;

  update public.refund_sequences
  set next_refund = v_num + 1
  where organization_id = p_org_id;

  return 'CN-' || lpad(v_num::text, 4, '0');
end;
$function$;

-- ── payables_record_refund ──
CREATE OR REPLACE FUNCTION public.payables_record_refund(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.auth_org_id();
  v_name text; v_amt numeric := (p ->> 'amount')::numeric; v_acc text := nullif(p ->> 'account_id', '');
  cn public.supplier_bills; v_used numeric; v_ref numeric; row_ public.supplier_refunds;
begin
  if not public.pay_key_ok('pay') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'payables_bad_amount' using errcode = '22023'; end if;
  select * into cn from public.supplier_bills where id = p ->> 'credit_note_id' and organization_id = v_org for update;
  if not found or cn.kind <> 'credit_note' or cn.status = 'void' then raise exception 'payables_source_missing' using errcode = 'P0002'; end if;
  if v_acc is not null and not exists (select 1 from public.finance_accounts where id = v_acc and organization_id = v_org and active) then
    raise exception 'payables_account_invalid' using errcode = '22023';
  end if;
  select coalesce(sum(amount), 0) into v_used from public.supplier_allocations where organization_id = v_org and source_type = 'credit_note' and source_id = cn.id;
  select coalesce(sum(amount), 0) into v_ref from public.supplier_refunds where organization_id = v_org and credit_note_id = cn.id and status = 'posted';
  if v_used + v_ref + v_amt > cn.total + 0.005 then raise exception 'payables_over_allocated_source: only % left', round(cn.total - v_used - v_ref, 2) using errcode = '22023'; end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  insert into public.supplier_refunds (id, organization_id, vendor_name, credit_note_id, amount, mode, account_id, reference, received_at, note, created_by_name)
  values (p ->> 'id', v_org, cn.vendor_name, cn.id, v_amt, coalesce(p ->> 'mode', 'bank_transfer'), v_acc, nullif(p ->> 'reference', ''),
          coalesce(nullif(p ->> 'received_at', '')::timestamptz, now()), nullif(p ->> 'note', ''), v_name)
  returning * into row_;
  return to_jsonb(row_);
end;
$function$;

-- ── payables_void_bill ──
CREATE OR REPLACE FUNCTION public.payables_void_bill(p_id text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.pay_key_ok('void') then raise exception 'payables_forbidden' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'payables_reason_required' using errcode = '22023'; end if;
  if exists (select 1 from public.supplier_allocations
              where organization_id = public.auth_org_id()
                and (bill_id = p_id or (source_type = 'credit_note' and source_id = p_id)))
     or exists (select 1 from public.supplier_refunds
                 where organization_id = public.auth_org_id() and credit_note_id = p_id and status = 'posted') then
    raise exception 'payables_bill_has_payments' using errcode = '22023';
  end if;
  update public.supplier_bills set status = 'void', void_reason = p_reason, updated_at = now()
   where id = p_id and organization_id = public.auth_org_id() and status <> 'void';
  if not found then raise exception 'payables_bill_not_found' using errcode = 'P0002'; end if;
  update public.supplier_bills set status = 'open'
   where organization_id = public.auth_org_id() and kind = 'proforma' and status = 'invoiced'
     and id = (select proforma_id from public.supplier_bills where id = p_id and organization_id = public.auth_org_id());
end;
$function$;

-- ── po_approval_guard ──
CREATE OR REPLACE FUNCTION public.po_approval_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_limit numeric; v_me uuid := public.auth_staff_id(); v_name text;
  v_total numeric; v_can_approve boolean; v_owner boolean;
begin
  if auth.uid() is null or new.doc_type <> 'purchase_order' then return new; end if;
  v_total := public.po_total(new);
  select po_approval_limit into v_limit from public.organization_settings where organization_id = new.organization_id;
  -- A brand-new order (an upsert of an existing id is judged by the UPDATE trigger that follows).
  if tg_op = 'INSERT' then
    if exists (select 1 from public.inventory_docs where id = new.id and organization_id = new.organization_id) then return new; end if;
    if new.status not in ('draft', 'sent') then raise exception 'po_bad_transition: a new order starts as a draft' using errcode = '22023'; end if;
    if new.status = 'sent' and v_limit is not null and v_total > v_limit then
      raise exception 'po_needs_approval: orders above % need approval before they are sent', v_limit using errcode = '42501';
    end if;
    return new;
  end if;

  -- Once waiting for approval or approved, the amount and items are frozen.
  if old.status in ('pending_approval', 'approved') and new.status in ('pending_approval', 'approved', 'sent')
     and (public.po_total(old) <> v_total or old.lines is distinct from new.lines or old.party is distinct from new.party) then
    raise exception 'po_locked_after_approval: send it back to draft to change it' using errcode = '22023';
  end if;
  if new.status = old.status then return new; end if;

  v_can_approve := coalesce(public.auth_has_any(array['approve_inventory','manage_inventory']), false);
  -- auth_has_any() with a key nobody holds is true ONLY for owners / admins (same trick as migration 0127).
  v_owner := coalesce(public.auth_has_any(array['po_owner_override_never_granted']), false);
  select name into v_name from public.staff where id = v_me;

  if new.status = 'sent' and old.status = 'draft' and v_limit is not null and v_total > v_limit then
    raise exception 'po_needs_approval: orders above % need approval before they are sent', v_limit using errcode = '42501';
  end if;
  if new.status = 'sent' and old.status = 'pending_approval' then
    raise exception 'po_needs_approval: wait for approval' using errcode = '42501';
  end if;
  if new.status = 'pending_approval' and old.status not in ('draft') then
    raise exception 'po_bad_transition' using errcode = '22023';
  end if;
  if new.status = 'approved' then
    if old.status <> 'pending_approval' then raise exception 'po_bad_transition' using errcode = '22023'; end if;
    if not v_can_approve then raise exception 'po_forbidden: you cannot approve purchase orders' using errcode = '42501'; end if;
    if old.created_by is not distinct from v_me and not v_owner then
      raise exception 'po_self_approval_forbidden: another approver has to approve your order' using errcode = '42501';
    end if;
    new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object('approvedBy', v_name, 'approvedAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
                || case when old.created_by is not distinct from v_me then jsonb_build_object('selfApproved', true) else '{}'::jsonb end;
  end if;
  if old.status = 'pending_approval' and new.status = 'draft' and not v_can_approve then
    raise exception 'po_forbidden: only an approver can send it back' using errcode = '42501';
  end if;
  if new.status = 'sent' and old.status = 'approved' and not coalesce(public.auth_has_any(array['manage_purchases','manage_inventory']), false) then
    raise exception 'po_forbidden' using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- ── post_opening_stock ──
DROP FUNCTION IF EXISTS public.post_opening_stock(text,numeric,numeric);
CREATE FUNCTION public.post_opening_stock(p_item_id text, p_qty numeric, p_unit_cost numeric, p_org uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org    uuid;
  v_branch uuid;
  v_store  text;
  v_doc    text;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'post_opening_stock: opening quantity must be > 0' using errcode = '22023';
  end if;

  select organization_id, branch_id, store into v_org, v_branch, v_store
  from public.inventory_items
  where id = p_item_id and organization_id = public.tenant_resolve_org(p_org);
  if v_org is null then
    raise exception 'post_opening_stock: item % not found', p_item_id using errcode = '23503';
  end if;

  -- Authorize: the caller must be an org member able to add stock (same key set
  -- as the inventory_stock_layers write policy) AND be in scope for the item's
  -- store. Because this function is SECURITY DEFINER it BYPASSES table RLS, so
  -- the store predicate the inventory_stock_layers policy would normally apply
  -- (auth_branch_visible) MUST be re-checked here (review finding #7 / SYS-9):
  -- otherwise a branch-scoped worker who knows another store's item id could
  -- post opening stock into that store. A non-authorized or out-of-scope caller
  -- is rejected BEFORE anything is written (fail-closed). Service-role / trigger
  -- context (no end-user JWT) is trusted and skips the end-user checks.
  if public.auth_org_id() is not null then
    if not public.auth_member_of_org(v_org)
       or not public.auth_has_any(array['manage_inventory','manage_purchases','adjust_stock'])
       or not public.auth_branch_visible(v_branch) then
      raise exception 'post_opening_stock: not authorized for this store' using errcode = '42501';
    end if;
  end if;

  v_doc := 'MOV-OPEN-' || replace(gen_random_uuid()::text, '-', '');

  -- (1) cost-carrying ledger layer (scope stamped by the layer guard trigger).
  --     qty_remaining starts equal to qty_in; sales deplete it oldest-first so
  --     the weighted-average valuation always reflects REMAINING stock (§8).
  insert into public.inventory_stock_layers (organization_id, branch_id, item_id, source, qty_in, qty_remaining, unit_cost, movement_doc_number)
  values (v_org, v_branch, p_item_id, 'opening', p_qty, p_qty, coalesce(p_unit_cost, 0), v_doc);

  -- (2) the Inward quantity movement (quantity still flows through the existing
  --     stock-movement engine). unit_cost/total_value are DELIBERATELY NOT
  --     written here (SYS-1) — the cost dimension lives only on the cost-gated
  --     ledger layer, never on the broadly-readable movement row.
  insert into public.stock_movements (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
  values (v_doc, v_org, v_branch, 'Opening Balance', v_store, p_qty, to_char(now(), 'DD/MM/YYYY'), '', 'Inward', 'completed', p_item_id);

  -- (3) set the opening balance on the master
  update public.inventory_items set current_stock = p_qty, updated_at = now() where id = p_item_id and organization_id = v_org;
end;
$function$;
revoke all on function public.post_opening_stock(text,numeric,numeric,uuid) from public, anon;
grant execute on function public.post_opening_stock(text,numeric,numeric,uuid) to authenticated, service_role;

-- ── post_stock_adjust ──
CREATE OR REPLACE FUNCTION public.post_stock_adjust(p_item_id text, p_delta numeric, p_label text, p_type text DEFAULT 'Adjustment'::text, p_unit_cost numeric DEFAULT NULL::numeric, p_doc text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org    uuid;
  v_branch uuid;
  v_store  text;
  v_cur    numeric;
  v_doc    text;
  v_cost   numeric;
begin
  if p_delta is null or p_delta = 0 then
    raise exception 'post_stock_adjust: delta must be non-zero' using errcode = '22023';
  end if;
  if p_type not in ('Inward','Outward','Adjustment','Transfer','Return') then
    raise exception 'post_stock_adjust: bad movement type' using errcode = '22023';
  end if;
  select organization_id, branch_id, store, coalesce(current_stock, 0)
    into v_org, v_branch, v_store, v_cur
    from public.inventory_items where id = p_item_id and organization_id = public.auth_org_id() for update;
  if v_org is null then
    raise exception 'post_stock_adjust: item % not found', p_item_id using errcode = '23503';
  end if;
  if not public.auth_member_of_org(v_org)
     or not public.auth_branch_visible(v_branch)
     or not (
          public.auth_has_any(array['manage_inventory','adjust_stock','transfer_inventory','approve_inventory','manage_purchases'])
          -- A Loss & Damage approver may post the stock-out for an incident that is awaiting that write-off,
          -- and nothing else (no free-form stock changes).
          or (p_type = 'Adjustment' and p_delta < 0
              and public.auth_has_any(array['loss_damage_approve'])
              and exists (select 1 from public.inventory_docs d
                           where d.id = split_part(coalesce(p_doc, ''), '/', 1)
                             and d.doc_type = 'write_off'
                             and d.organization_id = v_org
                             and d.status in ('verified', 'quarantined')))
          -- A Stock Audit approver may post the variance of an audit that is awaiting approval, and nothing else.
          or (p_type = 'Adjustment'
              and public.auth_has_any(array['stock_audit_approve','stock_audit_approve_high'])
              and exists (select 1 from public.inventory_docs d
                           where d.id = split_part(coalesce(p_doc, ''), '/', 1)
                             and d.doc_type = 'stock_count'
                             and d.organization_id = v_org
                             and d.status = 'submitted'))
        ) then
    raise exception 'post_stock_adjust: not authorized' using errcode = '42501';
  end if;
  if p_delta < 0 and v_cur + p_delta < 0 then
    raise exception 'post_stock_adjust: only % unit(s) on hand', v_cur using errcode = '22023';
  end if;

  v_doc := coalesce(nullif(p_doc, ''), 'MOV-ADJ-' || replace(gen_random_uuid()::text, '-', ''));

  if p_delta > 0 then
    v_cost := coalesce(p_unit_cost, public.inventory_weighted_avg_cost(p_item_id, v_org), 0);
    insert into public.inventory_stock_layers
      (organization_id, branch_id, item_id, source, qty_in, qty_remaining, unit_cost, movement_doc_number)
    values (v_org, v_branch, p_item_id, 'adjustment', p_delta, p_delta, v_cost, v_doc);
  else
    perform public.inventory_deplete_layers(p_item_id, -p_delta, v_org);
  end if;

  insert into public.stock_movements
    (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
  values (
    v_doc, v_org, v_branch,
    case when p_delta > 0 then coalesce(p_label, 'Adjustment') else v_store end,
    case when p_delta > 0 then v_store else coalesce(p_label, 'Adjustment') end,
    abs(p_delta), to_char(now(), 'DD/MM/YYYY'), '', p_type, 'completed', p_item_id
  );

  update public.inventory_items
     set current_stock = v_cur + p_delta, updated_at = now()
   where id = p_item_id and organization_id = v_org;
  return v_doc;
end;
$function$;

-- ── post_stock_receipt ──
DROP FUNCTION IF EXISTS public.post_stock_receipt(text,numeric,numeric,text);
CREATE FUNCTION public.post_stock_receipt(p_item_id text, p_qty numeric, p_unit_cost numeric, p_source text DEFAULT 'purchase'::text, p_org uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org    uuid;
  v_branch uuid;
  v_store  text;
  v_doc    text;
begin
  if p_qty is null or p_qty <= 0 then
    raise exception 'post_stock_receipt: received quantity must be > 0' using errcode = '22023';
  end if;

  select organization_id, branch_id, store into v_org, v_branch, v_store
  from public.inventory_items
  where id = p_item_id and organization_id = public.tenant_resolve_org(p_org);
  if v_org is null then
    raise exception 'post_stock_receipt: item % not found', p_item_id using errcode = '23503';
  end if;

  if public.auth_org_id() is not null then
    if not public.auth_member_of_org(v_org)
       or not public.auth_has_any(array['manage_inventory','manage_purchases','adjust_stock'])
       or not public.auth_branch_visible(v_branch) then
      raise exception 'post_stock_receipt: not authorized for this store' using errcode = '42501';
    end if;
  end if;

  v_doc := 'MOV-RCV-' || replace(gen_random_uuid()::text, '-', '');

  insert into public.inventory_stock_layers
    (organization_id, branch_id, item_id, source, qty_in, qty_remaining, unit_cost, movement_doc_number)
  values
    (v_org, v_branch, p_item_id, coalesce(p_source, 'purchase'), p_qty, p_qty, coalesce(p_unit_cost, 0), v_doc);

  insert into public.stock_movements
    (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
  values
    (v_doc, v_org, v_branch, 'Purchase / Stock In', v_store, p_qty, to_char(now(), 'DD/MM/YYYY'), '', 'Inward', 'completed', p_item_id);

  update public.inventory_items
     set current_stock = coalesce(current_stock, 0) + p_qty, updated_at = now()
   where id = p_item_id and organization_id = v_org;
end;
$function$;
revoke all on function public.post_stock_receipt(text,numeric,numeric,text,uuid) from public, anon;
grant execute on function public.post_stock_receipt(text,numeric,numeric,text,uuid) to authenticated, service_role;

-- ── promote_customer ──
CREATE OR REPLACE FUNCTION public.promote_customer(p_organization_id uuid, p_actor_id uuid, p_trigger text, p_contact_id text DEFAULT NULL::text, p_lead_id uuid DEFAULT NULL::uuid, p_walk_in_id text DEFAULT NULL::text, p_existing_customer_id text DEFAULT NULL::text, p_snapshot jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT NULL::text, p_allow_create boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_contact public.contacts%rowtype;
  v_lead public.leads%rowtype;
  v_walk_in public.walk_ins%rowtype;
  v_customer public.customers%rowtype;
  v_first text;
  v_last text;
  v_mobile text;
  v_email text;
  v_company text;
  v_address text;
  v_source text;
  v_mobile_norm text;
  v_email_norm text;
  v_match_count integer;
  v_customer_id text;
  v_created boolean := false;
begin
  -- A signed-in caller may only promote within their own company.
  if auth.uid() is not null and p_organization_id is distinct from public.auth_org_id() then
    raise exception using errcode = '42501', message = 'cross_organization_forbidden';
  end if;
  if p_trigger not in ('ticket', 'invoice', 'manual') then
    raise exception using errcode = '22023', message = 'invalid_promotion_trigger';
  end if;

  if p_contact_id is not null then
    select * into v_contact from public.contacts
    where id = p_contact_id and organization_id = p_organization_id and deleted_at is null
    for update;
    if not found then raise exception using errcode = 'P0002', message = 'contact_not_found'; end if;
  end if;

  if p_lead_id is not null then
    select * into v_lead from public.leads
    where id = p_lead_id and organization_id = p_organization_id and deleted_at is null
    for update;
    if not found then raise exception using errcode = 'P0002', message = 'lead_not_found'; end if;
  end if;

  if p_walk_in_id is not null then
    select * into v_walk_in from public.walk_ins
    where id = p_walk_in_id and organization_id = p_organization_id and deleted_at is null
    for update;
    if not found then raise exception using errcode = 'P0002', message = 'walk_in_not_found'; end if;
  end if;

  v_first := coalesce(nullif(btrim(v_contact.first_name), ''), nullif(btrim(split_part(v_lead.name, ' ', 1)), ''), nullif(btrim(split_part(v_walk_in.customer, ' ', 1)), ''), nullif(btrim(p_snapshot->>'firstName'), ''), 'Customer');
  v_last := coalesce(nullif(btrim(v_contact.last_name), ''), nullif(btrim(substr(coalesce(v_lead.name, ''), length(split_part(coalesce(v_lead.name, ''), ' ', 1)) + 1)), ''), nullif(btrim(substr(coalesce(v_walk_in.customer, ''), length(split_part(coalesce(v_walk_in.customer, ''), ' ', 1)) + 1)), ''), nullif(btrim(p_snapshot->>'lastName'), ''), '');
  v_mobile := coalesce(nullif(btrim(v_contact.mobile), ''), nullif(btrim(v_contact.phone), ''), nullif(btrim(v_lead.number), ''), nullif(btrim(v_walk_in.phone), ''), nullif(btrim(p_snapshot->>'mobile'), ''), '');
  v_email := coalesce(nullif(btrim(v_contact.email), ''), nullif(btrim(v_lead.email), ''), nullif(btrim(p_snapshot->>'email'), ''), '');
  v_company := coalesce(nullif(btrim(p_snapshot->>'company'), ''), '');
  v_address := coalesce(nullif(btrim(v_lead.location), ''), nullif(btrim(p_snapshot->>'address'), ''), '');
  v_source := coalesce(nullif(btrim(p_snapshot->>'source'), ''), case when p_lead_id is not null then 'sales' else 'direct_walkin' end);
  v_mobile_norm := public.normalize_customer_mobile(v_mobile);
  v_email_norm := public.normalize_customer_email(v_email);

  -- Serialize concurrent promotion of the same org+identity.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || coalesce(v_mobile_norm, v_email_norm, p_contact_id, p_lead_id::text, p_walk_in_id, md5(p_snapshot::text)), 0));

  if p_existing_customer_id is not null then
    select * into v_customer from public.customers
    where id = p_existing_customer_id and organization_id = p_organization_id and deleted_at is null
    for update;
    if not found then raise exception using errcode = 'P0002', message = 'customer_not_found'; end if;
  elsif v_contact.customer_id is not null then
    select * into v_customer from public.customers
    where id = v_contact.customer_id and organization_id = p_organization_id and deleted_at is null
    for update;
  elsif v_lead.customer_id is not null then
    select * into v_customer from public.customers
    where id = v_lead.customer_id and organization_id = p_organization_id and deleted_at is null
    for update;
  else
    select count(*) into v_match_count
    from public.customers c
    where c.organization_id = p_organization_id and c.deleted_at is null
      and (
        (v_mobile_norm is not null and c.mobile_normalized = v_mobile_norm)
        or (v_email_norm is not null and c.email_normalized = v_email_norm)
      );
    if v_match_count > 1 then
      raise exception using errcode = 'P0001', message = 'duplicate_customer_conflict';
    end if;
    select * into v_customer
    from public.customers c
    where c.organization_id = p_organization_id and c.deleted_at is null
      and (
        (v_mobile_norm is not null and c.mobile_normalized = v_mobile_norm)
        or (v_email_norm is not null and c.email_normalized = v_email_norm)
      )
    order by c.created_at asc limit 1 for update;
  end if;

  if v_customer.id is null then
    if not p_allow_create then
      raise exception using errcode = '42501', message = 'customer_create_not_allowed';
    end if;
    v_customer_id := 'CUS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
    insert into public.customers(
      id, organization_id, branch_id, type, source, first_name, last_name,
      full_name, mobile, email, company, address, status, created_by
    ) values (
      v_customer_id, p_organization_id,
      coalesce(v_contact.branch_id, v_lead.branch_id, v_walk_in.branch_id),
      case when v_company <> '' then 'business' else coalesce(nullif(p_snapshot->>'type', ''), 'personal') end,
      v_source, v_first, v_last, btrim(v_first || ' ' || v_last), v_mobile,
      v_email, v_company, v_address, 'active', p_actor_id
    ) returning * into v_customer;
    v_created := true;
  end if;

  if p_contact_id is not null then
    update public.contacts set customer_id = v_customer.id, updated_by = p_actor_id
     where id = p_contact_id and organization_id = p_organization_id;
  end if;
  if p_lead_id is not null then
    update public.leads
      set customer_id = v_customer.id,
          contact_id = coalesce(contact_id, p_contact_id),
          converted_at = coalesce(converted_at, now()),
          converted_by = coalesce(converted_by, p_actor_id),
          conversion_source = coalesce(conversion_source, p_trigger),
          updated_by = p_actor_id
      where id = p_lead_id and organization_id = p_organization_id;
  end if;
  if p_walk_in_id is not null then
    update public.walk_ins
      set customer_id = v_customer.id,
          contact_id = coalesce(contact_id, p_contact_id),
          updated_by = p_actor_id
      where id = p_walk_in_id and organization_id = p_organization_id;
  end if;

  insert into public.audit_log(
    organization_id, branch_id, module, entity_type, record_id, action_type,
    action, severity, description, reason, performed_by, created_at
  ) values (
    p_organization_id, coalesce(v_contact.branch_id, v_lead.branch_id, v_walk_in.branch_id),
    'Customer', 'Customer', v_customer.id, 'PROMOTE',
    case when v_created then 'Customer Created from Prospect' else 'Prospect Linked to Customer' end,
    'success',
    'CRM prospect promoted/linked from ' || p_trigger,
    p_reason, p_actor_id, now()
  );

  return jsonb_build_object(
    'customerId', v_customer.id,
    'created', v_created,
    'contactId', p_contact_id,
    'leadId', p_lead_id,
    'walkInId', p_walk_in_id
  );
end;
$function$;

-- ── restock_item_return ──
CREATE OR REPLACE FUNCTION public.restock_item_return(p_return_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ret     record;
  v_doc     text;
  v_recv    text;
begin
  select * into v_ret from public.invoice_item_returns where id = p_return_id for update;
  if v_ret is null then
    raise exception 'return_not_found: no such item return' using errcode = 'P0002';
  end if;
  if auth.uid() is not null and not public.auth_member_of_org(v_ret.organization_id) then
    raise exception 'return_not_found: no such item return' using errcode = 'P0002';
  end if;

  -- End-user capability check (service-role bypasses via auth.uid() null).
  if auth.uid() is not null
     and not public.auth_has_any(array['returns_restock', 'approve_inventory', 'manage_inventory']) then
    raise exception 'return_restock_forbidden: you are not allowed to restock returned items'
      using errcode = '42501';
  end if;

  if v_ret.disposition <> 'restock' then
    raise exception 'return_not_restockable: only a restock-disposition return can increase saleable stock'
      using errcode = '23514';
  end if;
  if v_ret.disposition_status = 'completed' then
    raise exception 'return_already_restocked: this return has already been restocked'
      using errcode = '23514';
  end if;
  if coalesce(v_ret.return_qty, 0) <= 0 then
    raise exception 'return_qty_invalid: returned quantity must be positive to restock'
      using errcode = '23514';
  end if;

  v_doc  := public.next_item_return_id(v_ret.organization_id);
  v_recv := coalesce(v_ret.receiving_store, 'Store');

  -- 1. Customer Return stock movement (qty/stores/actor/type/docNumber only).
  insert into public.stock_movements (
    doc_number, organization_id, branch_id, from_store, to_store, items,
    movement_date, movement_user, movement_type, status
  ) values (
    v_doc, v_ret.organization_id, v_ret.branch_id, 'Customer', v_recv, ceil(v_ret.return_qty)::int,
    now()::text, coalesce(public.auth_staff_id()::text, 'system'), 'Return', 'completed'
  );

  -- 2. Increase saleable stock (the net-new increment) — ONLY for restock.
  if v_ret.sku is not null then
    update public.inventory_items
    set current_stock = coalesce(current_stock, 0) + v_ret.return_qty
    where id = v_ret.sku and organization_id = v_ret.organization_id;
  end if;

  -- 3. Complete the return record + link the movement.
  update public.invoice_item_returns
  set disposition_status = 'completed',
      stock_movement_ref = v_doc,
      restocked_by       = public.auth_staff_id(),
      restocked_at       = now()
  where id = p_return_id;

  return v_doc;
end;
$function$;

-- ── staff_guard_self_update ──
CREATE OR REPLACE FUNCTION public.staff_guard_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then
    return NEW;
  end if;
  -- No signed-in user (owner included) may move a staff row to another company
  -- or re-point its login account. Those changes only happen server-side.
  if NEW.organization_id is distinct from OLD.organization_id then
    raise exception 'cross_organization_forbidden' using errcode = '42501';
  end if;
  if NEW.auth_user_id is distinct from OLD.auth_user_id then
    raise exception 'The login account of a staff member can only be changed by the server.' using errcode = '42501';
  end if;
  if public.is_admin() then
    return NEW;
  end if;
  if NEW.role_id         is distinct from OLD.role_id
  or NEW.salary_type     is distinct from OLD.salary_type
  or NEW.salary_amount   is distinct from OLD.salary_amount
  or NEW.status          is distinct from OLD.status
  or NEW.login_enabled   is distinct from OLD.login_enabled
  or NEW.organization_id is distinct from OLD.organization_id
  or NEW.branch_id       is distinct from OLD.branch_id
  or NEW.branch          is distinct from OLD.branch
  or NEW.department      is distinct from OLD.department
  or NEW.designation     is distinct from OLD.designation
  or NEW.auth_user_id    is distinct from OLD.auth_user_id
  or NEW.email           is distinct from OLD.email
  -- credential state is set by the server only (forced reset, PIN, disable)
  or NEW.password_reset_required  is distinct from OLD.password_reset_required
  or NEW.last_password_changed_at is distinct from OLD.last_password_changed_at
  or NEW.disabled_at     is distinct from OLD.disabled_at
  or NEW.access_pin_hash is distinct from OLD.access_pin_hash
  or NEW.access_pin_salt is distinct from OLD.access_pin_salt
  or NEW.access_pin_set  is distinct from OLD.access_pin_set
  or NEW.last_login      is distinct from OLD.last_login then
    raise exception 'Only name, phone and avatar may be changed by the account holder.';
  end if;
  return NEW;
end;
$function$;

-- ── staff_store_ids ──
CREATE OR REPLACE FUNCTION public.staff_store_ids(p_staff_id uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s record;
  v uuid[];
  has_grants boolean;
  is_owner boolean;
  can_cross boolean;
begin
  select id, organization_id, branch_id, role_id into s
  from public.staff where id = p_staff_id;
  if not found then
    return '{}'::uuid[];
  end if;

  is_owner := s.role_id in ('master_shop_owner', 'platform_owner', 'developer_admin');

  select exists (
    select 1 from public.user_stores us
    where us.staff_id = s.id and us.status = 'active'
  ) into has_grants;

  select exists (
    select 1 from public.role_permissions rp
    where rp.role_id = s.role_id and rp.organization_id = s.organization_id and rp.permission_key in ('*', 'multi_store_access')
  ) into can_cross;

  -- Owners, or (no explicit grants AND cross-branch) → every store in the org.
  if is_owner or (can_cross and not has_grants) then
    select coalesce(array_agg(b.id), '{}'::uuid[]) into v
    from public.branches b where b.organization_id = s.organization_id;
    return v;
  end if;

  -- Explicit grants constrain scope (even with multi_store_access); otherwise
  -- just the home branch.
  select coalesce(array_agg(distinct x), '{}'::uuid[]) into v
  from (
    select s.branch_id as x
    union all
    select us.branch_id from public.user_stores us
    where us.staff_id = s.id and us.status = 'active'
  ) t
  where x is not null;
  return v;
end;
$function$;

-- ── stock_audit_guard ──
CREATE OR REPLACE FUNCTION public.stock_audit_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me    uuid := public.auth_staff_id();
  v_old   public.inventory_docs;
  v_lines jsonb;
  v_legal text[];
  v_key   text[];
  v_bad   int;
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    v_old := old;
  else
    select * into v_old from public.inventory_docs where id = new.id and organization_id = new.organization_id;
  end if;
  if new.doc_type <> 'stock_count' and coalesce(v_old.doc_type, '') <> 'stock_count' then
    return new;
  end if;
  -- New audit
  if v_old.id is null then
    if not coalesce(public.auth_has_any(array['stock_audit_create']), false) then
      raise exception 'stock_audit_forbidden: you do not have access to start a stock audit' using errcode = '42501';
    end if;
    if new.status <> 'draft' then
      raise exception 'stock_audit_bad_status: a new audit must start as draft' using errcode = '23514';
    end if;
    new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{createdById}', to_jsonb(coalesce(v_me::text, '')));
    return new;
  end if;
  if v_old.doc_type is distinct from new.doc_type then
    raise exception 'stock_audit_locked: the document type cannot change' using errcode = '23514';
  end if;
  -- Closed audits are frozen.
  if v_old.status in ('approved', 'rejected', 'cancelled') then
    if new.status is distinct from v_old.status or new.lines is distinct from v_old.lines or new.data is distinct from v_old.data then
      raise exception 'stock_audit_locked: a closed audit cannot change' using errcode = '23514';
    end if;
    return new;
  end if;
  -- Identity is frozen: the stored creator always wins.
  new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{createdById}', to_jsonb(coalesce(v_old.data ->> 'createdById', '')));
  -- Same status
  if v_old.status = new.status then
    if v_old.status = 'submitted' then
      if new.lines is distinct from v_old.lines or new.data is distinct from v_old.data or new.party is distinct from v_old.party then
        raise exception 'stock_audit_locked: a submitted audit can only move through review' using errcode = '23514';
      end if;
      return new;
    end if;
    -- draft: counting
    if not coalesce(public.auth_has_any(array['stock_audit_count','stock_audit_create']), false) then
      if new.lines is distinct from v_old.lines or new.data is distinct from v_old.data then
        raise exception 'stock_audit_forbidden: you do not have access to enter counts' using errcode = '42501';
      end if;
      return new;
    end if;
  else
    v_legal := case v_old.status
      when 'draft'     then array['submitted','cancelled']
      when 'submitted' then array['approved','rejected','draft','cancelled']
      else array[]::text[]
    end;
    if not (new.status = any (v_legal)) then
      raise exception 'stock_audit_bad_transition: % cannot move to %', v_old.status, new.status using errcode = '23514';
    end if;
    v_key := case
      when v_old.status = 'draft' and new.status = 'submitted' then array['stock_audit_count','stock_audit_create']
      when new.status = 'approved'  then array['stock_audit_approve','stock_audit_approve_high']
      when new.status = 'rejected'  then array['stock_audit_review','stock_audit_approve','stock_audit_approve_high']
      when new.status = 'draft'     then array['stock_audit_review']
      when new.status = 'cancelled' then array['stock_audit_cancel']
    end;
    if not coalesce(public.auth_has_any(v_key), false) then
      raise exception 'stock_audit_forbidden: you do not have access to move an audit to %', new.status using errcode = '42501';
    end if;
  end if;
  -- Server-stamp who entered each count (a client cannot attribute a count to someone else).
  select coalesce(jsonb_agg(
           case
             when (n.l ->> 'counted') is not null and (n.l ->> 'counted') is distinct from (o.l ->> 'counted')
               then jsonb_set(n.l, '{countedById}', to_jsonb(coalesce(v_me::text, '')))
             else jsonb_set(n.l, '{countedById}', coalesce(o.l -> 'countedById', to_jsonb(''::text)))
           end order by n.ord), '[]'::jsonb)
    into v_lines
    from jsonb_array_elements(coalesce(new.lines, '[]'::jsonb)) with ordinality n(l, ord)
    left join jsonb_array_elements(coalesce(v_old.lines, '[]'::jsonb)) with ordinality o(l, ord)
      on (o.l ->> 'itemId') = (n.l ->> 'itemId');
  new.lines := v_lines;
  if new.status = 'draft' and v_old.status = 'draft' then
    return new;
  end if;
  -- Submit: every line counted; a reason for every variance (not asked of blind counters).
  if v_old.status = 'draft' and new.status = 'submitted' then
    select count(*) into v_bad from jsonb_array_elements(new.lines) l where (l ->> 'counted') is null;
    if v_bad > 0 or jsonb_array_length(new.lines) = 0 then
      raise exception 'stock_audit_incomplete: count every item before submitting' using errcode = '23514';
    end if;
    select count(*) into v_bad from jsonb_array_elements(new.lines) l
     where coalesce((l ->> 'counted')::numeric, 0) <> coalesce((l ->> 'system')::numeric, 0)
       and coalesce(btrim(l ->> 'reason'), '') = ''
       and coalesce(v_old.data ->> 'blind', '') <> 'true';   -- blind counters cannot see differences
    if v_bad > 0 then
      raise exception 'stock_audit_reason_required: give a reason for every item with a difference' using errcode = '23514';
    end if;
    new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{submittedById}', to_jsonb(coalesce(v_me::text, '')));
    return new;
  end if;
  -- Recount / reject / cancel keep the audit as the reviewer left it.
  if new.status = 'approved' then
    if new.lines is distinct from v_old.lines then
      raise exception 'stock_audit_locked: counts cannot change while approving' using errcode = '23514';
    end if;
    if public.stock_audit_is_high(new.lines) and not coalesce(public.auth_has_any(array['stock_audit_approve_high']), false) then
      raise exception 'stock_audit_high_variance: this audit has a high variance and needs a senior approver' using errcode = '42501';
    end if;
    if v_me is not null and (
         coalesce(v_old.data ->> 'submittedById', '') = v_me::text
         or exists (select 1 from jsonb_array_elements(v_old.lines) l where (l ->> 'countedById') = v_me::text)) then
      if coalesce(public.auth_has_any(array['__owner_only__']), false) then
        new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{selfReviewed}', 'true'::jsonb);
      else
        raise exception 'stock_audit_self_approval_forbidden: another approver has to approve an audit you counted' using errcode = '42501';
      end if;
    end if;
  end if;
  new.data := jsonb_set(coalesce(new.data, '{}'::jsonb), '{decidedById}', to_jsonb(coalesce(v_me::text, '')));
  return new;
end;
$function$;

-- ── supplier_alloc_guard ──
CREATE OR REPLACE FUNCTION public.supplier_alloc_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b public.supplier_bills;
  v_src numeric; v_src_vendor text; v_src_void boolean;
  v_used_bill numeric; v_used_src numeric; v_refunded numeric := 0;
begin
  select * into b from public.supplier_bills where id = new.bill_id and organization_id = new.organization_id for update;
  if not found or b.organization_id <> new.organization_id then raise exception 'payables_bill_missing' using errcode = 'P0002'; end if;
  if b.kind <> 'invoice' or b.status = 'void' then raise exception 'payables_bill_not_payable' using errcode = '22023'; end if;
  if new.source_type = 'payment' then
    select amount, vendor_name, status = 'void' into v_src, v_src_vendor, v_src_void from public.supplier_payments where id = new.source_id and organization_id = new.organization_id for update;
  else
    select total, vendor_name, status = 'void' into v_src, v_src_vendor, v_src_void from public.supplier_bills where id = new.source_id and kind = 'credit_note' and organization_id = new.organization_id for update;
    select coalesce(sum(amount), 0) into v_refunded from public.supplier_refunds where organization_id = new.organization_id and credit_note_id = new.source_id and status = 'posted';
  end if;
  if v_src is null then raise exception 'payables_source_missing' using errcode = 'P0002'; end if;
  if v_src_void then raise exception 'payables_source_void' using errcode = '22023'; end if;
  if lower(btrim(v_src_vendor)) <> lower(btrim(b.vendor_name)) then raise exception 'payables_vendor_mismatch' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_used_bill from public.supplier_allocations where organization_id = new.organization_id and bill_id = new.bill_id;
  if v_used_bill + new.amount > b.total + 0.005 then raise exception 'payables_over_allocated_bill: only % outstanding', round(b.total - v_used_bill, 2) using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_used_src from public.supplier_allocations where organization_id = new.organization_id and source_type = new.source_type and source_id = new.source_id;
  if v_used_src + v_refunded + new.amount > v_src + 0.005 then raise exception 'payables_over_allocated_source: only % unallocated', round(v_src - v_used_src - v_refunded, 2) using errcode = '22023'; end if;
  return new;
end;
$function$;

-- ── supplier_bill_guard ──
CREATE OR REPLACE FUNCTION public.supplier_bill_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'void' then raise exception 'payables_bill_void' using errcode = '22023'; end if;
    if (new.total <> old.total or new.vendor_name <> old.vendor_name or new.kind <> old.kind)
       and exists (select 1 from public.supplier_allocations a where a.organization_id = old.organization_id and (a.bill_id = old.id or (a.source_type = 'credit_note' and a.source_id = old.id))) then
      raise exception 'payables_bill_has_payments' using errcode = '22023';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$function$;

-- ── sync_price_list_from_inventory ──
CREATE OR REPLACE FUNCTION public.sync_price_list_from_inventory()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid := public.auth_org_id();
  v_n   integer := 0;
  v_id  text;
begin
  if v_org is null
     or not coalesce(public.auth_has_any(array['manage_inventory','edit_item','manage_sales','manage_settings']), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  for v_id in select id from public.inventory_items where organization_id = v_org and deleted_at is null loop
    v_n := v_n + public.sync_price_list_for_item(v_id, v_org);
  end loop;
  return v_n;
end $function$;

-- ── ticket_photos_guard ──
CREATE OR REPLACE FUNCTION public.ticket_photos_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid;
  v_branch uuid;
  v_count int;
begin
  select organization_id, branch_id into v_org, v_branch from public.tickets
   where id = new.ticket_id and organization_id = coalesce(public.auth_org_id(), new.organization_id);
  if v_org is null then
    raise exception 'ticket_not_found' using errcode = '23503';
  end if;
  new.organization_id := v_org;
  new.branch_id := v_branch;

  if auth.uid() is not null then
    new.uploaded_by := public.auth_staff_id();
    select name into new.uploaded_by_name from public.staff where id = new.uploaded_by;
  end if;

  -- Serialize concurrent inserts for the same ticket, then count.
  perform pg_advisory_xact_lock(hashtext('ticket_photos:' || v_org::text || ':' || new.ticket_id));
  select count(*) into v_count from public.ticket_photos where organization_id = v_org and ticket_id = new.ticket_id;
  if v_count >= 3 then
    raise exception 'ticket_photo_limit' using errcode = '23514', hint = 'A ticket can have at most 3 photos.';
  end if;

  if split_part(new.storage_path, '/', 1) <> v_org::text
     or split_part(new.storage_path, '/', 2) <> new.ticket_id then
    raise exception 'ticket_photo_bad_path' using errcode = '23514';
  end if;
  return new;
end $function$;

-- ── tickets_field_ready ──
CREATE OR REPLACE FUNCTION public.tickets_field_ready()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status = 'repaired' and old.status is distinct from 'repaired' then
    update public.field_jobs set status = 'ready_for_drop', updated_at = now()
     where organization_id = new.organization_id and linked_ticket_id = new.id and deleted_at is null
       and status in ('at_store','in_repair','picked_up')
       and lead_type in ('pickup','warranty_pickup');
  end if;
  return new;
exception when others then
  raise notice 'tickets_field_ready skipped: %', sqlerrm;
  return new;
end $function$;

-- ── vendor_return_transition ──
CREATE OR REPLACE FUNCTION public.vendor_return_transition(p_id text, p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  d        public.inventory_docs;
  v_from   text;
  v_to     text;
  v_name   text;
  v_lines  jsonb;
  v_data   jsonb;
  v_note   text := nullif(btrim(coalesce(p_payload ->> 'note', '')), '');
  v_now    text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_key    text;
  v_ids    uuid[];
  r        record;
  it       public.inventory_items;
  v_qty    numeric;
  v_cost   numeric;
  v_doc    text;
  v_n      integer := 0;
begin
  perform set_config('rox.vr_rpc', '1', true);
  select * into d from public.inventory_docs
   where id = p_id and organization_id = public.tenant_resolve_org(null) for update;
  if not found then raise exception 'vendor_return_not_found' using errcode = 'P0002'; end if;
  if d.doc_type <> 'vendor_return' or coalesce(d.data ->> 'v2', '') <> 'true' then
    raise exception 'vendor_return_not_v2' using errcode = '22023';
  end if;
  if auth.uid() is not null and not (public.auth_member_of_org(d.organization_id) and public.auth_branch_visible(d.branch_id)) then
    raise exception 'vendor_return_forbidden' using errcode = '42501';
  end if;
  select name into v_name from public.staff where id = public.auth_staff_id();
  v_name := coalesce(v_name, '');
  v_from := d.status;
  v_lines := d.lines;
  v_data := d.data;

  v_key := case p_action
    when 'submit' then 'create' when 'reopen' then 'create'
    when 'approve' then 'approve' when 'reject' then 'approve'
    when 'cancel' then 'cancel'
    when 'dispatch' then 'dispatch' when 'acknowledge' then 'dispatch'
    when 'settle' then 'settle' when 'receive_back' then 'settle' when 'record_replacement' then 'settle' when 'complete' then 'settle'
    else null end;
  if v_key is null then raise exception 'vendor_return_bad_action' using errcode = '22023'; end if;
  if auth.uid() is not null and not public.vr_key_ok(v_key) then
    raise exception 'vendor_return_forbidden: % needs the % permission', p_action, v_key using errcode = '42501';
  end if;

  select coalesce(array_agg((l -> 'unit' ->> 'unitId')::uuid), array[]::uuid[]) into v_ids
    from jsonb_array_elements(d.lines) l where l -> 'unit' ->> 'unitId' is not null;

  if p_action = 'submit' then
    if v_from not in ('draft', 'approval_rejected') then raise exception 'vendor_return_bad_transition: % → submit', v_from using errcode = '22023'; end if;
    if coalesce(btrim(d.party), '') = '' then raise exception 'vendor_return_vendor_required' using errcode = '22023'; end if;
    if jsonb_array_length(d.lines) = 0 then raise exception 'vendor_return_no_items' using errcode = '22023'; end if;
    if coalesce(btrim(d.data ->> 'primaryReason'), '') = '' then raise exception 'vendor_return_reason_required' using errcode = '22023'; end if;
    perform public.vr_check_units(d, 'in_stock', true, true);
    v_to := 'pending_approval';

  elsif p_action = 'reopen' then
    if v_from <> 'approval_rejected' then raise exception 'vendor_return_bad_transition: % → draft', v_from using errcode = '22023'; end if;
    v_to := 'draft';

  elsif p_action = 'reject' then
    if v_from <> 'pending_approval' then raise exception 'vendor_return_bad_transition: % → approval_rejected', v_from using errcode = '22023'; end if;
    if v_note is null then raise exception 'vendor_return_reason_required' using errcode = '22023'; end if;
    v_data := v_data || jsonb_build_object('rejectionReason', v_note);
    v_to := 'approval_rejected';

  elsif p_action = 'approve' then
    if v_from <> 'pending_approval' then raise exception 'vendor_return_bad_transition: % → return_pending', v_from using errcode = '22023'; end if;
    perform public.vr_check_units(d, 'in_stock', true, true);
    -- Reserve: one row per item, availability re-checked under the item's row lock.
    for r in select e.value ->> 'itemId' as item_id, sum(coalesce((e.value ->> 'qty')::numeric, 1)) as q
               from jsonb_array_elements(d.lines) e group by 1 loop
      select * into it from public.inventory_items where id = r.item_id and organization_id = d.organization_id for update;
      if not found or it.organization_id <> d.organization_id then raise exception 'vendor_return_item_missing: %', r.item_id using errcode = 'P0002'; end if;
      if coalesce(it.current_stock, 0) - coalesce(it.reserved_stock, 0) < r.q then
        raise exception 'vendor_return_not_enough_stock: % has % available, return needs %', it.name, coalesce(it.current_stock, 0) - coalesce(it.reserved_stock, 0), r.q using errcode = '22023';
      end if;
      update public.inventory_items set reserved_stock = coalesce(reserved_stock, 0) + r.q, updated_at = now() where id = r.item_id and organization_id = d.organization_id;
    end loop;
    update public.inventory_serials set status = 'return_reserved', updated_at = now() where organization_id = d.organization_id and id = any (v_ids) and status = 'in_stock';
    get diagnostics v_n = row_count;
    if v_n <> coalesce(array_length(v_ids, 1), 0) then raise exception 'vendor_return_unit_unavailable' using errcode = '22023'; end if;
    v_data := v_data || jsonb_build_object('reserved', true, 'approvedBy', v_name, 'approvedAt', v_now);
    v_to := 'return_pending';

  elsif p_action = 'cancel' then
    if v_from not in ('draft', 'pending_approval', 'return_pending') then
      raise exception 'vendor_return_cancel_after_dispatch' using errcode = '22023';
    end if;
    if v_from = 'return_pending' and v_note is null then raise exception 'vendor_return_reason_required' using errcode = '22023'; end if;
    if coalesce(d.data ->> 'reserved', '') = 'true' then
      update public.inventory_serials set status = 'in_stock', updated_at = now() where organization_id = d.organization_id and id = any (v_ids) and status = 'return_reserved';
      for r in select e.value ->> 'itemId' as item_id, sum(coalesce((e.value ->> 'qty')::numeric, 1)) as q
                 from jsonb_array_elements(d.lines) e group by 1 loop
        update public.inventory_items set reserved_stock = greatest(coalesce(reserved_stock, 0) - r.q, 0), updated_at = now() where id = r.item_id and organization_id = d.organization_id;
      end loop;
      v_data := v_data || jsonb_build_object('reserved', false);
    end if;
    v_data := v_data || jsonb_build_object('cancelReason', v_note, 'cancelledAt', v_now, 'cancelledBy', v_name);
    v_to := 'cancelled';

  elsif p_action = 'dispatch' then
    if v_from <> 'return_pending' then raise exception 'vendor_return_bad_transition: % → sent', v_from using errcode = '22023'; end if;
    perform public.vr_check_units(d, 'return_reserved', false, false);
    -- Units leave first, then stock: the "units never exceed stock" trigger then has nothing to trim.
    update public.inventory_serials set status = 'rma', ticket_id = d.id, used_at = now(), used_ref_type = 'vendor_return', updated_at = now()
     where organization_id = d.organization_id and id = any (v_ids) and status = 'return_reserved';
    for r in select e.value ->> 'itemId' as item_id, sum(coalesce((e.value ->> 'qty')::numeric, 1)) as q
               from jsonb_array_elements(d.lines) e group by 1 loop
      v_n := v_n + 1;
      select * into it from public.inventory_items where id = r.item_id and organization_id = d.organization_id for update;
      if not found then raise exception 'vendor_return_item_missing: %', r.item_id using errcode = 'P0002'; end if;
      if coalesce(it.current_stock, 0) < r.q then raise exception 'vendor_return_not_enough_stock: %', it.name using errcode = '22023'; end if;
      perform public.inventory_deplete_layers(r.item_id, r.q, d.organization_id);
      v_doc := d.id || '/' || v_n;
      insert into public.stock_movements (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
        values (v_doc, it.organization_id, it.branch_id, it.store, 'Vendor return ' || d.id || ' → ' || coalesce(d.party, ''), r.q,
                to_char(now(), 'DD/MM/YYYY'), v_name, 'Outward', 'completed', r.item_id);
      update public.inventory_items
         set current_stock = current_stock - r.q, reserved_stock = greatest(coalesce(reserved_stock, 0) - r.q, 0), updated_at = now()
       where id = r.item_id and organization_id = d.organization_id;
    end loop;
    v_lines := (select coalesce(jsonb_agg(e.value || jsonb_build_object('outcome', 'pending_inspection') order by e.ord), '[]'::jsonb)
                  from jsonb_array_elements(d.lines) with ordinality e(value, ord));
    v_data := v_data || jsonb_build_object('reserved', false, 'dispatchedAt', v_now, 'dispatchedBy', v_name,
                                           'dispatch', coalesce(p_payload -> 'dispatch', '{}'::jsonb));
    v_to := 'sent';

  elsif p_action = 'acknowledge' then
    if v_from not in ('sent', 'vendor_received', 'partially_accepted', 'vendor_rejected', 'settlement_pending') then
      raise exception 'vendor_return_bad_transition: % → acknowledge', v_from using errcode = '22023';
    end if;
    if jsonb_typeof(p_payload -> 'lines') <> 'array' or exists (
      select 1 from jsonb_array_elements(p_payload -> 'lines') x where x ->> 'outcome' not in ('accepted', 'rejected', 'pending_inspection')) then
      raise exception 'vendor_return_bad_outcome' using errcode = '22023';
    end if;
    v_lines := (select coalesce(jsonb_agg(
        case when pl.value is not null and coalesce(e.value ->> 'outcome', '') in ('', 'pending_inspection')
          then e.value || jsonb_build_object('outcome', pl.value ->> 'outcome',
                 'ack', jsonb_build_object('note', pl.value ->> 'note', 'at', v_now, 'by', v_name))
          else e.value end order by e.ord), '[]'::jsonb)
      from jsonb_array_elements(d.lines) with ordinality e(value, ord)
      left join jsonb_array_elements(p_payload -> 'lines') pl(value) on pl.value ->> 'key' = e.value ->> 'key');
    v_data := v_data || jsonb_build_object('vendorAck', jsonb_build_object('at', v_now, 'by', v_name,
                'ref', p_payload ->> 'ref', 'note', v_note));
    v_to := public.vr_derive_status(v_lines);

  elsif p_action = 'settle' then
    if v_from not in ('vendor_received', 'partially_accepted', 'settlement_pending', 'vendor_rejected') then
      raise exception 'vendor_return_bad_transition: % → settle', v_from using errcode = '22023';
    end if;
    if jsonb_typeof(p_payload -> 'lines') <> 'array' or exists (
      select 1 from jsonb_array_elements(p_payload -> 'lines') x
       where x ->> 'resolution' not in ('credit_note', 'refund', 'replacement', 'repair')
          or coalesce((x ->> 'amount')::numeric, 0) < 0) then
      raise exception 'vendor_return_bad_settlement' using errcode = '22023';
    end if;
    v_lines := (select coalesce(jsonb_agg(
        case when pl.value is not null and coalesce(e.value ->> 'outcome', '') in ('accepted', 'credit_note_pending', 'refund_pending', 'replacement_pending', 'repair_pending')
          then e.value || jsonb_build_object(
            'outcome', case pl.value ->> 'resolution'
              when 'credit_note' then case when coalesce((pl.value ->> 'received')::boolean, false) then 'credit_note_received' else 'credit_note_pending' end
              when 'refund'      then case when coalesce((pl.value ->> 'received')::boolean, false) then 'refund_received' else 'refund_pending' end
              when 'replacement' then 'replacement_pending'
              else 'repair_pending' end,
            'settlement', jsonb_build_object('resolution', pl.value ->> 'resolution', 'amount', (pl.value ->> 'amount')::numeric,
                'ref', pl.value ->> 'ref', 'received', coalesce((pl.value ->> 'received')::boolean, false), 'at', v_now, 'by', v_name, 'note', pl.value ->> 'note'))
          else e.value end order by e.ord), '[]'::jsonb)
      from jsonb_array_elements(d.lines) with ordinality e(value, ord)
      left join jsonb_array_elements(p_payload -> 'lines') pl(value) on pl.value ->> 'key' = e.value ->> 'key');
    v_to := public.vr_derive_status(v_lines);

  elsif p_action = 'receive_back' then
    if v_from not in ('vendor_received', 'partially_accepted', 'settlement_pending', 'vendor_rejected') then
      raise exception 'vendor_return_bad_transition: % → receive_back', v_from using errcode = '22023';
    end if;
    if jsonb_typeof(p_payload -> 'lines') <> 'array' then raise exception 'vendor_return_bad_settlement' using errcode = '22023'; end if;
    for r in select e.value as l, pl.value as p
               from jsonb_array_elements(d.lines) e join jsonb_array_elements(p_payload -> 'lines') pl on pl.value ->> 'key' = e.value ->> 'key' loop
      if not ((r.p ->> 'kind' = 'rejected' and r.l ->> 'outcome' = 'rejected') or (r.p ->> 'kind' = 'repaired' and r.l ->> 'outcome' = 'repair_pending')) then
        raise exception 'vendor_return_bad_outcome: line is %', coalesce(r.l ->> 'outcome', '?') using errcode = '22023';
      end if;
      if r.p ->> 'disposition' not in ('restock', 'scrap') then raise exception 'vendor_return_bad_disposition' using errcode = '22023'; end if;
      if r.p ->> 'disposition' = 'restock' then
        select * into it from public.inventory_items where id = r.l ->> 'itemId' and organization_id = d.organization_id for update;
        if not found then raise exception 'vendor_return_item_missing' using errcode = 'P0002'; end if;
        v_qty := coalesce((r.l ->> 'qty')::numeric, 1);
        v_cost := coalesce((r.l ->> 'unitCost')::numeric, public.inventory_weighted_avg_cost(it.id, d.organization_id), 0);
        v_n := v_n + 1;
        v_doc := d.id || '/BACK-' || (r.l ->> 'key');
        insert into public.inventory_stock_layers (organization_id, branch_id, item_id, source, qty_in, qty_remaining, unit_cost, movement_doc_number)
          values (it.organization_id, it.branch_id, it.id, 'adjustment', v_qty, v_qty, v_cost, v_doc);
        insert into public.stock_movements (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
          values (v_doc, it.organization_id, it.branch_id, 'Vendor return ' || d.id || ' (received back)', it.store, v_qty,
                  to_char(now(), 'DD/MM/YYYY'), v_name, 'Inward', 'completed', it.id);
        update public.inventory_items set current_stock = coalesce(current_stock, 0) + v_qty, updated_at = now() where id = it.id and organization_id = d.organization_id;
        if r.l -> 'unit' ->> 'unitId' is not null then
          update public.inventory_serials
             set status = 'in_stock', ticket_id = null, used_at = null, used_ref_type = null,
                 condition = coalesce(nullif(r.p ->> 'condition', ''), condition), updated_at = now()
           where organization_id = d.organization_id and id = (r.l -> 'unit' ->> 'unitId')::uuid and status = 'rma';
        end if;
      elsif r.l -> 'unit' ->> 'unitId' is not null then
        update public.inventory_serials set status = 'scrapped', updated_at = now() where organization_id = d.organization_id and id = (r.l -> 'unit' ->> 'unitId')::uuid and status = 'rma';
      end if;
    end loop;
    v_lines := (select coalesce(jsonb_agg(
        case when pl.value is not null and ((pl.value ->> 'kind' = 'rejected' and e.value ->> 'outcome' = 'rejected')
                                          or (pl.value ->> 'kind' = 'repaired' and e.value ->> 'outcome' = 'repair_pending'))
          then e.value || jsonb_build_object(
            'outcome', case pl.value ->> 'kind' when 'rejected' then 'rejected_received' else 'repaired_received' end,
            'back', jsonb_build_object('disposition', pl.value ->> 'disposition', 'condition', pl.value ->> 'condition',
                                       'note', pl.value ->> 'note', 'at', v_now, 'by', v_name))
          else e.value end order by e.ord), '[]'::jsonb)
      from jsonb_array_elements(d.lines) with ordinality e(value, ord)
      left join jsonb_array_elements(p_payload -> 'lines') pl(value) on pl.value ->> 'key' = e.value ->> 'key');
    v_to := public.vr_derive_status(v_lines);

  elsif p_action = 'record_replacement' then
    if v_from not in ('vendor_received', 'partially_accepted', 'settlement_pending', 'vendor_rejected') then
      raise exception 'vendor_return_bad_transition: % → record_replacement', v_from using errcode = '22023';
    end if;
    if jsonb_typeof(p_payload -> 'lines') <> 'array' then raise exception 'vendor_return_bad_settlement' using errcode = '22023'; end if;
    for r in select e.value as l, pl.value as p
               from jsonb_array_elements(d.lines) e join jsonb_array_elements(p_payload -> 'lines') pl on pl.value ->> 'key' = e.value ->> 'key' loop
      if r.l ->> 'outcome' <> 'replacement_pending' then raise exception 'vendor_return_bad_outcome' using errcode = '22023'; end if;
      if r.l -> 'unit' ->> 'unitId' is not null then
        if jsonb_array_length(coalesce(r.p -> 'unitCodes', '[]'::jsonb)) <> 1
           or (select count(*) from public.inventory_serials s
                where s.organization_id = d.organization_id and s.item_id = r.l ->> 'itemId' and s.status = 'in_stock'
                  and s.unit_code in (select jsonb_array_elements_text(r.p -> 'unitCodes'))) <> 1 then
          raise exception 'vendor_return_replacement_unit_missing' using errcode = '22023';
        end if;
        update public.inventory_serials set status = 'returned', updated_at = now() where organization_id = d.organization_id and id = (r.l -> 'unit' ->> 'unitId')::uuid and status = 'rma';
      end if;
    end loop;
    v_lines := (select coalesce(jsonb_agg(
        case when pl.value is not null and e.value ->> 'outcome' = 'replacement_pending'
          then e.value || jsonb_build_object('outcome', 'replacement_received',
                 'replacement', jsonb_build_object('unitCodes', coalesce(pl.value -> 'unitCodes', '[]'::jsonb), 'at', v_now, 'by', v_name))
          else e.value end order by e.ord), '[]'::jsonb)
      from jsonb_array_elements(d.lines) with ordinality e(value, ord)
      left join jsonb_array_elements(p_payload -> 'lines') pl(value) on pl.value ->> 'key' = e.value ->> 'key');
    v_to := public.vr_derive_status(v_lines);

  elsif p_action = 'complete' then
    if v_from not in ('vendor_received', 'partially_accepted', 'settlement_pending', 'vendor_rejected') then
      raise exception 'vendor_return_bad_transition: % → completed', v_from using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(d.lines) e
                where coalesce(e.value ->> 'outcome', '') not in ('replacement_received', 'refund_received', 'credit_note_received', 'repaired_received', 'rejected_received')) then
      raise exception 'vendor_return_unresolved_items' using errcode = '22023';
    end if;
    v_data := v_data || jsonb_build_object('completedAt', v_now, 'completedBy', v_name);
    v_to := 'completed';
  end if;

  v_data := v_data || jsonb_build_object('history',
    coalesce(d.data -> 'history', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', v_now, 'by', v_name, 'action', p_action, 'from', v_from, 'to', v_to, 'note', v_note)));

  update public.inventory_docs set status = v_to, lines = v_lines, data = v_data, updated_at = now() where id = d.id and organization_id = d.organization_id returning * into d;
  return to_jsonb(d);
end;
$function$;

-- ── vendor_return_v2_guard ──
CREATE OR REPLACE FUNCTION public.vendor_return_v2_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old public.inventory_docs;
begin
  if auth.uid() is null or coalesce(current_setting('rox.vr_rpc', true), '') = '1' then
    return new;                                   -- service role / the workflow RPC
  end if;
  if new.doc_type <> 'vendor_return' then return new; end if;
  if tg_op = 'UPDATE' then v_old := old; else select * into v_old from public.inventory_docs where id = new.id and organization_id = new.organization_id; end if;
  if v_old.id is null then
    if coalesce(new.data ->> 'v2', '') = 'true' and new.status <> 'draft' then
      raise exception 'vendor_return_use_workflow' using errcode = '42501';
    end if;
    return new;
  end if;
  if coalesce(v_old.data ->> 'v2', '') <> 'true' and coalesce(new.data ->> 'v2', '') <> 'true' then
    return new;                                   -- legacy return: unchanged behaviour
  end if;
  if coalesce(v_old.data ->> 'v2', '') <> 'true' or coalesce(new.data ->> 'v2', '') <> 'true' then
    raise exception 'vendor_return_use_workflow' using errcode = '42501';
  end if;
  if v_old.status <> 'draft' or new.status <> 'draft' then
    raise exception 'vendor_return_use_workflow' using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- ── vr_check_units ──
CREATE OR REPLACE FUNCTION public.vr_check_units(d inventory_docs, p_expect text, p_check_vendor boolean, p_check_other boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  s public.inventory_serials;
  v_ids text[];
begin
  select coalesce(array_agg(l -> 'unit' ->> 'unitId'), array[]::text[]) into v_ids
    from jsonb_array_elements(d.lines) l where l -> 'unit' ->> 'unitId' is not null;
  if (select count(distinct x) from unnest(v_ids) x) <> coalesce(array_length(v_ids, 1), 0) then
    raise exception 'vendor_return_duplicate_unit' using errcode = '23505';
  end if;
  for r in select e.value as l from jsonb_array_elements(d.lines) e where e.value -> 'unit' ->> 'unitId' is not null loop
    select * into s from public.inventory_serials where id = (r.l -> 'unit' ->> 'unitId')::uuid;
    if not found or s.organization_id <> d.organization_id then
      raise exception 'vendor_return_unit_missing: %', coalesce(r.l -> 'unit' ->> 'unitCode', '?') using errcode = 'P0002';
    end if;
    if s.status <> p_expect then
      raise exception 'vendor_return_unit_unavailable: % is % (needs %)', coalesce(s.unit_code, s.id::text), s.status, p_expect using errcode = '22023';
    end if;
    -- A unit with no vendor on record (opening stock / imports) is allowed; one tagged with ANOTHER vendor never is.
    if p_check_vendor and btrim(coalesce(s.vendor, '')) <> '' and lower(btrim(s.vendor)) <> lower(btrim(coalesce(d.party, ''))) then
      raise exception 'vendor_return_vendor_mismatch: % was not bought from %', coalesce(s.unit_code, s.id::text), d.party using errcode = '22023';
    end if;
  end loop;
  if p_check_other and exists (
    select 1 from public.inventory_docs o, jsonb_array_elements(o.lines) ol
     where o.organization_id = d.organization_id and o.id <> d.id and o.doc_type = 'vendor_return' and o.data ->> 'v2' = 'true' and public.vr_is_active(o.status)
       and ol -> 'unit' ->> 'unitId' = any (v_ids)
  ) then
    raise exception 'vendor_return_unit_in_other_return' using errcode = '23505';
  end if;
end;
$function$;
