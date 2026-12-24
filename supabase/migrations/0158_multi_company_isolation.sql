-- ============================================================================
-- 0158 — Multi-company isolation (one shared database, many companies)
--
-- Before this migration the schema scoped most rows by organization_id, but a
-- second company could not safely exist:
--   • roles / role_permissions were global (every company shared the same
--     roles; editing "Technician" in one company changed it for all).
--   • 36 business tables used a TEXT primary key that was unique across the
--     whole database (INV001, T-1193, PO-0008, ACC-ADP-20W, imac …). A new
--     company's first invoice "INV001" would collide with ours.
--   • A few policies leaked across companies (staff_self_select = true,
--     branches/organizations/staff "OR is_admin()", staff_write with_check).
--   • deal/lead/refund_sequences had RLS off with full anon grants.
--
-- After this migration:
--   • Every text-keyed business table is keyed (organization_id, <old key>),
--     and every foreign key to it is composite, so a row can only ever point
--     at a row of its OWN company.
--   • roles / role_permissions / feature_visibility are per company.
--   • The leaking policies are closed.
--
-- Data: no row is changed except the backfill of organization_id on roles,
-- role_permissions and feature_visibility (set to the single existing company).
-- ============================================================================

-- ── 0. Preflight: the backfill needs exactly one existing company ───────────
do $$
declare
  v_orgs  int := (select count(*) from public.organizations);
  v_roles int := (select count(*) from public.roles);
begin
  if v_orgs > 1 then
    raise exception '0158: expected at most one organization before the multi-company migration, found %', v_orgs;
  end if;
  if v_orgs = 0 and v_roles > 0 then
    raise exception '0158: roles exist but no organization to attach them to';
  end if;
end $$;

-- ── 1. Roles, permissions and feature visibility become per company ─────────
alter table public.roles
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade;
alter table public.role_permissions
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade;
alter table public.feature_visibility
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade;

update public.roles            set organization_id = (select id from public.organizations order by created_at limit 1) where organization_id is null;
update public.role_permissions set organization_id = (select id from public.organizations order by created_at limit 1) where organization_id is null;
update public.feature_visibility set organization_id = (select id from public.organizations order by created_at limit 1) where organization_id is null;

alter table public.roles              alter column organization_id set not null, alter column organization_id set default public.auth_org_id();
alter table public.role_permissions   alter column organization_id set not null, alter column organization_id set default public.auth_org_id();
alter table public.feature_visibility alter column organization_id set not null, alter column organization_id set default public.auth_org_id();

alter table public.feature_visibility drop constraint if exists feature_visibility_role_id_feature_id_key;
alter table public.feature_visibility
  add constraint feature_visibility_org_role_feature_key unique (organization_id, role_id, feature_id);
create index if not exists role_permissions_org_role_idx on public.role_permissions (organization_id, role_id);

-- A staff row always belongs to exactly one company, and a login maps to
-- exactly one staff row (auth_org_id() relies on this).
alter table public.staff alter column organization_id set not null;
create unique index if not exists staff_auth_user_unique
  on public.staff (auth_user_id) where auth_user_id is not null;

-- ── 2. Composite keys: (organization_id, <old key>) on text-keyed tables ────
-- Targets: every public table with a NOT NULL organization_id whose primary
-- key does not include it and contains a text column (this includes roles /
-- role_permissions after step 1). billing_events stays global.
-- Every foreign key pointing at a target is dropped first and recreated as a
-- composite key afterwards, preserving its ON DELETE / ON UPDATE behaviour.
do $$
declare
  v_targets regclass[];
  t         regclass;
  fk        record;
  pk        record;
  v_fks     jsonb := '[]'::jsonb;
  f         jsonb;
  v_cols    text;
  v_refcols text;
  v_del     text;
  v_upd     text;
  v_def     text;
begin
  select array_agg(c.conrelid::regclass order by c.conrelid::regclass::text)
    into v_targets
    from pg_constraint c
   where c.contype = 'p'
     and c.connamespace = 'public'::regnamespace
     -- Platform-wide logs keyed by a global id (gateway event id) stay global.
     and c.conrelid not in ('public.billing_events'::regclass)
     and exists (select 1 from pg_attribute a
                  where a.attrelid = c.conrelid and a.attname = 'organization_id'
                    and a.attnotnull and not a.attisdropped)
     and not exists (select 1 from unnest(c.conkey) k
                       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k
                      where a.attname = 'organization_id')
     and exists (select 1 from unnest(c.conkey) k
                   join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k
                  where a.atttypid = 'text'::regtype);

  if v_targets is null then
    raise notice '0158: no text-keyed tables to convert';
    return;
  end if;
  raise notice '0158: converting % tables to composite keys', array_length(v_targets, 1);

  -- 2a. Capture and drop every FK that references a target table.
  for fk in
    select c.oid, c.conname, c.conrelid::regclass as src, c.confrelid::regclass as dst,
           c.confupdtype, c.confdeltype, c.condeferrable, c.condeferred,
           array(select a.attname::text from unnest(c.conkey) with ordinality k(n, o)
                   join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.o) as cols,
           array(select a.attname::text from unnest(c.confkey) with ordinality k(n, o)
                   join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.o) as refcols
      from pg_constraint c
     where c.contype = 'f' and c.confrelid = any (v_targets)
  loop
    if not exists (select 1 from pg_attribute a
                    where a.attrelid = fk.src and a.attname = 'organization_id' and not a.attisdropped) then
      raise exception '0158: % references % but has no organization_id', fk.src, fk.dst;
    end if;
    if 'organization_id' = any (fk.cols) then
      raise exception '0158: FK % on % already includes organization_id', fk.conname, fk.src;
    end if;
    if fk.confupdtype in ('n', 'd') then
      raise exception '0158: FK % uses ON UPDATE SET NULL/DEFAULT, not supported with composite keys', fk.conname;
    end if;
    v_fks := v_fks || jsonb_build_object(
      'name', fk.conname, 'src', fk.src::text, 'dst', fk.dst::text,
      'cols', to_jsonb(fk.cols), 'refcols', to_jsonb(fk.refcols),
      'upd', fk.confupdtype, 'del', fk.confdeltype,
      'deferrable', fk.condeferrable, 'deferred', fk.condeferred);
    execute format('alter table %s drop constraint %I', fk.src, fk.conname);
  end loop;

  -- 2b. Re-key each target: PRIMARY KEY (organization_id, <old key columns>).
  foreach t in array v_targets loop
    select c.conname,
           string_agg(quote_ident(a.attname), ', ' order by k.o) as cols
      into pk
      from pg_constraint c
      cross join lateral unnest(c.conkey) with ordinality k(n, o)
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n
     where c.conrelid = t and c.contype = 'p'
     group by c.conname;
    execute format('alter table %s drop constraint %I', t, pk.conname);
    execute format('alter table %s add constraint %I primary key (organization_id, %s)', t, pk.conname, pk.cols);
  end loop;

  -- 2c. Recreate each FK as a composite key on (organization_id, <cols>).
  for f in select * from jsonb_array_elements(v_fks) loop
    select string_agg(quote_ident(x), ', ') into v_cols    from jsonb_array_elements_text(f -> 'cols') x;
    select string_agg(quote_ident(x), ', ') into v_refcols from jsonb_array_elements_text(f -> 'refcols') x;
    v_del := case f ->> 'del'
               when 'c' then 'on delete cascade'
               when 'r' then 'on delete restrict'
               when 'n' then format('on delete set null (%s)', v_cols)
               when 'd' then format('on delete set default (%s)', v_cols)
               else 'on delete no action' end;
    v_upd := case f ->> 'upd'
               when 'c' then 'on update cascade'
               when 'r' then 'on update restrict'
               else 'on update no action' end;
    v_def := format('alter table %s add constraint %I foreign key (organization_id, %s) references %s (organization_id, %s) %s %s%s',
                    f ->> 'src', f ->> 'name', v_cols, f ->> 'dst', v_refcols, v_del, v_upd,
                    case when (f ->> 'deferrable')::boolean
                         then case when (f ->> 'deferred')::boolean then ' deferrable initially deferred' else ' deferrable' end
                         else '' end);
    execute v_def;
  end loop;
end $$;

-- ── 3. Unique indexes on text business ids become per company ───────────────
do $$
declare
  r record;
begin
  for r in
    select i.indexname, i.indexdef
      from pg_indexes i
     where i.schemaname = 'public'
       and i.indexname in ('quotations_no_uidx',
                           'inventory_item_suppliers_item_vendor_uq',
                           'inventory_item_suppliers_one_preferred',
                           'loyalty_transactions_one_refund_reversal',
                           'loyalty_transactions_one_earn_per_source',
                           'invoice_refunds_one_open_draft')
       and i.indexdef not like '%organization_id%'
  loop
    if exists (select 1 from pg_constraint where conname = r.indexname and connamespace = 'public'::regnamespace) then
      raise exception '0158: % is a constraint, expected a plain unique index', r.indexname;
    end if;
    execute format('drop index public.%I', r.indexname);
    execute regexp_replace(r.indexdef, 'USING (\w+) \(', 'USING \1 (organization_id, ');
  end loop;
end $$;

-- ── 4. Close the policies that leaked across companies ──────────────────────
-- staff: only your own row or your own company's staff.
drop policy if exists staff_self_select on public.staff;
drop policy if exists staff_read on public.staff;
create policy staff_read on public.staff for select to authenticated
  using (auth_user_id = auth.uid() or organization_id = public.auth_org_id());
drop policy if exists staff_write on public.staff;
create policy staff_write on public.staff for all to authenticated
  using (public.is_admin() and organization_id = public.auth_org_id())
  with check (public.is_admin() and organization_id = public.auth_org_id());

-- branches: only your own company's stores.
drop policy if exists branches_read on public.branches;
create policy branches_read on public.branches for select to authenticated
  using (organization_id = public.auth_org_id());

-- organizations: read your own company; status / plan / trial are changed only
-- by the server (platform console, signup), never from the browser.
drop policy if exists organizations_read on public.organizations;
drop policy if exists organizations_write on public.organizations;
create policy organizations_read on public.organizations for select to authenticated
  using (id = public.auth_org_id());
revoke insert, update, delete, truncate on public.organizations from anon, authenticated;

-- roles / permissions / feature visibility: your own company only. Writes go
-- through the server routes (/api/roles, /api/feature-visibility).
drop policy if exists roles_read on public.roles;
create policy roles_read on public.roles for select to authenticated
  using (organization_id = public.auth_org_id());
drop policy if exists role_permissions_read on public.role_permissions;
create policy role_permissions_read on public.role_permissions for select to authenticated
  using (organization_id = public.auth_org_id());
drop policy if exists feature_visibility_read on public.feature_visibility;
create policy feature_visibility_read on public.feature_visibility for select to authenticated
  using (organization_id = public.auth_org_id());
revoke insert, update, delete, truncate on public.roles, public.role_permissions, public.feature_visibility from anon, authenticated;
revoke select on public.roles, public.role_permissions, public.feature_visibility from anon;

-- Counter tables are written only by SECURITY DEFINER functions.
alter table public.deal_sequences   enable row level security;
alter table public.lead_sequences   enable row level security;
alter table public.refund_sequences enable row level security;
revoke all on public.deal_sequences, public.lead_sequences, public.refund_sequences from anon, authenticated;

-- ── 5. Catalog images: a company may only change its own files ──────────────
-- New uploads go to "<organization_id>/…". Files uploaded before this
-- migration (no company folder) belong to the original company.
create or replace function public.catalog_image_owned(p_name text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select public.auth_org_id() is not null and (
           (storage.foldername(p_name))[1] = public.auth_org_id()::text
        or ((storage.foldername(p_name))[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            and coalesce((select o.is_internal from public.organizations o where o.id = public.auth_org_id()), false)));
$function$;
revoke all on function public.catalog_image_owned(text) from public, anon;
grant execute on function public.catalog_image_owned(text) to authenticated;

drop policy if exists catalog_images_auth_upload on storage.objects;
create policy catalog_images_auth_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'catalog-images'
              and (storage.foldername(name))[1] = public.auth_org_id()::text);
drop policy if exists catalog_images_auth_update on storage.objects;
create policy catalog_images_auth_update on storage.objects for update to authenticated
  using (bucket_id = 'catalog-images' and public.catalog_image_owned(name))
  with check (bucket_id = 'catalog-images' and public.catalog_image_owned(name));
drop policy if exists catalog_images_auth_delete on storage.objects;
create policy catalog_images_auth_delete on storage.objects for delete to authenticated
  using (bucket_id = 'catalog-images' and public.catalog_image_owned(name));
