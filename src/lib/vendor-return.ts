/* ──────────────────────────────────────────────────────────────────────────
   Purchase Return (vendor return v2) — pure domain logic.

   A Purchase Return stays ONE `inventory_docs` row (doc_type "vendor_return",
   data.v2 = true). Each physical piece is a line (`line.unit`), non-tracked stock
   is a qty line. Everything here is deterministic and unit-tested; the database
   (migration 0138, `vendor_return_transition`) enforces the same rules.

   LOCKSTEP with SQL: `deriveReturnStatus` ↔ `vr_derive_status()`,
   `RESOLVED_OUTCOMES` ↔ the list in the `complete` action, ACTIVE_STATUSES ↔
   `vr_is_active()`.
   ────────────────────────────────────────────────────────────────────────── */
import type { DocLine, InvDoc, Serial, Tone } from "@/lib/inventory-ops";
import type { InventoryItem } from "@/lib/inventory-data";

/* ── Reasons ─────────────────────────────────────────────────────────────── */
export type PrimaryReason =
  | "excess_stock" | "defective" | "under_warranty" | "wrong_item" | "wrong_model" | "quality_issue" | "damaged" | "other";

export const PRIMARY_REASONS: { value: PrimaryReason; label: string; hint: string; secondary: string[]; retired?: boolean }[] = [
  { value: "excess_stock", label: "Extra / Excess Stock", hint: "Good stock we no longer need", secondary: ["Excess purchase quantity", "Low demand", "Unused stock", "Accidental purchase", "Stock no longer required"] },
  { value: "defective", label: "Defective Item", hint: "Does not work as it should", secondary: ["Not working", "Dead on arrival", "Intermittent functionality", "Failed quality testing", "Performance issue"] },
  { value: "under_warranty", label: "Under Warranty", hint: "Failed inside the vendor warranty", secondary: ["Component failure", "Functional defect", "Warranty replacement", "Warranty repair"] },
  { value: "wrong_item", label: "Wrong Item Supplied", hint: "Not what we ordered", secondary: ["Incorrect product", "Incorrect specifications", "Incorrect brand", "Incorrect quantity"] },
  { value: "wrong_model", label: "Wrong Model / Compatibility Issue", hint: "Does not fit the intended device", secondary: ["Incorrect device model", "Incompatible component", "Incorrect variant"], retired: true },
  { value: "quality_issue", label: "Quality Issue", hint: "Below the quality we expect", secondary: ["Poor build quality", "Fails inspection", "Inconsistent batch quality", "Does not match sample"] },
  { value: "damaged", label: "Damaged Item Received", hint: "Arrived damaged", secondary: ["Physical damage", "Transit damage", "Damaged packaging", "Broken component"] },
  { value: "other", label: "Other", hint: "Anything else (describe it)", secondary: [] },
];
/** Reasons offered when creating a return. Retired ones stay above only so old returns still show their label. */
export const ACTIVE_REASONS = PRIMARY_REASONS.filter((r) => !r.retired);
export const reasonLabel = (v: string): string => PRIMARY_REASONS.find((r) => r.value === v)?.label ?? v;
export const secondaryOptions = (v: string): string[] => PRIMARY_REASONS.find((r) => r.value === v)?.secondary ?? [];
/** Reasons that need an inspection / defect description. */
export const needsDefectDetail = (v: string): boolean => v === "defective" || v === "damaged";
export const isWarrantyReason = (v: string): boolean => v === "under_warranty";

/** Legacy free-text reasons (old vendor returns) mapped onto the new categories. */
const LEGACY: Record<string, PrimaryReason> = {
  "dead on arrival": "defective", "defective": "defective", "wrong item": "wrong_item",
  "excess / not needed": "excess_stock", "damaged in transit": "damaged",
};
export function mapLegacyReason(text: string): PrimaryReason {
  const t = (text || "").trim().toLowerCase();
  if (LEGACY[t]) return LEGACY[t];
  return (PRIMARY_REASONS.find((r) => r.label.toLowerCase() === t)?.value) ?? "other";
}

/* ── Resolution + dispatch ───────────────────────────────────────────────── */
export type Resolution = "replacement" | "credit_note" | "refund" | "repair" | "pending_decision";
export const RESOLUTIONS: { value: Resolution; label: string; hint: string }[] = [
  { value: "replacement", label: "Replacement Stock", hint: "Vendor sends new units" },
  { value: "credit_note", label: "Supplier Credit Note", hint: "Vendor credits our account" },
  { value: "refund", label: "Refund", hint: "Money comes back to us" },
  { value: "repair", label: "Repair and Return", hint: "Vendor repairs and returns the same unit" },
  { value: "pending_decision", label: "Pending Vendor Decision", hint: "Vendor decides after inspection" },
];
export const resolutionLabel = (v: string): string => RESOLUTIONS.find((r) => r.value === v)?.label ?? (v || "—");
export const SETTLEMENT_RESOLUTIONS: Exclude<Resolution, "pending_decision">[] = ["credit_note", "refund", "replacement"];

export const DISPATCH_METHODS = [
  { value: "vendor_pickup", label: "Vendor pickup" }, { value: "company_delivery", label: "Company delivery" },
  { value: "courier", label: "Courier" }, { value: "hand_delivery", label: "Hand delivery" }, { value: "other", label: "Other" },
] as const;
export const dispatchMethodLabel = (v: string): string => DISPATCH_METHODS.find((m) => m.value === v)?.label ?? (v || "—");

/* ── Statuses ────────────────────────────────────────────────────────────── */
export type VrStatus =
  | "draft" | "pending_approval" | "approval_rejected" | "return_pending" | "sent" | "vendor_received"
  | "partially_accepted" | "vendor_rejected" | "settlement_pending" | "completed" | "cancelled";
/** Statuses where the return is live (mirror of vr_is_active()). */
export const ACTIVE_STATUSES = ["pending_approval", "return_pending", "sent", "vendor_received", "partially_accepted", "vendor_rejected", "settlement_pending"];
export const isActiveReturn = (status: string): boolean => ACTIVE_STATUSES.includes(status);
export const isV2 = (d: Pick<InvDoc, "data">): boolean => d.data?.v2 === true;

/* ── Line outcomes (per physical item) ───────────────────────────────────── */
export type LineOutcome =
  | "pending_inspection" | "accepted" | "rejected" | "credit_note_pending" | "credit_note_received" | "refund_pending" | "refund_received"
  | "replacement_pending" | "replacement_received" | "repair_pending" | "repaired_received" | "rejected_received";
export const OUTCOME_META: Record<string, { label: string; tone: Tone }> = {
  pending_inspection: { label: "Pending vendor inspection", tone: "warning" },
  accepted: { label: "Accepted", tone: "info" },
  rejected: { label: "Rejected · to be received back", tone: "danger" },
  credit_note_pending: { label: "Credit note pending", tone: "warning" },
  credit_note_received: { label: "Credit note received", tone: "success" },
  refund_pending: { label: "Refund pending", tone: "warning" },
  refund_received: { label: "Refund received", tone: "success" },
  replacement_pending: { label: "Replacement pending", tone: "warning" },
  replacement_received: { label: "Replacement received", tone: "success" },
  repair_pending: { label: "Repair pending", tone: "warning" },
  repaired_received: { label: "Repaired item received", tone: "success" },
  rejected_received: { label: "Rejected item received back", tone: "neutral" },
};
export const RESOLVED_OUTCOMES = ["replacement_received", "refund_received", "credit_note_received", "repaired_received", "rejected_received"];
const SETTLEABLE = ["accepted", "credit_note_pending", "refund_pending", "replacement_pending", "repair_pending"];
const ACCEPTED_SIDE = [...SETTLEABLE, "replacement_received", "refund_received", "credit_note_received", "repaired_received"];

/** Overall status from item outcomes, once the vendor has the goods (mirror of vr_derive_status()). */
export function deriveReturnStatus(lines: Pick<DocLine, "outcome">[]): VrStatus {
  if (lines.length === 0) return "sent";
  const o = lines.map((l) => l.outcome ?? "");
  if (o.some((x) => x === "" || x === "pending_inspection")) return "vendor_received";
  const rejected = o.some((x) => x === "rejected");
  if (rejected && o.some((x) => ACCEPTED_SIDE.includes(x))) return "partially_accepted";
  if (rejected) return "vendor_rejected";
  return "settlement_pending";
}
export const canCompleteReturn = (lines: Pick<DocLine, "outcome">[]): boolean =>
  lines.length > 0 && lines.every((l) => RESOLVED_OUTCOMES.includes(l.outcome ?? ""));

/* ── Workflow actions ────────────────────────────────────────────────────── */
export type VrAction = "submit" | "approve" | "reject" | "reopen" | "cancel" | "dispatch" | "acknowledge" | "settle" | "receive_back" | "record_replacement" | "complete";
export type VrKey = "create" | "approve" | "dispatch" | "settle" | "cancel";
/** Which permission each action needs (mirror of v_key in vendor_return_transition()). */
export const ACTION_KEY: Record<VrAction, VrKey> = {
  submit: "create", reopen: "create", approve: "approve", reject: "approve", cancel: "cancel",
  dispatch: "dispatch", acknowledge: "dispatch", settle: "settle", receive_back: "settle", record_replacement: "settle", complete: "settle",
};
export type AvailableAction = { action: VrAction; label: string; tone: "primary" | "danger" | "outline"; needsNote?: boolean };
const POST_DISPATCH = ["sent", "vendor_received", "partially_accepted", "vendor_rejected", "settlement_pending"];

/** Actions that make sense for this return right now (permission is applied by the caller). */
export function availableActions(doc: Pick<InvDoc, "status" | "lines">): AvailableAction[] {
  const s = doc.status;
  const has = (list: string[]) => doc.lines.some((l) => list.includes(l.outcome ?? ""));
  const out: AvailableAction[] = [];
  if (s === "draft") out.push({ action: "submit", label: "Submit for approval", tone: "primary" }, { action: "cancel", label: "Cancel return", tone: "danger" });
  else if (s === "pending_approval") out.push({ action: "approve", label: "Approve", tone: "primary" }, { action: "reject", label: "Reject", tone: "danger", needsNote: true }, { action: "cancel", label: "Cancel return", tone: "danger" });
  else if (s === "approval_rejected") out.push({ action: "reopen", label: "Reopen as draft", tone: "outline" });
  else if (s === "return_pending") out.push({ action: "dispatch", label: "Mark as dispatched", tone: "primary" }, { action: "cancel", label: "Cancel return", tone: "danger", needsNote: true });
  else if (POST_DISPATCH.includes(s)) {
    if (s === "sent" || has(["", "pending_inspection"])) out.push({ action: "acknowledge", label: "Record vendor acknowledgement", tone: "primary" });
    if (has(SETTLEABLE)) out.push({ action: "settle", label: "Record settlement", tone: "primary" });
    if (has(["replacement_pending"])) out.push({ action: "record_replacement", label: "Receive replacement", tone: "outline" });
    if (has(["rejected", "repair_pending"])) out.push({ action: "receive_back", label: "Receive items back", tone: "outline" });
    if (s !== "sent" && canCompleteReturn(doc.lines)) out.push({ action: "complete", label: "Complete return", tone: "primary" });
  }
  return out;
}

/* ── Money ───────────────────────────────────────────────────────────────── */
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const lineQty = (l: DocLine): number => (l.unit ? 1 : Math.max(0, l.qty || 0));
/** Original purchase value of a line (cost recorded when the stock was received, never today's price). */
export const lineValue = (l: DocLine): number => r2(lineQty(l) * (l.unitCost ?? 0));
export const lineTax = (l: DocLine): number => r2(lineValue(l) * ((l.taxPct ?? 0) / 100));

export type ReturnTotals = { skus: number; items: number; qty: number; value: number; tax: number; total: number; settled: number; unknownCost: number };
export function returnTotals(lines: DocLine[]): ReturnTotals {
  const skus = new Set(lines.map((l) => l.itemId)).size;
  const value = r2(lines.reduce((n, l) => n + lineValue(l), 0));
  const tax = r2(lines.reduce((n, l) => n + lineTax(l), 0));
  const settled = r2(lines.reduce((n, l) => n + (l.settlement?.received ? l.settlement.amount ?? 0 : 0), 0));
  return {
    skus, items: lines.length, qty: lines.reduce((n, l) => n + lineQty(l), 0), value, tax, total: r2(value + tax), settled,
    unknownCost: lines.filter((l) => l.unitCost === undefined || l.unitCost === null).length,
  };
}

/* ── Draft (wizard state) ────────────────────────────────────────────────── */
export type ReturnDraft = {
  vendorId: string; vendorName: string;
  purchaseRefs: string[];
  primaryReason: PrimaryReason | ""; secondaryReason: string; description: string;
  defectDescription: string; inspectionRemarks: string; warrantyEligibility: "" | "yes" | "no" | "unknown"; inspectionStatus: "" | "pending" | "inspected" | "not_required";
  attachments: string[];
  lines: DocLine[];
  resolution: Resolution | "";
  dispatchMethod: string; expectedDispatchDate: string; rmaNumber: string; courierName: string; trackingNumber: string; deliveryAddress: string; remarks: string;
};
export const emptyDraft = (): ReturnDraft => ({
  vendorId: "", vendorName: "", purchaseRefs: [], primaryReason: "", secondaryReason: "", description: "",
  defectDescription: "", inspectionRemarks: "", warrantyEligibility: "", inspectionStatus: "", attachments: [], lines: [],
  resolution: "", dispatchMethod: "", expectedDispatchDate: "", rmaNumber: "", courierName: "", trackingNumber: "", deliveryAddress: "", remarks: "",
});

export const STEPS = ["Vendor", "Reason", "Items", "Dispatch", "Review"] as const;
export type StepErrors = Record<string, string>;

export function validateStep(step: number, d: ReturnDraft): StepErrors {
  const e: StepErrors = {};
  if (step === 0) {
    if (!d.vendorName.trim()) e.vendor = "Select the vendor you are returning stock to.";
  } else if (step === 1) {
    if (!d.primaryReason) e.primaryReason = "Choose why the stock is being returned.";
    else {
      if (secondaryOptions(d.primaryReason).length > 0 && !d.secondaryReason) e.secondaryReason = "Choose the specific reason.";
      if (d.primaryReason === "other" && !d.description.trim()) e.description = "Describe the reason for this return.";
      if (needsDefectDetail(d.primaryReason) && !d.defectDescription.trim()) e.defectDescription = "Describe the defect or damage.";
      if (isWarrantyReason(d.primaryReason) && !d.warrantyEligibility) e.warrantyEligibility = "Say whether the item is still under warranty.";
    }
  } else if (step === 2) {
    if (d.lines.length === 0) e.lines = "Add at least one item to the return.";
    const keys = d.lines.map((l) => l.unit?.unitId).filter(Boolean);
    if (new Set(keys).size !== keys.length) e.lines = "The same Item ID is selected twice.";
    if (d.lines.some((l) => !l.unit && !(l.qty > 0))) e.lines = "Every quantity line needs a quantity above zero.";
  } else if (step === 3) {
    if (!d.resolution) e.resolution = "Choose what you want from the vendor.";
    if (!d.dispatchMethod) e.dispatchMethod = "Choose how the goods will reach the vendor.";
  }
  return e;
}
/** First step that still has an error (so "Create" can send the user back to it). */
export function firstInvalidStep(d: ReturnDraft): number {
  for (let i = 0; i < 4; i++) if (Object.keys(validateStep(i, d)).length) return i;
  return -1;
}

/** The stored reason line for one item: the item's own reason, else the return's default. */
export const defaultLineReason = (d: Pick<ReturnDraft, "primaryReason" | "secondaryReason">): string =>
  [d.primaryReason ? reasonLabel(d.primaryReason) : "", d.secondaryReason].filter(Boolean).join(" · ");

export function newLineKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
}

/** Header fields stored in doc.data. */
export function draftToData(d: ReturnDraft, extra: { requestKey: string; storeName: string }): Record<string, string | number | boolean | null | object> {
  const t = returnTotals(d.lines);
  return {
    v2: true, vendorId: d.vendorId, purchaseRefs: d.purchaseRefs, primaryReason: d.primaryReason, secondaryReason: d.secondaryReason,
    description: d.description, defectDescription: d.defectDescription, inspectionRemarks: d.inspectionRemarks,
    warrantyEligibility: d.warrantyEligibility, inspectionStatus: d.inspectionStatus, attachments: d.attachments,
    resolution: d.resolution, dispatchMethod: d.dispatchMethod, expectedDispatchDate: d.expectedDispatchDate, rmaNumber: d.rmaNumber,
    courierName: d.courierName, trackingNumber: d.trackingNumber, deliveryAddress: d.deliveryAddress, remarks: d.remarks,
    storeName: extra.storeName, requestKey: extra.requestKey,
    estimatedValue: t.value, estimatedTax: t.tax, estimatedTotal: t.total,
  };
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
export function docToDraft(doc: InvDoc): ReturnDraft {
  const x = doc.data;
  return {
    vendorId: str(x.vendorId), vendorName: doc.party, purchaseRefs: Array.isArray(x.purchaseRefs) ? (x.purchaseRefs as string[]) : [],
    primaryReason: str(x.primaryReason) as PrimaryReason | "", secondaryReason: str(x.secondaryReason), description: str(x.description),
    defectDescription: str(x.defectDescription), inspectionRemarks: str(x.inspectionRemarks),
    warrantyEligibility: str(x.warrantyEligibility) as ReturnDraft["warrantyEligibility"], inspectionStatus: str(x.inspectionStatus) as ReturnDraft["inspectionStatus"],
    attachments: Array.isArray(x.attachments) ? (x.attachments as string[]) : [], lines: doc.lines,
    resolution: str(x.resolution) as Resolution | "", dispatchMethod: str(x.dispatchMethod), expectedDispatchDate: str(x.expectedDispatchDate),
    rmaNumber: str(x.rmaNumber), courierName: str(x.courierName), trackingNumber: str(x.trackingNumber), deliveryAddress: str(x.deliveryAddress), remarks: str(x.remarks),
  };
}

/* ── Eligibility ─────────────────────────────────────────────────────────── */
export type PurchaseInfo = { ref: string; poRef: string; date: string; cost?: number; taxPct: number };
export type UnitCandidate = {
  serial: Serial; item: InventoryItem; purchase: PurchaseInfo; warranty: string;
  eligible: boolean; reason?: string; warning?: string;
};
export type BatchCandidate = { item: InventoryItem; purchase: PurchaseInfo; maxQty: number; eligible: boolean; reason?: string };
export type EligibilityCtx = {
  vendorName: string; items: InventoryItem[]; serials: Serial[]; docs: InvDoc[]; excludeDocId?: string;
  /** Supplier links (item ↔ vendor). Used when stock has no receiving document (opening stock, imports). */
  suppliers?: { itemId: string; vendorName: string; unitCost?: number }[];
  /** Also offer items with NO supplier on record anywhere (normal inventory never linked to a vendor). Never offers another vendor's items. */
  includeUnlinked?: boolean;
};
/** True when nothing ties the item to any vendor (no supplier link, no vendor label, never received from a vendor). */
export function itemHasNoVendor(ctx: Pick<EligibilityCtx, "suppliers" | "docs">, item: InventoryItem): boolean {
  if ((item.vendor ?? "").trim()) return false;
  if ((ctx.suppliers ?? []).some((x) => x.itemId === item.id)) return false;
  return !ctx.docs.some((d) => d.type === "grn" && d.status === "posted" && d.lines.some((l) => l.itemId === item.id));
}
/** Is this item linked to the vendor as a supplier (supplier list or the item's own vendor label)? */
export function supplierLinked(ctx: Pick<EligibilityCtx, "vendorName" | "suppliers">, item: InventoryItem): { linked: boolean; cost?: number } {
  const v = ctx.vendorName.trim().toLowerCase();
  const s = (ctx.suppliers ?? []).find((x) => x.itemId === item.id && x.vendorName.trim().toLowerCase() === v);
  if (s) return { linked: true, cost: s.unitCost };
  return { linked: (item.vendor ?? "").trim().toLowerCase() === v, cost: undefined };
}

const norm = (s: string) => s.trim().toLowerCase();
const itemTax = (i: InventoryItem) => i.costTax ?? i.tax ?? 0;

/** Original purchase of a unit: its receiving document (GRN / Direct Purchase) and the cost on that line. */
export function purchaseInfoFor(receivedDoc: string, item: InventoryItem, docs: InvDoc[]): PurchaseInfo {
  const grn = receivedDoc ? docs.find((d) => d.id === receivedDoc && d.type === "grn") : undefined;
  const line = grn?.lines.find((l) => l.itemId === item.id);
  return {
    ref: grn?.id ?? receivedDoc ?? "", poRef: grn?.ref ?? "", date: grn?.createdAt ?? "",
    cost: line?.unitCost, taxPct: line?.taxPct ?? itemTax(item),
  };
}

export function warrantyLabel(item: InventoryItem, purchaseDate: string, now = Date.now()): string {
  const m = item.warrantyMonths ?? 0;
  if (!m) return "No warranty recorded";
  const start = new Date(purchaseDate);
  if (Number.isNaN(start.getTime())) return `${m} months`;
  const end = new Date(start); end.setMonth(end.getMonth() + m);
  return end.getTime() < now ? `Expired ${end.toLocaleDateString("en-IN", { month: "short", year: "numeric" })}` : `In warranty till ${end.toLocaleDateString("en-IN", { month: "short", year: "numeric" })}`;
}

const NOT_ELIGIBLE: Record<string, string> = {
  installed: "Already used on a ticket", sold: "Already sold", returned: "Already returned", rma: "Already with the vendor",
  return_reserved: "Part of an active purchase return", scrapped: "Scrapped", removed: "Stock was removed without a sale",
};

/** Every Unit ID that came from this vendor, with an eligibility verdict and a reason when it is not eligible. */
export function unitCandidates(ctx: EligibilityCtx): UnitCandidate[] {
  const v = norm(ctx.vendorName);
  if (!v) return [];
  const items = new Map(ctx.items.map((i) => [i.id, i]));
  // Units already placed on another return that has not finished.
  const claimed = new Map<string, { doc: string; status: string }>();
  for (const d of ctx.docs) {
    if (d.type !== "vendor_return" || !isV2(d) || d.id === ctx.excludeDocId) continue;
    if (!isActiveReturn(d.status) && d.status !== "draft") continue;
    for (const l of d.lines) if (l.unit) claimed.set(l.unit.unitId, { doc: d.id, status: d.status });
  }
  const out: UnitCandidate[] = [];
  for (const s of ctx.serials) {
    const item = items.get(s.itemId);
    if (!item) continue;                                             // outside the user's store scope
    const purchase = purchaseInfoFor(s.receivedDoc, item, ctx.docs);
    const grn = s.receivedDoc ? ctx.docs.find((d) => d.id === s.receivedDoc) : undefined;
    // Unit says who supplied it, else its receiving document does, else (no record at all) the item's supplier link.
    const fromVendor = norm(s.vendor) === v || (!!grn && norm(grn.party) === v) || (!norm(s.vendor) && !grn && (supplierLinked(ctx, item).linked || (!!ctx.includeUnlinked && itemHasNoVendor(ctx, item))));
    if (!fromVendor) continue;
    let eligible = true; let reason: string | undefined; let warning: string | undefined;
    const claim = claimed.get(s.id);
    if (s.status !== "in_stock") { eligible = false; reason = NOT_ELIGIBLE[s.status] ?? `Status: ${s.status}`; }
    else if (claim && claim.status !== "draft") { eligible = false; reason = `Part of ${claim.doc} (${claim.status.replace(/_/g, " ")})`; }
    else if (claim) warning = `Also on draft ${claim.doc}`;
    out.push({ serial: s, item, purchase, warranty: warrantyLabel(item, purchase.date), eligible, reason, warning });
  }
  return out.sort((a, b) => (a.serial.unitCode ?? "").localeCompare(b.serial.unitCode ?? ""));
}

/** Quantity-based stock bought from this vendor, per receiving document. */
export function batchCandidates(ctx: EligibilityCtx, availableOf: (i: InventoryItem) => number): BatchCandidate[] {
  const v = norm(ctx.vendorName);
  if (!v) return [];
  const items = new Map(ctx.items.map((i) => [i.id, i]));
  // An item that has registered Unit IDs is returned by exact Item ID, never by a typed quantity.
  const hasUnits = new Set(ctx.serials.map((x) => x.itemId));
  const out: BatchCandidate[] = [];
  const used = (itemId: string, ref: string) => ctx.docs
    .filter((d) => d.type === "vendor_return" && isV2(d) && d.id !== ctx.excludeDocId && (isActiveReturn(d.status) || d.status === "draft" || d.status === "completed"))
    .flatMap((d) => d.lines).filter((l) => !l.unit && l.itemId === itemId && l.purchaseRef === ref)
    .reduce((n, l) => n + (l.qty || 0), 0);
  for (const g of ctx.docs) {
    if (g.type !== "grn" || g.status !== "posted" || norm(g.party) !== v) continue;
    for (const l of g.lines) {
      const item = items.get(l.itemId);
      if (!item || item.trackUnits || hasUnits.has(item.id) || item.trackStock === false) continue;
      const received = Math.max(0, l.qty || 0) - used(item.id, g.id);
      const maxQty = Math.max(0, Math.min(received, availableOf(item)));
      out.push({
        item, purchase: { ref: g.id, poRef: g.ref, date: g.createdAt, cost: l.unitCost, taxPct: l.taxPct ?? itemTax(item) }, maxQty,
        eligible: maxQty > 0, reason: maxQty > 0 ? undefined : received <= 0 ? "Already returned in full" : "No sellable stock left",
      });
    }
  }
  // Stock with no receiving document (opening stock / imports): offer it through the supplier link so it is never stuck.
  const covered = new Set(out.map((b) => b.item.id));
  for (const item of ctx.items) {
    if (covered.has(item.id) || item.trackUnits || hasUnits.has(item.id) || item.trackStock === false) continue;
    const link = supplierLinked(ctx, item);
    if (!link.linked && !(ctx.includeUnlinked && itemHasNoVendor(ctx, item))) continue;
    const taken = used(item.id, "");
    const maxQty = Math.max(0, availableOf(item) - taken);
    out.push({
      item, purchase: { ref: "", poRef: "", date: "", cost: link.cost ?? item.costPrice, taxPct: itemTax(item) }, maxQty,
      eligible: maxQty > 0, reason: maxQty > 0 ? undefined : "No sellable stock left",
    });
  }
  return out;
}

/** Purchase documents (GRN / Direct Purchase / PO) of one vendor, for the optional reference filter. */
export function purchaseRefsFor(vendorName: string, docs: InvDoc[]): { id: string; type: "grn" | "purchase_order"; label: string; date: string }[] {
  const v = norm(vendorName);
  if (!v) return [];
  return docs
    .filter((d) => (d.type === "grn" || d.type === "purchase_order") && norm(d.party) === v && d.status !== "cancelled" && d.status !== "draft")
    .map((d) => ({ id: d.id, type: d.type as "grn" | "purchase_order", date: d.createdAt, label: d.type === "purchase_order" ? "Purchase Order" : d.ref ? "GRN" : "Direct Purchase" }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Does this candidate belong to the chosen purchase references (none chosen = all)? */
export const matchesPurchaseRefs = (p: PurchaseInfo, refs: string[]): boolean => refs.length === 0 || refs.includes(p.ref) || (!!p.poRef && refs.includes(p.poRef));

/** Build the cart line for a unit (cost from the ORIGINAL purchase, never today's price). */
export function unitToLine(c: UnitCandidate, reason: string): DocLine {
  return {
    key: newLineKey(), itemId: c.item.id, name: c.item.name, qty: 1, unitCost: c.purchase.cost, taxPct: c.purchase.taxPct, reason,
    unit: {
      unitId: c.serial.id, unitCode: c.serial.unitCode ?? c.serial.id, serial: c.serial.serial || undefined, purchaseRef: c.purchase.ref,
      poRef: c.purchase.poRef || undefined, purchaseDate: c.purchase.date || undefined, condition: c.serial.condition || c.item.condition,
      warranty: c.warranty, store: c.serial.location || c.item.store,
    },
  };
}
export function batchToLine(b: BatchCandidate, qty: number, reason: string): DocLine {
  return { key: newLineKey(), itemId: b.item.id, name: b.item.name, qty, unitCost: b.purchase.cost, taxPct: b.purchase.taxPct, reason, purchaseRef: b.purchase.ref };
}

/** Purchase reference of any line (unit lines carry it on `unit`, quantity lines on `purchaseRef`). */
export const linePurchaseRef = (l: DocLine): string => l.unit?.purchaseRef ?? l.purchaseRef ?? "";

/** Stores touched by a return, for the list column. */
export function returnStores(lines: DocLine[], itemStore: (id: string) => string): string[] {
  return [...new Set(lines.map((l) => l.unit?.store || itemStore(l.itemId)).filter(Boolean))];
}

/* ── Return ID tick (Ticket / Lead-table style) ───────────────────────────────
   Derived from status + item outcomes, never stored. Draft and every in-progress
   step show NO tick. Final results: replacement = blue, credit note / refund = green,
   partly settled or partly accepted = orange, vendor rejected = red cross. */
export type ReturnTickTone = "blue" | "green" | "orange" | "red" | "pending";
export function returnTick(doc: Pick<InvDoc, "status" | "lines">): { tone: ReturnTickTone; label: string } | null {
  const s = doc.status;
  if (s === "credited") return { tone: "green", label: "Credit note received" };
  if (s === "replaced") return { tone: "blue", label: "Replacement received" };
  if (s === "vendor_rejected") return { tone: "red", label: "Rejected by the vendor" };
  if (s === "partially_accepted") return { tone: "orange", label: "Partly accepted by the vendor" };
  if (s === "draft" || s === "cancelled" || s === "approval_rejected") return null;
  const o = doc.lines.map((l) => l.outcome ?? "");
  if (!o.length) return s === "pending_approval" || s === "return_pending" ? { tone: "pending", label: "In progress, waiting for the next step" } : null;
  const done = o.filter((x) => RESOLVED_OUTCOMES.includes(x));
  if (!done.length) return s === "pending_approval" || s === "return_pending" || s === "sent" || s === "vendor_received" || s === "settlement_pending"
    ? { tone: "pending", label: "In progress, waiting for the next step" } : null;
  if (done.length < o.length) return { tone: "orange", label: "Partly settled, some items are still open" };
  if (o.every((x) => x === "rejected_received")) return { tone: "red", label: "Rejected, items received back" };
  if (o.some((x) => x === "rejected_received")) return { tone: "orange", label: "Partly accepted, rejected items received back" };
  if (o.every((x) => x === "replacement_received" || x === "repaired_received")) return { tone: "blue", label: "Replacement received" };
  return { tone: "green", label: o.every((x) => x === "refund_received") ? "Refund received" : "Credit note / refund received" };
}
