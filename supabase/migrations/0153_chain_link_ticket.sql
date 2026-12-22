-- ============================================================================
-- 0153: ONE spine from Lead → Field job → Ninja → Store → Ticket.
--
--   chain_link_ticket(ticket, lead?, job?)
--     Called by EVERY path that creates a ticket (Lead "Push to Ticket", Field
--     table push, the Ninja app, store counter). In one transaction it
--       • links the Field job (field_jobs.linked_ticket_id),
--       • links the originating Lead (linked_ticket_id + conversion_source +
--         a 'ticket_created' conversion event) — WITHOUT touching its owner,
--       • returns the chain ids so the caller can show L-xxx → FJ-xxx → T-xxx.
--     The lead is taken from the job when only the job is given.
--   Works for users who cannot UPDATE leads / field jobs (store manager,
--   reception, Ninja) because it is SECURITY DEFINER with its own guard:
--   the caller must be the ticket's creator or hold a ticket-creating key,
--   and must be able to see the job / lead.
--
--   Store link: every route now stamps leads.assigned_store_id (the store that
--   serves the customer) — set by the app on routing; backfilled here from the
--   field job's operational store for existing routed leads.
-- ============================================================================

-- Backfill: routed field leads → their operational store.
update public.leads l
   set assigned_store_id = j.branch_id,
       assigned_store = coalesce(nullif(l.assigned_store, ''), (select b.name from public.branches b where b.id = j.branch_id))
  from public.field_jobs j
 where l.assigned_store_id is null
   and j.branch_id is not null
   and public.field_try_uuid(j.lead_id) = l.id
   and l.fulfilment_route in ('PICKUP_DROP', 'ON_SITE');

create or replace function public.chain_link_ticket(p_ticket text, p_lead uuid default null, p_job uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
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

  select id, organization_id, created_by into v_t from public.tickets where id = p_ticket;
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
$$;
grant execute on function public.chain_link_ticket(text, uuid, uuid) to authenticated;
