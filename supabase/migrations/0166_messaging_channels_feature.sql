-- Customer messaging channels (SMS, Email, WhatsApp, Facebook, Live chat) on the /chat page
-- are a paid feature. Grant the key to Pro and Business; Free and Starter stay locked.
-- Team chat (staff to staff) is not gated.
update public.plans
   set features = array_append(features, 'messaging_channels')
 where id in ('pro', 'business')
   and not ('messaging_channels' = any(features));
