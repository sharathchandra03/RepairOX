-- Unit IDs are now built from the item's SKU (inventory_items.id), e.g. IPH-0802-U0001,
-- instead of the internal PRT- code. Only NEW units change: existing unit codes are never rewritten.
-- unit_seq keeps counting up, so a new SKU-based code can never collide with an older PRT-based one.
create or replace function public.issue_unit_codes(p_item_id text, p_count integer)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code  text;
  v_start integer;
begin
  if coalesce(p_count, 0) < 1 or p_count > 2000 then
    raise exception 'unit_count_out_of_range' using errcode = '22023';
  end if;
  if not coalesce(public.auth_has_any(array['manage_inventory','adjust_stock','manage_purchases','create_item','edit_item']), false) then
    raise exception 'unit_issue_forbidden' using errcode = '42501';
  end if;
  update public.inventory_items
     set unit_seq = unit_seq + p_count
   where id = p_item_id
     and organization_id = public.auth_org_id()
  returning id, unit_seq - p_count
       into v_code, v_start;
  if v_code is null then
    raise exception 'item_not_found' using errcode = 'P0002';
  end if;
  return array(
    select v_code || '-U' || lpad((v_start + g)::text, 4, '0')
    from generate_series(1, p_count) g
  );
end;
$$;
grant execute on function public.issue_unit_codes(text, integer) to authenticated;
