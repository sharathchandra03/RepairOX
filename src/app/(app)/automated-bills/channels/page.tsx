"use client";
/* Automated Bills → Channels
   Each company connects its OWN Email, WhatsApp and SMS here. Nothing is shared
   with, or paid through, RepairOX. Secrets are stored encrypted on the server and
   never shown again (a blank field keeps the saved value). Used by Automated Bills. */
import { useCallback, useEffect, useState } from "react";
import { Copy, Mail, MessageCircle, Send, Smartphone } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsFields, SettingsNote, SettingsStatusPill } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";
import { SMS_TEMPLATE_BODY, TEMPLATE_BODY } from "@/lib/automated-bills";

const PRESETS: { label: string; value: string; host: string; port: number; hint: string }[] = [
  { label: "Gmail / Google Workspace", value: "gmail", host: "smtp.gmail.com", port: 465, hint: "Use an App Password (Google Account → Security → 2-Step Verification → App passwords)." },
  { label: "Outlook / Microsoft 365", value: "outlook", host: "smtp.office365.com", port: 587, hint: "Use your Microsoft email and an app password if 2-step is on." },
  { label: "Zoho Mail", value: "zoho", host: "smtp.zoho.in", port: 465, hint: "Use a Zoho application-specific password." },
  { label: "Brevo", value: "brevo", host: "smtp-relay.brevo.com", port: 587, hint: "Use the SMTP login and key from Brevo → SMTP & API." },
  { label: "Other (enter server)", value: "custom", host: "", port: 587, hint: "Ask your email provider for the SMTP server, port, login and password." },
];

type Values = {
  email: { host: string; port: number; user: string; from: string; hasPassword: boolean };
  whatsapp: { phoneNumberId: string; templateName: string; templateLang: string; hasToken: boolean };
  sms: { templateId: string; hasAuthKey: boolean };
};

function CopyBox({ label, text }: { label: string; text: string }) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <div className="flex items-start gap-2 rounded-xl border-[1.5px] border-border bg-muted/30 p-2.5">
        <code className="flex-1 break-words text-[12px] leading-relaxed">{text}</code>
        <button type="button" onClick={() => { void navigator.clipboard.writeText(text); toast.success("Copied"); }} className="shrink-0 rounded-md p-1 text-[#4361EE] hover:bg-[#EEF1FD]" aria-label="Copy">
          <Copy className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export default function MessagingIntegrationPage() {
  const canEdit = useCanEdit([...CAP.settings.integrations, "manage_invoices"]);
  const { apiFetch, currentUser } = usePermissions();
  const [loaded, setLoaded] = useState(false);
  const [configured, setConfigured] = useState({ email: false, whatsapp: false, sms: false });
  const [has, setHas] = useState({ password: false, token: false, authKey: false });
  const [preset, setPreset] = useState("gmail");
  const [em, setEm] = useState({ host: "smtp.gmail.com", port: "465", user: "", from: "", password: "" });
  const [wa, setWa] = useState({ phoneNumberId: "", templateName: "", templateLang: "en", token: "" });
  const [sms, setSms] = useState({ templateId: "", authKey: "" });
  const [testTo, setTestTo] = useState({ email: "", whatsapp: "", sms: "" });
  const [busy, setBusy] = useState<string | null>(null);

  const apply = useCallback((v: Values, c: { email: boolean; whatsapp: boolean; sms: boolean }) => {
    setConfigured(c);
    setHas({ password: v.email.hasPassword, token: v.whatsapp.hasToken, authKey: v.sms.hasAuthKey });
    if (v.email.host) {
      setEm({ host: v.email.host, port: String(v.email.port), user: v.email.user, from: v.email.from, password: "" });
      setPreset(PRESETS.find((p) => p.host === v.email.host)?.value ?? "custom");
    }
    setWa({ phoneNumberId: v.whatsapp.phoneNumberId, templateName: v.whatsapp.templateName, templateLang: v.whatsapp.templateLang || "en", token: "" });
    setSms({ templateId: v.sms.templateId, authKey: "" });
  }, []);

  useEffect(() => {
    void (async () => {
      const r = await apiFetch("/api/messaging");
      if (r.ok && r.json?.ok) apply(r.json.values, r.json.configured);
      setLoaded(true);
    })();
  }, [apiFetch, apply]);
  useEffect(() => {
    const e = currentUser?.email;
    if (e) setTestTo((t) => (t.email ? t : { ...t, email: e }));
  }, [currentUser?.email]);

  const body = () => ({
    email: { host: em.host, port: Number(em.port), user: em.user, from: em.from || em.user, password: em.password },
    whatsapp: { phoneNumberId: wa.phoneNumberId, templateName: wa.templateName, templateLang: wa.templateLang, token: wa.token },
    sms: { templateId: sms.templateId, authKey: sms.authKey },
  });
  const save = async (): Promise<boolean> => {
    setBusy("save");
    const r = await apiFetch("/api/messaging", { method: "PUT", body: JSON.stringify(body()) });
    setBusy(null);
    if (r.ok && r.json?.ok) { apply(r.json.values, r.json.configured); return true; }
    toast.error(r.json?.error ?? "Could not save.");
    return false;
  };
  const test = async (channel: "email" | "whatsapp" | "sms") => {
    if (!testTo[channel].trim()) { toast.error(channel === "email" ? "Enter an email to send the test to" : "Enter a mobile number to send the test to"); return; }
    if (!(await save())) return;
    setBusy(channel);
    const r = await apiFetch("/api/messaging", { method: "POST", body: JSON.stringify({ channel, to: testTo[channel] }) });
    setBusy(null);
    if (r.ok && r.json?.ok) toast.success("Test sent", { description: "Check the inbox or phone." });
    else toast.error(r.json?.error ?? "The test could not be sent.");
  };
  const pick = (v: string) => {
    setPreset(v);
    const p = PRESETS.find((x) => x.value === v);
    if (p && p.host) setEm((e) => ({ ...e, host: p.host, port: String(p.port) }));
  };
  const presetHint = PRESETS.find((p) => p.value === preset)?.hint;

  return (
    <div className="mx-auto max-w-[900px]">
    <SettingsPage
      breadcrumbs={[{ label: "Automated Bills", href: "/automated-bills" }, { label: "Channels" }]}
      title="Email, WhatsApp & SMS channels"
      description="Connect your own Email, WhatsApp and SMS. Automated Bills sends invoices and payment reminders through them."
      onSave={async () => { if (await save()) toast.success("Messaging settings saved"); }}
      saving={busy === "save"}
      canEdit={canEdit}
    >
      <SettingsNote>
        These accounts belong to your company. Messages go out from your own email address and numbers, and any
        charges are billed by those providers to you. Passwords and keys are stored encrypted and are never shown again.
        Leave a password box empty to keep the saved one.
      </SettingsNote>

      {/* ── Email ── */}
      <SettingsSection title="Email" description="Sends from your own email address." icon={Mail} tone="sky" action={loaded ? <SettingsStatusPill ok={configured.email} /> : undefined}>
        <div className="space-y-3">
          <SettingsFields>
            <div className="space-y-1.5"><Label>Email provider</Label>
              <Select value={preset} onChange={(e) => pick(e.target.value)} options={PRESETS.map((p) => ({ label: p.label, value: p.value }))} />
            </div>
            <div className="space-y-1.5"><Label>Your email address <InfoHint>The address customers will see the bill from. Also used to log in unless your provider needs something different.</InfoHint></Label>
              <Input type="email" value={em.user} onChange={(e) => setEm({ ...em, user: e.target.value, from: e.target.value })} placeholder="billing@yourshop.com" />
            </div>
            <div className="space-y-1.5"><Label>{preset === "gmail" ? "App password" : "Password"}</Label>
              <Input type="password" autoComplete="new-password" value={em.password} onChange={(e) => setEm({ ...em, password: e.target.value })} placeholder={has.password ? "Saved. Type to replace" : "Password"} />
            </div>
            {preset === "custom" && (
              <>
                <div className="space-y-1.5"><Label>SMTP server</Label><Input value={em.host} onChange={(e) => setEm({ ...em, host: e.target.value })} placeholder="smtp.example.com" /></div>
                <div className="space-y-1.5"><Label>Port <InfoHint>465 (SSL) or 587 (TLS).</InfoHint></Label><Input inputMode="numeric" value={em.port} onChange={(e) => setEm({ ...em, port: e.target.value.replace(/\D/g, "") })} /></div>
              </>
            )}
          </SettingsFields>
          {presetHint && <p className="text-[12px] text-muted-foreground">{presetHint}</p>}
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1 space-y-1.5"><Label>Send a test to</Label><Input type="email" value={testTo.email} onChange={(e) => setTestTo({ ...testTo, email: e.target.value })} placeholder="you@example.com" /></div>
            <Button type="button" variant="outline" disabled={!canEdit || busy !== null} onClick={() => test("email")}><Send className="h-4 w-4" /> {busy === "email" ? "Sending…" : "Save & send test"}</Button>
          </div>
        </div>
      </SettingsSection>

      {/* ── WhatsApp ── */}
      <SettingsSection title="WhatsApp" description="Automatic messages through your WhatsApp Business number." icon={MessageCircle} tone="green" action={loaded ? <SettingsStatusPill ok={configured.whatsapp} /> : undefined}>
        <div className="space-y-3">
          <ol className="list-decimal space-y-1 pl-5 text-[12.5px] leading-relaxed text-muted-foreground">
            <li>Open <b>business.facebook.com</b> → WhatsApp Manager, and add your business number (free to start).</li>
            <li>Create a <b>Utility</b> message template with the text below (6 variables). Wait for Meta to approve it, usually a few minutes.</li>
            <li>Copy the <b>Phone number ID</b> and a <b>permanent access token</b> (System User) from the WhatsApp API setup page and paste them here.</li>
          </ol>
          <CopyBox label="Template text to create in WhatsApp Manager" text={TEMPLATE_BODY} />
          <SettingsFields>
            <div className="space-y-1.5"><Label>Phone number ID</Label><Input inputMode="numeric" value={wa.phoneNumberId} onChange={(e) => setWa({ ...wa, phoneNumberId: e.target.value.replace(/\D/g, "") })} placeholder="e.g. 105954558954427" /></div>
            <div className="space-y-1.5"><Label>Access token</Label><Input type="password" autoComplete="new-password" value={wa.token} onChange={(e) => setWa({ ...wa, token: e.target.value })} placeholder={has.token ? "Saved. Type to replace" : "Permanent access token"} /></div>
            <div className="space-y-1.5"><Label>Template name</Label><Input value={wa.templateName} onChange={(e) => setWa({ ...wa, templateName: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} placeholder="invoice_reminder" /></div>
            <div className="space-y-1.5"><Label>Template language <InfoHint>The language code you chose for the template, e.g. en, en_US, hi.</InfoHint></Label><Input value={wa.templateLang} onChange={(e) => setWa({ ...wa, templateLang: e.target.value.trim() })} placeholder="en" /></div>
          </SettingsFields>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1 space-y-1.5"><Label>Send a test to</Label><Input inputMode="tel" value={testTo.whatsapp} onChange={(e) => setTestTo({ ...testTo, whatsapp: e.target.value })} placeholder="98765 43210" /></div>
            <Button type="button" variant="outline" disabled={!canEdit || busy !== null} onClick={() => test("whatsapp")}><Send className="h-4 w-4" /> {busy === "whatsapp" ? "Sending…" : "Save & send test"}</Button>
          </div>
        </div>
      </SettingsSection>

      {/* ── SMS ── */}
      <SettingsSection title="SMS" description="Text messages through your MSG91 account." icon={Smartphone} tone="violet" action={loaded ? <SettingsStatusPill ok={configured.sms} /> : undefined}>
        <div className="space-y-3">
          <ol className="list-decimal space-y-1 pl-5 text-[12.5px] leading-relaxed text-muted-foreground">
            <li>Create an account at <b>msg91.com</b> and complete the DLT / sender ID registration they guide you through (required in India).</li>
            <li>In MSG91 → SendOTP / Flow, create a <b>Flow</b> with a transactional template using the text below. The six variables must be named <b>var1 … var6</b>.</li>
            <li>Paste the Flow’s <b>Template ID</b> and your <b>Auth key</b> (MSG91 → Profile → Authkey) here.</li>
          </ol>
          <CopyBox label="Template text for the MSG91 flow" text={SMS_TEMPLATE_BODY} />
          <SettingsFields>
            <div className="space-y-1.5"><Label>Template ID</Label><Input value={sms.templateId} onChange={(e) => setSms({ ...sms, templateId: e.target.value })} placeholder="e.g. 64f1a2b3c4d5e6" /></div>
            <div className="space-y-1.5"><Label>Auth key</Label><Input type="password" autoComplete="new-password" value={sms.authKey} onChange={(e) => setSms({ ...sms, authKey: e.target.value })} placeholder={has.authKey ? "Saved. Type to replace" : "MSG91 auth key"} /></div>
          </SettingsFields>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1 space-y-1.5"><Label>Send a test to</Label><Input inputMode="tel" value={testTo.sms} onChange={(e) => setTestTo({ ...testTo, sms: e.target.value })} placeholder="98765 43210" /></div>
            <Button type="button" variant="outline" disabled={!canEdit || busy !== null} onClick={() => test("sms")}><Send className="h-4 w-4" /> {busy === "sms" ? "Sending…" : "Save & send test"}</Button>
          </div>
        </div>
      </SettingsSection>
    </SettingsPage>
    </div>
  );
}
