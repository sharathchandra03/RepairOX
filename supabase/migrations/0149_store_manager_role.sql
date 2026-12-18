-- 0149: built-in "Store Manager (View + Push to Ticket)" role.
-- Once roles are seeded in the DB, a built-in role that is missing from `roles`
-- is treated as removed and hidden from Settings → Roles & Permissions, so the
-- code preset needs a row. The owner can edit its permissions afterwards.
insert into public.roles (id, label, summary, workspaces, is_custom)
values (
  'store_manager',
  'Store Manager (View + Push to Ticket)',
  'Sees the leads and field trips assigned to their store (read-only) and can push them straight to a Ticket. No lead editing.',
  array['leads','shop'],
  false
)
on conflict (id) do nothing;

insert into public.role_permissions (role_id, permission_key)
select 'store_manager', k.key
from (values
  ('view_dashboard'), ('view_ticket'), ('create_ticket'), ('edit_ticket'), ('change_ticket_status'),
  ('view_customer_details'), ('view_device_details'), ('push_to_invoice'),
  ('manage_repair_jobs'), ('view_customers'), ('create_customer'), ('view_inventory'),
  ('use_pos'), ('print_documents'), ('upload_files'),
  ('leads_view'), ('leads_view_team'), ('leads_push_to_ticket'),
  ('view_field_jobs'), ('field_push_to_ticket'), ('receive_store_handoff')
) as k(key)
where exists (select 1 from public.roles where id = 'store_manager')
on conflict do nothing;
