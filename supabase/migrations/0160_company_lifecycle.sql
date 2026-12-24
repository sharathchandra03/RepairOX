-- ============================================================================
-- 0160 — Company lifecycle: new companies, 7-day trials, suspension, platform
--
-- Builds on 0154 (plans, subscription_status, trial_ends_at, is_internal,
-- org_effective_plan) and 0158/0159 (per-company keys and roles).
--
--   platform_admins            RepairOX staff who run the platform console
--   platform_settings          platform-wide switches (what a lapsed trial does)
--   organizations              + owner contact, signup source, suspension
--   organization_platform_meta internal notes, who created it (server only)
--   org_access_state()         ok | expired | suspended | missing
--   a0_company_access_guard    blocks every end-user write for a company
--                              whose access has ended (data is never deleted)
--   role_templates             built-in roles copied into every new company
--   create_organization()      one transaction: company, first store,
--                              settings, roles, owner — service role only
--   signup_verifications       e-mail codes for self-service trial signup
-- ============================================================================

-- ── 1. Platform admins ──────────────────────────────────────────────────────
create table if not exists public.platform_admins (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  email        text,
  created_at   timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon, authenticated;

-- The existing Platform Owner(s) of the original company run the platform.
insert into public.platform_admins (auth_user_id, email)
select s.auth_user_id, s.email
  from public.staff s
  join public.organizations o on o.id = s.organization_id and o.is_internal
 where s.role_id = 'platform_owner' and s.auth_user_id is not null
on conflict (auth_user_id) do nothing;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select auth.uid() is not null
     and exists (select 1 from public.platform_admins where auth_user_id = auth.uid());
$function$;
revoke all on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated, service_role;

-- ── 2. Platform settings ────────────────────────────────────────────────────
create table if not exists public.platform_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.platform_settings enable row level security;
revoke all on public.platform_settings from anon, authenticated;
insert into public.platform_settings (key, value) values
  -- 'lock'      = when a trial (or paid period) lapses the company is locked
  --               (read-only data, lock screen, owner can still upgrade).
  -- 'downgrade' = the company keeps working on the Free plan limits.
  ('trial_end_behaviour', '"lock"'),
  ('default_trial_days',  '7'),
  ('default_trial_plan',  '"pro"')
on conflict (key) do nothing;

-- ── 3. Company lifecycle columns ────────────────────────────────────────────
alter table public.organizations
  add column if not exists suspended_at     timestamptz,
  add column if not exists suspended_reason text,
  add column if not exists owner_name       text,
  add column if not exists owner_email      text,
  add column if not exists owner_phone      text,
  add column if not exists signup_source    text not null default 'platform';
alter table public.organizations drop constraint if exists organizations_signup_source_check;
alter table public.organizations
  add constraint organizations_signup_source_check
  check (signup_source in ('legacy', 'platform', 'self_signup'));
update public.organizations set signup_source = 'legacy' where is_internal and signup_source = 'platform';
create index if not exists organizations_owner_email_idx on public.organizations (lower(owner_email));
create index if not exists organizations_owner_phone_idx on public.organizations (owner_phone);

-- Platform-only facts about a company. Never readable from the browser.
create table if not exists public.organization_platform_meta (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  internal_notes  text,
  created_by      uuid,              -- platform admin auth user id
  signup_ip       text,
  updated_at      timestamptz not null default now()
);
alter table public.organization_platform_meta enable row level security;
revoke all on public.organization_platform_meta from anon, authenticated;

-- ── 4. Access state ─────────────────────────────────────────────────────────
-- ok        company may work normally
-- expired   trial / paid period lapsed and trial_end_behaviour = 'lock'
--           (a company deliberately on the Free plan is never 'expired')
-- suspended a platform admin suspended the company
-- missing   no such company
create or replace function public.org_access_state(p_org uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when o.id is null then 'missing'
    when o.suspended_at is not null then 'suspended'
    when o.is_internal then 'ok'
    when coalesce((select s.value #>> '{}' from public.platform_settings s where s.key = 'trial_end_behaviour'), 'lock') = 'lock'
         and coalesce(o.plan, 'free') <> 'free'
         and public.org_effective_plan(o.id) = 'free' then 'expired'
    else 'ok'
  end
  from (select p_org as id) x
  left join public.organizations o on o.id = x.id;
$function$;
revoke all on function public.org_access_state(uuid) from public, anon;
grant execute on function public.org_access_state(uuid) to authenticated, service_role;

create or replace function public.auth_org_access_state()
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select public.org_access_state(public.auth_org_id());
$function$;
revoke all on function public.auth_org_access_state() from public, anon;
grant execute on function public.auth_org_access_state() to authenticated;

-- ── 5. Write guard: no end-user write once a company's access has ended ─────
-- Server routes (service role, no end user) are checked in api-auth.ts.
create or replace function public.tenant_write_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_org   uuid;
  v_key   text;
  v_state text;
begin
  if auth.uid() is not null then
    if tg_op = 'DELETE' then
      v_org := old.organization_id;
    else
      v_org := new.organization_id;
    end if;
    -- One lookup per company per transaction (bulk imports insert many rows).
    if v_org is not null then
      v_key := 'rox.access_' || replace(v_org::text, '-', '');
      v_state := nullif(current_setting(v_key, true), '');
      if v_state is null then
        v_state := public.org_access_state(v_org);
        perform set_config(v_key, v_state, true);
      end if;
    end if;
    if v_org is not null and v_state <> 'ok' then
      raise exception 'company_access_ended'
        using errcode = '42501',
              hint = 'This company''s trial has ended or the account is suspended. Data is kept; contact RepairOX to continue.';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$function$;

do $$
declare
  t text;
begin
  for t in
    select c.relname
      from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       and exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped)
       -- Personal / audit tables that must keep working on the lock screen.
       and c.relname not in ('user_sessions', 'audit_log', 'user_preferences',
                             'user_table_preferences', 'billing_events',
                             'organization_platform_meta')
  loop
    execute format('drop trigger if exists a0_company_access_guard on public.%I', t);
    execute format('create trigger a0_company_access_guard before insert or update or delete on public.%I
                    for each row execute function public.tenant_write_guard()', t);
  end loop;
end $$;

-- A company row (plan, trial, suspension) or a platform switch changing drops
-- the per-transaction access cache used by tenant_write_guard.
create or replace function public.tenant_access_cache_reset()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if tg_table_name = 'organizations' then
    perform set_config('rox.access_' || replace(coalesce(new.id, old.id)::text, '-', ''), '', true);
  else
    -- platform_settings: affects every company
    perform set_config(c.name, '', true)
       from pg_settings c where c.name like 'rox.access\_%';
  end if;
  return null;
end
$function$;
drop trigger if exists organizations_access_cache_reset on public.organizations;
create trigger organizations_access_cache_reset after update on public.organizations
  for each row execute function public.tenant_access_cache_reset();
drop trigger if exists platform_settings_access_cache_reset on public.platform_settings;
create trigger platform_settings_access_cache_reset after insert or update on public.platform_settings
  for each row execute function public.tenant_access_cache_reset();

-- ── 6. Role templates: the built-in roles every new company starts with ─────
create table if not exists public.role_templates (
  id         text primary key,
  label      text not null,
  summary    text,
  workspaces text[] not null default '{}',
  sort_order int not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists public.role_template_permissions (
  role_id        text not null references public.role_templates(id) on delete cascade,
  permission_key text not null,
  primary key (role_id, permission_key)
);
alter table public.role_templates enable row level security;
alter table public.role_template_permissions enable row level security;
revoke all on public.role_templates, public.role_template_permissions from anon, authenticated;

-- Snapshot of the original company's BUILT-IN roles. Platform-only roles and
-- keys are excluded: a client company never gets Platform Owner, Developer
-- Admin, the "*" wildcard or platform_admin.
insert into public.role_templates (id, label, summary, workspaces, sort_order)
select r.id, r.label, r.summary, r.workspaces, row_number() over (order by r.created_at, r.id)
  from public.roles r
  join public.organizations o on o.id = r.organization_id and o.is_internal
 where not r.is_custom
   and r.id not in ('platform_owner', 'developer_admin')
on conflict (id) do nothing;
insert into public.role_template_permissions (role_id, permission_key)
select distinct rp.role_id, rp.permission_key
  from public.role_permissions rp
  join public.role_templates t on t.id = rp.role_id
  join public.organizations o on o.id = rp.organization_id and o.is_internal
 where rp.permission_key not in ('*', 'platform_admin')
on conflict do nothing;

-- Owner-level role ids are reserved: a company admin cannot mint a custom role
-- named like an owner role to gain owner powers, and client companies never
-- hold the platform roles.
create or replace function public.roles_reserved_ids_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.id in ('platform_owner', 'developer_admin')
     and not coalesce((select o.is_internal from public.organizations o where o.id = new.organization_id), false) then
    raise exception 'role_id_reserved: % is reserved for the RepairOX platform', new.id using errcode = '42501';
  end if;
  if coalesce(new.is_custom, true)
     and (new.id in ('master_shop_owner', 'platform_owner', 'developer_admin')
          or exists (select 1 from public.role_templates t where t.id = new.id)) then
    raise exception 'role_id_reserved: % is a built-in role id', new.id using errcode = '23505';
  end if;
  return new;
end
$function$;
drop trigger if exists roles_reserved_ids on public.roles;
create trigger roles_reserved_ids before insert or update of id, is_custom, organization_id on public.roles
  for each row execute function public.roles_reserved_ids_guard();

-- ── 7. create_organization(): a brand-new, empty company in one transaction ─
-- Input (jsonb): name, store_name, store_address, owner_auth_user_id,
--   owner_name, owner_email, owner_phone, plan, trial_days (0 / null = no
--   trial), period_end (paid companies), signup_source, created_by, signup_ip,
--   city, country, timezone.
create or replace function public.create_organization(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_name     text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_store    text := coalesce(nullif(btrim(coalesce(p ->> 'store_name', '')), ''), 'Main Store');
  v_email    text := lower(nullif(btrim(coalesce(p ->> 'owner_email', '')), ''));
  v_owner    text := nullif(btrim(coalesce(p ->> 'owner_name', '')), '');
  v_phone    text := nullif(btrim(coalesce(p ->> 'owner_phone', '')), '');
  v_auth     uuid := nullif(p ->> 'owner_auth_user_id', '')::uuid;
  v_plan     text := coalesce(nullif(p ->> 'plan', ''), 'pro');
  v_days     int  := coalesce(nullif(p ->> 'trial_days', '')::int, 0);
  v_source   text := coalesce(nullif(p ->> 'signup_source', ''), 'platform');
  v_tz       text := coalesce(nullif(p ->> 'timezone', ''), 'Asia/Kolkata');
  v_country  text := coalesce(nullif(p ->> 'country', ''), 'India');
  v_city     text := coalesce(p ->> 'city', '');
  v_addr     text := coalesce(p ->> 'store_address', '');
  v_slug     text;
  v_org      uuid;
  v_branch   uuid;
  v_staff    uuid;
begin
  if v_name is null or length(v_name) > 120 then
    raise exception 'company_name_invalid' using errcode = '22023';
  end if;
  if v_email is null or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    raise exception 'owner_email_invalid' using errcode = '22023';
  end if;
  if v_owner is null then
    raise exception 'owner_name_required' using errcode = '22023';
  end if;
  if v_auth is null or not exists (select 1 from auth.users u where u.id = v_auth) then
    raise exception 'owner_login_missing' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff s where s.auth_user_id = v_auth or lower(s.email) = v_email) then
    raise exception 'owner_already_has_company' using errcode = '23505';
  end if;
  if not exists (select 1 from public.plans x where x.id = v_plan) then
    raise exception 'plan_unknown' using errcode = '22023';
  end if;
  if v_days < 0 or v_days > 365 then
    raise exception 'trial_days_invalid' using errcode = '22023';
  end if;
  if not exists (select 1 from public.role_templates) then
    raise exception 'role_templates_missing' using errcode = '55000';
  end if;

  v_slug := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
  if v_slug = '' then v_slug := 'company'; end if;
  v_slug := left(v_slug, 40);
  if exists (select 1 from public.organizations where slug = v_slug) then
    v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end if;

  insert into public.organizations
    (name, slug, plan, is_active, is_internal, subscription_status, trial_ends_at, current_period_end,
     owner_name, owner_email, owner_phone, signup_source)
  values
    (v_name, v_slug, v_plan, true, false,
     case when v_days > 0 then 'trialing' else 'active' end,
     case when v_days > 0 then now() + make_interval(days => v_days) end,
     case when v_days > 0 then null else nullif(p ->> 'period_end', '')::timestamptz end,
     v_owner, v_email, v_phone, v_source)
  returning id into v_org;

  insert into public.organization_platform_meta (organization_id, created_by, signup_ip)
  values (v_org, nullif(p ->> 'created_by', '')::uuid, nullif(p ->> 'signup_ip', ''));

  insert into public.branches (organization_id, name, code, address, is_active, environment)
  values (v_org, v_store, 'HQ', v_addr, true, 'live')
  returning id into v_branch;

  insert into public.branch_settings (branch_id, organization_id, display_name, phone, email, address, city, timezone, settings)
  values (v_branch, v_org, v_store, coalesce(v_phone, ''), v_email, v_addr, v_city, v_tz, '{}'::jsonb);

  insert into public.organization_settings (organization_id, store_name, email, phone, address, city, country, timezone, print_footer)
  values (v_org, v_name, v_email, coalesce(v_phone, ''), v_addr, v_city, v_country, v_tz,
          'Thank you for choosing ' || v_name || '!');

  insert into public.roles (organization_id, id, label, summary, workspaces, is_custom)
  select v_org, t.id, t.label, t.summary, t.workspaces, false
    from public.role_templates t
   order by t.sort_order;
  insert into public.role_permissions (organization_id, role_id, permission_key)
  select v_org, tp.role_id, tp.permission_key
    from public.role_template_permissions tp;

  insert into public.staff
    (auth_user_id, organization_id, branch_id, name, email, phone, role_id, branch,
     status, login_enabled, salary_type, salary_amount, joining_date, created_by)
  values
    (v_auth, v_org, v_branch, v_owner, v_email, v_phone, 'master_shop_owner', v_store,
     'active', true, 'monthly', 0, current_date,
     case when v_source = 'self_signup' then 'Self signup' else 'RepairOX platform' end)
  returning id into v_staff;
  -- A platform-issued temporary password is flagged so it shows as "reset required".
  if coalesce((p ->> 'temporary_password')::boolean, false) then
    update public.staff set password_reset_required = true where id = v_staff;
  end if;

  update public.branches set manager_staff_id = v_staff where id = v_branch;

  return jsonb_build_object('organization_id', v_org, 'branch_id', v_branch, 'staff_id', v_staff, 'slug', v_slug);
end
$function$;
revoke all on function public.create_organization(jsonb) from public, anon, authenticated;
grant execute on function public.create_organization(jsonb) to service_role;

-- ── 8. Self-service signup: one-time e-mail codes (server only) ─────────────
create table if not exists public.signup_verifications (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  code_hash   text not null,
  expires_at  timestamptz not null,
  attempts    int not null default 0,
  ip          text,
  created_at  timestamptz not null default now(),
  consumed_at timestamptz
);
create index if not exists signup_verifications_email_idx on public.signup_verifications (lower(email), created_at desc);
create index if not exists signup_verifications_ip_idx on public.signup_verifications (ip, created_at desc);
alter table public.signup_verifications enable row level security;
revoke all on public.signup_verifications from anon, authenticated;

-- ── 9. Server-only: find a login by e-mail (signup / staff creation) ────────
create or replace function public.auth_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path to 'public', 'auth'
as $function$
  select u.id from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1;
$function$;
revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_id_by_email(text) to service_role;

-- ── 10. Platform console overview (server only) ─────────────────────────────
create or replace function public.platform_company_overview()
returns table (
  id uuid, name text, slug text, plan text, subscription_status text,
  trial_ends_at timestamptz, current_period_end timestamptz, is_internal boolean,
  suspended_at timestamptz, suspended_reason text,
  owner_name text, owner_email text, owner_phone text, signup_source text,
  created_at timestamptz, access_state text, effective_plan text,
  stores int, users int, tickets int, invoices int, last_activity timestamptz,
  internal_notes text
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select o.id, o.name, o.slug, o.plan, o.subscription_status,
         o.trial_ends_at, o.current_period_end, o.is_internal,
         o.suspended_at, o.suspended_reason,
         o.owner_name, o.owner_email, o.owner_phone, o.signup_source,
         o.created_at, public.org_access_state(o.id), public.org_effective_plan(o.id),
         (select count(*)::int from public.branches b where b.organization_id = o.id and b.is_active),
         (select count(*)::int from public.staff s where s.organization_id = o.id and s.status = 'active'),
         (select count(*)::int from public.tickets t where t.organization_id = o.id and t.deleted_at is null),
         (select count(*)::int from public.invoices i where i.organization_id = o.id and i.deleted_at is null),
         greatest((select max(t.updated_at) from public.tickets t where t.organization_id = o.id),
                  (select max(i.updated_at) from public.invoices i where i.organization_id = o.id),
                  (select max(s.last_login) from public.staff s where s.organization_id = o.id)),
         m.internal_notes
    from public.organizations o
    left join public.organization_platform_meta m on m.organization_id = o.id
   order by o.is_internal desc, o.created_at desc;
$function$;
revoke all on function public.platform_company_overview() from public, anon, authenticated;
grant execute on function public.platform_company_overview() to service_role;

-- ── 11. Signup code check: atomic, single use, attempt-limited ─────────────
-- Row lock serialises parallel guesses, so the attempt limit holds under load.
-- Returns ok | wrong | locked | expired | missing.
create or replace function public.signup_check_code(p_email text, p_hash text, p_max_attempts int default 5)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v record;
begin
  select id, code_hash, expires_at, attempts into v
    from public.signup_verifications
   where lower(email) = lower(btrim(p_email)) and consumed_at is null
   order by created_at desc
   limit 1
   for update;
  if not found then return 'missing'; end if;
  if v.expires_at < now() then return 'expired'; end if;
  if v.attempts >= p_max_attempts then return 'locked'; end if;
  if v.code_hash = p_hash then
    update public.signup_verifications set consumed_at = now() where id = v.id;
    return 'ok';
  end if;
  update public.signup_verifications set attempts = attempts + 1 where id = v.id;
  return case when v.attempts + 1 >= p_max_attempts then 'locked' else 'wrong' end;
end
$function$;
revoke all on function public.signup_check_code(text, text, int) from public, anon, authenticated;
grant execute on function public.signup_check_code(text, text, int) to service_role;

-- Give an e-mail its latest consumed code back (company creation failed after
-- the code was accepted), so the person does not need a new code.
create or replace function public.signup_release_code(p_email text)
returns void
language sql
security definer
set search_path to 'public'
as $function$
  update public.signup_verifications set consumed_at = null
   where id = (select id from public.signup_verifications
                where lower(email) = lower(btrim(p_email)) and consumed_at is not null
                  and consumed_at > now() - interval '10 minutes'
                order by consumed_at desc limit 1);
$function$;
revoke all on function public.signup_release_code(text) from public, anon, authenticated;
grant execute on function public.signup_release_code(text) to service_role;

-- ── 12. Platform history (server only; companies never write or read it) ───
create table if not exists public.platform_company_events (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  action          text not null,
  description     text not null,
  actor_auth_id   uuid,
  actor_email     text,
  previous_value  jsonb,
  new_value       jsonb,
  created_at      timestamptz not null default now()
);
create index if not exists platform_company_events_org_idx on public.platform_company_events (organization_id, created_at desc);
alter table public.platform_company_events enable row level security;
revoke all on public.platform_company_events from anon, authenticated;
