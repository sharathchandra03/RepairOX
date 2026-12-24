-- ============================================================================
-- 0161 — Multi-company hardening (from the security review of 0158–0160)
--
--   1. The migration ledger (schema_migrations / schema_backfill_marks) was
--      writable with the public anon key. Locked to the database owner.
--   2. 97 SECURITY DEFINER functions could be called with the anon key, some
--      of them taking any company id (GPS purge, notifications, staff lists,
--      counters). Anonymous EXECUTE is removed from every SECURITY DEFINER
--      function except the RLS helpers that policies need; internal helpers
--      lose end-user EXECUTE altogether (only the server and other database
--      functions call them).
--   3. The "*" wildcard can only exist in RepairOX's own (internal) company.
--   4. Every reference from a company row to a store, staff member, lead,
--      trip … (uuid keys) becomes a composite foreign key on
--      (organization_id, id), so a row can never point at another company's
--      record even when someone knows its id.
-- ============================================================================

-- ── 1. Migration ledger: database owner only ────────────────────────────────
alter table public.schema_migrations enable row level security;
alter table public.schema_backfill_marks enable row level security;
revoke all on public.schema_migrations, public.schema_backfill_marks from public, anon, authenticated;

-- ── 2. Function privileges ──────────────────────────────────────────────────
do $$
declare
  f        record;
  v_policy text;
  internal text[] := array[
    -- called only by other database functions / triggers / the server
    'field_purge_old_points', 'field_ops_notify', 'field_ops_staff_with', 'field_assign_open_trip',
    'field_ninja_assignable', 'field_ninja_eligible', 'field_org_today', 'field_trip_job_ref',
    'iu_staff_name', 'inv_usage_vendor_return_sync', 'inventory_deplete_layers', 'invoice_line_qty',
    'invoice_refundable_base', 'lead_msg_chain', 'lead_msg_is_party', 'lead_store_mode_for',
    'default_lead_store_for', 'next_deal_id', 'next_doc_number', 'next_inventory_code',
    'next_item_return_id', 'next_refund_id', 'org_effective_plan', 'org_has_feature',
    'prune_stale_sessions', 'vr_check_units', 'vr_key_ok', 'expire_lapsed_subscriptions',
    'sync_price_list_for_item', 'promote_customer', 'lead_agent_eligible', 'lead_last_activity'
  ];
begin
  select string_agg(coalesce(qual, '') || ' ' || coalesce(with_check, ''), E'\n')
    into v_policy
    from pg_policies where schemaname in ('public', 'storage');

  for f in
    select p.oid, p.oid::regprocedure as sig, p.proname
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.prokind = 'f'
       and p.prosecdef
       and p.prorettype <> 'trigger'::regtype
  loop
    if f.proname = any (internal) then
      execute format('revoke all on function %s from public, anon, authenticated', f.sig);
      execute format('grant execute on function %s to service_role', f.sig);
    elsif v_policy ~ ('\m' || f.proname || '\(') then
      -- RLS helper: policies evaluate it for every caller, anon included. It
      -- only describes the caller (no arbitrary company/row lookups).
      null;
    else
      -- Keep exactly the access signed-in users had, drop anonymous access.
      if has_function_privilege('authenticated', f.oid, 'execute') then
        execute format('grant execute on function %s to authenticated', f.sig);
      end if;
      execute format('grant execute on function %s to service_role', f.sig);
      execute format('revoke all on function %s from public, anon', f.sig);
    end if;
  end loop;
end $$;

-- ── 3. "*" only in RepairOX's own company ──────────────────────────────────
create or replace function public.enforce_wildcard_owner_only()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  -- The platform wildcard '*' is restricted to the owner roles of RepairOX's
  -- own (internal) company. Client companies use full_access (store-scoped).
  if NEW.permission_key = '*'
     and (not public.role_may_hold_wildcard(NEW.role_id)
          or not coalesce((select o.is_internal from public.organizations o where o.id = NEW.organization_id), false)) then
    raise exception
      'The platform wildcard "*" is reserved for RepairOX. Use full_access (store-scoped) for full ACTION access.'
      using errcode = 'check_violation';
  end if;
  return NEW;
end;
$function$;

-- ── 4. Composite keys for uuid-keyed company records ───────────────────────
-- field_jobs is referenced by trips / events / tokens; its company is always set.
do $$
begin
  if not exists (select 1 from public.field_jobs where organization_id is null) then
    alter table public.field_jobs alter column organization_id set not null;
  end if;
end $$;

do $$
declare
  fk     record;
  v_list jsonb := '[]'::jsonb;
  f      jsonb;
  v_del  text;
  v_upd  text;
  v_n    int := 0;
begin
  for fk in
    select c.conname, c.conrelid::regclass as src, c.confrelid::regclass as dst,
           c.confupdtype, c.confdeltype, c.condeferrable, c.condeferred,
           (select a.attname from pg_attribute a where a.attrelid = c.conrelid and a.attnum = c.conkey[1]) as col,
           (select a.attname from pg_attribute a where a.attrelid = c.confrelid and a.attnum = c.confkey[1]) as refcol
      from pg_constraint c
     where c.contype = 'f'
       and c.connamespace = 'public'::regnamespace
       and array_length(c.conkey, 1) = 1
       and c.confrelid <> 'public.organizations'::regclass
       -- the referencing table belongs to a company …
       and exists (select 1 from pg_attribute a where a.attrelid = c.conrelid
                    and a.attname = 'organization_id' and not a.attisdropped)
       -- … and so does every row of the referenced table
       and exists (select 1 from pg_attribute a where a.attrelid = c.confrelid
                    and a.attname = 'organization_id' and a.attnotnull and not a.attisdropped)
       -- the referenced column is that table's single-column primary key
       and exists (select 1 from pg_constraint pk where pk.conrelid = c.confrelid and pk.contype = 'p'
                    and pk.conkey = c.confkey)
       and (select a.attname from pg_attribute a where a.attrelid = c.conrelid and a.attnum = c.conkey[1]) <> 'organization_id'
  loop
    v_list := v_list || jsonb_build_object(
      'name', fk.conname, 'src', fk.src::text, 'dst', fk.dst::text, 'col', fk.col, 'refcol', fk.refcol,
      'upd', fk.confupdtype, 'del', fk.confdeltype, 'deferrable', fk.condeferrable, 'deferred', fk.condeferred);
  end loop;

  -- A (organization_id, id) key on every referenced table.
  for f in select distinct on (x ->> 'dst') x from jsonb_array_elements(v_list) x loop
    if not exists (
      select 1 from pg_constraint u
       where u.conrelid = (f ->> 'dst')::regclass and u.contype in ('u', 'p')
         and u.conkey = array[
           (select attnum from pg_attribute where attrelid = (f ->> 'dst')::regclass and attname = 'organization_id'),
           (select attnum from pg_attribute where attrelid = (f ->> 'dst')::regclass and attname = f ->> 'refcol')]::int2[]) then
      execute format('alter table %s add constraint %I unique (organization_id, %I)',
                     f ->> 'dst', left(replace(f ->> 'dst', 'public.', '') || '_org_' || (f ->> 'refcol') || '_key', 63), f ->> 'refcol');
    end if;
  end loop;

  for f in select * from jsonb_array_elements(v_list) loop
    v_del := case f ->> 'del'
               when 'c' then 'on delete cascade'
               when 'r' then 'on delete restrict'
               when 'n' then format('on delete set null (%I)', f ->> 'col')
               when 'd' then format('on delete set default (%I)', f ->> 'col')
               else 'on delete no action' end;
    v_upd := case f ->> 'upd' when 'c' then 'on update cascade' when 'r' then 'on update restrict' else 'on update no action' end;
    if f ->> 'upd' in ('n', 'd') then
      raise exception '0161: FK % uses ON UPDATE SET NULL/DEFAULT', f ->> 'name';
    end if;
    execute format('alter table %s drop constraint %I', f ->> 'src', f ->> 'name');
    execute format('alter table %s add constraint %I foreign key (organization_id, %I) references %s (organization_id, %I) %s %s%s',
                   f ->> 'src', f ->> 'name', f ->> 'col', f ->> 'dst', f ->> 'refcol', v_del, v_upd,
                   case when (f ->> 'deferrable')::boolean
                        then case when (f ->> 'deferred')::boolean then ' deferrable initially deferred' else ' deferrable' end
                        else '' end);
    v_n := v_n + 1;
  end loop;
  raise notice '0161: % company references made composite', v_n;
end $$;

-- ── 5. demo_visits (device / IP log of the demo account) ────────────────────
-- Any signed-in user of any company could read it. Now only RepairOX's own
-- company (where the demo account lives) can read / upsert it.
drop policy if exists demo_visits_read on public.demo_visits;
create policy demo_visits_read on public.demo_visits for select to authenticated
  using (coalesce((select o.is_internal from public.organizations o where o.id = public.auth_org_id()), false));
revoke all on public.demo_visits from anon;
