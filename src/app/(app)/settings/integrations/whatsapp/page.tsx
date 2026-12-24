"use client";
/* Settings → Integrations → WhatsApp
   RepairOX opens WhatsApp (app or WhatsApp Web) with a ready message; staff
   press Send. These templates are the messages used by Share → WhatsApp on
   invoices, tickets and quotations, and by the Ninja app's review request. */
import { useEffect, useMemo, useState } from "react";
import { MessageCircle, RotateCcw, Smartphone } from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { Input, Label, Textarea } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/ui/tabs";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings, DEFAULT_MESSAGE_TEMPLATES, type MessageTemplates } from "@/lib/store-settings";
import { fillTemplate, TEMPLATE_TOKENS } from "@/lib/message-templates";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

type Kind = "invoice" | "ticket" | "quotation" | "review";
const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "invoice", label: "Invoice", hint: "Share → WhatsApp on an invoice." },
  { value: "ticket", label: "Ticket", hint: "Share → WhatsApp on a service ticket." },
  { value: "quotation", label: "Quotation", hint: "Share → WhatsApp on a quotation." },
  { value: "review", label: "Review request", hint: "Ninja app: asking the customer to rate the visit." },
];
const SAMPLE = { customer: "Priya", number: "INV-1042", amount: " (₹2,499)", link: "https://app.repairox.in/d/abc123", note: "" };

export default function WhatsAppIntegrationPage() {
  const canEdit = useCanEdit(CAP.settings.integrations);
  const { settings, updateSettings } = useStoreSettings();
  const [tpl, setTpl] = useState<MessageTemplates>(settings.messageTemplates);
  const [kind, setKind] = useState<Kind>("invoice");
  const [saving, setSaving] = useState(false);
  useEffect(() => { setTpl(settings.messageTemplates); }, [settings.messageTemplates]);

  const preview = useMemo(
    () => fillTemplate(tpl[kind], { ...SAMPLE, number: kind === "ticket" ? "T-092" : kind === "quotation" ? "QT-031" : SAMPLE.number, store: settings.storeName || "Your Store" }),
    [tpl, kind, settings.storeName],
  );
  const missingLink = !tpl[kind].includes("{link}");

  const save = () => {
    const bad = KINDS.find((k) => !tpl[k.value].includes("{link}"));
    if (bad) { toast.error(`The ${bad.label} message needs {link}`, { description: "Without it the customer gets no link to open." }); return; }
    setSaving(true);
    updateSettings({ messageTemplates: { ...tpl, dialCode: tpl.dialCode.replace(/\D/g, "") || "91" } });
    toast.success("WhatsApp messages saved");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Integrations", href: "/settings/integrations/email" }, { label: "WhatsApp" }]}
      title="WhatsApp"
      description="The messages RepairOX prepares when staff share a document or ask for a review on WhatsApp."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection
        title="Message templates"
        description="{words} in braces fill in automatically."
        icon={MessageCircle}
        tone="green"
        action={canEdit ? (
          <button type="button" onClick={() => setTpl((t) => ({ ...t, [kind]: DEFAULT_MESSAGE_TEMPLATES[kind] }))} className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#4361EE] hover:underline">
            <RotateCcw className="h-3 w-3" /> Reset this message
          </button>
        ) : undefined}
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <SegmentedTabs size="sm" value={kind} onChange={(v) => setKind(v as Kind)} options={KINDS.map((k) => ({ label: k.label, value: k.value }))} />
          <div className="w-32 space-y-1">
            <Label>Country code <InfoHint>Added in front of a 10-digit number that has no country code. India is 91. WhatsApp only opens with the message ready; staff press Send.</InfoHint></Label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-muted-foreground">+</span>
              <Input className="pl-6" inputMode="numeric" maxLength={4} value={tpl.dialCode}
                onChange={(e) => setTpl((t) => ({ ...t, dialCode: e.target.value.replace(/\D/g, "") }))} placeholder="91" />
            </div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
          <div className="space-y-2">
            <Label>{KINDS.find((k) => k.value === kind)?.label} message <InfoHint>{KINDS.find((k) => k.value === kind)?.hint}</InfoHint></Label>
            <Textarea rows={5} value={tpl[kind]}
              className={missingLink ? "border-rose-400" : undefined}
              onChange={(e) => setTpl((t) => ({ ...t, [kind]: e.target.value }))} />
            {missingLink && <p className="text-[11.5px] text-rose-600">Add {"{link}"} so the customer can open the document.</p>}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {TEMPLATE_TOKENS.map((tok) => (
                <button key={tok} type="button" disabled={!canEdit}
                  onClick={() => setTpl((t) => ({ ...t, [kind]: `${t[kind]}${t[kind].endsWith(" ") || !t[kind] ? "" : " "}{${tok}}` }))}
                  className="inline-flex h-7 items-center rounded-full bg-emerald-50 px-2.5 font-mono text-[11.5px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 transition hover:bg-emerald-100 disabled:opacity-50">
                  {`{${tok}}`}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"><Smartphone className="h-3.5 w-3.5" /> Preview</p>
            <div className="rounded-2xl bg-[#E5DDD5] p-3">
              <div className="ml-auto max-w-[220px] whitespace-pre-line break-words rounded-xl rounded-tr-sm bg-[#DCF8C6] px-3 py-2 text-[12.5px] leading-relaxed text-zinc-800 shadow-sm">
                {preview}
              </div>
            </div>
          </div>
        </div>
      </SettingsSection>

    </SettingsPage>
  );
}
