-- 0140 — Private storage bucket for supplier proformas / invoices / credit notes (PDF or photo).
--   supplier-documents / <organization_id> / <uuid>.<ext>
--   PRIVATE: opened through short-lived signed links only. Read needs payables view; upload / delete need payables record.
--   PDF + JPG/PNG/WebP, 5 MB per file. Additive and idempotent.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('supplier-documents', 'supplier-documents', false, 5242880, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists supplier_documents_select on storage.objects;
create policy supplier_documents_select on storage.objects for select to authenticated
  using (bucket_id = 'supplier-documents' and (storage.foldername(name))[1] = public.auth_org_id()::text and public.pay_key_ok('view'));
drop policy if exists supplier_documents_insert on storage.objects;
create policy supplier_documents_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'supplier-documents' and (storage.foldername(name))[1] = public.auth_org_id()::text and public.pay_key_ok('record'));
drop policy if exists supplier_documents_delete on storage.objects;
create policy supplier_documents_delete on storage.objects for delete to authenticated
  using (bucket_id = 'supplier-documents' and (storage.foldername(name))[1] = public.auth_org_id()::text and public.pay_key_ok('record'));
