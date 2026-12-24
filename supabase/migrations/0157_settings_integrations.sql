-- Settings pages built out (Financial, Integrations). All additive, nullable jsonb.
-- NULL = use the built-in defaults in store-settings.tsx.
alter table public.organization_settings add column if not exists currency_config  jsonb;
alter table public.organization_settings add column if not exists payment_routing  jsonb;
alter table public.organization_settings add column if not exists message_templates jsonb;
alter table public.organization_settings add column if not exists email_config     jsonb;
alter table public.organization_settings add column if not exists google_config    jsonb;
comment on column public.organization_settings.currency_config is
  'Money display: { "code": "INR", "decimals": 0 }. Settings → Financial → Currency & Format.';
comment on column public.organization_settings.payment_routing is
  'Payment mode → Daily Ledger account: { "<mode>": "Cash" | "Bank" }. Settings → Financial → Accounting.';
comment on column public.organization_settings.message_templates is
  'WhatsApp message templates + default dial code. Settings → Integrations → WhatsApp.';
comment on column public.organization_settings.email_config is
  'Customer email options: { "replyTo", "signature", "bccStore" }. Settings → Integrations → Email.';
comment on column public.organization_settings.google_config is
  'Google: { "reviewUrl", "minRating" }. Settings → Integrations → Google.';
