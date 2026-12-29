"use client";
import { AddDeviceButton, EditingFlash } from "@/components/common/device-cards";
import { IssueSelector } from "@/components/common/issue-selector";
import { RSelect } from "@/components/ui/rselect";
import { AddCategoryDialog } from "@/components/wizard/category-wheel";
import { useTicketFieldOptions } from "@/lib/ticket-field-options";
import { genInvoiceId } from "@/lib/invoice-id";

import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, Suspense } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight, ArrowLeft, Check, Plus, Trash2, Save,
  ShoppingCart, Printer, ZoomIn, ZoomOut, User, FileText, Package, IndianRupee, StickyNote, ClipboardCheck, Sparkles, X, Search, Link2, PackageSearch, Wrench, Info,
  Mail, Phone, Building2, ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea, Select, NumericInput } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CreationSuccess } from "@/components/ui/creation-success";
import { CompletionScreen } from "@/components/completion/completion-screen";
import { useStore } from "@/lib/store";
import { useStoreSettings } from "@/lib/store-settings";
import { useCashBank } from "@/lib/cash-bank-context";
import { setNextPaymentAccount } from "@/lib/cash-bank-store";
import { buildInvoicePrintData, type PrintDocumentData } from "@/lib/print-utils";
import { A4Template } from "@/components/print/a4-template";
import { toast } from "@/components/ui/toaster";
import { cn, formatINR } from "@/lib/utils";
import type { Invoice, InvoiceLineItem, InvoiceStatus, InvoiceType, InvoiceDeviceRecord, TicketStatus, DocumentType } from "@/lib/mock-data";
import { loadDeviceCategories, getCachedCategories } from "@/lib/device-categories";
import { detectIdentifier, sanitizeIdentifierInput, resolveIdentifierType, identifierDisplayLabel, IDENTIFIER_PLACEHOLDER } from "@/lib/identifier-detection";
import { StatusPillSelect } from "@/components/ui/status-pill-select";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { DeviceBrandModelSelector } from "@/components/common/device-brand-model-selector";
import type { InventoryItem } from "@/lib/inventory-data";
import { InventorySearchBox } from "@/components/inventory/inventory-search-box";
import { PriceTag } from "@/components/inventory/price-tag";
import { findBelowMinimum, unitPriceFor } from "@/lib/inventory-pricing";
import { useCustomerGroupIds } from "@/lib/use-customer-groups";
import { AddInventoryModal } from "@/components/inventory/add-inventory-modal";
import { resolvePartUnitCost, type StockLayerLike } from "@/lib/inventory-costing";
import { Can } from "@/components/common/can";
import { searchCustomerCandidates, resolvePromotionOrigin, type CustomerCandidate } from "@/lib/customer-candidates";
import { findOrCreateCustomer } from "@/lib/customer-service";
import { useLeads } from "@/lib/leads-context";
import { isFinalizedInvoice } from "@/lib/leads-data";
import { CustomerLifecycleBadge, customerLifecycle } from "@/components/common/customer-classification";
import { usePermissions } from "@/lib/permissions-context";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { CAP, allow } from "@/lib/capabilities";
import { BackPill } from "@/components/common/back-pill";
import { NoPermission } from "@/components/common/no-permission";
import { InfoHint } from "@/components/ui/info-hint";

/* ─── Step Definitions ───────────────────────────────────────────────── */

const STEPS = [
  { id: 1, label: "Customer", icon: User },
  { id: 2, label: "Job Details", icon: Package },
  { id: 3, label: "Inventory & Pricing", icon: IndianRupee },
  { id: 4, label: "Complete", icon: Sparkles },
];

/** View Invoice section → wizard step + anchor id it lives in. */
const SECTION_STEP: Record<string, number> = { customer: 1, billing: 2, items: 2, tax: 3, terms: 3 };

/** The text printed in the invoice's Notes box: whatever was written in each device's
 *  Notes (Device & Job). One device prints its note as written; several devices print
 *  one line per device. Nothing written means nothing printed (older invoices keep
 *  their saved note). Terms, warranty, footer and slogan always come from Settings → Printing. */
function invoicePrintedNotes(form: InvoiceFormData): string {
  const withNotes = form.devices
    .map((d, i) => ({ label: [d.brand, d.model].filter(Boolean).join(" ") || `Device ${i + 1}`, note: (d.notes || "").trim() }))
    .filter((x) => x.note);
  if (withNotes.length === 0) return (form.notes.notes || "").trim();
  if (form.devices.length === 1) return withNotes[0].note;
  return withNotes.map((x) => `${x.label}: ${x.note}`).join("\n");
}
/* ─── Form Data Type ─────────────────────────────────────────────────── */

/** A device entry within the invoice form */
type InvoiceFormDevice = {
  id: string;
  /** The originating Ticket DeviceRecord.id (when pushed from a ticket). This
   *  is the durable link that keeps selective / partial invoicing traceable and
   *  lets the per-device Repair Status control update the real ticket device. */
  ticketDeviceId?: string;
  /** The device's current repair status (carried from the ticket device) so the
   *  device-grouped Pricing step can show + change it. Uses the ticket status
   *  vocabulary. */
  repairStatus?: TicketStatus;
  category: string;
  brand: string;
  model: string;
  /** Durable Category → Brand → Model relationship ids (inherited from the
   *  ticket device when pushed to invoice; not re-inferred from text). */
  brandId?: string;
  modelId?: string;
  imei: string;
  imeiType: string;
  issue: string;
  description: string;
  jobType: string;
  priority: string;
  warranty: string;
  warrantyValue: string;
  warrantyUnit: string;
  /** Device colour carried over from the linked ticket device / persisted invoice. */
  deviceColour: string;
  technician: string;
  /** Commercial estimate value (₹) for this device. Sourced from the linked
   *  ticket's estimate when invoicing from a ticket. A REFERENCE value the
   *  invoicer can edit — never a Parts & Services inventory line. It is billed
   *  ONLY when `includeEstimate` is on (chosen on the Pricing step). Held as a
   *  string for the input, persisted as a number. */
  estimateValue: string;
  /** Whether the Estimate Value is INCLUDED in the billed total. Chosen on the
   *  Pricing step ("Add estimate"). Defaults on when the device carried a
   *  ticket estimate, off otherwise. */
  includeEstimate?: boolean;
  /** Agreed repair/labour charge (₹) for this device. NOTE: this is no longer
   *  entered in the Products step (removed — the Products step is Device + Job +
   *  Inventory only). The field is retained for backward compatibility with
   *  persisted invoices and the pricing/totals math; when set (e.g. legacy
   *  data) it still participates in pricing. New invoices leave it empty. */
  repairCost: string;
  notes: string;
  parts: InvoiceLineItem[];
};

type InvoiceFormData = {
  customer: { name: string; phone: string; altPhone: string; email: string; company: string; gstNumber: string; customerId?: string };
  details: { createdAt: string; dueDate: string; employee: string; ticketId: string; ticketNo: string; ticketLocked: boolean; status: InvoiceStatus; repairStatus: TicketStatus; invoiceType: InvoiceType; serviceCategory: "service" | "accessories"; documentType: DocumentType; sourceEstimateId?: string; sourceTicketId?: string; sourceProformaId?: string };
  /** Flat items — used when no devices are present (legacy mode) */
  items: InvoiceLineItem[];
  /** Multi-device entries */
  devices: InvoiceFormDevice[];
  /** Index of the active device being edited */
  activeDeviceIndex: number;
  pricing: { discount: number; gstRate: number; paymentMode: string; /** Cash & Bank: the account the payment is received into ('' = automatic). */ accountId?: string };
  notes: { notes: string; terms: string; slogan: string; footer: string };
};

function createFormDevice(overrides?: Partial<InvoiceFormDevice>): InvoiceFormDevice {
  return {
    id: `ifd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ticketDeviceId: undefined,
    repairStatus: undefined,
    category: "",
    brand: "",
    model: "",
    brandId: undefined,
    modelId: undefined,
    imei: "",
    imeiType: "imei1",
    issue: "",
    description: "",
    jobType: "service",
    priority: "normal",
    warranty: "",
    warrantyValue: "",
    warrantyUnit: "",
    deviceColour: "",
    technician: "",
    estimateValue: "",
    includeEstimate: false,
    repairCost: "",
    notes: "",
    parts: [],
    ...overrides,
  };
}

const DEFAULT_FORM: InvoiceFormData = {
  customer: { name: "", phone: "", altPhone: "", email: "", company: "", gstNumber: "" },
  details: { createdAt: "", dueDate: "", employee: "", ticketId: "", ticketNo: "", ticketLocked: false, status: "draft", repairStatus: "repaired_collected", invoiceType: "retail", serviceCategory: "service", documentType: "invoice" },
  items: [],
  devices: [createFormDevice()],
  activeDeviceIndex: 0,
  pricing: { discount: 0, gstRate: 0, paymentMode: "" },
  notes: { notes: "", terms: "Limited Warranty\nWe stand behind our repair services.\nYour repaired device is covered by a service warranty.", slogan: "", footer: "THANK YOU FOR CHOOSING FIX IND" },
};

/** Mandatory-field check run before an invoice / proforma is created or saved.
 *  Returns every problem (in step order) so the user sees what is missing. */
type InvoiceIssue = { step: 1 | 2 | 3; message: string; deviceIndex?: number };
function validateInvoiceForm(form: InvoiceFormData): InvoiceIssue[] {
  const issues: InvoiceIssue[] = [];
  const c = form.customer;
  if (!c.name.trim()) issues.push({ step: 1, message: "Customer name is required." });
  const digits = c.phone.replace(/\D/g, "");
  if (!digits) issues.push({ step: 1, message: "Contact number is required." });
  else if (digits.length < 10) issues.push({ step: 1, message: "Enter a valid 10-digit contact number." });
  if (form.details.invoiceType === "business") {
    if (!c.company.trim()) issues.push({ step: 1, message: "Company / Organization is required for a business invoice." });
    if (!c.gstNumber.trim()) issues.push({ step: 1, message: "GST number is required for a business invoice." });
    else if (c.gstNumber.trim().length !== 15) issues.push({ step: 1, message: "GST number must be 15 characters." });
  }
  form.devices.forEach((dev, i) => {
    if (dev.warrantyValue.trim() === "" || !dev.warrantyUnit) {
      issues.push({ step: 2, deviceIndex: i, message: form.devices.length > 1 ? `Warranty is required for device ${i + 1}.` : "Warranty is required." });
    }
  });
  const hasLines = form.items.length > 0 || form.devices.some((d) => d.parts.length > 0 || (d.includeEstimate && Number(d.estimateValue) > 0) || Number(d.repairCost) > 0);
  if (!hasLines) issues.push({ step: 3, message: "Add at least one item to bill." });
  const unnamed = form.devices.some((d) => d.parts.some((pt) => !pt.name.trim())) || form.items.some((pt) => !pt.name.trim());
  if (unnamed) issues.push({ step: 3, message: "Every item row needs a name." });
  if ((form.details.status === "paid" || form.details.status === "partial") && !form.pricing.paymentMode) {
    issues.push({ step: 3, message: "Mode of payment is required for a paid invoice." });
  }
  return issues;
}
function genLineId(): string {
  return `li-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Resolve a part line's INTERNAL valuation cost from an Inventory Master item
 * for the profitability engine (inv-design §5.2 / §3.3). This is never shown to
 * the customer and never affects billed totals (FR-19).
 *
 * LEDGER-DISCONNECT fix: the branch-scoped stock-ledger layers (loaded into the
 * store from inventory_stock_layers for a cost-capable user) are passed through,
 * so `resolvePartUnitCost` resolves the WEIGHTED AVERAGE of real received stock
 * FIRST, falling back to the org-level CP, then "not configured". A non-cost
 * user's store holds no layers (RLS), so they fall back to CP exactly as before.
 * Maps the resolver's `source` to the `InvoiceLineItem.costState` snapshot
 * (`ledger → "resolved"`, `cp → "cp"`).
 */
function resolveLinePartCost(
  item: InventoryItem,
  layers: readonly StockLayerLike[],
): { cost?: number; costState: "resolved" | "cp" | "not_configured" } {
  const resolved = resolvePartUnitCost(item.id, layers, item);
  if (resolved.kind === "not_configured") return { cost: undefined, costState: "not_configured" };
  return { cost: resolved.unitCost, costState: resolved.source === "ledger" ? "resolved" : "cp" };
}

/** Friendly labels for known payment modes; custom modes are title-cased. */
const PAYMENT_MODE_LABEL: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  bank_transfer: "Bank Transfer",
  card: "Card",
  cheque: "Cheque",
  wallet: "Wallet",
  other: "Other",
};

function titleCase(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

const RESUME_KEY = "rox-invoice-resume";
/* ─── Page Wrapper (Suspense for useSearchParams) ────────────────────── */

export default function InvoiceCreatePage() {
  return (
    <Suspense fallback={<div className="min-h-screen grid place-items-center"><div className="h-8 w-8 rounded-full border-2 border-[#4361EE] border-r-transparent animate-spin" /></div>}>
      <InvoiceWizard />
    </Suspense>
  );
}

/* ─── Main Wizard ────────────────────────────────────────────────────── */

function InvoiceWizard() {
  const router = useRouter();
  const { can } = usePermissions();
  const searchParams = useSearchParams();
  const editId = searchParams.get("edit");
  const { invoices, tickets, addInvoice, updateInvoice, customers, addCustomer, inventory, inventoryStockLayers } = useStore();
  const { contacts, leads, updateContact, updateLead, recordConversionEvent, autoLinkByIdentity } = useLeads();
  const { settings, hydrated: settingsHydrated } = useStoreSettings();
  const isEdit = !!editId;

  // Resolve a ticket's stable primary key (stored in Invoice.ticketId) to its
  // human-readable number (T-045) for display. Also supports the reverse lookup
  // when a ticket number is what we have.
  const ticketNoForId = useCallback((ticketId?: string): string => {
    if (!ticketId) return "";
    const byId = tickets.find((t) => t.id === ticketId);
    if (byId) return byId.ticketNo ?? byId.id;
    const byNo = tickets.find((t) => t.ticketNo === ticketId);
    return byNo?.ticketNo ?? ticketId;
  }, [tickets]);

  // Deep link from the View Invoice page: ?edit=<id>&section=<customer|billing|items|tax|terms>
  // opens the form directly at the step/block that holds that section.
  const sectionParam = searchParams.get("section");
  const [previewOpen, setPreviewOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState(() => (editId && sectionParam && SECTION_STEP[sectionParam]) || 1);
  const [form, setForm] = useState<InvoiceFormData>(DEFAULT_FORM);
  // Coming back from "Purchase Inventory": the form, step and draft id are restored exactly as they were left.
  const resuming = searchParams.get("resume") === "1";
  const [dirty, setDirty] = useState(false);
  // Set true when the user tries to advance the Products step without a
  // complete warranty; drives the red-border indication on the field (matches
  // the Lead form's touched-then-highlight pattern).
  const [showProductErrors, setShowProductErrors] = useState(false);
  const [showSubmitErrors, setShowSubmitErrors] = useState(false);
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const [pendingNav, setPendingNav] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [showCompletion, setShowCompletion] = useState(false);
  const [createdInvoiceId, setCreatedInvoiceId] = useState("");
  // Tracks the id of a draft persisted from this flow, so repeated Save Draft
  // clicks update the same record instead of creating duplicates.
  const [draftId, setDraftId] = useState<string | null>(null);
  // When this invoice is being created FROM a proforma (?fromProforma=), the
  // source proforma id — so on submit we can mark it converted + linked.
  const [fromProformaId, setFromProformaId] = useState<string | null>(null);

  // Restore the invoice that was in progress before the user left to purchase inventory.
  useEffect(() => {
    if (!resuming) return;
    try {
      const raw = sessionStorage.getItem(RESUME_KEY);
      if (!raw) return;
      const snap = JSON.parse(raw) as { form: InvoiceFormData; step: number; draftId: string | null };
      sessionStorage.removeItem(RESUME_KEY);
      setForm(snap.form); setStep(Math.min(Math.max(1, Number(snap.step) || 1), 3)); setDraftId(snap.draftId); setDirty(true);
    } catch { /* nothing to restore */ }
  }, [resuming]);
  // Items just bought via "Purchase Inventory" are added as rows once the form is restored.
  useEffect(() => {
    if (!resuming || !dirty || inventory.length === 0) return;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem("rox-invoice-purchased"); if (raw) sessionStorage.removeItem("rox-invoice-purchased"); } catch { /* ignore */ }
    if (!raw) return;
    let bought: { itemId: string; qty: number }[] = [];
    try { bought = JSON.parse(raw); } catch { return; }
    const added: string[] = [];
    setForm((f) => {
      const idx = Math.min(f.activeDeviceIndex, f.devices.length - 1);
      return {
        ...f,
        devices: f.devices.map((d, i) => {
          if (i !== idx) return d;
          let parts = d.parts;
          for (const b of bought) {
            const item = inventory.find((x) => x.id === b.itemId);
            if (!item || item.kind === "service") continue;
            const qty = Math.max(1, Number(b.qty) || 1);
            const price = unitPriceFor(item, { groupIds: [] }).price;
            const hit = parts.find((p) => p.sku === item.id);
            if (hit) parts = parts.map((p) => (p === hit ? { ...p, qty: p.qty + qty, total: (p.qty + qty) * p.price } : p));
            else {
              const { cost, costState } = resolveLinePartCost(item, inventoryStockLayers);
              parts = [...parts, { id: genLineId(), name: item.name, sku: item.id, qty, price, discount: 0, total: qty * price, description: item.category, kind: "part", cost, costState }];
            }
            added.push(item.name);
          }
          return { ...d, parts };
        }),
      };
    });
    if (bought.length) toast.success("Purchased items added to this invoice");
  }, [resuming, dirty, inventory, inventoryStockLayers]);
  // Pre-fill when editing
  useEffect(() => {
    if (resuming) return;
    if (editId) {
      const existing = invoices.find((i) => i.id === editId);
      if (existing) {
        setForm(invoiceToForm(existing, ticketNoForId(existing.ticketId)));
      }
    }
  }, [editId, invoices, ticketNoForId, resuming]);

  // Pre-fill from ticket (Push to Invoice)
  useEffect(() => {
    const fromTicket = searchParams.get("fromTicket");
    if (fromTicket && !editId) {
      const customer = searchParams.get("customer") || "";
      const phone = searchParams.get("phone") || "";
      const altPhone = searchParams.get("altPhone") || "";
      const email = searchParams.get("email") || "";
      const company = searchParams.get("company") || "";
      const employee = searchParams.get("employee") || "";
      const devicesRaw = searchParams.get("devices");

      let formDevices: InvoiceFormDevice[] = [];
      let flatItems: InvoiceLineItem[] = [];

      // Parse multi-device data from ticket
      if (devicesRaw) {
        try {
          const parsed = JSON.parse(devicesRaw);
          formDevices = parsed.map((dev: any, idx: number) => {
            const parts: InvoiceLineItem[] = (dev.parts || []).map((p: any, pi: number) => {
              const sku = p.sku || "";
              // Stamp each prefilled line as a part and resolve its INTERNAL
              // valuation cost from the matching Inventory Master item (so
              // profitability works on pushed invoices). The resolved cost /
              // kind never affect billed totals (inv-design §5.3 / FR-19).
              const master = sku ? inventory.find((it) => it.id === sku) : undefined;
              const { cost, costState } = master && master.kind !== "service"
                ? resolveLinePartCost(master, inventoryStockLayers)
                : { cost: undefined, costState: "not_configured" as const };
              return {
                id: `li-${Date.now()}-${idx}-${pi}`,
                name: p.name,
                sku,
                description: "",
                qty: p.qty || 1,
                price: p.unitPrice || p.price || 0,
                discount: 0,
                total: p.total || ((p.qty || 1) * (p.unitPrice || p.price || 0)),
                kind: "part" as const,
                cost,
                costState,
              };
            });

            // The ticket estimate is the OPTIONAL service charge agreed on the
            // ticket. It is carried over as the device's EDITABLE Estimate
            // Value — a reference the invoicer can keep, change, or drop. On the
            // Pricing step they choose whether to INCLUDE it in the billed total
            // (the "Add estimate" toggle). It is never an inventory line.
            const ticketEstimate = Number(dev.estimate) || 0;

            return createFormDevice({
              // Durable link to the originating ticket device (selective invoicing).
              ticketDeviceId: dev.ticketDeviceId || undefined,
              // Match the standalone invoice flow: a pushed invoice defaults to
              // "Repaired & Collected" rather than inheriting the ticket's live
              // (usually "in_progress") status. Leaving this seeded to the ticket
              // status made the Pricing step's `activeDevice?.repairStatus ??
              // d.repairStatus` fallback resolve to in_progress and mirror it
              // back onto the invoice. Seed repaired_collected so the invoice
              // default applies exactly like creating an invoice individually.
              repairStatus: "repaired_collected",
              category: dev.category || "",
              brand: dev.brand || "",
              model: dev.model || "",
              brandId: dev.brandId || undefined,
              modelId: dev.modelId || undefined,
              imei: dev.imei || "",
              imeiType: dev.imeiType || "imei1",
              issue: dev.issue || "",
              description: dev.description || "",
              jobType: dev.jobType || "service",
              priority: dev.priority || "normal",
              warranty: dev.warranty || "",
              warrantyValue: dev.warrantyValue ? String(dev.warrantyValue) : "",
              warrantyUnit: dev.warrantyUnit || "",
              deviceColour: dev.deviceColour || "",
              technician: dev.technician || "",
              // Ticket estimate → editable Estimate Value (reference). It is
              // INCLUDED in billing by default when the ticket carried one, so
              // the invoice total matches the ticket's final price; the invoicer
              // can toggle it off on the Pricing step.
              estimateValue: ticketEstimate > 0 ? String(ticketEstimate) : "",
              includeEstimate: ticketEstimate > 0,
              repairCost: "",
              notes: dev.notes || "",
              parts,
            });
          });

          // Build flat items from all devices for totals
          flatItems = formDevices.flatMap((d) => d.parts);
        } catch { /* ignore parse errors */ }
      }

      // Fallback: if no devices data, use legacy amount/service params
      if (formDevices.length === 0) {
        const amount = parseFloat(searchParams.get("amount") || "0");
        const service = searchParams.get("service") || "";
        const device = searchParams.get("device") || "";
        const brand = searchParams.get("brand") || "";
        const serial = searchParams.get("serial") || "";

        // Legacy single-device push carries only a total `amount` (the ticket
        // final price) → the editable Estimate Value, included in billing by
        // default so the invoice total matches the ticket. Parts & Services
        // stays empty (no synthetic inventory line).
        formDevices = [createFormDevice({
          brand,
          model: device,
          imei: serial,
          issue: service,
          estimateValue: amount > 0 ? String(amount) : "",
          includeEstimate: amount > 0,
        })];
        flatItems = [];
      }

      setForm((prev) => ({
        ...prev,
        customer: { name: customer, phone, altPhone, email, company, gstNumber: searchParams.get("gstNumber") || "" },
        details: (() => {
          // Distinguish the source of the push. When it comes from an ESTIMATE
          // (Estimate → Proforma), `fromTicket` is the ESTIMATE id — NOT a
          // ticket. In that case the proforma must NOT adopt the estimate id as
          // its `ticketId`/`sourceTicketId` (that made the TICKET column show
          // the estimate forever). It only records `sourceEstimateId`; the real
          // ticket link is stamped later, when the estimate/proforma is pushed
          // to a ticket. A push from a real TICKET keeps the existing behaviour.
          const isEstimatePush = searchParams.get("documentType") === "proforma";
          const explicitTicketId = searchParams.get("sourceTicketId") || undefined;
          return {
            ...prev.details,
            // No ticket yet for an estimate push (unless the estimate already
            // had a converted ticket, passed explicitly).
            ticketId: isEstimatePush ? (explicitTicketId || "") : fromTicket,
            ticketNo: isEstimatePush
              ? (explicitTicketId ? (ticketNoForId(explicitTicketId) || explicitTicketId) : "")
              : (ticketNoForId(fromTicket) || (searchParams.get("ticketNo") || fromTicket)),
            ticketLocked: true,
            employee,
            status: "draft",
            repairStatus: "repaired_collected",
            invoiceType: (searchParams.get("customerType") === "business" ? "business" : "retail") as InvoiceType,
            // Document type + commercial lineage. When the push originates from
            // an Estimate the caller sets documentType=proforma so this flow
            // produces a PROFORMA, not a normal invoice.
            documentType: (isEstimatePush ? "proforma" : "invoice") as DocumentType,
            sourceEstimateId: searchParams.get("sourceEstimateId") || undefined,
            // Only a REAL ticket id — never the estimate id.
            sourceTicketId: isEstimatePush ? explicitTicketId : (explicitTicketId || fromTicket),
          };
        })(),
        items: flatItems,
        devices: formDevices.length > 0 ? formDevices : prev.devices,
        activeDeviceIndex: 0,
        pricing: {
          ...prev.pricing,
          gstRate: searchParams.get("gstRate") != null ? Number(searchParams.get("gstRate")) : prev.pricing.gstRate,
        },
      }));
    }
  }, [searchParams, editId, ticketNoForId]);

  // Pre-fill from a PROFORMA (?fromProforma=) — the "Push to Invoice" flow for a
  // proforma that already has a linked ticket. We reuse the proforma's captured
  // commercial data (customer / devices / parts / pricing / notes) so the user
  // can review and adjust before creating the FINAL normal invoice. The created
  // record is a normal invoice (documentType invoice) linked back to the source
  // proforma; the proforma is marked converted on submit (see handleSubmit).
  useEffect(() => {
    const pid = searchParams.get("fromProforma");
    if (!pid || editId) return;
    const proforma = invoices.find((i) => i.id === pid);
    if (!proforma) return;
    setFromProformaId(pid);
    const seeded = invoiceToForm(proforma, ticketNoForId(proforma.ticketId ?? proforma.sourceTicketId));
    setForm({
      ...seeded,
      details: {
        ...seeded.details,
        // The NEW record is a NORMAL, revenue-bearing invoice — not a proforma.
        documentType: "invoice",
        // Fresh financial lifecycle (proforma statuses never carry over).
        status: "draft",
        // Commercial lineage: where this invoice came from.
        sourceProformaId: proforma.id,
        sourceEstimateId: proforma.sourceEstimateId,
        sourceTicketId: proforma.sourceTicketId ?? proforma.ticketId,
        // Link + lock to the proforma's ticket so the invoice ↔ ticket relation
        // is preserved (and the field is read-only in the flow).
        ticketId: proforma.sourceTicketId ?? proforma.ticketId ?? "",
        ticketNo: ticketNoForId(proforma.sourceTicketId ?? proforma.ticketId) || "",
        ticketLocked: !!(proforma.sourceTicketId ?? proforma.ticketId),
      },
    });
  }, [searchParams, editId, invoices, ticketNoForId]);

  // Seed defaults from Settings → Invoice for brand-new invoices only.
  // Never runs for edits (?edit=) or ticket pushes (?fromTicket=), and only once,
  // so it never overwrites user input or historical invoice values.
  const seededRef = useRef(false);
  useEffect(() => {
    if (seededRef.current) return;
    if (editId || resuming || searchParams.get("fromTicket") || searchParams.get("fromProforma")) return; // don't touch edits/pushes/resumed forms
    if (!settingsHydrated) return; // wait for settings to load
    seededRef.current = true;
    const d = settings.invoiceDefaults;
    const due = new Date(Date.now() + (d.dueDateDays ?? 7) * 86_400_000).toISOString().slice(0, 10);
    setForm((prev) => ({
      ...prev,
      details: {
        ...prev.details,
        invoiceType: d.invoiceType ?? prev.details.invoiceType,
        serviceCategory: d.serviceCategory ?? prev.details.serviceCategory,
        status: (d.status as InvoiceStatus) ?? prev.details.status,
        // Creation Date defaults to NOW; the user may back-date it within the
        // configured window (see the Creation Date control + save guard).
        createdAt: prev.details.createdAt || new Date().toISOString(),
        dueDate: prev.details.dueDate || due,
      },
      pricing: {
        ...prev.pricing,
        gstRate: d.gstRate ?? prev.pricing.gstRate,
        paymentMode: d.paymentMode ?? prev.pricing.paymentMode,
      },
      notes: {
        ...prev.notes,
        terms: settings.invoiceTerms ?? prev.notes.terms,
        footer: settings.invoiceFooter ?? prev.notes.footer,
        slogan: settings.invoiceSlogan ?? prev.notes.slogan,
      },
    }));
  }, [settingsHydrated, settings, editId, searchParams]);

  // Track dirty state
  const updateForm = useCallback((updater: (prev: InvoiceFormData) => InvoiceFormData) => {
    setForm((prev) => { const next = updater(prev); setDirty(true); return next; });
  }, []);

  // Navigation guard
  const attemptNav = useCallback((path: string) => {
    if (dirty && !submitted) {
      setPendingNav(path);
      setShowLeaveDialog(true);
    } else {
      router.push(path);
    }
  }, [dirty, submitted, router]);

  const confirmLeave = useCallback(() => {
    setShowLeaveDialog(false);
    if (pendingNav) router.push(pendingNav);
  }, [pendingNav, router]);

  // Computed totals — derive from devices or flat items.
  //  • partsTotal   = sum of all Parts & Services line totals (inventory).
  //  • repairCost   = sum of each device's agreed Repair Cost (a separate,
  //                   non-inventory financial component that IS billed).
  //  • estimateTotal = sum of each device's Estimate Value — billed ONLY for
  //                   devices where "Add estimate" is on (includeEstimate).
  //  Billed subtotal = partsTotal + repairCost + estimateTotal, then
  //  discount → GST → total, reusing the existing SGST/CGST split.
  const totals = useMemo(() => {
    const hasDevices = form.devices.length > 0;
    const allItems = hasDevices
      ? form.devices.flatMap((d) => d.parts)
      : form.items;
    const partsTotal = allItems.reduce((s, item) => s + item.total, 0);
    const repairCost = hasDevices
      ? form.devices.reduce((s, d) => s + (Number(d.repairCost) || 0), 0)
      : 0;
    // Estimate billed only where the invoicer opted in.
    const estimateTotal = hasDevices
      ? form.devices.reduce((s, d) => s + (d.includeEstimate ? (Number(d.estimateValue) || 0) : 0), 0)
      : 0;
    const subtotal = partsTotal + repairCost + estimateTotal;
    const discount = form.pricing.discount;
    const taxable = subtotal - discount;
    const gstRate = form.pricing.gstRate;
    const sgstRate = gstRate / 2;
    const cgstRate = gstRate / 2;
    const sgst = Math.round(taxable * (sgstRate / 100));
    const cgst = Math.round(taxable * (cgstRate / 100));
    const tax = sgst + cgst;
    const total = taxable + tax;
    return { subtotal, partsTotal, repairCost, estimateTotal, discount, sgst, cgst, sgstRate, cgstRate, gstRate, tax, total };
  }, [form.devices, form.items, form.pricing]);

  // Creation-date back-dating guard (defence-in-depth for the save handlers).
  // Mirrors the inline message in StepDetails: a NEW invoice's creation date
  // must be within [today − backdateLimit, end of today]. Edits never change
  // the original creation timestamp, so they are exempt.
  const createdDateError = useMemo<string | null>(() => {
    if (isEdit) return null;
    const iso = form.details.createdAt;
    if (!iso) return null; // falls back to now() at build time
    const ms = new Date(iso).getTime();
    if (isNaN(ms)) return null;
    const limit = Math.max(0, settings.invoiceDefaults.backdateLimitDays ?? 30);
    const min = new Date(); min.setHours(0, 0, 0, 0); min.setDate(min.getDate() - limit);
    const max = new Date(); max.setHours(23, 59, 59, 999);
    if (ms > max.getTime()) return "The invoice Creation Date can't be in the future.";
    if (ms < min.getTime()) {
      const minLabel = min.toLocaleDateString("en-IN", { dateStyle: "medium" });
      return `The invoice Creation Date is past the allowed period (not older than ${minLabel}). Adjust it, or change the back-dating limit in Invoice Settings.`;
    }
    return null;
  }, [isEdit, form.details.createdAt, settings.invoiceDefaults.backdateLimitDays]);

  // Build a full Invoice record from the current form. An optional status
  // override lets callers (e.g. Save Draft) force a specific status without
  // touching the rest of the invoice-building logic.
  const buildInvoice = useCallback((statusOverride?: InvoiceStatus, customerIdOverride?: string): Invoice => {
    // Build invoice device records for storage. A device is worth persisting
    // when it carries identity, parts, or any financial value (estimate /
    // repair cost) — an estimate-only device (pushed from a ticket with no
    // parts) must still be saved.
    const hasDevices = form.devices.length > 0 && form.devices.some((d) => d.brand || d.model || d.parts.length > 0 || Number(d.estimateValue) > 0 || Number(d.repairCost) > 0);
    const invoiceDevices: InvoiceDeviceRecord[] = hasDevices ? form.devices.map((d) => ({
      id: d.id,
      // Persist the durable link back to the ticket device so the invoice stays
      // traceable (partial invoicing, duplicate-billing prevention, coverage).
      ticketDeviceId: d.ticketDeviceId || undefined,
      category: d.category || "",
      brand: d.brand,
      model: d.model,
      brandId: d.brandId || undefined,
      modelId: d.modelId || undefined,
      imei: d.imei,
      imeiType: d.imeiType as "imei1" | "imei2" | "serial",
      issue: d.issue,
      description: d.description,
      jobType: d.jobType,
      priority: d.priority,
      warranty: d.warranty,
      warrantyValue: d.warrantyValue ? Number(d.warrantyValue) : undefined,
      warrantyUnit: (d.warrantyUnit || undefined) as "days" | "months" | "years" | undefined,
      deviceColour: d.deviceColour || undefined,
      technician: d.technician,
      // Financial reference (estimate) + agreed repair charge — persisted as
      // numbers. Estimate Value is billed only when includeEstimate is on;
      // Repair Cost participates in pricing. Neither is an inventory line item.
      estimateValue: d.estimateValue ? Number(d.estimateValue) : 0,
      includeEstimate: !!d.includeEstimate && Number(d.estimateValue) > 0,
      repairCost: d.repairCost ? Number(d.repairCost) : 0,
      parts: d.parts,
      notes: d.notes,
      subtotal: d.parts.reduce((s, p) => s + p.total, 0),
    })) : [];

    // Flat items = all parts from all devices (for backward compat and totals)
    const allItems = hasDevices ? form.devices.flatMap((d) => d.parts) : form.items;

    const isProformaDoc = form.details.documentType === "proforma";
    // A Proforma is NON-FINANCIAL: its financial `status` is forced to a
    // non-payment value ("draft") so it can never imply payment; its lifecycle
    // is tracked separately via `proformaStatus`. The Status/paid overrides in
    // the wizard never apply to proformas.
    const finalStatus: InvoiceStatus = isProformaDoc ? "draft" : (statusOverride ?? form.details.status);
    const invoice: Invoice = {
      id: editId || draftId || genInvoiceId(
        form.details.invoiceType as InvoiceType,
        invoices,
        settings.invoiceNumbering[(form.details.invoiceType as InvoiceType) === "business" ? "business" : "retail"],
        form.details.documentType,
      ),
      invoiceType: (form.details.invoiceType as InvoiceType) || "retail",
      customer: form.customer.name || "Walk-in Customer",
      customerId: customerIdOverride || form.customer.customerId || undefined,
      phone: form.customer.phone,
      email: form.customer.email || undefined,
      company: form.customer.company || undefined,
      status: finalStatus,
      // Creation Date — on edit the original timestamp is preserved untouched;
      // on create we use the (optionally back-dated) value chosen on the form,
      // falling back to now when unset (push/standalone paths).
      createdAt: isEdit
        ? (invoices.find((i) => i.id === editId)?.createdAt || new Date().toISOString())
        : (form.details.createdAt || new Date().toISOString()),
      dueDate: form.details.dueDate || new Date(Date.now() + 7 * 86_400_000).toISOString(),
      paidAmount: isProformaDoc
        ? 0
        : isEdit
          ? (invoices.find((i) => i.id === editId)?.paidAmount || 0)
          : ((statusOverride ?? form.details.status) === "paid" ? totals.total : 0),
      items: allItems,
      subtotal: totals.subtotal,
      discount: totals.discount,
      tax: totals.tax,
      gstRate: form.pricing.gstRate,
      sgst: totals.sgst,
      cgst: totals.cgst,
      sgstRate: totals.sgstRate,
      cgstRate: totals.cgstRate,
      total: totals.total,
      notes: invoicePrintedNotes(form) || undefined,
      terms: form.notes.terms || undefined,
      slogan: form.notes.slogan || undefined,
      footer: form.notes.footer || undefined,
      employee: form.details.employee || undefined,
      ticketId: form.details.ticketId || undefined,
      repairStatus: form.details.repairStatus,
      paymentMode: form.pricing.paymentMode || undefined,
      serviceCategory: form.details.serviceCategory || "service",
      gstNumber: form.customer.gstNumber || undefined,
      devices: invoiceDevices.length > 0 ? invoiceDevices : undefined,
      // Document type + commercial lineage.
      documentType: form.details.documentType,
      proformaStatus: isProformaDoc
        ? (isEdit ? (invoices.find((i) => i.id === editId)?.proformaStatus ?? "open") : "open")
        : undefined,
      sourceEstimateId: form.details.sourceEstimateId || undefined,
      sourceTicketId: form.details.sourceTicketId || undefined,
      sourceProformaId: form.details.sourceProformaId || undefined,
      // Preserve an existing proforma→invoice link when editing.
      convertedInvoiceId: isEdit ? invoices.find((i) => i.id === editId)?.convertedInvoiceId : undefined,
    };

    return invoice;
  }, [form, totals, editId, isEdit, invoices, draftId, settings.invoiceNumbering]);

  // Promote the picked identity into the Customer Master before saving. When
  // the user picked an existing customer, customerId is already set and this is
  // a no-op. When they picked a not-yet-promoted CRM contact (or typed a fresh
  // name), we resolve through the shared dedup service and capture them into
  // the Customer Master — the same "capture everyone / one canonical identity"
  // rule the Ticket and Walk-In flows follow.
  const resolveCustomerForSave = useCallback(async (): Promise<string | undefined> => {
    if (form.customer.customerId) return form.customer.customerId;
    const name = (form.customer.name || "").trim();
    const phone = (form.customer.phone || "").trim();
    if (!name && !phone) return undefined;
    const [first, ...rest] = name.split(" ");
    // Two-logic origin: Sales if the person came from a LEAD/CRM contact,
    // otherwise Manual (created individually here on the invoice).
    const origin = resolvePromotionOrigin(
      { mobile: phone, email: (form.customer.email || "").trim() },
      contacts,
      leads,
    );
    const { customer, created } = findOrCreateCustomer(
      {
        firstName: first || name || "Walk-in Customer",
        lastName: rest.join(" "),
        mobile: phone,
        altMobile: (form.customer.altPhone || "").trim() || undefined,
        email: (form.customer.email || "").trim() || undefined,
        type: form.details.invoiceType === "business" ? "business" : "personal",
        captureSource: origin.fromLead ? "lead" : "invoice",
        source: origin.fromLead ? "sales" : undefined,
        company: (form.customer.company || "").trim() || undefined,
      },
      customers,
    );
    if (created) await addCustomer(customer);
    // Link the originating CRM contact so it stops showing as an unpromoted
    // prospect (kills the duplicate in the CRM tab).
    if (origin.contactId) void updateContact(origin.contactId, { customerId: customer.id });
    // Link the resolved id back onto the form so buildInvoice picks it up.
    updateForm((f) => ({ ...f, customer: { ...f.customer, customerId: customer.id } }));
    return customer.id;
  }, [form.customer, form.details.invoiceType, customers, addCustomer, updateForm, contacts, leads, updateContact]);

  // ── Immediate Lead update on invoice finalization (spec §29/§42/§61/§87) ──
  // When a FINALIZED invoice (paid, non-proforma) is created, the originating
  // Lead must reflect the revenue outcome AT ONCE — not only via realtime
  // re-derivation. We resolve the lead STRICTLY through explicit record links
  // (never customer identity): the lead whose linkedTicketId matches the
  // invoice's ticketId, or whose linkedInvoiceId already points here. We stamp
  // linkedInvoiceId + record a conversion event so the Lead Table flips to
  // "Invoice Created · ₹value · Ticket | Invoice" instantly. Draft / proforma /
  // unpaid invoices never trigger this (no premature revenue attribution).
  const linkFinalizedInvoiceToLead = useCallback(async (saved: Invoice) => {
    if (!isFinalizedInvoice({
      id: saved.id, ticketId: saved.ticketId,
      total: Number(saved.total || 0), status: saved.status, documentType: saved.documentType,
    })) return;
    // Resolve the lead by EXPLICIT relationship only.
    const ticketId = saved.ticketId || "";
    const lead = leads.find((l) => {
      if (l.linkedInvoiceId && l.linkedInvoiceId === saved.id) return true;
      if (!ticketId || !l.linkedTicketId) return false;
      // The lead's linkedTicketId may be a ticket id or ticketNo; the invoice's
      // ticketId may be either too — match on either representation.
      const t = tickets.find((x) => x.id === l.linkedTicketId || x.ticketNo === l.linkedTicketId);
      return !!t && (ticketId === t.id || ticketId === t.ticketNo || ticketId === l.linkedTicketId);
    });
    if (!lead) {
      // No lead resolved through the explicit ticket link. Fall back to the
      // AUTOMATIC identity safety net: a routed Walk-In lead (or any open lead)
      // whose ticket never carried the two-way link still gets this invoice
      // attributed by customer identity (Customer id → phone → email). This is
      // what makes a "Walkin Assigned / Lead Won" lead flip straight to
      // "Invoice Created · ₹value" once payment is taken. No-op when nothing
      // matches (direct business keeps no sales-agent credit — spec §91).
      await autoLinkByIdentity(
        "invoice",
        saved.id,
        { customerId: saved.customerId || undefined, phone: saved.phone, email: saved.email },
        saved.id,
      );
      return;
    }
    if (lead.linkedInvoiceId === saved.id) return; // Already linked — idempotent.
    await updateLead(lead.id, { linkedInvoiceId: saved.id, conversionSource: "invoice" });
    await recordConversionEvent(lead.id, "invoice_created", {
      targetType: "invoice", targetId: saved.id, targetLabel: saved.id,
      value: Number(saved.total || 0),
    });
  }, [leads, tickets, updateLead, recordConversionEvent, autoLinkByIdentity]);

  // Submit (finalize / save)
  const handleSubmitInner = useCallback(async (): Promise<boolean> => {
    const issues = validateInvoiceForm(form);
    if (issues.length > 0) {
      const first = issues[0];
      setShowSubmitErrors(true);
      setShowProductErrors(issues.some((i) => i.step === 2));
      if (first.step !== step) setStep(first.step);
      if (first.deviceIndex !== undefined) updateForm((f) => ({ ...f, activeDeviceIndex: first.deviceIndex! }));
      toast.error("Please fill the mandatory fields", { description: issues.map((i) => i.message).join(" ") });
      return false;
    }
    const resolvedId = await resolveCustomerForSave();
    if (createdDateError) {
      toast.error(createdDateError);
      return false;
    }
    const invoice = buildInvoice(undefined, resolvedId);
    setDirty(false);
    if (!isEdit && draftId) {
      // A draft of this invoice was already saved: finalize THAT record
      // instead of inserting a second invoice.
      setNextPaymentAccount(form.pricing.accountId ?? "");
      await updateInvoice(draftId, { ...invoice, id: draftId });
      await linkFinalizedInvoiceToLead({ ...invoice, id: draftId });
      setCreatedInvoiceId(draftId);
      setShowSuccessAnimation(true);
      return true;
    }
    if (isEdit) {
      setNextPaymentAccount(form.pricing.accountId ?? "");
      await updateInvoice(editId!, invoice);
      setCreatedInvoiceId(invoice.id);
      // Finalizing an existing invoice (e.g. draft → paid) must update the
      // originating Lead immediately too.
      await linkFinalizedInvoiceToLead(invoice);
      router.push("/invoice");
      return true;
    } else {
      // Use the id actually persisted by the store — it may differ from the
      // locally generated one if it collided with an existing (or soft-deleted)
      // invoice, so the print/share links point at a real, retrievable record.
      setNextPaymentAccount(form.pricing.accountId ?? "");
      const savedId = await addInvoice(invoice);
      // The store returns "" when creation is rejected (e.g. a device was
      // already invoiced by another tab/user). Keep the user on the form —
      // addInvoice already surfaced the reason via a toast.
      if (!savedId) {
        setDirty(true);
        return false;
      }
      // If this invoice was created FROM a proforma, mark the proforma as
      // converted + link it to this new invoice (the proforma stays as the
      // historical source document; it is never edited/deleted).
      if (fromProformaId) {
        await updateInvoice(fromProformaId, { convertedInvoiceId: savedId, proformaStatus: "converted" });
      }
      // Immediately reflect a FINALIZED invoice on the originating Lead
      // (linkedInvoiceId + conversion event) so the Lead Table flips to
      // "Invoice Created · ₹value" without a refresh (spec §29/§42/§87).
      await linkFinalizedInvoiceToLead({ ...invoice, id: savedId });
      setCreatedInvoiceId(savedId);
      setShowSuccessAnimation(true);
      return true;
    }
  }, [draftId, buildInvoice, editId, isEdit, addInvoice, updateInvoice, router, fromProformaId, resolveCustomerForSave, linkFinalizedInvoiceToLead, createdDateError, inventory, can, form, step, updateForm]);

  // Re-entrancy guard: a double-click / Enter + click must never create the
  // same invoice twice. Held for the whole async save; released on failure, or
  // after a short cooldown on success so a repeat click can't slip in before
  // the success screen / navigation takes over.
  const submitLockRef = useRef(false);
  const handleSubmit = useCallback(async () => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    let ok = false;
    try {
      ok = await handleSubmitInner();
    } finally {
      if (ok) setTimeout(() => { submitLockRef.current = false; }, 4000);
      else submitLockRef.current = false;
    }
  }, [handleSubmitInner]);
  // Save Draft — persist current form to the DB with status "draft" without
  // finalizing the invoice or leaving the flow. Re-uses the same invoice store
  // logic as a normal save. Subsequent saves update the same draft record.
  const [savingDraft, setSavingDraft] = useState(false);
  const handleSaveDraft = useCallback(async () => {
    if (savingDraft || submitLockRef.current) return false;
    if (createdDateError) {
      toast.error(createdDateError);
      return false;
    }
    setSavingDraft(true);
    try {
      const invoice = buildInvoice("draft");

      if (isEdit) {
        // Editing an existing invoice: update it in place, keeping user in flow.
        setNextPaymentAccount(form.pricing.accountId ?? "");
        await updateInvoice(editId!, invoice);
        setDirty(false);
        toast.success("Draft saved", { description: `Invoice ${invoice.id} saved as draft.` });
      } else if (draftId) {
        // Already saved this draft once — update the same record.
        setNextPaymentAccount(form.pricing.accountId ?? "");
        await updateInvoice(draftId, { ...invoice, id: draftId });
        setDirty(false);
        toast.success("Draft saved", { description: `Invoice ${draftId} updated.` });
      } else {
        // First draft save for a new invoice — create the record.
        setNextPaymentAccount(form.pricing.accountId ?? "");
        const savedId = await addInvoice(invoice);
        if (savedId) {
          setDraftId(savedId);
          setDirty(false);
          toast.success("Draft saved", { description: `Invoice ${savedId} saved as draft.` });
        } else {
          return false;
        }
      }
      return true;
    } finally {
      setSavingDraft(false);
    }
  }, [savingDraft, buildInvoice, isEdit, editId, draftId, addInvoice, updateInvoice, createdDateError]);

  // Leave dialog: save the draft, then continue to the page the user was heading to.
  const saveDraftAndLeave = useCallback(async () => {
    const wasSaved = await handleSaveDraft();
    if (wasSaved === false) return;
    setShowLeaveDialog(false);
    if (pendingNav) router.push(pendingNav);
  }, [handleSaveDraft, pendingNav, router]);
  // Step navigation. On the Products step (3) with multiple devices, "Next"
  // walks through the devices one at a time (fill device 1 → Next → device 2 …)
  // and only advances to Pricing after the LAST device. "Back" mirrors this,
  // stepping backwards through the devices before returning to the previous
  // step. Single-device invoices behave exactly as before.
  // Steps that page THROUGH devices before advancing: Products (3) and
  // Pricing (4). On these, with multiple devices, Next/Back move device-by-
  // device first, and only then change step. When entering Pricing we reset to
  // the first device so the user reviews each device's pricing in order.
  // Live print data for the Notes & Review step: the SAME invoice the save builds,
  // run through the SAME print builder, so the preview is the real printout.
  // "Purchase Inventory": keep this invoice exactly as it is, open Direct Purchase, and come back here afterwards.
  const goPurchaseInventory = () => {
    try { sessionStorage.setItem(RESUME_KEY, JSON.stringify({ form, step, draftId })); } catch { /* storage full: continue without restore */ }
    const back = `/invoice/create?resume=1${editId ? `&edit=${encodeURIComponent(editId)}` : ""}`;
    setSubmitted(true); // the leave-warning must not fire for this planned trip
    router.push(`/inventory/direct-purchase/new?returnTo=${encodeURIComponent(back)}`);
  };
  const printData = useMemo(() => (step === 3 && previewOpen ? buildInvoicePrintData(settings, buildInvoice()) : null), [step, previewOpen, settings, buildInvoice]);
  const isDeviceStep = step === 2 || step === 3;
  const goNext = () => {
    // Warranty is MANDATORY on the Products step. Validate the ACTIVE device
    // before advancing (whether moving to the next device or leaving the step),
    // so every device carries a warranty value + duration unit.
    if (step === 2) {
      const dev = form.devices[form.activeDeviceIndex];
      // A warranty is complete when a value is entered (0 is a VALID value —
      // e.g. "0 Days" / no warranty) AND a duration unit is chosen.
      const hasWarranty = !!dev && dev.warrantyValue.trim() !== "" && !!dev.warrantyUnit;
      if (!hasWarranty) {
        setShowProductErrors(true);
        toast.error("Warranty is required — enter a value and select a duration.");
        return;
      }
      setShowProductErrors(false);
    }
    if (isDeviceStep && form.devices.length > 1 && form.activeDeviceIndex < form.devices.length - 1) {
      updateForm((f) => ({ ...f, activeDeviceIndex: f.activeDeviceIndex + 1 }));
      return;
    }
    // Reset to the first device when advancing INTO the Pricing step.
    if (step === 2 && form.devices.length > 1) {
      updateForm((f) => ({ ...f, activeDeviceIndex: 0 }));
    }
    setStep((s) => Math.min(s + 1, 3));
  };
  const goBack = () => {
    if (isDeviceStep && form.devices.length > 1 && form.activeDeviceIndex > 0) {
      updateForm((f) => ({ ...f, activeDeviceIndex: f.activeDeviceIndex - 1 }));
      return;
    }
    setStep((s) => Math.max(s - 1, 1));
  };
  // Direct step navigation — jump to ANY step from the stepper. The whole flow
  // shares a single `form` state (updateForm), so switching steps never loses
  // or resets entered values. Validation is only enforced at the final Create
  // action, not while navigating between steps.
  // Scroll to (and briefly highlight) the block the user asked to edit.
  useEffect(() => {
    if (!editId || !sectionParam || !SECTION_STEP[sectionParam]) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById(`inv-sec-${sectionParam}`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("ring-2", "ring-[#4361EE]/50", "rounded-xl");
      window.setTimeout(() => el.classList.remove("ring-2", "ring-[#4361EE]/50"), 1800);
    }, 450);
    return () => window.clearTimeout(t);
  }, [editId, sectionParam]);

  const goToStep = (s: number) => { if (s >= 1 && s <= 3) setStep(s); };

  if (showSuccessAnimation && !isEdit) {
    return (
      <CreationSuccess
        type="invoice"
        id={createdInvoiceId}
        isProforma={form.details.documentType === "proforma"}
        onComplete={() => {
          setShowSuccessAnimation(false);
          setShowCompletion(true);
        }}
      />
    );
  }

  // Permission gate: creating an invoice needs CAP.invoice.create; editing an
  // existing one needs CAP.invoice.edit. View-only users are refused the form
  // (they use the read-only invoice detail page).
  const canUseInvoiceWizard = isEdit ? allow(can, CAP.invoice.edit) : allow(can, CAP.invoice.create);
  if (!canUseInvoiceWizard) {
    return (
      <NoPermission
        title={isEdit ? "You can't edit this invoice" : "You can't create invoices"}
        subtitle="Ask an administrator to grant the matching Invoices permission in Settings → Roles & Permissions."
      />
    );
  }

  if (showCompletion && !isEdit) {
    return (
      <CompletionScreen
        type="invoice"
        id={createdInvoiceId}
        isProforma={form.details.documentType === "proforma"}
        onBack={() => router.push("/invoice")}
        onEdit={() => router.push(`/invoice/${createdInvoiceId}`)}
      />
    );
  }

  return (
    <div className="relative -mx-4 -mt-2 -mb-4 flex min-h-[calc(100%+1.5rem)] flex-col bg-[hsl(var(--background))] sm:-mx-6 lg:-mx-8">
      {/* Background — continuous RepairOX workspace canvas */}
      <div className="pointer-events-none absolute inset-0 bg-grid-faint opacity-15 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_70%)]" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[400px] w-[700px] -translate-x-1/2 rounded-full bg-gradient-to-br from-[#B3BFF6]/20 to-[#4361EE]/8 blur-3xl" />

      {/* Top bar */}
      <div className="relative w-full ">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-4 pb-4 pt-7 sm:px-6 lg:px-8">
        <div className="flex h-9 shrink-0 items-center gap-3">
          {isEdit && <BackPill label="Back to Invoice" onClick={() => attemptNav(`/invoice/${editId}`)} />}
        <button onClick={goBack} disabled={step === 1} className="grid h-8 w-8 place-items-center rounded-xl border border-[#4361EE] bg-[#4361EE] text-white shadow-card transition hover:bg-[#3B54E8] hover:border-[#3B54E8] disabled:opacity-40 disabled:cursor-not-allowed" aria-label="Previous step">
          <ArrowLeft className="rox-back-arrow h-4 w-4" />
        </button>
        </div>
        {/* Progress strip lives in the top bar (no breadcrumb) */}
        <div className="hidden h-9 min-w-0 flex-1 items-center justify-center md:flex">
          {STEPS.slice(0, 3).map((s, i) => {
            const done = step > s.id;
            const active = step === s.id;
            const Icon = s.icon;
            return (
              <React.Fragment key={s.id}>
                <button
                  onClick={() => goToStep(s.id)}
                  className="group flex shrink-0 cursor-pointer items-center gap-2"
                  aria-current={active ? "step" : undefined}
                >
                  <span className="relative grid h-8 w-8 place-items-center">
                    {active && !reduceMotion && (
                      <span aria-hidden="true" className="rox-step-breathe-halo" />
                    )}
                    <motion.span
                      initial={false}
                      animate={active ? { scale: 1.08 } : { scale: 1 }}
                      transition={{ type: "spring", stiffness: 260, damping: 22 }}
                      whileHover={{ scale: 1.2 }}
                      className={cn(
                        "relative z-10 grid h-8 w-8 place-items-center rounded-full text-xs font-bold ring-2",
                        done ? "bg-gradient-to-br from-emerald-400 to-emerald-600 text-white ring-white shadow-[0_4px_10px_-2px_rgba(16,185,129,0.6)]"
                          : active ? "brand-gradient text-white ring-white shadow-[0_6px_16px_-2px_rgba(67,97,238,0.7)]"
                          : "bg-white text-muted-foreground ring-[#C9D3F5]"
                      )}
                    >
                      {done ? (
                        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round">
                          <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={reduceMotion ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.45, ease: "easeOut" }} />
                        </svg>
                      ) : <Icon className="h-3.5 w-3.5" />}
                    </motion.span>
                  </span>
                  <span className={cn("relative pb-1 text-xs font-semibold transition-colors", active ? "text-[#2B3FA8]" : done ? "text-emerald-700" : "text-muted-foreground group-hover:text-foreground")}>
                    {s.label}
                    {active && (
                      <motion.span
                        layoutId="invoice-step-underline"
                        className="absolute inset-x-0 bottom-0 h-[3px] rounded-full bg-gradient-to-r from-[#4361EE] to-[#7C5CFF]"
                        transition={{ type: "spring", stiffness: 380, damping: 28 }}
                      />
                    )}
                  </span>
                </button>
                {i < 2 && (
                  <div className="relative mx-5 h-[5px] w-24 shrink-0 overflow-hidden rounded-full bg-white/70 shadow-[inset_0_1px_2px_rgba(43,63,168,0.18)]">
                    <motion.div
                      className="absolute inset-y-0 left-0 overflow-hidden rounded-full bg-gradient-to-r from-emerald-400 via-[#4361EE] to-[#7C5CFF]"
                      initial={false}
                      animate={{ width: done ? "100%" : "0%" }}
                      transition={{ type: "spring", stiffness: 90, damping: 18 }}
                    >
                      {done && !reduceMotion && (
                        <motion.span
                          aria-hidden="true"
                          className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/70 to-transparent"
                          animate={{ x: ["-120%", "420%"] }}
                          transition={{ duration: 2.2, ease: "easeInOut", repeat: Infinity, repeatDelay: 0.6 }}
                        />
                      )}
                    </motion.div>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
        <div className="ml-auto flex h-9 shrink-0 items-center justify-end gap-3">
        <button onClick={() => attemptNav("/invoice")} className="grid h-8 w-8 place-items-center rounded-xl border border-[#4361EE] bg-[#4361EE] text-white shadow-card transition hover:bg-[#3B54E8] hover:border-[#3B54E8]" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
        </div>
      </div>
      </div>

      {/* Stepper */}
      <div className="relative mx-auto w-full max-w-6xl px-4 pt-0 pb-2 sm:px-6 md:hidden lg:px-8">
        {/* Mobile progress */}
        <div className="md:hidden">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-medium text-muted-foreground">Step {step} of 3</span>
            <span className="text-xs font-semibold">{STEPS[step - 1]?.label}</span>
          </div>
          <div className="h-1.5 rounded-full bg-muted overflow-hidden">
            <motion.div className="h-full rounded-full bg-[#4361EE]" animate={{ width: `${(step / 3) * 100}%` }} />
          </div>
        </div>
      </div>

      {/* Step Content */}
      <div className={cn("relative mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6 lg:px-8", step === 2 ? "pb-0" : "pb-4")}>
        <AnimatePresence mode="wait">
          <motion.div key={step} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
            {step === 1 && <StepCustomer form={form} updateForm={updateForm} showErrors={showSubmitErrors} />}
            {step === 2 && (
              <div className="mx-auto max-w-5xl overflow-hidden rounded-2xl border border-black/15 bg-card shadow-card">
                <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-3.5 text-white sm:px-6">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><FileText className="h-[18px] w-[18px]" /></span>
                  <div>
                    <h2 className="font-display text-base font-bold leading-tight">Invoice & Job Details</h2>
                    <p className="text-[11.5px] font-medium text-white/80">The invoice, the device being repaired, the warranty and the issue.</p>
                  </div>
                </div>
                <div className="bg-[#F7F9FF]">
                  <div id="inv-sec-billing" className="scroll-mt-28">
                    <SubHeading title="Invoice" />
                    <StepDetails embedded form={form} updateForm={updateForm} isEdit={isEdit} />
                  </div>
                  <div className="border-t border-border" />
                  <div id="inv-sec-items" className="scroll-mt-28">
                    <SubHeading title="Device & job" />
                    <StepProducts embedded section="device" form={form} updateForm={updateForm} showErrors={showProductErrors} />
                  </div>
                </div>
              </div>
            )}
            {step === 3 && <StepPricing form={form} updateForm={updateForm} totals={totals} onNext={goNext} onPurchaseInventory={goPurchaseInventory}
              isEdit={isEdit} printData={printData} previewOpen={previewOpen} onTogglePreview={() => setPreviewOpen((v) => !v)} onSubmit={handleSubmit} onSaveDraft={handleSaveDraft} savingDraft={savingDraft}
              isFinal={!(form.devices.length > 1 && form.activeDeviceIndex < form.devices.length - 1)}
              nextLabel={`Next Device (${form.activeDeviceIndex + 2}/${form.devices.length})`} />}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Bottom nav — sits naturally below the form, sharing the page background */}
      {step < 3 && (
        <div className="relative bg-[#EFF0F6]">
          <div className="mx-auto w-full max-w-6xl px-4 pb-6 pt-3 sm:px-6 lg:px-8"><div className="mx-auto flex max-w-5xl items-center justify-end">
            {step < 4 ? (
              <Button size="md" onClick={goNext}>
                {(step === 2 || step === 3) && form.devices.length > 1 && form.activeDeviceIndex < form.devices.length - 1
                  ? <>Next Device ({form.activeDeviceIndex + 2}/{form.devices.length})</>
                  : <>Next</>} <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button size="md" onClick={handleSubmit}>
                <Save className="h-4 w-4" /> {(() => {
                  const noun = form.details.documentType === "proforma" ? "Proforma" : "Invoice";
                  return isEdit ? `Save ${noun}` : `Create ${noun}`;
                })()}
              </Button>
            )}
          </div></div>
        </div>
      )}

      {/* Unsaved changes dialog */}
      <ConfirmDialog
        open={showLeaveDialog}
        onClose={() => setShowLeaveDialog(false)}
        onConfirm={saveDraftAndLeave}
        title="Unsaved Changes"
        description="Save this invoice as a draft, or leave and discard your changes."
        confirmLabel="Save as Draft"
        danger={false}
        hideCancel
        secondaryLabel="Leave Without Saving"
        onSecondary={confirmLeave}
      />
    </div>
  );
}

/* ─── Helper: Invoice to Form ────────────────────────────────────────── */

function invoiceToForm(inv: Invoice, ticketNo?: string): InvoiceFormData {
  // Restore devices if available, otherwise create a single device from flat items
  const devices: InvoiceFormDevice[] = inv.devices && inv.devices.length > 0
    ? inv.devices.map((d) => createFormDevice({
        id: d.id,
        ticketDeviceId: d.ticketDeviceId || undefined,
        repairStatus: inv.repairStatus,
        category: d.category || "",
        brand: d.brand,
        model: d.model,
        brandId: (d as any).brandId || undefined,
        modelId: (d as any).modelId || undefined,
        imei: d.imei,
        imeiType: d.imeiType,
        issue: d.issue,
        description: d.description,
        jobType: d.jobType,
        priority: d.priority,
        warranty: d.warranty,
        warrantyValue: d.warrantyValue ? String(d.warrantyValue) : "",
        warrantyUnit: d.warrantyUnit || "",
        deviceColour: d.deviceColour || "",
        technician: d.technician,
        estimateValue: d.estimateValue ? String(d.estimateValue) : "",
        includeEstimate: !!(d as any).includeEstimate,
        repairCost: d.repairCost ? String(d.repairCost) : "",
        notes: d.notes,
        parts: d.parts,
      }))
    : [createFormDevice({ technician: inv.employee || "", parts: inv.items })];

  return {
    customer: { name: inv.customer, phone: inv.phone, altPhone: "", email: inv.email || "", company: inv.company || "", gstNumber: inv.gstNumber || "", customerId: inv.customerId },
    details: { createdAt: inv.createdAt || "", dueDate: inv.dueDate?.slice(0, 10) || "", employee: inv.employee || "", ticketId: inv.ticketId || "", ticketNo: ticketNo || inv.ticketId || "", ticketLocked: !!inv.ticketId, status: inv.status, repairStatus: inv.repairStatus ?? "repaired_collected", invoiceType: inv.invoiceType || "retail", serviceCategory: inv.serviceCategory || "service", documentType: inv.documentType ?? "invoice", sourceEstimateId: inv.sourceEstimateId, sourceTicketId: inv.sourceTicketId, sourceProformaId: inv.sourceProformaId },
    items: inv.items,
    devices,
    activeDeviceIndex: 0,
    pricing: { discount: inv.discount, gstRate: inv.gstRate ?? 18, paymentMode: inv.paymentMode || "" },
    notes: { notes: inv.notes || "", terms: inv.terms || "", slogan: inv.slogan || "", footer: inv.footer || "" },
  };
}

/* ─── Step 1: Customer ───────────────────────────────────────────────── */

function StepCustomer({ form, updateForm, showErrors = false }: { showErrors?: boolean; form: InvoiceFormData; updateForm: (fn: (f: InvoiceFormData) => InvoiceFormData) => void }) {
  const { customers } = useStore();
  const { contacts } = useLeads();
  const c = form.customer;
  const d = form.details;
  const [showResults, setShowResults] = useState(false);

  const set = (k: keyof typeof c, v: string) =>
    updateForm((f) => ({
      ...f,
      // Editing the name after a customer was picked breaks the link to that
      // Customer Master record — clear customerId so loyalty/stats don't get
      // attributed to a now-stale identity.
      customer: { ...f.customer, [k]: v, ...(k === "name" ? { customerId: undefined } : {}) },
    }));
  const setType = (v: string) => updateForm((f) => ({
    ...f,
    details: { ...f.details, invoiceType: v as any },
    // Company / Organization + GST are Business-only billing details. Clear
    // them when switching to Retail so a hidden value never lands on the saved
    // invoice; they reappear (blank) if the user switches back to Business.
    customer: v === "retail" ? { ...f.customer, company: "", gstNumber: "" } : f.customer,
  }));

  // Search over BOTH the Customer Master AND un-promoted CRM contacts so a
  // captured contact is fetchable here. A contact-candidate is virtual — it's
  // promoted to a real Customer via findOrCreateCustomer at invoice save time.
  const results: CustomerCandidate[] = c.name.trim().length >= 2 ? searchCustomerCandidates(customers, contacts, c.name) : [];

  const selectCustomer = (cust: CustomerCandidate) => {
    setShowResults(false);
    updateForm((f) => ({
      ...f,
      customer: {
        name: cust.fullName,
        phone: cust.mobile,
        altPhone: cust.altMobile || "",
        email: cust.email,
        company: cust.company,
        gstNumber: cust.gstNumber || "",
        // A contact-candidate has no Customer Master id yet — leave it
        // undefined so save-time promotion links the real customer.
        customerId: cust.isContact ? undefined : cust.id,
      },
      details: {
        ...f.details,
        invoiceType: cust.type === "business" ? "business" : f.details.invoiceType,
      },
    }));
  };

  const isBiz = d.invoiceType === "business";

  return (
    <div className="mx-auto max-w-5xl">
      {/* Top control bar — invoice type pills + inline customer search */}
      <div className="mb-6 rounded-2xl border border-black/10 bg-card p-3.5 shadow-card sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {/* Retail / Business segmented toggle */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex rounded-full border border-border bg-muted p-1">
              <button
                type="button"
                onClick={() => setType("retail")}
                data-active={!isBiz}
                className={cn(
                  "rox-strip-tab rounded-full px-4 py-1.5 text-[13px] font-semibold",
                  !isBiz ? "bg-[#4361EE] text-white shadow-sm" : "text-foreground"
                )}
              >
                Retail
              </button>
              <button
                type="button"
                onClick={() => setType("business")}
                data-active={isBiz}
                className={cn(
                  "rox-strip-tab rounded-full px-4 py-1.5 text-[13px] font-semibold",
                  isBiz ? "bg-[#4361EE] text-white shadow-sm" : "text-foreground"
                )}
              >
                Business
              </button>
            </div>
            <span className="hidden text-[12px] font-medium text-muted-foreground sm:inline">
              {isBiz ? "GST — company billing" : "Retail — no GST"}
            </span>
          </div>

          {/* Inline customer search */}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={c.name}
              onChange={(e) => { set("name", e.target.value); setShowResults(true); }}
              onFocus={() => setShowResults(true)}
              placeholder="Search existing customer…"
              className="h-11 w-full rounded-xl border border-input bg-background pl-10 pr-4 text-sm outline-none transition focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15"
            />
            {showResults && results.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-[260px] overflow-y-auto rounded-xl border border-border bg-card shadow-lg">
                {results.slice(0, 6).map((cust) => (
                  <button
                    key={cust.id}
                    type="button"
                    onClick={() => selectCustomer(cust)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition border-b border-border last:border-0 hover:bg-indigo-50/50"
                  >
                    <span className={cn(
                      "grid h-8 w-8 shrink-0 place-items-center rounded-full text-[10px] font-bold",
                      cust.type === "business" ? "bg-violet-100 text-violet-700" : "bg-[#EEF1FD] text-[#4361EE]"
                    )}>
                      {cust.firstName[0]}{cust.lastName[0] || ""}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-sm font-medium truncate">{cust.fullName}</p>
                        <CustomerLifecycleBadge lifecycle={customerLifecycle(cust)} />
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {cust.mobile}
                        {cust.company && <> · {cust.company}</>}
                        {cust.isContact && <> · Prospect</>}
                      </p>
                    </div>
                    {cust.type === "business" && (
                      <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-0.5 text-[9px] font-semibold text-violet-700 uppercase">Biz</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Two-panel card layout — gradient headers */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Customer details — blue */}
        <div className="overflow-hidden rounded-2xl border border-[#4361EE]/40 bg-card shadow-card">
          <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-4 text-white sm:px-6">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-white/15 ring-1 ring-white/25">
              <User className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[13px] font-bold uppercase tracking-wider leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]">Customer Details</p>
              <p className="text-[11px] text-white/95">Who the invoice is for</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 p-5 sm:grid-cols-2 sm:p-6">
            <div className="space-y-1 sm:col-span-2">
              <Label>Customer Name <span className="rox-req text-rose-500">*</span></Label>
              <Input
                invalid={showErrors && !c.name.trim()}
                value={c.name}
                onChange={(e: any) => { set("name", e.target.value); setShowResults(false); }}
                placeholder="Rahul Kapoor"
                iconLeft={<User className="h-3.5 w-3.5" />}
              />
            </div>
            <div className="space-y-1">
              <Label>Contact Number <span className="rox-req text-rose-500">*</span></Label>
              <Input invalid={showErrors && c.phone.replace(/\D/g, "").length < 10} value={c.phone} onChange={(e: any) => set("phone", e.target.value)} placeholder="+91 98456 12345" iconLeft={<Phone className="h-3.5 w-3.5" />} />
            </div>
            <div className="space-y-1">
              <Label>Alternate Number</Label>
              <Input value={c.altPhone} onChange={(e: any) => set("altPhone", e.target.value)} placeholder="+91 …" iconLeft={<Phone className="h-3.5 w-3.5" />} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>E-mail ID</Label>
              <Input value={c.email} onChange={(e: any) => set("email", e.target.value)} placeholder="rahul@email.com" type="email" iconLeft={<Mail className="h-3.5 w-3.5" />} />
            </div>
          </div>
        </div>

        {/* Second panel — Business billing (orange) when Business, else a
            friendly info panel for Retail. Fields only appear for Business so
            no hidden/unsaved value ever lands on a Retail invoice. */}
        <div className={cn(
          "overflow-hidden rounded-2xl border bg-card shadow-card",
          isBiz ? "border-[#FB923C]/40" : "border-border"
        )}>
          <div className={cn(
            "flex items-center gap-3 px-5 py-4 text-white sm:px-6",
            isBiz ? "bg-gradient-to-r from-[#FB923C] to-[#F97316]" : "bg-gradient-to-r from-zinc-500 to-zinc-400"
          )}>
            <span className="grid h-10 w-10 place-items-center rounded-full bg-white/15 ring-1 ring-white/25">
              <Building2 className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[13px] font-bold uppercase tracking-wider leading-tight drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]">Business Billing</p>
              <p className="text-[11px] text-white/95">{isBiz ? "GST & company details" : "Only for GST invoices"}</p>
            </div>
          </div>
          {isBiz ? (
            <div className="grid grid-cols-1 gap-x-5 gap-y-4 p-5 sm:p-6">
              <div className="space-y-1">
                <Label>Company / Organization <span className="rox-req text-rose-500">*</span></Label>
                <Input invalid={showErrors && !c.company.trim()} value={c.company} onChange={(e: any) => set("company", e.target.value)} placeholder="e.g. Kapoor Electronics" iconLeft={<Building2 className="h-3.5 w-3.5" />} />
              </div>
              <div className="space-y-1">
                <Label>GST Number <span className="rox-req text-rose-500">*</span></Label>
                <Input
                  invalid={showErrors && c.gstNumber.trim().length !== 15}
                  value={c.gstNumber}
                  onChange={(e: any) => set("gstNumber", e.target.value.toUpperCase())}
                  placeholder="e.g. 29ABCDE1234F1Z5"
                  className="font-mono tracking-wider uppercase"
                  maxLength={15}
                />
              </div>
            </div>
          ) : (
            <div className="flex h-[calc(100%-72px)] min-h-[160px] flex-col items-center justify-center gap-2 p-6 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-muted text-muted-foreground">
                <Building2 className="h-6 w-6" />
              </span>
              <p className="text-sm font-semibold text-foreground">Retail invoice</p>
              <p className="max-w-[240px] text-[12px] leading-relaxed text-muted-foreground">
                No GST or company details needed. Switch to <span className="font-semibold text-foreground">Business</span> above to add billing info.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Step 2: Details ────────────────────────────────────────────────── */

function StepDetails({ form, updateForm, isEdit, embedded = false }: { form: InvoiceFormData; updateForm: (fn: (f: InvoiceFormData) => InvoiceFormData) => void; isEdit: boolean; embedded?: boolean }) {
  const { settings } = useStoreSettings();
  const d = form.details;
  // Job Type is per-device; this header pill edits the ACTIVE device's value.
  const { optionsFor: headerJobTypeOptionsFor } = useTicketFieldOptions();
  const headerDevice = form.devices[form.activeDeviceIndex] || form.devices[0];
  const set = (k: keyof typeof d, v: string) => updateForm((f) => ({ ...f, details: { ...f.details, [k]: v } }));

  // Creation Date back-dating window. `backdateLimitDays` (Invoice Settings)
  // sets how many days before today the creation date may be set. The lower
  // bound is start-of-day(today − limit); the upper bound is end-of-day(today)
  // — future dates are never allowed.
  const backdateLimit = Math.max(0, settings.invoiceDefaults.backdateLimitDays ?? 30);
  const now = new Date();
  const minAllowed = new Date(now); minAllowed.setHours(0, 0, 0, 0); minAllowed.setDate(minAllowed.getDate() - backdateLimit);
  const maxAllowed = new Date(now); maxAllowed.setHours(23, 59, 59, 999);
  const createdMs = d.createdAt ? new Date(d.createdAt).getTime() : NaN;
  const tooOld = !isEdit && !isNaN(createdMs) && createdMs < minAllowed.getTime();
  const inFuture = !isEdit && !isNaN(createdMs) && createdMs > maxAllowed.getTime();
  const createdInvalid = tooOld || inFuture;
  const minLabel = minAllowed.toLocaleDateString("en-IN", { dateStyle: "medium" });

  const onCreatedChange = (iso: string) => {
    // Keep whatever the user picked (so the message can explain it), but clamp
    // nothing silently — the save guard + inline message enforce the rule.
    set("createdAt", iso);
  };

  return (
    <div className={embedded ? "" : "mx-auto max-w-5xl overflow-hidden rounded-2xl border border-black/15 bg-card shadow-card"}>
      {!embedded && <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-3.5 text-white sm:px-6">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><FileText className="h-[18px] w-[18px]" /></span>
        <div>
          <h2 className="font-display text-base font-bold leading-tight">Invoice Details</h2>
          <p className="text-[11.5px] font-medium text-white/80">Invoice type, linked ticket, dates and who created it.</p>
        </div>
      </div>}
      <div className={cn("grid grid-cols-1 gap-x-4 gap-y-3.5 md:grid-cols-3", embedded ? "px-6 pb-5 pt-3 sm:px-8" : "bg-[#F7F9FF] px-5 py-4 sm:px-6")}>
        <div className="space-y-1.5">
          <Label>Invoice Type *</Label>
          <Select value={d.invoiceType} onChange={(e: any) => set("invoiceType", e.target.value)} className="h-[38px]" options={[
            { label: "Retail Invoice", value: "retail" }, { label: "Business Invoice", value: "business" },
          ]} />
        </div>
        <div className="space-y-1.5">
          <Label>Service / Accessories</Label>
          <Select value={d.serviceCategory} onChange={(e: any) => set("serviceCategory", e.target.value)} className="h-[38px]" options={[
            { label: "Service", value: "service" }, { label: "Accessories", value: "accessories" },
          ]} />
        </div>
        {/* Linked Ticket — occupies the previous Reference slot (same position,
            width and styling). Locked/read-only when the invoice originated from
            a "Push to Invoice" action; a searchable picker otherwise. */}
        <div className="space-y-1.5"><Label>Linked Ticket</Label><LinkedTicketField form={form} updateForm={updateForm} /></div>

        {/* Creation Date — same pill + calendar used across the app. Defaults
            to today; staff may back-date it within the configured window. The
            chosen date is what prints as the Invoice Date everywhere. On edit
            it is read-only (the original creation timestamp is preserved). */}
        <div className="space-y-1.5">
          <Label>Creation Date</Label>
          {isEdit ? (
            <div className="flex h-[38px] w-full items-center rounded-xl border border-input bg-muted/40 px-3 text-[13px] text-muted-foreground">
              {d.createdAt ? new Date(d.createdAt).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—"}
            </div>
          ) : (
            <DateTimeField
              value={d.createdAt}
              onChange={onCreatedChange}
              title="Invoice Creation Date"
              placeholder="Pick creation date"
              invalid={createdInvalid}
            />
          )}
          {!isEdit && tooOld && (
            <p className="text-[11px] font-medium text-rose-600">
              That date is past the allowed period. The creation date can&apos;t be older than {minLabel}
              {backdateLimit === 0 ? " (today only)" : ` (${backdateLimit} day${backdateLimit === 1 ? "" : "s"} back)`}.
            </p>
          )}
          {!isEdit && inFuture && (
            <p className="text-[11px] font-medium text-rose-600">Future dates aren&apos;t allowed — pick today or an earlier date within the allowed period.</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label>Due Date</Label>
          <DateTimeField
            value={d.dueDate ? new Date(`${d.dueDate.slice(0, 10)}T00:00:00`).toISOString() : ""}
            onChange={(iso) => set("dueDate", iso ? new Date(iso).toISOString().slice(0, 10) : "")}
            title="Invoice Due Date"
            placeholder="Pick due date"
          />
        </div>

        <div className="space-y-1.5">
          <Label>Job Type</Label>
          <Select
            value={headerDevice?.jobType ?? ""}
            onChange={(e: any) => updateForm((f) => ({
              ...f,
              devices: f.devices.map((dv, i) => i === (f.activeDeviceIndex ?? 0) ? { ...dv, jobType: e.target.value } : dv),
            }))}
            className="h-[38px]"
            options={headerJobTypeOptionsFor("job_type", headerDevice?.jobType ?? "")}
          />
        </div>
      </div>
    </div>
  );
}

/** Side heading with a fading rule, used to split one card into sub-sections. */
function SubHeading({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-3 px-6 pt-4 sm:px-8">
      <span className="h-4 w-1 shrink-0 rounded-full bg-[#4361EE]" />
      <h3 className="shrink-0 text-[12px] font-bold uppercase tracking-wider text-[#3347B8]">{title}</h3>
      <span className="h-px flex-1 bg-gradient-to-r from-[#B3BFF6] to-transparent" />
    </div>
  );
}
/* ─── Linked Ticket Field ────────────────────────────────────────────
   - Locked read-only display when the invoice was created from a ticket push
     (relationship already established → cannot be changed here).
   - Searchable picker for standalone invoices: optional, blank when unset.
   Stores the ticket's stable primary key in details.ticketId (FK-safe) and its
   display number in details.ticketNo. */
function LinkedTicketField({ form, updateForm }: { form: InvoiceFormData; updateForm: (fn: (f: InvoiceFormData) => InvoiceFormData) => void }) {
  const { tickets } = useStore();
  const d = form.details;
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);

  const results = q.trim().length >= 1
    ? tickets.filter((t) => {
        const query = q.toLowerCase();
        return (
          (t.ticketNo || "").toLowerCase().includes(query) ||
          t.id.toLowerCase().includes(query) ||
          (t.customer || "").toLowerCase().includes(query) ||
          (t.phone || "").toLowerCase().includes(query)
        );
      }).slice(0, 8)
    : [];

  const selectTicket = (id: string, ticketNo: string) => {
    updateForm((f) => ({ ...f, details: { ...f.details, ticketId: id, ticketNo } }));
    setOpen(false);
    setQ("");
  };

  const clearTicket = () => {
    updateForm((f) => ({ ...f, details: { ...f.details, ticketId: "", ticketNo: "" } }));
  };

  // Locked: relationship established via Push-to-Invoice — read-only.
  if (d.ticketLocked && d.ticketId) {
    return (
      <div className="flex h-[38px] items-center gap-2 rounded-xl border border-border bg-muted/50 px-3">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[#EEF1FD] text-[#4361EE]"><Link2 className="h-3.5 w-3.5" /></span>
        <span className="flex-1 text-sm font-medium tabular-nums">{d.ticketNo || d.ticketId}</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200"><Check className="h-3 w-3" /> Linked</span>
      </div>
    );
  }

  // Selected (standalone) — show the chosen ticket with a clear button.
  if (d.ticketId) {
    return (
      <div className="flex h-[38px] items-center gap-2 rounded-xl border border-[#4361EE]/30 bg-[#EEF1FD]/40 px-3">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[#EEF1FD] text-[#4361EE]"><Link2 className="h-3.5 w-3.5" /></span>
        <span className="flex-1 text-sm font-medium tabular-nums">{d.ticketNo || d.ticketId}</span>
        <button type="button" onClick={clearTicket} className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted" aria-label="Remove linked ticket"><X className="h-3.5 w-3.5" /></button>
      </div>
    );
  }

  // Unlinked — optional searchable picker.
  return (
    <div className="relative">
      <Input
        value={q}
        onChange={(e: any) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder="Search a ticket to link (optional)"
        className="h-[38px]"
        iconLeft={<Search className="h-3.5 w-3.5" />}
      />
      {open && results.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-[240px] overflow-y-auto rounded-xl border border-border bg-card shadow-lg">
          {results.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTicket(t.id, t.ticketNo ?? t.id)}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition border-b border-border last:border-0 hover:bg-indigo-50/50"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE] text-[10px] font-bold tabular-nums">{(t.ticketNo ?? t.id).replace(/^T-?/i, "").slice(0, 3) || "T"}</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{t.ticketNo ?? t.id}</p>
                <p className="text-[10px] text-muted-foreground truncate">{t.customer}{t.device ? ` · ${t.device}` : ""}</p>
              </div>
            </button>
          ))}
        </div>
      )}
      {open && q.trim().length >= 1 && results.length === 0 && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 rounded-xl border border-border bg-card shadow-lg">
          <p className="text-center text-sm text-muted-foreground py-3">No tickets match &ldquo;{q}&rdquo;</p>
        </div>
      )}
    </div>
  );
}

/* ─── Line-item name field with inline inventory autocomplete ─────────
   The Item cell in the line-item table is inventory-aware: typing searches the
   Inventory Master (same store-scoped useStore().inventory, debounced) and
   shows matching items in a dropdown. Picking one binds the line to that master
   item (name / sku / price) via onPick — it never creates or mutates a master
   record. Free typing still works for non-inventory / manual lines. */
function LineItemNameInput({
  value,
  onChange,
  onPick,
  placeholder,
  onAddInventory,
  groupIds,
}: {
  /** Customer groups of the person billed (for group / promo prices in the list). */
  groupIds?: string[];
  value: string;
  onChange: (v: string) => void;
  onPick: (item: InventoryItem) => void;
  placeholder?: string;
  /** When provided, an "+ Add Inventory" action shows if a search yields no
   *  matching master item. The caller gates this on CAP.inventory.create. */
  onAddInventory?: (searchTerm: string) => void;
}) {
  const { inventory } = useStore();
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState(value);
  const wrapRef = useRef<HTMLDivElement>(null);

  // The results dropdown is portalled to <body> and positioned with fixed
  // coordinates measured from the input. The line-item table (and the whole
  // Inventory section card) is wrapped in `overflow-hidden rounded-*`, which
  // would otherwise CLIP an in-flow `absolute` dropdown — making the inline
  // search look broken. Portalling escapes that clipping/stacking context,
  // the same approach the shared InventorySearchBox uses.
  const anchorRef = useRef<HTMLDivElement>(null);
  // Flip the dropdown ABOVE the input when there's not enough room below, and
  // cap its height to the available space, so it never runs off the screen.
  const [rect, setRect] = useState<
    | { left: number; top: number; width: number; placement: "below" | "above"; maxHeight: number }
    | null
  >(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const measure = () => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const GAP = 6;
    const MARGIN = 12;
    const spaceBelow = window.innerHeight - r.bottom - GAP - MARGIN;
    const spaceAbove = r.top - GAP - MARGIN;
    const preferAbove = spaceBelow < 200 && spaceAbove > spaceBelow;
    const placement: "below" | "above" = preferAbove ? "above" : "below";
    const avail = placement === "above" ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(140, Math.min(320, avail));
    setRect({
      left: r.left,
      top: placement === "above" ? r.top - GAP : r.bottom + GAP,
      width: r.width,
      placement,
      maxHeight,
    });
  };

  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), 160);
    return () => clearTimeout(t);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // Clicks inside the portalled panel are not "outside" clicks.
      if ((target as HTMLElement)?.closest?.('[data-lineitem-search-panel="true"]')) return;
      if (wrapRef.current && !wrapRef.current.contains(target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const query = debounced.trim().toLowerCase();
  const results = useMemo(() => {
    if (query.length < 1) return [];
    return inventory
      .filter((item) =>
        item.active && (
          item.name.toLowerCase().includes(query) ||
          item.id.toLowerCase().includes(query) ||
          item.category.toLowerCase().includes(query) ||
          (item.hsnCode ? item.hsnCode.toLowerCase().includes(query) : false)
        )
      )
      .slice(0, 8);
  }, [inventory, query]);

  const hasQuery = query.length >= 1;
  const showList = open && results.length > 0;
  const showEmpty = open && hasQuery && results.length === 0;
  const panelOpen = showList || showEmpty;

  // Keep the floating panel aligned to the input while open, on scroll/resize.
  useLayoutEffect(() => {
    if (!panelOpen) return;
    measure();
    const onScroll = () => measure();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [panelOpen]);

  const panel =
    mounted && panelOpen && rect
      ? createPortal(
          <div
            data-lineitem-search-panel="true"
            className="fixed z-[60]"
            style={{
              left: Math.max(12, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 460) - 12)),
              top: rect.top,
              width: Math.max(rect.width, 460),
              transform: rect.placement === "above" ? "translateY(-100%)" : undefined,
            }}
          >
            {showList && (
              <div
                className="overflow-y-auto rounded-xl border border-border bg-card shadow-xl"
                style={{ maxHeight: rect.maxHeight }}
              >
                {results.map((item) => {
                  // Prefer the canonical `kind`; fall back to the legacy `type`
                  // for any un-migrated row so services are still recognised.
                  const isService = item.kind ? item.kind === "service" : item.type === "Service";
                  const available = item.currentStock - (item.reservedStock || 0);
                  const out = !isService && available <= 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => { e.preventDefault(); onPick(item); setOpen(false); }}
                      className="flex w-full items-center gap-3 border-b border-border px-3 py-2 text-left transition last:border-0 hover:bg-indigo-50/50"
                    >
                      {/* Part = blue Package · Service = amber Wrench */}
                      <span
                        className={cn(
                          "grid h-7 w-7 shrink-0 place-items-center rounded-lg",
                          isService ? "bg-amber-100 text-amber-600" : "bg-[#EEF1FD] text-[#4361EE]",
                        )}
                        title={isService ? "Service" : "Part / Product"}
                      >
                        {isService ? <Wrench className="h-3.5 w-3.5" /> : <Package className="h-3.5 w-3.5" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-[13px] font-semibold text-foreground">{item.name}</p>
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide",
                              isService ? "bg-amber-100 text-amber-700" : "bg-[#EEF1FD] text-[#4361EE]",
                            )}
                          >
                            {isService ? "Service" : "Part"}
                          </span>
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground"><span className="font-mono">{item.id}</span> · {item.category}</p>
                      </div>
                      <div className="ml-4 flex shrink-0 flex-col items-end">
                        <PriceTag price={unitPriceFor(item, { groupIds: groupIds })} className="text-[13px]" />
                        <span className={cn("text-[10px]", out ? "text-rose-500" : "text-muted-foreground")}>
                          {isService ? "Service" : out ? "Out of stock" : `Stock: ${available}`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            {showEmpty && (
              <div className="rounded-xl border border-border bg-card p-3.5 shadow-xl">
                <div className="flex flex-col items-center gap-1.5 text-center">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-muted text-muted-foreground"><PackageSearch className="h-4 w-4" /></span>
                  <p className="text-[13px] text-muted-foreground">
                    No inventory found for &ldquo;<span className="font-medium text-foreground">{debounced.trim()}</span>&rdquo;
                  </p>
                  {onAddInventory ? (
                    <button
                      type="button"
                      onMouseDown={(e) => { e.preventDefault(); onAddInventory(debounced.trim()); setOpen(false); }}
                      className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-[#4361EE] px-3.5 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[#3347B8]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add to Inventory
                    </button>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">Add it in the Inventory module first.</p>
                  )}
                </div>
              </div>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="relative" ref={wrapRef}>
      {/* Search-styled field: leading icon inside, text padded clear of it so
          the placeholder is never clipped. */}
      <div ref={anchorRef} className="flex h-9 items-center gap-2 rounded-xl border border-input bg-card px-2.5 transition-colors focus-within:border-[#4361EE] focus-within:ring-2 focus-within:ring-[#4361EE]/15">
        <Search className="h-4 w-4 shrink-0 text-[#4361EE]" />
        <input
          value={value}
          onChange={(e) => { onChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results.length > 0) { e.preventDefault(); onPick(results[0]); setOpen(false); }
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder={placeholder}
          className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-sm outline-none placeholder:text-muted-foreground focus:ring-0"
          autoComplete="off"
        />
      </div>
      {panel}
    </div>
  );
}

/* ─── Item ID (Unit ID) picker ────────────────────────────────────────
   Lists a SKU's in-stock unit IDs, oldest first. The panel is portalled and
   wider than the pill so the full code, date and FIFO tag are always readable. */
function UnitPicker({ value, options, onChange }: {
  value: string;
  options: { code: string; at: string }[];
  onChange: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const measure = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.max(r.width, 340);
    const openUp = window.innerHeight - r.bottom < 280 && r.top > window.innerHeight - r.bottom;
    setRect({
      left: Math.max(12, Math.min(r.left, window.innerWidth - width - 12)),
      width,
      top: openUp ? undefined : r.bottom + 4,
      bottom: openUp ? window.innerHeight - r.top + 4 : undefined,
    });
  };
  useLayoutEffect(() => {
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const fmt = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={value}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-1.5 rounded-xl border bg-card px-3 text-left transition-all",
          open ? "border-[#4361EE] ring-2 ring-[#4361EE]/15" : "border-input hover:border-[#4361EE]/40",
        )}
      >
        <span className="min-w-0 truncate font-mono text-[12px] font-semibold text-foreground">{value}</span>
        <span className="flex shrink-0 items-center gap-1">
          <ChevronDown strokeWidth={3} className={cn("h-4 w-4 text-[#4361EE]", open ? "rotate-180 transition-transform" : "rox-bob-down")} />
        </span>
      </button>
      {open && rect && createPortal(
        <>
          <div className="fixed inset-0 z-[10040]" onClick={() => setOpen(false)} />
          <div
            style={{ left: rect.left, width: rect.width, top: rect.top, bottom: rect.bottom }}
            className="fixed z-[10041] overflow-hidden rounded-xl border border-border bg-card shadow-[0_20px_50px_-12px_rgba(20,30,80,0.35)]"
          >
            <div className="border-b border-border bg-[#EEF1FD] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
              {options.length} unit{options.length !== 1 ? "s" : ""} in stock · oldest first
            </div>
            <div className="max-h-64 overflow-y-auto p-1">
              {options.map((u) => {
                const active = u.code === value;
                return (
                  <button
                    key={u.code}
                    type="button"
                    onClick={() => { onChange(u.code); setOpen(false); }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition",
                      active ? "bg-[#EEF1FD]" : "hover:bg-muted/60",
                    )}
                  >
                    <span className={cn("w-4 text-[12px] font-bold", active ? "text-[#4361EE]" : "text-transparent")}>✓</span>
                    <span className={cn("flex-1 whitespace-nowrap font-mono text-[13px] font-semibold", active ? "text-[#3347B8]" : "text-foreground")}>{u.code}</span>
                    <span className="whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">{fmt(u.at)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
/* ─── Step 3: Devices & Products (Multi-Device) ──────────────────────── */

/** section: "device" = device & job details (Products step), "inventory" = line items (Pricing step), "all" = both. */
function StepProducts({ form, updateForm, showErrors = false, section = "all", embedded = false, onPurchaseInventory }: { form: InvoiceFormData; updateForm: (fn: (f: InvoiceFormData) => InvoiceFormData) => void; showErrors?: boolean; section?: "device" | "inventory" | "all"; embedded?: boolean; onPurchaseInventory?: () => void }) {
  const { optionsFor: jobTypeOptionsFor } = useTicketFieldOptions();
  const { can } = usePermissions();
  const { inventoryStockLayers, inventory } = useStore();
  // Group / promo prices follow the customer being billed. The price is applied when
  // the item is ADDED; changing the customer later does not re-price lines already on the bill.
  const groupIds = useCustomerGroupIds(form.customer.customerId);
  const priceOf = (it: InventoryItem) => unitPriceFor(it, { groupIds }).price;
  const activeIdx = form.activeDeviceIndex;
  const activeDevice = form.devices[activeIdx] || form.devices[0];

  // "+ Add Category" from the Category dropdown (same dialog as the ticket wheel).
  const canAddCategory = allow(can, CAP.settings.deviceCategoryCreate);
  const [addCategoryOpen, setAddCategoryOpen] = useState(false);
  // Category options — reuse the same Settings-backed master used everywhere.
  const [categoryOptions, setCategoryOptions] = useState<{ id: string; label: string }[]>(
    () => getCachedCategories()?.map((c) => ({ id: c.id, label: c.label })) ?? []
  );
  useEffect(() => {
    let alive = true;
    loadDeviceCategories().then((cats) => {
      if (alive) setCategoryOptions(cats.map((c) => ({ id: c.id, label: c.label })));
    });
    return () => { alive = false; };
  }, []);
  // Inventory search popover (live search → add existing item as a line) and
  // the Add Inventory modal (create a NEW Inventory Master record) are two
  // DISTINCT workflows, tracked separately.
  const [showAddInventory, setShowAddInventory] = useState(false);
  const [addInventorySeed, setAddInventorySeed] = useState("");
  const searchWrapRef = useRef<HTMLDivElement>(null);

  const switchDevice = (idx: number) => updateForm((f) => ({ ...f, activeDeviceIndex: idx }));

  const addDevice = () => {
    updateForm((f) => ({
      ...f,
      devices: [...f.devices, createFormDevice()],
      activeDeviceIndex: f.devices.length,
    }));
  };

  const removeDevice = (idx: number) => {
    if (form.devices.length <= 1) return;
    updateForm((f) => {
      const updated = f.devices.filter((_, i) => i !== idx);
      const newIdx = f.activeDeviceIndex >= updated.length ? updated.length - 1 : f.activeDeviceIndex > idx ? f.activeDeviceIndex - 1 : f.activeDeviceIndex;
      return { ...f, devices: updated, activeDeviceIndex: newIdx };
    });
  };

  const setDeviceField = (key: string, value: string | undefined) => {
    updateForm((f) => ({
      ...f,
      devices: f.devices.map((d, i) => {
        if (i !== activeIdx) return d;
        // Changing category resets the dependent brand/model (+ their ids) on
        // THIS device only, so stale values can't survive a category switch.
        if (key === "category" && (d.category || "") !== (value || "")) {
          return { ...d, category: value as string, brand: "", brandId: undefined, model: "", modelId: undefined };
        }
        return { ...d, [key]: value };
      }),
    }));
  };


  const removePart = (partId: string) => {
    updateForm((f) => ({
      ...f,
      devices: f.devices.map((d, i) => i === activeIdx
        ? { ...d, parts: d.parts.filter((p) => p.id !== partId) }
        : d
      ),
    }));
  };

  const updatePart = (partId: string, key: string, value: any) => {
    updateForm((f) => ({
      ...f,
      devices: f.devices.map((d, i) => {
        if (i !== activeIdx) return d;
        return {
          ...d,
          parts: d.parts.map((p) => {
            if (p.id !== partId) return p;
            const updated = { ...p, [key]: value };
            updated.total = updated.qty * updated.price;
            updated.discount = 0;
            return updated;
          }),
        };
      }),
    }));
  };

  // A repair service lists the parts it normally uses. Adding the service also adds those
  // parts as ordinary part lines (qty 1, editable, removable), so stock is deducted through
  // the normal part flow. Parts already on the device are left alone, never doubled.
  const addAttachedParts = (service: InventoryItem) => {
    const wanted = (service.attachedParts ?? []).map((id) => inventory.find((i) => i.id === id)).filter((i): i is InventoryItem => !!i && i.active && (i.kind ?? "part") === "part");
    const fresh = wanted.filter((w) => !activeDevice.parts.some((p) => p.sku === w.id));
    if (fresh.length > 0) {
      updateForm((f) => ({
        ...f,
        devices: f.devices.map((d, i) => {
          if (i !== activeIdx) return d;
          const todo = fresh.filter((w) => !d.parts.some((p) => p.sku === w.id));
          return {
            ...d,
            parts: [...d.parts, ...todo.map((w) => {
              const { cost, costState } = resolveLinePartCost(w, inventoryStockLayers);
              const price = priceOf(w);
              return { id: genLineId(), name: w.name, sku: w.id, qty: 1, price, discount: 0, total: price, description: w.category, kind: "part" as const, cost, costState };
            })],
          };
        }),
      }));
      toast.info(`${fresh.length} part${fresh.length === 1 ? "" : "s"} used by this service ${fresh.length === 1 ? "was" : "were"} added`);
    }
    const short = fresh.filter((w) => w.trackStock !== false && w.currentStock - (w.reservedStock || 0) <= 0);
    if (short.length) toast.error(`Out of stock: ${short.map((w) => w.name).join(", ")}`);
  };
  // Bind an EXISTING line row to an inventory item picked from the inline
  // autocomplete in the Item cell. Fills name / sku / price / description from
  // the master (references it, never mutates it); keeps the row's current qty
  // and recomputes the total.
  const setLineFromInventory = (partId: string, item: InventoryItem) => {
    updateForm((f) => ({
      ...f,
      devices: f.devices.map((d, i) => {
        if (i !== activeIdx) return d;
        return {
          ...d,
          parts: d.parts.map((p) => {
            if (p.id !== partId) return p;
            // The inline Item autocomplete binds an existing master item to this
            // row. Resolve kind + internal valuation cost the same way Add Part /
            // Add Service do, so profitability classifies the line correctly.
            if (item.kind === "service") {
              const price = priceOf(item);
              const configured = item.costState === "configured" && typeof item.standardLabourCost === "number";
              return {
                ...p,
                name: item.name,
                sku: item.id,
                unitId: undefined,
                price,
                description: item.category,
                total: p.qty * price,
                kind: "service" as const,
                cost: configured ? (item.standardLabourCost as number) : undefined,
                costState: configured ? ("resolved" as const) : ("not_configured" as const),
              };
            }
            const { cost, costState } = resolveLinePartCost(item, inventoryStockLayers);
            return {
              ...p,
              name: item.name,
              sku: item.id,
              unitId: undefined,
              price: priceOf(item),
              description: item.category,
              total: p.qty * priceOf(item),
              kind: "part" as const,
              cost,
              costState,
            };
          }),
        };
      }),
    }));
  };

  // Add an EXISTING Inventory Master item to the active device as a line item.
  // If the same inventory item (matched by sku) is already on the device, bump
  // its quantity instead of adding a duplicate row — the master record is never
  // touched, only the invoice line.
  const addInventoryLine = (item: InventoryItem) => {
    // Loads the master's current Selling Price onto the line and resolves the
    // INTERNAL valuation cost (kind="part") — the cost is never shown to the
    // customer and never affects billed totals (inv-design §5.2 / FR-19).
    const { cost, costState } = resolveLinePartCost(item, inventoryStockLayers);
    updateForm((f) => ({
      ...f,
      devices: f.devices.map((d, i) => {
        if (i !== activeIdx) return d;
        const existing = d.parts.find((p) => p.sku && p.sku === item.id);
        if (existing) {
          return {
            ...d,
            parts: d.parts.map((p) =>
              p.id === existing.id
                ? { ...p, qty: p.qty + 1, total: (p.qty + 1) * p.price }
                : p
            ),
          };
        }
        return {
          ...d,
          parts: [
            ...d.parts,
            { id: genLineId(), name: item.name, sku: item.id, qty: 1, price: priceOf(item), discount: 0, total: priceOf(item), description: item.category, kind: "part", cost, costState },
          ],
        };
      }),
    }));
  };

  // Add Service (DISTINCT catalogue path) — add an EXISTING Repair Service /
  // Labour master item (kind="service") as a billed line. Loads the master's
  // Service Charge onto the line price and stamps the INTERNAL Standard Labour
  // Cost (or "not configured"). A service NEVER touches inventory quantity /
  // stock availability (inv-design §5.2 / FR-18). Billed totals are unchanged.
  const addServiceLine = (item: InventoryItem) => {
    const price = priceOf(item);
    const isNewLine = !activeDevice.parts.some((p) => p.sku && p.sku === item.id);
    const configured = item.costState === "configured" && typeof item.standardLabourCost === "number";
    updateForm((f) => ({
      ...f,
      devices: f.devices.map((d, i) => {
        if (i !== activeIdx) return d;
        const existing = d.parts.find((p) => p.sku && p.sku === item.id);
        if (existing) {
          return {
            ...d,
            parts: d.parts.map((p) =>
              p.id === existing.id
                ? { ...p, qty: p.qty + 1, total: (p.qty + 1) * p.price }
                : p
            ),
          };
        }
        return {
          ...d,
          parts: [
            ...d.parts,
            {
              id: genLineId(),
              name: item.name,
              sku: item.id,
              qty: 1,
              price,
              discount: 0,
              total: price,
              description: item.category,
              kind: "service",
              cost: configured ? (item.standardLabourCost as number) : undefined,
              costState: configured ? "resolved" : "not_configured",
            },
          ],
        };
      }),
    }));
    if (isNewLine) addAttachedParts(item);
  };
  // Add a NON-inventory, manual service / charge row (the free-text "Add Row").
  // A billed service line with no Inventory Master record and no internal cost —
  // the existing line-item architecture already supports free-text charges.
  const addService = () => {
    updateForm((f) => ({
      ...f,
      devices: f.devices.map((d, i) => i === activeIdx
        ? { ...d, parts: [...d.parts, { id: genLineId(), name: "", qty: 1, price: 0, discount: 0, total: 0, kind: "service" }] }
        : d
      ),
    }));
  };

  const deviceSubtotal = activeDevice.parts.reduce((s, p) => s + p.total, 0);

  // Item ID (Unit ID) per line. A SKU's in-stock units, oldest first (FIFO). A line
  // with no explicit pick shows the oldest free unit as its default; units chosen
  // on or defaulted to another line are not offered twice.
  const { serials } = useInventoryOps();
  const unitPlan = useMemo(() => {
    const bySku = new Map<string, { code: string; at: string }[]>();
    for (const s of serials) {
      if (s.status !== "in_stock" || !s.unitCode) continue;
      const arr = bySku.get(s.itemId) ?? [];
      arr.push({ code: s.unitCode, at: s.createdAt });
      bySku.set(s.itemId, arr);
    }
    bySku.forEach((arr) => arr.sort((a, b) => a.at.localeCompare(b.at) || a.code.localeCompare(b.code)));
    const picked = new Set<string>();
    form.devices.forEach((d) => d.parts.forEach((p) => { if (p.unitId) picked.add(p.unitId); }));
    const out = new Map<string, { options: { code: string; at: string }[]; value: string; isDefault: boolean }>();
    const taken = new Set<string>();
    activeDevice.parts.forEach((p) => {
      if (!p.sku || p.kind === "service") return;
      const all = bySku.get(p.sku) ?? [];
      const free = all.filter((u) => u.code === p.unitId || (!picked.has(u.code) && !taken.has(u.code)));
      const value = p.unitId && all.some((u) => u.code === p.unitId) ? p.unitId : (free[0]?.code ?? "");
      if (value) taken.add(value);
      out.set(p.id, { options: free, value, isDefault: !p.unitId });
    });
    return out;
  }, [serials, form.devices, activeDevice.parts]);

  return (
    <div className={section === "inventory" ? "w-full space-y-4" : embedded ? "" : "mx-auto max-w-5xl space-y-4"}>
      {/* Device Tabs */}
      <div className={section === "inventory" || embedded ? "" : "overflow-hidden rounded-2xl border border-black/15 bg-card shadow-card"}>
        {section !== "inventory" && !embedded && (
        <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-3.5 text-white sm:px-6">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><Package className="h-[18px] w-[18px]" /></span>
          <div>
            <h2 className="font-display text-base font-bold leading-tight">Device & Job Details</h2>
            <p className="text-[11.5px] font-medium text-white/80">What is being repaired, the warranty and the issue.</p>
          </div>
        </div>
        )}
        {section !== "inventory" && (
        <div className={cn("px-6 py-2.5 sm:px-8", embedded ? "pb-1" : "border-b border-border bg-[#F7F9FF]")}>
          <div className="flex items-center gap-3">
            <p className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Devices ({form.devices.length})</p>
            <div className="flex flex-1 items-center gap-1.5 overflow-x-auto">
              {form.devices.map((dev, idx) => {
              const label = [dev.brand, dev.model].filter(Boolean).join(" ") || `Device ${idx + 1}`;
              const isActive = idx === activeIdx;
              return (
                <div key={dev.id} className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => switchDevice(idx)}
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-medium transition-all",
                      isActive
                        ? "bg-[#4361EE] text-white shadow-sm"
                        : "bg-white border border-border text-muted-foreground hover:border-[#B3BFF6] hover:text-foreground"
                    )}
                  >
                    <span className={cn("grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold", isActive ? "bg-white/20 text-white" : "bg-muted text-muted-foreground")}>{idx + 1}</span>
                    <span className="max-w-[100px] truncate">{label}</span>
                    {isActive && form.devices.length > 1 && (
                      <span className="relative ml-0.5 flex h-2 w-2" title="Editing this device">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/70 motion-reduce:animate-none" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                      </span>
                    )}
                  </button>
                  {form.devices.length > 1 && (
                    <button type="button" onClick={() => removeDevice(idx)} className="grid h-5 w-5 place-items-center rounded-full text-rose-400 hover:text-rose-600 hover:bg-rose-50 transition">
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
            </div>
            <AddDeviceButton size="sm" onClick={addDevice} count={form.devices.length} />
          </div>
        </div>
        )}
        {/* Active Device Form */}
        <div className={section === "inventory" ? "space-y-2.5" : "relative px-6 pt-3 pb-3 sm:px-8 space-y-2.5"}>
          {section !== "inventory" && form.devices.length > 1 && <EditingFlash key={activeDevice.id} />}
          {section !== "inventory" && (<>
          {/* Device Details */}
          <div>
            
            <div className="grid grid-cols-1 gap-x-3 gap-y-2 md:grid-cols-3">
              <div className="space-y-1">
                <Label>Category</Label>
                <RSelect
                  value={activeDevice.category || ""}
                  onChange={(v) => setDeviceField("category", v)}
                  placeholder="Select category…"
                  searchable
                  addLabel="Add Category"
                  alwaysShowAddNew={canAddCategory}
                  onAddNew={canAddCategory ? () => setAddCategoryOpen(true) : undefined}
                  options={categoryOptions.map((c) => ({ label: c.label, value: c.id }))}
                  className="h-9"
                />
                {canAddCategory && (
                  <AddCategoryDialog
                    open={addCategoryOpen}
                    onClose={() => setAddCategoryOpen(false)}
                    onCreated={(item, all) => {
                      setCategoryOptions(all.map((c) => ({ id: c.id, label: c.label })));
                      setDeviceField("category", item.id);
                      setAddCategoryOpen(false);
                    }}
                  />
                )}
              </div>
              <DeviceBrandModelSelector
                brand={activeDevice.brand}
                model={activeDevice.model}
                categoryId={activeDevice.category || ""}
                brandId={activeDevice.brandId}
                modelId={activeDevice.modelId}
                onBrandChange={(v) => setDeviceField("brand", v)}
                onModelChange={(v) => setDeviceField("model", v)}
                onBrandIdChange={(v) => setDeviceField("brandId", v)}
                onModelIdChange={(v) => setDeviceField("modelId", v)}
              />
              {/* Second row: IMEI / Serial paired with Warranty (per the detail
                  layout — Warranty sits directly next to the identifier). */}
              {/* Single intelligent identifier field — auto-detects IMEI vs
                  Serial from the value. When pushed from a ticket the type is
                  copied (never re-inferred); editing the value recalculates it. */}
              <div className="space-y-1">
                <Label>{detectIdentifier(activeDevice.imei).label}</Label>
                <Input
                  value={activeDevice.imei}
                  onChange={(e: any) => {
                    const val = sanitizeIdentifierInput(e.target.value);
                    const nextType = resolveIdentifierType(val);
                    updateForm((f) => ({
                      ...f,
                      devices: f.devices.map((d, i) => i === activeIdx
                        ? { ...d, imei: val, imeiType: nextType }
                        : d
                      ),
                    }));
                  }}
                  placeholder={IDENTIFIER_PLACEHOLDER}
                  maxLength={16}
                  className="h-9 font-mono"
                  autoComplete="off"
                />
              </div>
              {/* Warranty — moved beside IMEI / Serial. Same underlying logic
                  (value + duration → `warranty` label); only the placement and
                  the centered value alignment changed. */}
              {/* Warranty is MANDATORY. When the user tries to advance without a
                  value + duration, `showErrors` turns the field red (matching
                  the Lead form). A value of 0 is VALID (e.g. "0 Days"). */}
              {(() => {
                const warrantyValueInvalid = showErrors && activeDevice.warrantyValue.trim() === "";
                const warrantyUnitInvalid = showErrors && !activeDevice.warrantyUnit;
                const warrantyInvalid = warrantyValueInvalid || warrantyUnitInvalid;
                return (
              <div className="space-y-1">
                <Label>Warranty <span className="rox-req text-rose-500">*</span></Label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    data-filled={String(activeDevice.warrantyValue.trim() !== "")}
                    aria-invalid={warrantyValueInvalid || undefined}
                    value={activeDevice.warrantyValue}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9]/g, "");
                      updateForm((f) => ({
                        ...f,
                        devices: f.devices.map((d, i) => i === activeIdx
                          ? { ...d, warrantyValue: val, warranty: val !== "" && d.warrantyUnit ? `${val} ${d.warrantyUnit.charAt(0).toUpperCase() + d.warrantyUnit.slice(1)}` : "" }
                          : d
                        ),
                      }));
                    }}
                    placeholder="0"
                    className={cn(
                      "h-9 w-[72px] rounded-xl border bg-card px-2.5 text-center text-sm font-medium text-foreground outline-none transition-all duration-150",
                      warrantyValueInvalid
                        ? "border-rose-300 focus:border-rose-400 focus:ring-2 focus:ring-rose-200/40"
                        : "border-input hover:border-[#4361EE]/40 focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15"
                    )}
                  />
                  <div className="flex-1">
                    <Select className={cn("h-9", warrantyUnitInvalid && "border-rose-300 focus:border-rose-400 focus:ring-2 focus:ring-rose-200/40")} value={activeDevice.warrantyUnit} onChange={(e: any) => {
                      const unit = e.target.value;
                      updateForm((f) => ({
                        ...f,
                        devices: f.devices.map((d, i) => i === activeIdx
                          ? { ...d, warrantyUnit: unit, warranty: d.warrantyValue !== "" && unit ? `${d.warrantyValue} ${unit.charAt(0).toUpperCase() + unit.slice(1)}` : "" }
                          : d
                        ),
                      }));
                    }} placeholder="Duration" options={[
                      { label: "Days", value: "days" },
                      { label: "Months", value: "months" },
                      { label: "Years", value: "years" },
                    ]} />
                  </div>
                </div>
                {warrantyInvalid && (
                  <p className="text-[11px] font-medium text-rose-500">Enter a warranty value and select a duration.</p>
                )}
              </div>
                );
              })()}
              {/* Notes — moved up into the Device Details row alongside IMEI /
                  Serial and Warranty (per the detail layout). Same field, same
                  data + persistence; only its placement changed. */}
              <div className="flex flex-col space-y-1 md:row-span-2 md:mt-1.5">
                <Label>Notes <InfoHint className="ml-1 align-middle">Printed in the Notes box on the invoice. Leave empty to print no note. Terms, warranty and footer always come from Settings, Printing.</InfoHint></Label>
                <Textarea value={activeDevice.notes} onChange={(e: any) => setDeviceField("notes", e.target.value)} placeholder="Optional notes" rows={1} className="min-h-0 flex-1 basis-0 resize-none rounded-xl border-zinc-900 bg-[#FFFDE7] hover:border-black focus:border-black focus:ring-black/10" />
              </div>
              <div className="space-y-1">
                <Label>Issue</Label>
                {/* Same multi-select issue picker as the ticket form (search,
                    pick several, "+ Create" new) — compact so it sits in the
                    h-9 row and grows only when pills wrap. */}
                <IssueSelector
                  value={activeDevice.issue}
                  onChange={(v) => setDeviceField("issue", v)}
                  animatedPlaceholder
                  fieldClassName="h-9 min-h-9 max-h-9 flex-nowrap overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden gap-1 px-2 py-[5px] rounded-xl border-zinc-900 bg-[#FFF4F5] hover:border-black focus-within:border-black focus-within:ring-black/10"
                  pillClassName="shrink-0 whitespace-nowrap gap-1 bg-rose-100 px-2 py-0 text-[12px] leading-[22px] text-rose-700 ring-rose-300/70"
                  pillRemoveClassName="hover:bg-rose-600/15"
                  inputClassName="h-[22px] min-w-[90px] shrink-0 leading-[22px] text-[13px]"
                />
              </div>
              {/* Technician is NOT entered here — it's internal attribution,
                  carried from the ticket and editable later in View Invoice
                  (and never printed). */}
              {/* Estimate — a reference value carried from the ticket (or ₹0),
                  editable here. Whether it's billed is chosen on the Pricing
                  step ("Add estimate"). */}
              <div className="space-y-1">
                <Label>Estimate <span className="font-normal text-muted-foreground">(reference)</span></Label>
                <Input
                  value={activeDevice.estimateValue}
                  onChange={(e: any) => setDeviceField("estimateValue", e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="0"
                  inputMode="numeric"
                  className="h-9 tabular-nums pl-8 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [appearance:textfield]"
                  iconLeft={<IndianRupee className="h-3.5 w-3.5" />}
                />
              </div>
            </div>
          </div>

          </>)}
          {section !== "device" && (<>

          {/* INVENTORY COST — the primary working area of the Products step.
              FOUR DISTINCT actions live here (inv-design §5.2):
                • Add Part    → live search over kind="part" master items →
                  select → qty → loads Selling Price onto the line and resolves
                  the INTERNAL valuation cost (addInventoryLine).
                • Add Service → DISTINCT live search over kind="service" master
                  items → loads Service Charge + internal Standard Labour Cost;
                  NO inventory-quantity effect (addServiceLine).
                • Add Row     → a manual, non-catalogue service charge, a
                  free-text billed line with no master record (addService).
                • Add Inventory → opens the canonical Inventory Master create
                  form (AddInventoryModal) → creates a REAL master record; the
                  new item is then findable in search and can be added as a line.
              Master creation is NEVER the same action as adding a line item;
              internal cost/kind never affect billed totals (FR-19). */}
          <div className="overflow-hidden rounded-2xl border-2 border-zinc-300 bg-gradient-to-b from-[#4361EE]/[0.05] to-transparent shadow-sm">
            {/* Section header — clean, professional ERP inventory workspace. */}
            <div className="flex flex-col gap-2.5 rounded-t-2xl bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-4 py-3 text-white sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/30">
                  <Package className="h-[18px] w-[18px]" />
                </span>
                <div>
                  <p className="text-[13px] font-bold uppercase tracking-wider text-white">Inventory</p>
                  <p className="text-[11px] font-medium text-white/80">
                    {activeDevice.parts.length > 0
                      ? `${activeDevice.parts.length} line item${activeDevice.parts.length !== 1 ? "s" : ""} · ${formatINR(deviceSubtotal)}`
                      : "Search the inventory to bill items on this invoice"}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
                {/* ONE unified live search over BOTH parts and services. Results show a
                    Part/Service tag; on select the item's `kind` routes it to the part vs
                    service line builder (a service never touches stock). */}
                <div className="relative z-30 w-full min-w-0 sm:w-[320px] lg:w-[300px] xl:w-[340px]" ref={searchWrapRef}>
                  <InventorySearchBox
                    groupIds={groupIds}
                    compact
                    autoFocus={false}
                    placeholder="Search by name, SKU, category or HSN…"
                    onSelect={(item) => {
                      if (item.kind === "service") addServiceLine(item);
                      else addInventoryLine(item);
                    }}
                    onAddInventory={(term) => {
                      // Empty-state "+ Add Inventory" — only when the user can create inventory.
                      if (allow(can, CAP.inventory.create)) {
                        setAddInventorySeed(term);
                        setShowAddInventory(true);
                      }
                    }}
                  />
                </div>
                {/* Add Inventory (create a master record) — only when the user
                    holds an inventory create capability. Search/select stays
                    available to any invoice user regardless. Add Row (a manual
                    free-text line) lives INSIDE the line-item box below. */}
                {onPurchaseInventory && (
                  <Can permission={CAP.inventory.purchase}>
                    <Button size="sm" className="shrink-0 whitespace-nowrap bg-none bg-white/15 text-white shadow-none ring-1 ring-inset ring-white/40 hover:bg-white/25" onClick={onPurchaseInventory}>
                      <ShoppingCart className="h-3.5 w-3.5" /> Purchase Inventory
                    </Button>
                  </Can>
                )}
                <Can permission={CAP.inventory.create}>
                  <Button size="sm" className="shrink-0 whitespace-nowrap bg-none bg-white text-[#3347B8] shadow-sm hover:bg-[#EEF1FD]" onClick={() => { setAddInventorySeed(""); setShowAddInventory(true); }}>
                    <Plus className="h-3.5 w-3.5" /> Add New Inventory
                  </Button>
                </Can>
              </div>
            </div>

            <div className="px-4 py-3 sm:px-5">
              {/* ONE unified live search over BOTH parts and services (no kind
                  filter). The result rows carry a Part/Service icon + tag; on
                  select we route by item.kind to the correct line builder —
                  a service loads its Service Charge + internal labour cost and
                  never touches stock, a part loads SP + resolves valuation cost. */}

              {/* Line-item workspace */}
              {activeDevice.parts.length === 0 ? (
                // Empty state — compact prompt only. The actions live in the
                // section header above, so we DON'T repeat the search/create
                // buttons here; the prompt is a one-click way to open search.
                // "Add Row" (a manual free-text line) lives INSIDE this box so
                // it reads as part of the line-item workspace, not a header tool.
                <div className="grid grid-cols-1 divide-dashed divide-[#4361EE]/20 rounded-xl border border-dashed border-[#4361EE]/30 bg-card/60 sm:grid-cols-2 sm:divide-x">
                  <button
                    type="button"
                    onClick={() => searchWrapRef.current?.querySelector("input")?.focus()}
                    className="flex min-h-[112px] w-full items-center justify-center gap-2.5 rounded-l-xl px-4 py-8 text-center transition hover:bg-[#EEF1FD]/40"
                  >
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]">
                      <Search className="h-4 w-4" />
                    </span>
                    <span className="text-left">
                      <span className="block text-[13px] font-semibold text-foreground">No items added yet</span>
                      <span className="block text-[11px] text-muted-foreground">Click to search the inventory and add an item.</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={addService}
                    className="flex min-h-[112px] w-full items-center justify-center gap-1.5 rounded-r-xl px-4 py-8 text-[13px] font-medium text-[#4361EE] transition hover:bg-[#EEF1FD]/60"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Row
                  </button>
                </div>
              ) : (
                <div className="overflow-hidden rounded-xl border border-[#4361EE]/25 bg-card shadow-[0_6px_20px_-14px_rgba(67,97,238,0.45)]">
                  {/* Table header */}
                  <div className="hidden grid-cols-[28px_minmax(0,2fr)_minmax(170px,0.9fr)_84px_124px_100px_36px_64px] gap-2 border-b border-[#4361EE]/15 bg-[#EEF1FD] px-3 py-2 sm:grid">
                    <span />
                    <span className="text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">SKU / Name</span>
                    <span className="pl-2.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Item ID</span>
                    <span className="pl-2.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Qty</span>
                    <span className="pl-2.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Price</span>
                    <span className="text-right text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Total</span>
                    <span />
                    <span className="whitespace-nowrap text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">New row</span>
                  </div>
                  {activeDevice.parts.map((item, idx) => (
                    <div key={item.id} className="group grid grid-cols-1 gap-2 border-t border-[#4361EE]/10 px-3 py-3 transition first:border-t-0 hover:bg-[#F5F7FF] sm:grid-cols-[28px_minmax(0,2fr)_minmax(170px,0.9fr)_84px_124px_100px_36px_64px] sm:items-start sm:gap-2">
                      <span className="hidden h-6 w-6 place-items-center rounded-md bg-[#EEF1FD] text-[10px] font-bold text-[#4361EE] sm:mt-1.5 sm:grid">{idx + 1}</span>
                      <div className="space-y-1 sm:space-y-0">
                        <Label className="sm:hidden">SKU / Name</Label>
                        <LineItemNameInput groupIds={groupIds}
                          value={item.name}
                          onChange={(v) => updatePart(item.id, "name", v)}
                          onPick={(inv) => { setLineFromInventory(item.id, inv); if (inv.kind === "service") addAttachedParts(inv); }}
                          placeholder="SKU / Name"
                          onAddInventory={allow(can, CAP.inventory.create) ? (term) => { setAddInventorySeed(term); setShowAddInventory(true); } : undefined}
                        />
                        {item.sku && item.kind !== "service" && <p className="mt-3 truncate text-left pl-[35px] font-mono text-[12.5px] font-bold tracking-wide text-[#4361EE]" title={`SKU ${item.sku}`}>SKU · {item.sku}</p>}
                      </div>
                      <div className="space-y-1 sm:space-y-0 sm:pl-2.5">
                        <Label className="sm:hidden">Item ID</Label>
                        {(() => {
                          const plan = unitPlan.get(item.id);
                          if (!plan || plan.options.length === 0) {
                            return (
                              <div className="flex h-9 items-center rounded-xl border border-dashed border-input bg-muted/30 px-3 text-[12px] font-medium text-muted-foreground" title={item.sku && item.kind !== "service" ? "No Unit IDs in stock for this SKU" : "Pick a SKU first"}>
                                {item.sku && item.kind !== "service" ? "No unit IDs" : "—"}
                              </div>
                            );
                          }
                          return (
                            <UnitPicker
                              value={plan.value}
                              options={plan.options}
                              onChange={(code) => updatePart(item.id, "unitId", code)}
                            />
                          );
                        })()}
                      </div>
                      <div className="space-y-1 sm:space-y-0 sm:pl-2.5">
                        <Label className="sm:hidden">Qty</Label>
                        <NumericInput value={item.qty} onChange={(v) => updatePart(item.id, "qty", v)} min={1} className="h-9 px-2 text-center tabular-nums" />
                      </div>
                      <div className="space-y-1 sm:space-y-0 sm:pl-2.5">
                        <Label className="sm:hidden">Price</Label>
                        <NumericInput value={item.price} onChange={(v) => updatePart(item.id, "price", v)} iconLeft={<span className="text-[13px]">₹</span>} className="h-9" />
                      </div>
                      <div className="space-y-1 sm:space-y-0">
                        <Label className="sm:hidden">Total</Label>
                        <div className="flex h-9 items-center justify-end rounded-xl border border-[#4361EE]/20 bg-[#EEF1FD]/60 px-3 text-sm font-bold tabular-nums text-[#3347B8] sm:border-0 sm:bg-transparent sm:px-0">{formatINR(item.total)}</div>
                      </div>
                      <div className="flex items-center justify-end sm:h-9">
                        <button onClick={() => removePart(item.id)} className="grid h-9 w-9 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600" aria-label="Remove line item"><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                      <div className="flex items-center sm:h-9 sm:justify-center">
                        <button type="button" onClick={addService} title="Add row" aria-label="Add row" className="grid h-8 w-8 place-items-center rounded-full border-2 border-[#4361EE] text-[#4361EE] transition hover:bg-[#4361EE] hover:text-white">
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {/* Device subtotal sits right under the rows, inside the box. */}
                  <div className="flex justify-end border-t border-[#4361EE]/15 bg-[#F5F7FF] px-3 py-2">
                    <div className="rounded-xl border border-[#4361EE]/30 bg-white px-4 py-1.5 text-sm shadow-sm">
                      <span className="text-muted-foreground">Device Subtotal: </span>
                      <span className="font-bold tabular-nums text-[#3347B8]">{formatINR(deviceSubtotal)}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
          </>)}
        </div>
      </div>
      {section !== "device" && <>
      {/* Add Inventory modal — creates a canonical Inventory Master record and,
          on success, adds it to this device as a line item so the user doesn't
          have to search for what they just created. */}
      <AddInventoryModal
        open={showAddInventory}
        onClose={() => setShowAddInventory(false)}
        initialName={addInventorySeed}
        onCreated={(item) => addInventoryLine(item)}
      />
      </>}
    </div>
  );
}

/* ─── Step 4: Pricing ────────────────────────────────────────────────── */

function StepPricing({ form, updateForm, totals, onNext, nextLabel, onPurchaseInventory, isEdit, printData, previewOpen, onTogglePreview, onSubmit, onSaveDraft, savingDraft, isFinal }: { onSaveDraft: () => void; savingDraft: boolean; onTogglePreview: () => void; isEdit: boolean; printData: PrintDocumentData | null; previewOpen: boolean; onSubmit: () => void; isFinal: boolean; form: InvoiceFormData; updateForm: (fn: (f: InvoiceFormData) => InvoiceFormData) => void; totals: { subtotal: number; partsTotal: number; repairCost: number; estimateTotal: number; discount: number; sgst: number; cgst: number; sgstRate: number; cgstRate: number; gstRate: number; tax: number; total: number } ; onNext: () => void; nextLabel: string; onPurchaseInventory: () => void }) {
  const { settings } = useStoreSettings();
  const { updateDeviceStatus, invoices } = useStore();
  const { accounts: cbAccounts } = useCashBank();
  const gstPresets = settings.invoiceGstRates?.length ? settings.invoiceGstRates : [0, 12, 18];
  const paymentModeOptions = [
    { label: "Select payment mode…", value: "" },
    ...settings.invoicePaymentModes.map((m) => ({ label: PAYMENT_MODE_LABEL[m] ?? titleCase(m), value: m })),
  ];
  const p = form.pricing;
  const d = form.details;
  const [customGst, setCustomGst] = useState(!gstPresets.includes(p.gstRate));
  const [customRaw, setCustomRaw] = useState(String(p.gstRate));
  const [customFocused, setCustomFocused] = useState(false);

  // Per-device pricing context. The device pills mirror the Products step so
  // the user can switch devices here and set each device's Repair Status; the
  // Repair Status control edits the ACTIVE device only. Status / Payment / GST
  // and the Grand Total remain invoice-level. Single-device invoices behave
  // exactly as before (the pills row simply isn't rendered).
  const multiDevice = form.devices.length > 1;
  const activeIdx = form.activeDeviceIndex;
  const activeDevice = form.devices[activeIdx] || form.devices[0];
  const activeDeviceSubtotal = activeDevice ? activeDevice.parts.reduce((s, li) => s + li.total, 0) : 0;
  const activeDeviceLabel = activeDevice
    ? ([activeDevice.brand, activeDevice.model].filter(Boolean).join(" ") || `Device ${activeIdx + 1}`)
    : "";
  const switchDevice = (idx: number) => updateForm((f) => ({ ...f, activeDeviceIndex: idx }));
  // Toggle whether the ACTIVE device's estimate (reference) is billed.
  const toggleActiveEstimate = () => updateForm((f) => ({
    ...f,
    devices: f.devices.map((dev, i) => i === activeIdx ? { ...dev, includeEstimate: !dev.includeEstimate } : dev),
  }));
  const ticketId = form.details.ticketId;
  const ticketHasInvoice = !!ticketId && invoices.some((inv) => inv.ticketId === ticketId);
  // Effective Repair Status for the active device (falls back to the invoice
  // default when the device hasn't got its own yet).
  const activeStatus: TicketStatus = activeDevice?.repairStatus ?? d.repairStatus;
  // Set the active device's Repair Status: mirror on the form AND update the
  // real ticket device (so the ticket, activity log + linked invoices sync).
  const setActiveStatus = (next: TicketStatus) => {
    updateForm((f) => ({
      ...f,
      details: { ...f.details, repairStatus: next },
      devices: f.devices.map((x, i) => (i === activeIdx ? { ...x, repairStatus: next } : x)),
    }));
    if (ticketId && activeDevice?.ticketDeviceId) {
      void updateDeviceStatus(ticketId, activeDevice.ticketDeviceId, next);
    }
  };

  return (
    <div className="space-y-5">
      {/* Device pills — same pattern as the Products step. Lets the user switch
          devices and set each device's Repair Status. Read-only switching (add /
          remove devices lives in the Products step). */}
      {multiDevice && (
        <div className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-black/15 bg-card px-4 py-2.5 shadow-card">
          <p className="shrink-0 pr-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Device</p>
          {form.devices.map((dev, idx) => {
            const label = [dev.brand, dev.model].filter(Boolean).join(" ") || `Device ${idx + 1}`;
            const isActive = idx === activeIdx;
            return (
              <button
                key={dev.id}
                type="button"
                onClick={() => switchDevice(idx)}
                className={cn(
                  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-medium transition-all",
                  isActive
                    ? "bg-[#4361EE] text-white shadow-sm"
                    : "bg-white border border-border text-muted-foreground hover:border-[#B3BFF6] hover:text-foreground"
                )}
              >
                <span className={cn("grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold", isActive ? "bg-white/20 text-white" : "bg-muted text-muted-foreground")}>{idx + 1}</span>
                <span className="max-w-[110px] truncate">{label}</span>
              </button>
            );
          })}
        </div>
      )}

      <StepProducts section="inventory" form={form} updateForm={updateForm} onPurchaseInventory={onPurchaseInventory} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-stretch">
        {/* Pricing & payment settings */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-black/15 bg-card shadow-card">
          <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-3.5 text-white">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><IndianRupee className="h-[18px] w-[18px]" /></span>
            <div>
              <h2 className="font-display text-base font-bold leading-tight">Pricing & Payment</h2>
              <p className="text-[11.5px] font-medium text-white/80">Discount, tax, payment mode and status.</p>
            </div>
          </div>
          <div className="bg-[#F7F9FF] p-5">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Status</Label>
          {d.documentType === "proforma" ? (
            // A Proforma is a NON-financial commercial document — it never carries
            // a payment status (Paid/Sent/Overdue…). Show a fixed, read-only label
            // instead of the financial status selector.
            <div className="flex h-11 items-center rounded-xl border border-border bg-muted/50 px-3 text-sm font-medium text-[#3347D6]">
              Proforma Invoice (non-financial)
            </div>
          ) : (
            <Select value={d.status} onChange={(e: any) => updateForm((f) => ({ ...f, details: { ...f.details, status: e.target.value } }))} options={[
              { label: "Draft", value: "draft" }, { label: "Sent", value: "sent" }, { label: "Paid", value: "paid" },
              { label: "Partial", value: "partial" }, { label: "Overdue", value: "overdue" }, { label: "Cancelled", value: "cancelled" },
            ]} />
          )}
        </div>
        <div className="space-y-1.5">
          <Label>Mode of Payment{(d.status === "paid" || d.status === "partial") && <span className="rox-req text-rose-500"> *</span>}</Label>
          <Select required={d.status === "paid" || d.status === "partial"} value={p.paymentMode} onChange={(e: any) => updateForm((f) => ({ ...f, pricing: { ...f.pricing, paymentMode: e.target.value } }))} options={paymentModeOptions} />
        </div>
        {(d.status === "paid" || d.status === "partial") && d.documentType !== "proforma" && (
          <div className="space-y-1.5">
            <Label>Received in account<InfoHint className="ml-1.5">Pick the bank account or cash box this payment went into so Cash &amp; Bank stays true. Leave on Automatic: cash goes to Cash in hand, anything else shows as Unlinked until you move it.</InfoHint></Label>
            <Select value={p.accountId ?? ""} onChange={(e: any) => updateForm((f) => ({ ...f, pricing: { ...f.pricing, accountId: e.target.value } }))}
              options={[{ label: "Automatic", value: "" }, ...cbAccounts.filter((a) => a.active).map((a) => ({ label: a.name, value: a.id }))]} />
          </div>
        )}
        <div className="space-y-1.5"><Label>Discount (flat amount)</Label><NumericInput value={p.discount} onChange={(v) => updateForm((f) => ({ ...f, pricing: { ...f.pricing, discount: v } }))} iconLeft={<span className="text-[13px]">₹</span>} /></div>
        <div className="space-y-1.5">
          <Label>{multiDevice ? `Repair Status — ${activeDeviceLabel}` : "Repair Status"}</Label>
          <StatusPillSelect
            value={activeStatus}
            onChange={(v) => setActiveStatus(v)}
            blockedStatuses={!ticketHasInvoice && activeStatus !== "repaired_collected" ? ["repaired_collected"] : undefined}
            blockedReason="Create an invoice before selecting Repaired & Collected"
          />
        </div>
        <div className="space-y-1.5">
          <Label>GST Rate</Label>
          <div className="flex items-center gap-1.5">
            {gstPresets.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => { updateForm((f) => ({ ...f, pricing: { ...f.pricing, gstRate: rate } })); setCustomGst(false); }}
                className={cn(
                  "flex-1 rounded-lg px-2 py-2 text-[12px] font-semibold transition-all text-center",
                  p.gstRate === rate && !customGst
                    ? "bg-[#4361EE] text-white shadow-sm"
                    : "bg-muted text-muted-foreground hover:bg-[#EEF1FD] hover:text-[#4361EE]"
                )}
              >
                {rate}%
              </button>
            ))}
            <button
              type="button"
              onClick={() => { setCustomGst(true); setCustomRaw(String(p.gstRate)); }}
              className={cn(
                "flex-1 rounded-lg px-2 py-2 text-[12px] font-semibold transition-all text-center",
                customGst
                  ? "bg-[#4361EE] text-white shadow-sm"
                  : "bg-muted text-muted-foreground hover:bg-[#EEF1FD] hover:text-[#4361EE]"
              )}
            >
              Custom
            </button>
          </div>
          {customGst && (
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={customFocused ? customRaw : String(p.gstRate)}
                onFocus={() => { setCustomFocused(true); setCustomRaw(String(p.gstRate)); }}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9.]/g, "");
                  setCustomRaw(raw);
                  const v = parseFloat(raw);
                  if (!isNaN(v) && v >= 0 && v <= 100) {
                    updateForm((f) => ({ ...f, pricing: { ...f.pricing, gstRate: v } }));
                  } else if (raw === "" || raw === ".") {
                    updateForm((f) => ({ ...f, pricing: { ...f.pricing, gstRate: 0 } }));
                  }
                }}
                onBlur={() => setCustomFocused(false)}
                placeholder="Total GST %"
                className="h-9 w-24 rounded-lg border border-border bg-card px-2.5 text-sm font-medium tabular-nums text-center focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
              />
              <span className="text-[11px] text-muted-foreground">% → SGST {totals.sgstRate}% + CGST {totals.cgstRate}%</span>
            </div>
          )}
        </div>
        {/* Add estimate? — fills the slot beside GST Rate, matching the other
            fields' height/style. The Estimate is a REFERENCE from the ticket
            (set on the Products step); turning this on INCLUDES it in the total.
            The explanation lives in the (i) tooltip to keep the row compact. */}
        {activeDevice && (
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1">
              Estimate{multiDevice ? ` — ${activeDeviceLabel}` : ""}
              <span
                className="group/est relative inline-flex cursor-help items-center text-muted-foreground"
                tabIndex={0}
              >
                <Info className="h-3.5 w-3.5" />
                <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 w-56 -translate-x-1/2 rounded-lg bg-foreground px-2.5 py-1.5 text-[11px] font-normal leading-snug text-background opacity-0 shadow-lg transition-opacity group-hover/est:opacity-100 group-focus/est:opacity-100">
                  A reference amount carried from the ticket. It isn&apos;t billed unless you include it here — turn it on to add it to the total.
                </span>
              </span>
            </Label>
            <button
              type="button"
              onClick={() => toggleActiveEstimate()}
              aria-pressed={!!activeDevice.includeEstimate}
              className={cn(
                "flex h-11 w-full items-center gap-2.5 rounded-xl border px-3.5 text-left transition",
                activeDevice.includeEstimate
                  ? "border-[#4361EE] bg-[#EEF1FD]/60"
                  : "border-input bg-card hover:border-[#4361EE]/40",
              )}
            >
              <Checkbox checked={!!activeDevice.includeEstimate} onChange={() => toggleActiveEstimate()} aria-label="Include estimate in the bill" />
              <span className="flex-1 text-[13px] font-medium text-foreground">Include estimate</span>
              <span className={cn("shrink-0 text-sm font-semibold tabular-nums", activeDevice.includeEstimate ? "text-[#3347D6]" : "text-muted-foreground")}>
                {formatINR(Number(activeDevice.estimateValue) || 0)}
              </span>
            </button>
          </div>
        )}
      </div>
          </div>
        </div>
        {/* Running bill summary + Create — same height as Pricing & Payment */}
        <div className="flex min-w-0">
        <div className="flex w-full flex-col overflow-hidden rounded-2xl border border-black/15 bg-card shadow-card">
          <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-3.5 text-white">
            <h2 className="font-display text-base font-bold leading-tight">Bill summary</h2>
            <span className="text-[11px] font-semibold text-white/80">{multiDevice ? `${form.devices.length} devices` : "Live total"}</span>
          </div>
          <div className="flex flex-1 flex-col p-5">
        <div className="space-y-2 text-sm">
          {multiDevice && activeDevice && (
            <div className="flex justify-between border-b border-border/60 pb-2"><span className="text-muted-foreground">{activeDeviceLabel} subtotal</span><span className="tabular-nums font-medium">{formatINR(activeDeviceSubtotal)}</span></div>
          )}
          {/* Billed components of the subtotal: Parts, plus Estimate (when the
              invoicer opted in) and any Repair Cost. Shown as separate lines
              when there's more than parts, so the breakdown is clear. */}
          {(totals.estimateTotal > 0 || totals.repairCost > 0) && (
            <div className="flex justify-between"><span className="text-muted-foreground">Parts &amp; Services</span><span className="tabular-nums font-medium">{formatINR(totals.partsTotal)}</span></div>
          )}
          {totals.estimateTotal > 0 && (
            <div className="flex justify-between"><span className="text-muted-foreground">Estimate</span><span className="tabular-nums font-medium">{formatINR(totals.estimateTotal)}</span></div>
          )}
          {totals.repairCost > 0 && (
            <div className="flex justify-between"><span className="text-muted-foreground">Repair Cost</span><span className="tabular-nums font-medium">{formatINR(totals.repairCost)}</span></div>
          )}
          <div className="flex justify-between"><span className="text-muted-foreground">{multiDevice ? "Invoice Subtotal" : "Subtotal"}</span><span className="tabular-nums font-medium">{formatINR(totals.subtotal)}</span></div>
          {totals.discount > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Discount</span><span className="tabular-nums text-emerald-600">-{formatINR(totals.discount)}</span></div>}
          {totals.sgst > 0 && <div className="flex justify-between"><span className="text-muted-foreground">SGST ({totals.sgstRate}%)</span><span className="tabular-nums">{formatINR(totals.sgst)}</span></div>}
          {totals.cgst > 0 && <div className="flex justify-between"><span className="text-muted-foreground">CGST ({totals.cgstRate}%)</span><span className="tabular-nums">{formatINR(totals.cgst)}</span></div>}
          <div className="flex justify-between border-t border-border pt-2 text-base font-bold"><span>{multiDevice ? "Grand Total" : "Total"}</span><span className="tabular-nums brand-gradient-text">{formatINR(totals.total)}</span></div>
        </div>
        {!isFinal && (
          <div className="mt-auto pt-5">
            <Button size="lg" onClick={onNext} className="w-full justify-center">{nextLabel} <ArrowRight className="h-4 w-4" /></Button>
          </div>
        )}
      </div>
        </div>
        </div>
      </div>
      {/* Print preview band (replaces the old Review section) with Create Invoice on the right */}
      <PrintPreviewBand open={previewOpen} onToggle={onTogglePreview} data={printData} form={form} isEdit={isEdit} isFinal={isFinal} onSubmit={onSubmit} onSaveDraft={onSaveDraft} savingDraft={savingDraft} />
    </div>
  );
}
function PrintPreviewBand({ open, onToggle, data, form, isEdit, isFinal, onSubmit, onSaveDraft, savingDraft }: { onSaveDraft: () => void; savingDraft: boolean; open: boolean; onToggle: () => void; data: PrintDocumentData | null; form: InvoiceFormData; isEdit: boolean; isFinal: boolean; onSubmit: () => void }) {
  const statusLabel = (form.details.status || "draft").replace(/\b\w/g, (c) => c.toUpperCase());
  const noun = form.details.documentType === "proforma" ? "Proforma" : "Invoice";
  return (
    <div className="w-full">
      <div className="overflow-hidden rounded-2xl border border-black/15 bg-card shadow-card">
        <div className="flex w-full items-stretch bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] text-white">
          {/* Left: Print preview toggle */}
          <button type="button" onClick={onToggle} aria-expanded={open}
            className="flex min-w-0 flex-1 items-center justify-between gap-3 px-6 py-3.5 text-left transition hover:bg-white/10 sm:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <span className="rox-icon-breathe grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><Printer className="h-[18px] w-[18px]" /></span>
              <div className="min-w-0">
                <h2 className="font-display text-base font-bold leading-tight">Print Preview</h2>
                <p className="truncate text-[11.5px] font-medium text-white/80">{open ? "This is exactly what will be printed." : "Click to open the print preview."}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3 pr-6 sm:pr-10">
              <span className="rounded-full bg-white/20 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white">{statusLabel}</span>
              <span className="grid h-8 w-8 place-items-center rounded-full bg-white/20 ring-1 ring-inset ring-white/30" aria-hidden>
                <ChevronDown className={cn("h-4 w-4", open ? "rotate-180" : "rox-bob-down")} />
              </span>
            </div>
          </button>
          {/* Right: dedicated Create Invoice segment */}
          {isFinal && (
            <div className="flex shrink-0 items-center gap-3 border-l-2 border-white/30 px-5 sm:px-6">
              <button type="button" onClick={onSaveDraft} disabled={savingDraft}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/50 bg-white/10 px-4 text-[13.5px] font-semibold text-white transition hover:bg-white/20 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70">
                <Save className="h-4 w-4" /> {savingDraft ? "Saving…" : "Save Draft"}
              </button>
              <button type="button" onClick={onSubmit}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-5 text-[13.5px] font-bold text-[#2B3FA8] shadow-[0_6px_18px_-6px_rgba(0,0,0,0.35)] transition hover:bg-[#EEF1FD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70">
                <Save className="h-4 w-4" /> {isEdit ? `Save ${noun}` : `Create ${noun}`}
              </button>
            </div>
          )}
        </div>
        {open && <div className="bg-[#F7F9FF] p-4"><LivePrintPreview data={data} /></div>}
      </div>
    </div>
  );
}
/** The real invoice printout. Fits the panel width exactly (no sideways scroll); zoom in to read, scroll to pan. */
const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2, 2.5];
function LivePrintPreview({ data }: { data: PrintDocumentData | null }) {
  const PAGE_W = 794, PAD = 12;
  const viewRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(446);
  const [pageH, setPageH] = useState(1123);
  const [zi, setZi] = useState(1);
  useEffect(() => {
    const v = viewRef.current, pg = pageRef.current; if (!v || !pg) return;
    const ro = new ResizeObserver(() => { setViewW(v.clientWidth); setPageH(pg.scrollHeight); });
    ro.observe(v); ro.observe(pg);
    setViewW(v.clientWidth); setPageH(pg.scrollHeight);
    return () => ro.disconnect();
  }, [data]);
  if (!data) return null;
  const zoom = ZOOM_STEPS[zi];
  const scale = Math.max(0.2, ((viewW - PAD * 2) / PAGE_W) * zoom);
  const btn = "grid h-7 w-7 place-items-center rounded-lg bg-white/15 text-white transition hover:bg-white/30 disabled:opacity-40 disabled:hover:bg-white/15";
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
      <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-4 py-3 text-white">
        <span className="inline-flex items-center gap-2 text-[13px] font-bold"><Printer className="h-4 w-4" />Print preview</span>
        <div className="flex items-center gap-1.5">
          <button type="button" className={btn} onClick={() => setZi((i) => Math.max(0, i - 1))} disabled={zi === 0} aria-label="Zoom out"><ZoomOut className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={() => setZi(1)} title="Fit to width" className="h-7 min-w-[52px] rounded-lg bg-white/15 px-2 text-[11.5px] font-bold tabular-nums transition hover:bg-white/30">{Math.round(zoom * 100)}%</button>
          <button type="button" className={btn} onClick={() => setZi((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))} disabled={zi === ZOOM_STEPS.length - 1} aria-label="Zoom in"><ZoomIn className="h-3.5 w-3.5" /></button>
          <span className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-semibold"><span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />Live</span>
        </div>
      </div>
      <div ref={viewRef} className="h-[calc(100vh-250px)] min-h-[420px] overflow-auto bg-[#E9ECF5] [scrollbar-gutter:stable]">
        <div style={{ width: PAGE_W * scale + PAD * 2, minWidth: "100%", padding: PAD }}>
          <div className="mx-auto overflow-hidden bg-white shadow-[0_10px_30px_-12px_rgba(20,30,80,0.45)] ring-1 ring-black/10" style={{ width: PAGE_W * scale, height: pageH * scale }}>
            <div ref={pageRef} style={{ width: PAGE_W, transform: `scale(${scale})`, transformOrigin: "top left" }}><A4Template data={data} /></div>
          </div>
        </div>
      </div>
      <p className="border-t border-border bg-muted/30 px-4 py-2 text-[11px] text-muted-foreground">Same document that prints and goes to the customer. Use the zoom buttons to read small text.</p>
    </div>
  );
}
/* ─── Review (shown inside the Inventory & Pricing step) ─────────────────────────────────────────────────── */

function StepReview({ form, totals, isEdit, defaultOpen = false }: { defaultOpen?: boolean; form: InvoiceFormData; totals: { subtotal: number; partsTotal: number; repairCost: number; estimateTotal: number; discount: number; sgst: number; cgst: number; sgstRate: number; cgstRate: number; gstRate: number; tax: number; total: number }; isEdit: boolean }) {
  const hasDevices = form.devices.length > 0 && form.devices.some((d) => d.brand || d.model || d.parts.length > 0 || Number(d.estimateValue) > 0 || Number(d.repairCost) > 0);
  const statusLabel = (form.details.status || "draft").replace(/\b\w/g, (c) => c.toUpperCase());
  const [open, setOpen] = useState(defaultOpen);
  const boxRef = useRef<HTMLDivElement>(null);
  // Opening brings the whole box to the top of the screen so nobody has to scroll to it.
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) window.setTimeout(() => boxRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }), 120);
  };
  return (
    <div ref={boxRef} className={cn("w-full scroll-mt-24", open ? "h-full" : "self-start")}>
      <div className={cn("flex flex-col overflow-hidden rounded-2xl border border-black/15 bg-card shadow-card", open && "h-full")}>
        {/* Header band: click anywhere to collapse / expand */}
        <button type="button" onClick={toggle} aria-expanded={open}
          className="flex w-full items-center justify-between gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-3.5 text-left text-white transition hover:brightness-110 sm:px-8">
          <div className="flex items-center gap-3">
            <span className="rox-icon-breathe grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><ClipboardCheck className="h-[18px] w-[18px]" /></span>
            <div>
              <h2 className="font-display text-base font-bold leading-tight">Review {form.details.documentType === "proforma" ? "Proforma" : "Invoice"}</h2>
              <p className="text-[11.5px] font-medium text-white/80">{open ? "Confirm the details before " + (isEdit ? "saving" : "creating") + "." : "Click to open the full review."}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="shrink-0 rounded-full bg-white/20 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white">{statusLabel}</span>
            <span className="grid h-8 w-8 place-items-center rounded-full bg-white/20 ring-1 ring-inset ring-white/30" aria-label={open ? "Collapse review" : "Expand review"}>
              <ChevronDown className={cn("h-4 w-4", open ? "rotate-180" : "rox-bob-down")} />
            </span>
          </div>
        </button>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div key="review-body" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }} className="min-h-0 flex-1 overflow-hidden bg-[#F7F9FF]">
        {/* Two-column body — sections are paired row-by-row so the two boxes
            on each row share the same height. Short boxes distribute their
            content to fill the matched height. */}
        <div className="grid h-full grid-cols-1 items-stretch gap-x-6 gap-y-5 p-6 sm:p-8 lg:grid-cols-2">
          {/* Row 1 — Customer / Line Items (or Devices) */}
          <section className="flex flex-col">
            <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-500" />Customer</p>
            <div className="flex flex-1 flex-col justify-center rounded-xl border-2 border-emerald-300 bg-emerald-50/70 p-4">
              <p className="text-sm font-semibold leading-tight">{form.customer.name || "Walk-in Customer"}</p>
              <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {form.customer.phone && <p>{form.customer.phone}</p>}
                {form.customer.email && <p>{form.customer.email}</p>}
                {form.customer.company && <p>{form.customer.company}</p>}
                {!form.customer.phone && !form.customer.email && !form.customer.company && <p className="italic">No contact details</p>}
              </div>
            </div>
          </section>

          {hasDevices ? (
            <section className="flex flex-col">
              <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-indigo-700"><span className="h-2 w-2 rounded-full bg-indigo-500" />Devices ({form.devices.length})</p>
              <div className="flex flex-1 flex-col gap-3">
                {form.devices.map((dev, idx) => {
                  const devLabel = [dev.brand, dev.model].filter(Boolean).join(" ") || `Device ${idx + 1}`;
                  const devTotal = dev.parts.reduce((s, p) => s + p.total, 0);
                  return (
                    <div key={dev.id} className="overflow-hidden rounded-xl border-2 border-indigo-300 bg-white">
                      <div className="flex items-center justify-between bg-indigo-50 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="grid h-5 w-5 place-items-center rounded bg-[#4361EE] text-[9px] font-bold text-white">{idx + 1}</span>
                          <span className="text-sm font-semibold">{devLabel}</span>
                          {dev.imei && <span className="ml-2 font-mono text-[10px] text-muted-foreground"><span className="font-semibold">{identifierDisplayLabel(dev.imeiType, dev.imei)}:</span> {dev.imei}</span>}
                        </div>
                        <span className="text-sm font-bold tabular-nums">{formatINR(devTotal)}</span>
                      </div>
                      {dev.issue && (
                        <div className="border-b border-border bg-muted/20 px-4 py-1.5 text-[11px] text-muted-foreground">
                          <span className="font-medium">Issue:</span> {dev.issue} {dev.technician && <> · <span className="font-medium">Tech:</span> {dev.technician}</>}
                        </div>
                      )}
                      <table className="w-full text-sm">
                        <thead className="bg-[#EEF1FD]">
                          <tr className="text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                            <th className="px-4 py-1.5 text-left">Item</th>
                            <th className="w-14 py-1.5 text-center">Qty</th>
                            <th className="w-20 py-1.5 text-right">Price</th>
                            <th className="w-20 py-1.5 pr-4 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dev.parts.map((item) => (
                            <tr key={item.id} className="border-t border-border">
                              <td className="px-4 py-1.5 font-medium">{item.name || "Unnamed"}</td>
                              <td className="py-1.5 text-center tabular-nums">{item.qty}</td>
                              <td className="py-1.5 text-right tabular-nums">{formatINR(item.price)}</td>
                              <td className="py-1.5 pr-4 text-right font-medium tabular-nums">{formatINR(item.total)}</td>
                            </tr>
                          ))}
                          {dev.parts.length === 0 && <tr><td colSpan={4} className="px-4 py-3 text-center text-xs text-muted-foreground">No parts</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            <section className="flex flex-col">
              <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-indigo-700"><span className="h-2 w-2 rounded-full bg-indigo-500" />Line Items ({form.items.length})</p>
              <div className="flex flex-1 flex-col overflow-hidden rounded-xl border-2 border-indigo-300 bg-white">
                <table className="w-full text-sm">
                  <thead className="bg-[#EEF1FD]">
                    <tr className="text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                      <th className="px-4 py-2 text-left">Item</th>
                      <th className="w-14 py-2 text-center">Qty</th>
                      <th className="w-20 py-2 text-right">Price</th>
                      <th className="w-20 py-2 pr-4 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.items.map((item) => (
                      <tr key={item.id} className="border-t border-border">
                        <td className="px-4 py-2 font-medium">{item.name || "Unnamed item"}</td>
                        <td className="py-2 text-center tabular-nums">{item.qty}</td>
                        <td className="py-2 text-right tabular-nums">{formatINR(item.price)}</td>
                        <td className="py-2 pr-4 text-right font-medium tabular-nums">{formatINR(item.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {form.items.length === 0 && (
                  <div className="flex flex-1 items-center justify-center py-6 text-sm text-muted-foreground">No items</div>
                )}
              </div>
            </section>
          )}

          {/* Row 2 — Details / Summary. Rows stay grouped at the top; the blue
              Total bar sits directly under the line items at a natural size. */}
          <section className="flex flex-col">
            <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-violet-700"><span className="h-2 w-2 rounded-full bg-violet-500" />Details</p>
            <div className="flex flex-1 flex-col rounded-xl border-2 border-violet-300 bg-violet-50/70 p-4 text-[13px]">
              <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Linked Ticket</span><span className="font-medium">{form.details.ticketNo || form.details.ticketId || "—"}</span></div>
              <div className="h-px bg-border/50" />
              <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Creation Date</span><span className="font-medium">{form.details.createdAt ? new Date(form.details.createdAt).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "Today"}</span></div>
              <div className="h-px bg-border/50" />
              <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Due Date</span><span className="font-medium">{form.details.dueDate ? new Date(`${form.details.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "7 days from now"}</span></div>
              <div className="h-px bg-border/50" />
              <div className="flex items-center justify-between gap-3 py-1.5"><span className="text-muted-foreground">Status</span><span className="rounded-md bg-[#4361EE]/10 px-2 py-0.5 text-xs font-semibold text-[#4361EE]">{statusLabel}</span></div>
            </div>
          </section>

          <section className="flex flex-col">
            <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#2B3FA8]"><span className="h-2 w-2 rounded-full bg-[#4361EE]" />Summary</p>
            <div className="flex flex-1 flex-col rounded-xl border-2 border-[#4361EE]/40 bg-[#EEF1FD]/70 p-4 text-[13px]">
              {(totals.estimateTotal > 0 || totals.repairCost > 0) && <><div className="flex items-center justify-between py-1.5"><span className="text-muted-foreground">Parts &amp; Services</span><span className="tabular-nums">{formatINR(totals.partsTotal)}</span></div><div className="h-px bg-border/50" /></>}
              {totals.estimateTotal > 0 && <><div className="flex items-center justify-between py-1.5"><span className="text-muted-foreground">Estimate</span><span className="tabular-nums">{formatINR(totals.estimateTotal)}</span></div><div className="h-px bg-border/50" /></>}
              {totals.repairCost > 0 && <><div className="flex items-center justify-between py-1.5"><span className="text-muted-foreground">Repair Cost</span><span className="tabular-nums">{formatINR(totals.repairCost)}</span></div><div className="h-px bg-border/50" /></>}
              <div className="flex items-center justify-between py-1.5"><span className="text-muted-foreground">Subtotal</span><span className="tabular-nums">{formatINR(totals.subtotal)}</span></div>
              {totals.discount > 0 && <><div className="h-px bg-border/50" /><div className="flex items-center justify-between py-1.5"><span className="text-muted-foreground">Discount</span><span className="tabular-nums text-emerald-600">-{formatINR(totals.discount)}</span></div></>}
              {totals.sgst > 0 && <><div className="h-px bg-border/50" /><div className="flex items-center justify-between py-1.5"><span className="text-muted-foreground">SGST ({totals.sgstRate}%)</span><span className="tabular-nums">{formatINR(totals.sgst)}</span></div></>}
              {totals.cgst > 0 && <><div className="h-px bg-border/50" /><div className="flex items-center justify-between py-1.5"><span className="text-muted-foreground">CGST ({totals.cgstRate}%)</span><span className="tabular-nums">{formatINR(totals.cgst)}</span></div></>}
              <div className="mt-auto flex items-center justify-between rounded-lg bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-3.5 py-2.5">
                <span className="text-sm font-semibold text-white">Total</span>
                <span className="font-display text-base font-bold tabular-nums text-white">{formatINR(totals.total)}</span>
              </div>
            </div>
          </section>

          {/* Notes / payment — spans full width below the paired rows */}
          {(form.pricing.paymentMode || invoicePrintedNotes(form)) && (
            <section className="flex flex-col lg:col-span-2">
              <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-amber-700"><span className="h-2 w-2 rounded-full bg-amber-500" />Notes</p>
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-4 text-sm">
                {form.pricing.paymentMode && (
                  <div className={invoicePrintedNotes(form) ? "mb-2 border-b border-border/60 pb-2" : undefined}>
                    <p className="text-xs text-muted-foreground">Payment Mode</p>
                    <p className="font-medium capitalize">{form.pricing.paymentMode}</p>
                  </div>
                )}
                {invoicePrintedNotes(form) && (
                  <p className="whitespace-pre-line text-xs leading-relaxed text-muted-foreground">{invoicePrintedNotes(form)}</p>
                )}
              </div>
            </section>
          )}
            </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}


