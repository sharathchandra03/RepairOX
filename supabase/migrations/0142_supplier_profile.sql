-- 0142 — Supplier profile: company details, GST type, structured address, tags, extra contacts,
--        billing addresses and delivery locations. Additive and idempotent. The existing columns keep their meaning:
--        name = company name, contact_person/phone = primary contact, email = company email, address = address line 1.
alter table public.inventory_vendors add column if not exists contact_email text;
alter table public.inventory_vendors add column if not exists gst_type text;
alter table public.inventory_vendors add column if not exists address_line2 text;
alter table public.inventory_vendors add column if not exists pincode text;
alter table public.inventory_vendors add column if not exists city text;
alter table public.inventory_vendors add column if not exists state text;
alter table public.inventory_vendors add column if not exists country text;
alter table public.inventory_vendors add column if not exists reference_code text;
alter table public.inventory_vendors add column if not exists tags text[] not null default '{}';
alter table public.inventory_vendors add column if not exists contacts jsonb not null default '[]'::jsonb;
alter table public.inventory_vendors add column if not exists billing_addresses jsonb not null default '[]'::jsonb;
alter table public.inventory_vendors add column if not exists delivery_locations jsonb not null default '[]'::jsonb;
