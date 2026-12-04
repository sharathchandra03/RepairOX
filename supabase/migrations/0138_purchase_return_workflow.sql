-- ============================================================================
-- 0138 — Purchase Return workflow (v2 of the existing "vendor_return" document).
--
-- No new tables. A v2 return is still ONE row in inventory_docs
-- (doc_type = 'vendor_return', data.v2 = true). Each returned physical piece is a
-- line carrying its Unit ID (inventory_serials.id); quantity-based items are a line
-- with a qty. Legacy returns (no data.v2) are untouched and keep working.
--
-- Lifecycle (enforced HERE, not in the browser):
--   draft → pending_approval → return_pending → sent (dispatched)
--        → vendor_received | partially_accepted | vendor_rejected | settlement_pending
--        → completed
--   exceptional: approval_rejected, cancelled (only before dispatch)
--
-- Stock rules
--   draft / pending_approval : nothing moves.
--   approve  (return_pending): units become 'return_reserved', items.reserved_stock += qty
--                              (so availableStock = on hand − reserved drops, on hand does not).
--   dispatch (sent)         : on hand −= qty AND reserved −= qty in ONE transaction (never twice),
--                              cost layers depleted, one stock_movements row per item, units → 'rma'.
--   cancel before dispatch  : reservation released.
--   receive_back            : rejected / repaired item physically back → inspected → restock or scrap.
--   record_replacement      : links the new Unit IDs (received through the normal stock-in path)
--                              to the returned unit.
--
-- Access: vendor_returns_create / _approve / _dispatch / _settle / _cancel, each with the same
-- coarse fallbacks as CAP.vendorReturn in capabilities.ts (CAP ↔ SQL lockstep).
-- Additive + idempotent.
-- ============================================================================

-- ── 1. Unit status for reserved-for-return ──────────────────────────────────
alter table public.inventory_serials drop constraint if exists inventory_serials_status_check;
alter table public.inventory_serials add constraint inventory_serials_status_check
  check (status in ('in_stock','installed','sold','returned','rma','scrapped','removed','return_reserved'));

-- ── 2. Seed the new keys so the matrix reflects today's access ──────────────
insert into public.role_permissions (role_id, permission_key)
select distinct rp.role_id, k.perm
  from public.role_permissions rp
  join (values
    ('vendor_returns_create',   array['manage_purchases','manage_inventory','full_access','*']),
    ('vendor_returns_approve',  array['approve_inventory','manage_inventory','full_access','*']),
    ('vendor_returns_dispatch', array['manage_purchases','manage_inventory','full_access','*']),
    ('vendor_returns_settle',   array['manage_purchases','manage_inventory','full_access','*']),
    ('vendor_returns_cancel',   array['manage_purchases','manage_inventory','full_access','*'])
  ) as k(perm, src) on rp.permission_key = any (k.src)
 where rp.role_id <> 'ninja'
on conflict (role_id, permission_key) do nothing;

-- ── 3. inv_doc_allowed: vendor_return is also governed by the new keys ───────
create or replace function public.inv_doc_allowed(p_type text, p_write boolean)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_type = 'vendor_return' then
      public.auth_has_any(array['manage_purchases','manage_vendors','manage_inventory',
        'vendor_returns_create','vendor_returns_approve','vendor_returns_dispatch','vendor_returns_settle','vendor_returns_cancel'])
    when p_type in ('purchase_order', 'grn') then
      public.auth_has_any(array['manage_purchases','manage_vendors','manage_inventory'])
    when p_type = 'write_off' then
      case when p_write
        then public.auth_has_any(array['loss_damage_report','loss_damage_verify','loss_damage_approve','loss_damage_reject'])
        else public.auth_has_any(array['loss_damage_view','loss_damage_reports','loss_damage_report','loss_damage_verify','loss_damage_approve','loss_damage_reject'])
      end
    when p_type = 'stock_count' then
      case when p_write
        then public.auth_has_any(array['stock_audit_create','stock_audit_count','stock_audit_review','stock_audit_approve','stock_audit_approve_high','stock_audit_cancel'])
        else public.auth_has_any(array['stock_audit_view','stock_audit_reports','stock_audit_create','stock_audit_count','stock_audit_review','stock_audit_approve','stock_audit_approve_high','stock_audit_cancel'])
      end
    when p_write then
      public.auth_has_any(array['manage_inventory','adjust_stock','transfer_inventory','approve_inventory','create_item','edit_item','manage_purchases'])
    else
      public.auth_has_any(array['view_inventory','manage_inventory','adjust_stock','transfer_inventory','approve_inventory','create_item','edit_item','manage_purchases'])
  end;
$$;
grant execute on function public.inv_doc_allowed(text, boolean) to authenticated;

-- ── 4. Pure helpers ─────────────────────────────────────────────────────────
create or replace function public.vr_is_active(p_status text)
returns boolean language sql immutable as $$
  select p_status in ('pending_approval','return_pending','sent','vendor_received','partially_accepted','vendor_rejected','settlement_pending');
$$;

-- Overall status derived from item-level outcomes (mirror: deriveReturnStatus in lib/vendor-return.ts).
create or replace function public.vr_derive_status(p_lines jsonb)
returns text language sql immutable as $$
  select case
    when count(*) = 0 then 'sent'
    when count(*) filter (where o in ('', 'pending_inspection')) > 0 then 'vendor_received'
    when count(*) filter (where o = 'rejected') > 0
         and count(*) filter (where o in ('accepted','credit_note_pending','refund_pending','replacement_pending','repair_pending',
                                           'replacement_received','refund_received','credit_note_received','repaired_received')) > 0 then 'partially_accepted'
    when count(*) filter (where o = 'rejected') > 0 then 'vendor_rejected'
    else 'settlement_pending'
  end
  from (select coalesce(x ->> 'outcome', '') as o from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x) t;
$$;

create or replace function public.vr_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case p_key
    when 'create'   then public.auth_has_any(array['vendor_returns_create','manage_purchases','manage_inventory'])
    when 'approve'  then public.auth_has_any(array['vendor_returns_approve','approve_inventory','manage_inventory'])
    when 'dispatch' then public.auth_has_any(array['vendor_returns_dispatch','manage_purchases','manage_inventory'])
    when 'settle'   then public.auth_has_any(array['vendor_returns_settle','manage_purchases','manage_inventory'])
    when 'cancel'   then public.auth_has_any(array['vendor_returns_cancel','manage_purchases','manage_inventory'])
    else false end, false);
$$;
grant execute on function public.vr_key_ok(text) to authenticated;

-- Every unit on the return must be in the expected state (and belong to the vendor when entering the flow).
create or replace function public.vr_check_units(d public.inventory_docs, p_expect text, p_check_vendor boolean, p_check_other boolean)
returns void language plpgsql security definer set search_path = public as $$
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
     where o.id <> d.id and o.doc_type = 'vendor_return' and o.data ->> 'v2' = 'true' and public.vr_is_active(o.status)
       and ol -> 'unit' ->> 'unitId' = any (v_ids)
  ) then
    raise exception 'vendor_return_unit_in_other_return' using errcode = '23505';
  end if;
end;
$$;

-- ── 5. Direct-write guard: a v2 return can only be edited freely while it is a draft ─
create or replace function public.vendor_return_v2_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old public.inventory_docs;
begin
  if auth.uid() is null or coalesce(current_setting('rox.vr_rpc', true), '') = '1' then
    return new;                                   -- service role / the workflow RPC
  end if;
  if new.doc_type <> 'vendor_return' then return new; end if;
  if tg_op = 'UPDATE' then v_old := old; else select * into v_old from public.inventory_docs where id = new.id; end if;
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
$$;
drop trigger if exists vendor_return_v2_guard_trg on public.inventory_docs;
create trigger vendor_return_v2_guard_trg
  before insert or update on public.inventory_docs
  for each row execute function public.vendor_return_v2_guard();

-- ── 6. The workflow RPC ─────────────────────────────────────────────────────
-- p_action: submit | approve | reject | reopen | cancel | dispatch | acknowledge | settle
--           | receive_back | record_replacement | complete
create or replace function public.vendor_return_transition(p_id text, p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  select * into d from public.inventory_docs where id = p_id for update;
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
      select * into it from public.inventory_items where id = r.item_id for update;
      if not found or it.organization_id <> d.organization_id then raise exception 'vendor_return_item_missing: %', r.item_id using errcode = 'P0002'; end if;
      if coalesce(it.current_stock, 0) - coalesce(it.reserved_stock, 0) < r.q then
        raise exception 'vendor_return_not_enough_stock: % has % available, return needs %', it.name, coalesce(it.current_stock, 0) - coalesce(it.reserved_stock, 0), r.q using errcode = '22023';
      end if;
      update public.inventory_items set reserved_stock = coalesce(reserved_stock, 0) + r.q, updated_at = now() where id = r.item_id;
    end loop;
    update public.inventory_serials set status = 'return_reserved', updated_at = now() where id = any (v_ids) and status = 'in_stock';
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
      update public.inventory_serials set status = 'in_stock', updated_at = now() where id = any (v_ids) and status = 'return_reserved';
      for r in select e.value ->> 'itemId' as item_id, sum(coalesce((e.value ->> 'qty')::numeric, 1)) as q
                 from jsonb_array_elements(d.lines) e group by 1 loop
        update public.inventory_items set reserved_stock = greatest(coalesce(reserved_stock, 0) - r.q, 0), updated_at = now() where id = r.item_id;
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
     where id = any (v_ids) and status = 'return_reserved';
    for r in select e.value ->> 'itemId' as item_id, sum(coalesce((e.value ->> 'qty')::numeric, 1)) as q
               from jsonb_array_elements(d.lines) e group by 1 loop
      v_n := v_n + 1;
      select * into it from public.inventory_items where id = r.item_id for update;
      if coalesce(it.current_stock, 0) < r.q then raise exception 'vendor_return_not_enough_stock: %', it.name using errcode = '22023'; end if;
      perform public.inventory_deplete_layers(r.item_id, r.q);
      v_doc := d.id || '/' || v_n;
      insert into public.stock_movements (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
        values (v_doc, it.organization_id, it.branch_id, it.store, 'Vendor return ' || d.id || ' → ' || coalesce(d.party, ''), r.q,
                to_char(now(), 'DD/MM/YYYY'), v_name, 'Outward', 'completed', r.item_id);
      update public.inventory_items
         set current_stock = current_stock - r.q, reserved_stock = greatest(coalesce(reserved_stock, 0) - r.q, 0), updated_at = now()
       where id = r.item_id;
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
        select * into it from public.inventory_items where id = r.l ->> 'itemId' for update;
        if not found then raise exception 'vendor_return_item_missing' using errcode = 'P0002'; end if;
        v_qty := coalesce((r.l ->> 'qty')::numeric, 1);
        v_cost := coalesce((r.l ->> 'unitCost')::numeric, public.inventory_weighted_avg_cost(it.id), 0);
        v_n := v_n + 1;
        v_doc := d.id || '/BACK-' || (r.l ->> 'key');
        insert into public.inventory_stock_layers (organization_id, branch_id, item_id, source, qty_in, qty_remaining, unit_cost, movement_doc_number)
          values (it.organization_id, it.branch_id, it.id, 'adjustment', v_qty, v_qty, v_cost, v_doc);
        insert into public.stock_movements (doc_number, organization_id, branch_id, from_store, to_store, items, movement_date, movement_user, movement_type, status, item_id)
          values (v_doc, it.organization_id, it.branch_id, 'Vendor return ' || d.id || ' (received back)', it.store, v_qty,
                  to_char(now(), 'DD/MM/YYYY'), v_name, 'Inward', 'completed', it.id);
        update public.inventory_items set current_stock = coalesce(current_stock, 0) + v_qty, updated_at = now() where id = it.id;
        if r.l -> 'unit' ->> 'unitId' is not null then
          update public.inventory_serials
             set status = 'in_stock', ticket_id = null, used_at = null, used_ref_type = null,
                 condition = coalesce(nullif(r.p ->> 'condition', ''), condition), updated_at = now()
           where id = (r.l -> 'unit' ->> 'unitId')::uuid and status = 'rma';
        end if;
      elsif r.l -> 'unit' ->> 'unitId' is not null then
        update public.inventory_serials set status = 'scrapped', updated_at = now() where id = (r.l -> 'unit' ->> 'unitId')::uuid and status = 'rma';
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
        update public.inventory_serials set status = 'returned', updated_at = now() where id = (r.l -> 'unit' ->> 'unitId')::uuid and status = 'rma';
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

  update public.inventory_docs set status = v_to, lines = v_lines, data = v_data, updated_at = now() where id = d.id returning * into d;
  return to_jsonb(d);
end;
$$;
revoke all on function public.vendor_return_transition(text, text, jsonb) from public;
grant execute on function public.vendor_return_transition(text, text, jsonb) to authenticated;
