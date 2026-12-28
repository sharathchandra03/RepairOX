-- ============================================================================
-- 0163 — Team Chat (internal staff messaging, topbar chat panel).
--
-- Two kinds of conversation, one table:
--   • team   — a channel per department: shop, stock, sales, field, accounts.
--              A person's department comes from their role (chat_team_of_role).
--   • direct — one person to one person, inside the same company.
-- Anyone in the company may post to ANY team channel (that is how a shop
-- technician reaches Stock or Accounts). A team channel is read by the members
-- of that team, owners/managers, and anyone who has posted in it (so the sender
-- sees the replies).
--
-- Security: writes go ONLY through chat_send() (SECURITY DEFINER), so the
-- author, company and recipient can't be forged. Clients may only SELECT, and
-- RLS limits that to the caller's company and the threads they belong to.
-- Additive + idempotent.
-- ============================================================================

-- ── 1. Department of a role ─────────────────────────────────────────────────
create or replace function public.chat_team_of_role(p_role text)
returns text language sql immutable set search_path = public as $$
  select case p_role
    when 'reception'                 then 'shop'
    when 'technician'                then 'shop'
    when 'senior_technician'         then 'shop'
    when 'shop_owner_branch_manager' then 'shop'
    when 'inventory_manager'         then 'stock'
    when 'sales_executive'           then 'sales'
    when 'sales_agent'               then 'sales'
    when 'field_manager'             then 'field'
    when 'ninja'                     then 'field'
    when 'cashier_accounts'          then 'accounts'
    else null
  end;
$$;

-- ── 2. Tables ───────────────────────────────────────────────────────────────
create table if not exists public.chat_messages (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind            text not null check (kind in ('team', 'direct')),
  team_key        text check (team_key in ('shop', 'stock', 'sales', 'field', 'accounts')),
  sender_id       uuid references public.staff(id) on delete set null,
  sender_name     text,
  sender_role     text,
  recipient_id    uuid references public.staff(id) on delete cascade,
  body            text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at      timestamptz not null default now(),
  check ((kind = 'team'   and team_key is not null and recipient_id is null)
      or (kind = 'direct' and team_key is null     and recipient_id is not null))
);
create index if not exists chat_messages_org_time_idx  on public.chat_messages (organization_id, created_at desc);
create index if not exists chat_messages_team_idx      on public.chat_messages (organization_id, team_key, created_at desc) where kind = 'team';
create index if not exists chat_messages_recipient_idx on public.chat_messages (recipient_id, created_at desc) where kind = 'direct';
create index if not exists chat_messages_sender_idx    on public.chat_messages (sender_id, created_at desc);

-- thread_key: 'team:<key>' or 'dm:<other person's staff id>'
create table if not exists public.chat_reads (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  staff_id     uuid not null references public.staff(id) on delete cascade,
  thread_key   text not null,
  last_read_at timestamptz not null default now(),
  primary key (staff_id, thread_key)
);

-- ── 3. Read access to a team channel ────────────────────────────────────────
create or replace function public.chat_can_read_team(p_org uuid, p_team text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
       public.auth_org_id() = p_org
       and (
            public.is_admin()
         or public.chat_team_of_role(public.auth_role_id()) = p_team
         or exists (select 1 from public.chat_messages m
                     where m.organization_id = p_org and m.kind = 'team' and m.team_key = p_team
                       and m.sender_id = public.auth_staff_id())
       ), false);
$$;

alter table public.chat_messages enable row level security;
alter table public.chat_reads    enable row level security;

drop policy if exists chat_messages_sel on public.chat_messages;
create policy chat_messages_sel on public.chat_messages for select to authenticated
using (
  public.auth_member_of_org(organization_id)
  and (
       sender_id    = public.auth_staff_id()
    or recipient_id = public.auth_staff_id()
    or (kind = 'team' and public.chat_can_read_team(organization_id, team_key))
  )
);

drop policy if exists chat_reads_sel on public.chat_reads;
create policy chat_reads_sel on public.chat_reads for select to authenticated
using (staff_id = public.auth_staff_id());

revoke all on public.chat_messages, public.chat_reads from anon, authenticated;
grant select on public.chat_messages, public.chat_reads to authenticated;

drop trigger if exists a0_company_access_guard on public.chat_messages;
create trigger a0_company_access_guard before insert or update or delete on public.chat_messages
  for each row execute function public.tenant_write_guard();
drop trigger if exists a0_company_access_guard on public.chat_reads;
create trigger a0_company_access_guard before insert or update or delete on public.chat_reads
  for each row execute function public.tenant_write_guard();

-- ── 4. Send (the ONLY write path) ───────────────────────────────────────────
-- p_kind 'team'   → p_target is the team key.
-- p_kind 'direct' → p_target is the recipient's staff id (as text).
create or replace function public.chat_send(p_kind text, p_target text, p_body text)
returns public.chat_messages
language plpgsql security definer set search_path = public as $$
declare
  v_me    uuid := public.auth_staff_id();
  v_org   uuid := public.auth_org_id();
  v_name  text;
  v_role  text;
  v_body  text := btrim(coalesce(p_body, ''));
  v_to    uuid;
  v_row   public.chat_messages;
begin
  if v_me is null or v_org is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if v_body = '' or char_length(v_body) > 2000 then raise exception 'invalid_message' using errcode = '23514'; end if;
  select s.name, s.role_id into v_name, v_role from public.staff s where s.id = v_me;

  if p_kind = 'team' then
    if p_target not in ('shop', 'stock', 'sales', 'field', 'accounts') then
      raise exception 'unknown_team' using errcode = '23514';
    end if;
    insert into public.chat_messages(organization_id, kind, team_key, sender_id, sender_name, sender_role, body)
    values (v_org, 'team', p_target, v_me, v_name, v_role, v_body)
    returning * into v_row;
  elsif p_kind = 'direct' then
    begin v_to := p_target::uuid; exception when others then raise exception 'unknown_person' using errcode = '23514'; end;
    if v_to = v_me then raise exception 'not_yourself' using errcode = '23514'; end if;
    if not exists (select 1 from public.staff s
                    where s.id = v_to and s.organization_id = v_org and coalesce(s.status, 'active') = 'active') then
      raise exception 'unknown_person' using errcode = '23514';
    end if;
    insert into public.chat_messages(organization_id, kind, sender_id, sender_name, sender_role, recipient_id, body)
    values (v_org, 'direct', v_me, v_name, v_role, v_to, v_body)
    returning * into v_row;
    -- Bell notification for the person messaged.
    perform public.field_ops_notify(v_org, null, v_to, 'chat_message',
      'Message from ' || coalesce(v_name, 'a teammate'), left(v_body, 140), null, null, 'chat:' || v_row.id::text);
  else
    raise exception 'unknown_kind' using errcode = '23514';
  end if;

  -- The sender has read the thread up to now.
  insert into public.chat_reads(organization_id, staff_id, thread_key, last_read_at)
  values (v_org, v_me, case when p_kind = 'team' then 'team:' || p_target else 'dm:' || v_to::text end, now())
  on conflict (staff_id, thread_key) do update set last_read_at = excluded.last_read_at;
  return v_row;
end $$;

create or replace function public.chat_mark_read(p_thread text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.auth_staff_id() is null or p_thread is null or char_length(p_thread) > 80 then return; end if;
  insert into public.chat_reads(organization_id, staff_id, thread_key, last_read_at)
  values (public.auth_org_id(), public.auth_staff_id(), p_thread, now())
  on conflict (staff_id, thread_key) do update set last_read_at = excluded.last_read_at;
end $$;

revoke all on function public.chat_send(text, text, text)  from public, anon;
revoke all on function public.chat_mark_read(text)         from public, anon;
revoke all on function public.chat_can_read_team(uuid, text) from public, anon;
revoke all on function public.chat_team_of_role(text)      from public, anon;
grant execute on function public.chat_send(text, text, text)    to authenticated;
grant execute on function public.chat_mark_read(text)           to authenticated;
grant execute on function public.chat_can_read_team(uuid, text) to authenticated;
grant execute on function public.chat_team_of_role(text)        to authenticated;

do $$ begin
  begin execute 'alter publication supabase_realtime add table public.chat_messages'; exception when others then null; end;
end $$;
