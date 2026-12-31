-- ============================================================================
-- 0172 — Employee directory: HR profile, shifts, attendance for CRM and non-CRM employees.
--
--  • staff gets the HR fields a directory needs: employee code, shift (start / end / week-off days / grace), the
--    minutes that make a full or half day, address, emergency contact, date of birth, and track_attendance.
--  • CRM employees (a login) are marked automatically from their work sessions (login → logout, breaks taken off,
--    closed-app time not counted; see 0075). That data already exists and is read through its own RLS.
--  • NON-CRM employees (no login) and any manual correction are marked in employee_attendance, one row per
--    employee per day: present / half_day / absent / leave / holiday / week_off, optional in / out time, a note.
--  • company_holidays: paid days off for everyone.
--  Writes go through RPCs (permission, store scope and "who marked it" are checked there).
--  No new permission key: view = work_sessions_view_team | work_sessions_view_all | manage_attendance,
--  mark = manage_attendance (CAP.attendance in capabilities.ts lists the same arrays as att_key_ok()).
--  Additive + idempotent.
-- ============================================================================
-- ── 1. HR profile on staff ──────────────────────────────────────────────────
alter table public.staff
  add column if not exists employee_code     text,
  add column if not exists shift_start       time not null default '10:00',
  add column if not exists shift_end         time not null default '19:00',
  add column if not exists week_off          smallint[] not null default '{0}',   -- 0 = Sunday … 6 = Saturday
  add column if not exists grace_minutes     int  not null default 15,
  add column if not exists full_day_minutes  int  not null default 480,
  add column if not exists half_day_minutes  int  not null default 240,
  add column if not exists track_attendance  boolean not null default true,
  add column if not exists address           text,
  add column if not exists emergency_contact text,
  add column if not exists date_of_birth     date;
create unique index if not exists staff_employee_code_uq on public.staff(organization_id, lower(employee_code)) where employee_code is not null and employee_code <> '';
-- Owners and platform admins are not clocked by default.
update public.staff set track_attendance = false where role_id in ('master_shop_owner', 'platform_owner', 'developer_admin') and track_attendance;

-- ── 2. Helpers ──────────────────────────────────────────────────────────────
create or replace function public.att_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(case p_key
    when 'view'   then public.auth_has_any(array['work_sessions_view_team','work_sessions_view_all','manage_attendance'])
    when 'manage' then public.auth_has_any(array['manage_attendance'])
    else false end, false);
$$;
revoke all on function public.att_key_ok(text) from public, anon;
grant execute on function public.att_key_ok(text) to authenticated;

-- ── 3. Manual attendance ────────────────────────────────────────────────────
create table if not exists public.employee_attendance (
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  staff_id        uuid not null,
  att_date        date not null,
  status          text not null check (status in ('present','half_day','absent','leave','holiday','week_off')),
  in_at           timestamptz,
  out_at          timestamptz,
  note            text,
  store_id        uuid,
  marked_by_name  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, staff_id, att_date),
  foreign key (organization_id, staff_id) references public.staff(organization_id, id) on delete cascade,
  foreign key (organization_id, store_id) references public.branches(organization_id, id) on delete set null (store_id)
);
create index if not exists employee_attendance_date_idx on public.employee_attendance(organization_id, att_date);
create index if not exists employee_attendance_store_idx on public.employee_attendance(organization_id, store_id, att_date);
alter table public.employee_attendance enable row level security;
drop policy if exists employee_attendance_sel on public.employee_attendance;
create policy employee_attendance_sel on public.employee_attendance for select
  using (public.auth_member_of_org(organization_id) and public.att_key_ok('view')
         and (public.auth_can_cross_branch() or store_id = any(public.auth_store_ids())));
drop trigger if exists a0_company_access_guard on public.employee_attendance;
create trigger a0_company_access_guard before insert or update or delete on public.employee_attendance
  for each row execute function public.tenant_write_guard();

create table if not exists public.company_holidays (
  organization_id uuid not null default public.auth_org_id() references public.organizations(id) on delete cascade,
  hdate           date not null,
  name            text not null,
  created_by_name text,
  created_at      timestamptz not null default now(),
  primary key (organization_id, hdate)
);
alter table public.company_holidays enable row level security;
drop policy if exists company_holidays_sel on public.company_holidays;
create policy company_holidays_sel on public.company_holidays for select using (public.auth_member_of_org(organization_id));
drop trigger if exists a0_company_access_guard on public.company_holidays;
create trigger a0_company_access_guard before insert or update or delete on public.company_holidays
  for each row execute function public.tenant_write_guard();

-- One employee, one day. Internal: callers check permission first.
create or replace function public.att_mark_one(p_org uuid, p_staff uuid, p_date date, p_status text, p_in timestamptz, p_out timestamptz, p_note text, p_actor text)
returns void language plpgsql security definer set search_path = public as $$
declare v_branch uuid; v_exists boolean;
begin
  if p_status not in ('present','half_day','absent','leave','holiday','week_off') then raise exception 'attendance_bad_status' using errcode = '22023'; end if;
  if p_date is null or (p_date > current_date + 1 and p_status in ('present','half_day','absent')) then raise exception 'attendance_future' using errcode = '22023'; end if;
  if p_in is not null and p_out is not null and p_out < p_in then raise exception 'attendance_bad_times' using errcode = '22023'; end if;
  select branch_id into v_branch from public.staff where id = p_staff and organization_id = p_org;
  if not found then raise exception 'attendance_staff_invalid' using errcode = '22023'; end if;
  if not (public.auth_can_cross_branch() or v_branch = any(public.auth_store_ids())) then raise exception 'attendance_store_invalid' using errcode = '42501'; end if;
  insert into public.employee_attendance (organization_id, staff_id, att_date, status, in_at, out_at, note, store_id, marked_by_name)
  values (p_org, p_staff, p_date, p_status, p_in, p_out, p_note, v_branch, p_actor)
  on conflict (organization_id, staff_id, att_date) do update
    set status = excluded.status, in_at = excluded.in_at, out_at = excluded.out_at, note = excluded.note, store_id = excluded.store_id, marked_by_name = excluded.marked_by_name, updated_at = now();
end;
$$;
revoke all on function public.att_mark_one(uuid, uuid, date, text, timestamptz, timestamptz, text, text) from public, anon, authenticated;

create or replace function public.attendance_mark(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_actor text;
begin
  if v_org is null or not public.att_key_ok('manage') then raise exception 'attendance_forbidden' using errcode = '42501'; end if;
  select name into v_actor from public.staff where id = public.auth_staff_id();
  perform public.att_mark_one(v_org, (p ->> 'staff_id')::uuid, (p ->> 'date')::date, p ->> 'status', nullif(p ->> 'in_at', '')::timestamptz, nullif(p ->> 'out_at', '')::timestamptz, nullif(btrim(coalesce(p ->> 'note', '')), ''), v_actor);
end;
$$;
revoke all on function public.attendance_mark(jsonb) from public, anon;
grant execute on function public.attendance_mark(jsonb) to authenticated;

-- The same status for many employees on one day (the "mark everyone present" button). All or none.
create or replace function public.attendance_mark_many(p jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_actor text; v_id text; v_n int := 0;
begin
  if v_org is null or not public.att_key_ok('manage') then raise exception 'attendance_forbidden' using errcode = '42501'; end if;
  select name into v_actor from public.staff where id = public.auth_staff_id();
  for v_id in select jsonb_array_elements_text(coalesce(p -> 'staff_ids', '[]'::jsonb)) loop
    perform public.att_mark_one(v_org, v_id::uuid, (p ->> 'date')::date, p ->> 'status', null, null, nullif(btrim(coalesce(p ->> 'note', '')), ''), v_actor);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.attendance_mark_many(jsonb) from public, anon;
grant execute on function public.attendance_mark_many(jsonb) to authenticated;

-- Remove a manual mark (the day goes back to what the CRM login recorded, or "not marked").
create or replace function public.attendance_clear(p_staff uuid, p_date date)
returns int language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_branch uuid; v_n int;
begin
  if v_org is null or not public.att_key_ok('manage') then raise exception 'attendance_forbidden' using errcode = '42501'; end if;
  select branch_id into v_branch from public.staff where id = p_staff and organization_id = v_org;
  if not found then raise exception 'attendance_staff_invalid' using errcode = '22023'; end if;
  if not (public.auth_can_cross_branch() or v_branch = any(public.auth_store_ids())) then raise exception 'attendance_store_invalid' using errcode = '42501'; end if;
  delete from public.employee_attendance where organization_id = v_org and staff_id = p_staff and att_date = p_date;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.attendance_clear(uuid, date) from public, anon;
grant execute on function public.attendance_clear(uuid, date) to authenticated;

create or replace function public.holiday_set(p_date date, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_actor text;
begin
  if v_org is null or not public.att_key_ok('manage') then raise exception 'attendance_forbidden' using errcode = '42501'; end if;
  if p_date is null or coalesce(btrim(p_name), '') = '' then raise exception 'attendance_bad_holiday' using errcode = '22023'; end if;
  select name into v_actor from public.staff where id = public.auth_staff_id();
  insert into public.company_holidays (organization_id, hdate, name, created_by_name) values (v_org, p_date, btrim(p_name), v_actor)
  on conflict (organization_id, hdate) do update set name = excluded.name;
end;
$$;
revoke all on function public.holiday_set(date, text) from public, anon;
grant execute on function public.holiday_set(date, text) to authenticated;

create or replace function public.holiday_remove(p_date date)
returns int language plpgsql security definer set search_path = public as $$
declare v_org uuid := public.auth_org_id(); v_n int;
begin
  if v_org is null or not public.att_key_ok('manage') then raise exception 'attendance_forbidden' using errcode = '42501'; end if;
  delete from public.company_holidays where organization_id = v_org and hdate = p_date;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.holiday_remove(date) from public, anon;
grant execute on function public.holiday_remove(date) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin execute 'alter publication supabase_realtime add table public.employee_attendance'; exception when duplicate_object then null; end;
    begin execute 'alter publication supabase_realtime add table public.company_holidays'; exception when duplicate_object then null; end;
  end if;
end $$;
