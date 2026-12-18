-- ============================================================================
-- 0148: Push to Ticket + Store "Assigned" bucket (lead id / field id identity)
--
--  1. leads.assigned_store_id backfill (the reliable key for "assigned to store").
--  2. leads_sel_push_ticket: a view-only Store Manager (leads_push_to_ticket) can
--     READ leads of their store scope AND leads assigned to their store. Read
--     only: leads_upd / leads_ownership_guard are untouched.
--  3. store_assigned_leads(from, to, q): the shop "Assigned" bucket. Returns the
--     leads routed to a store the caller may operate in. Any shop user can read
--     it (no permission gate yet, by product decision); data is limited to the
--     caller's own stores via auth_branch_visible().
--  4. store_assigned_lead_get(lead): single lead for ticket prefill.
--  5. lead_push_link_ticket(lead, ticket, label): links the created ticket back
--     to the lead + records the conversion event, for users who cannot UPDATE
--     leads (store manager / reception). The lead owner / sales attribution is
--     never changed.
-- Idempotent.
-- ============================================================================

-- 1) Backfill assigned_store_id from the legacy name (only where missing).
update public.leads l
   set assigned_store_id = b.id
  from public.branches b
 where l.assigned_store_id is null
   and l.assigned_store is not null
   and l.assigned_store <> ''
   and b.organization_id = l.organization_id
   and lower(b.name) = lower(l.assigned_store);

create index if not exists leads_assigned_store_idx
  on public.leads (assigned_store_id, routed_at desc) where assigned_store_id is not null;

-- 2) Read-only Store Manager visibility.
drop policy if exists leads_sel_push_ticket on public.leads;
create policy leads_sel_push_ticket on public.leads for select to authenticated
using (
  public.auth_member_of_org(organization_id)
  and deleted_at is null
  and public.auth_has_any(array['leads_push_to_ticket'])
  and (
    public.auth_branch_visible(branch_id)
    or (assigned_store_id is not null and public.auth_branch_visible(assigned_store_id))
  )
);

-- Shared entitlement: may the caller read this lead through the store bucket?
create or replace function public.lead_store_bucket_visible(l public.leads)
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    auth.uid() is not null
    and public.auth_member_of_org(l.organization_id)
    and l.deleted_at is null
    and (
      (l.fulfilment_route = 'STORE_VISIT'
        and l.assigned_store_id is not null
        and public.auth_branch_visible(l.assigned_store_id))
      or public.lead_ordinary_visible(l)
    ), false);
$$;
revoke all on function public.lead_store_bucket_visible(public.leads) from public, anon, authenticated;

-- 3) The bucket. p_q (a lead number fragment) ignores the date window so a
--    customer can be found by the id they quote, whatever day it was routed.
create or replace function public.store_assigned_leads(
  p_from timestamptz default null,
  p_to   timestamptz default null,
  p_q    text default null
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(row_json order by routed desc)
    from (
      select
        coalesce(l.routed_at, l.updated_at) as routed,
        (to_jsonb(l) || jsonb_build_object(
          'discount', 0, 'expected_value', 0,
          'store_name', (select b.name from public.branches b where b.id = l.assigned_store_id),
          'owner_name', coalesce(l.assigned_to_name, (select s.name from public.staff s where s.id = l.assigned_user_id))
        )) as row_json
      from public.leads l
      where l.fulfilment_route = 'STORE_VISIT'
        and l.assigned_store_id is not null
        and l.deleted_at is null
        and public.auth_member_of_org(l.organization_id)
        and public.auth_branch_visible(l.assigned_store_id)
        and (
          (v_q is not null and (l.lead_no ilike '%' || v_q || '%'))
          or (v_q is null
              and (p_from is null or coalesce(l.routed_at, l.updated_at) >= p_from)
              and (p_to   is null or coalesce(l.routed_at, l.updated_at) <  p_to))
        )
      order by coalesce(l.routed_at, l.updated_at) desc
      limit 300
    ) t
  ), '[]'::jsonb);
end;
$$;
grant execute on function public.store_assigned_leads(timestamptz, timestamptz, text) to authenticated;

-- 4) One lead for ticket prefill (store bucket OR ordinary visibility).
create or replace function public.store_assigned_lead_get(p_lead uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_l public.leads;
begin
  if auth.uid() is null then return null; end if;
  select * into v_l from public.leads where id = p_lead and deleted_at is null;
  if not found then return null; end if;
  if not coalesce(public.lead_store_bucket_visible(v_l), false)
     and not (coalesce(public.auth_has_any(array['leads_push_to_ticket']), false)
              and public.auth_member_of_org(v_l.organization_id)
              and (public.auth_branch_visible(v_l.branch_id)
                   or (v_l.assigned_store_id is not null and public.auth_branch_visible(v_l.assigned_store_id)))) then
    return null;
  end if;
  v_l.discount := 0; v_l.expected_value := 0;
  return to_jsonb(v_l);
end;
$$;
grant execute on function public.store_assigned_lead_get(uuid) to authenticated;

-- 5) Link the created ticket back to the lead (never touches owner / agent).
create or replace function public.lead_push_link_ticket(p_lead uuid, p_ticket text, p_label text default null)
returns boolean
language plpgsql volatile security definer set search_path = public as $$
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
$$;
grant execute on function public.lead_push_link_ticket(uuid, text, text) to authenticated;
