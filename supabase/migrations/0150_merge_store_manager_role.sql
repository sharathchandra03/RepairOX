-- 0150: undo the duplicate "Store Manager (View + Push to Ticket)" role (0149).
-- The existing "Store Manager" (id shop_owner_branch_manager) is the role that
-- gets Push to Ticket. Users on the duplicate move to it, then it is removed.
insert into public.role_permissions (role_id, permission_key)
values ('shop_owner_branch_manager', 'leads_push_to_ticket'),
       ('shop_owner_branch_manager', 'field_push_to_ticket')
on conflict do nothing;

update public.staff set role_id = 'shop_owner_branch_manager' where role_id = 'store_manager';
delete from public.role_permissions where role_id = 'store_manager';
delete from public.roles where id = 'store_manager';
