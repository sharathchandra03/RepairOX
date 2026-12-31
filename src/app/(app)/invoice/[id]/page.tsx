"use client";

import { BackLink } from "@/components/common/back-pill";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft, BookOpen, Pencil, MoreHorizontal, Printer, Trash2, FileDown, Mail,
  Receipt, User, Phone, CreditCard, Calendar, Tag, 
  CheckCircle2, StickyNote, Ticket as TicketIcon, Check, Copy,
} from "lucide-react";
import Link from "next/link";
import { customerKeyOf } from "@/lib/party-ledger";
import { Button } from "@/components/ui/button";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Drawer } from "@/components/ui/drawer";
import { Textarea, Select, NumericInput } from "@/components/ui/input";
import { QuickEditDrawer } from "@/components/ui/quick-edit-drawer";
import { useStore } from "@/lib/store";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { useStoreSettings } from "@/lib/store-settings";
import { InfoHint } from "@/components/ui/info-hint";
import { useCashBank } from "@/lib/cash-bank-context";
import { setNextPaymentAccount } from "@/lib/cash-bank-store";
import { formatINR, cn } from "@/lib/utils";
import { identifierDisplayLabel } from "@/lib/identifier-detection";
import {
  INVOICE_STATUS_LABEL, INVOICE_STATUS_TONE, INVOICE_TYPE_LABEL, invoiceStatusPillStyle,
  REFUND_STATUS_LABEL, REFUND_STATUS_TONE, REFUND_PILL_RED_TONE, isRefundedStatus,
  type Invoice, type InvoiceStatus, type TicketStatus, 
  formatDeviceColour, isProforma, PROFORMA_STATUS_LABEL, PROFORMA_STATUS_TONE,
} from "@/lib/mock-data";
import { refundStatus as deriveRefundStatus, eligibility as refundEligibility, priorRefunded as priorRefundedAmount } from "@/lib/invoice-refunds";
import { RefundFlow } from "@/components/invoice/refund-flow";
import { RefundsReturnsSection } from "@/components/invoice/refunds-returns-section";
import { useLedger } from "@/lib/accounting-service";
import { emitRefundSucceeded, emitRefundReversed } from "@/lib/refund-accounting-emitter";
import { StatusPillSelect } from "@/components/ui/status-pill-select";
import { DocumentLineage, type LineageNode } from "@/components/common/document-lineage";
import { PinnedRail } from "@/components/common/pinned-rail";
import { CrmContactIdentity } from "@/components/common/crm-contact-identity";
import { DetailSection as SharedDetailSection, DetailHero, type Accent } from "@/components/common/detail-page";
import { ProfitabilityBreakdown } from "@/components/invoice/profitability-breakdown";
import { GitBranch, RotateCcw } from "lucide-react";
import { fmtDate, fmtDateShort, getElapsedLabel } from "@/lib/date-labels";

/* ─── Helpers ────────────────────────────────────────────────────────── */





/** Friendly label for a payment mode; custom modes are title-cased. */
const PAYMENT_MODE_LABELS: Record<string, string> = {
  cash: "Cash", upi: "UPI", bank_transfer: "Bank Transfer", card: "Card",
  cheque: "Cheque", wallet: "Wallet", other: "Other",
};
function paymentModeLabel(mode: string): string {
  return PAYMENT_MODE_LABELS[mode] ?? mode.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ─── Activity History (derived) ─────────────────────────────────────── */

function generateActivity(invoice: Invoice, linkedTicketNo?: string) {
  const events: { id: number; title: string; description: string; time: string; icon: any; color: string }[] = [];
  let idx = 0;

  events.push({
    id: idx++,
    title: "Invoice Created",
    description: `${INVOICE_TYPE_LABEL[invoice.invoiceType]} created for ${invoice.customer}`,
    time: invoice.createdAt,
    icon: Receipt,
    color: "text-emerald-600 bg-emerald-50 ring-emerald-200",
  });

  if (invoice.ticketId) {
    events.push({
      id: idx++,
      title: "Linked to Ticket",
      description: `Connected to repair ticket ${linkedTicketNo ?? invoice.ticketId}`,
      time: new Date(new Date(invoice.createdAt).getTime() + 2 * 60_000).toISOString(),
      icon: TicketIcon,
      color: "text-indigo-600 bg-indigo-50 ring-indigo-200",
    });
  }

  if (invoice.status !== "draft") {
    events.push({
      id: idx++,
      title: "Status Updated",
      description: `Marked as ${INVOICE_STATUS_LABEL[invoice.status]}`,
      time: new Date(new Date(invoice.createdAt).getTime() + 10 * 60_000).toISOString(),
      icon: CheckCircle2,
      color: "text-blue-600 bg-blue-50 ring-blue-200",
    });
  }

  if (invoice.paidAmount > 0) {
    events.push({
      id: idx++,
      title: "Payment Recorded",
      description: `${formatINR(invoice.paidAmount)} received`,
      time: new Date(new Date(invoice.createdAt).getTime() + 20 * 60_000).toISOString(),
      icon: CreditCard,
      color: "text-emerald-600 bg-emerald-50 ring-emerald-200",
    });
  }

  return events.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
}



/* ─── Page Component ─────────────────────────────────────────────────── */

export default function InvoiceDetailPage() {
  const params = useParams();
  const router = useRouter();
  const fromParam = useSearchParams().get("from");
  // Return to the page the user came from (only same-app paths); default is the invoice list.
  const backHref = fromParam && fromParam.startsWith("/") && !fromParam.startsWith("//") ? fromParam : "/invoice";
  const backLabel = backHref.startsWith("/accounts/receivables") ? "Back to Receivables" : "Back";
  const { invoices, invoiceRefunds, tickets, deleteInvoice, updateInvoice } = useStore();
  const { can } = usePermissions();
  const { accounts: cbAccounts, balanceOf: cbBalance } = useCashBank();
  // Per-action invoice capability gates (granular OR backward-compatible coarse).
  const canEditInvoice = allow(can, CAP.invoice.edit);
  const canViewLedger = allow(can, ["view_financial_reports", "manage_payments", "manage_invoices"]);
  const canDeleteInvoice = allow(can, CAP.invoice.delete);
  const canDuplicateInvoice = allow(can, CAP.invoice.duplicate);
  const canUpdatePayment = allow(can, CAP.invoice.updatePayment);
  const canPrintInvoice = allow(can, CAP.invoice.print);
  const canRefundInitiate = allow(can, CAP.invoice.refundInitiate);
  const [refundOpen, setRefundOpen] = useState(false);
  const { settings } = useStoreSettings();
  const invoiceId = params.id as string;

  const invoice = useMemo(() => invoices.find((i) => i.id === invoiceId), [invoices, invoiceId]);
  const statusHex = invoice ? settings.invoiceStatusColors[invoice.status] : undefined;
  // Derived refund state (never a stored field) — from the invoice's refund rows.
  const invoiceRefundRows = useMemo(
    () => (invoice ? invoiceRefunds.filter((r) => r.invoiceId === invoice.id) : []),
    [invoice, invoiceRefunds],
  );
  const refundStatusValue = useMemo(
    () => (invoice ? deriveRefundStatus(invoice, invoiceRefundRows) : "no_refund"),
    [invoice, invoiceRefundRows],
  );
  const refundedAmount = useMemo(() => priorRefundedAmount(invoiceRefundRows), [invoiceRefundRows]);
  const refundEligibleHere = useMemo(
    () => (invoice ? refundEligibility(invoice, invoiceRefundRows).eligible : false),
    [invoice, invoiceRefundRows],
  );

  // Accounting-journal projection — fire ONCE per newly-observed succeeded /
  // reversed refund (keyed by refund uuid in a seen-set), NOT inside the store
  // action and NOT on every realtime echo. The DB invoice_refunds row is the
  // authority; this journal is a demo projection, idempotent per refund_no.
  const ledger = useLedger();
  const journaledSucceeded = useRef<Set<string>>(new Set());
  const journaledReversed = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const r of invoiceRefundRows) {
      if (r.status === "succeeded" && !journaledSucceeded.current.has(r.id)) {
        journaledSucceeded.current.add(r.id);
        emitRefundSucceeded(r, ledger, r.processedByName || r.initiatedByName || "system");
      }
      if (r.status === "reversed" && !journaledReversed.current.has(r.id)) {
        journaledReversed.current.add(r.id);
        emitRefundReversed(r, ledger, r.reversedBy || r.initiatedByName || "system");
      }
    }
  }, [invoiceRefundRows, ledger]);
  const linkedTicket = useMemo(() => tickets.find((t) => t.id === invoice?.ticketId), [tickets, invoice]);
  const activity = useMemo(() => (invoice ? generateActivity(invoice, linkedTicket?.ticketNo ?? invoice.ticketId) : []), [invoice, linkedTicket]);
  const proforma = invoice ? isProforma(invoice) : false;
  const proformaStatus = invoice?.proformaStatus ?? (invoice?.convertedInvoiceId ? "converted" : "open");

  /* ─── Document lineage (Linked Records) ──────────────────────────────
     Estimate → Ticket → Proforma → Invoice, resolved from lineage fields.
     Display numbers come from canonical records (ticketNo for estimate/ticket;
     id for proforma/invoice) — never inferred from prefixes. */
  const lineageNodes: LineageNode[] = useMemo(() => {
    if (!invoice) return [];
    const nodes: LineageNode[] = [];
    const ticketLabel = (id?: string) => {
      if (!id) return undefined;
      const t = tickets.find((tk) => tk.id === id);
      return t?.ticketNo ?? id;
    };
    if (invoice.sourceEstimateId) {
      nodes.push({ kind: "estimate", label: ticketLabel(invoice.sourceEstimateId) ?? invoice.sourceEstimateId, href: `/tickets/${invoice.sourceEstimateId}` });
    }
    const ticketId = invoice.sourceTicketId ?? invoice.ticketId;
    if (ticketId && ticketId !== invoice.sourceEstimateId) {
      nodes.push({ kind: "ticket", label: ticketLabel(ticketId) ?? ticketId, href: `/tickets/${ticketId}` });
    }
    if (proforma) {
      nodes.push({ kind: "proforma", label: invoice.id, current: true });
      if (invoice.convertedInvoiceId) {
        nodes.push({ kind: "invoice", label: invoice.convertedInvoiceId, href: `/invoice/${invoice.convertedInvoiceId}` });
      }
    } else {
      if (invoice.sourceProformaId) {
        nodes.push({ kind: "proforma", label: invoice.sourceProformaId, href: `/invoice/${invoice.sourceProformaId}` });
      }
      nodes.push({ kind: "invoice", label: invoice.id, current: true });
    }
    // Reverse warranty lineage — a normal (non-proforma) invoice can have one
    // or more warranty claims raised against the devices it billed. Appended
    // as trailing branch node(s) so "was a warranty raised from this invoice?"
    // is answered without leaving the page (see Invoice.warrantyClaimIds).
    if (!proforma) {
      for (const claimId of invoice.warrantyClaimIds ?? []) {
        nodes.push({ kind: "warranty", label: ticketLabel(claimId) ?? claimId, href: `/tickets/${claimId}` });
      }
    }
    return nodes;
  }, [invoice, tickets, proforma]);

  const [showDelete, setShowDelete] = useState(false);
  const [showStatusDrawer, setShowStatusDrawer] = useState(false);
  const [showNotesDrawer, setShowNotesDrawer] = useState(false);
  const [showItemsDrawer, setShowItemsDrawer] = useState(false);
  const [statusDraft, setStatusDraft] = useState<InvoiceStatus>("draft");
  const [paidDraft, setPaidDraft] = useState("");
  const [paymentModeDraft, setPaymentModeDraft] = useState("");
  const [paymentAccountDraft, setPaymentAccountDraft] = useState("");
  const [paymentNoteDraft, setPaymentNoteDraft] = useState("");
  const [notesDraft, setNotesDraft] = useState("");
  const [termsDraft, setTermsDraft] = useState("");
  const [activeEditor, setActiveEditor] = useState<"customer" | "billing" | "tax" | null>(null);
  const [itemsDraft, setItemsDraft] = useState<{ id: string; name: string; qty: number; price: number }[]>([]);

  const handleDelete = useCallback(() => {
    if (invoice) {
      deleteInvoice(invoice.id);
      router.push("/invoice");
    }
  }, [invoice, deleteInvoice, router]);

  const openStatusDrawer = useCallback(() => {
    if (!invoice) return;
    setStatusDraft(invoice.status);
    setPaidDraft(String(invoice.paidAmount));
    setPaymentModeDraft(invoice.paymentMode || "");
    setPaymentAccountDraft("");
    setPaymentNoteDraft("");
    setShowStatusDrawer(true);
  }, [invoice]);

  const saveStatus = useCallback(() => {
    if (!invoice) return;
    let paid = Number(paidDraft) || 0;
    let finalStatus: InvoiceStatus = statusDraft;

    // If user explicitly chose "paid", ensure paidAmount = total
    if (statusDraft === "paid") {
      paid = invoice.total;
    }
    // If user didn't change status from what was loaded, auto-derive from payment
    else if (statusDraft === invoice.status) {
      if (paid >= invoice.total) finalStatus = "paid";
      else if (paid > 0 && paid < invoice.total) finalStatus = "partial";
      else if (invoice.dueDate && Date.now() > new Date(invoice.dueDate).getTime() && paid < invoice.total) finalStatus = "overdue";
    }
    // If user explicitly chose a different status, respect it

    const updates: Partial<Invoice> = { status: finalStatus, paidAmount: paid, paymentMode: paymentModeDraft || undefined };
    if (paymentNoteDraft.trim()) {
      updates.notes = [invoice.notes, `Payment Note: ${paymentNoteDraft.trim()}`].filter(Boolean).join("\n");
    }
    setNextPaymentAccount(paymentAccountDraft);
    updateInvoice(invoice.id, updates);
    setShowStatusDrawer(false);
  }, [invoice, statusDraft, paidDraft, paymentModeDraft, paymentAccountDraft, paymentNoteDraft, updateInvoice]);

  // ── Inline technician edit (per device) ──
  // Technician is internal attribution captured on the invoice; it is editable
  // here and never printed. Editing one device writes back the devices array.
  const [techEditId, setTechEditId] = useState<string | null>(null);
  const [techDraft, setTechDraft] = useState("");
  const startTechEdit = useCallback((devId: string, current: string) => {
    setTechEditId(devId);
    setTechDraft(current || "");
  }, []);
  const saveTechnician = useCallback(() => {
    if (!invoice || !invoice.devices || !techEditId) { setTechEditId(null); return; }
    const nextDevices = invoice.devices.map((d) =>
      d.id === techEditId ? { ...d, technician: techDraft.trim() } : d
    );
    updateInvoice(invoice.id, { devices: nextDevices });
    setTechEditId(null);
  }, [invoice, techEditId, techDraft, updateInvoice]);

  const [footerDraft, setFooterDraft] = useState("");

  const openNotesDrawer = useCallback(() => {
    if (!invoice) return;
    setNotesDraft(invoice.notes || "");
    setTermsDraft(invoice.terms || "");
    setFooterDraft(invoice.footer || "");
    setShowNotesDrawer(true);
  }, [invoice]);

  const saveNotes = useCallback(() => {
    if (!invoice) return;
    updateInvoice(invoice.id, { notes: notesDraft || undefined, terms: termsDraft || undefined, footer: footerDraft || undefined });
    setShowNotesDrawer(false);
  }, [invoice, notesDraft, termsDraft, footerDraft, updateInvoice]);

  const openItemsDrawer = useCallback(() => {
    if (!invoice) return;
    setItemsDraft(invoice.items.map((it) => ({ id: it.id, name: it.name, qty: it.qty, price: it.price })));
    setShowItemsDrawer(true);
  }, [invoice]);

  const saveItems = useCallback(() => {
    if (!invoice) return;
    const updatedItems = invoice.items.map((it) => {
      const draft = itemsDraft.find((d) => d.id === it.id);
      if (!draft) return it;
      const total = draft.qty * draft.price - it.discount;
      return { ...it, name: draft.name, qty: draft.qty, price: draft.price, total };
    });
    const subtotal = updatedItems.reduce((s, it) => s + it.total, 0);
    const taxable = subtotal - invoice.discount;
    const cgstRate = invoice.cgstRate ?? 9;
    const igstRate = invoice.igstRate ?? 9;
    const cgst = Math.round(taxable * (cgstRate / 100));
    const igst = Math.round(taxable * (igstRate / 100));
    const tax = cgst + igst;
    updateInvoice(invoice.id, { items: updatedItems, subtotal, cgst, igst, tax, total: taxable + tax });
    setShowItemsDrawer(false);
  }, [invoice, itemsDraft, updateInvoice]);

  if (!invoice) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <div className="grid h-16 w-16 place-items-center rounded-2xl bg-muted text-muted-foreground">
          <Receipt className="h-8 w-8" />
        </div>
        <h2 className="text-lg font-bold">Invoice Not Found</h2>
        <p className="text-sm text-muted-foreground">The invoice "{invoiceId}" does not exist or has been deleted.</p>
        <BackLink href="/invoice" label="Back to Invoices" />
      </div>
    );
  }

  const balanceDue = invoice.total - invoice.paidAmount;

  return (
    <div className="space-y-7 pb-10">
      {/* ─── Header ───────────────────────────────────────────────────── */}
      <DetailHero>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <BackLink href={backHref} label={backLabel} className="mt-1" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-display text-[26px] font-extrabold tracking-tight">{invoice.id}</h1>
                {proforma ? (
                  <>
                    {/* Single chip — the "Proforma Invoice" type chip. The
                        redundant status pill was removed (the chip + the
                        non-financial view already make the type clear). When the
                        proforma is converted we still surface that state. */}
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF1FD] px-2 py-0.5 text-[10px] font-semibold text-[#3347D6] ring-1 ring-inset ring-[#B3BFF6]/60">
                      Proforma Invoice
                    </span>
                    {proformaStatus === "converted" && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 ring-1 ring-inset ring-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        Converted to Invoice
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    {/* When money has actually been returned, the STATUS pill
                        ITSELF becomes a RED "Partially/Fully Refunded" pill
                        (never a separate pill). DERIVED from refund records; the
                        invoice's financial status is never mutated. */}
                    {isRefundedStatus(refundStatusValue) ? (
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${REFUND_PILL_RED_TONE}`}>
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {REFUND_STATUS_LABEL[refundStatusValue]}
                      </span>
                    ) : (
                      <>
                        <span
                          className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium", !statusHex && `ring-1 ring-inset ${INVOICE_STATUS_TONE[invoice.status]}`)}
                          style={statusHex ? invoiceStatusPillStyle(statusHex) : undefined}
                        >
                          <span className="h-1.5 w-1.5 rounded-full" style={statusHex ? { backgroundColor: statusHex } : undefined} />
                          {INVOICE_STATUS_LABEL[invoice.status]}
                        </span>
                        {/* A non-money refund signal (pending / failed / reversed)
                            still shows as its own distinct pill. */}
                        {refundStatusValue !== "no_refund" && (
                          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${REFUND_STATUS_TONE[refundStatusValue]}`}>
                            <RotateCcw className="h-3 w-3" />
                            {REFUND_STATUS_LABEL[refundStatusValue]}
                          </span>
                        )}
                      </>
                    )}
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-inset ring-border">
                      {invoice.serviceCategory === "accessories"
                        ? "Accessories Invoice"
                        : INVOICE_TYPE_LABEL[invoice.invoiceType]}
                    </span>
                  </>
                )}
                <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset ${
                  (invoice.serviceCategory || "service") === "accessories"
                    ? "bg-violet-50 text-violet-700 ring-violet-200"
                    : "bg-sky-50 text-sky-700 ring-sky-200"
                }`}>
                  {(invoice.serviceCategory || "service") === "accessories" ? "Accessories" : "Service"}
                </span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{invoice.customer}</span>
                {invoice.ticketId && <> &middot; Ticket {linkedTicket?.ticketNo ?? invoice.ticketId}</>}
                {" "}&middot; Created {getElapsedLabel(invoice.createdAt)}
              </p>
            </div>
          </div>

          {/* Header Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            {canViewLedger && !proforma && invoice.status !== "draft" && (
              <Button variant="outline" size="sm" className="rounded-full" title="This customer's ledger: invoices, receipts, refunds and balance"
                onClick={() => router.push(`/accounts/receivables/customer/${encodeURIComponent(customerKeyOf(invoice))}?from=${encodeURIComponent(`/invoice/${invoice.id}${fromParam ? `?from=${encodeURIComponent(fromParam)}` : ""}`)}`)}>
                <BookOpen className="h-3.5 w-3.5" /> Ledger
              </Button>
            )}
            {canEditInvoice && (
              <Button variant="outline" size="sm" className="rounded-full" onClick={() => router.push(`/invoice/create?edit=${invoice.id}`)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
            )}
            {canPrintInvoice && (
            <Dropdown
              align="right"
              width="w-52"
              trigger={({ toggle }) => (
                <Button variant="outline" size="sm" className="rounded-full" onClick={toggle}>
                  <Printer className="h-3.5 w-3.5" /> Print
                </Button>
              )}
            >
              {(close) => (
                <>
                  <MenuItem icon={FileDown} onClick={() => { router.push(`/print/invoice/${invoice.id}?format=a4`); close(); }}>A4 Print</MenuItem>
                  <MenuItem icon={Receipt} onClick={() => { router.push(`/print/invoice/${invoice.id}?format=thermal`); close(); }}>Thermal Print</MenuItem>
                </>
              )}
            </Dropdown>
            )}
            {(canPrintInvoice || canDuplicateInvoice || canDeleteInvoice) && (
            <Dropdown
              align="right"
              width="w-52"
              trigger={({ toggle }) => (
                <button onClick={toggle} className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground shadow-card transition hover:bg-[#EEF1FD] hover:text-[#4361EE]">
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              )}
            >
              {(close) => (
                <>
                  {canPrintInvoice && <MenuItem icon={FileDown} onClick={close}>Download PDF</MenuItem>}
                  {canPrintInvoice && <MenuItem icon={Mail} onClick={close}>Send to Customer</MenuItem>}
                  {canDuplicateInvoice && <MenuItem icon={Copy} onClick={close}>Duplicate</MenuItem>}
                  {canDeleteInvoice && <div className="my-1 border-t border-border" />}
                  {canDeleteInvoice && <MenuItem icon={Trash2} danger onClick={() => { setShowDelete(true); close(); }}>Delete Invoice</MenuItem>}
                </>
              )}
            </Dropdown>
            )}
          </div>
        </div>

        {/* Summary Cards */}
        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label="Customer" value={invoice.customer} icon={User} />
          <SummaryCard label="Phone" value={invoice.phone} icon={Phone} />
          <SummaryCard label={proforma ? "Grand Total" : "Total"} value={formatINR(invoice.total)} icon={CreditCard} />
          {/* Proforma is non-financial: replace Paid/Due Date with document type
              + proforma status instead of implying payment. */}
          {proforma ? (
            <SummaryCard label="Document" value="Proforma Invoice" icon={Receipt} />
          ) : (
            <SummaryCard label="Paid" value={formatINR(invoice.paidAmount)} icon={CheckCircle2} />
          )}
          {proforma ? (
            <SummaryCard label="Proforma Status" value={PROFORMA_STATUS_LABEL[proformaStatus]} icon={Tag} />
          ) : (
            <SummaryCard label="Due Date" value={fmtDateShort(invoice.dueDate)} icon={Calendar} />
          )}
          <SummaryCard label="Created" value={fmtDateShort(invoice.createdAt)} icon={Tag} />
          {/* Refund-aware money cards — shown only once a refund exists so the
              hero stays clean for the common no-refund case. */}
          {!proforma && refundedAmount > 0 && (
            <>
              <SummaryCard label="Refunded" value={formatINR(refundedAmount)} icon={RotateCcw} />
              <SummaryCard label="Net Received" value={formatINR(Math.max(0, (invoice.paidAmount ?? 0) - refundedAmount))} icon={CheckCircle2} />
            </>
          )}
        </div>
      </DetailHero>

      {/* ─── Main Content Grid ────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left Column — 2/3 width */}
        <div className="lg:col-span-2 space-y-6">
          {/* Linked Records / Document History — Estimate → Ticket → Proforma →
              Invoice. Only rendered when the record has any lineage. */}
          {lineageNodes.length > 1 && (
            <DetailSection title="Linked Records" icon={GitBranch} accent="blue">
              <DocumentLineage nodes={lineageNodes} />
              {proforma && invoice.convertedInvoiceId && (
                <p className="mt-3 text-[12px] text-muted-foreground">
                  Converted to Invoice{" "}
                  <button type="button" onClick={() => router.push(`/invoice/${invoice.convertedInvoiceId}`)} className="font-semibold text-[#4361EE] hover:underline">
                    {invoice.convertedInvoiceId}
                  </button>
                </p>
              )}
              {!proforma && invoice.sourceProformaId && (
                <p className="mt-3 text-[12px] text-muted-foreground">
                  Created from Proforma{" "}
                  <button type="button" onClick={() => router.push(`/invoice/${invoice.sourceProformaId}`)} className="font-semibold text-[#4361EE] hover:underline">
                    {invoice.sourceProformaId}
                  </button>
                </p>
              )}
            </DetailSection>
          )}

          {/* Customer Information */}
          <DetailSection
            accent="green"
            title="Customer Information"
            icon={User}
            action={
              <button onClick={() => router.push(`/invoice/create?edit=${invoice.id}&section=customer`)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline">
                <Pencil className="h-3 w-3" /> Edit
              </button>
            }
          >
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Name" value={invoice.customer} />
              <DetailField label="Phone" value={invoice.phone} />
              <DetailField label="Email" value={invoice.email || "—"} />
              <DetailField label="Company" value={invoice.company || "—"} />
            </div>
          </DetailSection>

          {/* Billing Details */}
          <DetailSection
            accent="emerald"
            title="Billing Details"
            icon={Tag}
            action={
              <button onClick={() => router.push(`/invoice/create?edit=${invoice.id}&section=billing`)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline">
                <Pencil className="h-3 w-3" /> Edit
              </button>
            }
          >
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-medium text-muted-foreground mb-1">Linked Ticket</p>
                {invoice.ticketId ? (
                  <button
                    type="button"
                    onClick={() => router.push(`/tickets/${invoice.ticketId}`)}
                    className="inline-flex items-center gap-1 text-sm font-medium text-[#4361EE] transition hover:underline"
                    title="View linked ticket"
                  >
                    <TicketIcon className="h-3.5 w-3.5" /> {linkedTicket?.ticketNo ?? invoice.ticketId}
                  </button>
                ) : (
                  <p className="text-sm font-medium text-foreground">—</p>
                )}
              </div>
              <DetailField label="Invoice Type" value={INVOICE_TYPE_LABEL[invoice.invoiceType]} />
              <DetailField label="Employee" value={invoice.employee || "—"} />
              <DetailField label="Created" value={fmtDate(invoice.createdAt)} />
              <DetailField label="Due Date" value={fmtDate(invoice.dueDate)} />
              <div>
                <p className="text-[11px] font-medium text-muted-foreground mb-1">Status</p>
                {isRefundedStatus(refundStatusValue) ? (
                  // Refunded → the Status is LOCKED and reads as a compact RED
                  // refunded pill (derived, read-only — can't be changed).
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset cursor-default ${REFUND_PILL_RED_TONE}`}>
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {REFUND_STATUS_LABEL[refundStatusValue]}
                  </span>
                ) : proforma ? (
                  // Proforma is non-financial — read-only lifecycle pill only.
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset", PROFORMA_STATUS_TONE[proformaStatus])}>
                    {PROFORMA_STATUS_LABEL[proformaStatus]}
                  </span>
                ) : (
                  <select
                    value={invoice.status}
                    onChange={(e) => updateInvoice(invoice.id, { status: e.target.value as InvoiceStatus })}
                    className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer appearance-none pr-6 bg-no-repeat bg-[length:12px] bg-[right_6px_center]", !statusHex && `ring-1 ring-inset ${INVOICE_STATUS_TONE[invoice.status]}`)}
                    style={{ ...(statusHex ? invoiceStatusPillStyle(statusHex) : {}), backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='currentColor'%3E%3Cpath fill-rule='evenodd' d='M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z' clip-rule='evenodd'/%3E%3C/svg%3E")` }}
                  >
                    <option value="draft">Draft</option>
                    <option value="sent">Sent</option>
                    <option value="paid">Paid</option>
                    <option value="partial">Partial</option>
                    <option value="overdue">Overdue</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                )}
              </div>
              {/* Repair Status — shares the ticket status system. Changing it keeps
                  the linked ticket in sync (handled by the store's updateInvoice). */}
              {invoice.ticketId && (
                <div className="sm:col-span-2">
                  <p className="text-[11px] font-medium text-muted-foreground mb-1">Repair Status</p>
                  <StatusPillSelect
                    value={invoice.repairStatus ?? "in_progress"}
                    onChange={(v: TicketStatus) => updateInvoice(invoice.id, { repairStatus: v })}
                  />
                  {linkedTicket && (
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      Synced with ticket {linkedTicket.ticketNo ?? linkedTicket.id}
                    </p>
                  )}
                </div>
              )}
            </div>
          </DetailSection>

          {/* Invoice Items / Devices */}
          <DetailSection
            accent="indigo"
            title={invoice.devices && invoice.devices.length > 0 ? `Devices & Parts (${invoice.devices.length})` : "Invoice Items"}
            icon={Receipt}
            action={
              <button onClick={() => router.push(`/invoice/create?edit=${invoice.id}&section=items`)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline">
                <Pencil className="h-3 w-3" /> Edit
              </button>
            }
          >
            {invoice.devices && invoice.devices.length > 0 ? (
              /* Multi-device view — per-device blocks */
              <div className="space-y-3">
                {invoice.devices.map((dev, idx) => {
                  const devLabel = [dev.brand, dev.model].filter(Boolean).join(" ") || `Device ${idx + 1}`;
                  return (
                    <div key={dev.id} className="rounded-xl border border-border overflow-hidden">
                      <div className="flex items-center justify-between bg-muted/40 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="grid h-6 w-6 place-items-center rounded-lg bg-[#4361EE] text-[10px] font-bold text-white">{idx + 1}</span>
                          <div>
                            <p className="text-sm font-semibold">{devLabel}</p>
                            {dev.imei && (
                              <p className="text-[10px] text-muted-foreground font-mono">
                                <span className="font-semibold not-italic">{identifierDisplayLabel(dev.imeiType, dev.imei)}:</span> {dev.imei}
                              </p>
                            )}
                          </div>
                        </div>
                        <span className="text-sm font-bold tabular-nums">{formatINR(dev.subtotal)}</span>
                      </div>
                      {/* Job meta row */}
                      <div className="px-4 py-2 border-b border-border bg-muted/20 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4 text-[11px]">
                        {dev.issue && <div><span className="text-muted-foreground">Issue:</span> <span className="font-medium">{dev.issue}</span></div>}
                        {dev.deviceColour && <div><span className="text-muted-foreground">Colour:</span> <span className="font-medium">{formatDeviceColour(dev.deviceColour)}</span></div>}
                        {/* Technician — internal attribution, inline-editable (not printed). */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-muted-foreground">Tech:</span>
                          {techEditId === dev.id ? (
                            <span className="inline-flex items-center gap-1">
                              <input
                                autoFocus
                                value={techDraft}
                                onChange={(e) => setTechDraft(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter") saveTechnician(); if (e.key === "Escape") setTechEditId(null); }}
                                placeholder="Technician"
                                className="h-6 w-28 rounded-md border border-[#4361EE]/40 bg-card px-1.5 text-[11px] focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
                              />
                              <button onClick={saveTechnician} className="grid h-5 w-5 place-items-center rounded text-emerald-600 hover:bg-emerald-50" aria-label="Save technician"><Check className="h-3 w-3" /></button>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <span className="font-medium">{dev.technician || "Unassigned"}</span>
                              {canEditInvoice && (
                                <button onClick={() => startTechEdit(dev.id, dev.technician)} className="grid h-5 w-5 place-items-center rounded text-[#4361EE] hover:bg-[#EEF1FD]" aria-label="Edit technician"><Pencil className="h-2.5 w-2.5" /></button>
                              )}
                            </span>
                          )}
                        </div>
                        {dev.jobType && <div><span className="text-muted-foreground">Type:</span> <span className="font-medium capitalize">{dev.jobType}</span></div>}
                        {dev.priority && dev.priority !== "normal" && <div><span className="text-muted-foreground">Priority:</span> <span className="font-medium capitalize">{dev.priority}</span></div>}
                      </div>
                      {/* Parts table */}
                      <table className="w-full text-sm">
                        <thead className="bg-[#EEF1FD]">
                          <tr className="text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                            <th className="px-4 py-1.5 text-left">Part / Service</th>
                            <th className="py-1.5 text-center w-14">Qty</th>
                            <th className="py-1.5 text-right w-20">Price</th>
                            <th className="py-1.5 text-right w-20 pr-4">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dev.parts.map((item) => (
                            <tr key={item.id} className="border-t border-border">
                              <td className="px-4 py-2">
                                <p className="font-medium">{item.name}</p>
                                {item.description && <p className="text-[10px] text-muted-foreground">{item.description}</p>}
                              </td>
                              <td className="py-2 text-center tabular-nums">{item.qty}</td>
                              <td className="py-2 text-right tabular-nums">{formatINR(item.price)}</td>
                              <td className="py-2 text-right tabular-nums font-medium pr-4">{formatINR(item.total)}</td>
                            </tr>
                          ))}
                          {dev.parts.length === 0 && (
                            <tr><td colSpan={4} className="px-4 py-4 text-center text-muted-foreground text-xs">No parts assigned</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Legacy flat items table */
              <div className="rounded-xl border border-border overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-[#EEF1FD]">
                    <tr className="text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                      <th className="px-4 py-2 text-left">Item</th>
                      <th className="py-2 text-center w-16">Qty</th>
                      <th className="py-2 text-right w-24">Price</th>
                      <th className="py-2 text-right w-24 pr-4">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.map((item) => (
                      <tr key={item.id} className="border-t border-border">
                        <td className="px-4 py-2.5">
                          <p className="font-medium">{item.name}</p>
                          {(item.description || item.sku) && (
                            <p className="text-[11px] text-muted-foreground">
                              {item.sku && <span className="font-mono">{item.sku}</span>}
                              {item.sku && item.description && " · "}
                              {item.description}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 text-center tabular-nums">{item.qty}</td>
                        <td className="py-2.5 text-right tabular-nums">{formatINR(item.price)}</td>
                        <td className="py-2.5 text-right tabular-nums font-medium pr-4">{formatINR(item.total)}</td>
                      </tr>
                    ))}
                    {invoice.items.length === 0 && (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">No line items</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </DetailSection>

          {/* Tax & Discounts */}
          <DetailSection
            accent="amber"
            title="Tax & Discounts"
            icon={CreditCard}
            action={
              <button onClick={() => router.push(`/invoice/create?edit=${invoice.id}&section=tax`)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline">
                <Pencil className="h-3 w-3" /> Edit
              </button>
            }
          >
            <div className="rounded-xl border border-border bg-gradient-to-b from-[#EEF1FD]/40 to-white p-5">
              <div className="space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="tabular-nums font-medium">{formatINR(invoice.subtotal)}</span></div>
                {invoice.discount > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Discount</span><span className="tabular-nums text-emerald-600">-{formatINR(invoice.discount)}</span></div>}
                {invoice.cgst && invoice.cgst > 0 ? (
                  <>
                    <div className="flex justify-between"><span className="text-muted-foreground">CGST ({invoice.cgstRate || 9}%)</span><span className="tabular-nums">{formatINR(invoice.cgst)}</span></div>
                    {invoice.igst !== undefined && invoice.igst > 0 && <div className="flex justify-between"><span className="text-muted-foreground">IGST ({invoice.igstRate || 9}%)</span><span className="tabular-nums">{formatINR(invoice.igst)}</span></div>}
                  </>
                ) : invoice.tax > 0 ? (
                  <div className="flex justify-between"><span className="text-muted-foreground">Tax (GST)</span><span className="tabular-nums">{formatINR(invoice.tax)}</span></div>
                ) : null}
                <div className="flex justify-between border-t border-border pt-2 text-base font-bold"><span>Total</span><span className="tabular-nums text-[#4361EE]">{formatINR(invoice.total)}</span></div>
              </div>
            </div>
          </DetailSection>

          {/* Payment Information */}
          <DetailSection
            accent="emerald"
            title="Payment Information"
            icon={CheckCircle2}
            action={
              canUpdatePayment ? (
              <button onClick={openStatusDrawer} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline">
                <Pencil className="h-3 w-3" /> Update
              </button>
              ) : undefined
            }
          >
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Total Amount" value={formatINR(invoice.total)} />
              <DetailField label="Paid Amount" value={formatINR(invoice.paidAmount)} />
              <DetailField label="Balance Due" value={formatINR(Math.max(balanceDue, 0))} highlight={balanceDue > 0} />
              <div>
                <p className="text-[11px] font-medium text-muted-foreground mb-1">Payment Status</p>
                {isRefundedStatus(refundStatusValue) ? (
                  // Refunded → status is LOCKED (compact read-only red pill).
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset cursor-default ${REFUND_PILL_RED_TONE}`}>
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {REFUND_STATUS_LABEL[refundStatusValue]}
                  </span>
                ) : (
                <select
                  value={invoice.status}
                  onChange={(e) => updateInvoice(invoice.id, { status: e.target.value as InvoiceStatus })}
                  className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer appearance-none pr-6 bg-no-repeat bg-[length:12px] bg-[right_6px_center]", !statusHex && `ring-1 ring-inset ${INVOICE_STATUS_TONE[invoice.status]}`)}
                  style={{ ...(statusHex ? invoiceStatusPillStyle(statusHex) : {}), backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='currentColor'%3E%3Cpath fill-rule='evenodd' d='M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z' clip-rule='evenodd'/%3E%3C/svg%3E")` }}
                >
                  <option value="draft">Draft</option>
                  <option value="sent">Sent</option>
                  <option value="paid">Paid</option>
                  <option value="partial">Partial</option>
                  <option value="overdue">Overdue</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                )}
              </div>
            </div>
          </DetailSection>

          {/* Terms & Footer */}
          <DetailSection
            accent="neutral"
            title="Terms & Footer"
            icon={StickyNote}
            action={
              <button onClick={() => router.push(`/invoice/create?edit=${invoice.id}&section=terms`)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline">
                <Pencil className="h-3 w-3" /> Edit
              </button>
            }
          >
            {invoice.notes || invoice.terms ? (
              <div className="space-y-3">
                {invoice.notes && (
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground mb-1">Notes</p>
                    <p className="text-sm text-foreground whitespace-pre-line">{invoice.notes}</p>
                  </div>
                )}
                {invoice.terms && (
                  <div>
                    <p className="text-[11px] font-medium text-muted-foreground mb-1">Terms & Conditions</p>
                    <p className="text-sm text-muted-foreground whitespace-pre-line">{invoice.terms}</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border bg-muted/20 p-4">
                <p className="text-sm text-muted-foreground italic">No notes or terms added yet.</p>
              </div>
            )}
            {invoice.footer && (
              <p className="mt-4 text-center text-xs font-semibold text-muted-foreground tracking-wide border-t border-border/70 pt-3">{invoice.footer}</p>
            )}
          </DetailSection>

          {/* Internal Profitability Breakdown — gated to CAP.sensitive.viewProfit
              (the panel self-gates via <Can>). Never printed; cost columns are
              further gated to CAP.sensitive.viewCost (masked otherwise). */}
          <ProfitabilityBreakdown invoice={invoice} />

          {/* Related Ticket */}
          {invoice.ticketId && (
            <DetailSection title="Related Ticket" icon={TicketIcon} accent="blue">
              {linkedTicket ? (
                <Link
                  href={`/tickets/${linkedTicket.id}`}
                  className="flex items-center gap-3 rounded-xl border border-border p-4 transition hover:border-[#4361EE]/40 hover:bg-[#EEF1FD]/30"
                >
                  <span className="grid h-10 w-10 place-items-center rounded-lg bg-indigo-100 text-[#4361EE]">
                    <TicketIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{linkedTicket.ticketNo ?? linkedTicket.id} &middot; {linkedTicket.model}</p>
                    <p className="text-[11px] text-muted-foreground">{linkedTicket.issue}</p>
                  </div>
                  <ArrowLeft className="h-4 w-4 rotate-180 text-muted-foreground" />
                </Link>
              ) : (
                <p className="text-sm text-muted-foreground">Linked ticket {invoice.ticketId} (not found)</p>
              )}
            </DetailSection>
          )}

          {/* Refunds & Returns — the DB refund ledger + physical returns for
              this invoice (empty state is a compact dashed card). */}
          {!proforma && <RefundsReturnsSection invoice={invoice} />}
        </div>

        {/* Right Column — pinned rail. Its internal scroll is DRIVEN by the
            page scroll (PinnedRail): left column at top → rail at top, left
            column at bottom → rail at bottom, proportional in between, so both
            reach their ends together. It has no independent scrollbar. */}
        <PinnedRail>
          {/* CRM Contact identity — the SAME person's CRM record + originating
              lead, resolved from the invoice's contactId. Renders nothing when
              there's no CRM contact behind this invoice. */}
          <CrmContactIdentity contactId={(invoice as any).contactId} />

          {/* Quick Actions */}
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-4">Quick Actions</h3>
            <div className="space-y-2">
              {canEditInvoice && (
              <button
                onClick={() => router.push(`/invoice/create?edit=${invoice.id}`)}
                className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:border-[#B3BFF6]/50 hover:bg-[#EEF1FD]/40"
              >
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-100 text-emerald-700">
                  <Pencil className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold">Edit Invoice</p>
                  <p className="text-[11px] text-muted-foreground">Modify full invoice details</p>
                </div>
              </button>
              )}
              {/* Process Refund — only an eligible invoice + the initiate key. */}
              {refundEligibleHere && canRefundInitiate && (
              <button
                onClick={() => setRefundOpen(true)}
                className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:border-[#B3BFF6]/50 hover:bg-[#EEF1FD]/40"
              >
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-amber-100 text-amber-700">
                  <RotateCcw className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold">Process Refund</p>
                  <p className="text-[11px] text-muted-foreground">Refund money &amp; record returns</p>
                </div>
              </button>
              )}
              {canUpdatePayment && (
              <button
                onClick={openStatusDrawer}
                className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:border-[#B3BFF6]/50 hover:bg-[#EEF1FD]/40"
              >
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-indigo-100 text-[#4361EE]">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold">Update Payment</p>
                  <p className="text-[11px] text-muted-foreground">Change status or record payment</p>
                </div>
              </button>
              )}
              {canPrintInvoice && (
              <button
                onClick={() => router.push(`/print/invoice/${invoice.id}?format=a4`)}
                className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:border-[#B3BFF6]/50 hover:bg-[#EEF1FD]/40"
              >
                <span className="grid h-9 w-9 place-items-center rounded-lg bg-zinc-100 text-zinc-600">
                  <Printer className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold">Print Invoice</p>
                  <p className="text-[11px] text-muted-foreground">A4 / Thermal formats</p>
                </div>
              </button>
              )}

              {/* Repair Status — shares the ticket status system. Changing it keeps
                  the linked ticket in sync (handled by the store's updateInvoice). */}
              {invoice.ticketId && (
                <div className="rounded-xl border border-border px-4 py-3">
                  <div className="mb-2 flex items-baseline gap-2">
                    <p className="text-[11px] font-medium text-muted-foreground">Repair Status</p>
                    {linkedTicket && (
                      <p className="text-[10px] text-muted-foreground">
        —&nbsp; Synced with ticket {linkedTicket.ticketNo ?? linkedTicket.id}
                      </p>
                    )}
                  </div>
                  <StatusPillSelect
                    value={invoice.repairStatus ?? "in_progress"}
                    onChange={(v: TicketStatus) => updateInvoice(invoice.id, { repairStatus: v })}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Activity History */}
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-5">Activity History</h3>
            <div className="space-y-0">
              {activity.map((event, idx) => {
                const Icon = event.icon;
                const isLast = idx === activity.length - 1;
                return (
                  <div key={event.id} className="flex gap-3.5">
                    <div className="relative flex flex-col items-center">
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ring-1 ring-inset ${event.color}`}>
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      {!isLast && <div className="mt-1 w-px flex-1 bg-border" />}
                    </div>
                    <div className={cn("min-w-0 flex-1", !isLast && "pb-5")}>
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold leading-tight">{event.title}</p>
                        <p className="shrink-0 text-[10px] font-medium text-muted-foreground/70">{getElapsedLabel(event.time)}</p>
                      </div>
                      <p className="text-[12px] text-muted-foreground mt-0.5 leading-relaxed">{event.description}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </PinnedRail>
      </div>

      {/* ─── Payment / Status Drawer ──────────────────────────────────── */}
      <Drawer
        open={showStatusDrawer}
        onClose={() => setShowStatusDrawer(false)}
        title="Update Payment"
        subtitle={`Invoice ${invoice.id}`}
        icon={CreditCard}
        width="max-w-sm"
        footer={
          <div className="flex justify-start gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowStatusDrawer(false)}>Cancel</Button>
            <Button size="sm" onClick={saveStatus}><Check className="h-3.5 w-3.5" /> Save Payment</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Paid Amount (₹)</label>
            <input
              type="number"
              value={paidDraft}
              onChange={(e) => setPaidDraft(e.target.value)}
              className="flex h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm transition-all duration-150 hover:border-[#4361EE]/40 focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15 focus:outline-none"
            />
            {/* Quick amount buttons */}
            <div className="flex gap-1.5 mt-1.5">
              <button type="button" onClick={() => setPaidDraft(String(invoice.total))} className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-[#EEF1FD] hover:text-[#4361EE] transition">Full ({formatINR(invoice.total)})</button>
              <button type="button" onClick={() => setPaidDraft(String(Math.round(invoice.total / 2)))} className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-[#EEF1FD] hover:text-[#4361EE] transition">50%</button>
              <button type="button" onClick={() => setPaidDraft(String(invoice.paidAmount))} className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-[#EEF1FD] hover:text-[#4361EE] transition">Keep Current</button>
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Payment Mode</label>
            <Select
              value={paymentModeDraft}
              onChange={(e: any) => setPaymentModeDraft(e.target.value)}
              options={[
                { label: "Select mode…", value: "" },
                ...settings.invoicePaymentModes.map((m) => ({ label: paymentModeLabel(m), value: m })),
              ]}
            />
          </div>
          {Number(paidDraft) > invoice.paidAmount && (
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">Received in account<InfoHint>Pick the bank account or cash box this payment went into so Cash &amp; Bank stays true. Leave on Automatic: cash goes to Cash in hand, anything else shows as Unlinked until you move it.</InfoHint></label>
              <Select
                value={paymentAccountDraft}
                onChange={(e: any) => setPaymentAccountDraft(e.target.value)}
                options={[{ label: "Automatic", value: "" }, ...cbAccounts.filter((a) => a.active).map((a) => ({ label: `${a.name}  ·  ${formatINR(cbBalance(a.id))}`, value: a.id }))]}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Status</label>
            <Select
              value={statusDraft}
              onChange={(e: any) => setStatusDraft(e.target.value)}
              options={[
                { label: "Draft", value: "draft" }, { label: "Sent", value: "sent" }, { label: "Paid", value: "paid" },
                { label: "Partial", value: "partial" }, { label: "Overdue", value: "overdue" }, { label: "Cancelled", value: "cancelled" },
              ]}
            />
            <p className="text-[10px] text-muted-foreground">Status auto-adjusts based on payment amount.</p>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Internal Note (optional)</label>
            <input
              type="text"
              value={paymentNoteDraft}
              onChange={(e) => setPaymentNoteDraft(e.target.value)}
              placeholder="e.g. UPI ref #12345"
              className="flex h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm transition-all duration-150 hover:border-[#4361EE]/40 focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15 focus:outline-none"
            />
          </div>
          <div className="rounded-xl border border-border bg-muted/30 p-3 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Invoice Total</span><span className="font-medium tabular-nums">{formatINR(invoice.total)}</span></div>
            <div className="flex justify-between mt-1"><span className="text-muted-foreground">Previously Paid</span><span className="font-medium tabular-nums">{formatINR(invoice.paidAmount)}</span></div>
            <div className="flex justify-between mt-1 border-t border-border pt-1"><span className="text-muted-foreground font-medium">Balance After</span><span className="font-bold tabular-nums">{formatINR(Math.max(invoice.total - (Number(paidDraft) || 0), 0))}</span></div>
          </div>
        </div>
      </Drawer>

      {/* ─── Notes & Terms Drawer ─────────────────────────────────────── */}
      <Drawer
        open={showNotesDrawer}
        onClose={() => setShowNotesDrawer(false)}
        title="Terms & Notes"
        subtitle={`Invoice ${invoice.id}`}
        icon={StickyNote}
        width="max-w-md"
        footer={
          <div className="flex justify-start gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowNotesDrawer(false)}>Cancel</Button>
            <Button size="sm" onClick={saveNotes}><Check className="h-3.5 w-3.5" /> Save</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Notes (visible to customer)</label>
            <Textarea value={notesDraft} onChange={(e: any) => setNotesDraft(e.target.value)} rows={3} placeholder="Any additional notes…" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Terms & Conditions</label>
            <Textarea value={termsDraft} onChange={(e: any) => setTermsDraft(e.target.value)} rows={4} placeholder="Warranty terms, conditions…" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Footer</label>
            <Textarea value={footerDraft} onChange={(e: any) => setFooterDraft(e.target.value)} rows={2} placeholder="THANK YOU FOR CHOOSING…" />
          </div>
        </div>
      </Drawer>

      {/* ─── Customer / Billing / Tax Quick-Edit Drawers ───────────────── */}
      <QuickEditDrawer
        open={activeEditor === "customer"}
        onClose={() => setActiveEditor(null)}
        title="Edit Customer Information"
        subtitle={`Invoice ${invoice.id}`}
        icon={User}
        width="max-w-md"
        initialValues={{ customer: invoice.customer, phone: invoice.phone, email: invoice.email || "", company: invoice.company || "" }}
        fields={[
          { key: "customer", label: "Customer Name", type: "text", required: true },
          { key: "phone", label: "Phone Number", type: "text", required: true },
          { key: "email", label: "Email Address", type: "text" },
          { key: "company", label: "Company / Organization", type: "text" },
        ]}
        onSave={(v) => {
          updateInvoice(invoice.id, { customer: v.customer, phone: v.phone, email: v.email || undefined, company: v.company || undefined });
          setActiveEditor(null);
        }}
      />

      <QuickEditDrawer
        open={activeEditor === "billing"}
        onClose={() => setActiveEditor(null)}
        title="Edit Billing Details"
        subtitle={`Invoice ${invoice.id}`}
        icon={Tag}
        width="max-w-md"
        initialValues={{
          employee: invoice.employee || "",
          dueDate: invoice.dueDate?.slice(0, 10) || "",
          invoiceType: invoice.invoiceType,
          status: invoice.status,
        }}
        fields={[
          { key: "invoiceType", label: "Invoice Type", type: "select", options: [
            { label: "Retail Invoice", value: "retail" }, { label: "Business Invoice", value: "business" },
          ]},
          { key: "employee", label: "Employee", type: "text" },
          { key: "dueDate", label: "Due Date", type: "text", placeholder: "YYYY-MM-DD" },
          { key: "status", label: "Status", type: "select", options: [
            { label: "Draft", value: "draft" }, { label: "Sent", value: "sent" }, { label: "Paid", value: "paid" },
            { label: "Partial", value: "partial" }, { label: "Overdue", value: "overdue" }, { label: "Cancelled", value: "cancelled" },
          ]},
        ]}
        onSave={(v) => {
          updateInvoice(invoice.id, {
            invoiceType: v.invoiceType as any,
            employee: v.employee || undefined,
            dueDate: v.dueDate ? new Date(v.dueDate).toISOString() : invoice.dueDate,
            status: v.status as any,
          });
          setActiveEditor(null);
        }}
      />

      <QuickEditDrawer
        open={activeEditor === "tax"}
        onClose={() => setActiveEditor(null)}
        title="Edit Tax & Discounts"
        subtitle={`Invoice ${invoice.id}`}
        icon={CreditCard}
        width="max-w-sm"
        initialValues={{ subtotal: String(invoice.subtotal), discount: String(invoice.discount), cgst: String(invoice.cgst || 0), igst: String(invoice.igst || 0) }}
        fields={[
          { key: "subtotal", label: "Subtotal (₹)", type: "number" },
          { key: "discount", label: "Discount (₹)", type: "number" },
          { key: "cgst", label: "CGST (₹)", type: "number" },
          { key: "igst", label: "IGST (₹)", type: "number" },
        ]}
        onSave={(v) => {
          const subtotal = Number(v.subtotal) || 0;
          const discount = Number(v.discount) || 0;
          const cgst = Number(v.cgst) || 0;
          const igst = Number(v.igst) || 0;
          const tax = cgst + igst;
          updateInvoice(invoice.id, { subtotal, discount, cgst, igst, tax, total: subtotal - discount + tax });
          setActiveEditor(null);
        }}
      />

      {/* ─── Invoice Items Drawer ───────────────────────────────────────── */}
      <Drawer
        open={showItemsDrawer}
        onClose={() => setShowItemsDrawer(false)}
        title="Edit Invoice Items"
        subtitle={`Invoice ${invoice.id}`}
        icon={Receipt}
        width="max-w-lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowItemsDrawer(false)}>Cancel</Button>
            <Button size="sm" onClick={saveItems}><Check className="h-3.5 w-3.5" /> Save</Button>
          </div>
        }
      >
        <div className="space-y-3">
          {itemsDraft.map((item, idx) => (
            <div key={item.id} className="rounded-xl border border-border p-3 space-y-2">
              <input
                value={item.name}
                onChange={(e) => setItemsDraft((prev) => prev.map((it, i) => i === idx ? { ...it, name: e.target.value } : it))}
                className="flex h-9 w-full rounded-lg border border-border bg-card px-3 text-sm focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
                placeholder="Item name"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-muted-foreground">Qty</label>
                  <NumericInput value={item.qty} min={1} onChange={(v) => setItemsDraft((prev) => prev.map((it, i) => i === idx ? { ...it, qty: v } : it))} />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground">Price (₹)</label>
                  <NumericInput value={item.price} onChange={(v) => setItemsDraft((prev) => prev.map((it, i) => i === idx ? { ...it, price: v } : it))} />
                </div>
              </div>
            </div>
          ))}
          {itemsDraft.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">No line items to edit.</p>
          )}
        </div>
      </Drawer>

      {/* ─── Delete Confirmation ──────────────────────────────────────── */}
      <ConfirmDialog
        open={showDelete}
        onClose={() => setShowDelete(false)}
        onConfirm={handleDelete}
        title={`Delete invoice ${invoice.id}?`}
        description="This action cannot be undone. The invoice and all associated data will be permanently removed."
        confirmLabel="Delete Invoice"
        cancelLabel="Cancel"
        danger
      />

      {/* Refund workflow (opened from Quick Actions). */}
      <RefundFlow invoice={refundOpen ? invoice : null} open={refundOpen} onClose={() => setRefundOpen(false)} />
    </div>
  );
}

/* ─── Sub-Components ─────────────────────────────────────────────────── */

function SummaryCard({ label, value, icon: Icon }: { label: string; value: string; icon: any }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-sm transition hover:border-[#4361EE]/30">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]">
          <Icon className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">{label}</p>
          <p className="text-sm font-semibold truncate">{value}</p>
        </div>
      </div>
    </div>
  );
}

/* View Invoice sections reuse the SHARED premium detail-page look (border +
   soft 3D shadow + left colour-accent strip + scroll-reveal) via the
   `common/detail-page` DetailSection, keeping View Lead / Ticket / Invoice
   uniform. `accent` defaults to blue; callers may pass a semantic accent. */
function DetailSection({ title, icon: Icon, children, action, id, accent = "blue" }: { title: string; icon: any; children: React.ReactNode; action?: React.ReactNode; id?: string; accent?: Accent }) {
  return (
    <SharedDetailSection title={title} icon={Icon} action={action} id={id} accent={accent}>
      {children}
    </SharedDetailSection>
  );
}

function DetailField({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <p className="text-[11px] font-medium text-muted-foreground mb-0.5">{label}</p>
      <p className={cn("text-sm", highlight ? "font-bold text-rose-600" : "font-medium text-foreground")}>{value}</p>
    </div>
  );
}
