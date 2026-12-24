"use client";
/* Settings → Integrations → Email
   Customer emails (invoices, tickets, quotations sent from Share) go out through
   the server's SMTP account. This page shows whether that is set up, sends a
   test, and sets the reply-to address, signature and "copy me" option used by
   every customer email (/api/share/email). */
import { useCallback, useEffect, useState } from "react";
import { Mail, Send, Server, PenLine } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsFields, SettingsNote, SettingsStatusPill, SettingsSwitchRow } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { usePermissions } from "@/lib/permissions-context";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function EmailIntegrationPage() {
  const canEdit = useCanEdit(CAP.settings.integrations);
  const { settings, updateSettings } = useStoreSettings();
  const { apiFetch, currentUser } = usePermissions();
  const [status, setStatus] = useState<{ configured: boolean; from: string } | null>(null);
  const [replyTo, setReplyTo] = useState(settings.emailConfig.replyTo);
  const [signature, setSignature] = useState(settings.emailConfig.signature);
  const [bccStore, setBccStore] = useState(settings.emailConfig.bccStore);
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setReplyTo(settings.emailConfig.replyTo); setSignature(settings.emailConfig.signature); setBccStore(settings.emailConfig.bccStore);
  }, [settings.emailConfig]);
  useEffect(() => { if (!testTo && currentUser?.email) setTestTo(currentUser.email); }, [currentUser?.email]); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(async () => {
    const r = await apiFetch("/api/settings/email");
    setStatus(r.ok && r.json?.ok ? { configured: !!r.json.configured, from: String(r.json.from ?? "") } : { configured: false, from: "" });
  }, [apiFetch]);
  useEffect(() => { void load(); }, [load]);

  const replyInvalid = replyTo.trim() !== "" && !EMAIL_RE.test(replyTo.trim());
  const effectiveReply = replyTo.trim() || settings.email || "";

  const save = () => {
    if (replyInvalid) { toast.error("Enter a valid reply-to email"); return; }
    setSaving(true);
    updateSettings({ emailConfig: { replyTo: replyTo.trim(), signature: signature.trim(), bccStore } });
    toast.success("Email settings saved");
    setTimeout(() => setSaving(false), 400);
  };

  const sendTest = async () => {
    if (!EMAIL_RE.test(testTo.trim())) { toast.error("Enter a valid email address"); return; }
    setTesting(true);
    const r = await apiFetch("/api/settings/email", { method: "POST", body: JSON.stringify({ to: testTo.trim() }) });
    setTesting(false);
    if (r.ok && r.json?.ok) toast.success("Test email sent", { description: `Check the inbox of ${r.json.to}.` });
    else toast.error(r.json?.error ?? "The test email could not be sent.");
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Integrations", href: "/settings/integrations/email" }, { label: "Email" }]}
      title="Email"
      description="Send invoices, tickets and quotations to customers by email, with a PDF attached."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection
        title="Sending account"
        description="The email account RepairOX sends from."
        icon={Server}
        tone="sky"
        action={status ? <SettingsStatusPill ok={status.configured} /> : undefined}
      >
        {status === null ? (
          <div className="h-10 animate-pulse rounded-xl bg-muted" />
        ) : status.configured ? (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1 space-y-1.5">
              <Label>Sends from</Label>
              <p className="flex h-10 items-center rounded-xl border-[1.5px] border-border bg-muted/30 px-3 font-mono text-[13px]">{status.from || "—"}</p>
            </div>
            <div className="min-w-[200px] flex-1 space-y-1.5">
              <Label>Send a test to</Label>
              <Input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com" />
            </div>
            <Button className="rounded-full" onClick={() => void sendTest()} loading={testing} disabled={!canEdit}>
              <Send className="h-4 w-4" /> Send test email
            </Button>
          </div>
        ) : (
          <SettingsNote tone="warn">
            Email sending is not switched on yet. Ask your server admin to add the SMTP details. Passwords are never stored in Settings.
          </SettingsNote>
        )}
      </SettingsSection>

      <SettingsSection title="Customer emails" description="Applied to every invoice, ticket and quotation email." icon={Mail}>
        <SettingsFields>
          <div className="space-y-1.5">
            <Label>Reply-to address <InfoHint>When a customer presses Reply, the email goes here. Empty = the store email from Store Information.</InfoHint></Label>
            <Input type="email" value={replyTo} invalid={replyInvalid} onChange={(e) => setReplyTo(e.target.value)} placeholder={settings.email || "billing@yourstore.com"} />
            {replyInvalid && <p className="text-[11.5px] text-rose-600">Enter a valid email address.</p>}
          </div>
          <div className="flex items-end">
            <div className="w-full">
              <SettingsSwitchRow
                title="Send me a copy"
                description={effectiveReply ? `A hidden copy goes to ${effectiveReply}.` : "Set a reply-to or store email first."}
                checked={bccStore}
                onChange={setBccStore}
                disabled={!effectiveReply}
              />
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="flex items-center gap-1.5"><PenLine className="h-3.5 w-3.5" /> Signature <InfoHint>Added at the end of every customer email. Plain text.</InfoHint></Label>
            <Textarea rows={2} value={signature} maxLength={600} onChange={(e) => setSignature(e.target.value)} placeholder={"Regards,\nTeam " + (settings.storeName || "RepairOX")} />
          </div>
        </SettingsFields>
      </SettingsSection>
    </SettingsPage>
  );
}
