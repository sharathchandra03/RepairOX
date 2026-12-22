"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Purchase Return — five-step creation wizard.
   Vendor → Reason → Items (exact Unit IDs) → Return & dispatch → Review.
   Persists through the existing inventory_docs workflow (doc_type "vendor_return", data.v2),
   so the list, detail page, dispatch queue and RLS keep working. Drafts move no stock;
   approval / dispatch / settlement are server-side (vendor_return_transition, migration 0138).
   Rules + validation live in lib/vendor-return.ts (unit-tested).
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InventoryFinishScreen } from "../finish-screen";
import {
  AlertTriangle, MapPin, Boxes, Building2, Bug, PackageX, ShieldCheck, Shuffle, Sparkles, StickyNote, HelpCircle, Check, CheckCircle2, ChevronDown, ChevronRight, ClipboardList, Package, Pencil, Phone, Plus, Search, Send, Trash2, Truck, Undo2, RefreshCw, ReceiptText, IndianRupee, Printer,
} from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { NoPermission } from "@/components/common/no-permission";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { PurchaseRefPicker } from "@/components/inventory/vendor-return/purchase-ref-picker";
import { GstinBadge, InfoTile } from "@/components/inventory/supplier-summary";
import { useInventoryScope } from "@/components/inventory/inv-ui";
import { EvidencePicker } from "@/components/inventory/loss-damage/ld-ui";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useVendorReturn } from "@/lib/use-vendor-return";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { availableStock } from "@/lib/inventory-analytics";
import { DOC_META, type InvDoc, type Vendor } from "@/lib/inventory-ops";
import {
  ACTIVE_REASONS, PRIMARY_REASONS, RESOLUTIONS, DISPATCH_METHODS, STEPS, batchCandidates, batchToLine, defaultLineReason, dispatchMethodLabel, docToDraft, draftToData,
  emptyDraft, firstInvalidStep, isWarrantyReason, linePurchaseRef, matchesPurchaseRefs, needsDefectDetail, purchaseRefsFor, reasonLabel, resolutionLabel,
  returnStores, returnTotals, secondaryOptions, unitCandidates, unitToLine, validateStep, isV2, type BatchCandidate, type Resolution,
  type ReturnDraft, type StepErrors, type UnitCandidate,
} from "@/lib/vendor-return";
import { cn, formatINR } from "@/lib/utils";

const card = "rounded-2xl border-[1.5px] border-border bg-card p-5 shadow-[0_1px_2px_rgba(20,30,80,0.04),0_10px_30px_-18px_rgba(20,30,80,0.22)]";
const TH = "px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]";
const fmtDate = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
};
const err = (m?: string) => (m ? <p role="alert" className="mt-1 text-[12px] font-medium text-rose-600">{m}</p> : null);
const newRequestKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()));

type Done = { id: string; vendor: string; items: number; value: number; status: string };

export function ReturnWizard({ editId }: { editId?: string }) {
  const router = useRouter();
  const { can } = usePermissions();
  const ops = useInventoryOps();
  const { run } = useVendorReturn();
  const { stockItems } = useInventoryScope();

  const canCreate = allow(can, CAP.vendorReturn.create);
  const canApprove = allow(can, CAP.vendorReturn.approve);

  const [draft, setDraft] = useState<ReturnDraft>(emptyDraft);
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [errors, setErrors] = useState<StepErrors>({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [pendingVendor, setPendingVendor] = useState<Vendor | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [loaded, setLoaded] = useState(!editId);
  const docId = useRef<string>("");
  const requestKey = useRef<string>(newRequestKey());
  const submitting = useRef(false);

  const patch = (p: Partial<ReturnDraft>) => { setDraft((d) => ({ ...d, ...p })); setDirty(true); };

  /* Edit an existing draft. */
  useEffect(() => {
    if (!editId || loaded || !ops.ready) return;
    const doc = ops.getDoc(editId);
    if (doc && isV2(doc) && doc.status === "draft") {
      setDraft(docToDraft(doc)); docId.current = doc.id; requestKey.current = String(doc.data.requestKey ?? requestKey.current);
      setReached(3);
    } else toast.error("Only a draft purchase return can be edited.");
    setLoaded(true);
  }, [editId, loaded, ops]);

  /* Warn before abandoning unsaved work. */
  useEffect(() => {
    if (!dirty || done) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty, done]);

  const totals = useMemo(() => returnTotals(draft.lines), [draft.lines]);
  const vendor = ops.vendors.find((v) => v.id === draft.vendorId || v.name === draft.vendorName);

  /* ── navigation ── */
  function go(n: number) {
    if (n > reached) return;
    setErrors({}); setStep(n);
  }
  function next() {
    const e = validateStep(step, draft);
    setErrors(e);
    if (Object.keys(e).length) { toast.error("Please fix the highlighted fields."); return; }
    const n = Math.min(step + 1, 3);
    setStep(n); setReached((r) => Math.max(r, n));
    if (n === 3 && !draft.deliveryAddress && vendor?.address) patch({ deliveryAddress: vendor.address });
  }

  /* ── vendor ── */
  function chooseVendor(v: Vendor) {
    if (v.name === draft.vendorName) return;
    if (draft.lines.length > 0) { setPendingVendor(v); return; }
    applyVendor(v);
  }
  function applyVendor(v: Vendor) {
    patch({ vendorId: v.id, vendorName: v.name, purchaseRefs: [], lines: [], deliveryAddress: "" });
    setPendingVendor(null);
  }

  /* ── persistence ── */
  function buildDoc(status: string): InvDoc {
    if (!docId.current) {
      let id = ops.nextDocId("vendor_return");
      const taken = ops.getDoc(id);
      if (taken && taken.data.requestKey !== requestKey.current) id = ops.nextDocId("vendor_return");
      docId.current = id;
    }
    const stores = returnStores(draft.lines, (id) => stockItems.find((i) => i.id === id)?.store ?? "");
    const prev = ops.getDoc(docId.current);
    return {
      id: docId.current, type: "vendor_return", status, party: draft.vendorName,
      ref: draft.purchaseRefs.length === 1 ? draft.purchaseRefs[0] : "",
      lines: draft.lines, data: draftToData(draft, { requestKey: requestKey.current, storeName: stores.join(", ") }),
      createdBy: prev?.createdBy ?? "", createdAt: prev?.createdAt ?? "", updatedAt: "",
    };
  }
  async function persist(): Promise<InvDoc | null> {
    const bad = firstInvalidStep(draft);
    if (bad >= 0) { setStep(bad); setReached((r) => Math.max(r, bad)); setErrors(validateStep(bad, draft)); toast.error("Complete the highlighted step first."); return null; }
    const doc = buildDoc("draft");
    return (await ops.saveDoc(doc)) ? doc : null;
  }
  async function saveDraft() {
    if (submitting.current) return;
    submitting.current = true; setBusy(true);
    try {
      // A draft only needs a vendor; reason/items can follow.
      if (!draft.vendorName) { setStep(0); setErrors(validateStep(0, draft)); toast.error("Select a vendor first."); return; }
      const doc = buildDoc("draft");
      if (await ops.saveDoc(doc)) { setDirty(false); toast.success(`${doc.id} saved as draft`); router.push("/inventory/vendor-returns"); }
    } finally { submitting.current = false; setBusy(false); }
  }
  async function submit(approveToo: boolean) {
    if (submitting.current) return;           // double click / retry guard
    submitting.current = true; setBusy(true);
    try {
      const doc = await persist();
      if (!doc) return;
      let out = await run(doc.id, "submit");
      if (!out) { setDirty(false); toast.error(`${doc.id} was saved as a draft but could not be submitted.`); return; }
      if (approveToo) out = (await run(doc.id, "approve")) ?? out;
      setDirty(false);
      setDone({ id: out.id, vendor: out.party, items: out.lines.length, value: totals.total, status: out.status });
    } finally { submitting.current = false; setBusy(false); }
  }

  function reset() {
    setDraft(emptyDraft()); setStep(0); setReached(0); setErrors({}); setDone(null); setDirty(false);
    docId.current = ""; requestKey.current = newRequestKey();
  }

  if (!canCreate) return <NoPermission title="You can't create purchase returns" subtitle="Ask an administrator for the Purchase Returns → Create permission." />;
  if (!loaded) return <p className="py-16 text-center text-muted-foreground">Loading…</p>;

  if (done) {
    const st = DOC_META.vendor_return.statuses[done.status]?.label ?? done.status;
    const doneVendor = ops.vendors.find((v) => v.name === done.vendor);
    return (
      <InventoryFinishScreen
        title="Purchase return created"
        subtitle={done.status === "pending_approval" ? "It is waiting for approval. No stock has moved yet." : "Items are reserved for the vendor. Stock leaves when you mark it dispatched."}
        statusLabel={st}
        stats={[{ label: "Reference", value: done.id, tone: "blue" }, { label: "Vendor", value: done.vendor, tone: "violet" }, { label: "Items", value: done.items, tone: "indigo" }]}
        value={{ label: "Estimated return value (incl. GST)", amount: formatINR(done.value), icon: <IndianRupee className="h-5 w-5" /> }}
        actions={[
          { label: "View purchase return", sub: "Open the full record", Icon: Package, primary: true, onClick: () => router.push(`/inventory/docs/${done.id}`) },
          { label: "View all returns", sub: "Back to the table", Icon: ClipboardList, role: "list", onClick: () => router.push("/inventory/vendor-returns") },
          { label: "Create another", sub: "Start a new return", Icon: Plus, role: "new", onClick: reset },
        ]}
        share={{ printUrl: `/print/inventory/${encodeURIComponent(done.id)}`, subject: `Purchase return ${done.id}`, phone: doneVendor?.phone, email: doneVendor?.email || doneVendor?.contactEmail,
          message: `Purchase return ${done.id}\nVendor: ${done.vendor}\nItems: ${done.items} · Value ${formatINR(done.value)} (incl. GST)` }}
      />
    );
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackPill href="/inventory/vendor-returns" label="Back to Purchase Returns" onClick={dirty ? () => setLeaveOpen(true) : undefined} />
        <div className="text-right">
          <h1 className="font-display text-xl font-extrabold tracking-tight">{editId ? `Edit ${editId}` : "New Purchase Return"}</h1>
          <p className="text-[12px] text-muted-foreground">Return stock to a vendor, item by item.</p>
        </div>
      </div>

      {/* Stepper (stays pinned under the topbar while the page scrolls) */}
      <div className="sticky top-[64px] z-20 -mx-2 bg-background px-2 pb-1 pt-1">
      <ol className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-border bg-card p-2 shadow-sm" aria-label="Progress">
        {STEPS.map((label, i) => {
          const complete = i < step || (i <= reached && i !== step && Object.keys(validateStep(i, draft)).length === 0 && i < 3);
          const current = i === step;
          return (
            <li key={label} className="flex min-w-0 flex-1 items-center">
              <button type="button" onClick={() => go(i)} disabled={i > reached} aria-current={current ? "step" : undefined}
                className={cn("flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3 py-2 text-left transition", current ? "bg-[#EEF1FD]" : "hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent")}>
                <span className="relative grid h-7 w-7 shrink-0 place-items-center">
                  {current && <span aria-hidden="true" className="rox-step-breathe-halo" />}
                  <span className={cn("relative z-10 grid h-7 w-7 place-items-center rounded-full text-[12px] font-bold", current ? "bg-[#4361EE] text-white" : complete ? "bg-emerald-500 text-white" : "bg-muted text-muted-foreground")}>
                    {complete && !current ? <Check className="h-4 w-4" /> : i + 1}
                  </span>
                </span>
                <span className="min-w-0"><span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Step {i + 1}</span><span className={cn("block truncate text-[13px] font-semibold", current && "text-[#4361EE]")}>{label}</span></span>
              </button>
              {i < STEPS.length - 1 && <ChevronRight className="mx-0.5 h-4 w-4 shrink-0 text-muted-foreground/50" />}
            </li>
          );
        })}
      </ol>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]">
        <div className="min-w-0 space-y-5">
          {step === 0 && <StepVendor draft={draft} errors={errors} vendors={ops.vendors} docs={ops.docs} onPick={chooseVendor} onPatch={patch} onClear={() => (draft.lines.length ? setPendingVendor({ id: "", name: "" } as Vendor) : patch({ vendorId: "", vendorName: "", purchaseRefs: [] }))} vendor={vendor} />}
          {step === 1 && <StepReason draft={draft} errors={errors} onPatch={patch} />}
          {step === 2 && <StepItems draft={draft} errors={errors} onPatch={patch} />}
          {step === 3 && <StepDispatch draft={draft} errors={errors} onPatch={patch} totals={totals} />}
          {step === 3 && <ReviewDrawer draft={draft} vendor={vendor} totals={totals} onEdit={go} />}

          {/* Sticky footer */}
          <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-[0_-8px_24px_-16px_rgba(20,30,80,0.25)] backdrop-blur">
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => (step === 0 ? (dirty ? setLeaveOpen(true) : router.push("/inventory/vendor-returns")) : go(step - 1))} disabled={busy}>{step === 0 ? "Cancel" : "Back"}</Button>
              {draft.vendorName && step < 3 && <Button variant="ghost" onClick={saveDraft} disabled={busy}>Save as draft</Button>}
            </div>
            {step < 3 ? (
              <Button onClick={next} disabled={busy} className="gap-2">Next<ChevronRight className="h-4 w-4" /></Button>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={saveDraft} disabled={busy}>Save as draft</Button>
                {canApprove
                  ? <Button onClick={() => submit(true)} disabled={busy} loading={busy} className="gap-2"><Send className="h-4 w-4" />Create purchase return</Button>
                  : <Button onClick={() => submit(false)} disabled={busy} loading={busy} className="gap-2"><Send className="h-4 w-4" />Submit for approval</Button>}
              </div>
            )}
          </div>
        </div>

        <aside className="lg:sticky lg:top-[140px] lg:self-start">
          <SummaryPanel draft={draft} totals={totals} />
        </aside>
      </div>

      <ConfirmDialog
        open={!!pendingVendor}
        title="Change vendor?"
        description={`The ${draft.lines.length} selected item${draft.lines.length === 1 ? "" : "s"} and purchase references belong to ${draft.vendorName}. Changing the vendor clears them.`}
        confirmLabel="Change vendor"
        onClose={() => setPendingVendor(null)}
        onConfirm={() => { const v = pendingVendor; if (!v) return; if (!v.id) { patch({ vendorId: "", vendorName: "", purchaseRefs: [], lines: [] }); setPendingVendor(null); } else applyVendor(v); }}
      />
      <ConfirmDialog
        open={leaveOpen}
        title="Leave without saving?"
        description="Your changes to this purchase return will be lost."
        confirmLabel="Leave"
        onClose={() => setLeaveOpen(false)}
        onConfirm={() => { setDirty(false); router.push("/inventory/vendor-returns"); }}
      />
    </div>
  );
}

/* ── Summary panel ──────────────────────────────────────────────────────── */
function SummaryPanel({ draft, totals }: { draft: ReturnDraft; totals: ReturnType<typeof returnTotals> }) {
  const units = draft.lines.filter((l) => l.unit).length;
  const row = (icon: React.ReactNode, k: string, v: React.ReactNode, empty = false) => (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/20 px-3 py-2.5">
      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full", empty ? "bg-muted text-muted-foreground" : "bg-[#EEF1FD] text-[#4361EE]")}>{icon}</span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-[10.5px] font-semibold uppercase leading-none tracking-wider text-muted-foreground">{k}</p>
        <p className={cn("break-words text-[14px] leading-snug", empty ? "font-medium text-muted-foreground/70" : "font-bold text-foreground")}>{v}</p>
      </div>
    </div>
  );
  const stat = (k: string, v: number) => (
    <div className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[#4361EE]/20 bg-[#EEF1FD]/50 px-2 py-1">
      <span className="text-[13px] font-extrabold tabular-nums leading-none text-[#4361EE]">{v}</span>
      <span className="text-[10.5px] font-medium text-muted-foreground">{k}</span>
    </div>
  );
  const line = (k: string, v: string) => (
    <div className="flex items-center justify-between px-3.5 text-[13px]"><span className="text-muted-foreground">{k}</span><span className="font-semibold tabular-nums">{v}</span></div>
  );
  return (
    <div className={cn(card, "space-y-4")} aria-live="polite">
      <div className="flex items-center gap-2.5 border-b border-border/70 pb-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><ClipboardList className="h-4 w-4" /></span>
        <h3 className="text-[13px] font-bold uppercase tracking-wider text-foreground">Return summary</h3>
      </div>
      <div className="space-y-2.5">
        {row(<Building2 className="h-4 w-4" />, "Vendor", draft.vendorName || "Not selected", !draft.vendorName)}
        {row(<Undo2 className="h-4 w-4" />, "Reason", draft.primaryReason ? reasonLabel(draft.primaryReason) : "Not chosen yet", !draft.primaryReason)}
        {draft.secondaryReason && row(<Pencil className="h-4 w-4" />, "Detail", draft.secondaryReason)}
        {row(<CheckCircle2 className="h-4 w-4" />, "Resolution", draft.resolution ? resolutionLabel(draft.resolution) : "Not chosen yet", !draft.resolution)}
      </div>
      <div className="grid grid-cols-3 gap-1.5">{stat("SKUs", totals.skus)}{stat("Item IDs", units)}{stat("Quantity", totals.qty)}</div>
      <div className="space-y-2 border-t border-border pt-3.5">
        {line("Original purchase value", formatINR(totals.value))}
        {line("GST", formatINR(totals.tax))}
        <div className="mt-1 flex items-center justify-between rounded-xl bg-gradient-to-r from-[#EEF1FD] to-[#DDE4FB] px-3.5 py-3.5 ring-1 ring-inset ring-[#4361EE]/20">
          <span className="flex items-center gap-1.5 text-[13px] font-bold text-[#2B3553]">Estimated return value
            <InfoHint>Estimate from the original purchase cost. The vendor&apos;s approved credit or refund is recorded at settlement.</InfoHint>
          </span>
          <span className="text-2xl font-extrabold tabular-nums leading-none text-[#4361EE]">{formatINR(totals.total)}</span>
        </div>
        {totals.unknownCost > 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] font-medium text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{totals.unknownCost} item{totals.unknownCost === 1 ? " has" : "s have"} no recorded purchase cost and count as ₹0.
          </p>
        )}
      </div>
    </div>
  );
}

/* ── Step 1: vendor ─────────────────────────────────────────────────────── */
function StepVendor({ draft, errors, vendors, docs, vendor, onPick, onPatch, onClear }: {
  draft: ReturnDraft; errors: StepErrors; vendors: Vendor[]; docs: InvDoc[]; vendor?: Vendor;
  onPick: (v: Vendor) => void; onPatch: (p: Partial<ReturnDraft>) => void; onClear: () => void;
}) {
  const [q, setQ] = useState("");
  // Vendors you have actually bought from come first (a return can only go to one of them), then the rest.
  const stats = useMemo(() => {
    const m = new Map<string, { n: number; last: string }>();
    for (const d of docs) {
      if (d.type !== "grn" && d.type !== "purchase_order") continue;
      const k = d.party.trim().toLowerCase();
      const cur = m.get(k) ?? { n: 0, last: "" };
      cur.n += 1; if (d.createdAt > cur.last) cur.last = d.createdAt;
      m.set(k, cur);
    }
    return m;
  }, [docs]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return vendors
      .filter((v) => v.active && (!s || `${v.name} ${v.id} ${v.phone} ${v.contactPerson} ${v.gstNumber}`.toLowerCase().includes(s)))
      .map((v) => ({ v, st: stats.get(v.name.trim().toLowerCase()) }))
      .sort((x, y) => (y.st?.n ? 1 : 0) - (x.st?.n ? 1 : 0) || (y.st?.last ?? "").localeCompare(x.st?.last ?? "") || x.v.name.localeCompare(y.v.name))
      .slice(0, 12);
  }, [vendors, q, stats]);
  const refs = useMemo(() => purchaseRefsFor(draft.vendorName, docs), [draft.vendorName, docs]);
  const toggleRef = (id: string) => onPatch({ purchaseRefs: draft.purchaseRefs.includes(id) ? draft.purchaseRefs.filter((x) => x !== id) : [...draft.purchaseRefs, id] });
  return (
    <section className={cn(card, "space-y-5")}>
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] text-white shadow-[0_10px_22px_-10px_rgba(67,97,238,0.8)]"><Building2 className="h-5 w-5" /></span>
        <div className="min-w-0">
          <h2 className="text-[16px] font-bold leading-tight">Which vendor are you returning stock to?</h2>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Only items bought from this vendor can be returned. Stock from another vendor is never offered.</p>
        </div>
      </div>
      {!draft.vendorName ? (
        <div>
          <Label htmlFor="vr-vendor">Find the vendor</Label>
          <div className="mt-1.5">
            <Input id="vr-vendor" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" iconLeft={<Search className="h-4 w-4" />}
              placeholder="Search vendors…" animatedPrefix="Search by " animatedWords={["vendor name", "vendor ID", "mobile number", "contact person", "GSTIN"]} />
          </div>
          <p className="mb-2.5 mt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{q.trim() ? `${list.length} vendor${list.length === 1 ? "" : "s"} found` : "Vendors you buy from"}</p>
          {list.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-[13px] text-muted-foreground">No vendor matches “{q}”. A return can only go to a vendor you bought from.</div>
          ) : (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map(({ v, st }) => (
                <li key={v.id}>
                  <button type="button" onClick={() => { onPick(v); setQ(""); }} className="group flex h-full w-full items-center gap-3 rounded-2xl border border-border bg-card p-3.5 text-left transition hover:-translate-y-0.5 hover:border-[#4361EE]/50 hover:bg-[#F5F7FF] hover:shadow-card">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF1FD] text-[15px] font-bold text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60 transition group-hover:bg-[#4361EE] group-hover:text-white">{v.name.charAt(0).toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-semibold" title={v.name}>{v.name}</span>
                      <span className="block truncate text-[11.5px] text-muted-foreground">{[v.id, v.phone].filter(Boolean).join(" · ")}</span>
                      <span className="mt-1 block">
                        {st?.n ? <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">{st.n} purchase{st.n === 1 ? "" : "s"}</span>
                          : <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">No purchases yet</span>}
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-[#4361EE]" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {err(errors.vendor)}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[#B3BFF6]/70 bg-gradient-to-br from-[#F5F7FF] via-white to-white">
          {/* Name · GSTIN · Change on one line */}
          <div className="flex items-center gap-3 px-4 py-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#4361EE] text-[16px] font-bold text-white shadow-[0_8px_18px_-8px_rgba(67,97,238,0.8)]">{draft.vendorName.trim().charAt(0).toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-[15px] font-bold leading-tight" title={draft.vendorName}>{draft.vendorName}</p>
              <p className="truncate text-[12px] text-muted-foreground">{vendor?.id ?? draft.vendorId}{vendor?.contactPerson ? ` · ${vendor.contactPerson}` : ""}</p>
            </div>
            <GstinBadge gstin={vendor?.gstNumber} />
            <Button variant="outline" size="sm" className="h-8 shrink-0 rounded-full px-3.5" onClick={onClear}>Change</Button>
          </div>
          {/* Contact details as matching tiles */}
          <div className="grid grid-cols-1 gap-2 border-t border-[#B3BFF6]/40 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <InfoTile icon={Phone} label="Phone" value={vendor?.phone || "Not added"} tone={vendor?.phone ? "neutral" : "warn"} />
            <InfoTile icon={MapPin} label="Address" value={vendor?.address || "No address on file"} />
          </div>
        </div>
      )}

      {draft.vendorName && (
        <div>
          <div className="flex items-center gap-1.5"><span className="mr-0.5 grid h-6 w-6 place-items-center rounded-md bg-sky-100 text-sky-700"><ClipboardList className="h-3.5 w-3.5" /></span><Label>Pick the original purchase <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <InfoHint>Pick one or more purchases to limit the items you can return to those deliveries. Leave empty to return eligible items from any purchase by this vendor; each item keeps its own purchase reference.</InfoHint></div>
          {refs.length === 0 ? <p className="mt-2 text-[12.5px] text-muted-foreground">No purchase documents found for this vendor. You can still return items received from them.</p> : (
            <div className="mt-2"><PurchaseRefPicker refs={refs} docs={docs} selected={draft.purchaseRefs} onToggle={toggleRef} onClear={() => onPatch({ purchaseRefs: [] })} /></div>
          )}
        </div>
      )}
    </section>
  );
}

/* ── Step 2: reason ─────────────────────────────────────────────────────── */
const REASON_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  excess_stock: Boxes, defective: Bug, under_warranty: ShieldCheck, wrong_item: Shuffle, wrong_model: Shuffle,
  quality_issue: Sparkles, damaged: PackageX, other: HelpCircle,
};
function StepReason({ draft, errors, onPatch }: { draft: ReturnDraft; errors: StepErrors; onPatch: (p: Partial<ReturnDraft>) => void }) {
  const sec = secondaryOptions(draft.primaryReason);
  const pr = draft.primaryReason;
  const showInspection = needsDefectDetail(pr) || isWarrantyReason(pr) || pr === "quality_issue" || pr === "wrong_model";
  return (
    <section className={cn(card, "space-y-5")}>
      <div>
        <h2 className="flex items-center gap-2 text-[15px] font-bold"><ClipboardList className="h-4 w-4 text-[#4361EE]" />Why are you returning this stock?</h2>
        <p className="mt-1 text-[12.5px] text-muted-foreground">This becomes the default reason. You can give an individual item a different reason in the next step.</p>
      </div>
      <div role="radiogroup" aria-label="Primary return reason" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {ACTIVE_REASONS.map((r) => {
          const on = pr === r.value;
          const Icon = REASON_ICON[r.value] ?? HelpCircle;
          return (
            <button key={r.value} type="button" role="radio" aria-checked={on} onClick={() => onPatch({ primaryReason: r.value, secondaryReason: "" })}
              className={cn("group flex items-center gap-3 rounded-xl border-[1.5px] p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40",
                on ? "border-[#4361EE] bg-[#EEF1FD] shadow-[0_8px_20px_-14px_rgba(67,97,238,0.8)]" : "border-border bg-card hover:border-[#4361EE]/50 hover:shadow-sm")}>
              <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg transition", on ? "bg-[#4361EE] text-white" : "bg-[#EEF1FD] text-[#4361EE]")}><Icon className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-semibold">{r.label}</span><span className="block text-[12px] text-muted-foreground">{r.hint}</span></span>
              <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition", on ? "border-[#4361EE] bg-[#4361EE] text-white" : "border-zinc-300 group-hover:border-[#4361EE]/60")}>{on && <Check className="h-3 w-3" strokeWidth={3.5} />}</span>
            </button>
          );
        })}
        {/* Notes — the last cell, in the CRM notes colour, for anything the reasons above don't cover */}
        <label className="flex flex-col justify-center gap-1.5 rounded-xl border-[1.5px] border-amber-300 bg-amber-50/60 px-3 py-2 transition focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-500/20">
          <span className="flex items-center gap-2 text-[13.5px] font-semibold text-amber-900">
            <span className="grid h-6 w-6 place-items-center rounded-md bg-amber-100 text-amber-700"><StickyNote className="h-3.5 w-3.5" /></span>
            Notes{pr === "other" ? <span className="rox-req text-rose-600">*</span> : <span className="text-[11.5px] font-normal text-amber-800/70">· issue not listed, or extra details</span>}
          </span>
          <textarea rows={1} data-filled={String(!!draft.description.trim())} data-required={pr === "other" ? "true" : undefined} value={draft.description} onChange={(e) => onPatch({ description: e.target.value })}
            placeholder={pr === "other" ? "Describe the reason for this return" : "Write the issue in your own words"}
            className="h-[30px] w-full resize-none rounded-lg border border-amber-200 bg-white/80 px-2.5 py-1 text-[13px] leading-5 outline-none placeholder:italic focus:border-amber-400 focus:h-[52px] transition-[height]" />
        </label>
      </div>
      {err(errors.primaryReason)}

      {pr && (sec.length > 0 || showInspection || errors.description) && (
        <div className="overflow-hidden rounded-2xl border border-[#B3BFF6]/70 bg-[#F8F9FF]">
          <div className="flex items-center gap-2 border-b border-[#B3BFF6]/50 bg-[#EEF1FD]/70 px-4 py-2.5">
            <ClipboardList className="h-3.5 w-3.5 text-[#4361EE]" />
            <p className="text-[12.5px] font-bold text-foreground">More about “{reasonLabel(pr)}”</p>
            <span className="text-[11.5px] text-muted-foreground">· fill what you know</span>
          </div>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {sec.length > 0 && (
              <div className="space-y-1.5"><Label>Specific reason <span className="rox-req text-rose-500">*</span></Label>
                <Select className="h-[34px]" value={draft.secondaryReason} onChange={(e) => onPatch({ secondaryReason: e.target.value })} placeholder="Select…" options={sec.map((x) => ({ label: x, value: x }))} />
                {err(errors.secondaryReason)}</div>
            )}
            {showInspection && (
              <>
                <div className="space-y-1.5"><Label>Inspection status <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Select className="h-[34px]" value={draft.inspectionStatus} onChange={(e) => onPatch({ inspectionStatus: e.target.value as ReturnDraft["inspectionStatus"] })} placeholder="Select…"
                    options={[{ label: "Inspection pending", value: "pending" }, { label: "Inspected", value: "inspected" }, { label: "Not required", value: "not_required" }]} /></div>
                {isWarrantyReason(pr) ? (
                  <div className="space-y-1.5"><Label>Warranty eligibility <span className="rox-req text-rose-600">*</span></Label>
                    <Select className="h-[34px]" value={draft.warrantyEligibility} onChange={(e) => onPatch({ warrantyEligibility: e.target.value as ReturnDraft["warrantyEligibility"] })} placeholder="Select…"
                      options={[{ label: "Under warranty", value: "yes" }, { label: "Warranty expired", value: "no" }, { label: "Not sure", value: "unknown" }]} />
                    {err(errors.warrantyEligibility)}
                    {draft.warrantyEligibility === "no" && <p className="text-[12px] font-medium text-amber-700">The vendor may reject an expired-warranty claim.</p>}</div>
                ) : (
                  <div className="space-y-1.5"><Label>Inspection remarks <span className="font-normal text-muted-foreground">(optional)</span></Label>
                    <Input value={draft.inspectionRemarks} onChange={(e) => onPatch({ inspectionRemarks: e.target.value })} placeholder="Findings from our inspection" /></div>
                )}
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Defect / damage description{needsDefectDetail(pr) && <span className="rox-req text-rose-600"> *</span>}</Label>
                  <Textarea rows={2} className="min-h-[72px] resize-none" value={draft.defectDescription} onChange={(e) => onPatch({ defectDescription: e.target.value })} placeholder="What is wrong with the item?" />
                  {err(errors.defectDescription)}
                </div>
                <div className="space-y-1.5"><Label>Photos or documents <span className="font-normal text-muted-foreground">(up to 5)</span></Label>
                  <EvidencePicker photos={draft.attachments} onChange={(a) => onPatch({ attachments: a })} max={5} /></div>
                {isWarrantyReason(pr) && (
                  <div className="space-y-1.5 sm:col-span-2 lg:col-span-3"><Label>Inspection remarks <span className="font-normal text-muted-foreground">(optional)</span></Label>
                    <Input value={draft.inspectionRemarks} onChange={(e) => onPatch({ inspectionRemarks: e.target.value })} placeholder="Findings from our inspection" /></div>
                )}
              </>
            )}
            {errors.description && <div className="sm:col-span-2 lg:col-span-3">{err(errors.description)}</div>}
          </div>
        </div>
      )}
    </section>
  );
}

/* ── Step 3: SKU → exact Unit IDs → return cart ─────────────────────────── */
function StepItems({ draft, errors, onPatch }: { draft: ReturnDraft; errors: StepErrors; onPatch: (p: Partial<ReturnDraft>) => void }) {
  const ops = useInventoryOps();
  const { stockItems } = useInventoryScope();
  const [q, setQ] = useState("");
  const [sku, setSku] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [qty, setQty] = useState<Record<string, string>>({});
  const [remarkFor, setRemarkFor] = useState("");
  const [unlinked, setUnlinked] = useState(true);

  const ctx = useMemo(() => ({ vendorName: draft.vendorName, items: stockItems, serials: ops.serials, docs: ops.docs, excludeDocId: undefined as string | undefined, suppliers: ops.itemSuppliers, includeUnlinked: unlinked }), [draft.vendorName, stockItems, ops.serials, ops.docs, ops.itemSuppliers, unlinked]);
  const units = useMemo(() => unitCandidates(ctx).filter((c) => matchesPurchaseRefs(c.purchase, draft.purchaseRefs)), [ctx, draft.purchaseRefs]);
  const batches = useMemo(() => batchCandidates(ctx, availableStock).filter((b) => matchesPurchaseRefs(b.purchase, draft.purchaseRefs)), [ctx, draft.purchaseRefs]);
  const inCart = useMemo(() => new Set(draft.lines.map((l) => l.unit?.unitId).filter(Boolean) as string[]), [draft.lines]);

  const skus = useMemo(() => {
    const m = new Map<string, { item: (typeof stockItems)[number]; units: UnitCandidate[]; batches: BatchCandidate[] }>();
    for (const u of units) { const e = m.get(u.item.id) ?? { item: u.item, units: [], batches: [] }; e.units.push(u); m.set(u.item.id, e); }
    for (const b of batches) { const e = m.get(b.item.id) ?? { item: b.item, units: [], batches: [] }; e.batches.push(b); m.set(b.item.id, e); }
    const s = q.trim().toLowerCase();
    return [...m.values()].filter((e) => !s || `${e.item.id} ${e.item.name} ${e.item.category} ${e.item.brandModel ?? ""} ${e.item.barcode ?? ""} ${e.item.itemCode ?? ""} ${e.units.map((u) => `${u.serial.unitCode} ${u.serial.serial}`).join(" ")}`.toLowerCase().includes(s))
      .sort((a, b) => a.item.name.localeCompare(b.item.name));
  }, [units, batches, q]);
  const active = skus.find((e) => e.item.id === sku);
  const reason = defaultLineReason(draft);

  const eligibleUnits = active?.units.filter((u) => u.eligible && !inCart.has(u.serial.id)) ?? [];
  function addUnits(list: UnitCandidate[]) {
    if (list.length === 0) return;
    onPatch({ lines: [...draft.lines, ...list.filter((u) => !inCart.has(u.serial.id)).map((u) => unitToLine(u, reason))] });
    setPicked(new Set());
  }
  function addBatch(b: BatchCandidate) {
    const key = `${b.item.id}|${b.purchase.ref}`;
    const n = Math.floor(Number(qty[key] ?? 0));
    const existing = draft.lines.find((l) => !l.unit && l.itemId === b.item.id && l.purchaseRef === b.purchase.ref);
    const total = n + (existing?.qty ?? 0);
    if (!(n > 0)) { toast.error("Enter a quantity above zero."); return; }
    if (total > b.maxQty) { toast.error(`Only ${b.maxQty} can be returned from here.`); return; }
    onPatch({ lines: existing ? draft.lines.map((l) => (l === existing ? { ...l, qty: total } : l)) : [...draft.lines, batchToLine(b, n, reason)] });
    setQty((p) => ({ ...p, [key]: "" }));
  }
  const setLine = (key: string, p: Partial<(typeof draft.lines)[number]>) => onPatch({ lines: draft.lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const reasonOptions = (cur: string) => [...new Set([cur, reason, ...ACTIVE_REASONS.map((r) => r.label)].filter(Boolean))].map((r) => ({ label: r, value: r }));

  const cartUnits = draft.lines.reduce((n, l) => n + (l.qty || 0), 0);
  const cartValue = draft.lines.reduce((n, l) => n + (l.qty || 0) * (l.unitCost ?? 0), 0);
  const inCartFor = (itemId: string) => draft.lines.filter((l) => l.itemId === itemId).reduce((n, l) => n + (l.qty || 0), 0);
  const panel = "flex min-w-0 flex-col overflow-hidden rounded-xl border-2 border-zinc-300 bg-card";
  return (
    <section className={cn(card, "space-y-3")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[15px] font-bold"><Package className="h-4 w-4 text-[#4361EE]" />Select the items to return</h2>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">Stock bought from <b>{draft.vendorName}</b>{draft.purchaseRefs.length ? ` on ${draft.purchaseRefs.join(", ")}` : ""}. Add as many items as you need; they collect in the cart.</p>
        </div>
        <label className="flex items-center gap-2 text-[12px]"><Checkbox checked={unlinked} onChange={setUnlinked} aria-label="Include items with no supplier on record" />
          Include stock with no supplier <InfoHint>Items that are linked to a different vendor are never shown. Items with no vendor anywhere (opening stock, imports) can be returned here; they have no purchase reference.</InfoHint></label>
      </div>
      {err(errors.lines)}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* ── Stock you can return (add straight from each row) ── */}
        <div className={panel}>
          <div className="border-b border-border p-2.5">
            <Input value={q} onChange={(e) => setQ(e.target.value)} iconLeft={<Search className="h-4 w-4" />} aria-label="Search SKUs" placeholder="Search SKU, name, brand, barcode…"
              animatedPrefix="Search by " animatedWords={["SKU", "item name", "category", "brand", "barcode", "Item ID"]} />
          </div>
          <ul className="max-h-[500px] min-h-[260px] flex-1 divide-y divide-border overflow-auto" aria-label="Eligible SKUs">
            {skus.length === 0 && <li className="p-6 text-center text-[13px] text-muted-foreground">{units.length + batches.length === 0 ? `No stock linked to ${draft.vendorName} was found. Items are matched through their receiving documents (GRN / Direct Purchase) or the supplier list on the item.` : "No SKU matches your search."}</li>}
            {skus.map((e) => {
              const elig = e.units.filter((u) => u.eligible).length + e.batches.reduce((n, b) => n + b.maxQty, 0);
              const open = e.item.id === sku;
              const hasUnits = e.units.length > 0;
              const added = inCartFor(e.item.id);
              const freeUnits = e.units.filter((u) => u.eligible && !inCart.has(u.serial.id));
              return (
                <li key={e.item.id} className={cn("px-3 py-2.5 transition", open && "bg-[#F5F7FF]")}>
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold" title={e.item.name}>{e.item.name}</p>
                      <p className="truncate text-[11.5px] text-muted-foreground">{e.item.id} · {e.item.store || "—"} · <b className={elig ? "text-emerald-600" : "text-rose-600"}>{elig}</b> returnable{added ? <span className="font-semibold text-[#4361EE]"> · {added} in cart</span> : null}</p>
                    </div>
                    {hasUnits ? (
                      <Button size="sm" variant={open ? "primary" : "outline"} className="h-8 shrink-0 gap-1 rounded-full px-3 text-[12px]" disabled={freeUnits.length === 0 && !open}
                        onClick={() => { setSku(open ? "" : e.item.id); setPicked(new Set()); }}>
                        {open ? "Close" : <>Pick IDs ({freeUnits.length})</>}
                      </Button>
                    ) : e.batches.length === 1 ? (() => {
                      const b = e.batches[0];
                      const key = `${b.item.id}|${b.purchase.ref}`;
                      return (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <input type="number" min={1} value={qty[key] ?? ""} onChange={(ev) => setQty((p) => ({ ...p, [key]: ev.target.value }))} onKeyDown={(ev) => { if (ev.key === "Enter") addBatch(b); }} disabled={!b.eligible}
                            aria-label={`Quantity of ${e.item.name}`} placeholder="Qty" className="h-8 w-16 rounded-full border border-input bg-card px-2.5 text-right text-[12.5px] tabular-nums outline-none focus:border-[#4361EE] disabled:opacity-50" />
                          <Button size="sm" className="h-8 gap-1 rounded-full px-3 text-[12px]" disabled={!b.eligible} onClick={() => addBatch(b)}><Plus className="h-3.5 w-3.5" />Add</Button>
                        </div>
                      );
                    })() : (
                      <Button size="sm" variant={open ? "primary" : "outline"} className="h-8 shrink-0 rounded-full px-3 text-[12px]" onClick={() => setSku(open ? "" : e.item.id)}>{open ? "Close" : `${e.batches.length} purchases`}</Button>
                    )}
                  </div>
                  {/* Single-batch detail line */}
                  {!hasUnits && e.batches.length === 1 && (
                    <p className="mt-1 text-[11px] text-muted-foreground">{e.batches[0].purchase.ref || "No purchase record"}{e.batches[0].purchase.date ? ` · ${fmtDate(e.batches[0].purchase.date)}` : " · opening / imported stock"} · cost {e.batches[0].purchase.cost != null ? formatINR(e.batches[0].purchase.cost) : "—"} · up to {e.batches[0].maxQty}{!e.batches[0].eligible && <span className="font-medium text-rose-600"> · {e.batches[0].reason}</span>}</p>
                  )}
                  {/* Expanded: several purchases of a quantity item */}
                  {open && !hasUnits && e.batches.length > 1 && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-border bg-card p-2">
                      {e.batches.map((b) => {
                        const key = `${b.item.id}|${b.purchase.ref}`;
                        return (
                          <div key={key} className="flex items-center gap-2 text-[12px]">
                            <span className="min-w-0 flex-1"><b>{b.purchase.ref || "No purchase record"}</b> <span className="text-muted-foreground">· {b.purchase.cost != null ? formatINR(b.purchase.cost) : "—"} · up to {b.maxQty}</span>{!b.eligible && <span className="block font-medium text-rose-600">{b.reason}</span>}</span>
                            <input type="number" min={1} value={qty[key] ?? ""} onChange={(ev) => setQty((p) => ({ ...p, [key]: ev.target.value }))} disabled={!b.eligible} placeholder="Qty" aria-label={`Quantity from ${b.purchase.ref || "stock"}`}
                              className="h-7 w-14 rounded-full border border-input bg-card px-2 text-right tabular-nums outline-none focus:border-[#4361EE] disabled:opacity-50" />
                            <Button size="sm" className="h-7 rounded-full px-2.5 text-[11.5px]" disabled={!b.eligible} onClick={() => addBatch(b)}><Plus className="h-3 w-3" />Add</Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {/* Expanded: tick several Item IDs, add them in one go */}
                  {open && hasUnits && (
                    <div className="mt-2 overflow-hidden rounded-lg border border-border bg-card">
                      <div className="flex items-center gap-2 border-b border-border bg-[#EEF1FD]/60 px-2.5 py-1.5">
                        <Checkbox checked={freeUnits.length > 0 && freeUnits.every((u) => picked.has(u.serial.id))} indeterminate={picked.size > 0 && !freeUnits.every((u) => picked.has(u.serial.id))}
                          onChange={(on) => setPicked(on ? new Set(freeUnits.map((u) => u.serial.id)) : new Set())} aria-label="Select all Item IDs" disabled={freeUnits.length === 0} />
                        <span className="flex-1 text-[11.5px] font-semibold">{picked.size ? `${picked.size} selected` : "Select Item IDs"}</span>
                        <Button size="sm" className="h-7 rounded-full px-2.5 text-[11.5px]" disabled={picked.size === 0} onClick={() => addUnits(eligibleUnits.filter((u) => picked.has(u.serial.id)))}><Plus className="h-3 w-3" />Add {picked.size || ""}</Button>
                      </div>
                      <ul className="max-h-[220px] divide-y divide-border overflow-auto">
                        {e.units.map((u) => {
                          const inc = inCart.has(u.serial.id);
                          return (
                            <li key={u.serial.id} className={cn("flex items-start gap-2.5 px-2.5 py-2 text-[12px]", !u.eligible && "bg-muted/30 text-muted-foreground")}>
                              <Checkbox checked={inc || picked.has(u.serial.id)} disabled={!u.eligible || inc} aria-label={`Select ${u.serial.unitCode}`}
                                onChange={(on) => setPicked((p) => { const n = new Set(p); if (on) n.add(u.serial.id); else n.delete(u.serial.id); return n; })} />
                              <span className="min-w-0 flex-1">
                                <span className="font-mono font-semibold text-foreground">{u.serial.unitCode}</span>{u.serial.serial && <span className="text-muted-foreground"> · S/N {u.serial.serial}</span>}
                                <span className="block text-[11px] text-muted-foreground">{u.purchase.ref || "—"} · {u.purchase.cost != null ? formatINR(u.purchase.cost) : "—"} · {u.warranty} · {u.serial.condition || u.item.condition || "—"}</span>
                                {!u.eligible && <span className="block text-[11px] font-medium text-rose-600">{u.reason}</span>}{u.warning && <span className="block text-[11px] font-medium text-amber-700">{u.warning}</span>}{inc && <span className="block text-[11px] font-medium text-emerald-600">In cart</span>}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        {/* ── Return cart, right beside the list ── */}
        <div className={cn(panel, "border-[#4361EE]/40")}>
          <div className="flex items-center gap-2 border-b border-[#4361EE]/20 bg-[#EEF1FD] px-3 py-2.5">
            <Undo2 className="h-4 w-4 text-[#4361EE]" />
            <p className="flex-1 text-[12.5px] font-bold uppercase tracking-wider text-[#3450D8]">Return cart</p>
            <span className="rounded-full bg-white px-2 py-0.5 text-[11.5px] font-bold tabular-nums text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]">{draft.lines.length} line{draft.lines.length === 1 ? "" : "s"} · {cartUnits} unit{cartUnits === 1 ? "" : "s"}</span>
          </div>
          {draft.lines.length === 0 ? (
            <div className="grid min-h-[260px] flex-1 place-items-center p-6 text-center">
              <div><span className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-[#EEF1FD] text-[#4361EE]"><Undo2 className="h-5 w-5" /></span>
                <p className="mt-2 text-[13px] font-semibold">Cart is empty</p>
                <p className="text-[12px] text-muted-foreground">Use Add or Pick IDs on the left.</p></div>
            </div>
          ) : (
            <ul className="max-h-[500px] flex-1 divide-y divide-border overflow-auto">
              {draft.lines.map((l) => (
                <li key={l.key} className="px-3 py-2.5">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold" title={l.name}>{l.name}</p>
                      <p className="truncate text-[11.5px] text-muted-foreground">{l.itemId} · {linePurchaseRef(l) || "No purchase ref"} · {l.unitCost != null ? formatINR(l.unitCost) : "—"}{l.unit?.warranty ? ` · ${l.unit.warranty}` : ""}</p>
                    </div>
                    {l.unit ? <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-[11.5px] font-semibold">{l.unit.unitCode}</span> : (
                      <input type="number" min={1} value={l.qty} aria-label={`Quantity of ${l.name}`} onChange={(e) => setLine(l.key as string, { qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                        className="h-7 w-14 shrink-0 rounded-full border border-input bg-card px-2 text-right text-[12.5px] tabular-nums outline-none focus:border-[#4361EE]" />
                    )}
                    {l.unit && <button type="button" aria-label={`Edit remark for ${l.name}`} title="Inspection remark" onClick={() => setRemarkFor(remarkFor === l.key ? "" : (l.key as string))} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-[#4361EE]"><Pencil className="h-3.5 w-3.5" /></button>}
                    <button type="button" aria-label={`Remove ${l.name}`} title="Remove" onClick={() => onPatch({ lines: draft.lines.filter((x) => x.key !== l.key) })} className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                  <div className="mt-1.5">
                    <Select className="h-8 !border-rose-300 !bg-rose-50 text-[12px] font-semibold !text-rose-700 hover:!border-rose-400 [&_.rox-filled-text]:!text-rose-700" value={l.reason ?? ""} onChange={(e) => setLine(l.key as string, { reason: e.target.value })} options={reasonOptions(l.reason ?? "")} />
                  </div>
                  {remarkFor === l.key && l.unit && (
                    <Input className="mt-1.5" aria-label="Inspection remark" value={l.unit.inspection ?? ""} onChange={(e) => setLine(l.key as string, { unit: { ...(l.unit as NonNullable<typeof l.unit>), inspection: e.target.value } })} placeholder="Inspection remark for this item (optional)" />
                  )}
                </li>
              ))}
            </ul>
          )}
          {draft.lines.length > 0 && (
            <div className="flex items-center justify-between border-t border-border bg-muted/30 px-3 py-2 text-[12.5px]">
              <span className="text-muted-foreground">Original purchase value</span>
              <span className="font-bold tabular-nums text-emerald-700">{formatINR(cartValue)}</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ── Step 4: resolution + dispatch ──────────────────────────────────────── */
function StepDispatch({ draft, errors, onPatch, totals }: { draft: ReturnDraft; errors: StepErrors; onPatch: (p: Partial<ReturnDraft>) => void; totals: ReturnType<typeof returnTotals> }) {
  const courier = draft.dispatchMethod === "courier";
  return (
    <div className="space-y-5">
      <section className={cn(card, "space-y-4")}>
        <div><h2 className="flex items-center gap-2 text-[15px] font-bold"><Undo2 className="h-4 w-4 text-[#4361EE]" />What do you want from the vendor?</h2>
          <p className="mt-1 text-[12.5px] text-muted-foreground">This is what you are asking for. The vendor may settle differently; that is recorded separately.</p></div>
        <div role="radiogroup" aria-label="Requested resolution" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {([
            { value: "replacement", Icon: RefreshCw, ring: "border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/20", idle: "border-emerald-200 bg-emerald-50/40 hover:border-emerald-400", chip: "bg-emerald-100 text-emerald-700", dot: "border-emerald-600 bg-emerald-600" },
            { value: "credit_note", Icon: ReceiptText, ring: "border-violet-500 bg-violet-50 ring-2 ring-violet-500/20", idle: "border-violet-200 bg-violet-50/40 hover:border-violet-400", chip: "bg-violet-100 text-violet-700", dot: "border-violet-600 bg-violet-600" },
          ] as const).map((o) => {
            const r = RESOLUTIONS.find((x) => x.value === o.value)!;
            const on = draft.resolution === r.value;
            return (
              <button key={r.value} type="button" role="radio" aria-checked={on} onClick={() => onPatch({ resolution: r.value as Resolution })}
                className={cn("flex items-center gap-3.5 rounded-xl border-[1.5px] p-4 text-left transition", on ? o.ring : o.idle)}>
                <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", o.chip)}><o.Icon className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1"><span className="block text-[14px] font-bold">{r.label}</span><span className="block text-[12px] text-muted-foreground">{r.hint}</span></span>
                <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full border-2", on ? o.dot : "border-zinc-300 bg-white")}>{on && <Check className="h-3 w-3 text-white" />}</span>
              </button>
            );
          })}
        </div>
        {err(errors.resolution)}
      </section>

      <section className={cn(card, "space-y-4")}>
        <div className="flex items-center gap-3 rounded-xl border border-[#4361EE]/15 bg-gradient-to-r from-[#EEF1FD] to-white p-3.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#4361EE] text-white shadow-sm"><Truck className="h-5 w-5" /></span>
          <div><h2 className="text-[15px] font-bold">Dispatch details</h2>
            <p className="text-[12.5px] text-muted-foreground">Tracking and final dispatch details can be added later, when the goods actually leave.</p></div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div><Label>Dispatch method <span className="font-normal">(optional)</span></Label>
            <Select className="mt-1.5 h-[32px] text-[13px]" value={draft.dispatchMethod} onChange={(e) => onPatch({ dispatchMethod: e.target.value })} placeholder="Select…" options={DISPATCH_METHODS.map((m) => ({ label: m.label, value: m.value }))} /></div>
          <div><Label>Expected dispatch <span className="font-normal">(optional)</span></Label>
            <div className="mt-1.5"><DateTimeField className="h-[32px] text-[13px]" value={draft.expectedDispatchDate} onChange={(v) => onPatch({ expectedDispatchDate: v })} placeholder="Pick date & time" title="Expected dispatch" /></div></div>
          <div><Label>Vendor RMA no. <span className="font-normal">(optional)</span></Label><Input className="mt-1.5 h-[32px] text-[13px]" value={draft.rmaNumber} onChange={(e) => onPatch({ rmaNumber: e.target.value })} /></div>
          {courier && <div><Label>Courier name</Label><Input className="mt-1.5" value={draft.courierName} onChange={(e) => onPatch({ courierName: e.target.value })} /></div>}
          {courier && <div><Label>Tracking number <span className="font-normal">(optional)</span></Label><Input className="mt-1.5" value={draft.trackingNumber} onChange={(e) => onPatch({ trackingNumber: e.target.value })} /></div>}
          <div className="grid grid-cols-1 gap-4 sm:col-span-3 sm:grid-cols-2">
            <div><Label>Delivery address</Label><Textarea className="mt-1.5 min-h-[64px]" value={draft.deliveryAddress} onChange={(e) => onPatch({ deliveryAddress: e.target.value })} placeholder="Where the vendor receives the goods" /></div>
            <div><Label className="text-amber-700">Internal notes <span className="font-normal">(optional)</span></Label><Textarea className="mt-1.5 min-h-[64px] border-amber-300 bg-amber-50/60 focus:border-amber-500" value={draft.remarks} onChange={(e) => onPatch({ remarks: e.target.value })} placeholder="Only your team sees this" /></div>
          </div>
        </div>
      </section>

      <section className={cn(card, "space-y-4")}>
        <h3 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wider"><span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-100 text-emerald-700"><IndianRupee className="h-4 w-4" /></span>Estimated return value</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-muted/20 p-4"><p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Original purchase value</p><p className="mt-1.5 text-[22px] font-extrabold tabular-nums">{formatINR(totals.value)}</p></div>
          <div className="rounded-xl border border-border bg-muted/20 p-4"><p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">GST</p><p className="mt-1.5 text-[22px] font-extrabold tabular-nums">{formatINR(totals.tax)}</p></div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">Estimated total</p><p className="mt-1.5 text-[22px] font-extrabold tabular-nums text-emerald-700">{formatINR(totals.total)}</p></div>
        </div>
        <p className="text-[12px] text-muted-foreground">Uses the cost recorded when each item was received, never today&apos;s price. The final vendor-approved credit or refund is entered at settlement.</p>
      </section>
    </div>
  );
}

/* ── Review (collapsible, at the end of the last step) ──────────────────── */
function ReviewDrawer(props: { draft: ReturnDraft; vendor?: Vendor; totals: ReturnType<typeof returnTotals>; onEdit: (n: number) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  function toggle() {
    const n = !open; setOpen(n);
    if (n) setTimeout(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  }
  return (
    <div ref={ref} className="scroll-mt-40 space-y-4">
      <button type="button" onClick={toggle} aria-expanded={open}
        className={cn("flex w-full items-center justify-between gap-3 rounded-2xl border-[1.5px] border-[#4361EE]/30 bg-gradient-to-r from-[#EEF1FD] to-white px-5 py-3.5 text-left shadow-card transition hover:border-[#4361EE]/60", !open && "rox-breathe")}>
        <span className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#4361EE] text-white"><ClipboardList className="h-4.5 w-4.5" /></span>
          <span><span className="block text-[14px] font-bold">Review your purchase return</span>
            <span className="block text-[12px] text-muted-foreground">{open ? "Tap to collapse" : "Open to check everything, then create it below"}</span></span>
        </span>
        <span className={cn("grid h-8 w-8 place-items-center rounded-full bg-white text-[#4361EE] ring-1 ring-[#4361EE]/30", !open && "rox-review-arrow")}>
          <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && <StepReview {...props} />}
    </div>
  );
}
/* ── Review content ─────────────────────────────────────────────────────── */
function StepReview({ draft, vendor, totals, onEdit }: { draft: ReturnDraft; vendor?: Vendor; totals: ReturnType<typeof returnTotals>; onEdit: (n: number) => void }) {
  const ACC = {
    blue: { bar: "bg-[#4361EE]", chip: "bg-[#EEF1FD] text-[#4361EE]", head: "from-[#EEF1FD]" },
    amber: { bar: "bg-amber-500", chip: "bg-amber-100 text-amber-700", head: "from-amber-50" },
    indigo: { bar: "bg-indigo-500", chip: "bg-indigo-100 text-indigo-700", head: "from-indigo-50" },
    violet: { bar: "bg-violet-500", chip: "bg-violet-100 text-violet-700", head: "from-violet-50" },
  } as const;
  const Sec = ({ title, step, accent, Icon, children }: { title: string; step: number; accent: keyof typeof ACC; Icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) => (
    <section className={cn(card, "relative space-y-4 overflow-hidden")}>
      <span className={cn("absolute inset-y-0 left-0 w-1", ACC[accent].bar)} />
      <div className={cn("-mx-1 flex items-center justify-between rounded-xl bg-gradient-to-r to-white p-3", ACC[accent].head)}>
        <h3 className="flex items-center gap-2.5 text-[13px] font-bold uppercase tracking-wider"><span className={cn("grid h-8 w-8 place-items-center rounded-lg", ACC[accent].chip)}><Icon className="h-4 w-4" /></span>{title}</h3>
        <button type="button" onClick={() => onEdit(step)} className="inline-flex items-center gap-1 rounded-full border border-[#4361EE]/30 bg-white px-3 py-1 text-[12px] font-semibold text-[#4361EE] transition hover:bg-[#EEF1FD]"><Pencil className="h-3 w-3" />Edit</button>
      </div>
      {children}
    </section>
  );
  const kv = (k: string, v: React.ReactNode) => <div className="h-full rounded-xl border border-border bg-muted/20 px-3.5 py-2.5"><p className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">{k}</p><p className="mt-0.5 text-[13.5px] font-semibold">{v || "—"}</p></div>;
  const refs = [...new Set(draft.lines.map(linePurchaseRef).filter(Boolean))];
  return (
    <div className="space-y-5">
      <Sec title="Vendor" step={0} accent="blue" Icon={Building2}>
        <div className="grid gap-3 sm:grid-cols-2">
          {kv("Vendor", draft.vendorName)}{kv("Vendor ID", vendor?.id)}{kv("Contact", [vendor?.contactPerson, vendor?.phone].filter(Boolean).join(" · "))}{kv("GSTIN", vendor?.gstNumber)}
          <div className="sm:col-span-2">{kv("Original purchase references", refs.join(", "))}</div>
        </div>
      </Sec>
      <Sec title="Return details" step={1} accent="amber" Icon={PackageX}>
        <div className="grid gap-3 sm:grid-cols-2">
          {kv("Primary reason", draft.primaryReason ? reasonLabel(draft.primaryReason) : "")}{kv("Specific reason", draft.secondaryReason)}
          {kv("Requested resolution", draft.resolution ? resolutionLabel(draft.resolution) : "")}{kv("Warranty", draft.warrantyEligibility === "yes" ? "Under warranty" : draft.warrantyEligibility === "no" ? "Expired" : draft.warrantyEligibility === "unknown" ? "Not sure" : "")}
          <div className="sm:col-span-2">{kv("Description", [draft.description, draft.defectDescription].filter(Boolean).join(" — "))}</div>
          {draft.inspectionRemarks && <div className="sm:col-span-2">{kv("Inspection remarks", draft.inspectionRemarks)}</div>}
        </div>
        {draft.attachments.length > 0 && <div className="flex gap-2">{draft.attachments.map((a, i) => /* eslint-disable-next-line @next/next/no-img-element */ <img key={i} src={a} alt={`Attachment ${i + 1}`} className="h-14 w-14 rounded-lg border border-border object-cover" />)}</div>}
      </Sec>
      <Sec title={`Selected inventory (${draft.lines.length})`} step={2} accent="indigo" Icon={Boxes}>
        <div className="overflow-hidden rounded-xl border border-border">
          <table className="w-full table-fixed text-[13px]">
            <colgroup><col style={{ width: "25%" }} /><col style={{ width: "15%" }} /><col style={{ width: "13%" }} /><col style={{ width: "11%" }} /><col style={{ width: "11%" }} /><col style={{ width: "25%" }} /></colgroup>
            <thead><tr className="bg-[#EEF1FD]">
              {["Item", "Item ID", "Purchase", "Cost", "Condition", "Reason"].map((h, k) => (
                <th key={h} className={cn("px-4 py-3.5 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]", k === 0 ? "text-left" : "text-center")}>{h}</th>
              ))}
            </tr></thead>
            <tbody>{draft.lines.map((l) => (
              <tr key={l.key} className="border-t border-border align-middle">
                <td className="px-4 py-4"><p className="font-semibold leading-snug">{l.name}</p><p className="mt-0.5 text-[11.5px] text-muted-foreground">SKU {l.itemId}</p></td>
                <td className="px-4 py-4 text-center font-medium">{l.unit?.unitCode ?? `Qty ${l.qty}`}</td>
                <td className="px-4 py-4 text-center">{linePurchaseRef(l) || "—"}</td>
                <td className="px-4 py-4 text-center tabular-nums">{l.unitCost != null ? formatINR(l.unitCost) : "—"}</td>
                <td className="px-4 py-4 text-center">{l.unit?.condition || "—"}</td>
                <td className="px-4 py-4 text-center"><span className="inline-block rounded-full bg-rose-50 px-3 py-1 text-[12px] font-semibold leading-snug text-rose-700 ring-1 ring-inset ring-rose-200">{l.reason || "—"}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Sec>
      <Sec title="Dispatch" step={3} accent="violet" Icon={Truck}>
        <div className="grid gap-3 sm:grid-cols-2">
          {kv("Method", draft.dispatchMethod ? dispatchMethodLabel(draft.dispatchMethod) : "")}{kv("Expected dispatch", draft.expectedDispatchDate ? fmtDate(draft.expectedDispatchDate) : "")}
          {kv("Vendor RMA no.", draft.rmaNumber)}{draft.dispatchMethod === "courier" && kv("Courier / tracking", [draft.courierName, draft.trackingNumber].filter(Boolean).join(" · "))}
          <div className="sm:col-span-2">{kv("Delivery address", draft.deliveryAddress)}</div><div className="sm:col-span-2"><div className="h-full rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5"><p className="text-[10.5px] font-medium uppercase tracking-wider text-amber-700">Internal notes</p><p className="mt-0.5 text-[13.5px] font-semibold text-amber-900">{draft.remarks || "—"}</p></div></div>
        </div>
      </Sec>
      <section className="grid gap-3 sm:grid-cols-4">
        {([["SKUs", totals.skus, "border-[#4361EE]/25 bg-[#EEF1FD] text-[#4361EE]"], ["Item lines", totals.items, "border-indigo-200 bg-indigo-50 text-indigo-700"], ["Quantity", totals.qty, "border-violet-200 bg-violet-50 text-violet-700"]] as const).map(([k, v, tone]) => (
          <div key={k} className={cn("rounded-2xl border p-4 shadow-card", tone)}><p className="text-[11px] font-semibold uppercase tracking-wider opacity-80">{k}</p><p className="mt-1 text-[24px] font-extrabold tabular-nums">{v}</p></div>
        ))}
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-card"><p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">Estimated return value</p><p className="mt-1 text-[24px] font-extrabold tabular-nums text-emerald-700">{formatINR(totals.total)}</p><p className="text-[11px] text-emerald-700/80">{formatINR(totals.value)} + {formatINR(totals.tax)} GST</p></div>
      </section>
      <p className="px-1 text-[12px] text-muted-foreground">No stock moves and nothing is posted to accounts when you submit. Items are reserved when the return is approved and leave stock when it is dispatched. <Link href="/inventory/vendor-returns" className="text-[#4361EE] hover:underline">Back to list</Link></p>
    </div>
  );
}

