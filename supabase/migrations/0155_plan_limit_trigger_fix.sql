-- ============================================================================
-- 0155: fix enforce_plan_limit() from 0154.
--   plpgsql resolves NEW.<field> for a branches row even inside a "users"-only
--   condition, and branches has no "status" column. Read the row as jsonb so
--   the same function safely serves both branches and staff.
-- ============================================================================
create or replace function public.enforce_plan_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_org     uuid := new.organization_id;
  v_max     int;
  v_count   int;
  v_kind    text := tg_argv[0];            -- 'stores' | 'users'
  v_new     jsonb := to_jsonb(new);
  v_old     jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_now_on  boolean;
  v_was_on  boolean;
begin
  if v_org is null then return new; end if;

  if v_kind = 'stores' then
    v_now_on := coalesce((v_new->>'is_active')::boolean, true);
    v_was_on := case when v_old is null then false else coalesce((v_old->>'is_active')::boolean, true) end;
  else
    v_now_on := coalesce(v_new->>'status', 'active') = 'active';
    v_was_on := case when v_old is null then false else coalesce(v_old->>'status', 'active') = 'active' end;
  end if;

  -- Only a row that is (or becomes) active counts against the limit.
  if not v_now_on or v_was_on then return new; end if;

  select case when v_kind = 'stores' then p.max_stores else p.max_users end
    into v_max
    from public.plans p
   where p.id = public.org_effective_plan(v_org);
  if not found or v_max is null then return new; end if;   -- unlimited

  if v_kind = 'stores' then
    select count(*) into v_count from public.branches
     where organization_id = v_org and is_active and id <> new.id;
  else
    select count(*) into v_count from public.staff
     where organization_id = v_org and status = 'active' and id <> new.id;
  end if;

  if v_count >= v_max then
    raise exception 'PLAN_LIMIT_%: your plan allows % active %. Upgrade to add more.',
      upper(v_kind), v_max, v_kind using errcode = 'P0001';
  end if;
  return new;
end $$;
