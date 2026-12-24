-- ============================================================================
-- 0154: Subscription plans, free-plan limits, trial + billing state.
--
--   plans                 catalogue: limits (stores / users) + feature keys
--   organizations         + subscription_status, trial_ends_at, current_period_end,
--                           billing_interval, gateway ids, is_internal
--   org_effective_plan()  the plan a company is ENTITLED to right now
--                           (trial expired / canceled / lapsed -> 'free')
--   enforce_plan_limit()  BEFORE INSERT/UPDATE triggers on branches + staff.
--                           The real block: holds even if the UI/API is skipped.
--   billing_events        webhook idempotency log (service role only)
--
-- Downgrade never deletes data. A lapsed company just cannot ADD more stores /
-- users than the free plan allows. Existing companies are marked is_internal
-- so they are never limited (your own company, already live).
-- ============================================================================

-- 1) Plan catalogue --------------------------------------------------------
create table if not exists public.plans (
  id            text primary key,
  name          text not null,
  description   text,
  price_monthly numeric not null default 0,   -- INR per month
  price_yearly  numeric not null default 0,   -- INR per year
  max_stores    int,                          -- null = unlimited
  max_users     int,                          -- null = unlimited
  features      text[] not null default '{}', -- paid-only feature keys
  sort_order    int not null default 0,
  is_public     boolean not null default true,
  created_at    timestamptz not null default now()
);

insert into public.plans (id, name, description, price_monthly, price_yearly, max_stores, max_users, features, sort_order) values
  ('free',     'Free',     'Try RepairOX with one store and a small team.',          0,     0,      1,    3,    '{}', 0),
  ('starter',  'Starter',  'For a growing repair shop.',                             999,   9990,   2,    10,   '{reports}', 1),
  ('pro',      'Pro',      'Multiple stores with sales and field teams.',            2499,  24990,  5,    30,   '{reports,lead_intelligence,field_ops,multi_store}', 2),
  ('business', 'Business', 'Unlimited stores and users for chains.',                 5999,  59990,  null, null, '{reports,lead_intelligence,field_ops,multi_store,api_access}', 3)
on conflict (id) do nothing;

alter table public.plans enable row level security;
drop policy if exists plans_read on public.plans;
create policy plans_read on public.plans for select to authenticated using (is_public);

-- 2) Billing state on the company -------------------------------------------
alter table public.organizations
  add column if not exists subscription_status      text not null default 'active',  -- trialing | active | past_due | canceled
  add column if not exists trial_ends_at            timestamptz,
  add column if not exists current_period_end       timestamptz,
  add column if not exists billing_interval         text,                            -- monthly | yearly
  add column if not exists gateway                  text,
  add column if not exists gateway_customer_id      text,
  add column if not exists gateway_subscription_id  text,
  add column if not exists is_internal              boolean not null default false;

-- Everyone who exists today keeps full access (never limited / never expires).
update public.organizations set is_internal = true where is_internal = false;

-- 3) Entitlement functions --------------------------------------------------
-- Plan the company may use RIGHT NOW. Free whenever paid access has lapsed.
create or replace function public.org_effective_plan(p_org uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when o.is_internal then 'business'
    when not exists (select 1 from public.plans p where p.id = o.plan) then 'free'
    when o.plan = 'free' then 'free'
    when o.subscription_status = 'trialing' then
      case when o.trial_ends_at is not null and o.trial_ends_at > now() then o.plan else 'free' end
    when o.subscription_status = 'active' then
      case when o.current_period_end is null or o.current_period_end > now() then o.plan else 'free' end
    when o.subscription_status = 'past_due' then
      -- 5 day grace after the period end while the gateway retries the charge.
      case when o.current_period_end is not null and o.current_period_end + interval '5 days' > now() then o.plan else 'free' end
    else 'free'
  end
  from public.organizations o where o.id = p_org;
$$;

create or replace function public.org_has_feature(p_org uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select p_feature = any(p.features)
    from public.plans p where p.id = public.org_effective_plan(p_org)
  ), false);
$$;

create or replace function public.auth_org_has_feature(p_feature text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.org_has_feature(public.auth_org_id(), p_feature);
$$;

-- 4) Hard limits on stores and users ---------------------------------------
create or replace function public.enforce_plan_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_org   uuid := new.organization_id;
  v_max   int;
  v_count int;
  v_kind  text := tg_argv[0];            -- 'stores' | 'users'
begin
  if v_org is null then return new; end if;
  -- UPDATE only matters when a row becomes active again.
  if tg_op = 'UPDATE' then
    if v_kind = 'stores' and not (new.is_active is true and old.is_active is not true) then return new; end if;
    if v_kind = 'users'  and not (new.status = 'active' and old.status is distinct from 'active') then return new; end if;
  end if;
  -- New rows that are born inactive/archived do not count.
  if tg_op = 'INSERT' then
    if v_kind = 'stores' and new.is_active is false then return new; end if;
    if v_kind = 'users'  and new.status is distinct from 'active' then return new; end if;
  end if;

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

drop trigger if exists branches_plan_limit on public.branches;
create trigger branches_plan_limit before insert or update on public.branches
  for each row execute function public.enforce_plan_limit('stores');

drop trigger if exists staff_plan_limit on public.staff;
create trigger staff_plan_limit before insert or update on public.staff
  for each row execute function public.enforce_plan_limit('users');

-- 5) Webhook idempotency log (no policies => service role only) --------------
create table if not exists public.billing_events (
  id              text primary key,         -- gateway event id
  organization_id uuid references public.organizations(id) on delete set null,
  gateway         text not null,
  event_type      text not null,
  payload         jsonb,
  created_at      timestamptz not null default now()
);
alter table public.billing_events enable row level security;

-- 6) Daily housekeeping: flip lapsed companies so the UI shows the right state
create or replace function public.expire_lapsed_subscriptions()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.organizations o
     set subscription_status = 'canceled'
   where not o.is_internal
     and ((o.subscription_status = 'trialing' and o.trial_ends_at is not null and o.trial_ends_at < now())
       or (o.subscription_status = 'past_due' and o.current_period_end is not null
           and o.current_period_end + interval '5 days' < now()));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.expire_lapsed_subscriptions() from public, anon, authenticated;
