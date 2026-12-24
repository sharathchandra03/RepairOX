"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Share a document with the customer (WhatsApp / Email / Link).
   The ONE share surface for invoices, tickets/estimates and quotations.
     • The user picks WHAT to share: the A4 document or the thermal receipt.
     • A permanent customer link (/d/<token>) is issued by the server
       (/api/share/link) — it opens without login on any phone.
     • WhatsApp opens a chat with a short message + the link.
     • Email is sent by the server (/api/share/email) with a "View" button and
       the A4 PDF attached.
     • Draft invoices can't be shared (server enforces it too).
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useState } from "react";
import { Check, Copy, FileText, Link2, Loader2, Mail, MessageCircle, Receipt, Send, Share2, TriangleAlert } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { SegmentedTabs } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { fillTemplate } from "@/lib/message-templates";
import { useStore } from "@/lib/store";
import { useStoreSettings } from "@/lib/store-settings";
import { useQuotations } from "@/lib/quotations-context";
import { cn, formatINR, normalizeWhatsAppNumber } from "@/lib/utils";
import { buildInvoicePrintData, buildTicketPrintData, buildQuotationPrintData, buildStoreInfo, type PrintDocumentData } from "@/lib/print-utils";
import { buildQuotationMessage, warrantyLabel, formatIssueList, DEFAULT_QUOTATION_POLICY, getQuotationPdfFilename } from "@/lib/quotation-data";
import { generatePdfFromData, getInvoicePdfFilename, getTicketPdfFilename } from "@/lib/pdf-generator";

export type ShareDocType = "invoice" | "ticket" | "quotation";
export type ShareChannel = "whatsapp" | "email" | "link";
type Format = "a4" | "thermal";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* Digits for wa.me — a bare 10-digit number gets the org dial code (Settings → WhatsApp). */
const waNumber = (raw: string): string => normalizeWhatsAppNumber(raw);

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Everything the dialog needs about one document, read from the live stores. */
function useShareDoc(type: ShareDocType, id: string) {
  const { tickets, invoices } = useStore();
  const { quotations } = useQuotations();
  const { settings } = useStoreSettings();
  return useMemo(() => {
    if (type === "invoice") {
      const inv = invoices.find((i) => i.id === id);
      if (!inv) return null;
      const proforma = inv.documentType === "proforma";
      const lt = inv.ticketId ? tickets.find((t) => t.id === inv.ticketId) : undefined;
      return {
        noun: proforma ? "proforma invoice" : "invoice", ref: inv.id, customer: inv.customer, phone: inv.phone, email: inv.email,
        amount: inv.total, draft: inv.status === "draft" && !proforma, thermal: true,
        print: (): PrintDocumentData => buildInvoicePrintData(settings, inv, lt?.ticketNo ?? inv.ticketId),
        filename: getInvoicePdfFilename(inv.id, inv.invoiceType, inv.serviceCategory),
      };
    }
    if (type === "ticket") {
      const t = tickets.find((x) => x.id === id);
      if (!t) return null;
      const estimate = t.recordType === "estimate";
      return {
        noun: estimate ? "repair estimate" : "service ticket", ref: t.ticketNo || t.id, customer: t.customer, phone: t.phone, email: t.email ?? "",
        amount: t.amount, draft: false, thermal: true,
        print: (): PrintDocumentData => buildTicketPrintData(settings, t),
        filename: getTicketPdfFilename(t.id),
      };
    }
    const q = quotations.find((x) => x.id === id || x.quotationNo === id);
    if (!q) return null;
    return {
      noun: "quotation", ref: q.quotationNo || q.id, customer: q.customerName, phone: q.phone, email: q.email,
      amount: q.amount, draft: false, thermal: false,
      print: (): PrintDocumentData => buildQuotationPrintData(settings, {
        quotationNo: q.quotationNo || q.id, source: q.source, leadNo: q.leadNo, createdAt: q.createdAt, validUntil: q.validUntil,
        status: q.status, customerName: q.customerName, phone: q.phone, email: q.email, location: q.location,
        salesAgentName: q.salesAgentName, device: q.device, issue: formatIssueList(q.issue), warrantyLabel: warrantyLabel(q.warranty),
        items: q.items.map((it) => ({ name: it.name, description: it.description, qty: it.qty, unitPrice: it.unitPrice, total: it.total })),
        subtotal: q.subtotal, discount: q.discount, amount: q.amount, note: q.note,
      }, buildQuotationMessage(q, buildStoreInfo(settings), DEFAULT_QUOTATION_POLICY).paragraphs),
      filename: getQuotationPdfFilename(q),
    };
  }, [type, id, tickets, invoices, quotations, settings]);
}

/** Issue (or reuse) the customer link for a document. Throws a readable message on failure. */
export function useShareLink() {
  const { apiFetch } = usePermissions();
  return async (type: ShareDocType, id: string, format: Format = "a4"): Promise<string> => {
    const r = await apiFetch("/api/share/link", { method: "POST", body: JSON.stringify({ type, id, format }) });
    if (!r.ok || !r.json?.ok) throw new Error(r.json?.error || "Couldn't create the share link.");
    return r.json.url as string;
  };
}

export function ShareDocumentDialog({ open, onClose, type, id, initialChannel = "whatsapp", initialFormat = "a4" }: {
  initialFormat?: Format;
  open: boolean;
  onClose: () => void;
  type: ShareDocType;
  id: string;
  initialChannel?: ShareChannel;
}) {
  const doc = useShareDoc(type, id);
  const { settings } = useStoreSettings();
  const { apiFetch } = usePermissions();
  const getLink = useShareLink();
  const [channel, setChannel] = useState<ShareChannel>(initialChannel);
  const [format, setFormat] = useState<Format>("a4");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [attach, setAttach] = useState(true);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChannel(initialChannel); setFormat(initialFormat === "thermal" && doc?.thermal ? "thermal" : "a4"); setNote(""); setAttach(true); setLink(null); setCopied(false); setTried(false);
    setPhone(doc?.phone ?? ""); setEmail(doc?.email ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id, type]);
  useEffect(() => { setLink(null); setCopied(false); }, [format]);

  const storeName = settings.storeName || "our store";
  const amountText = doc && Number(doc.amount) > 0 ? ` (${formatINR(Number(doc.amount))})` : "";
  // Message text comes from Settings → Integrations → WhatsApp.
  const waText = (url: string) => {
    const tpl = settings.messageTemplates[type] ?? settings.messageTemplates.invoice;
    const body = fillTemplate(tpl, { customer: doc?.customer ?? "", number: doc?.ref ?? "", amount: amountText, store: storeName, link: url, note: note.trim() });
    // Staff notes always reach the customer, even if the template has no {note}.
    return note.trim() && !tpl.includes("{note}") ? `${body}\n\n${note.trim()}` : body;
  };

  const ensureLink = async () => {
    if (link) return link;
    const url = await getLink(type, id, format);
    setLink(url);
    return url;
  };

  const sendWhatsApp = async () => {
    setTried(true);
    const num = waNumber(phone);
    if (num && num.length < 11) { toast.error("Enter a valid 10-digit WhatsApp number."); return; }
    // Open the tab inside the click so pop-up blockers allow it; point it at WhatsApp once the link exists.
    const win = window.open("about:blank", "_blank");
    setBusy(true);
    try {
      const url = await ensureLink();
      const wa = `https://wa.me/${num}?text=${encodeURIComponent(waText(url))}`;
      if (win) win.location.href = wa; else window.open(wa, "_blank");
      toast.success("WhatsApp opened", { description: "The message has the customer link. Press send in WhatsApp." });
      onClose();
    } catch (e: any) {
      win?.close();
      toast.error(e?.message || "Couldn't share on WhatsApp.");
    } finally { setBusy(false); }
  };

  const sendEmail = async () => {
    setTried(true);
    if (!EMAIL_RE.test(email.trim())) { toast.error("Enter a valid email address."); return; }
    setBusy(true);
    try {
      let pdfBase64: string | undefined;
      if (attach && doc) {
        try { pdfBase64 = await blobToBase64(await generatePdfFromData(doc.print())); } catch { pdfBase64 = undefined; }
      }
      const r = await apiFetch("/api/share/email", {
        method: "POST",
        body: JSON.stringify({ type, id, format, to: email.trim(), message: note.trim(), pdfBase64, pdfName: doc?.filename }),
      });
      if (!r.ok || !r.json?.ok) throw new Error(r.json?.error || "Email could not be sent.");
      setLink(r.json.url ?? null);
      toast.success("Email sent", { description: `${doc?.ref} sent to ${email.trim()}${pdfBase64 ? " with the PDF attached" : ""}.` });
      onClose();
    } catch (e: any) {
      toast.error(e?.message || "Email could not be sent.");
    } finally { setBusy(false); }
  };

  const copyLink = async () => {
    setBusy(true);
    try {
      const url = await ensureLink();
      await navigator.clipboard.writeText(url).catch(() => undefined);
      setCopied(true);
      toast.success("Link copied", { description: "Paste it anywhere. It opens without login." });
    } catch (e: any) {
      toast.error(e?.message || "Couldn't create the link.");
    } finally { setBusy(false); }
  };

  const blocked = !doc || doc.draft;
  const primary =
    channel === "whatsapp" ? { label: "Open WhatsApp", icon: MessageCircle, run: sendWhatsApp }
    : channel === "email" ? { label: "Send Email", icon: Send, run: sendEmail }
    : { label: copied ? "Copied" : "Copy Link", icon: copied ? Check : Copy, run: copyLink };
  const PrimaryIcon = primary.icon;

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title={`Share ${doc?.noun ?? "document"}`}
      subtitle={doc ? `${doc.ref}${doc.customer ? ` · ${doc.customer}` : ""}` : undefined}
      icon={Share2}
      width="max-w-lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="md" onClick={onClose}>Cancel</Button>
          <Button size="md" onClick={primary.run} disabled={busy || blocked}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PrimaryIcon className="h-4 w-4" />} {primary.label}
          </Button>
        </div>
      }
    >
      {!doc ? (
        <p className="text-sm text-muted-foreground">This document couldn&apos;t be found.</p>
      ) : (
        <div className="space-y-5">
          {doc.draft && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-[13px] text-amber-800">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>This invoice is still a <b>Draft</b>. Finalise it before sharing it with the customer.</span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>What to share</Label>
            <div className={cn("grid gap-2.5", doc.thermal ? "grid-cols-2" : "grid-cols-1")}>
              <FormatCard active={format === "a4"} onClick={() => setFormat("a4")} icon={FileText} title="A4 Document" desc="Full page, best for records" />
              {doc.thermal && <FormatCard active={format === "thermal"} onClick={() => setFormat("thermal")} icon={Receipt} title="Thermal Receipt" desc="Short receipt, easy on phones" />}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Send via</Label>
            <SegmentedTabs size="sm" fill value={channel} onChange={(v) => setChannel(v as ShareChannel)} options={[
              { label: <span className="inline-flex items-center gap-1.5"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</span>, value: "whatsapp" },
              { label: <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />Email</span>, value: "email" },
              { label: <span className="inline-flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5" />Copy link</span>, value: "link" },
            ]} />
          </div>

          {channel === "whatsapp" && (
            <div className="space-y-1.5">
              <Label>WhatsApp number</Label>
              <Input value={phone} onChange={(e: any) => setPhone(e.target.value)} placeholder="+91 98456 12345"
                invalid={tried && !!phone && waNumber(phone).length < 11} />
            </div>
          )}
          {channel === "email" && (
            <>
              <div className="space-y-1.5">
                <Label>Email address *</Label>
                <Input type="email" value={email} onChange={(e: any) => setEmail(e.target.value)} placeholder="customer@email.com"
                  invalid={tried && !EMAIL_RE.test(email.trim())} />
              </div>
              <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-foreground">
                <Checkbox checked={attach} onChange={setAttach} aria-label="Attach the PDF" />
                Attach the A4 PDF to the email
              </label>
            </>
          )}
          {channel !== "link" && (
            <div className="space-y-1.5">
              <Label className="text-amber-700">Notes for the customer</Label>
              <Textarea rows={2} value={note} onChange={(e: any) => setNote(e.target.value)} placeholder="Optional, e.g. Your device is ready for pickup."
                className="border-amber-300 bg-amber-50/60 focus:border-amber-500" />
            </div>
          )}
          {channel === "link" && link && (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-[#F7F9FF] px-3 py-2.5">
              <Link2 className="h-4 w-4 shrink-0 text-[#4361EE]" />
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground" title={link}>{link}</span>
            </div>
          )}
          <p className="text-[12px] text-muted-foreground">
            The customer gets a link that opens the {format === "thermal" ? "receipt" : "document"} on any phone without logging in, with options to download or print.
          </p>
        </div>
      )}
    </RoxCenteredForm>
  );
}

function FormatCard({ active, onClick, icon: Icon, title, desc }: { active: boolean; onClick: () => void; icon: React.ComponentType<{ className?: string }>; title: string; desc: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cn("flex items-start gap-2.5 rounded-xl border-2 bg-card p-3 text-left transition",
        active ? "border-[#4361EE] bg-[#EEF1FD] shadow-[0_0_0_3px_rgba(67,97,238,0.12)]" : "border-border hover:border-[#4361EE]/50")}>
      <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg", active ? "bg-[#4361EE] text-white" : "bg-muted text-foreground")}><Icon className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block text-[13px] font-bold text-foreground">{title}</span>
        <span className="block text-[11.5px] text-muted-foreground">{desc}</span>
      </span>
    </button>
  );
}
