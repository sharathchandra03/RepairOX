"use client";

import { toast } from "@/components/ui/toaster";
import React, { useState, useEffect, useRef, useMemo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight, ShieldCheck,
  CheckCircle2, Check, XCircle, MinusCircle, Mail, Phone, 
  FileText, Plus, Search, User, UserPlus, Building2, Sparkles,
  ArrowLeft, RotateCcw, Trash2, Package, AlertTriangle, Minus,
  Shield, ChevronDown, StickyNote, CircleDot, ClipboardList, Clock,
  IndianRupee, Zap, BarChart3, Store as StoreIcon, Link2, ImagePlus, ClipboardCheck, X,
} from "lucide-react";
import { InfoHint } from "@/components/ui/info-hint";
import { AddDeviceButton, DeviceSummaryCard, EditingBanner, EditingFlash } from "@/components/common/device-cards";
import { WizardShell } from "@/components/wizard/wizard-shell";
import { CategoryWheel, AddCategoryDialog } from "@/components/wizard/category-wheel";
import { CreationSuccess } from "@/components/ui/creation-success";
import { CompletionScreen } from "@/components/completion/completion-screen";
import { AddContactModal } from "@/components/common/add-contact-modal";
import { IssueSelector } from "@/components/common/issue-selector";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { RSelect } from "@/components/ui/rselect";
import { SegmentedTabs } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { ModalPortal } from "@/components/ui/modal-portal";
import { useStore } from "@/lib/store";
import { useField } from "@/lib/field-context";
import { useLeads } from "@/lib/leads-context";
import { InventorySearchBox } from "@/components/inventory/inventory-search-box";
import { unitPriceFor } from "@/lib/inventory-pricing";
import { useCustomerGroupIds } from "@/lib/use-customer-groups";
import { TicketPhotoUploader } from "@/components/tickets/ticket-photo-uploader";
import { uploadTicketPhotos, deleteTicketPhoto, listTicketPhotos, useTicketPhotos, setTicketPhotoLocalMode, type PendingPhoto } from "@/lib/ticket-photos";
import { useTicketFieldOptions, TICKET_OPTION_FIELD_LABEL, type TicketOptionField } from "@/lib/ticket-field-options";
import { AddInventoryModal } from "@/components/inventory/add-inventory-modal";
import { Can } from "@/components/common/can";
import { useStoreSettings } from "@/lib/store-settings";
import { cn, formatINR } from "@/lib/utils";
import { deriveTicketStatus, createWalkInDevice, getWalkInDevices, getRecordType, getInvoiceDevices, type Ticket, type TicketStatus, type WalkIn, type WalkInDevice, type Invoice , isWalkInLeadType } from "@/lib/mock-data";
import { loadDeviceColours, saveDeviceColours, getCachedColours, subscribeDeviceColours, DEFAULT_COLOURS, type DeviceColourItem } from "@/lib/device-colours";
import type { InventoryItem } from "@/lib/inventory-data";
import { createCustomer, type Customer } from "@/lib/customer-data";
import { findOrCreateCustomer } from "@/lib/customer-service";
import { searchCustomerCandidates, resolvePromotionOrigin, type CustomerCandidate } from "@/lib/customer-candidates";
import { customerSalesAttribution, findOpenLeadMatches } from "@/lib/leads-data";
import { CustomerBadges, resolveGroups, customerLifecycle } from "@/components/common/customer-classification";
import { searchModels, getModelsForBrand, createBrand, createDeviceModel, searchBrandsInCategory, findBrandInCategory, inferCategoryFromName, type Brand, type DeviceModel } from "@/lib/brand-model-data";

import { createAssignedByOption } from "@/lib/assigned-by-data";
import { createAssignedToOption } from "@/lib/assigned-to-data";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { NoPermission } from "@/components/common/no-permission";
import { type PermissionKey } from "@/lib/permissions";
import { loadDeviceCategories, getCachedCategories, categoryLabel } from "@/lib/device-categories";
import { loadQCConfig, getCachedQCConfig, resolveTemplate as qcResolveTemplate, activeTemplates as qcActiveTemplates, activeCategoriesForTemplate as qcActiveCategoriesForTemplate, type QCConfig } from "@/lib/qc-config";
import { detectIdentifier, sanitizeIdentifierInput, resolveIdentifierType, normalizeIdentifierType, IDENTIFIER_PLACEHOLDER } from "@/lib/identifier-detection";
import { nextWalkInNumber, genWalkInId, ticketSourceToWalkInType, canonicalizeSource } from "@/lib/walk-in-data";
import { fetchLeadForPush, linkTicketToLeadRpc, chainLinkTicket } from "@/lib/store-assigned";
import { getLeadDevices, type Lead } from "@/lib/leads-data";
import { isDownstreamGated } from "@/lib/lead-workflow";

/* Wrap the page in Suspense to support useSearchParams during static generation */
export default function NewTicketPage() {
  return (
    <Suspense fallback={<div className="min-h-screen grid place-items-center"><div className="h-8 w-8 rounded-full border-2 border-[#4361EE] border-r-transparent animate-spin" /></div>}>
      <NewTicketWizard />
    </Suspense>
  );
}

/* ---------------- Step content data ---------------- */



// Legacy fallback used only until the org's QC config resolves. Kept in exact
// sync with DEFAULT_QC_CONFIG (lib/qc-config.ts) — 20 items in authoritative
// order across balanced logical groups.

const QC_GROUPS = [
  { id: "exterior", label: "Exterior", items: ["Device Powering On", "Dent", "Scratches"] },
  { id: "display", label: "Display", items: ["Display", "Touch", "Proximity Sensor", "Back Glass"] },
  { id: "audio", label: "Audio", items: ["Receiver", "Mic", "Speaker", "Taptic"] },
  { id: "camera", label: "Camera", items: ["Main Camera", "Front Camera"] },
  { id: "biometrics", label: "Security & Biometrics", items: ["Face ID", "Touch ID"] },
  { id: "buttons", label: "Buttons", items: ["Power Key", "Volume Key", "Charging Port"] },
  { id: "connectivity", label: "Connectivity", items: ["Network", "WiFi / Bluetooth"] },
];

/** Ids of the QC checkpoints that apply to a device (its selected template, or
 *  the built-in defaults until the org config resolves). Used by the mandatory
 *  Quality Check gate on the Device & Job step. */
function qcRequiredIds(cfg: QCConfig | null, dev: { qcTemplateId?: string }): string[] {
  const tpl = cfg ? qcResolveTemplate(cfg, dev.qcTemplateId) : null;
  const cats = tpl ? qcActiveCategoriesForTemplate(tpl) : null;
  if (cats && cats.length > 0) return cats.flatMap((c) => c.items.map((i) => i.id));
  return QC_GROUPS.flatMap((g) => g.items);
}
/** Number of QC checkpoints on a device that are still unmarked. */
function qcPendingCount(cfg: QCConfig | null, dev: { qc?: Record<string, any>; qcTemplateId?: string }): number {
  const qc = dev.qc || {};
  return qcRequiredIds(cfg, dev).filter((id) => !qc[id]).length;
}
/* ---------------- Types ---------------- */

type WizardDeviceData = {
  brand: string;
  model: string;
  /** DB relationship ids for the Category → Brand → Model hierarchy. Text
   *  (brand/model) is still kept for backward-compat + display; the ids are
   *  the durable link so the same selection survives edit/view/invoice. */
  brandId?: string;
  modelId?: string;
  imei: string;
  imeiType: string;
  assignedBy: string;
  assignedTo: string;
  source: string;
  type: string;
};

type WizardJobData = {
  jobType: string;
  estimate: string;
  /** Whether the optional service estimate is added for this device. Toggled in
   *  the Parts step; the amount is entered in Job Details. When false the
   *  estimate is NOT billed regardless of any value left in `estimate`. */
  estimateEnabled?: boolean;
  warranty: string;
  warrantyValue: string;
  warrantyUnit: string;
  /** Selected device colour value (e.g. "black"). Defaults to Black on new devices. */
  deviceColour: string;
  issue: string;
  priority: string;
  resolutionMinutes: string;
  customResolutionDate: string;
  accessories: string;
  description: string;
  notes: string;
};

type WizardPartData = {
  inventoryId: string;
  name: string;
  sku: string;
  qty: number;
  unitPrice: number;
  total: number;
  uom: string;
};

/** A single device entry in the wizard — contains device info, job, parts, and QC */
type WizardDevice = {
  id: string;
  device: WizardDeviceData;
  job: WizardJobData;
  parts: WizardPartData[];
  qc: Record<string, "ok" | "no" | "na" | undefined>;
  /** Optional per-item technician notes, keyed by the same QC item id as `qc`.
   *  Independent of the status map so existing QC persistence is untouched. */
  qcNotes?: Record<string, string | undefined>;
  /** Selected QC template id for THIS device (which checklist was used). Lets
   *  a multi-device ticket mix e.g. a Mobile template + a Laptop template.
   *  Falls back to the config's default template when unset. */
  qcTemplateId?: string;
  category?: string;
  /** Existing per-device operational status, carried through on EDIT so it is
   *  never reset. Undefined for brand-new devices (they take the default). */
  status?: TicketStatus;
};

/** Mandatory-field check run before a ticket / estimate is created or saved. */
type TicketIssue = { step: number; message: string; deviceIndex?: number };
function validateTicketForm(data: WizardData): TicketIssue[] {
  const issues: TicketIssue[] = [];
  const c = data.customer;
  if (!c.first.trim()) issues.push({ step: 2, message: "Customer first name is required." });
  const digits = c.phone.replace(/\D/g, "");
  if (!digits) issues.push({ step: 2, message: "Contact number is required." });
  else if (digits.length < 10) issues.push({ step: 2, message: "Enter a valid 10-digit contact number." });
  if (data.contactType === "business" && !c.company.trim()) issues.push({ step: 2, message: "Company / Organization is required for a business customer." });
  const many = data.devices.length > 1;
  data.devices.forEach((d, i) => {
    const tag = many ? ` for device ${i + 1}` : "";
    if (!d.device.brand.trim()) issues.push({ step: 4, deviceIndex: i, message: `Brand is required${tag}.` });
    if (!d.device.model.trim()) issues.push({ step: 4, deviceIndex: i, message: `Model is required${tag}.` });
    if (!d.job.issue.trim()) issues.push({ step: 4, deviceIndex: i, message: `Issue is required${tag}.` });
  });
  return issues;
}
/** Turns on red highlighting of empty mandatory fields after a failed save. */
const TicketErrorsContext = React.createContext(false);
function ReqStar() { return <span className="rox-req text-rose-500"> *</span>; }
function createWizardDevice(category?: string): WizardDevice {
  return {
    id: `wd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    device: { brand: "", model: "", brandId: undefined, modelId: undefined, imei: "", imeiType: "imei", assignedBy: "", assignedTo: "", source: "", type: "" },
    job: { jobType: "service", estimate: "", estimateEnabled: false, warranty: "", warrantyValue: "", warrantyUnit: "", deviceColour: "", issue: "", priority: "normal", resolutionMinutes: "", customResolutionDate: "", accessories: "", description: "", notes: "" },
    parts: [],
    qc: {},
    qcNotes: {},
    category,
  };
}

type WizardData = {
  process?: string;
  category?: string;
  /** Multi-device array — always has at least one entry */
  devices: WizardDevice[];
  /** Index of the currently active/expanded device */
  activeDeviceIndex: number;
  contactType: "personal" | "business";
  gstRate: number;
  customGstRate?: boolean;
  gstNumber: string;
  customer: { first: string; last: string; phone: string; altPhone: string; email: string; address: string; postal: string; city: string; company: string };
  customerId: string | null;
  /** An OPEN Lead the user explicitly linked in the Contact step (attribution
   *  safety net for a DIRECT ticket). Carried onto the created ticket as
   *  linkedLeadId so the originating Sales Agent keeps credit. Never inferred
   *  from customer history — only an explicit link sets this. */
  linkedLeadId?: string | null;
  /** Photos picked in the Upload step, uploaded right after the ticket saves. */
  photos: PendingPhoto[];
  /** Saved photos (edit mode) the user removed — deleted on save. */
  removedPhotoIds: string[];
  signatureCleared: boolean;
  /* Backward-compat computed accessors — these alias into devices[activeDeviceIndex] */
};


const DEFAULT: WizardData = {
  devices: [createWizardDevice()],
  activeDeviceIndex: 0,
  contactType: "personal",
  gstRate: 18,
  gstNumber: "",
  customer: { first: "", last: "", phone: "", altPhone: "", email: "", address: "", postal: "", city: "", company: "" },
  customerId: null,
  linkedLeadId: null,
  photos: [],
  removedPhotoIds: [],
  signatureCleared: false,
};

/* ---------------- Helper: map existing ticket to wizard data ---------------- */

function ticketToWizard(t: Ticket): WizardData {
  const nameParts = t.customer.split(" ");
  const first = nameParts[0] || "";
  const last = nameParts.slice(1).join(" ");
  const category = t.device?.toLowerCase() || "others";

  // Parse address back into components (stored as "address, city, postal")
  const addressParts = (t.address || "").split(", ");
  const address = addressParts[0] || "";
  const city = addressParts[1] || "";
  const postal = addressParts[2] || "";

  // If the ticket has multi-device records, restore them
  if (t.devices && t.devices.length > 0) {
    const devices: WizardDevice[] = t.devices.map((dr) => ({
      id: dr.id,
      device: {
        brand: dr.brand || "",
        model: dr.model || "",
        // Restore the durable relationship ids so the dependent dropdowns
        // re-link correctly on edit (falls back to name-match when absent).
        brandId: (dr as any).brandId || undefined,
        modelId: (dr as any).modelId || undefined,
        imei: dr.imei || "",
        // Normalise legacy imei1/imei2 (or a serial saved without a type) to
        // the two supported types so the single identifier field restores the
        // correct live label on edit.
        imeiType: normalizeIdentifierType(dr.imeiType, dr.imei),
        assignedBy: dr.assignedBy || "",
        assignedTo: dr.assignedTo || "",
        source: dr.source || "",
        type: dr.type || "",
      },
      job: {
        jobType: dr.jobType || "service",
        estimate: Number(dr.estimate) > 0 ? String(dr.estimate) : "",
        estimateEnabled: Number(dr.estimate) > 0,
        warranty: dr.warranty || "",
        warrantyValue: dr.warrantyValue ? String(dr.warrantyValue) : "",
        warrantyUnit: dr.warrantyUnit || "",
        // Restore the saved colour for this device. Historical devices with no
        // colour load as blank (no forced default on existing records).
        deviceColour: dr.deviceColour || "",
        issue: dr.issue || "",
        priority: dr.priority || "normal",
        resolutionMinutes: dr.resolutionMinutes ? String(dr.resolutionMinutes) : "",
        customResolutionDate: (dr as any).customResolutionDate || "",
        accessories: dr.accessories || "",
        description: dr.description || "",
        notes: dr.notes || "",
      },
      parts: dr.parts ? dr.parts.map((p) => ({ inventoryId: p.inventoryId, name: p.name, sku: p.sku, qty: p.qty, unitPrice: p.unitPrice, total: p.total, uom: p.uom })) : [],
      qc: dr.qc || {},
      qcNotes: dr.qcNotes || {},
      qcTemplateId: dr.qcTemplateId,
      category: dr.category || category,
      // Carry the saved per-device status through EDIT so it is preserved
      // (not reset to the ticket default) when the wizard saves.
      status: dr.status,
    }));

    return {
      process: "ticket",
      category,
      devices,
      activeDeviceIndex: 0,
      contactType: t.customerType || (t.company ? "business" : "personal"),
      gstRate: t.gstRate ?? 18,
      gstNumber: t.gstNumber || "",
      customer: { first, last, phone: t.phone || "", altPhone: (t as any).altPhone || "", email: t.email || "", address, postal, city, company: t.company || "" },
      customerId: (t as any).customerId || null,
      photos: [],
      removedPhotoIds: [],
      signatureCleared: false,
    };
  }

  // Legacy single-device ticket — wrap into devices array
  const singleDevice: WizardDevice = {
    id: `wd-legacy-${t.id}`,
    device: {
      brand: t.device || "",
      model: t.model,
      imei: t.items?.[0]?.serial || "",
      imeiType: normalizeIdentifierType(t.imeiType, t.items?.[0]?.serial),
      assignedBy: "",
      assignedTo: t.technician?.toLowerCase() || "",
      source: t.source || "",
      type: "",
    },
    job: {
      jobType: "service",
      estimate: Number(t.amount) > 0 ? String(t.amount) : "",
      estimateEnabled: Number(t.amount) > 0,
      warranty: "",
      warrantyValue: "",
      warrantyUnit: "",
      // Legacy single-device tickets predate device colour — load as blank.
      deviceColour: "",
      issue: t.issue,
      priority: t.priority || "normal",
      resolutionMinutes: t.resolutionMinutes ? String(t.resolutionMinutes) : "",
      customResolutionDate: (t as any).customResolutionDate || "",
      accessories: "",
      description: t.issue,
      notes: t.internalNotes || "",
    },
    parts: t.parts ? t.parts.map((p) => ({ inventoryId: p.inventoryId, name: p.name, sku: p.sku, qty: p.qty, unitPrice: p.unitPrice, total: p.total, uom: p.uom })) : [],
    qc: {},
    category,
    // Legacy single-device ticket inherits the ticket's status as its device status.
    status: t.status,
  };

  return {
    process: "ticket",
    category,
    devices: [singleDevice],
    activeDeviceIndex: 0,
    contactType: t.customerType || (t.company ? "business" : "personal"),
    gstRate: t.gstRate ?? 18,
    gstNumber: t.gstNumber || "",
    customer: { first, last, phone: t.phone || "", altPhone: (t as any).altPhone || "", email: t.email || "", address, postal, city, company: t.company || "" },
    customerId: (t as any).customerId || null,
    photos: [],
    removedPhotoIds: [],
    signatureCleared: false,
  };
}

/* ---------------- Helper: generate ticket ID ---------------- */
// Placeholder id only. The real, sequential ticket number (T-001, T-002, …) is
// assigned by the store's addTicket from the database on save, so this value is
// never persisted for new tickets — it just satisfies the type before save.
function genId(): string {
  return `T-${Math.floor(1000 + Math.random() * 9000)}`;
}

/* ---------------- Main Component ---------------- */

function NewTicketWizard() {
  const router = useRouter();
  const { can, isDemoMode, currentUser: photoUser } = usePermissions();
  useEffect(() => { setTicketPhotoLocalMode(isDemoMode); }, [isDemoMode]);
  const searchParams = useSearchParams();
  const editId = searchParams.get("edit");
  const fromPage = searchParams.get("from");
  // Walk-In conversion: when present, prefill from the walk-in and land on the
  // Device Details step. The ticket is only created when the user completes the
  // wizard, at which point we link it back to this walk-in.
  const fromWalkInId = searchParams.get("fromWalkIn");
  // Field Job conversion (Pickup & Drop route): prefill from the field job and
  // land on Device Details, exactly like a Walk-In conversion.
  const fromFieldJobId = searchParams.get("fromFieldJob");
  // Push to Ticket (Lead Table / store Assigned bucket): prefill from the LEAD
  // itself, keyed by its id (L-003) — never by phone number — and link the
  // ticket back to it so the owning Sales Agent keeps credit and status.
  const fromLeadId = searchParams.get("fromLead");
  // Direct-to-Category entry (e.g. Tickets → "Create Ticket"): the process is
  // already known to be "New Ticket", so skip the Process step and land on
  // Category (step 2) with process preselected.
  const skipToCategory = searchParams.get("start") === "category";
  // Estimate → Ticket conversion: prefill from the source Estimate and land on
  // Device Details (step 3), exactly like a Walk-In / Field-Job conversion. The
  // Estimate is only marked "Converted Ticket" AFTER the new Ticket is created.
  const fromEstimateId = searchParams.get("fromEstimate");
  // Proforma → Ticket (quote-first lifecycle). Two shapes:
  //   • viaProforma — the richer path: we routed through the source ESTIMATE
  //     (fromEstimate) and ALSO link the resulting ticket back to this proforma.
  //   • fromProforma — the fallback for an estimate-less proforma: prefill the
  //     ticket directly from the proforma's devices/customer.
  const viaProformaId = searchParams.get("viaProforma");
  const fromProformaId = searchParams.get("fromProforma");
  // Out-of-warranty → normal paid Ticket (spec §25/§26/§28). Prefill from the
  // ORIGINAL ticket, land on Device Details for review, keep a historical
  // reference (createdFromTicketId + reason) but produce a normal Ticket ID.
  const fromTicketId = searchParams.get("fromTicket");
  const fromTicketReason = searchParams.get("reason") || undefined;
  const closeTarget = fromPage === "dashboard" ? "/dashboard" : fromPage === "walk-in" ? "/walk-in" : fromPage === "field" ? "/field" : fromPage === "assigned" ? "/assigned" : fromPage === "leads" ? "/leads/list" : "/tickets";
  const { tickets, invoices, addTicket, updateTicket, updateInvoice, updateInventoryItem, inventory, customers, addCustomer, updateCustomer, brands, deviceModels, walkIns, addWalkIn, updateWalkIn } = useStore();
  const { getJob: getFieldJob, linkTicket: linkFieldTicket } = useField();
  const { updateLead, recordConversionEvent, autoLinkByIdentity, contacts, leads, updateContact } = useLeads();
  const { settings } = useStoreSettings();

  // Start on Device Details (step 4) for edit, walk-in, field-job and
  // estimate→ticket conversion (customer is already prefilled on those). Start
  // on Customer (step 2) when entering directly from "Create Ticket" — the user
  // captures the customer first, then Category, then the device.
  const [step, setStep] = useState(
    editId || fromWalkInId || fromFieldJobId || fromLeadId || fromEstimateId || fromProformaId || fromTicketId ? 4 : skipToCategory ? 2 : 1
  );
  // Quality Check is no longer its own step: it is a mandatory window opened
  // from the Device & Job step (button next to Estimate).
  const [qcOpen, setQcOpen] = useState(false);
  const [qcCfg, setQcCfg] = useState<QCConfig | null>(() => getCachedQCConfig());
  useEffect(() => {
    let alive = true;
    loadQCConfig().then((c) => { if (alive) setQcCfg(c); });
    return () => { alive = false; };
  }, []);
  const [data, setData] = useState<WizardData>(
    skipToCategory ? { ...DEFAULT, process: "ticket" } : DEFAULT
  );
  const [submitted, setSubmitted] = useState(false);
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [createdTicketId, setCreatedTicketId] = useState("");
  const [dirty, setDirty] = useState(false);
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [pendingNav, setPendingNav] = useState<string | null>(null);
  const [showSaveToast, setShowSaveToast] = useState(false);
  const isEdit = !!editId;
  // The source Estimate being converted (Push to Ticket). Read from the live
  // store so all its captured data (devices, customer, etc.) is available for
  // prefill and so we can link/convert it after the new Ticket is created.
  const sourceEstimate = fromEstimateId ? tickets.find((t) => t.id === fromEstimateId) : undefined;
  // The ORIGINAL ticket being reused when a warranty was found expired and the
  // user chose "Create New Ticket" (spec §25/§26). Prefilled like an estimate
  // conversion, but the result stays a normal Ticket and records its origin.
  const sourceTicketForNew = fromTicketId ? tickets.find((t) => t.id === fromTicketId) : undefined;
  // The source Proforma being converted to a Ticket (quote-first lifecycle),
  // referenced by either viaProforma (routed through the estimate) or
  // fromProforma (estimate-less proforma). Used for prefill + linking on save.
  const sourceProforma: Invoice | undefined = (viaProformaId || fromProformaId)
    ? invoices.find((inv) => inv.id === (viaProformaId || fromProformaId))
    : undefined;
  // Estimate MODE = we are creating or editing an ESTIMATE record (not a
  // conversion, which produces a normal Ticket). Drives labels + the record
  // type stamped on save. When editing, the edited record's own type decides.
  const editingRecord = editId ? tickets.find((t) => t.id === editId) : undefined;
  const isEstimateMode = isEdit
    ? getRecordType(editingRecord ?? { recordType: "ticket" }) === "estimate"
    : (data.process === "estimate" && !fromEstimateId);

  // Pre-fill data when editing
  useEffect(() => {
    if (editId) {
      const existing = tickets.find((t) => t.id === editId);
      if (existing) {
        setData(ticketToWizard(existing));
      }
    }
  }, [editId, tickets]);

  // Pre-fill from a source Estimate (Push to Ticket). An Estimate is a
  // ticket-shaped record with the FULL captured data, so we reuse the SAME
  // ticketToWizard mapping as edit — every device, customer field, part,
  // price, QC entry and note carries over 1:1 (spec §26/§27/§67). The result
  // is a brand-new TICKET (process reset to "ticket"), NOT an estimate — the
  // recordType/estimate metadata is intentionally dropped so the new record is
  // a normal Ticket. We land on Device Details (step 3, set above) so the user
  // reviews the prefilled data rather than re-picking Process/Category.
  const estimatePrefilledRef = useRef(false);
  useEffect(() => {
    if (!fromEstimateId || estimatePrefilledRef.current) return;
    if (!sourceEstimate) return; // tickets may still be hydrating
    estimatePrefilledRef.current = true;
    const wizard = ticketToWizard(sourceEstimate);
    setData({ ...wizard, process: "ticket" });
  }, [fromEstimateId, sourceEstimate]);

  // Pre-fill from the ORIGINAL ticket for the expired-warranty → new paid
  // Ticket flow (spec §26/§28). Reuses ticketToWizard 1:1 so customer + device
  // history carry over; the user reviews on Device Details before finalizing.
  // The result is a normal Ticket (process "ticket"); origin is stamped on save.
  const fromTicketPrefilledRef = useRef(false);
  useEffect(() => {
    if (!fromTicketId || fromTicketPrefilledRef.current) return;
    if (!sourceTicketForNew) return; // tickets may still be hydrating
    fromTicketPrefilledRef.current = true;
    const wizard = ticketToWizard(sourceTicketForNew);
    setData({ ...wizard, process: "ticket" });
  }, [fromTicketId, sourceTicketForNew]);

  // Pre-fill directly from a PROFORMA (quote-first lifecycle, estimate-less
  // fallback). Only used when the proforma has no source estimate to route
  // through — otherwise the estimate prefill above runs (viaProforma). Maps the
  // proforma's invoice devices + customer to a new TICKET at Device Details.
  const proformaPrefilledRef = useRef(false);
  useEffect(() => {
    if (!fromProformaId || proformaPrefilledRef.current) return;
    if (!sourceProforma) return; // invoices may still be hydrating
    proformaPrefilledRef.current = true;
    const invDevices = getInvoiceDevices(sourceProforma);
    const wizardDevices: WizardDevice[] = invDevices.map((d) => {
      const dev = createWizardDevice(d.category || undefined);
      dev.device.brand = d.brand || "";
      dev.device.brandId = (d as any).brandId || undefined;
      dev.device.model = d.model || "";
      dev.device.modelId = (d as any).modelId || undefined;
      dev.device.imei = d.imei || "";
      dev.device.imeiType = d.imeiType === "serial" ? "serial" : "imei";
      dev.job.issue = d.issue || "";
      dev.job.description = (d as any).description || "";
      dev.job.jobType = (d as any).jobType || "service";
      dev.job.deviceColour = (d as any).deviceColour || "";
      dev.category = d.category || "";
      // Carry the proforma's parts/pricing across so the ticket keeps the quote.
      dev.parts = (d.parts || []).map((p: any) => ({ inventoryId: p.inventoryId, name: p.name, sku: p.sku, qty: p.qty, unitPrice: p.price ?? p.unitPrice, total: p.total, uom: p.uom }));
      return dev;
    });
    const nameParts = (sourceProforma.customer || "").trim().split(/\s+/);
    setData({
      ...DEFAULT,
      process: "ticket",
      category: wizardDevices[0]?.category || undefined,
      devices: wizardDevices.length > 0 ? wizardDevices : [createWizardDevice()],
      activeDeviceIndex: 0,
      contactType: (sourceProforma.company ? "business" : "personal"),
      customer: {
        first: nameParts[0] || "",
        last: nameParts.slice(1).join(" ") || "",
        phone: sourceProforma.phone || "",
        altPhone: "",
        email: sourceProforma.email || "",
        address: "", postal: "", city: "",
        company: sourceProforma.company || "",
      },
      customerId: null,
    });
  }, [fromProformaId, sourceProforma]);

  // Pre-fill data when converting from a Walk-In. Reuses the SAME prefill
  // mechanism as edit: build a WizardData and setData once. Category/brand are
  // resolved from the Device Catalog (modelId → model.categoryId/brandId, else
  // inferCategoryFromName(model)); nothing is guessed beyond that — the user can
  // edit every field before the ticket is created.
  const walkInPrefilledRef = useRef(false);
  useEffect(() => {
    if (!fromWalkInId || walkInPrefilledRef.current) return;
    const w = walkIns.find((x) => x.id === fromWalkInId);
    if (!w) return; // walk-ins may still be hydrating; effect re-runs when they load
    walkInPrefilledRef.current = true;

    // Map EVERY Walk-In device → its own wizard device (spec §13/§45). A
    // multi-device Walk-In converts into a multi-device Ticket with NO device
    // lost. getWalkInDevices synthesizes Device 1 for legacy single-device rows,
    // so single-device conversions behave exactly as before.
    const wDevices = getWalkInDevices(w);
    const wizardDevices = wDevices.map((wd) => {
      // Resolve the catalog model record (by id, else exact name match).
      const modelRec = wd.modelId
        ? deviceModels.find((m) => m.id === wd.modelId)
        : (wd.model ? deviceModels.find((m) => m.name.toLowerCase() === wd.model.toLowerCase()) : undefined);
      const catId = modelRec?.categoryId || wd.category || (wd.model ? inferCategoryFromName(wd.model) : undefined);
      const brandRec = modelRec ? brands.find((b) => b.id === modelRec.brandId) : undefined;
      const dev = createWizardDevice(catId);
      dev.device.model = wd.model || "";
      dev.device.modelId = modelRec?.id;
      // Prefer the walk-in device's own brand text; else the resolved catalog brand.
      dev.device.brand = wd.brand || brandRec?.name || "";
      dev.device.brandId = wd.brandId || brandRec?.id;
      dev.device.imei = wd.imei || "";
      dev.device.imeiType = wd.imeiType === "serial" ? "serial" : "imei";
      dev.device.source = w.source || "";
      dev.job.deviceColour = wd.deviceColour || "";
      dev.job.issue = wd.issue || "";
      return dev;
    });
    // Primary device category drives the wizard's global category default.
    const primaryCategoryId = wizardDevices[0]?.category
      || (w.model ? inferCategoryFromName(w.model) : undefined);

    const nameParts = (w.customer || "").trim().split(/\s+/);

    setData({
      ...DEFAULT,
      category: primaryCategoryId,
      devices: wizardDevices.length > 0 ? wizardDevices : [createWizardDevice(primaryCategoryId)],
      activeDeviceIndex: 0,
      contactType: "personal",
      customer: (() => {
        // Pull the full address from the linked Customer Master record so the
        // lead's location (incl. door/flat no.) carried into the customer at
        // routing time flows all the way to the ticket.
        const cust = w.customerId ? customers.find((c) => c.id === w.customerId) : undefined;
        return {
          first: nameParts[0] || "",
          last: nameParts.slice(1).join(" ") || "",
          phone: w.phone || "",
          altPhone: "",
          email: w.email || "",
          address: cust?.address || "",
          postal: cust?.postalCode || "",
          city: cust?.city || "",
          company: cust?.company || "",
        };
      })(),
      customerId: w.customerId || null,
    });
  }, [fromWalkInId, walkIns, deviceModels, brands, customers]);

  // Pre-fill from a LEAD (Push to Ticket). The lead is read from the Lead
  // context when the user can see it there, else through the store-bucket RPC
  // (reception / store manager). Every device on the lead becomes a ticket
  // device; the customer + exact address carry over; the user can edit anything.
  const [pushLead, setPushLead] = useState<Lead | null>(null);
  const leadPrefilledRef = useRef(false);
  useEffect(() => {
    if (!fromLeadId || pushLead) return;
    const local = leads.find((l) => l.id === fromLeadId);
    if (local) { setPushLead(local); return; }
    let alive = true;
    void fetchLeadForPush(fromLeadId).then((l) => { if (alive && l) setPushLead(l); });
    return () => { alive = false; };
  }, [fromLeadId, leads, pushLead]);
  useEffect(() => {
    if (!fromLeadId || !pushLead || leadPrefilledRef.current) return;
    leadPrefilledRef.current = true;
    const l = pushLead;
    if (isDownstreamGated(l)) {
      toast.error("Contact and qualify this lead first", { description: `${l.leadNo} cannot be pushed to a ticket until it is contacted and qualified.` });
      router.replace(closeTarget);
      return;
    }
    const lDevices = getLeadDevices(l);
    const wizardDevices = lDevices.map((ld) => {
      const modelRec = ld.modelId ? deviceModels.find((m) => m.id === ld.modelId) : undefined;
      const catId = modelRec?.categoryId || ld.categoryId || (ld.label ? inferCategoryFromName(ld.label) : undefined);
      const brandRec = modelRec ? brands.find((b) => b.id === modelRec.brandId) : (ld.brandId ? brands.find((b) => b.id === ld.brandId) : undefined);
      const dev = createWizardDevice(catId);
      dev.device.model = modelRec?.name || ld.label || "";
      dev.device.modelId = modelRec?.id;
      dev.device.brand = brandRec?.name || "";
      dev.device.brandId = brandRec?.id;
      dev.device.source = l.source || "";
      dev.job.issue = ld.issue || "";
      return dev;
    });
    const primaryCategoryId = wizardDevices[0]?.category;
    const nameParts = (l.name || "").trim().split(/\s+/);
    const cust = l.customerId ? customers.find((c) => c.id === l.customerId) : undefined;
    setData({
      ...DEFAULT,
      category: primaryCategoryId,
      devices: wizardDevices.length > 0 ? wizardDevices : [createWizardDevice(primaryCategoryId)],
      activeDeviceIndex: 0,
      contactType: "personal",
      customer: {
        first: nameParts[0] || "",
        last: nameParts.slice(1).join(" ") || "",
        phone: l.number || "",
        altPhone: l.alternateNumber || "",
        email: l.email || "",
        address: cust?.address || [l.locationUnit, l.location].filter(Boolean).join(", "),
        postal: cust?.postalCode || "",
        city: cust?.city || "",
        company: cust?.company || "",
      },
      customerId: l.customerId || null,
      linkedLeadId: l.id,
    });
    if (l.linkedTicketId) toast.info("This lead already has a ticket", { description: `${l.leadNo} is linked to ${l.linkedTicketId}. Creating another is fine for an additional device.` });
  }, [fromLeadId, pushLead, deviceModels, brands, customers]);
  // Pre-fill from a Field Job (Pickup & Drop). Mirrors the walk-in prefill:
  // resolve category/brand from the Device Catalog, prefill customer/device/issue
  // from the field job, and keep customerId so the SAME customer is reused.
  const fieldPrefilledRef = useRef(false);
  useEffect(() => {
    if (!fromFieldJobId || fieldPrefilledRef.current) return;
    const job = getFieldJob(fromFieldJobId);
    if (!job) return; // field jobs may still be hydrating
    fieldPrefilledRef.current = true;

    const modelRec = job.modelId
      ? deviceModels.find((m) => m.id === job.modelId)
      : (job.device ? deviceModels.find((m) => m.name.toLowerCase() === job.device.toLowerCase()) : undefined);
    const categoryId = modelRec?.categoryId || job.category || (job.device ? inferCategoryFromName(job.device) : undefined);
    const brandRec = modelRec ? brands.find((b) => b.id === modelRec.brandId) : undefined;

    const nameParts = (job.customer || "").trim().split(/\s+/);
    const dev = createWizardDevice(categoryId);
    dev.device.model = job.device || "";
    dev.device.modelId = modelRec?.id;
    dev.device.brand = brandRec?.name || "";
    dev.device.brandId = brandRec?.id;
    // Intake channel for a field job is a pickup.
    dev.device.type = "pickup";
    dev.job.issue = job.issue || "";

    setData({
      ...DEFAULT,
      category: categoryId,
      devices: [dev],
      activeDeviceIndex: 0,
      contactType: "personal",
      customer: {
        first: nameParts[0] || "",
        last: nameParts.slice(1).join(" ") || "",
        phone: job.phone || "",
        altPhone: "",
        email: job.email || "",
        address: job.pickupAddress || "", postal: "", city: "", company: "",
      },
      customerId: job.customerId || null,
    });
  }, [fromFieldJobId, getFieldJob, deviceModels, brands]);

  // Preload device categories + images on mount so the wheel renders instantly.
  useEffect(() => {
    loadDeviceCategories();
  }, []);

  // Track dirty state on data change (skip initial load)
  const [initialLoaded, setInitialLoaded] = useState(false);
  useEffect(() => {
    if (initialLoaded) setDirty(true);
    else setInitialLoaded(true);
  }, [data]);

  // Steps that are walked per-device (Device Details, Job Details, Assign
  // Parts, QC): with multiple devices, "Next" walks through the devices one
  // at a time (fill device 1 → Next → device 2 …) and only advances to the
  // next step after the LAST device. Single-device tickets behave exactly as
  // before. Each of these steps always starts back at device 1 — the shared
  // `activeDeviceIndex` is reset to 0 whenever we leave a device-scoped step,
  // so a leftover index from a previous step never leaks forward.
  // Device-scoped steps (walked per-device with multiple devices): Device
  // & Job Details (4), Parts & Quote (5), QC (6). Quote was merged into Parts and
  // Job Details into Device, so the flow is 8 steps.
  const DEVICE_SCOPED_STEPS = [4, 5];
  const next = () => {
    // Quality Check is mandatory for each device before leaving Device & Job.
    if (!isEdit && step === 4) {
      const dev = data.devices[data.activeDeviceIndex];
      if (dev && qcPendingCount(qcCfg, dev) > 0) {
        toast.error("Quality Check is required", { description: "Complete the Quality Check for this device to continue." });
        setQcOpen(true);
        return;
      }
    }
    if (DEVICE_SCOPED_STEPS.includes(step) && data.devices.length > 1 && data.activeDeviceIndex < data.devices.length - 1) {
      setData((prev) => ({ ...prev, activeDeviceIndex: prev.activeDeviceIndex + 1 }));
      return;
    }
    if (DEVICE_SCOPED_STEPS.includes(step)) {
      setData((prev) => ({ ...prev, activeDeviceIndex: 0 }));
    }
    setStep((s) => Math.min(s + 1, 6));
  };
  const back = () => {
    if (DEVICE_SCOPED_STEPS.includes(step) && data.devices.length > 1 && data.activeDeviceIndex > 0) {
      setData((prev) => ({ ...prev, activeDeviceIndex: prev.activeDeviceIndex - 1 }));
      return;
    }
    // When entered directly at Customer (step 2, Process skipped), Back from
    // step 2 closes the wizard rather than revealing the skipped Process step.
    if (step === 1 || (step === 2 && skipToCategory)) {
      attemptNav(closeTarget);
    } else {
      if (DEVICE_SCOPED_STEPS.includes(step) && data.devices.length > 1) {
        // Leaving a device-scoped step backwards (from device 1) into the
        // previous step: land on the LAST device of that previous step, so
        // Back feels symmetric with Next (mirrors how it already worked for
        // step 3 → step 2).
        setData((prev) => ({ ...prev, activeDeviceIndex: prev.devices.length - 1 }));
      }
      setStep((s) => Math.max(1, s - 1));
    }
  };
  // Direct step navigation from the progress indicator. The whole flow shares a
  // single `data` state, so jumping between steps never loses or resets any
  // entered value. No per-step validation is enforced on navigation — required
  // fields are only checked at the final Create action (ConfirmationStep).
  // Jumping into a device-scoped step always starts at device 1, consistent
  // with Next/Back.
  const goToStep = (target: number) => {
    const clamped = Math.min(Math.max(1, target), 6);
    if (DEVICE_SCOPED_STEPS.includes(clamped) && clamped !== step) {
      setData((prev) => ({ ...prev, activeDeviceIndex: 0 }));
    }
    setStep(clamped);
  };

  const attemptNav = (path: string) => {
    if (isEdit && dirty) {
      setPendingNav(path);
      setShowLeaveDialog(true);
    } else {
      router.push(path);
    }
  };

  /** Save the Upload-step photos for a saved ticket (delete removed ones first,
   *  so a replacement fits within the 3-photo limit). Never blocks the ticket. */
  const savePhotos = async (ticketId: string) => {
    if (!ticketId) return;
    if (data.removedPhotoIds.length > 0) {
      const saved = await listTicketPhotos(ticketId);
      for (const p of saved.filter((x) => data.removedPhotoIds.includes(x.id))) {
        const err = await deleteTicketPhoto(p);
        if (err) toast.error("A photo couldn't be removed", { description: err });
      }
    }
    if (data.photos.length === 0) return;
    const { saved, error } = await uploadTicketPhotos(ticketId, data.photos, photoUser?.name);
    if (error) toast.error(saved > 0 ? `${saved} photo(s) saved, some failed` : "Photos not saved", { description: error });
  };
  // Re-entrancy guard: a double-click / Enter + click must never create the
  // same ticket twice. Held for the whole async save; released on early exit or
  // error, and after a cooldown on success (page navigates away meanwhile).
  const saveLockRef = useRef(false);
  const handleSave = async () => {
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    let finished = false;
    try {
      await handleSaveInner();
      finished = true;
    } finally {
      if (finished && !formInvalidRef.current) setTimeout(() => { saveLockRef.current = false; }, 4000);
      else saveLockRef.current = false;
      formInvalidRef.current = false;
    }
  };
  const formInvalidRef = useRef(false);
  const [showSaveErrors, setShowSaveErrors] = useState(false);
  const handleSaveInner = async () => {
    const issues = validateTicketForm(data);
    if (issues.length > 0) {
      const first = issues[0];
      setShowSaveErrors(true);
      setData((prev) => ({ ...prev, activeDeviceIndex: first.deviceIndex ?? prev.activeDeviceIndex }));
      setStep(first.step);
      toast.error("Please fill the mandatory fields", { description: issues.map((i) => i.message).join(" ") });
      formInvalidRef.current = true;
      return;
    }
    if (!isEdit) {
      const missing = data.devices.findIndex((d) => qcPendingCount(qcCfg, d) > 0);
      if (missing >= 0) {
        toast.error("Quality Check is required", { description: data.devices.length > 1 ? `Complete the Quality Check for device ${missing + 1}.` : "Complete the Quality Check on the Device & Job step." });
        setData((prev) => ({ ...prev, activeDeviceIndex: missing }));
        setStep(4);
        setQcOpen(true);
        formInvalidRef.current = true;
        return;
      }
    }
    const customerName = `${data.customer.first} ${data.customer.last}`.trim() || "Walk-in Customer";
    const primaryDevice = data.devices[0];
    const allParts = data.devices.flatMap((d) => d.parts);
    const defaultResMinutes = Number(settings.ticketDefaultResolutionMinutes) || 59;
    const defaultStatus = (settings.ticketDefaultStatus || "in_progress") as TicketStatus;
    const resMinutes = Number(primaryDevice.job.resolutionMinutes) || defaultResMinutes;
    const createdAt = isEdit ? (tickets.find((t) => t.id === editId)?.createdAt || new Date().toISOString()) : new Date().toISOString();
    // If a custom resolution date was set, use it directly as dueDate
    const dueDate = primaryDevice.job.customResolutionDate
      ? primaryDevice.job.customResolutionDate
      : new Date(new Date(createdAt).getTime() + resMinutes * 60_000).toISOString();

    // If no existing customer was selected (picker wasn't used) but customer
    // details were typed, resolve through the shared Customer Master dedup
    // service rather than blindly creating a new record — this is the ONLY
    // path in the app that previously skipped duplicate detection entirely.
    let finalCustomerId = data.customerId;
    if (!finalCustomerId && data.customer.first && data.customer.phone) {
      // Two-logic origin: if this person came from a LEAD/CRM contact, the
      // customer is "Sales" (captureSource "lead"); otherwise it's created
      // individually here → "Manual" (captureSource "ticket").
      const origin = resolvePromotionOrigin(
        { mobile: data.customer.phone.trim(), email: data.customer.email.trim() },
        contacts,
        leads,
      );
      // Lead Type "Walk-In" (or a ticket made from a Walk-In) means the person
      // came to the counter: capture them as a Walk-In customer, not "Ticket".
      const walkInIntake = !!fromWalkInId || data.devices.some((wd) => isWalkInLeadType(wd.device.type));
      const { customer, created } = findOrCreateCustomer(
        {
          firstName: data.customer.first.trim(),
          lastName: data.customer.last.trim(),
          mobile: data.customer.phone.trim(),
          altMobile: data.customer.altPhone.trim(),
          email: data.customer.email.trim(),
          type: data.contactType,
          captureSource: origin.fromLead ? "lead" : walkInIntake ? "walk_in" : "ticket",
          source: origin.fromLead ? "sales" : walkInIntake ? "direct_walkin" : undefined,
          company: data.customer.company.trim(),
          address: data.customer.address.trim(),
          city: data.customer.city.trim(),
          postalCode: data.customer.postal.trim(),
        },
        customers
      );
      if (created) addCustomer(customer);
      finalCustomerId = customer.id;
      // Link the originating CRM contact to this customer so it stops showing
      // as an unpromoted prospect (kills the duplicate in the CRM tab).
      if (origin.contactId) {
        void updateContact(origin.contactId, { customerId: customer.id });
      }
    }

    // Build DeviceRecord[] for multi-device storage
    const deviceRecords: import("@/lib/mock-data").DeviceRecord[] = data.devices.map((wd, i) => ({
      id: wd.id,
      brand: wd.device.brand,
      model: wd.device.model,
      // Durable Category → Brand → Model relationship ids. Text (brand/model)
      // is kept alongside for display + backward-compat.
      brandId: wd.device.brandId || undefined,
      modelId: wd.device.modelId || undefined,
      imei: wd.device.imei,
      // Persist identifierType derived from the value so the stored type can
      // never disagree with the entered identifier (single source of truth).
      imeiType: wd.device.imei
        ? resolveIdentifierType(wd.device.imei)
        : ((wd.device.imeiType as "imei" | "serial") || "imei"),
      // Category is a per-device property. Each device stores its OWN selection.
      // Only the primary device (index 0) may fall back to the wheel's global
      // value for backward-compat; additional devices never inherit it, so
      // Device 2's category can never be overwritten by Device 1's.
      category: wd.category || (i === 0 ? data.category : "") || "",
      categoryId: wd.category || (i === 0 ? data.category : "") || undefined,
      type: wd.device.type,
      source: wd.device.source,
      assignedBy: wd.device.assignedBy,
      assignedTo: wd.device.assignedTo,
      issue: wd.job.issue || wd.job.description || "General service",
      description: wd.job.description,
      jobType: wd.job.jobType,
      priority: (wd.job.priority as any) || "normal",
      warranty: wd.job.warrantyValue && wd.job.warrantyUnit
        ? `${wd.job.warrantyValue} ${wd.job.warrantyUnit.charAt(0).toUpperCase() + wd.job.warrantyUnit.slice(1)}`
        : wd.job.warranty || "",
      warrantyValue: wd.job.warrantyValue ? Number(wd.job.warrantyValue) : undefined,
      warrantyUnit: (wd.job.warrantyUnit || undefined) as "days" | "months" | "years" | undefined,
      // Persist the selected device colour explicitly with the device record.
      deviceColour: wd.job.deviceColour || undefined,
      resolutionMinutes: Number(wd.job.resolutionMinutes) || defaultResMinutes,
      accessories: wd.job.accessories,
      notes: wd.job.notes,
      // Estimate = the OPTIONAL service charge, counted ONLY when the device's
      // "Add service estimate" toggle (Parts step) is on. 0 means no estimate —
      // so downstream surfaces bill parts + estimate (the final price) instead
      // of estimate-or-parts.
      estimate: wd.job.estimateEnabled ? (Number(wd.job.estimate) || 0) : 0,
      parts: wd.parts.length > 0 ? wd.parts.map((p) => ({ ...p, status: "planned" as const })) : [],
      qc: wd.qc,
      qcNotes: wd.qcNotes,
      qcTemplateId: wd.qcTemplateId,
      // Per-device status. A device that already has a saved status (existing
      // ticket being edited) KEEPS it — so editing a multi-device ticket never
      // resets Device 2's independent status. Brand-new devices (and every
      // device on a brand-new ticket) start at the configured default status
      // (Settings → Tickets → Workflow).
      status: wd.status ?? defaultStatus,
    }));

    // Ticket final price = (optional service estimate) + (inventory parts) per
    // device, summed across devices. When no estimate was added the device
    // total is simply its parts; the estimate is never a parts fallback.
    const subtotal = data.devices.reduce((s: number, wd: any) => {
      const est = wd.job.estimateEnabled ? (Number(wd.job.estimate) || 0) : 0;
      const parts = wd.parts.reduce((ps: number, p: any) => ps + (Number(p.total) || 0), 0);
      return s + est + parts;
    }, 0);
    // Tax computation removed — ticket total is estimate + parts only (no GST)
    const ticketGstRate = 0;
    const ticketSgstRate = 0;
    const ticketCgstRate = 0;
    const ticketSgst = 0;
    const ticketCgst = 0;
    const ticketTotal = subtotal;

    const ticketData: Ticket = {
      id: editId || genId(),
      customer: customerName,
      phone: data.customer.phone || "+91 00000 00000",
      email: data.customer.email || undefined,
      address: [data.customer.address, data.customer.city, data.customer.postal].filter(Boolean).join(", ") || undefined,
      company: data.customer.company || undefined,
      // Primary device fields (backward compat — uses first device with data, or fallback)
      device: primaryDevice.device.brand || data.category || "others",
      model: deviceRecords.length > 1
        ? `${primaryDevice.device.model || primaryDevice.device.brand || "Device"} + ${deviceRecords.length - 1} more`
        : (primaryDevice.device.model || "Unknown Device"),
      issue: deviceRecords.length > 1
        ? `${deviceRecords.length} devices - ${primaryDevice.job.issue || "Repair"}`
        : (primaryDevice.job.issue || primaryDevice.job.description || "General service"),
      items: data.devices.filter((wd) => wd.device.imei).map((wd) => ({
        device: wd.device.brand || data.category || "others",
        model: wd.device.model || "Unknown Device",
        serial: wd.device.imei,
        issue: wd.job.issue || "General service",
        service: wd.job.issue || "Repair",
      })),
      parts: allParts.length > 0 ? allParts.map((p) => ({ ...p, status: "planned" as const })) : undefined,
      // Ticket-level status is the AGGREGATE of the per-device statuses. For a
      // brand-new ticket every device is at the default, so this equals the
      // default (no behaviour change). On edit it reflects the preserved
      // per-device statuses, keeping the parent ticket consistent with its
      // devices (single source of aggregation: deriveTicketStatus).
      status: deriveTicketStatus(deviceRecords) as TicketStatus,
      priority: (primaryDevice.job.priority as any) || "normal",
      technician: primaryDevice.device.assignedTo || "Unassigned",
      createdAt,
      dueDate,
      resolutionMinutes: resMinutes,
      amount: ticketTotal,
      service: deviceRecords.length > 1
        ? `${deviceRecords.length} device repair`
        : (primaryDevice.job.issue || "Repair"),
      source: primaryDevice.device.source || undefined,
      imeiType: primaryDevice.device.imei ? resolveIdentifierType(primaryDevice.device.imei) : undefined,
      internalNotes: primaryDevice.job.notes || undefined,
      customerId: finalCustomerId || undefined,
      customerType: data.contactType as "personal" | "business",
      gstNumber: data.gstNumber || undefined,
      gstRate: ticketGstRate || undefined,
      sgstRate: ticketSgstRate || undefined,
      cgstRate: ticketCgstRate || undefined,
      sgst: ticketSgst || undefined,
      cgst: ticketCgst || undefined,
      // Multi-device data — always store for data consistency
      devices: deviceRecords,
      // Origin links for full Lead ↔ Walk-In/Field ↔ Ticket traceability.
      linkedWalkInId: fromWalkInId || (isEdit ? tickets.find((t) => t.id === editId)?.linkedWalkInId : undefined) || undefined,
      linkedFieldJobId: fromFieldJobId || (isEdit ? tickets.find((t) => t.id === editId)?.linkedFieldJobId : undefined) || undefined,
      linkedLeadId: (fromLeadId ? pushLead?.id : undefined)
        || (fromFieldJobId ? getFieldJob(fromFieldJobId)?.leadId : undefined)
        || (fromWalkInId ? walkIns.find((w) => w.id === fromWalkInId)?.linkedLeadId : undefined)
        // A DIRECT ticket explicitly linked to an open lead in the Contact step.
        || (data.linkedLeadId || undefined)
        || (isEdit ? tickets.find((t) => t.id === editId)?.linkedLeadId : undefined) || undefined,
      // ── Record type + Estimate lifecycle ──
      // Estimate mode → save as an ESTIMATE record starting at Waiting for
      // Approval. An edit preserves the existing record's type/status. A normal
      // ticket (incl. estimate→ticket conversion) is recordType "ticket".
      recordType: isEstimateMode ? "estimate" : "ticket",
      estimateStatus: isEstimateMode
        ? (isEdit ? (editingRecord?.estimateStatus ?? "waiting_approval") : "waiting_approval")
        : undefined,
      // Preserve conversion links on edit; the estimate→ticket link is stamped
      // AFTER creation (see below) since the new ticket id isn't known yet.
      convertedTicketId: isEdit ? editingRecord?.convertedTicketId : undefined,
      convertedFromEstimateId: fromEstimateId
        || (isEdit ? tickets.find((t) => t.id === editId)?.convertedFromEstimateId : undefined)
        || undefined,
      // Expired-warranty → new paid Ticket origin (spec §27). Preserved on edit.
      createdFromTicketId: fromTicketId
        || (isEdit ? tickets.find((t) => t.id === editId)?.createdFromTicketId : undefined)
        || undefined,
      createdFromReason: (fromTicketId ? fromTicketReason : undefined)
        || (isEdit ? tickets.find((t) => t.id === editId)?.createdFromReason : undefined)
        || undefined,
    };

    if (isEdit) {
      updateTicket(editId, ticketData);
      await savePhotos(editId!);
      setDirty(false);
      setShowSaveToast(true);
      setTimeout(() => {
        router.push(`/tickets/${editId}`);
      }, 800);
    } else {
      // addTicket assigns the real sequential ticket number (T-001, …) from the
      // DB and returns it. Use that id everywhere downstream.
      const newId = await addTicket(ticketData);
      await savePhotos((newId as string) || ticketData.id);
      // Tracks whether the originating Lead was linked by any EXPLICIT path
      // (direct banner link / walk-in / field conversion). When it stays false
      // the automatic identity safety net runs after the conversion blocks.
      let leadLinked = false;
      // ── DIRECT ticket → explicitly-linked Lead (spec §26/§28/§103) ──
      // When the Contact step linked an OPEN lead to a direct ticket (not a
      // walk-in/field conversion, which are handled below), carry the ticket
      // link back to that Lead and record the conversion event so the Lead
      // Table flips to "Ticket Created" at once. The lead's Sales Agent is
      // preserved — this only sets the operational link.
      if (data.linkedLeadId && !fromWalkInId && !fromFieldJobId && !fromLeadId) {
        const linkId = newId || ticketData.id;
        await updateLead(data.linkedLeadId, { linkedTicketId: linkId, conversionSource: "ticket" });
        await recordConversionEvent(data.linkedLeadId, "ticket_created", { targetType: "ticket", targetId: linkId, targetLabel: (newId as string) || linkId });
        leadLinked = true;
      }
      // ── PUSH TO TICKET from a Lead (Lead Table / store Assigned bucket) ──
      // The server link (RPC) works for users who cannot UPDATE leads (store
      // manager, reception). The owning Sales Agent / assignment is never
      // touched; only the ticket link + conversion event are written.
      if (fromLeadId && pushLead && !fromWalkInId && !fromFieldJobId) {
        const linkId = (newId as string) || ticketData.id;
        const ok = await linkTicketToLeadRpc(pushLead.id, linkId, linkId);
        const inCtx = leads.some((l) => l.id === pushLead.id);
        if (!ok || (inCtx && allow(can, CAP.lead.edit))) {
          // Local mode, or keep the in-memory Lead Table in step for editors.
          await updateLead(pushLead.id, { linkedTicketId: pushLead.linkedTicketId || linkId, conversionSource: "ticket" });
          await recordConversionEvent(pushLead.id, "ticket_created", { targetType: "ticket", targetId: linkId, targetLabel: linkId });
        }
        leadLinked = true;
      }
      // ── Estimate → Ticket conversion (atomic, spec §21/§22/§45/§46) ──
      // Only AFTER the Ticket is successfully created do we mark the source
      // Estimate "Converted Ticket" and link it to the new Ticket. If addTicket
      // had failed the estimate would remain Waiting for Approval (no premature
      // conversion). The Estimate itself is never deleted or overwritten — it
      // stays as the historical quote record.
      if (fromEstimateId && sourceEstimate && sourceEstimate.estimateStatus !== "converted") {
        const linkId = newId || ticketData.id;
        await updateTicket(fromEstimateId, {
          estimateStatus: "converted",
          convertedTicketId: linkId,
        });
      }
      // ── Proforma → Ticket linkage (quote-first lifecycle) ──
      // When this ticket was created FROM a proforma (directly, or via its
      // source estimate), stamp the proforma with the resulting ticket so its
      // "Push to Invoice" now resolves the ticket and its lineage shows the
      // full Estimate → Proforma → Ticket → Invoice chain. The proforma stays a
      // proforma (it becomes "converted" only when a real invoice is created).
      if (sourceProforma) {
        const linkId = newId || ticketData.id;
        await updateInvoice(sourceProforma.id, { sourceTicketId: linkId });
      }
      // Walk-In conversion: link the created ticket back to its source walk-in
      // and mark it converted. This is the ONLY place a walk-in becomes
      // "Converted Ticket" — clicking Convert alone never creates a ticket.
      if (fromWalkInId) {
        const linkId = newId || ticketData.id;
        const srcW = walkIns.find((w) => w.id === fromWalkInId);
        // Auto-terminate the follow-up lifecycle on conversion (spec §24/§45/§46):
        // any active schedule is recorded in history with a "converted" outcome,
        // the active reminder is cleared so no future notification can fire, and
        // the walk-in becomes Converted Ticket — all in this single update.
        const followUpClose: Partial<WalkIn> = {};
        if (srcW) {
          const hadActive = !!srcW.followUpDate && srcW.followUpStatus !== "done";
          if (hadActive) {
            const attempt = (srcW.followUpHistory?.length ?? 0) + 1;
            followUpClose.followUpHistory = [
              ...(srcW.followUpHistory ?? []),
              {
                attempt,
                scheduledDate: srcW.followUpDate!,
                scheduledTime: srcW.followUpTime,
                completedAt: new Date().toISOString(),
                outcome: "converted",
                comment: "Auto-closed on ticket conversion",
              },
            ];
          }
          // Clear the active schedule + mark the lifecycle done regardless.
          followUpClose.followUpStatus = "done";
          followUpClose.followUpDate = undefined;
          followUpClose.followUpTime = undefined;
          followUpClose.followUpAttempt = undefined;
          followUpClose.followUpComments = undefined;
          followUpClose.followUpReadAt = srcW.followUpReadAt || new Date().toISOString();
        }
        await updateWalkIn(fromWalkInId, {
          status: "converted_ticket",
          linkedTicketId: linkId,
          ticketId: linkId,
          convertedAt: new Date().toISOString(),
          ...followUpClose,
        });
        // Carry the ticket link back to the originating Lead (Store-to-Store).
        const srcWalkIn = walkIns.find((w) => w.id === fromWalkInId);
        if (srcWalkIn?.linkedLeadId) {
          await updateLead(srcWalkIn.linkedLeadId, { linkedTicketId: linkId, finalResult: "Converted to Ticket", conversionSource: "ticket" });
          await recordConversionEvent(srcWalkIn.linkedLeadId, "ticket_created", { targetType: "ticket", targetId: linkId, targetLabel: (newId as string) || linkId });
          leadLinked = true;
        }
      }
      // Field Job conversion (Pickup & Drop): link the ticket to the field job
      // (moving it to In Repair) and back to the originating Lead. The device is
      // now on the workbench — the field layer waits for the repair milestone.
      if (fromFieldJobId) {
        const linkId = newId || ticketData.id;
        const job = getFieldJob(fromFieldJobId);
        // Link the specific ticket device so the Field table's MODEL / INVOICE
        // columns resolve to the right device on a multi-device ticket. A field
        // job concerns one device — use the first device on the new ticket.
        const firstDeviceId = ticketData.devices?.[0]?.id;
        await linkFieldTicket(fromFieldJobId, linkId, { setInRepair: true, ticketDeviceId: firstDeviceId });
        // Server-side chain (Lead ← Field job ← Ticket): works for store managers / reception
        // who cannot update leads or field jobs themselves.
        const chain = await chainLinkTicket(linkId, { leadId: job?.leadId, jobId: fromFieldJobId });
        if (job?.leadId) {
          // Keep the in-memory Lead Table in step (editors / local mode); the DB link is already done.
          if (!chain.ok || (leads.some((l) => l.id === job.leadId) && allow(can, CAP.lead.edit))) {
            await updateLead(job.leadId, { linkedTicketId: linkId, conversionSource: "ticket" });
            await recordConversionEvent(job.leadId, "ticket_created", { targetType: "ticket", targetId: linkId, targetLabel: (newId as string) || linkId });
          }
          leadLinked = true;
        }
      }
      // ── AUTOMATIC attribution safety net (spec §25/§28/§102/§103) ──
      // If NO explicit link fired above (direct banner link, walk-in or field
      // conversion), try to recover the originating Lead by the customer's
      // identity. This is what flips a ROUTED Walk-In lead (which never got a
      // two-way link at routing time) to "Ticket Created" the moment its ticket
      // is created — no manual "link" click. A no-op when nothing matches.
      if (!leadLinked) {
        const linkId = newId || ticketData.id;
        await autoLinkByIdentity(
          "ticket",
          linkId,
          { customerId: finalCustomerId || undefined, phone: ticketData.phone, email: ticketData.email },
          (newId as string) || linkId,
        );
      }
      // ── Ticket Type = Walk-In → auto-create/link ONE Walk-In record ──
      //
      // PATH B (spec §6/§14/§40): a Ticket created with Type = Walk-In must
      // produce the corresponding Walk-In record as part of the SAME business
      // transaction — the user never creates a separate Walk-In by hand.
      //
      // Guards (spec §7/§13/§21):
      //   • Only when the primary device's Type is "walkin". Pick-Up / On-Site
      //     never create a Walk-In (§21/§42/§43).
      //   • Skipped when this ticket was itself converted FROM a Walk-In
      //     (`fromWalkInId`) — that record was already linked above, so creating
      //     another here would duplicate it (§12/§13/§41).
      //   • Skipped for Field-Job conversions (Pick-Up route).
      //   • The Walk-In is only created HERE — after the ticket is saved — never
      //     when the user merely selects the type in the form (§7).
      //
      // Data flow (spec §8/§9/§10/§11): reuse the SAME customer (finalCustomerId),
      // the ticket's device model/id, the job issue, the exact canonical source,
      // and the ticket id. Walk-In Type is derived from the source mapping while
      // the EXACT source is preserved separately (§4/§5/§37).
      const primaryType = primaryDevice.device.type;
      if (primaryType === "walkin" && !fromWalkInId && !fromFieldJobId) {
        const linkId = newId || ticketData.id;
        // The exact source, canonicalised (Google/Meta/GMB/YouTube/Organic/Reference).
        const exactSource = canonicalizeSource(primaryDevice.device.source) || "Organic";
        // Source → Walk-In Type (Marketing for paid channels, else Organic).
        const walkInType = ticketSourceToWalkInType(exactSource);
        const nowIso = new Date().toISOString();

        // ── Map EVERY ticket device → a Walk-In device (spec §9/§10/§12/§29) ──
        // The critical fix: build the WHOLE device array from `deviceRecords`
        // (all devices on the ticket), NEVER just the primary device. Each
        // ticket device maps 1:1 to its own Walk-In device record, in order, so
        // Device 1 → Walk-In Device 1, Device 2 → Walk-In Device 2, … with no
        // overwrite. `deviceRecords` was built above from ALL data.devices.
        const walkInDevices: WalkInDevice[] = deviceRecords.map((dr) =>
          createWalkInDevice({
            model: dr.model || "",
            modelId: dr.modelId || undefined,
            brand: dr.brand || undefined,
            brandId: dr.brandId || undefined,
            category: dr.category || undefined,
            imei: dr.imei || undefined,
            imeiType: dr.imeiType === "serial" ? "serial" : (dr.imei ? "imei" : undefined),
            deviceColour: dr.deviceColour || undefined,
            issue: dr.issue || "",
          }),
        );
        const walkInPrimary = walkInDevices[0];
        // Only store the array when there is genuinely more than one device, so
        // single-device ticket→walk-in rows stay byte-identical to before.
        const walkInDevicesField = walkInDevices.length > 1 ? walkInDevices : undefined;
        // Primary issue for the flat/summary field (matches Walk-In's own
        // summary convention: "N devices — <primary issue>").
        const walkInPrimaryIssue = walkInPrimary?.issue || primaryDevice.job.issue || "";
        const walkInFlatIssue = walkInDevices.length > 1
          ? `${walkInDevices.length} devices - ${walkInPrimaryIssue || "Repair"}`
          : walkInPrimaryIssue;

        // Duplicate protection (spec §13): if a walk-in already points at this
        // ticket (e.g. re-save / retry), UPDATE it instead of creating a second.
        const existing = walkIns.find(
          (w) => w.linkedTicketId === linkId || w.ticketId === linkId,
        );
        if (existing) {
          await updateWalkIn(existing.id, {
            type: walkInType,
            source: exactSource,
            customerId: finalCustomerId || existing.customerId,
            customer: customerName,
            phone: ticketData.phone,
            email: ticketData.email,
            // ALL devices carried over (spec §9/§44) — plus the primary mirrored
            // onto the flat fields for search + summary display.
            devices: walkInDevicesField,
            category: walkInPrimary?.category || existing.category || "",
            model: walkInPrimary?.model || primaryDevice.device.model || ticketData.model,
            modelId: walkInPrimary?.modelId || primaryDevice.device.modelId || undefined,
            issue: walkInFlatIssue,
            status: "converted_ticket",
            linkedTicketId: linkId,
            ticketId: linkId,
            convertedAt: existing.convertedAt || nowIso,
          });
        } else {
          // Create the linked Walk-In. It is born already Converted to Ticket
          // (Status = Converted Ticket → derived Final Status = Won Customer,
          // spec §17/§18/§40), participating in the SAME Walk-In reporting as a
          // direct entry (§16/§38) — no separate "Ticket Walk-Ins" category.
          const walkInRecord: WalkIn = {
            id: genWalkInId(),
            walkInNumber: nextWalkInNumber(walkIns),
            // Ticket-created date drives the Walk-In date (§8).
            date: (ticketData.createdAt || nowIso).slice(0, 10),
            time: new Date(ticketData.createdAt || nowIso).toTimeString().slice(0, 5),
            type: walkInType,
            customer: customerName,
            phone: ticketData.phone,
            email: ticketData.email,
            source: exactSource,
            // ALL devices copied from the ticket (spec §9/§12/§44). Flat fields
            // mirror the primary device for search + summary.
            devices: walkInDevicesField,
            category: walkInPrimary?.category || primaryDevice.category || data.category || "",
            model: walkInPrimary?.model || primaryDevice.device.model || ticketData.model || "",
            modelId: walkInPrimary?.modelId || primaryDevice.device.modelId || undefined,
            issue: walkInFlatIssue || "",
            reasons: [],
            status: "converted_ticket",
            // SAME centralized customer (§9) — no second customer is created.
            customerId: finalCustomerId || undefined,
            // Stable FK link both ways (§6/§23/§31).
            linkedTicketId: linkId,
            ticketId: linkId,
            convertedAt: nowIso,
            invoiceValue: 0,
            businessValue: 0,
          };
          await addWalkIn(walkInRecord);
        }
      }
      // Update customer stats (totalTickets, lastVisit)
      if (finalCustomerId) {
        const cust = customers.find((c) => c.id === finalCustomerId);
        if (cust) {
          updateCustomer(finalCustomerId, {
            totalTickets: cust.totalTickets + 1,
            totalRepairs: cust.totalRepairs + 1,
            lastVisit: new Date().toISOString(),
            lifetimeValue: cust.lifetimeValue + ticketTotal,
          });
        }
      }
      // Reserve stock for parts (across all devices)
      if (allParts.length > 0) {
        allParts.forEach((p: any) => {
          const item = inventory.find((i: any) => i.id === p.inventoryId);
          if (item) {
            updateInventoryItem(p.inventoryId, { reservedStock: (item.reservedStock || 0) + p.qty });
          }
        });
      }
      setCreatedTicketId(newId || ticketData.id);
      setShowSuccessAnimation(true);
    }
  };

  const handleSubmit = handleSave;

  if (showSuccessAnimation && !isEdit) {
    return (
      <CreationSuccess
        type="ticket"
        id={createdTicketId}
        isEstimate={isEstimateMode}
        onComplete={() => {
          setShowSuccessAnimation(false);
          setSubmitted(true);
        }}
      />
    );
  }

  if (submitted && !isEdit) {
    return (
      <CompletionScreen
        type="ticket"
        id={createdTicketId}
        isEstimate={isEstimateMode}
        onBack={() => router.push("/tickets")}
        onEdit={() => router.push(`/tickets/${createdTicketId}`)}
      />
    );
  }

  // ── Permission gate: creating a ticket/estimate requires CAP.ticket.create;
  //    editing an existing one requires CAP.ticket.edit. A view-only user who
  //    reaches this URL directly is refused (they use the read-only detail
  //    page to view). Server + RLS remain the real enforcement. ──
  const canUseWizard = isEdit ? allow(can, CAP.ticket.edit) : allow(can, CAP.ticket.create);
  if (!canUseWizard) {
    return (
      <NoPermission
        title={isEdit ? "You can't edit this ticket" : "You can't create tickets"}
        subtitle="Ask an administrator to grant the matching Tickets permission in Settings → Roles & Permissions."
      />
    );
  }

  return (
    <TicketErrorsContext.Provider value={showSaveErrors}>
      <WizardShell
        step={step}
        onBack={back}
        onStepClick={goToStep}
        onClose={isEdit ? () => attemptNav(`/tickets/${editId}`) : undefined}
        closeHref={isEdit ? undefined : closeTarget}
        title={isEdit
          ? `Edit ${isEstimateMode ? "Estimate" : "Ticket"} ${tickets.find((t) => t.id === editId)?.ticketNo ?? editId}`
          // On the final Confirmation step in estimate mode, relabel the big
          // heading "Estimate Confirmation" (matches the Create Estimate CTA).
          : (isEstimateMode && step === 6 ? "Photos & Estimate Confirmation" : titleFor(step))}
        subtitle={isEdit
          ? `Update ${isEstimateMode ? "estimate" : "ticket"} details below.`
          : (isEstimateMode && step === 6 ? "Add photos, then verify all details before creating the estimate." : subtitleFor(step))}
        isEdit={isEdit}
        footer={isEdit ? (
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
            <Button variant="outline" size="md" onClick={back} disabled={step <= 1}>
              <ArrowLeft className="h-4 w-4" /> Previous
            </Button>
            <Button size="md" onClick={handleSave}>
              Save Changes
            </Button>
            <Button variant="outline" size="md" onClick={next} disabled={step >= 6}>
              {DEVICE_SCOPED_STEPS.includes(step) && data.devices.length > 1 && data.activeDeviceIndex < data.devices.length - 1
                ? <>Next Device ({data.activeDeviceIndex + 2}/{data.devices.length})</>
                : <>Next</>} <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        ) : undefined}
      >
        <div className={cn("mx-auto", (step === 2 || step === 3 || step === 4 || step === 6) ? "max-w-5xl" : "max-w-3xl")}>
          {step === 1 && (
            <ProcessSelector
              value={data.process}
              onChange={(id) => {
                if (id === "invoice") { router.push("/invoice/create"); return; }
                if (id === "stock") { router.push("/inventory/add-item"); return; }
                if (id === "contact") { 
                  // Contact process stays in place — will open the modal
                  // below and return to the process selector
                  setShowContactModal(true); 
                  return; 
                }
                if (id === "walkin") { router.push("/walk-in"); return; }
                // Warranty has its own first step — a search over previous
                // Tickets to check per-device eligibility before a claim can be
                // raised (spec §11/§12/§60). It is NOT captured through this
                // create wizard, so we hand off to the dedicated warranty flow.
                if (id === "warranty") { router.push("/tickets/warranty"); return; }
                // "ticket" and "estimate" both use THIS wizard. The process is
                // stored on the wizard data and stamped as recordType on save
                // (estimate → recordType "estimate", Waiting for Approval).
                setData({ ...data, process: id }); setTimeout(next, 180);
              }}
            />
          )}
          {step === 2 && <CustomerStep data={data} setData={setData} onNext={next} isEdit={isEdit} />}
          {step === 3 && (
            <CategoryWheel
              value={data.category}
              onChange={(id) => {
                // Auto-select Apple brand for Apple product categories
                const APPLE_CATEGORIES = ["iphone", "macbook", "imac", "ipad", "iwatch"];
                const isApple = APPLE_CATEGORIES.includes(id);
                const appleBrandName = isApple ? (brands.find((b) => b.name === "Apple")?.name || "Apple") : "";
                const updatedDevices = data.devices.map((d, i) => {
                  if (i !== data.activeDeviceIndex) return d;
                  // Set Apple brand for Apple categories, clear brand for others
                  const device = isApple
                    ? { ...d.device, brand: appleBrandName }
                    : { ...d.device, brand: "" };
                  return { ...d, category: id, device };
                });
                setData({ ...data, category: id, devices: updatedDevices });
              }}
              onNext={next}
              isEdit={isEdit}
            />
          )}
          {step === 4 && (
            <DeviceForm
              data={data}
              setData={setData}
              onNext={next}
              isEdit={isEdit}
              after={
                <JobDetailsForm
                  key={data.devices[data.activeDeviceIndex]?.id}
                  data={data}
                  setData={setData}
                  qcPending={qcPendingCount(qcCfg, data.devices[data.activeDeviceIndex])}
                  qcTotal={qcRequiredIds(qcCfg, data.devices[data.activeDeviceIndex]).length}
                  onOpenQC={() => setQcOpen(true)}
                />
              }
            />
          )}
          {step === 5 && <PartsAssignment data={data} setData={setData} onNext={next} isEdit={isEdit} />}
          {step === 6 && <PhotosConfirmStep data={data} setData={setData} onSubmit={handleSubmit} isEdit={isEdit} ticketId={editId} isEstimate={isEstimateMode} />}
        </div>
      </WizardShell>
      {qcOpen && (
        <QCForm
          data={data}
          setData={setData}
          isEdit={isEdit}
          onFinish={() => setQcOpen(false)}
          onClose={() => setQcOpen(false)}
        />
      )}

      {/* Unsaved changes dialog */}
      {showLeaveDialog && (
        <ModalPortal>
        <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={() => setShowLeaveDialog(false)}>
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-card shadow-2xl ring-1 ring-border p-6">
            <h3 className="text-base font-bold">Unsaved Changes</h3>
            <p className="mt-1.5 text-sm text-muted-foreground">You have unsaved changes to this ticket.</p>
            <div className="mt-5 flex flex-col gap-2">
              <Button size="md" onClick={() => { setShowLeaveDialog(false); handleSave(); }}>
                Save Changes
              </Button>
              <Button variant="outline" size="md" onClick={() => { setShowLeaveDialog(false); setDirty(false); if (pendingNav) router.push(pendingNav); }}>
                Discard Changes
              </Button>
              <button onClick={() => setShowLeaveDialog(false)} className="text-sm font-medium text-muted-foreground hover:text-foreground transition py-2">
                Continue Editing
              </button>
            </div>
          </motion.div>
        </div>
        </ModalPortal>
      )}

      {/* Save toast */}
      <AnimatePresence>
        {showSaveToast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-6 left-1/2 -translate-x-1/2 z-[70] flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white shadow-lg"
          >
            <CheckCircle2 className="h-4 w-4" /> Ticket updated successfully
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Contact Modal — the modal itself persists the CRM Contact
          (useLeads().addContact) and shows a success toast; this callback
          just PREFILLS the name/phone/email fields onto the in-progress
          ticket draft so the next process the user picks (e.g. New Ticket)
          doesn't need to retype them. Deliberately does NOT set
          data.customerId — this person hasn't started a service/commercial
          relationship yet, so no Customer Master record is created here.
          Promotion to a real Customer happens automatically, at save time,
          via the existing findOrCreateCustomer call below when a ticket is
          actually created for them. */}
      <AddContactModal
        isOpen={showContactModal}
        onClose={() => setShowContactModal(false)}
        onContactResolved={(contact) => {
          setData({
            ...data,
            customer: {
              first: contact.firstName,
              last: contact.lastName,
              phone: contact.mobile ?? contact.phone ?? "",
              altPhone: "",
              email: contact.email ?? "",
              address: contact.address ?? "",
              postal: "",
              city: contact.city ?? "",
              company: "",
            },
          });
          setShowContactModal(false);
        }}
        title="Add Contact"
        description="Capture a prospect's details - no ticket or invoice needed yet"
      />
    </TicketErrorsContext.Provider>
  );
}

/* ---------------- Process Selector (Premium) ---------------- */

const PROCESS_CARDS: {
  id: string;
  title: string;
  desc: string;
  icon: React.ReactNode;
  gradient: string;
  accentColor: string;
  badge?: string;
}[] = [
  {
    id: "ticket",
    title: "New Ticket",
    desc: "Create a new repair ticket and track progress",
    icon: <ClipboardList className="h-6 w-6" />,
    gradient: "from-blue-400/80 to-blue-600/80",
    accentColor: "#4361EE",
    badge: "Popular",
  },
  {
    id: "invoice",
    title: "New Invoice",
    desc: "Create bill, manage payments and send invoices",
    icon: <FileText className="h-6 w-6" />,
    gradient: "from-emerald-400/80 to-emerald-600/80",
    accentColor: "#10B981",
  },
  {
    id: "stock",
    title: "Add Stock",
    desc: "Add new inventory items to your store",
    icon: <Package className="h-6 w-6" />,
    gradient: "from-orange-400/80 to-orange-600/80",
    accentColor: "#F59E0B",
  },
  {
    id: "contact",
    title: "Add Contact",
    desc: "Capture a prospect's details - before any ticket or invoice",
    icon: <UserPlus className="h-6 w-6" />,
    gradient: "from-indigo-400/80 to-indigo-600/80",
    accentColor: "#6366F1",
  },
  {
    id: "estimate",
    title: "Repair Estimate",
    desc: "Send quote and estimated cost to your customer",
    icon: <IndianRupee className="h-6 w-6" />,
    gradient: "from-teal-400/80 to-teal-600/80",
    accentColor: "#14B8A6",
  },
  {
    id: "warranty",
    title: "Warranty",
    desc: "Claim or warranty check process",
    icon: <Shield className="h-6 w-6" />,
    gradient: "from-rose-400/80 to-rose-600/80",
    accentColor: "#F43F5E",
  },
];

function ProcessSelector({ value, onChange }: { value?: string; onChange: (id: string) => void }) {
  return (
    <div className="max-w-[660px] mx-auto">
      {/* Cards Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PROCESS_CARDS.map((card, i) => {
          const isSelected = value === card.id;
          return (
            <motion.button
              key={card.id}
              type="button"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.07 * i + 0.1, duration: 0.45, ease: [0.32, 0.72, 0, 1] }}
              whileHover={{
                y: -6,
                scale: 1.02,
                transition: { type: "spring", stiffness: 400, damping: 25, mass: 0.8 },
              }}
              whileTap={{ scale: 0.97, transition: { duration: 0.1 } }}
              onClick={() => onChange(card.id)}
              className={cn(
                "group relative flex flex-col items-center text-center rounded-2xl border p-3 sm:p-4 cursor-pointer",
                "transition-[background,border-color,box-shadow] duration-350 ease-snappy",
                "backdrop-blur-sm",
                // Thin light-black border + thin black shadow to differentiate boxes
                "border-black/15 shadow-[0_1px_3px_rgba(0,0,0,0.16),0_2px_6px_-2px_rgba(0,0,0,0.12)]",
                // Hover: soft cool-white surface — a hair above pure white with a faint
                // blue tint so it reads as a gentle highlight without clashing with the bg
                "hover:bg-[#F7F9FF] hover:shadow-[0_16px_44px_-10px_rgba(67,97,238,0.38),0_6px_18px_-4px_rgba(0,0,0,0.16)]",
                "hover:border-[#4361EE]",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40 focus-visible:ring-offset-2",
                // Selected vs default
                isSelected
                  ? "bg-[#F7F9FF] border-[#4361EE] shadow-[0_0_0_1px_rgba(67,97,238,0.25),0_14px_34px_-6px_rgba(67,97,238,0.3)] ring-1 ring-[#4361EE]/30"
                  : "bg-white border-black/15 dark:border-zinc-700/60"
              )}
              aria-label={`Create ${card.title}`}
            >
              {/* Badge */}
              {card.badge && (
                <motion.span
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.4, duration: 0.3, ease: [0.32, 0.72, 0, 1] }}
                  className="absolute top-2.5 left-2.5 flex items-center gap-0.5 rounded-full bg-[#4361EE] px-2 py-[1px] text-[9px] font-semibold text-white shadow-sm"
                >
                  <Sparkles className="h-2 w-2" />
                  {card.badge}
                </motion.span>
              )}

              {/* Icon Circle — scales on hover via group */}
              <span
                className={cn(
                  "relative grid h-12 w-12 place-items-center rounded-full text-white",
                  "bg-gradient-to-br shadow-lg",
                  "transition-transform duration-350 ease-snappy",
                  "group-hover:scale-[1.12]",
                  card.gradient
                )}
                style={{
                  boxShadow: `0 8px 24px -6px ${card.accentColor}50`,
                }}
              >
                {card.icon}
                {/* Sparkle decorations — reveal on hover */}
                <span className="absolute -top-0.5 -right-0.5 h-2 w-2 text-[#4361EE]/60 opacity-0 group-hover:opacity-100 transition-all duration-400 ease-snappy group-hover:scale-110 group-hover:-translate-y-0.5 group-hover:translate-x-0.5">
                  <svg viewBox="0 0 8 8" fill="currentColor"><path d="M4 0l.7 2.3L7 3l-2.3.7L4 6l-.7-2.3L1 3l2.3-.7z" /></svg>
                </span>
                <span className="absolute -bottom-0.5 -left-1 h-1.5 w-1.5 text-[#4361EE]/40 opacity-0 group-hover:opacity-100 transition-all duration-400 ease-snappy group-hover:scale-110 group-hover:translate-y-0.5 group-hover:-translate-x-0.5" style={{ transitionDelay: "60ms" }}>
                  <svg viewBox="0 0 8 8" fill="currentColor"><path d="M4 0l.7 2.3L7 3l-2.3.7L4 6l-.7-2.3L1 3l2.3-.7z" /></svg>
                </span>
              </span>

              {/* Title */}
              <h3 className="mt-2 text-[13px] font-bold text-zinc-800 tracking-tight transition-colors duration-350 group-hover:text-[#2A3AB8]">{card.title}</h3>

              {/* Description */}
              <p className="mt-1 text-[11px] text-zinc-500 leading-relaxed max-w-[180px]">{card.desc}</p>

              {/* Arrow Button — magnetic hover physics */}
              <span
                className={cn(
                  "mt-2.5 grid h-7 w-7 place-items-center rounded-full",
                  "transition-all duration-350 ease-snappy",
                  isSelected
                    ? "bg-[#4361EE] text-white shadow-[0_4px_16px_-2px_rgba(67,97,238,0.5)]"
                    : "bg-[#4361EE] text-white shadow-sm",
                  "group-hover:shadow-[0_6px_20px_-2px_rgba(67,97,238,0.5)] group-hover:scale-[1.15]"
                )}
              >
                <ArrowRight className="h-3.5 w-3.5 transition-transform duration-350 ease-snappy group-hover:translate-x-[3px]" />
              </span>

              {/* Bottom accent line — animates width on hover */}
              <span
                className={cn(
                  "absolute bottom-0 left-1/2 -translate-x-1/2 h-[3px] rounded-full",
                  "transition-all duration-400 ease-snappy",
                  isSelected ? "w-[calc(100%-2rem)] opacity-100" : "w-[40%] opacity-50 group-hover:w-[calc(100%-2rem)] group-hover:opacity-100"
                )}
                style={{
                  background: `linear-gradient(90deg, transparent, ${card.accentColor}, transparent)`,
                }}
              />
            </motion.button>
          );
        })}
      </div>

      {/* Premium Tip Card */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.55, duration: 0.35, ease: [0.32, 0.72, 0, 1] }}
        className="mt-5 mx-auto max-w-sm flex items-center gap-2.5 rounded-xl border border-border/50 bg-white/60 backdrop-blur-sm px-4 py-2 shadow-[0_1px_4px_rgba(20,30,80,0.03)]"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-500 text-xs">
          💡
        </span>
        <p className="text-[11px] text-zinc-500 leading-snug">
          <span className="font-semibold text-zinc-700">Tip:</span> You can access these options anytime from the sidebar.
        </p>
      </motion.div>
    </div>
  );
}

/* ---------------- Helpers ---------------- */
function titleFor(step: number) {
  return [
    "What would you like to do today?",
    "Customer Information",
    "Select Your Category",
    "Device & Job Details",
    "Parts & Quotation",
    "Photos & Confirmation",
  ][step - 1];
}
function subtitleFor(step: number) {
  return [
    "Choose a process to get started. We'll handle the rest.",
    "Find an existing customer, or add a new one.",
    "What kind of device is it?",
    "Capture the device, its identifiers and the repair job.",
    "Add spare parts and services, and review what the customer pays.",
    "Add up to 3 device photos, then verify and create the ticket.",
  ][step - 1];
}

/* ---------------- Add Person (inline Assigned By/To master entry) ---------------- */
/* Permission keys allowed to add a new Assigned By/To entry from the ticket
   flow. This writes to the Settings › Tickets "Assigned By & Assigned To"
   master (NOT the Employees/staff system). Any one of these grants the
   "+ Add Person" action; users without it can still select existing entries. */
const ADD_PERSON_PERMS: PermissionKey[] = ["create_ticket", "edit_ticket", "manage_settings", "full_access"];

/** Reusable RepairOX-styled dialog that adds a new name to the Assigned By /
 *  Assigned To master (the same list managed in Settings › Tickets). On success
 *  it returns the saved name so the caller can auto-select it. Duplicates are
 *  handled by the store (case-insensitive) — adding an existing name is a no-op
 *  and simply selects it. */
function AddPersonDialog({
  open, onClose, initialName, kind, onSave,
}: {
  open: boolean;
  onClose: () => void;
  initialName: string;
  /** "by" → Assigned By; "to" → Assigned To. Only tweaks the copy. */
  kind: "by" | "to";
  /** Persist the trimmed name to the correct master + return it for selection. */
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(initialName);

  // Reset local state whenever the dialog opens for a fresh entry.
  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  if (!open) return null;

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    onSave(trimmed);
    onClose();
  };

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-card shadow-2xl ring-1 ring-border p-5">
        <h3 className="text-base font-bold">Add Person</h3>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Saved to {kind === "to" ? "Assigned To" : "Assigned By"} in Settings › Tickets and available in every ticket.
        </p>
        <div className="mt-4 space-y-1">
          <Label>Name *</Label>
          <Input
            value={name}
            onChange={(e: any) => setName(e.target.value)}
            onKeyDown={(e: any) => e.key === "Enter" && handleSave()}
            placeholder={kind === "to" ? "e.g. Anand, Pooja" : "e.g. Front Desk, Counter 1"}
            className="h-11"
            autoFocus
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={handleSave} disabled={!name.trim()}>
            <CheckCircle2 className="h-3.5 w-3.5" /> Save Person
          </Button>
        </div>
      </motion.div>
    </div>
    </ModalPortal>
  );
}

/* ---------------- Add Ticket Option (Source / Job Type) ---------------- */
/** Adds a value to the ticket Source / Job Type list (saved per organization in
 *  `ticket_field_options`, managed in Settings › Tickets next to Assigned By/To)
 *  and selects it on the current device. */
function AddTicketOptionDialog({
  field, initial, onClose, onAdded,
}: {
  field: TicketOptionField | null;
  initial: string;
  onClose: () => void;
  onAdded: (value: string) => void;
}) {
  const { addOption } = useTicketFieldOptions();
  const [name, setName] = useState(initial);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (field) { setName(initial); setSaving(false); } }, [field, initial]);
  if (!field) return null;
  const label = TICKET_OPTION_FIELD_LABEL[field];
  const handleSave = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    const value = await addOption(field, name);
    setSaving(false);
    if (value) { onAdded(value); onClose(); }
  };
  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true"
        className="w-full max-w-sm rounded-2xl bg-card shadow-2xl ring-1 ring-border p-5">
        <h3 className="text-base font-bold">Add {label}</h3>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Saved to {label} in Settings › Tickets and available in every ticket.
        </p>
        <div className="mt-4 space-y-1">
          <Label>{label} name *</Label>
          <Input
            value={name}
            onChange={(e: any) => setName(e.target.value)}
            onKeyDown={(e: any) => e.key === "Enter" && handleSave()}
            placeholder={field === "source" ? "e.g. Instagram, JustDial" : field === "lead_type" ? "e.g. Courier, Corporate" : "e.g. Data Recovery, Software"}
            className="h-11"
            autoFocus
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={handleSave} disabled={!name.trim() || saving}>
            <CheckCircle2 className="h-3.5 w-3.5" /> Save {label}
          </Button>
        </div>
      </motion.div>
    </div>
    </ModalPortal>
  );
}

/* ---------------- Step 4: Device & Job Details ---------------- */
function DeviceForm({ data, setData, onNext, isEdit, after }: any) {
  const showErr = React.useContext(TicketErrorsContext);
  const { brands, deviceModels, addBrand, addDeviceModel, assignedByOptions, addAssignedByOption, assignedToOptions, addAssignedToOption } = useStore();
  // "+ Add Person" is gated on permission to manage the Assigned By/To master
  // (the Settings › Tickets list). Users without it can still select existing.
  const { can } = usePermissions();
  const canAddPerson = ADD_PERSON_PERMS.some((p) => can(p));
  const canAddOption = allow(can, CAP.ticket.addFieldOption);
  const { optionsFor } = useTicketFieldOptions();
  const [addOptionField, setAddOptionField] = useState<TicketOptionField | null>(null);
  const [addOptionName, setAddOptionName] = useState("");
  const activeIdx = data.activeDeviceIndex;
  const activeDevice = data.devices[activeIdx];
  const d = activeDevice.device;

  // Ref for auto-scrolling to the active form
  const formRef = useRef<HTMLDivElement>(null);

  // Tracks whether the identifier field has been blurred so the subtle
  // validation message only appears on blur/submit — never while typing.
  // Reset when switching the active device so each device validates on its own.
  const [identifierTouched, setIdentifierTouched] = useState(false);
  useEffect(() => { setIdentifierTouched(false); }, [activeIdx]);

  // "+ Add Category" from the Category dropdown (same dialog as the wheel).
  const canAddCategory = allow(can, CAP.settings.deviceCategoryCreate);
  const [addCategoryOpen, setAddCategoryOpen] = useState(false);
  // Category options (master data — reused from Settings → Device Categories)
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

  // Update a field on the active device
  const set = (k: string, v: string) => {
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, device: { ...dev.device, [k]: v } } : dev
    );
    setData({ ...data, devices: updatedDevices });
  };

  // Patch multiple fields on the active device's `device` object at once
  // (used when a single interaction must update several linked fields, e.g.
  // typing a brand also clears the resolved brandId + dependent model).
  const setInDevice = (patch: Partial<WizardDeviceData>) => {
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, device: { ...dev.device, ...patch } } : dev
    );
    setData({ ...data, devices: updatedDevices });
  };

  // Update the category on the ACTIVE device only. Also keeps the top-level
  // data.category in sync when editing the primary device (so the wheel and
  // legacy fallbacks stay consistent), but never touches other devices —
  // changing Device 1's category leaves Device 2's untouched and vice-versa.
  const setDeviceCategory = (id: string) => {
    const prevId = data.devices[activeIdx]?.category || "";
    const categoryChanged = prevId !== id;
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) => {
      if (i !== activeIdx) return dev;
      // When the category changes, reset Brand and Model on THIS device so the
      // dependent dropdowns can't keep stale values from a different category
      // (e.g. switching Mobile → Laptop must clear an iPhone brand/model).
      // Other devices are never touched.
      const device = categoryChanged
        ? { ...dev.device, brand: "", brandId: undefined, model: "", modelId: undefined }
        : dev.device;
      return { ...dev, category: id, device };
    });
    setData({
      ...data,
      devices: updatedDevices,
      ...(activeIdx === 0 ? { category: id } : {}),
    });
    // Clear the local combobox query strings for the active device.
    if (categoryChanged) {
      setBrandQuery("");
      setModelQuery("");
      setBrandOpen(false);
      setModelOpen(false);
    }
  };

  // Add a new device
  const addNewDevice = () => {
    // A new device starts with NO category so the user explicitly picks its
    // own via the per-device Category selector below. It must never silently
    // inherit the previous/active device's category.
    const newDevice = createWizardDevice();
    setData({
      ...data,
      devices: [...data.devices, newDevice],
      activeDeviceIndex: data.devices.length,
    });
    // Scroll to the form after React renders the new device
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  // Remove a device (prevent removing the last one)
  const removeDevice = (idx: number) => {
    if (data.devices.length <= 1) return;
    const updatedDevices = data.devices.filter((_: any, i: number) => i !== idx);
    const newActiveIdx = activeIdx >= updatedDevices.length
      ? updatedDevices.length - 1
      : activeIdx > idx ? activeIdx - 1 : activeIdx;
    setData({ ...data, devices: updatedDevices, activeDeviceIndex: newActiveIdx });
  };

  // Switch active device
  const switchDevice = (idx: number) => {
    setData({ ...data, activeDeviceIndex: idx });
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  // Brand combobox state
  const [brandQuery, setBrandQuery] = useState(d.brand || "");
  const [brandOpen, setBrandOpen] = useState(false);
  const [showNewBrand, setShowNewBrand] = useState(false);
  const [newBrandName, setNewBrandName] = useState("");

  // Model combobox state
  const [modelQuery, setModelQuery] = useState(d.model || "");
  const [modelOpen, setModelOpen] = useState(false);
  const [showNewModel, setShowNewModel] = useState(false);
  const [newModelName, setNewModelName] = useState("");

  // Add Person dialog state — shared by Assigned By and Assigned To. `field`
  // records which dropdown opened it so the created person auto-selects into
  // the right field; `kind` tailors the default role + role list.
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const [addPersonField, setAddPersonField] = useState<"assignedBy" | "assignedTo">("assignedTo");
  const [addPersonName, setAddPersonName] = useState("");
  const addPersonKind: "by" | "to" = addPersonField === "assignedBy" ? "by" : "to";
  const openAddPerson = (field: "assignedBy" | "assignedTo", name: string) => {
    setAddPersonField(field);
    setAddPersonName(name);
    setAddPersonOpen(true);
  };

  // Sync local queries when active device changes
  useEffect(() => {
    setBrandQuery(activeDevice.device.brand || "");
    setModelQuery(activeDevice.device.model || "");
  }, [activeIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Active device's category id (drives the Category → Brand → Model filter).
  const activeCategoryId = activeDevice.category || "";

  // Assigned By / Assigned To option lists. These come SOLELY from the
  // Settings › Tickets "Assigned By & Assigned To" master (assignedByOptions /
  // assignedToOptions) — NOT from Roles & Permissions / staff. Anything added
  // inline here is written to that same master, so it reflects in Settings and
  // in every ticket. Deduped case-insensitively; the currently-selected value
  // is always kept so historical ticket values never drop off.
  const assignedBySelectOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { label: string; value: string }[] = [];
    const push = (name: string) => {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({ label: name, value: name });
    };
    assignedByOptions.forEach((o) => push(o.name));
    if (d.assignedBy) push(d.assignedBy);
    return out;
  }, [assignedByOptions, d.assignedBy]);

  const assignedToSelectOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { label: string; value: string }[] = [];
    const push = (name: string) => {
      const key = name.trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push({ label: name, value: name });
    };
    assignedToOptions.forEach((o) => push(o.name));
    if (d.assignedTo) push(d.assignedTo);
    return out;
  }, [assignedToOptions, d.assignedTo]);

  // Resolve the selected brand. Prefer the stored brandId (durable link), then
  // fall back to a name match SCOPED to the active category (so "Apple" under
  // "Mobile" resolves to the Mobile-Apple brand, not a Laptop-Apple), then a
  // global name match for legacy/global brands.
  const selectedBrand = (() => {
    // Prefer the durable brandId (works even for archived/legacy records so
    // historical tickets keep resolving on edit).
    if (d.brandId) {
      const byId = brands.find((b) => b.id === d.brandId);
      if (byId) return byId;
    }
    // Otherwise resolve STRICTLY within the active category — never fall
    // through to a same-named brand in a different category.
    const nameKey = (d.brand || brandQuery).toLowerCase().trim();
    if (!nameKey || !activeCategoryId) return undefined;
    return findBrandInCategory(brands, activeCategoryId, nameKey);
  })();

  // Brand results are STRICTLY scoped to the active category. With no category
  // selected there are no brand suggestions (the field is disabled anyway).
  const brandResults = searchBrandsInCategory(brands, activeCategoryId, brandQuery)
    .sort((a, b) => a.name.localeCompare(b.name));

  const modelResults = (selectedBrand
    ? (modelQuery.trim() ? searchModels(deviceModels, selectedBrand.id, modelQuery) : getModelsForBrand(deviceModels, selectedBrand.id))
    : []).sort((a, b) => a.name.localeCompare(b.name));

  // Brand selection — records the brandId and resets model when the brand
  // actually changes (dependent-dropdown reset requirement).
  const handleBrandSelect = (b: Brand) => {
    const shouldClearModel = d.brandId !== b.id || d.brand.toLowerCase() !== b.name.toLowerCase();
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx
        ? { ...dev, device: { ...dev.device, brand: b.name, brandId: b.id, ...(shouldClearModel ? { model: "", modelId: undefined } : {}) } }
        : dev
    );
    setData({ ...data, devices: updatedDevices });
    setBrandQuery(b.name);
    setBrandOpen(false);
    if (shouldClearModel) setModelQuery("");
  };

  // Save new brand — created under the active category so it appears there.
  const handleSaveNewBrand = () => {
    if (!newBrandName.trim()) return;
    const brand = createBrand(newBrandName.trim(), activeCategoryId || undefined);
    addBrand(brand);
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, device: { ...dev.device, brand: brand.name, brandId: brand.id, model: "", modelId: undefined } } : dev
    );
    setData({ ...data, devices: updatedDevices });
    setBrandQuery(brand.name);
    setModelQuery("");
    setShowNewBrand(false);
    setNewBrandName("");
    setBrandOpen(false);
  };

  // Model selection — records modelId (and backfills brand id/name if missing).
  const handleModelSelect = (m: DeviceModel) => {
    const brandForModel = brands.find((br: Brand) => br.id === m.brandId);
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx
        ? {
            ...dev,
            device: {
              ...dev.device,
              model: m.name,
              modelId: m.id,
              ...(brandForModel && !d.brand ? { brand: brandForModel.name, brandId: brandForModel.id } : {}),
            },
          }
        : dev
    );
    setData({ ...data, devices: updatedDevices });
    setModelQuery(m.name);
    setModelOpen(false);
    if (brandForModel && !d.brand) setBrandQuery(brandForModel.name);
  };

  // Save new model
  const handleSaveNewModel = () => {
    if (!newModelName.trim() || !selectedBrand) return;
    const model = createDeviceModel(selectedBrand.id, newModelName.trim(), activeCategoryId || selectedBrand.categoryId);
    addDeviceModel(model);
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, device: { ...dev.device, model: model.name, modelId: model.id } } : dev
    );
    setData({ ...data, devices: updatedDevices });
    setModelQuery(model.name);
    setShowNewModel(false);
    setNewModelName("");
    setModelOpen(false);
  };

  return (
    <div className="space-y-3" role="region" aria-label="Device details">
      {/* Collapsed Device Cards (for devices other than active) */}
      {data.devices.length > 1 && (
        <div className="space-y-2" role="list" aria-label="Added devices">
          {data.devices.map((dev: WizardDevice, idx: number) => {
            if (idx === activeIdx) return null;
            const brandModel = [dev.device.brand, dev.device.model].filter(Boolean).join(" ");
            const summary = brandModel || "Untitled Device";
            const catLabel = dev.category ? categoryLabel(dev.category) : "";
            const imeiSnippet = dev.device.imei ? `${dev.device.imeiType === "serial" ? "SN" : "IMEI"}: …${dev.device.imei.slice(-4)}` : "";
            const hasMinInfo = !!(dev.device.brand && dev.device.model);
            return (
              <DeviceSummaryCard
                key={dev.id}
                index={idx}
                title={summary}
                category={catLabel}
                identifier={imeiSnippet}
                issue={dev.job.issue || dev.job.description || ""}
                complete={hasMinInfo}
                onEdit={() => switchDevice(idx)}
                onRemove={() => removeDevice(idx)}
                chipLayoutId={`dev-chip-${dev.id}`}
              />
            );
          })}
        </div>
      )}

      {/* Active device banner — names the device whose form is open. The number
          tile glides in from that device's card so the switch is unmistakable. */}
      {data.devices.length > 1 && (
        <EditingBanner
          key={activeDevice.id}
          index={activeIdx}
          total={data.devices.length}
          title={[d.brand, d.model].filter(Boolean).join(" ") || "Untitled Device"}
          subtitle={activeDevice.category ? categoryLabel(activeDevice.category) : undefined}
          layoutId={`dev-chip-${activeDevice.id}`}
        />
      )}

    <div ref={formRef} className={cn(FORM_CARD_COMPACT, "relative overflow-hidden !px-6 !py-5 sm:!px-6 sm:!py-5")}>
      {/* Left accent strip keyed to the section's header colour — a quiet cue
          that makes the card feel designed rather than a plain grey panel. */}
      <span className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-[#4361EE] to-[#6E86FF]" />
      {data.devices.length > 1 && <EditingFlash key={activeDevice.id} />}
      <div className="space-y-4">
        {/* Row 1 — Device Identity: Category | Brand | Model | IMEI/Serial */}
        <div className="space-y-3">
          <SectionLabel compact icon={Package} accent="blue" hint="Brand, model & identifiers — who the device is.">Device Identity</SectionLabel>
          <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* Per-device Category — reuses the Settings-backed category master.
                Writes only to the active device so each device keeps its own.
                Flows sequentially in the identity grid: Category → Brand →
                Model → IMEI, all sharing one consistent field width. */}
            <div className="sm:col-span-1">
              <Field label={data.devices.length > 1 ? `Category — Device ${activeIdx + 1}` : "Category"}>
                <RSelect
                  value={activeDevice.category || ""}
                  onChange={(v) => setDeviceCategory(v)}
                  placeholder="Select category…"
                  searchable
                  addLabel="Add Category"
                  alwaysShowAddNew={canAddCategory}
                  onAddNew={canAddCategory ? () => setAddCategoryOpen(true) : undefined}
                  options={categoryOptions.map((c) => ({ label: c.label, value: c.id }))}
                />
                {canAddCategory && (
                  <AddCategoryDialog
                    open={addCategoryOpen}
                    onClose={() => setAddCategoryOpen(false)}
                    onCreated={(item, all) => {
                      setCategoryOptions(all.map((c) => ({ id: c.id, label: c.label })));
                      setDeviceCategory(item.id);
                      setAddCategoryOpen(false);
                    }}
                  />
                )}
              </Field>
            </div>
            {/* Brand Combobox — scoped to the active device's category */}
            <div className="relative">
              <Field label={<>Brand Name<ReqStar /></>}>
                <Input
                  invalid={showErr && !brandQuery.trim()}
                  value={brandQuery}
                  onChange={(e: any) => {
                    setBrandQuery(e.target.value);
                    // Free-typing invalidates the resolved brand id and any
                    // previously selected model (dependent-dropdown reset).
                    setInDevice({ brand: e.target.value, brandId: undefined, model: "", modelId: undefined });
                    setModelQuery("");
                    setBrandOpen(true);
                  }}
                  onFocus={() => setBrandOpen(true)}
                  disabled={!activeCategoryId}
                  placeholder={activeCategoryId ? "Search brand…" : "Select category first…"}
                  className="h-[34px]"
                  iconLeft={<Search className="h-3.5 w-3.5" />}
                  iconRight={<ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform duration-200", brandOpen && "rotate-180")} />}
                />
              </Field>
              {brandOpen && activeCategoryId && (
                <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[240px] overflow-y-auto rounded-xl border border-border bg-card shadow-lg">
                  {brandResults.slice(0, 10).map((b) => (
                    <button key={b.id} type="button" onClick={() => handleBrandSelect(b)}
                      className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors hover:bg-[#EEF1FD]/60",
                        (d.brandId === b.id || d.brand.toLowerCase() === b.name.toLowerCase()) && "bg-[#EEF1FD] font-medium text-[#4361EE]"
                      )}>
                      <Check className={cn("h-3.5 w-3.5 shrink-0", (d.brandId === b.id || d.brand.toLowerCase() === b.name.toLowerCase()) ? "text-[#4361EE]" : "opacity-0")} strokeWidth={3} />
                      <span>{b.name}</span>
                    </button>
                  ))}
                  {brandResults.length === 0 && !brandQuery.trim() && (
                    <p className="px-3 py-2 text-[12px] text-muted-foreground">
                      No brands configured for this category yet. Type a name to add one.
                    </p>
                  )}
                  {brandResults.length === 0 && brandQuery.trim() && (
                    <p className="px-3 py-2 text-[12px] text-muted-foreground">No brands match &quot;{brandQuery}&quot;</p>
                  )}
                  <button type="button" onClick={() => { setNewBrandName(brandQuery); setShowNewBrand(true); setBrandOpen(false); }}
                    className="flex w-full items-center gap-2 border-t border-border px-3 py-2.5 text-left text-[13px] font-medium text-[#4361EE] hover:bg-[#EEF1FD]/60 transition-colors">
                    <Plus className="h-3.5 w-3.5" /> Add New Brand
                  </button>
                </div>
              )}
              {/* Click outside to close */}
              {brandOpen && <div className="fixed inset-0 z-20" onClick={() => setBrandOpen(false)} />}
            </div>

            {/* Model Combobox — disabled until a valid brand is selected */}
            <div className="relative">
              <Field label={<>Model<ReqStar /></>}>
                <Input
                  invalid={showErr && !modelQuery.trim()}
                  value={modelQuery}
                  onChange={(e: any) => {
                    setModelQuery(e.target.value);
                    // Free-typing a model invalidates the resolved modelId.
                    setInDevice({ model: e.target.value, modelId: undefined });
                    setModelOpen(true);
                  }}
                  onFocus={() => { if (selectedBrand) setModelOpen(true); }}
                  disabled={!selectedBrand}
                  placeholder={selectedBrand ? `Search ${selectedBrand.name} models…` : "Select brand first…"}
                  className="h-[34px]"
                  iconLeft={<Search className="h-3.5 w-3.5" />}
                  iconRight={<ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform duration-200", modelOpen && "rotate-180")} />}
                />
              </Field>
              {modelOpen && selectedBrand && (
                <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[240px] overflow-y-auto rounded-xl border border-border bg-card shadow-lg">
                  {modelResults.slice(0, 12).map((m) => (
                    <button key={m.id} type="button" onClick={() => handleModelSelect(m)}
                      className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors hover:bg-[#EEF1FD]/60",
                        (d.modelId === m.id || d.model.toLowerCase() === m.name.toLowerCase()) && "bg-[#EEF1FD] font-medium text-[#4361EE]"
                      )}>
                      <Check className={cn("h-3.5 w-3.5 shrink-0", (d.modelId === m.id || d.model.toLowerCase() === m.name.toLowerCase()) ? "text-[#4361EE]" : "opacity-0")} strokeWidth={3} />
                      <span>{m.name}</span>
                    </button>
                  ))}
                  {modelResults.length === 0 && !modelQuery.trim() && (
                    <p className="px-3 py-2 text-[12px] text-muted-foreground">No models configured for this brand.</p>
                  )}
                  {modelResults.length === 0 && modelQuery.trim() && (
                    <p className="px-3 py-2 text-[12px] text-muted-foreground">No models match &quot;{modelQuery}&quot;</p>
                  )}
                  <button type="button" onClick={() => { setNewModelName(modelQuery); setShowNewModel(true); setModelOpen(false); }}
                    className="flex w-full items-center gap-2 border-t border-border px-3 py-2.5 text-left text-[13px] font-medium text-[#4361EE] hover:bg-[#EEF1FD]/60 transition-colors">
                    <Plus className="h-3.5 w-3.5" /> Add New Model
                  </button>
                </div>
              )}
              {modelOpen && <div className="fixed inset-0 z-20" onClick={() => setModelOpen(false)} />}
            </div>

            {/* Single intelligent identifier field — replaces the old ID Type
                dropdown + IMEI Number input. The user types ONE value and the
                system detects whether it is an IMEI or a Serial Number. The
                detected type is persisted as imeiType, the value as imei
                (identifierType / identifierValue in the data contract). */}
            <div className="col-span-1">
              {(() => {
                const detection = detectIdentifier(d.imei);
                // Neutral label until confidently classified; then live-updates
                // to "IMEI Number" or "Serial Number" as the user types.
                const label = detection.label;
                // Subtle validation only after the user leaves the field or on
                // submit — never while they are still typing.
                const showError = identifierTouched && d.imei.length > 0 && !detection.valid;
                return (
                  <Field label={label}>
                    <Input
                      value={d.imei}
                      onChange={(e: any) => {
                        // Sanitize + auto-recalculate the type on every change so
                        // detection stays reversible (delete → neutral, replace →
                        // recalculated). Never keep a stale previously-detected type.
                        const cleaned = sanitizeIdentifierInput(e.target.value);
                        const nextType = resolveIdentifierType(cleaned);
                        const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
                          i === activeIdx
                            ? { ...dev, device: { ...dev.device, imei: cleaned, imeiType: nextType } }
                            : dev
                        );
                        setData({ ...data, devices: updatedDevices });
                      }}
                      onBlur={() => setIdentifierTouched(true)}
                      placeholder={IDENTIFIER_PLACEHOLDER}
                      className="h-[34px]"
                      maxLength={15}
                      inputMode="text"
                      autoComplete="off"
                    />
                    {showError && (
                      <p className="mt-1 text-[11px] text-amber-600">
                        Enter a valid IMEI (15 digits) or Serial Number (letters &amp; numbers).
                      </p>
                    )}
                  </Field>
                );
              })()}
            </div>
          </div>
        </div>

        {/* Row 2 — Type | Source | Assigned By | Assigned To */}
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Lead Type">
              <RSelect
                value={d.type}
                onChange={(v) => set("type", v)}
                placeholder="Select lead type"
                searchable
                addLabel="Add Lead Type"
                alwaysShowAddNew={canAddOption}
                onAddNew={canAddOption ? (name) => { setAddOptionName(name); setAddOptionField("lead_type"); } : undefined}
                options={optionsFor("lead_type", d.type)}
              />
            </Field>
            <Field label="Source">
              {/* Ticket SOURCE = where the customer came from (marketing/origin
                  channel). This is DISTINCT from Type (Walk-In/Pick-Up/On-Site,
                  how the repair is handled). "Walk-In" is a Type, never a Source,
                  so it is intentionally NOT listed here. These six values are the
                  single canonical source set shared with the Walk-In module. */}
              <RSelect
                value={d.source}
                onChange={(v) => set("source", v)}
                placeholder="Select source"
                searchable
                addLabel="Add Source"
                alwaysShowAddNew={canAddOption}
                onAddNew={canAddOption ? (name) => { setAddOptionName(name); setAddOptionField("source"); } : undefined}
                options={optionsFor("source", d.source)}
              />
            </Field>
            <Field label="Assigned By">
              <RSelect
                value={d.assignedBy}
                onChange={(v) => set("assignedBy", v)}
                placeholder="Select…"
                searchable
                addLabel="Add Person"
                alwaysShowAddNew={canAddPerson}
                onAddNew={canAddPerson ? (name) => openAddPerson("assignedBy", name) : undefined}
                options={assignedBySelectOptions}
              />
            </Field>
            <Field label="Assigned To">
              <RSelect
                value={d.assignedTo}
                onChange={(v) => set("assignedTo", v)}
                placeholder="Select technician…"
                searchable
                addLabel="Add Person"
                alwaysShowAddNew={canAddPerson}
                onAddNew={canAddPerson ? (name) => openAddPerson("assignedTo", name) : undefined}
                options={assignedToSelectOptions}
              />
            </Field>
          </div>
        </div>
        {/* Job Details for the SAME active device — same card, one view */}
        {after}
      </div>
    </div>

    <div className="space-y-3">
      {/* + Add Device & Next — single footer for the merged Device & Job step */}
      <div className="mt-1 flex items-center justify-between gap-3">
        <AddDeviceButton onClick={addNewDevice} count={data.devices.length} />
        {!isEdit && (
          <Button size="sm" onClick={onNext}>
            {data.devices.length > 1 && activeIdx < data.devices.length - 1
              ? <>Next Device ({activeIdx + 2}/{data.devices.length})</>
              : <>Next</>} <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {/* Add New Brand Modal */}
      {showNewBrand && (
        <ModalPortal>
        <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={() => setShowNewBrand(false)}>
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-card shadow-2xl ring-1 ring-border p-5">
            <h3 className="text-base font-bold">Add New Brand</h3>
            <p className="mt-1 text-[11px] text-muted-foreground">This brand will be saved permanently to the Brand Master.</p>
            <div className="mt-4 space-y-1">
              <Label>Brand Name *</Label>
              <Input value={newBrandName} onChange={(e: any) => setNewBrandName(e.target.value)} placeholder="e.g. Nokia, Motorola" className="h-11" autoFocus />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowNewBrand(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveNewBrand} disabled={!newBrandName.trim()}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Save Brand
              </Button>
            </div>
          </motion.div>
        </div>
        </ModalPortal>
      )}

      {/* Add New Model Modal */}
      {showNewModel && (
        <ModalPortal>
        <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={() => setShowNewModel(false)}>
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-card shadow-2xl ring-1 ring-border p-5">
            <h3 className="text-base font-bold">Add New Model</h3>
            <p className="mt-1 text-[11px] text-muted-foreground">
              This model will be linked to <span className="font-semibold text-[#4361EE]">{selectedBrand?.name}</span> in the Model Master.
            </p>
            <div className="mt-4 space-y-1">
              <Label>Model Name *</Label>
              <Input value={newModelName} onChange={(e: any) => setNewModelName(e.target.value)} placeholder="e.g. iPhone 16 Pro Max" className="h-11" autoFocus />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowNewModel(false)}>Cancel</Button>
              <Button size="sm" onClick={handleSaveNewModel} disabled={!newModelName.trim()}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Save Model
              </Button>
            </div>
          </motion.div>
        </div>
        </ModalPortal>
      )}

      {/* Add Person dialog — shared by Assigned By & Assigned To. Persists the
          name to the Settings › Tickets master (assigned_by/to options) so it
          reflects in Settings and every ticket, then auto-selects it into
          whichever field opened it. */}
      <AddTicketOptionDialog
        field={addOptionField}
        initial={addOptionName}
        onClose={() => setAddOptionField(null)}
        onAdded={(v) => set(addOptionField === "lead_type" ? "type" : "source", v)}
      />
      <AddPersonDialog
        open={addPersonOpen}
        onClose={() => setAddPersonOpen(false)}
        initialName={addPersonName}
        kind={addPersonKind}
        onSave={(name) => {
          if (addPersonField === "assignedBy") {
            const option = createAssignedByOption(name, assignedByOptions);
            addAssignedByOption(option);
            set("assignedBy", option.name);
          } else {
            const option = createAssignedToOption(name, assignedToOptions);
            addAssignedToOption(option);
            set("assignedTo", option.name);
          }
        }}
      />
    </div>
    </div>
  );
}

/* ---------------- Job Details (rendered inside the merged step 4) ---------------- */
function JobDetailsForm({ data, setData, qcPending = 0, qcTotal = 0, onOpenQC }: any) {
  const activeIdx = data.activeDeviceIndex;
  const activeDevice = data.devices[activeIdx];
  const j = activeDevice.job;
  const { can: canJob } = usePermissions();
  const canAddJobType = allow(canJob, CAP.ticket.addFieldOption);
  const { optionsFor: jobOptionsFor } = useTicketFieldOptions();
  const [addJobTypeOpen, setAddJobTypeOpen] = useState(false);
  const [addJobTypeName, setAddJobTypeName] = useState("");
  const set = (k: string, v: string) => {
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, job: { ...dev.job, [k]: v } } : dev
    );
    setData({ ...data, devices: updatedDevices });
  };

  // Device colours are managed in Settings → Device Colours. Load them (Supabase
  // or localStorage fallback) so the dropdown reflects saved colours, and adding
  // a colour in Settings shows up here.
  const [deviceColours, setDeviceColours] = useState<DeviceColourItem[]>(
    () => getCachedColours() ?? DEFAULT_COLOURS,
  );
  useEffect(() => {
    let alive = true;
    loadDeviceColours().then((list) => {
      if (alive) setDeviceColours(list);
    });
    // Stay in sync when colours change in Settings (or another tab).
    const unsub = subscribeDeviceColours((list) => setDeviceColours(list));
    return () => { alive = false; unsub(); };
  }, []);

  // "Skip" is pinned first so the colour step is optional — selecting it stores
  // an empty value (no colour on the device).
  const colourOptions = useMemo(
    () => [
      { label: "Skip", value: "" },
      ...deviceColours.map((c) => ({ label: c.label, value: c.value, swatch: c.swatch })),
    ],
    [deviceColours],
  );

  // "Add colour" opens a small dialog with a name field + colour picker so the
  // user can set both the label and the swatch shown beside it.
  const [showAddColour, setShowAddColour] = useState(false);
  const [newColourName, setNewColourName] = useState("");
  const [newColourSwatch, setNewColourSwatch] = useState("#4361EE");

  const openAddColour = (prefill?: string) => {
    setNewColourName(prefill?.trim() || "");
    setNewColourSwatch("#4361EE");
    setShowAddColour(true);
  };

  // Persist the new colour (Supabase or localStorage) so it's saved for future
  // tickets and shows up in Settings → Device Colours, then select it on the
  // current device.
  const saveNewColour = async () => {
    const label = newColourName.trim();
    if (!label) return;
    const value = label.toLowerCase().replace(/\s+/g, "-");
    const existing = deviceColours.find((c) => c.value === value);
    if (existing) {
      set("deviceColour", existing.value);
      setShowAddColour(false);
      return;
    }
    const next = [...deviceColours, { value, label, swatch: newColourSwatch }];
    setDeviceColours(next);
    set("deviceColour", value);
    setShowAddColour(false);
    await saveDeviceColours(next);
  };

  // Custom date/time picker state
  const [showCustomPicker, setShowCustomPicker] = useState(false);
  const [customDate, setCustomDate] = useState<Date | null>(j.customResolutionDate ? new Date(j.customResolutionDate) : null);
  const [pickerMonth, setPickerMonth] = useState(new Date().getMonth());
  const [pickerYear, setPickerYear] = useState(new Date().getFullYear());
  const [pickerHour, setPickerHour] = useState(customDate ? customDate.getHours() % 12 || 12 : 4);
  const [pickerMinute, setPickerMinute] = useState(customDate ? customDate.getMinutes() : 30);
  const [pickerAmPm, setPickerAmPm] = useState<"AM" | "PM">(customDate ? (customDate.getHours() >= 12 ? "PM" : "AM") : "PM");

  const handleResolutionChange = (v: string) => {
    if (v === "custom") {
      setShowCustomPicker(true);
    } else {
      set("resolutionMinutes", v);
      // Clear custom date when a preset is selected
      const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
        i === activeIdx ? { ...dev, job: { ...dev.job, resolutionMinutes: v, customResolutionDate: "" } } : dev
      );
      setData({ ...data, devices: updatedDevices });
    }
  };

  const confirmCustomDate = () => {
    if (!customDate) return;
    const finalDate = new Date(customDate);
    const hours = pickerAmPm === "PM" ? (pickerHour === 12 ? 12 : pickerHour + 12) : (pickerHour === 12 ? 0 : pickerHour);
    finalDate.setHours(hours, pickerMinute, 0, 0);
    // Calculate minutes from now
    const minutesFromNow = Math.max(1, Math.round((finalDate.getTime() - Date.now()) / 60000));
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, job: { ...dev.job, resolutionMinutes: String(minutesFromNow), customResolutionDate: finalDate.toISOString() } } : dev
    );
    setData({ ...data, devices: updatedDevices });
    setShowCustomPicker(false);
  };

  // Format custom date for display
  const customResLabel = j.customResolutionDate ? (() => {
    const d = new Date(j.customResolutionDate);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) + " • " + d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  })() : null;

  // Calendar helpers
  const getDaysInMonth = (month: number, year: number) => new Date(year, month + 1, 0).getDate();
  const getFirstDayOfMonth = (month: number, year: number) => new Date(year, month, 1).getDay();
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  return (
    <div className="space-y-3">
      <SectionLabel compact icon={ClipboardList} accent="indigo" hint="Type, priority, timing, problem and estimate for this job.">Job Details</SectionLabel>
      <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Job Type">
          <RSelect
            value={j.jobType}
            onChange={(v) => set("jobType", v)}
            searchable
            addLabel="Add Job Type"
            alwaysShowAddNew={canAddJobType}
            onAddNew={canAddJobType ? (name) => { setAddJobTypeName(name); setAddJobTypeOpen(true); } : undefined}
            options={jobOptionsFor("job_type", j.jobType)}
          />
        </Field>
        <Field label="Priority">
          <RSelect value={j.priority} onChange={(v) => set("priority", v)} options={[
            { label: "Normal", value: "normal" },
            { label: "High Priority", value: "high" },
            { label: "Critical", value: "critical" },
          ]} />
        </Field>
        <Field label="Device Colour">
          <RSelect
            value={j.deviceColour}
            onChange={(v) => set("deviceColour", v)}
            placeholder="Select colour"
            options={colourOptions}
            searchable
            onAddNew={openAddColour}
            addLabel="Add colour"
            alwaysShowAddNew
          />
        </Field>
        <Field label="Expected Resolution Time">
          {customResLabel ? (
            <button
              type="button"
              onClick={() => setShowCustomPicker(true)}
              className="flex h-[34px] w-full items-center justify-between gap-2 rounded-xl border border-[#C0392B]/30 bg-[#C0392B]/[0.04] px-3 text-[13px] font-medium text-[#922B21] transition hover:border-[#C0392B]/50"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Clock className="h-3.5 w-3.5 text-[#C0392B]/70" />
                {customResLabel}
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#C0392B]/50" />
            </button>
          ) : (
            <RSelect value={j.resolutionMinutes} onChange={handleResolutionChange} placeholder="Default (59 min)" options={[
              { label: "30 Minutes", value: "30" },
              { label: "45 Minutes", value: "45" },
              { label: "1 Hour", value: "60" },
              { label: "2 Hours", value: "120" },
              { label: "4 Hours", value: "240" },
              { label: "8 Hours (End of Day)", value: "480" },
              { label: "Custom Date & Time", value: "custom" },
            ]} />
          )}
        </Field>
        {/* Warranty and Repair Estimate are RECORD-LEVEL concepts, not per-device
            labels — selecting them only tags this device's job intent. The
            guidance spans the full row so it never squeezes a narrow column. */}
        {j.jobType === "estimate" && (
          <div className="col-span-full flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5">
            <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4361EE]" />
            <p className="text-[11px] leading-snug text-indigo-900">
              Marked as a <span className="font-semibold">Repair Estimate</span> for this device. A formal, customer-approvable estimate is its own record — start one from{" "}
              <span className="font-semibold">Add New → Repair Estimate</span>. It can later be converted into a ticket, carrying this device over.
            </p>
          </div>
        )}
        {j.jobType === "warranty" && (
          <div className="col-span-full flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5">
            <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <p className="text-[11px] leading-snug text-emerald-900">
              Marked as a <span className="font-semibold">Warranty</span> job for this device. A ₹0 warranty claim is raised per-device from{" "}
              <span className="font-semibold">Add New → Warranty</span> once the device has been serviced and invoiced — its warranty terms come from that invoice, so it can&apos;t be claimed before this ticket exists.
            </p>
          </div>
        )}
      </div>

      {/* Row 1: Issue (wide) | Problem Description | Internal Notes
          Row 2: User Accessories (half) | Estimate (half) */}
      <div className="grid grid-cols-1 gap-x-3 gap-y-3 md:grid-cols-4">
        <Field label={<>Issue<ReqStar /></>} className="md:col-span-2">
          <IssueSelector
            value={j.issue}
            onChange={(v) => set("issue", v)}
            fieldClassName="min-h-[78px] max-h-[78px] overflow-y-auto gap-1 px-2.5 py-1.5 rounded-lg border-zinc-900 bg-[#FFF4F5] hover:border-black focus-within:border-black focus-within:ring-black/10"
            pillClassName="gap-1 bg-rose-100 px-2 py-0.5 text-[12px] leading-5 text-rose-700 ring-rose-300/70"
            inputClassName="h-6 leading-6 text-[13px]"
            pillRemoveClassName="hover:bg-rose-600/15"
            animatedPlaceholder
          />
        </Field>
        <Field label="Problem Description">
          <Textarea
            value={j.description}
            onChange={(e: any) => set("description", e.target.value)}
            placeholder="Customer reported intermittent reboots when charging…"
            rows={2}
            className="min-h-0 h-[78px] border-zinc-900 bg-[#FFFDE7] focus:border-black focus:ring-black/10 hover:border-black"
          />
        </Field>
        <Field label="Internal Notes">
          <Textarea
            value={j.notes}
            onChange={(e: any) => set("notes", e.target.value)}
            placeholder="Visible water damage on bottom left"
            rows={2}
            className="min-h-0 h-[78px] border-zinc-900 bg-[#FFFDE7] focus:border-black focus:ring-black/10 hover:border-black"
          />
        </Field>
        <Field label="User Accessories" hint="Items received with the device (charger, case, SIM tray…)." className="md:col-span-2">
          <Input value={j.accessories} onChange={(e: any) => set("accessories", e.target.value)} placeholder="e.g. Charger, case, SIM tray received" className="h-[34px]" />
        </Field>
        <Field label="Estimate" hint="A service / labour charge. Choose whether to add it in the Parts step." className="md:col-span-1">
          {/* Typing a value auto-enables it (included by default); the Parts
              step still lets the user add it to the bill or leave it out. */}
          <Input
            value={j.estimate}
            onChange={(e: any) => {
              const v = e.target.value.replace(/[^0-9.]/g, "");
              const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
                i === activeIdx
                  ? { ...dev, job: { ...dev.job, estimate: v, estimateEnabled: Number(v) > 0 } }
                  : dev
              );
              setData({ ...data, devices: updatedDevices });
            }}
            placeholder="0"
            inputMode="numeric"
            className="h-[34px] tabular-nums pl-9 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [appearance:textfield]"
            iconLeft={<IndianRupee className="h-3.5 w-3.5" />}
          />
        </Field>
        <Field label={<>Quality Check <span className="rox-req text-rose-600">*</span></>} hint="Mandatory. Opens the checklist in a window. Mark every checkpoint Pass, Fail or Skip." className="md:col-span-1">
          <button
            type="button"
            onClick={onOpenQC}
            className={cn(
              "inline-flex h-[34px] w-full items-center justify-center gap-2 rounded-lg border px-3 text-[13px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40",
              qcPending === 0
                ? "border-emerald-600 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                : "border-rose-500 bg-rose-50 text-rose-700 ring-2 ring-rose-500/20 hover:bg-rose-100"
            )}
          >
            {qcPending === 0 ? <CheckCircle2 className="h-4 w-4" /> : <ClipboardCheck className="h-4 w-4" />}
            {qcPending === 0 ? "Quality Check done" : "Quality Check"}
            {qcPending > 0 && <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">{qcTotal - qcPending}/{qcTotal}</span>}
          </button>
        </Field>
      </div>

      {/* Custom Date & Time Picker Modal */}
      {showCustomPicker && (
        <ModalPortal>
        <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={() => setShowCustomPicker(false)}>
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-card shadow-2xl ring-1 ring-border p-5">
            <h3 className="text-base font-bold">Select Resolution Date & Time</h3>
            <p className="mt-1 text-[11px] text-muted-foreground">Choose a custom expected resolution deadline.</p>

            {/* Month/Year Navigation */}
            <div className="mt-4 flex items-center justify-between">
              <button type="button" onClick={() => { if (pickerMonth === 0) { setPickerMonth(11); setPickerYear(pickerYear - 1); } else setPickerMonth(pickerMonth - 1); }}
                className="grid h-8 w-8 place-items-center rounded-lg border border-border hover:bg-muted transition">
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
              <span className="text-sm font-semibold">{MONTHS[pickerMonth]} {pickerYear}</span>
              <button type="button" onClick={() => { if (pickerMonth === 11) { setPickerMonth(0); setPickerYear(pickerYear + 1); } else setPickerMonth(pickerMonth + 1); }}
                className="grid h-8 w-8 place-items-center rounded-lg border border-border hover:bg-muted transition">
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Calendar Grid */}
            <div className="mt-3">
              <div className="grid grid-cols-7 text-center text-[10px] font-semibold text-muted-foreground mb-1">
                {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => <span key={d}>{d}</span>)}
              </div>
              <div className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: getFirstDayOfMonth(pickerMonth, pickerYear) }).map((_, i) => <span key={`e-${i}`} />)}
                {Array.from({ length: getDaysInMonth(pickerMonth, pickerYear) }).map((_, i) => {
                  const day = i + 1;
                  const thisDate = new Date(pickerYear, pickerMonth, day);
                  const today = new Date(); today.setHours(0, 0, 0, 0);
                  const isPast = thisDate < today;
                  const isSelected = customDate && customDate.getDate() === day && customDate.getMonth() === pickerMonth && customDate.getFullYear() === pickerYear;
                  const isToday = thisDate.getTime() === today.getTime();
                  return (
                    <button
                      key={day}
                      type="button"
                      disabled={isPast}
                      onClick={() => setCustomDate(new Date(pickerYear, pickerMonth, day))}
                      className={cn(
                        "h-8 w-full rounded-lg text-[12px] font-medium transition",
                        isPast && "text-muted-foreground/40 cursor-not-allowed",
                        !isPast && !isSelected && "hover:bg-[#EEF1FD] hover:text-[#4361EE]",
                        isSelected && "bg-[#4361EE] text-white shadow-sm",
                        isToday && !isSelected && "ring-1 ring-[#4361EE]/40"
                      )}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Time Picker */}
            <div className="mt-4 flex items-center gap-2">
              <div className="flex-1">
                <Label className="text-[10px]">Hour</Label>
                <select value={pickerHour} onChange={(e) => setPickerHour(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-border bg-card px-2 text-sm font-medium focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
              <span className="mt-4 text-lg font-bold text-muted-foreground">:</span>
              <div className="flex-1">
                <Label className="text-[10px]">Minute</Label>
                <select value={pickerMinute} onChange={(e) => setPickerMinute(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-border bg-card px-2 text-sm font-medium focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15">
                  {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => <option key={m} value={m}>{String(m).padStart(2, "0")}</option>)}
                </select>
              </div>
              <div className="flex-1">
                <Label className="text-[10px]">AM/PM</Label>
                <select value={pickerAmPm} onChange={(e) => setPickerAmPm(e.target.value as "AM" | "PM")}
                  className="h-10 w-full rounded-xl border border-border bg-card px-2 text-sm font-medium focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15">
                  <option value="AM">AM</option>
                  <option value="PM">PM</option>
                </select>
              </div>
            </div>

            {/* Actions */}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowCustomPicker(false)}>Cancel</Button>
              <Button size="sm" onClick={confirmCustomDate} disabled={!customDate}>
                <Check className="h-3.5 w-3.5" /> Confirm
              </Button>
            </div>
          </motion.div>
        </div>
        </ModalPortal>
      )}

      {/* Add Colour dialog — name + colour picker, saved to Device Colours */}
      <AddTicketOptionDialog
        field={addJobTypeOpen ? "job_type" : null}
        initial={addJobTypeName}
        onClose={() => setAddJobTypeOpen(false)}
        onAdded={(v) => set("jobType", v)}
      />
      {showAddColour && (
        <ModalPortal>
        <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={() => setShowAddColour(false)}>
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-card shadow-2xl ring-1 ring-border p-5">
            <h3 className="text-base font-bold">Add Colour</h3>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Saved to Device Colours in Settings › Tickets and available in every ticket.
            </p>
            <div className="mt-4 flex items-end gap-3">
              {/* Colour picker — sets the swatch shown left of the name */}
              <div className="space-y-1">
                <Label>Colour</Label>
                <label
                  className="relative flex h-11 w-14 cursor-pointer items-center justify-center rounded-xl border border-border transition hover:border-[#4361EE]/40"
                  title="Pick a colour"
                >
                  <span
                    className="h-6 w-6 rounded-full ring-1 ring-inset ring-black/15"
                    style={{ backgroundColor: newColourSwatch }}
                  />
                  <input
                    type="color"
                    value={newColourSwatch}
                    onChange={(e) => setNewColourSwatch(e.target.value)}
                    className="absolute h-0 w-0 opacity-0"
                  />
                </label>
              </div>
              <div className="flex-1 space-y-1">
                <Label>Colour Name *</Label>
                <Input
                  value={newColourName}
                  onChange={(e: any) => setNewColourName(e.target.value)}
                  onKeyDown={(e: any) => e.key === "Enter" && saveNewColour()}
                  placeholder="e.g. Space Grey"
                  className="h-11"
                  autoFocus
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowAddColour(false)}>Cancel</Button>
              <Button size="sm" onClick={saveNewColour} disabled={!newColourName.trim()}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Save Colour
              </Button>
            </div>
          </motion.div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}

const FORM_CARD_COMPACT = "rounded-[16px] border border-[#E2E8F8]/80 bg-[#F7FAFF] px-5 py-7 sm:px-6 sm:py-8 shadow-[0_2px_10px_-2px_rgba(15,23,42,0.05),0_10px_30px_-12px_rgba(67,97,238,0.06)]";

/** Inline device tab switcher — shown above Job Details & Parts steps when multiple devices exist */
function DeviceSwitcher({ data, setData }: { data: any; setData: (d: any) => void }) {
  if (data.devices.length <= 1) return null;
  const activeIdx = data.activeDeviceIndex;
  return (
    <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="Select device">
      {data.devices.map((dev: WizardDevice, idx: number) => {
        const label = [dev.device.brand, dev.device.model].filter(Boolean).join(" ") || `Device ${idx + 1}`;
        const isActive = idx === activeIdx;
        return (
          <button
            key={dev.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => setData({ ...data, activeDeviceIndex: idx })}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-medium transition-all",
              isActive
                ? "bg-[#4361EE] text-white shadow-sm"
                : "bg-white border border-border text-muted-foreground hover:border-[#B3BFF6] hover:text-foreground"
            )}
          >
            <span className={cn(
              "grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold",
              isActive ? "bg-white/20 text-white" : "bg-muted text-muted-foreground"
            )}>
              {idx + 1}
            </span>
            <span className="max-w-[120px] truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Accent palette for section headers — restrained, semantic tints. Colour is
 *  carried only by the icon chip + the thin divider line, never the card body. */
const SECTION_ACCENTS = {
  blue:   { chip: "from-[#4361EE] to-[#6E86FF]", ring: "ring-[#4361EE]/15", line: "from-[#4361EE]/40", dot: "bg-[#4361EE]" },
  indigo: { chip: "from-[#5B5BD6] to-[#8A7CF0]", ring: "ring-[#5B5BD6]/15", line: "from-[#5B5BD6]/40", dot: "bg-[#5B5BD6]" },
  amber:  { chip: "from-[#D99A2B] to-[#F0C14B]", ring: "ring-[#D99A2B]/15", line: "from-[#D99A2B]/40", dot: "bg-[#D99A2B]" },
} as const;

function SectionLabel({
  icon: Icon,
  children,
  hint,
  accent = "blue",
  compact = false,
}: {
  icon: any;
  children: React.ReactNode;
  hint?: string;
  accent?: keyof typeof SECTION_ACCENTS;
  compact?: boolean;
}) {
  const a = SECTION_ACCENTS[accent];
  if (compact) {
    return (
      <div className="flex items-center gap-2">
        <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white shadow-sm", a.chip)}>
          <Icon className="h-3.5 w-3.5" strokeWidth={2.25} />
        </span>
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-foreground/80">{children}</p>
        {hint && <InfoHint>{hint}</InfoHint>}
        <span className={cn("h-px flex-1 rounded-full bg-gradient-to-r to-transparent", a.line)} />
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2.5">
      {/* Gradient icon chip — soft ring + shadow gives the header a tactile,
          inviting anchor instead of a flat grey square. */}
      <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow-sm ring-4", a.chip, a.ring)}>
        <Icon className="h-4 w-4" strokeWidth={2.25} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-foreground/80">{children}</p>
          {/* Soft gradient hairline fades the title into the row — a subtle
              stroke of colour that keeps the eye moving across the section. */}
          <span className={cn("h-px flex-1 rounded-full bg-gradient-to-r to-transparent", a.line)} />
        </div>
        {hint && <p className="mt-0.5 truncate text-[11px] leading-snug text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

function Field({ label, children, hint, className }: { label: React.ReactNode; children: React.ReactNode; hint?: string; className?: string }) {
  return (
    <div className={cn("space-y-1", className)}>
      {/* Field labels are nudged one subtle step darker than the default muted
          tone (text-foreground/70) for better readability, while staying below
          the full-strength value text. Size (text-xs) and weight (font-medium)
          are inherited from <Label> unchanged. Scoped to the ticket wizard. */}
      <Label className="text-foreground/70">
        {label}
        {hint && <InfoHint className="ml-1 align-middle">{hint}</InfoHint>}
      </Label>
      {children}
    </div>
  );
}

/* ---------------- Step 5: Parts & Quote (Inventory Integrated) ---------------- */
function PartsAssignment({ data, setData, onNext, isEdit }: any) {
  const { can } = usePermissions();
  const { inventory } = useStore();
  // Inventory search popover (select an EXISTING item → add as a part) and the
  // Add Inventory modal (create a NEW Inventory Master record) are two DISTINCT
  // workflows — matching the invoice Products step. Tracked separately.
  const [showInventorySearch, setShowInventorySearch] = useState(false);
  // Blank search rows opened with the "+" beside a row's delete icon (each sits under its row).
  const [draftRows, setDraftRows] = useState<{ id: number; after: number }[]>([]);
  const [showAddInventory, setShowAddInventory] = useState(false);
  const [addInventorySeed, setAddInventorySeed] = useState("");
  const searchWrapRef = useRef<HTMLDivElement>(null);

  const activeIdx = data.activeDeviceIndex;
  const activeDevice = data.devices[activeIdx];
  const parts = activeDevice.parts;

  const total = parts.reduce((s: number, p: any) => s + Number(p.total || 0), 0);

  // ── Optional service estimate (per device) ──
  // The estimate is a service/labour charge added ON TOP of the inventory
  // parts. It lives here, in the Parts step, so the user decides it while they
  // can see the parts total it adds to (parts + estimate = final price). Off by
  // default — a device is billed on its parts alone unless the user opts in.
  const estimate = activeDevice.job.estimate;
  const estimateEnabled = activeDevice.job.estimateEnabled ?? false;
  const toggleEstimate = () => {
    // Flip the per-device enabled flag. The amount (entered in Job Details) is
    // preserved either way; the flag alone decides whether it's billed, so the
    // user can toggle off/on without re-typing.
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, job: { ...dev.job, estimateEnabled: !estimateEnabled } } : dev
    );
    setData({ ...data, devices: updatedDevices });
  };
  // The estimate is only counted when the toggle is ON.
  const estimateNum = estimateEnabled ? (Number(estimate) || 0) : 0;
  const finalTotal = total + estimateNum;
  // Quote across ALL devices (what the customer pays). Only shown when there is
  // more than one device — with a single device it equals the device total.
  const multiDevice = data.devices.length > 1;
  const deviceTotals = data.devices.map((d: WizardDevice) =>
    d.parts.reduce((s: number, p: any) => s + Number(p.total || 0), 0) + devEstimateOf(d)
  );
  const grandTotal = deviceTotals.reduce((s: number, n: number) => s + n, 0);

  // Close the inventory search popover on outside click (the results dropdown
  // is portalled to <body>, so a click on a result isn't an "outside" click).
  useEffect(() => {
    if (!showInventorySearch) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if ((target as HTMLElement)?.closest?.('[data-inventory-search-panel="true"]')) return;
      if (searchWrapRef.current && !searchWrapRef.current.contains(target)) {
        setShowInventorySearch(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showInventorySearch]);

  const updateDeviceParts = (newParts: any[]) => {
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, parts: newParts } : dev
    );
    setData({ ...data, devices: updatedDevices });
  };

  // Add an EXISTING Inventory Master item as a part line. If the same item
  // (matched by its id/sku) is already on this device, bump its quantity
  // instead of duplicating the row — the master record is never touched.
  const groupIds = useCustomerGroupIds(data.customerId);
  const priceOf = (it: InventoryItem) => unitPriceFor(it, { groupIds }).price;
  const addPart = (item: InventoryItem) => {
    const existing = parts.find((p: any) => p.inventoryId === item.id);
    // A repair service lists the parts it normally uses; they are added with it (qty 1,
    // editable and removable) so they are reserved and deducted like any other part.
    const attached = item.kind === "service" && !existing
      ? (item.attachedParts ?? [])
          .map((id) => inventory.find((i) => i.id === id))
          .filter((i): i is InventoryItem => !!i && i.active && (i.kind ?? "part") === "part" && !parts.some((p: any) => p.inventoryId === i.id))
      : [];
    if (existing) {
      updateDeviceParts(
        parts.map((p: any) =>
          p.inventoryId === item.id
            ? { ...p, qty: p.qty + 1, total: (p.qty + 1) * p.unitPrice }
            : p
        )
      );
      return;
    }
    const line = (it: InventoryItem) => ({ inventoryId: it.id, name: it.name, sku: it.id, qty: 1, unitPrice: priceOf(it), total: priceOf(it), uom: it.uom });
    updateDeviceParts([...parts, line(item), ...attached.map(line)]);
    if (attached.length > 0) toast.info(`${attached.length} part${attached.length === 1 ? "" : "s"} used by this service ${attached.length === 1 ? "was" : "were"} added`);
  };
  const removePart = (idx: number) => {
    updateDeviceParts(parts.filter((_: any, i: number) => i !== idx));
  };

  const updateQty = (idx: number, delta: number) => {
    updateDeviceParts(
      parts.map((p: any, i: number) => {
        if (i !== idx) return p;
        const newQty = Math.max(1, p.qty + delta);
        return { ...p, qty: newQty, total: newQty * p.unitPrice };
      })
    );
  };

  return (
    <div className="overflow-hidden rounded-[20px] border-2 border-[#4361EE]/45 bg-[#F7FAFF] shadow-[0_2px_10px_-2px_rgba(15,23,42,0.06),0_14px_34px_-14px_rgba(67,97,238,0.25)] transition hover:border-[#4361EE]/70">
      {/* Actions: Search Inventory (add existing) + Add Inventory (create a
          master record). Mirrors the invoice Products step. */}
      <div className="flex flex-col gap-3 border-b-2 border-[#4361EE]/20 bg-gradient-to-r from-[#EEF1FD] to-[#F7FAFF] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-[#4361EE] to-[#2B3FA8] text-white shadow-md shadow-[#4361EE]/30">
            <Package className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold uppercase tracking-wider text-[#2B3FA8]">Parts &amp; Items</p>
            <p className="text-[12px] text-muted-foreground">Search inventory to add a part, or create a new inventory item.</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
          {/* Search Inventory is the PRIMARY action (filled) — it's the common
              path. Add Inventory (create a master record) is secondary. */}
          <Button size="sm" onClick={() => setShowInventorySearch((v) => !v)}>
            <Search className="h-3.5 w-3.5" /> Search Inventory
          </Button>
          <Can permission={CAP.inventory.create}>
            <Button size="sm" variant="outline" onClick={() => { setAddInventorySeed(""); setShowAddInventory(true); }} className="border-[#4361EE]/30 hover:border-[#4361EE]/50">
              <Plus className="h-3.5 w-3.5" /> Add New Inventory
            </Button>
          </Can>
        </div>
      </div>
      <div className="p-6 pt-4 sm:p-8 sm:pt-5">
      <DeviceSwitcher data={data} setData={setData} />
      {/* Live inventory search — selecting a result adds it as a part line. The
          empty-state "+ Add Inventory" is gated on CAP.inventory.create. */}
      {showInventorySearch && (
        <div className="relative z-30 mt-4" ref={searchWrapRef}>
          <InventorySearchBox
            groupIds={groupIds}
            placeholder="Search by name, SKU, category, or HSN…"
            onSelect={(item) => { addPart(item); /* keep open for rapid multi-add */ }}
            onClose={() => setShowInventorySearch(false)}
            onAddInventory={(term) => {
              if (allow(can, CAP.inventory.create)) {
                setAddInventorySeed(term);
                setShowInventorySearch(false);
                setShowAddInventory(true);
              }
            }}
          />
        </div>
      )}

      {/* Added Parts List */}
      <div className="mt-5 overflow-hidden rounded-xl border-2 border-[#4361EE]/25 bg-white">
        {parts.length > 0 ? (
          <table className="w-full text-sm">
            <thead className="bg-[#EEF1FD]">
              <tr className="text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                <th className="px-4 py-2 text-left">Item</th>
                <th className="py-2 text-center w-28">Qty</th>
                <th className="py-2 text-right w-24">Price</th>
                <th className="py-2 text-right w-24">Total</th>
                <th className="py-2 w-32 pr-3 text-center">Add row</th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {parts.map((p: any, i: number) => {
                  const invItem = inventory.find((it: InventoryItem) => it.id === p.inventoryId);
                  const available = invItem ? invItem.currentStock - (invItem.reservedStock || 0) : 0;
                  const stockWarning = invItem && p.qty > available;
                  return (
                    <React.Fragment key={p.inventoryId}>
                    <motion.tr initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="border-t border-border">
                      <td className="px-4 py-3">
                        <p className="font-medium">{p.name}</p>
                        <p className="text-[11px] text-muted-foreground">{p.sku} · {p.uom}</p>
                        {stockWarning && (
                          <p className="flex items-center gap-1 text-[11px] text-amber-600 mt-0.5">
                            <AlertTriangle className="h-3 w-3" /> Insufficient stock (Available: {available})
                          </p>
                        )}
                      </td>
                      <td className="py-3">
                        <div className="flex items-center justify-center gap-1">
                          <button type="button" onClick={() => updateQty(i, -1)} className="grid h-7 w-7 place-items-center rounded-lg border border-border hover:bg-muted transition">
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="w-8 text-center font-semibold tabular-nums">{p.qty}</span>
                          <button type="button" onClick={() => updateQty(i, 1)} className="grid h-7 w-7 place-items-center rounded-lg border border-border hover:bg-muted transition">
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                      <td className="py-3 text-right tabular-nums">{formatINR(p.unitPrice)}</td>
                      <td className="py-3 text-right tabular-nums font-medium">{formatINR(p.total)}</td>
                      <td className="py-3 pr-3">
                        <div className="flex items-center justify-center gap-4">
                          <button type="button" onClick={() => setDraftRows((d) => [...d, { id: Date.now() + d.length, after: i }])} aria-label="Add a row below" title="Add a row" className="grid h-7 w-7 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE] transition hover:bg-[#4361EE] hover:text-white">
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => { setDraftRows([]); removePart(i); }} aria-label="Remove part" className="grid h-7 w-7 place-items-center rounded-lg text-rose-500 hover:bg-rose-50 transition">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </motion.tr>
                    {draftRows.filter((d) => d.after === i).map((d) => (
                      <tr key={d.id} className="border-t border-border bg-[#F7F9FF]">
                        <td colSpan={4} className="px-4 py-2">
                          <InventorySearchBox
                            compact blueFocus groupIds={groupIds}
                            placeholder="Search by name, SKU, category, or HSN…"
                            onSelect={(item) => { addPart(item); setDraftRows((r) => r.filter((x) => x.id !== d.id)); }}
                            onAddInventory={(term) => {
                              if (allow(can, CAP.inventory.create)) { setAddInventorySeed(term); setShowAddInventory(true); }
                            }}
                          />
                        </td>
                        <td className="py-2 pr-3">
                          <button type="button" onClick={() => setDraftRows((r) => r.filter((x) => x.id !== d.id))} aria-label="Cancel this row" className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground hover:bg-muted transition">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                    </React.Fragment>
                  );
                })}
              </AnimatePresence>
            </tbody>
          </table>
        ) : (
          <button
            type="button"
            onClick={() => setShowInventorySearch(true)}
            className="flex w-full items-center justify-center gap-2 px-4 py-8 text-sm text-muted-foreground transition hover:bg-[#EEF1FD]/40 hover:text-foreground"
          >
            <Package className="h-4 w-4" /> No parts added yet — click to search inventory, or skip this step.
          </button>
        )}
      </div>

      {/* ── Summary row: small "Add service estimate" checkbox (left) +
          Parts / Estimate / Device total breakdown (right). The amount is
          entered in Job Details; here you only choose whether to include it. */}
      <div className="mt-4 flex flex-col gap-4 rounded-xl border-2 border-emerald-500/40 bg-gradient-to-r from-emerald-50/70 to-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Left — small checkbox + label (whole area toggles) */}
        <div className="flex cursor-pointer select-none items-start gap-2.5" onClick={toggleEstimate}>
          <Checkbox checked={estimateEnabled} onChange={toggleEstimate} aria-label="Add service estimate" className="mt-0.5" />
          <span className="min-w-0">
            <span className="block text-[13px] font-semibold text-foreground">Add service estimate</span>
            <span className="block text-[11px] leading-snug text-muted-foreground">
              Optional charge on top of the parts — amount is set in Job Details.
            </span>
            {estimateEnabled && estimateNum === 0 && (
              <span className="mt-1 flex items-center gap-1 text-[11px] text-amber-600">
                <AlertTriangle className="h-3 w-3" /> Enter the amount in the Job Details step.
              </span>
            )}
          </span>
        </div>

        {/* Right — compact breakdown */}
        <div className="shrink-0 text-sm sm:min-w-[200px]">
          <div className="flex items-center justify-between gap-6">
            <span className="text-muted-foreground">Parts</span>
            <span className="font-medium tabular-nums">{formatINR(total)}</span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-6">
            <span className="text-muted-foreground">Estimate</span>
            <span className={cn("font-medium tabular-nums", estimateNum === 0 && "text-muted-foreground")}>{estimateNum > 0 ? formatINR(estimateNum) : "—"}</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-6 border-t border-border/70 pt-1.5">
            <span className="font-semibold text-foreground">{multiDevice ? "Device total" : "Customer pays"}</span>
            <span className="font-bold tabular-nums text-[#4361EE]">{formatINR(finalTotal)}</span>
          </div>
        </div>
      </div>

      {/* Quote across all devices — replaces the old standalone Quote step. */}
      {multiDevice && (
        <div className="mt-3 rounded-xl border border-[#4361EE]/25 bg-[#EEF1FD]/50 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#4361EE]">Quotation · {data.devices.length} devices</p>
          <ul className="mt-2 space-y-1 text-sm">
            {data.devices.map((d: WizardDevice, idx: number) => {
              const label = [d.device.brand, d.device.model].filter(Boolean).join(" ") || `Device ${idx + 1}`;
              return (
                <li key={d.id} className="flex items-center justify-between gap-3">
                  <span className={cn("min-w-0 truncate", idx === activeIdx ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {idx + 1}. {label}
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">{formatINR(deviceTotals[idx])}</span>
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex items-center justify-between gap-3 border-t border-[#4361EE]/20 pt-2">
            <span className="text-sm font-semibold text-foreground">Customer pays</span>
            <span className="font-display text-lg font-extrabold tabular-nums text-[#4361EE]">{formatINR(grandTotal)}</span>
          </div>
        </div>
      )}

      {!isEdit && (
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" size="lg" onClick={onNext}>Skip</Button>
          <Button size="lg" onClick={onNext} className="min-w-[190px] justify-center">
            {data.devices.length > 1 && activeIdx < data.devices.length - 1
              ? <>Next Device ({activeIdx + 2}/{data.devices.length})</>
              : <>Continue</>} <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Add Inventory modal — creates a canonical Inventory Master record and,
          on success, adds it to this device as a part line so the user doesn't
          have to search for what they just created. */}
      <AddInventoryModal
        open={showAddInventory}
        onClose={() => setShowAddInventory(false)}
        initialName={addInventorySeed}
        onCreated={(item) => addPart(item)}
      />
      </div>
    </div>
  );
}

/* ---------------- Step 2: Customer (Search + Details merged) ----------------
   One unified step: find & link an existing customer OR capture a new one, and
   refine the customer detail fields — all in a single view. Previously this was
   two steps (Contact Search + Customer Form); they share the exact same draft
   fields (data.customer / data.customerId / data.contactType / data.gstNumber),
   so merging keeps the data model unchanged and persists once on Continue. */
function CustomerStep({ data, setData, onNext, isEdit }: any) {
  const showErr = React.useContext(TicketErrorsContext);
  const { customers, customerGroups, addCustomer, updateCustomer } = useStore();
  const { contacts, leads } = useLeads();
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(data.customerId || null);
  const c = data.customer;
  const set = (k: string, v: string) => setData({ ...data, customer: { ...c, [k]: v } });
  const hasLinkedCustomer = !!data.customerId;

  // Live search over BOTH the Customer Master AND un-promoted CRM contacts, so
  // a contact captured via "Add Contact" is fetchable here too. Contact
  // candidates are virtual (isContact) — selecting one prefills the draft and
  // the save-time findOrCreateCustomer promotion turns it into a real Customer.
  const results: CustomerCandidate[] = q.trim().length >= 2 ? searchCustomerCandidates(customers, contacts, q) : [];

  // Select a candidate (real customer or contact) and prefill the detail form.
  const selectCustomer = (c: CustomerCandidate) => {
    setSelectedId(c.id);
    setData({
      ...data,
      // A contact-candidate has no real Customer Master id yet; leave
      // customerId null so save-time promotion (findOrCreateCustomer) links it.
      customerId: c.isContact ? null : c.id,
      contactType: c.type,
      gstNumber: c.gstNumber || "",
      customer: {
        first: c.firstName,
        last: c.lastName,
        phone: c.mobile,
        altPhone: c.altMobile ?? "",
        email: c.email,
        address: c.address,
        postal: c.postalCode,
        city: c.city,
        company: c.company,
      },
    });
  };

  // Selected customer object (for display). May be a real Customer Master
  // record OR a not-yet-promoted contact — for a contact the draft holds the
  // details (customerId stays null until save-time promotion), so fall back to
  // the draft so the selected card renders in both cases.
  const selectedRealCustomer = data.customerId ? customers.find((c) => c.id === data.customerId) : null;
  const selectedCustomer = selectedRealCustomer
    ? selectedRealCustomer
    : selectedId
      ? {
          id: selectedId,
          fullName: `${data.customer.first} ${data.customer.last}`.trim(),
          type: data.contactType,
          source: undefined as any,
          groupIds: [] as string[],
          mobile: data.customer.phone,
          company: data.customer.company,
          totalTickets: 0,
          totalInvoices: 0,
          totalRepairs: 0,
          isContact: !data.customerId,
        }
      : null;

  // Sales attribution for the LINKED master customer: the most-recent lead
  // this customer is tied to, with its owning Sales Agent + Lead No. Shown on
  // the strip instead of the raw customer code so the user sees WHO owns the
  // relationship and WHICH lead it came from. Only for a real linked customer.
  const attribution = data.customerId ? customerSalesAttribution(data.customerId, leads) : [];
  const topAttribution = attribution.find((a) => a.agentName || a.leadNo) || attribution[0] || null;

  // The lead already linked to THIS ticket draft (explicit link via the strip).
  const linkedLead = data.linkedLeadId ? leads.find((l) => l.id === data.linkedLeadId) : null;

  // An OPEN lead that matches this customer (Customer id / phone / email, never
  // name) but ISN'T linked yet. Surfaced INSIDE the green strip as a "Link to
  // Lead" action — no separate banner. Only meaningful for a real customer with
  // no existing attribution + nothing already linked.
  const openLeadMatch = useMemo(() => {
    if (data.linkedLeadId) return null;
    const matches = findOpenLeadMatches(leads, {
      customerId: data.customerId || undefined,
      phone: data.customer.phone || undefined,
      email: data.customer.email || undefined,
    });
    return matches[0] || null;
  }, [leads, data.linkedLeadId, data.customerId, data.customer.phone, data.customer.email]);

  // Link an open lead to this ticket draft (keeps the originating Sales Agent).
  const linkLead = (leadId: string) => setData({ ...data, linkedLeadId: leadId });

  // Clear the current selection and the draft identity fields so the user can
  // start a fresh customer (or search again).
  const clearSelection = () => {
    setSelectedId(null);
    setData({
      ...data,
      customerId: null,
      linkedLeadId: null,
      customer: { first: "", last: "", phone: "", altPhone: "", email: "", address: "", postal: "", city: "", company: "" },
    });
  };

  // Persist on Continue:
  //  • No linked customer + a name typed → dedup by normalized phone (link if
  //    found) else create + link a new Customer Master record.
  //  • A linked customer whose details were edited → write the edits BACK to
  //    that master record, so the ticket's updated info updates the customer.
  //    The mobile number is the identity key and is NEVER changed here (the
  //    field is locked). Alternate number + name/email/company/address/GST are
  //    all syncable.
  const handleNext = () => {
    if (!data.customerId && c.first.trim()) {
      const existingByPhone = c.phone.trim()
        ? customers.find((cust) => cust.mobile.replace(/[\s\-\(\)\+]/g, "") === c.phone.replace(/[\s\-\(\)\+]/g, "") && c.phone.replace(/[\s\-\(\)\+]/g, "").length >= 10)
        : null;
      if (existingByPhone) {
        setData({ ...data, customerId: existingByPhone.id });
      } else {
        const newCustomer = createCustomer({
          type: data.contactType,
          firstName: c.first.trim(),
          lastName: c.last.trim(),
          mobile: c.phone.trim(),
          altMobile: c.altPhone.trim(),
          email: c.email.trim(),
          company: c.company.trim(),
          gstNumber: data.gstNumber?.trim() || "",
          address: c.address.trim(),
          city: c.city.trim(),
          postalCode: c.postal.trim(),
        });
        addCustomer(newCustomer);
        setData({ ...data, customerId: newCustomer.id });
      }
    } else if (data.customerId) {
      // Sync edited fields back onto the linked master. NEVER touch `mobile`
      // (identity key, locked in the UI). Only write fields that actually
      // changed so we don't churn the record needlessly.
      const master = customers.find((cust) => cust.id === data.customerId);
      if (master) {
        const next: Partial<Customer> = {};
        const trim = (v: string) => (v ?? "").trim();
        const nameChanged = trim(c.first) !== (master.firstName ?? "") || trim(c.last) !== (master.lastName ?? "");
        if (trim(c.first) !== (master.firstName ?? "")) next.firstName = trim(c.first);
        if (trim(c.last) !== (master.lastName ?? "")) next.lastName = trim(c.last);
        if (nameChanged) next.fullName = `${trim(c.first)} ${trim(c.last)}`.trim();
        if (trim(c.altPhone) !== (master.altMobile ?? "")) next.altMobile = trim(c.altPhone);
        if (trim(c.email) !== (master.email ?? "")) next.email = trim(c.email);
        if (trim(c.company) !== (master.company ?? "")) next.company = trim(c.company);
        if (trim(c.address) !== (master.address ?? "")) next.address = trim(c.address);
        if (trim(c.city) !== (master.city ?? "")) next.city = trim(c.city);
        if (trim(c.postal) !== (master.postalCode ?? "")) next.postalCode = trim(c.postal);
        const gst = trim(data.gstNumber || "");
        if (gst !== (master.gstNumber ?? "")) next.gstNumber = gst;
        if (Object.keys(next).length > 0) {
          void updateCustomer(data.customerId, next);
        }
      }
    }
    onNext();
  };

  const selCust = selectedCustomer as any;

  return (
    <div className={FORM_CARD_COMPACT}>
      {/* ── Top bar: type toggle + inline search, on a highlighted toolbar ── */}
      <div className="flex flex-col gap-3 rounded-2xl border border-black/30 bg-gradient-to-r from-[#EEF1FD] via-[#F3F6FF] to-white px-3.5 py-3 shadow-[0_2px_4px_rgba(20,30,80,0.05),0_14px_32px_-20px_rgba(67,97,238,0.4)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <SegmentedTabs
            value={data.contactType}
            onChange={(v) => { setData({ ...data, contactType: v }); setSelectedId(null); }}
            options={[{ label: "Personal", value: "personal" }, { label: "Business", value: "business" }]}
            size="sm"
          />
          <span className="hidden text-[11px] text-muted-foreground sm:inline">
            {data.contactType === "personal" ? "Retail — no GST" : "Business — GST invoice"}
          </span>
        </div>

        {/* Search — right-aligned, a bit wider, blue-accented; hidden once a
            customer is linked. */}
        {!hasLinkedCustomer && (
          <div className="relative w-full sm:w-[28rem] sm:max-w-md">
            <Input
              value={q}
              onChange={(e: any) => { setQ(e.target.value); setSelectedId(null); }}
              placeholder="Search existing customer…"
              iconLeft={<Search className="h-4 w-4 text-[#4361EE]" />}
              className="border-[#4361EE]/50 hover:border-[#4361EE] focus:border-[#4361EE]"
            />
            {q.trim().length >= 2 && !selectedId && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[320px] overflow-y-auto rounded-xl border border-border bg-card shadow-lg">
                {results.length > 0 ? (
                  results.slice(0, 8).map((rc) => (
                    <button
                      key={rc.id}
                      type="button"
                      onClick={() => { selectCustomer(rc); setQ(""); }}
                      className="flex w-full items-center gap-3 border-b border-border px-3.5 py-2.5 text-left transition last:border-0 hover:bg-[#EEF1FD]/50"
                    >
                      <span className={cn(
                        "grid h-9 w-9 shrink-0 place-items-center rounded-full text-[11px] font-bold",
                        rc.type === "business" ? "bg-violet-100 text-violet-700" : "bg-[#EEF1FD] text-[#4361EE]"
                      )}>
                        {rc.firstName[0]}{rc.lastName[0] || ""}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[13px] font-semibold">{rc.fullName}</p>
                          <CustomerBadges type={rc.type} source={rc.source} groups={resolveGroups(rc.groupIds, customerGroups)} maxGroups={1} lifecycle={customerLifecycle(rc)} />
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {rc.mobile}
                          {rc.email && <> · {rc.email}</>}
                          {rc.company && <> · {rc.company}</>}
                        </p>
                      </div>
                      {!rc.isContact && <span className="shrink-0 text-[10px] text-muted-foreground">{rc.id}</span>}
                    </button>
                  ))
                ) : (
                  <div className="px-4 py-4 text-center text-[12px] text-muted-foreground">
                    No match — fill the form below to create a new customer.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Linked / selected customer strip ──
          ONE box that tells the whole attribution story:
            • a lead linked to this ticket, or an existing attribution → show
              the Sales Agent + Lead No pills;
            • an OPEN lead matched but not yet linked → show it inline with a
              "Link to Lead" action (no separate banner below);
            • otherwise a plain direct/new customer note. */}
      {selectedCustomer && (() => {
        // Resolve the agent/lead to show: an explicitly linked lead wins, else a
        // matched open lead (pre-link), else the historical attribution.
        const shownAgent = linkedLead?.assignedToName || linkedLead?.agent
          || topAttribution?.agentName
          || (openLeadMatch?.lead.assignedToName || openLeadMatch?.lead.agent) || "";
        const shownLeadNo = linkedLead?.leadNo || topAttribution?.leadNo || openLeadMatch?.lead.leadNo || "";
        const hasAgentOrLead = !!(shownAgent || shownLeadNo);
        const canLink = !!openLeadMatch && !data.linkedLeadId;

        return (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-300/70 bg-gradient-to-r from-emerald-50 via-emerald-50/60 to-white px-4 py-3 shadow-[0_2px_4px_rgba(16,120,80,0.05),0_14px_30px_-20px_rgba(16,120,80,0.4)]">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-[0_4px_10px_-2px_rgba(16,120,80,0.5)]">
              <CheckCircle2 className="h-5 w-5" />
            </span>

            {/* Identity + attribution */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="truncate text-[14px] font-bold text-emerald-900">{selectedCustomer.fullName || "New customer"}</p>
                <CustomerBadges type={selectedCustomer.type} source={selectedCustomer.source} groups={resolveGroups(selectedCustomer.groupIds, customerGroups)} lifecycle={customerLifecycle(selCust)} />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {hasAgentOrLead ? (
                  <>
                    {shownAgent && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF1FD] py-1 pl-1.5 pr-2.5 ring-1 ring-inset ring-[#4361EE]/20">
                        <span className="grid h-4 w-4 place-items-center rounded-full bg-[#4361EE] text-white"><User className="h-2.5 w-2.5" /></span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-[#4361EE]/70">Sales Agent</span>
                        <span className="text-[11px] font-bold text-[#2A3BB5]">{shownAgent}</span>
                      </span>
                    )}
                    {shownLeadNo && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 py-1 pl-1.5 pr-2.5 ring-1 ring-inset ring-violet-300/50">
                        <span className="grid h-4 w-4 place-items-center rounded-full bg-violet-600 text-white"><ClipboardList className="h-2.5 w-2.5" /></span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-violet-500">Lead No</span>
                        <span className="text-[11px] font-bold text-violet-800">{shownLeadNo}</span>
                        {data.linkedLeadId && <Check className="h-3 w-3 text-violet-700" />}
                      </span>
                    )}
                    {/* A matched-but-unlinked open lead: offer to link it. */}
                    {canLink && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[10.5px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-300/60">
                        Open lead · {openLeadMatch!.matchedOn} match
                      </span>
                    )}
                  </>
                ) : hasLinkedCustomer ? (
                  <span className="text-[11px] text-emerald-700">Direct customer — no linked lead.</span>
                ) : (
                  <span className="text-[11px] text-emerald-700">New customer — saved to Customer Master on Continue.</span>
                )}
              </div>
            </div>

            {/* Right actions: Link to Lead (when an open lead matched + unlinked),
                then Clear. Kept inside the one green box. */}
            {canLink && (
              <button
                onClick={() => linkLead(openLeadMatch!.lead.id)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#4361EE] px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-[#3347D6]"
              >
                <Link2 className="h-3.5 w-3.5" /> Link to Lead
              </button>
            )}
            <button
              onClick={clearSelection}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-emerald-600 transition hover:bg-emerald-100"
              aria-label="Clear selection / start a new customer"
              title="Clear"
            >
              <XCircle className="h-4 w-4" />
            </button>
          </div>
        );
      })()}

      {/* ── Detail fields — two accented panels (Identity | Address) ── */}
      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Identity */}
        <CustomerPanel
          accent="blue"
          icon={User}
          title={data.contactType === "business" ? "Business Details" : "Personal Details"}
          subtitle="Who the ticket is for"
        >
          <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2">
            <Field label={<>First Name<ReqStar /></>}><Input invalid={showErr && !c.first.trim()} value={c.first} onChange={(e: any) => set("first", e.target.value)} placeholder="Rahul" /></Field>
            <Field label="Last Name"><Input value={c.last} onChange={(e: any) => set("last", e.target.value)} placeholder="Kapoor" /></Field>
            <Field label={<>{hasLinkedCustomer ? "Contact Number (locked)" : "Contact Number"}<ReqStar /></>}>
              <Input
                invalid={showErr && c.phone.replace(/\D/g, "").length < 10}
                value={c.phone}
                onChange={(e: any) => set("phone", e.target.value)}
                iconLeft={<Phone className="h-4 w-4" />}
                placeholder="+91 …"
                disabled={hasLinkedCustomer}
                title={hasLinkedCustomer ? "The primary mobile verifies the customer and can't be changed here." : undefined}
                className={hasLinkedCustomer ? "cursor-not-allowed bg-muted/50 text-muted-foreground" : undefined}
              />
            </Field>
            <Field label="Alternate Number"><Input value={c.altPhone} onChange={(e: any) => set("altPhone", e.target.value)} iconLeft={<Phone className="h-4 w-4" />} placeholder="+91 …" /></Field>
            {/* E-mail spans the full row for Personal (retail); for Business it
                becomes half-width and shares the row with Company / Organization
                (Company only makes sense for a business customer). */}
            <div className={cn(data.contactType === "business" ? "" : "sm:col-span-2")}>
              <Field label="E-mail ID"><Input value={c.email} onChange={(e: any) => set("email", e.target.value)} iconLeft={<Mail className="h-4 w-4" />} placeholder="rahul@email.com" /></Field>
            </div>
            {data.contactType === "business" && (
              <Field label={<>Company / Organization<ReqStar /></>}><Input invalid={showErr && !c.company.trim()} value={c.company} onChange={(e: any) => set("company", e.target.value)} iconLeft={<Building2 className="h-4 w-4" />} placeholder="Company name" /></Field>
            )}
          </div>
        </CustomerPanel>

        {/* Address */}
        <CustomerPanel
          accent="orange"
          icon={StoreIcon}
          title="Address"
          subtitle={data.contactType === "business" ? "Billing & GST" : "Where to reach them"}
        >
          <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Address"><Input value={c.address} onChange={(e: any) => set("address", e.target.value)} placeholder="House / Street / Locality" /></Field></div>
            <Field label="City"><Input value={c.city} onChange={(e: any) => set("city", e.target.value)} placeholder="Bengaluru" /></Field>
            <Field label="Postal Code"><Input value={c.postal} onChange={(e: any) => set("postal", e.target.value)} placeholder="560001" /></Field>
            {data.contactType === "business" && (
              <div className="sm:col-span-2">
                <Field label="GST Number">
                  <Input
                    value={data.gstNumber || ""}
                    onChange={(e: any) => setData({ ...data, gstNumber: e.target.value.toUpperCase() })}
                    placeholder="e.g. 29ABCDE1234F1Z5"
                    className="font-mono uppercase tracking-wider"
                    maxLength={15}
                  />
                </Field>
              </div>
            )}
          </div>
        </CustomerPanel>
      </div>

      {!isEdit && (
        <div className="mt-5 flex justify-end">
          <Button size="lg" onClick={handleNext}>Continue <ArrowRight className="h-4 w-4" /></Button>
        </div>
      )}
    </div>
  );
}

/* A premium section panel for the Customer step — a white card with a strong
   layered 3D shadow (lifts on hover), a left colour-accent strip, and a bold,
   highlighted header bar (tinted gradient + accent icon chip with its own
   shadow + a coloured bottom edge) so the Identity / Address blocks read as
   distinct, polished sections. */
const CUSTOMER_PANEL_ACCENT: Record<"blue" | "orange", {
  frame: string; chip: string; headerBar: string; headerEdge: string; title: string; subtitle: string;
}> = {
  blue: {
    frame: "border-l-[#4361EE] border-b-[#4361EE] border-r-border border-t-border",
    chip: "bg-white/25 text-white ring-1 ring-inset ring-white/50",
    headerBar: "bg-gradient-to-r from-[#2B3FA8] to-[#4361EE]",
    headerEdge: "border-b-[#3347D6]",
    title: "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]",
    subtitle: "text-white/95",
  },
  orange: {
    frame: "border-l-[#FB923C] border-b-[#FB923C] border-r-border border-t-border",
    chip: "bg-white/25 text-white ring-1 ring-inset ring-white/50",
    headerBar: "bg-gradient-to-r from-[#FB923C] to-[#F97316]",
    headerEdge: "border-b-[#EA7A1E]",
    title: "text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]",
    subtitle: "text-white/95",
  },
};

function CustomerPanel({
  accent, icon: Icon, title, subtitle, children,
}: {
  accent: "blue" | "orange";
  icon: any;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const a = CUSTOMER_PANEL_ACCENT[accent];
  return (
    <div className="group relative rounded-2xl bg-card shadow-[0_2px_4px_rgba(20,30,80,0.05),0_18px_40px_-20px_rgba(20,30,80,0.35)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_4px_8px_rgba(20,30,80,0.07),0_26px_55px_-22px_rgba(20,30,80,0.42)]">
      {/* Accent frame — a single rounded element hugging the left + bottom edges
          so the accent follows the card's exact corner radius (no sharp notch) */}
      <span className={cn("pointer-events-none absolute inset-0 rounded-2xl border-l-[3px] border-b-[3px] border-r border-t", a.frame)} />
      {/* Inner surface — clips the content to the same rounded corners */}
      <div className="relative overflow-hidden rounded-2xl">
      {/* Highlighted header bar — tinted gradient + coloured bottom edge */}
      <div className={cn("flex items-center gap-3 border-b-2 px-4 py-3.5 pl-5 sm:px-5 sm:pl-6", a.headerBar, a.headerEdge)}>
        <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", a.chip)}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className={cn("text-[12.5px] font-extrabold uppercase tracking-wider", a.title)}>{title}</p>
          {subtitle && <p className={cn("text-[11px] font-medium", a.subtitle)}>{subtitle}</p>}
        </div>
      </div>
      <div className="px-4 pt-4 pb-[23px] pl-5 sm:px-5 sm:pl-6">{children}</div>
      </div>
    </div>
  );
}

/* ---------------- Quote helpers (the Quote step now lives inside Parts) ---------------- */
// A device's estimate counts only when its "Add service estimate" toggle is on.
function devEstimateOf(d: WizardDevice): number {
  return d.job.estimateEnabled ? (Number(d.job.estimate) || 0) : 0;
}

/* ---------------- Quality Check window (opened from Device & Job) ---------------- */
function QCForm({ data, setData, onFinish, onClose }: any) {
  const isEdit = false; // Finish QC is always shown in the window
  const [filter, setFilter] = useState<"all" | "pass" | "fail" | "skip" | "pending">("all");
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");

  // ── QC checklist comes from Settings → Tickets → Quality Check ──
  // Load the org's configured QC checklist. Falls back to the built-in
  // defaults (QC_GROUPS/QC_FIELDS) until it resolves, so the form always
  // renders. Keyed by config so admin edits flow straight into this form.
  const [qcConfig, setQcConfig] = useState<QCConfig | null>(() => getCachedQCConfig());
  useEffect(() => {
    let alive = true;
    loadQCConfig().then((c) => { if (alive) setQcConfig(c); });
    return () => { alive = false; };
  }, []);

  const activeIdx = data.activeDeviceIndex;
  const activeDevice = data.devices[activeIdx];
  const qc = activeDevice.qc || {};

  // ── QC template selection (per device) ──
  // The org can configure MULTIPLE QC templates (e.g. Mobile, Laptop) in
  // Settings → Tickets → Quality Check. Each device remembers which template
  // it used (`qcTemplateId`) so a multi-device ticket can mix checklists. When
  // a device has no explicit choice yet, fall back to the config's default
  // template. A pill selector at the top of the form lets the user switch.
  const templateOptions = useMemo(
    () => (qcConfig ? qcActiveTemplates(qcConfig) : []),
    [qcConfig]
  );
  const selectedTemplate = useMemo(
    () => (qcConfig ? qcResolveTemplate(qcConfig, activeDevice.qcTemplateId) : null),
    [qcConfig, activeDevice.qcTemplateId]
  );

  // Switch the ACTIVE device's QC template. Only records the chosen id — the
  // recorded Pass/Fail/Skip results on this device are preserved; items that
  // exist in the new template keep their status, items that don't fall into the
  // "Previous Checks" historical group (never lost).
  const selectTemplate = (templateId: string) => {
    if (templateId === (selectedTemplate?.id ?? "")) return;
    const updated = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, qcTemplateId: templateId } : dev
    );
    setData({ ...data, devices: updated });
  };

  // Build the render groups from the SELECTED template's active QC categories.
  // Item ids are stable keys stored in the per-device `qc` map. On edit/view,
  // any historical item recorded on THIS device that is no longer in the active
  // template (renamed/archived/removed, or from a different template) is
  // appended to a "Previous Checks" group so old results never disappear.
  const { qcGroups, qcFields } = useMemo(() => {
    const source = selectedTemplate ? qcActiveCategoriesForTemplate(selectedTemplate) : null;
    const groups = source && source.length > 0
      ? source.map((c) => ({ id: c.id, label: c.label, items: c.items.map((i) => i.id), labels: Object.fromEntries(c.items.map((i) => [i.id, i.label])) }))
      : QC_GROUPS.map((g) => ({ id: g.id, label: g.label, items: g.items, labels: Object.fromEntries(g.items.map((l) => [l, l])) }));

    const known = new Set(groups.flatMap((g) => g.items));
    const historical = Object.keys(qc).filter((k) => !known.has(k));
    if (historical.length > 0) {
      groups.push({ id: "__historical__", label: "Previous Checks", items: historical, labels: Object.fromEntries(historical.map((k) => [k, k])) });
    }
    const fields = groups.flatMap((g) => g.items);
    return { qcGroups: groups, qcFields: fields };
  }, [selectedTemplate, qc]);

  // Look up a display label for an item key (config label, else the key).
  const labelFor = (key: string): string => {
    for (const g of qcGroups) { if (g.labels[key]) return g.labels[key]; }
    return key;
  };

  // Per-item notes live in a parallel map on the active device (qcNotes),
  // keyed by the same item id as the status map. Kept separate so the QC
  // status persistence is byte-for-byte unchanged.
  const notes = activeDevice.qcNotes || {};

  // Toggle behaviour: clicking the already-selected status clears it back to
  // pending, so a mis-tap is a single click to undo. Otherwise sets the status.
  const set = (k: string, v: "ok" | "no" | "na") => {
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, qc: { ...dev.qc, [k]: dev.qc?.[k] === v ? undefined : v } } : dev
    );
    setData({ ...data, devices: updatedDevices });
  };

  const saveNote = (k: string, text: string) => {
    const clean = text.trim();
    const updatedDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx
        ? { ...dev, qcNotes: { ...(dev.qcNotes || {}), [k]: clean || undefined } }
        : dev
    );
    setData({ ...data, devices: updatedDevices });
  };

  const total = qcFields.length;
  const passed = qcFields.filter((f) => qc[f] === "ok").length;
  const failed = qcFields.filter((f) => qc[f] === "no").length;
  const skipped = qcFields.filter((f) => qc[f] === "na").length;
  const completed = passed + failed + skipped;
  const pending = total - completed;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

  const matchesFilter = (key: string) => {
    if (filter === "all") return true;
    if (filter === "pass") return qc[key] === "ok";
    if (filter === "fail") return qc[key] === "no";
    if (filter === "skip") return qc[key] === "na";
    if (filter === "pending") return !qc[key];
    return true;
  };
  // Mark every UNSET item as Pass — existing fail/skip are preserved. Updates
  // all real inspection records on the active device (not just the visuals).
  const markAll = () => {
    const updated = { ...qc };
    qcFields.forEach((f) => { if (!updated[f]) updated[f] = "ok"; });
    const updatedDevicesMarkAll = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, qc: updated } : dev
    );
    setData({ ...data, devices: updatedDevicesMarkAll });
  };

  // Mark every UNSET item as Fail — existing pass/skip are preserved. Updates
  // all real inspection records on the active device (not just the visuals).
  const markAllFail = () => {
    const updated = { ...qc };
    qcFields.forEach((f) => { if (!updated[f]) updated[f] = "no"; });
    const updatedDevicesMarkAllFail = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, qc: updated } : dev
    );
    setData({ ...data, devices: updatedDevicesMarkAllFail });
  };

  // Mark every UNSET item as Skip — existing pass/fail are preserved. Updates
  // all real inspection records on the active device (not just the visuals).
  const markAllSkip = () => {
    const updated = { ...qc };
    qcFields.forEach((f) => { if (!updated[f]) updated[f] = "na"; });
    const updatedDevicesMarkAllSkip = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, qc: updated } : dev
    );
    setData({ ...data, devices: updatedDevicesMarkAllSkip });
  };

  // Reset clears status + notes on the active device only.
  const resetQC = () => {
    const resetDevices = data.devices.map((dev: WizardDevice, i: number) =>
      i === activeIdx ? { ...dev, qc: {}, qcNotes: {} } : dev
    );
    setData({ ...data, devices: resetDevices });
  };

  // Flatten the ordered groups into a single sequence of rows. Each entry
  // carries its group label AND its authoritative global index (1→N order,
  // matching qcFields) so numbering stays correct no matter which column an
  // item lands in.
  const flatItems = qcGroups
    .flatMap((g) => g.items.map((key) => ({ key, groupId: g.id, groupLabel: g.label })))
    .map((entry, i) => ({ ...entry, globalIndex: i }));

  // Split so the LEFT column carries one extra item (items 1–11 left, 12–20
  // right). The left checklist column was visually roomier than the narrow
  // right utility panel, so shifting item #11 into it evens the two sides.
  // When a group spans the column boundary the right column re-shows that
  // group's heading as a continuation, so there is never an orphaned item under
  // a missing header (see the heading logic in the render below, which prints
  // the label at the top of a column regardless of what preceded it).
  const half = Math.ceil(flatItems.length / 2) + 1;
  const columns = [flatItems.slice(0, half), flatItems.slice(half)];

  // A single inspection row — identical spacing/structure in both columns so
  // the two columns stay perfectly aligned.
  const renderRow = (
    entry: { key: string; groupId: string; groupLabel: string },
    globalIndex: number
  ) => {
    const key = entry.key;
    const status = qc[key];
    const hasNote = !!(notes[key] && notes[key]!.trim());
    return (
      <div className="flex min-h-[34px] flex-1 items-center gap-2 px-3 py-1">
        <span className="w-5 shrink-0 text-right text-[11px] font-semibold tabular-nums text-muted-foreground">{globalIndex + 1}.</span>
        <span className="flex-1 truncate text-[13px] font-semibold text-foreground">{labelFor(key)}</span>
        <button
          type="button"
          onClick={() => { setNoteOpen(key); setNoteText(notes[key] || ""); }}
          aria-label={hasNote ? `Edit note for ${labelFor(key)}` : `Add note for ${labelFor(key)}`}
          title={hasNote ? notes[key] : "Add note"}
          className={cn(
            "grid h-6 w-6 shrink-0 place-items-center rounded-md transition",
            hasNote ? "bg-[#EEF1FD] text-[#4361EE]" : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          <StickyNote className="h-3.5 w-3.5" />
        </button>
        <div className="flex shrink-0 items-center gap-1" role="group" aria-label={`Result for ${labelFor(key)}`}>
          <button
            type="button"
            aria-pressed={status === "ok"}
            onClick={() => set(key, "ok")}
            className={cn(
              "rounded-md border px-2 py-0.5 text-[11px] font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50",
              status === "ok"
                ? "border-emerald-700 bg-emerald-600 text-white shadow-sm"
                : "border-emerald-300 bg-white text-emerald-700 hover:bg-emerald-50"
            )}
          >
            Pass
          </button>
          <button
            type="button"
            aria-pressed={status === "no"}
            onClick={() => set(key, "no")}
            className={cn(
              "rounded-md border px-2 py-0.5 text-[11px] font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/50",
              status === "no"
                ? "border-rose-700 bg-rose-600 text-white shadow-sm"
                : "border-rose-300 bg-white text-rose-700 hover:bg-rose-50"
            )}
          >
            Fail
          </button>
          <button
            type="button"
            aria-pressed={status === "na"}
            onClick={() => set(key, "na")}
            className={cn(
              "rounded-md border px-2 py-0.5 text-[11px] font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50",
              status === "na"
                ? "border-amber-600 bg-amber-500 text-white shadow-sm"
                : "border-amber-300 bg-white text-amber-700 hover:bg-amber-50"
            )}
          >
            Skip
          </button>
        </div>
      </div>
    );
  };

  // Filter Status rows for the right panel — each carries a semantic dot colour
  // and its live count. Reuses the same `filter` state as before.
  const statusRows = [
    { key: "all" as const, label: "All", count: total, dot: "bg-[#4361EE]" },
    { key: "pass" as const, label: "Passed", count: passed, dot: "bg-emerald-500" },
    { key: "fail" as const, label: "Failed", count: failed, dot: "bg-rose-500" },
    { key: "skip" as const, label: "Skipped", count: skipped, dot: "bg-amber-500" },
    { key: "pending" as const, label: "Pending", count: pending, dot: "bg-zinc-400" },
  ];

  // The inspection grid (left workspace) — two even columns (10 + 10). A group
  // that spans the boundary re-shows its heading (marked "cont.") at the top of
  // the next column so no item is ever orphaned under a missing header.
  const inspectionGrid = (
    <div className="grid flex-1 grid-cols-1 gap-2.5 md:grid-cols-2 md:items-stretch">
      {columns.map((column, colIdx) => {
        let lastGroup: string | null = null;
        // Group ids that already appeared in an EARLIER column — used to mark
        // a heading as a continuation ("AUDIO (cont.)") rather than a new one.
        const priorGroupIds = new Set(
          columns.slice(0, colIdx).flatMap((c) => c.map((e) => e.groupId))
        );
        const rows = column
          .map((entry) => ({ entry, globalIndex: entry.globalIndex }))
          .filter(({ entry }) => matchesFilter(entry.key));
        if (rows.length === 0) {
          return (
            <div key={colIdx} className="rounded-xl border border-border bg-card">
              <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">No items match this filter.</p>
            </div>
          );
        }
        return (
          <div key={colIdx} className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-1 flex-col divide-y divide-border">
              {rows.map(({ entry, globalIndex }, rowIdx) => {
                const showHeading = entry.groupLabel !== lastGroup;
                // Continuation = this group's FIRST row in THIS column, but it
                // already began in an earlier column (spans the boundary).
                const isContinuation = showHeading && rowIdx === 0 && priorGroupIds.has(entry.groupId);
                lastGroup = entry.groupLabel;
                return (
                  <React.Fragment key={entry.key}>
                    {showHeading && (
                      <div className="bg-muted/40 px-3 py-0.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {entry.groupLabel}
                          {isContinuation && <span className="ml-1 normal-case text-muted-foreground/70">(cont.)</span>}
                        </span>
                      </div>
                    )}
                    {renderRow(entry, globalIndex)}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );

  // Right-side vertical utility panel — Filters/Search, Filter Status, Quick
  // Actions, Summary and Finish QC. Replaces the old horizontal KPI row + the
  // filter/search strip above the grid. All handlers are the existing ones.
  const utilityPanel = (
    <aside className="flex h-full min-h-0 flex-col gap-2.5 rounded-2xl border border-border bg-card p-3 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)]">
      {/* Scrollable section stack — if the panel's sections (Device, QC
          Template, Filter Status, Quick Actions, Summary) are taller than the
          available height, they scroll INSIDE the panel so nothing is clipped;
          the Finish QC button stays pinned below. */}
      <div className="rox-rail-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
      {/* QC Template — pick the right checklist for THIS device (e.g. Mobile vs
          Laptop). Lives in the right panel (above Filter Status) so it never
          steals a full row above the grid — important when the multi-device
          switcher is also shown. Only rendered when >1 template is configured;
          the choice is saved per device (qcTemplateId). */}
      {templateOptions.length > 1 && (
        <section>
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            <ClipboardList className="h-3.5 w-3.5 text-[#4361EE]" /> QC Template
          </div>
          {/* Horizontal pill rail — scrolls sideways to explore every template
              (fixed height, so adding more templates never grows the panel). */}
          <div className="rox-rail-scroll -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1">
            {templateOptions.map((t) => {
              const active = t.id === (selectedTemplate?.id ?? "");
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTemplate(t.id)}
                  aria-pressed={active}
                  title={t.name}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold ring-1 ring-inset transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/50",
                    active
                      ? "bg-[#4361EE] text-white ring-[#4361EE] shadow-sm"
                      : "bg-white text-foreground ring-border hover:border-[#B3BFF6] hover:bg-[#EEF1FD]/40"
                  )}
                >
                  {active && <Check className="h-3 w-3 shrink-0" />}
                  {t.name}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter Status — one selectable row per status with a dot + live count */}
      <section>
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
          <CircleDot className="h-3.5 w-3.5 text-[#4361EE]" /> Filter Status
        </div>
        <div className="flex flex-col gap-1">
          {statusRows.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setFilter(s.key)}
              className={cn(
                "flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-all",
                filter === s.key
                  ? "bg-[#4361EE] text-white shadow-sm"
                  : "text-foreground hover:bg-muted"
              )}
            >
              <span className="flex items-center gap-2">
                <span className={cn("h-2 w-2 rounded-full", filter === s.key ? "bg-white" : s.dot)} />
                {s.label}
              </span>
              <span className={cn("tabular-nums", filter === s.key ? "text-white/90" : "text-muted-foreground")}>{s.count}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Quick Actions — Mark All Pass / Fail / Skip. Reset sits top-right in
          the header (a de-emphasised secondary action, away from the mark-all
          buttons). */}
      <section>
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            <Zap className="h-3.5 w-3.5 text-[#4361EE]" /> Quick Actions
          </span>
          <button
            type="button"
            onClick={resetQC}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
            title="Clear all results on this device"
          >
            <RotateCcw className="h-3 w-3" /> Reset
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          <Button variant="outline" size="sm" className="w-full justify-center border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800" onClick={markAll}>
            <CheckCircle2 className="h-3.5 w-3.5" /> Mark All Pass
          </Button>
          <Button variant="outline" size="sm" className="w-full justify-center border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 hover:text-rose-800" onClick={markAllFail}>
            <XCircle className="h-3.5 w-3.5" /> Mark All Fail
          </Button>
          <Button variant="outline" size="sm" className="w-full justify-center border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 hover:text-amber-800" onClick={markAllSkip}>
            <MinusCircle className="h-3.5 w-3.5" /> Mark All Skip
          </Button>
        </div>
      </section>

      {/* Summary — completion ring + compact status counts */}
      <section>
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
          <BarChart3 className="h-3.5 w-3.5 text-[#4361EE]" /> Summary
        </div>
        <div className="rounded-xl border border-border bg-muted/30 p-3">
          <div className="flex items-center gap-3">
            <div className="relative grid h-12 w-12 shrink-0 place-items-center">
              <svg viewBox="0 0 36 36" className="h-12 w-12 -rotate-90">
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="#E2E8F0" strokeWidth="3.5" />
                <motion.circle
                  cx="18" cy="18" r="15.5" fill="none" stroke="#4361EE" strokeWidth="3.5" strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 15.5}
                  animate={{ strokeDashoffset: 2 * Math.PI * 15.5 * (1 - pct / 100) }}
                  transition={{ duration: 0.4 }}
                />
              </svg>
              <span className="absolute text-[10px] font-bold text-[#4361EE]">{pct}%</span>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-foreground">Completion</p>
              <p className="text-[11px] text-muted-foreground">{completed} / {total} checked</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
            <span className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-emerald-600"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Passed</span><span className="font-bold tabular-nums text-foreground">{passed}</span></span>
            <span className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-rose-600"><span className="h-2 w-2 rounded-full bg-rose-500" /> Failed</span><span className="font-bold tabular-nums text-foreground">{failed}</span></span>
            <span className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-amber-600"><span className="h-2 w-2 rounded-full bg-amber-500" /> Skipped</span><span className="font-bold tabular-nums text-foreground">{skipped}</span></span>
            <span className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-zinc-500"><span className="h-2 w-2 rounded-full bg-zinc-400" /> Pending</span><span className="font-bold tabular-nums text-foreground">{pending}</span></span>
          </div>
        </div>
      </section>

      </div>

      {/* Finish QC — pinned to the BOTTOM, OUTSIDE the scroll region, so it is
          always visible even when the sections above scroll internally.
          Hidden in edit mode (Save lives in the fixed edit footer). */}
      <Button size="md" className="w-full shrink-0 justify-center" onClick={onFinish} disabled={pending > 0}>
        <CheckCircle2 className="h-4 w-4" />
        {pending > 0 ? <>Mark all {pending} remaining to finish</> : <>Finish QC</>}
      </Button>
    </aside>
  );

  return (
    // Pull the QC step tight to the viewport: cancel the WizardShell's bottom
    // One-screen QC step — the WHOLE checklist fits without scrolling, in BOTH
    // create AND edit. In create the WizardShell has no footer, so we pull the
    // block tight to the viewport (-mb-16). In edit a fixed ~66px footer bar
    // (Previous / Save / Next) overlays the bottom, so we reserve that height
    // (pb-20) so the LAST rows clear the footer instead of hiding under it.
    <ModalPortal>
    <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 p-3 backdrop-blur-[2px]" onClick={onClose}>
    <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="flex max-h-[94vh] w-full max-w-6xl min-w-0 flex-col overflow-hidden rounded-2xl bg-[#F7F9FF] shadow-2xl ring-1 ring-border">
      <div className="flex shrink-0 items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-3.5 text-white">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><ClipboardCheck className="h-4.5 w-4.5" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold leading-tight">Quality Check{data.devices.length > 1 ? ` · Device ${activeIdx + 1}` : ""}</h2>
          <p className="truncate text-[12px] text-white/80">{[activeDevice.device.brand, activeDevice.device.model].filter(Boolean).join(" ") || "Mark each checkpoint as Pass, Fail or Skip."} · Required</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg border border-white/50 text-white transition hover:bg-white/15">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
    <div className="min-w-0">
      {/* The device switcher lives INSIDE the right utility panel for this step
          (not a row above the grid), so multiple devices never push the QC
          layout down — the grid starts at the same height either way. */}

      {/* Two-region layout: LEFT = QC workspace, RIGHT = compact utility panel.
          Both regions STRETCH to the same height (items-stretch) so the right
          utility panel ends at exactly the same length as the left workspace —
          no short/uneven right edge. */}
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* LEFT — QC inspection workspace */}
        <div className="flex min-w-0 flex-col">
          {/* Inspection Progress — compact. In multi-device the device pill rail
              shares THIS row (left side) so switching devices never adds a row
              above the grid; the progress label + bar sit on the right. */}
          <div className="mb-2 rounded-xl border border-border bg-card px-4 py-2">
            <div className="mb-1 flex items-center justify-between gap-3">
              {false ? (
                <div className="rox-rail-scroll flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
                  {data.devices.map((dev: WizardDevice, idx: number) => {
                    const label = [dev.device.brand, dev.device.model].filter(Boolean).join(" ") || `Device ${idx + 1}`;
                    const active = idx === activeIdx;
                    return (
                      <button
                        key={dev.id}
                        type="button"
                        onClick={() => setData({ ...data, activeDeviceIndex: idx })}
                        aria-pressed={active}
                        title={label}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full py-0.5 pl-0.5 pr-2.5 text-[11.5px] font-semibold ring-1 ring-inset transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/50",
                          active ? "bg-[#4361EE] text-white ring-[#4361EE] shadow-sm" : "bg-white text-foreground ring-border hover:border-[#B3BFF6] hover:bg-[#EEF1FD]/40"
                        )}
                      >
                        <span className={cn("grid h-4.5 w-4.5 shrink-0 place-items-center rounded-full text-[9px] font-bold", active ? "bg-white/20 text-white" : "bg-muted text-muted-foreground")} style={{ height: 18, width: 18 }}>{idx + 1}</span>
                        <span className="max-w-[110px] truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Inspection Progress</span>
              )}
              <span className="shrink-0 text-[12px] font-bold">{completed} / {total} <span className="text-[#4361EE]">· {pct}%</span></span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <motion.div className="h-full rounded-full bg-[#4361EE]" animate={{ width: `${pct}%` }} transition={{ duration: 0.4 }} />
            </div>
          </div>

          {inspectionGrid}
        </div>

        {/* RIGHT — compact vertical utility panel */}
        {utilityPanel}
      </div>

      {/* Note Modal */}
      {noteOpen && (
        <ModalPortal>
        <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 backdrop-blur-[2px] p-4" onClick={() => setNoteOpen(null)}>
          <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl bg-card p-5 shadow-2xl ring-1 ring-border">
            <p className="mb-1 text-sm font-bold">Note: {labelFor(noteOpen)}</p>
            <p className="mb-3 text-[11px] text-muted-foreground">Add technician notes for this item.</p>
            <Textarea value={noteText} onChange={(e: any) => setNoteText(e.target.value)} placeholder="Enter notes…" rows={3} autoFocus />
            <div className="mt-3 flex justify-end gap-2">
              {(notes[noteOpen] || "").trim() && (
                <Button variant="outline" size="sm" className="mr-auto text-rose-600" onClick={() => { saveNote(noteOpen, ""); setNoteOpen(null); }}>Clear</Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setNoteOpen(null)}>Cancel</Button>
              <Button size="sm" onClick={() => { saveNote(noteOpen, noteText); setNoteOpen(null); }}>Save Note</Button>
            </div>
          </motion.div>
        </div>
        </ModalPortal>
      )}
    </div>
      </div>
    </div>
    </div>
    </ModalPortal>
  );
}

/* ---------------- Step 6: Photos + Confirmation (merged) ----------------
   Left: device photos (optional). Right: the final verification + Create. The
   two are independent cards in one row so the step fits a single view. */
function PhotosConfirmStep({ data, setData, onSubmit, isEdit, ticketId, isEstimate }: any) {
  // Edit mode shows the ticket's saved photos alongside new ones (max 3 total).
  const { photos: existing } = useTicketPhotos(isEdit ? ticketId : null);
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.15fr_1fr] lg:items-stretch">
      <div className="overflow-hidden rounded-[20px] border-2 border-[#4361EE]/45 bg-[#F7FAFF] p-0 shadow-[0_2px_10px_-2px_rgba(15,23,42,0.06),0_14px_34px_-14px_rgba(67,97,238,0.25)] transition hover:border-[#4361EE]/70">
        <div className="flex items-center gap-3 border-b-2 border-[#4361EE]/20 bg-gradient-to-r from-[#EEF1FD] to-[#F7FAFF] px-5 py-3.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-[#4361EE] to-[#2B3FA8] text-white shadow-md shadow-[#4361EE]/30">
            <ImagePlus className="h-4.5 w-4.5" />
          </span>
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#2B3FA8]">Device Photos</h3>
            <p className="text-[11px] text-muted-foreground">Optional · up to 3 photos, 1 MB each.</p>
          </div>
        </div>
        <div className="p-5">
        <TicketPhotoUploader
          compact
          pending={data.photos}
          onPendingChange={(photos) => setData({ ...data, photos })}
          existing={existing}
          removedIds={data.removedPhotoIds}
          onRemoveExisting={(id) => setData({ ...data, removedPhotoIds: [...data.removedPhotoIds, id] })}
        />
        </div>
      </div>
      <ConfirmationStep onSubmit={onSubmit} isEdit={isEdit} data={data} isEstimate={isEstimate} />
    </div>
  );
}
/* ---------------- Confirmation card (right half of step 7) ---------------- */
function ConfirmationStep({ onSubmit, isEdit, data, isEstimate = false }: { onSubmit: () => void; isEdit: boolean; data: any; isEstimate?: boolean }) {
  const [confirmed, setConfirmed] = useState(false);
  // Estimate mode only swaps the wording — the checklist + submit path are
  // identical, so the normal ticket flow is untouched. `noun` drives every
  // record-type-specific label below.
  const noun = isEstimate ? "Estimate" : "Ticket";
  const nounLower = isEstimate ? "estimate" : "ticket";
  const customerName = `${data.customer.first} ${data.customer.last}`.trim() || "Walk-in Customer";
  const primaryDevice = data.devices[0];
  const hasIssue = !!(primaryDevice?.job?.issue || primaryDevice?.job?.description);
  const hasEstimate = !!(Number(primaryDevice?.job?.estimate) > 0 || data.devices.some((d: any) => d.parts.length > 0));

  return (
    <div className="flex flex-col overflow-hidden rounded-[20px] border-2 border-emerald-500/45 bg-[#F7FAFF] p-0 shadow-[0_2px_10px_-2px_rgba(15,23,42,0.06),0_14px_34px_-14px_rgba(16,185,129,0.25)] transition hover:border-emerald-500/70">
      {/* Header */}
      <div className="mb-4 flex items-center gap-3 border-b-2 border-emerald-500/25 bg-gradient-to-r from-emerald-50 to-[#F7FAFF] px-5 py-3.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-md shadow-emerald-500/30">
          <ShieldCheck className="h-4.5 w-4.5" />
        </span>
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider text-emerald-800">{isEdit ? "Confirm Changes" : `${noun} Confirmation`}</h3>
          <p className="text-[11px] text-muted-foreground">Verify all details before {isEdit ? "saving" : `creating the ${nounLower}`}.</p>
        </div>
      </div>

      {/* Verification Checklist — compact grid */}
      <div className="mx-5 mb-4 grid grid-cols-1 gap-2">
        <ConfirmCheckItem checked={!!customerName && customerName !== "Walk-in Customer"} label="Customer verified" sublabel={customerName} />
        <ConfirmCheckItem checked={!!(primaryDevice?.device?.brand || primaryDevice?.device?.model)} label="Device verified" sublabel={[primaryDevice?.device?.brand, primaryDevice?.device?.model].filter(Boolean).join(" ") || "Not specified"} />
        <ConfirmCheckItem checked={hasIssue} label="Problem confirmed" sublabel={primaryDevice?.job?.issue || primaryDevice?.job?.description || "Not specified"} />
        <ConfirmCheckItem checked={hasEstimate} label="Charges explained" sublabel={hasEstimate ? `₹${primaryDevice?.job?.estimate || data.devices.reduce((s: number, d: any) => s + d.parts.reduce((ps: number, p: any) => ps + (p.total || 0), 0), 0)}` : "No estimate"} />
      </div>

      {/* Confirmation Checkbox + Submit — inline */}
      <div className="mx-5 mb-5 mt-auto flex flex-col gap-3 rounded-xl border-2 border-zinc-300 bg-white px-4 py-3">
        <label className="flex min-w-0 cursor-pointer select-none items-center gap-2.5">
          <Checkbox
            checked={confirmed}
            onChange={setConfirmed}
            aria-label={`I confirm all ${nounLower} details have been verified`}
          />
          <span className="text-[13px] font-medium text-foreground leading-tight">
            I confirm all {nounLower} details have been verified.
          </span>
        </label>
        <Button size="md" onClick={onSubmit} disabled={!confirmed} className="w-full justify-center whitespace-nowrap">
          <ShieldCheck className="h-3.5 w-3.5" /> {isEdit ? "Save Changes" : `Create ${noun}`}
        </Button>
      </div>
    </div>
  );
}

function ConfirmCheckItem({ checked, label, sublabel }: { checked: boolean; label: string; sublabel: string }) {
  return (
    <div className={cn("flex items-center gap-2.5 rounded-lg px-3 py-2.5 transition", checked ? "bg-emerald-50/70 border-2 border-emerald-400" : "bg-amber-50/60 border-2 border-amber-300")}>
      <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full", checked ? "bg-emerald-500 text-white" : "bg-amber-300 text-amber-800")}>
        {checked ? <Check className="h-3 w-3" strokeWidth={3} /> : <Minus className="h-3 w-3" strokeWidth={3} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("text-[12px] font-semibold leading-tight", checked ? "text-emerald-800" : "text-amber-800")}>{label}</p>
        <p className="text-[10px] text-muted-foreground truncate">{sublabel}</p>
      </div>
    </div>
  );
}

