-- ============================================================================
-- 0151: Per-person access (exceptions on top of the role).
--
-- A person gets their ROLE's access by default. An administrator can add
-- exceptions for ONE person without creating a new role:
--   kind 'permission' : effect 'grant' (add a permission) | 'deny' (remove one)
--   kind 'page'       : effect 'hidden' | 'visible'   (a menu page / section)
--   kind 'area'       : effect 'grant' | 'deny'        (a workspace: shop/leads/operations)
--
-- Enforcement: auth_has_any() and auth_has_store_capability() now resolve the
-- caller's EFFECTIVE keys = role keys + grants - denies, so every RLS policy
-- that uses them honours a person's exceptions. Owners (is_admin) are never
-- restricted. Writes happen only through the API (service role).
-- ============================================================================

create table if not exists public.staff_access_overrides (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  staff_id        uuid not null references public.staff(id) on delete cascade,
  kind            text not null check (kind in ('permission', 'page', 'area')),
  key             text not null check (key <> '' and key <> '*'),
  effect          text not null check (effect in ('grant', 'deny', 'hidden', 'visible')),
  updated_by      uuid references public.staff(id) on delete set null,
  updated_at      timestamptz not null default now(),
  unique (staff_id, kind, key),
  check (
    (kind in ('permission', 'area') and effect in ('grant', 'deny'))
    or (kind = 'page' and effect in ('hidden', 'visible'))
  )
);
create index if not exists sao_staff_idx on public.staff_access_overrides (staff_id, kind);

alter table public.staff_access_overrides enable row level security;
drop policy if exists sao_sel on public.staff_access_overrides;
create policy sao_sel on public.staff_access_overrides for select to authenticated
using (
  staff_id = public.auth_staff_id()
  or (public.auth_member_of_org(organization_id) and public.auth_has_any(array['manage_roles']))
);
-- No insert/update/delete policies: the API (service role) is the only writer.
grant select on public.staff_access_overrides to authenticated;

-- Effective permission check, honouring the caller's own exceptions.
create or replace function public.auth_has_any(keys text[])
returns boolean language sql stable security definer set search_path = public as $$
  with me as (
    select s.id, s.role_id from public.staff s where s.auth_user_id = auth.uid() limit 1
  ),
  denied as (
    select o.key from public.staff_access_overrides o, me
     where o.staff_id = me.id and o.kind = 'permission' and o.effect = 'deny'
  ),
  eff as (
    select rp.permission_key as k
      from public.role_permissions rp, me
     where rp.role_id = me.role_id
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
$$;

create or replace function public.auth_has_store_capability(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  with me as (
    select s.id, s.role_id from public.staff s where s.auth_user_id = auth.uid() limit 1
  )
  select exists (
      select 1 from public.role_permissions rp, me
       where rp.role_id = me.role_id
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
$$;
