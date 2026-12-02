-- ──────────────────────────────────────────────────────────────────────────
-- 0136 — Dedicated storage bucket for inventory photos.
--
-- Photos used to go into the shared `catalog-images` bucket, and if an upload
-- failed the app fell back to a base64 string stored inside the item row. From
-- now on photos live ONLY here:
--     inventory-images / <organization_id> / <uuid>.webp
--   • public read (item photos are shown in lists, bills and the booking widget;
--     file names are random uuids so they can't be guessed)
--   • write / delete only for signed-in staff holding an inventory key, and only
--     inside their own organization's folder
--   • images only, 1 MB per file (the app resizes to 1000 px webp first)
-- Additive and idempotent.
-- ──────────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inventory-images', 'inventory-images', true, 1048576, array['image/webp','image/jpeg','image/png'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists inventory_images_public_read on storage.objects;
create policy inventory_images_public_read on storage.objects for select
  using (bucket_id = 'inventory-images');

drop policy if exists inventory_images_insert on storage.objects;
create policy inventory_images_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'inventory-images'
    and (storage.foldername(name))[1] = public.auth_org_id()::text
    and coalesce(public.auth_has_any(array['manage_inventory','create_item','edit_item']), false)
  );

drop policy if exists inventory_images_update on storage.objects;
create policy inventory_images_update on storage.objects for update to authenticated
  using (
    bucket_id = 'inventory-images'
    and (storage.foldername(name))[1] = public.auth_org_id()::text
    and coalesce(public.auth_has_any(array['manage_inventory','create_item','edit_item']), false)
  );

drop policy if exists inventory_images_delete on storage.objects;
create policy inventory_images_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'inventory-images'
    and (storage.foldername(name))[1] = public.auth_org_id()::text
    and coalesce(public.auth_has_any(array['manage_inventory','create_item','edit_item']), false)
  );
