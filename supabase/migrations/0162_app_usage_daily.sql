-- ============================================================================
-- 0162 — App usage per person per day (platform console "Team activity").
-- ----------------------------------------------------------------------------
-- Real time-in-app, not signed-in time. The client heartbeat (every 60s, only
-- while the app tab is open, visible and used in the last 5 minutes) calls
-- app_usage_ping(). Each ping adds the gap since the previous ping, but only
-- when that gap is <= 120s. A closed app sends nothing, so it adds nothing;
-- the first ping after a gap adds 0.
--
-- Written only by the server (service role). RLS on with no policies, so
-- signed-in users cannot read or write it directly.
-- Additive + idempotent.
-- ============================================================================
create table if not exists public.app_usage_daily (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  staff_id        uuid not null references public.staff(id) on delete cascade,
  day             date not null,               -- local day in the company time zone
  seconds         integer not null default 0 check (seconds >= 0),
  last_ping_at    timestamptz not null default now(),
  primary key (staff_id, day)
);
create index if not exists app_usage_daily_org_day_idx on public.app_usage_daily (organization_id, day);
alter table public.app_usage_daily enable row level security;
revoke all on public.app_usage_daily from anon, authenticated;
-- One heartbeat. Atomic, so two tabs pinging at once cannot double count more
-- than the 120s cap per ping.
create or replace function public.app_usage_ping(p_org uuid, p_staff uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_tz  text;
  v_day date;
begin
  select coalesce(nullif(timezone, ''), 'Asia/Kolkata') into v_tz
    from public.organization_settings where organization_id = p_org limit 1;
  v_day := (now() at time zone coalesce(v_tz, 'Asia/Kolkata'))::date;
  insert into public.app_usage_daily (organization_id, staff_id, day, seconds, last_ping_at)
  values (p_org, p_staff, v_day, 0, now())
  on conflict (staff_id, day) do update
    set seconds = public.app_usage_daily.seconds
                  + case when now() - public.app_usage_daily.last_ping_at <= interval '120 seconds'
                         then greatest(0, extract(epoch from now() - public.app_usage_daily.last_ping_at))::int
                         else 0 end,
        last_ping_at = now();
end;
$$;
revoke all on function public.app_usage_ping(uuid, uuid) from public, anon, authenticated;
grant execute on function public.app_usage_ping(uuid, uuid) to service_role;
