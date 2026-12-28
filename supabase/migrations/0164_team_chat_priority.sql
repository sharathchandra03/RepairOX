-- ============================================================================
-- 0164 — Team Chat: message priority (normal / important / urgent).
-- The sender picks a priority for any message, team or direct. The bell
-- notification for a message is raised in the browser from the realtime row,
-- so chat_send no longer writes a notifications row. Additive + idempotent.
-- ============================================================================
alter table public.chat_messages add column if not exists priority text not null default 'normal';
do $$ begin
  alter table public.chat_messages add constraint chat_messages_priority_chk check (priority in ('normal', 'important', 'urgent'));
exception when duplicate_object then null; end $$;

drop function if exists public.chat_send(text, text, text);

create or replace function public.chat_send(p_kind text, p_target text, p_body text, p_priority text default 'normal')
returns public.chat_messages
language plpgsql security definer set search_path = public as $$
declare
  v_me    uuid := public.auth_staff_id();
  v_org   uuid := public.auth_org_id();
  v_name  text;
  v_role  text;
  v_body  text := btrim(coalesce(p_body, ''));
  v_prio  text := coalesce(nullif(p_priority, ''), 'normal');
  v_to    uuid;
  v_row   public.chat_messages;
begin
  if v_me is null or v_org is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if v_body = '' or char_length(v_body) > 2000 then raise exception 'invalid_message' using errcode = '23514'; end if;
  if v_prio not in ('normal', 'important', 'urgent') then raise exception 'invalid_priority' using errcode = '23514'; end if;
  select s.name, s.role_id into v_name, v_role from public.staff s where s.id = v_me;

  if p_kind = 'team' then
    if p_target not in ('shop', 'stock', 'sales', 'field', 'accounts') then
      raise exception 'unknown_team' using errcode = '23514';
    end if;
    insert into public.chat_messages(organization_id, kind, team_key, sender_id, sender_name, sender_role, body, priority)
    values (v_org, 'team', p_target, v_me, v_name, v_role, v_body, v_prio)
    returning * into v_row;
  elsif p_kind = 'direct' then
    begin v_to := p_target::uuid; exception when others then raise exception 'unknown_person' using errcode = '23514'; end;
    if v_to = v_me then raise exception 'not_yourself' using errcode = '23514'; end if;
    if not exists (select 1 from public.staff s
                    where s.id = v_to and s.organization_id = v_org and coalesce(s.status, 'active') = 'active') then
      raise exception 'unknown_person' using errcode = '23514';
    end if;
    insert into public.chat_messages(organization_id, kind, sender_id, sender_name, sender_role, recipient_id, body, priority)
    values (v_org, 'direct', v_me, v_name, v_role, v_to, v_body, v_prio)
    returning * into v_row;
  else
    raise exception 'unknown_kind' using errcode = '23514';
  end if;

  insert into public.chat_reads(organization_id, staff_id, thread_key, last_read_at)
  values (v_org, v_me, case when p_kind = 'team' then 'team:' || p_target else 'dm:' || v_to::text end, now())
  on conflict (staff_id, thread_key) do update set last_read_at = excluded.last_read_at;
  return v_row;
end $$;

revoke all on function public.chat_send(text, text, text, text) from public, anon;
grant execute on function public.chat_send(text, text, text, text) to authenticated;
