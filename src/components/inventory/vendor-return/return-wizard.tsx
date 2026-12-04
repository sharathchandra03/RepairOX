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
import {
  AlertTriangle, Building2, Check, CheckCircle2, ChevronRight, ClipboardList, Package, Pencil, Phone, Plus, Search, Send, Trash2, Truck, Undo2,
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
import { AddVendorLink, AddVendorModal } from "@/components/inventory/add-vendor-modal";
import { useInventoryScope } from "@/components/inventory/inv-ui";
import { EvidencePicker } from "@/components/inventory/loss-damage/ld-ui";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useVendorReturn } from "@/lib/use-vendor-return";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { availableStock } from "@/lib/inventory-analytics";
import { DOC_META, type InvDoc, type Vendor } from "@/lib/inventory-ops";
import {
  PRIMARY_REASONS, RESOLUTIONS, DISPATCH_METHODS, STEPS, batchCandidates, batchToLine, defaultLineReason, dispatchMethodLabel, docToDraft, draftToData,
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
  const [vendorOpen, setVendorOpen] = useState(false);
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
      setReached(4);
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
    const n = Math.min(step + 1, 4);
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
      if (await ops.saveDoc(doc)) { setDirty(false); toast.success(`${doc.id} saved as draft`); router.push(`/inventory/docs/${doc.id}`); }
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
    return (
      <div className="mx-auto max-w-xl space-y-6 py-10 text-center">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-9 w-9" /></span>
        <div>
          <h1 className="font-display text-2xl font-extrabold">Purchase return created</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{done.status === "pending_approval" ? "It is waiting for approval. No stock has moved yet." : "Items are reserved for the vendor. Stock leaves when you mark it dispatched."}</p>
        </div>
        <div className={cn(card, "grid grid-cols-2 gap-x-6 gap-y-3 text-left text-[13px]")}>
          <div><p className="text-[11px] text-muted-foreground">Reference</p><p className="font-bold text-[#4361EE]">{done.id}</p></div>
          <div><p className="text-[11px] text-muted-foreground">Status</p><p className="font-semibold">{st}</p></div>
          <div><p className="text-[11px] text-muted-foreground">Vendor</p><p className="font-semibold">{done.vendor}</p></div>
          <div><p className="text-[11px] text-muted-foreground">Items</p><p className="font-semibold tabular-nums">{done.items}</p></div>
          <div className="col-span-2"><p className="text-[11px] text-muted-foreground">Estimated return value (incl. GST)</p><p className="text-lg font-extrabold tabular-nums">{formatINR(done.value)}</p></div>
        </div>
        <div className="flex justify-center gap-3">
          <Button onClick={() => router.push(`/inventory/docs/${done.id}`)}>View purchase return</Button>
          <Button variant="outline" onClick={reset}>Create another return</Button>
        </div>
      </div>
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
          const complete = i < step || (i <= reached && i !== step && Object.keys(validateStep(i, draft)).length === 0 && i < 4);
          const current = i === step;
          return (
            <li key={label} className="flex min-w-0 flex-1 items-center">
              <button type="button" onClick={() => go(i)} disabled={i > reached} aria-current={current ? "step" : undefined}
                className={cn("flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3 py-2 text-left transition", current ? "bg-[#EEF1FD]" : "hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent")}>
                <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-bold", current ? "bg-[#4361EE] text-white" : complete ? "bg-emerald-500 text-white" : "bg-muted text-muted-foreground")}>
                  {complete && !current ? <Check className="h-4 w-4" /> : i + 1}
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
          {step === 0 && <StepVendor draft={draft} errors={errors} vendors={ops.vendors} docs={ops.docs} onPick={chooseVendor} onPatch={patch} onAdd={() => setVendorOpen(true)} onClear={() => (draft.lines.length ? setPendingVendor({ id: "", name: "" } as Vendor) : patch({ vendorId: "", vendorName: "", purchaseRefs: [] }))} vendor={vendor} />}
          {step === 1 && <StepReason draft={draft} errors={errors} onPatch={patch} />}
          {step === 2 && <StepItems draft={draft} errors={errors} onPatch={patch} />}
          {step === 3 && <StepDispatch draft={draft} errors={errors} onPatch={patch} totals={totals} />}
          {step === 4 && <StepReview draft={draft} vendor={vendor} totals={totals} onEdit={go} />}

          {/* Sticky footer */}
          <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-[0_-8px_24px_-16px_rgba(20,30,80,0.25)] backdrop-blur">
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => (step === 0 ? (dirty ? setLeaveOpen(true) : router.push("/inventory/vendor-returns")) : go(step - 1))} disabled={busy}>{step === 0 ? "Cancel" : "Back"}</Button>
              {draft.vendorName && step < 4 && <Button variant="ghost" onClick={saveDraft} disabled={busy}>Save as draft</Button>}
            </div>
            {step < 4 ? (
              <Button onClick={next} disabled={busy} className="gap-2">Continue<ChevronRight className="h-4 w-4" /></Button>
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

      <AddVendorModal open={vendorOpen} onClose={() => setVendorOpen(false)} onSaved={(v) => chooseVendor(v)} />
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
    <div className="flex items-start gap-3">
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{k}</p>
        <p className={cn("break-words text-[13.5px] leading-snug", empty ? "font-medium text-muted-foreground/70" : "font-semibold text-foreground")}>{v}</p>
      </div>
    </div>
  );
  const stat = (k: string, v: number) => (
    <div className="rounded-xl border border-border bg-muted/20 px-3 py-2.5 text-center">
      <p className="text-lg font-extrabold tabular-nums leading-none text-foreground">{v}</p>
      <p className="mt-1 text-[10.5px] font-medium text-muted-foreground">{k}</p>
    </div>
  );
  const line = (k: string, v: string) => (
    <div className="flex items-center justify-between text-[13px]"><span className="text-muted-foreground">{k}</span><span className="font-semibold tabular-nums">{v}</span></div>
  );
  return (
    <div className={cn(card, "space-y-4")} aria-live="polite">
      <div className="flex items-center gap-2.5 border-b border-border/70 pb-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><ClipboardList className="h-4 w-4" /></span>
        <h3 className="text-[13px] font-bold uppercase tracking-wider text-foreground">Return summary</h3>
      </div>
      <div className="space-y-3.5">
        {row(<Building2 className="h-3.5 w-3.5" />, "Vendor", draft.vendorName || "Not selected", !draft.vendorName)}
        {row(<Undo2 className="h-3.5 w-3.5" />, "Reason", draft.primaryReason ? reasonLabel(draft.primaryReason) : "Not chosen yet", !draft.primaryReason)}
        {draft.secondaryReason && row(<Pencil className="h-3.5 w-3.5" />, "Detail", draft.secondaryReason)}
        {row(<CheckCircle2 className="h-3.5 w-3.5" />, "Resolution", draft.resolution ? resolutionLabel(draft.resolution) : "Not chosen yet", !draft.resolution)}
      </div>
      <div className="grid grid-cols-3 gap-2">{stat("SKUs", totals.skus)}{stat("Item IDs", units)}{stat("Quantity", totals.qty)}</div>
      <div className="space-y-2 border-t border-border pt-3.5">
        {line("Original purchase value", formatINR(totals.value))}
        {line("GST", formatINR(totals.tax))}
        <div className="mt-1 flex items-center justify-between rounded-xl bg-[#EEF1FD] px-3.5 py-3">
          <span className="flex items-center gap-1 text-[13px] font-semibold text-[#2B3553]">Estimated return value
            <InfoHint>Estimate from the original purchase cost. The vendor&apos;s approved credit or refund is recorded at settlement.</InfoHint>
          </span>
          <span className="text-xl font-extrabold tabular-nums text-[#4361EE]">{formatINR(totals.total)}</span>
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
function StepVendor({ draft, errors, vendors, docs, vendor, onPick, onPatch, onAdd, onClear }: {
  draft: ReturnDraft; errors: StepErrors; vendors: Vendor[]; docs: InvDoc[]; vendor?: Vendor;
  onPick: (v: Vendor) => void; onPatch: (p: Partial<ReturnDraft>) => void; onAdd: () => void; onClear: () => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return vendors.filter((v) => v.active && (!s || `${v.name} ${v.id} ${v.phone} ${v.contactPerson} ${v.gstNumber}`.toLowerCase().includes(s))).slice(0, 30);
  }, [vendors, q]);
  const refs = useMemo(() => purchaseRefsFor(draft.vendorName, docs), [draft.vendorName, docs]);
  const toggleRef = (id: string) => onPatch({ purchaseRefs: draft.purchaseRefs.includes(id) ? draft.purchaseRefs.filter((x) => x !== id) : [...draft.purchaseRefs, id] });
  return (
    <section className={cn(card, "space-y-5")}>
      <div>
        <h2 className="flex items-center gap-2 text-[15px] font-bold"><Building2 className="h-4 w-4 text-[#4361EE]" />Which vendor are you returning stock to?</h2>
        <p className="mt-1 text-[12.5px] text-muted-foreground">Only items bought from this vendor can be returned. Stock from another vendor is never offered.</p>
      </div>
      {!draft.vendorName ? (
        <div className="relative">
          <div className="flex items-center justify-between"><Label htmlFor="vr-vendor">Vendor</Label><AddVendorLink onClick={onAdd} /></div>
          <div className="mt-1.5">
            <Input id="vr-vendor" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} autoComplete="off" iconLeft={<Search className="h-4 w-4" />}
              placeholder="Search vendors…" animatedPrefix="Search by " animatedWords={["vendor name", "vendor ID", "mobile number", "contact person", "GSTIN"]} aria-expanded={open} aria-controls="vr-vendor-list" />
          </div>
          {open && (
            <ul id="vr-vendor-list" role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-border bg-card p-1 shadow-lg">
              {list.length === 0 && <li className="px-3 py-4 text-center text-[13px] text-muted-foreground">No vendor matches “{q}”.</li>}
              {list.map((v) => (
                <li key={v.id} role="option" aria-selected={false}>
                  <button type="button" onClick={() => { onPick(v); setOpen(false); setQ(""); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-[#EEF1FD]">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[11px] font-bold text-[#4361EE]">{v.name.charAt(0).toUpperCase()}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{v.name}</span><span className="block truncate text-[11.5px] text-muted-foreground">{[v.id, v.contactPerson, v.phone, v.gstNumber].filter(Boolean).join(" · ")}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {err(errors.vendor)}
        </div>
      ) : (
        <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-[#F7F9FF] p-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#4361EE] text-white"><Building2 className="h-5 w-5" /></span>
            <div className="min-w-0 text-[13px]">
              <p className="text-[15px] font-bold">{draft.vendorName}</p>
              <p className="text-muted-foreground">{vendor?.id ?? draft.vendorId}{vendor?.contactPerson ? ` · ${vendor.contactPerson}` : ""}</p>
              <div className="mt-2 grid gap-x-8 gap-y-1 sm:grid-cols-2">
                <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5 text-muted-foreground" />{vendor?.phone || "—"}</span>
                <span>GSTIN: <b>{vendor?.gstNumber || "—"}</b></span>
                <span className="sm:col-span-2 text-muted-foreground">{vendor?.address || "No address on file"}</span>
              </div>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={onClear}>Change</Button>
        </div>
      )}

      {draft.vendorName && (
        <div>
          <div className="flex items-center gap-1.5"><Label>Original purchase reference <span className="font-normal">(optional)</span></Label>
            <InfoHint>Pick one or more purchases to limit the items you can return to those deliveries. Leave empty to return eligible items from any purchase by this vendor; each item keeps its own purchase reference.</InfoHint></div>
          {refs.length === 0 ? <p className="mt-2 text-[12.5px] text-muted-foreground">No purchase documents found for this vendor. You can still return items received from them.</p> : (
            <div className="mt-2 flex flex-wrap gap-2">
              {refs.map((r) => {
                const on = draft.purchaseRefs.includes(r.id);
                return (
                  <button key={r.id} type="button" onClick={() => toggleRef(r.id)} aria-pressed={on}
                    className={cn("flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12.5px] transition", on ? "border-[#4361EE] bg-[#EEF1FD] font-semibold text-[#4361EE]" : "border-input bg-card hover:border-[#4361EE]/50")}>
                    {on && <Check className="h-3.5 w-3.5" />}<b>{r.id}</b><span className="text-muted-foreground">{r.label} · {fmtDate(r.date)}</span>
                  </button>
                );
              })}
              {draft.purchaseRefs.length > 0 && <button type="button" className="text-[12px] font-medium text-[#4361EE] hover:underline" onClick={() => onPatch({ purchaseRefs: [] })}>Clear</button>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* ── Step 2: reason ─────────────────────────────────────────────────────── */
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
        {PRIMARY_REASONS.map((r) => {
          const on = pr === r.value;
          return (
            <button key={r.value} type="button" role="radio" aria-checked={on} onClick={() => onPatch({ primaryReason: r.value, secondaryReason: "" })}
              className={cn("flex items-start gap-3 rounded-xl border-[1.5px] p-3.5 text-left transition", on ? "border-[#4361EE] bg-[#EEF1FD]" : "border-border hover:border-[#4361EE]/50")}>
              <span className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border-2", on ? "border-[#4361EE]" : "border-zinc-300")}>{on && <span className="h-2 w-2 rounded-full bg-[#4361EE]" />}</span>
              <span><span className="block text-[13.5px] font-semibold">{r.label}</span><span className="block text-[12px] text-muted-foreground">{r.hint}</span></span>
            </button>
          );
        })}
      </div>
      {err(errors.primaryReason)}

      {pr && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {sec.length > 0 && (
            <div><Label>Specific reason</Label>
              <Select className="mt-1.5 h-[36px]" value={draft.secondaryReason} onChange={(e) => onPatch({ secondaryReason: e.target.value })} placeholder="Select…" options={sec.map((s) => ({ label: s, value: s }))} />
              {err(errors.secondaryReason)}</div>
          )}
          <div className={sec.length === 0 ? "sm:col-span-2" : "sm:col-span-2"}>
            <Label>{pr === "other" ? "Describe the reason" : "Additional details"}{pr !== "other" && <span className="font-normal"> (optional)</span>}</Label>
            <Textarea className="mt-1.5" value={draft.description} onChange={(e) => onPatch({ description: e.target.value })} placeholder="Anything the vendor or approver should know" />
            {err(errors.description)}
          </div>
          {showInspection && (
            <>
              <div className="sm:col-span-2">
                <Label>Defect / damage description{needsDefectDetail(pr) && <span className="text-rose-600"> *</span>}</Label>
                <Textarea className="mt-1.5" value={draft.defectDescription} onChange={(e) => onPatch({ defectDescription: e.target.value })} placeholder="What is wrong with the item?" />
                {err(errors.defectDescription)}
              </div>
              <div><Label>Inspection remarks <span className="font-normal">(optional)</span></Label>
                <Input className="mt-1.5" value={draft.inspectionRemarks} onChange={(e) => onPatch({ inspectionRemarks: e.target.value })} placeholder="Findings from our inspection" /></div>
              <div><Label>Inspection status <span className="font-normal">(optional)</span></Label>
                <Select className="mt-1.5 h-[36px]" value={draft.inspectionStatus} onChange={(e) => onPatch({ inspectionStatus: e.target.value as ReturnDraft["inspectionStatus"] })} placeholder="Select…"
                  options={[{ label: "Inspection pending", value: "pending" }, { label: "Inspected", value: "inspected" }, { label: "Not required", value: "not_required" }]} /></div>
              {isWarrantyReason(pr) && (
                <div><Label>Warranty eligibility <span className="text-rose-600">*</span></Label>
                  <Select className="mt-1.5 h-[36px]" value={draft.warrantyEligibility} onChange={(e) => onPatch({ warrantyEligibility: e.target.value as ReturnDraft["warrantyEligibility"] })} placeholder="Select…"
                    options={[{ label: "Under warranty", value: "yes" }, { label: "Warranty expired", value: "no" }, { label: "Not sure", value: "unknown" }]} />
                  {err(errors.warrantyEligibility)}
                  {draft.warrantyEligibility === "no" && <p className="mt-1 text-[12px] font-medium text-amber-700">The vendor may reject an expired-warranty claim.</p>}</div>
              )}
              <div className="sm:col-span-2"><Label>Photos or documents <span className="font-normal">(up to 5)</span></Label>
                <div className="mt-1.5"><EvidencePicker photos={draft.attachments} onChange={(a) => onPatch({ attachments: a })} max={5} /></div></div>
            </>
          )}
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
  const reasonOptions = (cur: string) => [...new Set([cur, reason, ...PRIMARY_REASONS.map((r) => r.label)].filter(Boolean))].map((r) => ({ label: r, value: r }));

  return (
    <div className="space-y-5">
      <section className={cn(card, "space-y-4")}>
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-bold"><Package className="h-4 w-4 text-[#4361EE]" />Select the exact items to return</h2>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Showing only stock bought from <b>{draft.vendorName}</b>{draft.purchaseRefs.length ? ` on ${draft.purchaseRefs.join(", ")}` : ""}. Pick a SKU, tick the Item IDs, add them, then pick another SKU. Your cart is kept.</p>
        </div>
        <label className="flex items-center gap-2 text-[12.5px]"><Checkbox checked={unlinked} onChange={setUnlinked} aria-label="Include items with no supplier on record" />
          Also show normal inventory with no supplier on record <InfoHint>Items that are linked to a different vendor are never shown. Items with no vendor anywhere (opening stock, imports) can be returned here; they have no purchase reference.</InfoHint></label>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
          {/* SKU list */}
          <div className="min-w-0 rounded-xl border-2 border-zinc-300 bg-card p-3">
            <Input value={q} onChange={(e) => setQ(e.target.value)} iconLeft={<Search className="h-4 w-4" />} aria-label="Search SKUs" placeholder="Search SKU, name, brand, barcode…"
              animatedPrefix="Search by " animatedWords={["SKU", "item name", "category", "brand", "barcode", "Item ID"]} />
            <ul className="mt-2 max-h-[460px] min-h-[300px] space-y-2 overflow-auto pr-1" aria-label="Eligible SKUs">
              {skus.length === 0 && <li className="rounded-xl border border-dashed border-border p-6 text-center text-[13px] text-muted-foreground">{units.length + batches.length === 0 ? `No stock linked to ${draft.vendorName} was found. Items are matched through their receiving documents (GRN / Direct Purchase) or the supplier list on the item.` : "No SKU matches your search."}</li>}
              {skus.map((e) => {
                const elig = e.units.filter((u) => u.eligible).length + e.batches.reduce((n, b) => n + b.maxQty, 0);
                const on = e.item.id === sku;
                return (
                  <li key={e.item.id}>
                    <button type="button" onClick={() => { setSku(e.item.id); setPicked(new Set()); }} aria-pressed={on}
                      className={cn("w-full rounded-xl border p-3 text-left transition", on ? "border-[#4361EE] bg-[#EEF1FD]" : "border-border hover:border-[#4361EE]/50")}>
                      <p className="truncate text-[13px] font-semibold">{e.item.name}</p>
                      <p className="truncate text-[11.5px] text-muted-foreground">{e.item.id} · {e.item.store || "—"}</p>
                      <div className="mt-1.5 flex gap-3 text-[11.5px]"><span><b className={elig ? "text-emerald-600" : "text-rose-600"}>{elig}</b> returnable</span><span>Available <b>{availableStock(e.item)}</b></span></div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          {/* Items of the chosen SKU */}
          <div className="min-w-0 rounded-xl border-2 border-zinc-300 bg-card">
            {!active ? <p className="grid h-full min-h-[360px] place-items-center p-6 text-center text-[13px] text-muted-foreground">Choose a SKU to see its individual items.</p> : (
              <div>
                <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2.5">
                  <p className="min-w-0 flex-1 break-words text-[13px] font-semibold leading-snug">{active.item.name}</p>
                  {active.units.length > 0 && (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button size="sm" variant="outline" disabled={eligibleUnits.length === 0} onClick={() => setPicked(new Set(eligibleUnits.map((u) => u.serial.id)))}>Select all ({eligibleUnits.length})</Button>
                      <Button size="sm" disabled={picked.size === 0} onClick={() => addUnits(eligibleUnits.filter((u) => picked.has(u.serial.id)))}><Plus className="h-3.5 w-3.5" />Add {picked.size || ""} to return</Button>
                    </div>
                  )}
                </div>
                {active.units.length > 0 && (
                  <div className="max-h-[460px] overflow-auto">
                    <table className="w-full min-w-[640px] text-[13px]">
                      <thead className="sticky top-0 bg-[#EEF1FD]"><tr><th className="w-9 px-3 py-2" /><th className={TH}>Item ID</th><th className={TH}>Purchase</th><th className={cn(TH, "text-right")}>Cost</th><th className={TH}>Warranty</th><th className={TH}>Condition</th></tr></thead>
                      <tbody>
                        {active.units.map((u) => {
                          const added = inCart.has(u.serial.id);
                          return (
                            <tr key={u.serial.id} className={cn("border-t border-border", !u.eligible && "bg-muted/30 text-muted-foreground")}>
                              <td className="px-3 py-3.5"><Checkbox checked={added || picked.has(u.serial.id)} disabled={!u.eligible || added} aria-label={`Select ${u.serial.unitCode}`}
                                onChange={(on) => setPicked((p) => { const n = new Set(p); if (on) n.add(u.serial.id); else n.delete(u.serial.id); return n; })} /></td>
                              <td className="px-3 py-3.5"><p className="whitespace-nowrap font-semibold text-foreground">{u.serial.unitCode}</p>{u.serial.serial && <p className="text-[11px]">S/N {u.serial.serial}</p>}
                                {!u.eligible && <p className="text-[11px] font-medium text-rose-600">{u.reason}</p>}{u.warning && <p className="text-[11px] font-medium text-amber-700">{u.warning}</p>}{added && <p className="text-[11px] font-medium text-emerald-600">In return</p>}</td>
                              <td className="whitespace-nowrap px-3 py-3.5"><p>{u.purchase.ref || "—"}</p><p className="text-[11px]">{fmtDate(u.purchase.date)}</p></td>
                              <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums">{u.purchase.cost != null ? formatINR(u.purchase.cost) : "—"}</td>
                              <td className="min-w-[150px] px-3 py-3.5">{u.warranty}</td>
                              <td className="whitespace-nowrap px-3 py-3.5">{u.serial.condition || u.item.condition || "—"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {active.batches.length > 0 && (
                  <div className="divide-y divide-border">
                    {active.batches.map((b) => {
                      const key = `${b.item.id}|${b.purchase.ref}`;
                      const have = draft.lines.find((l) => !l.unit && l.itemId === b.item.id && l.purchaseRef === b.purchase.ref)?.qty ?? 0;
                      return (
                        <div key={key} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-[12.5px]">
                          <div><p className="font-semibold">{b.purchase.ref || "No purchase record"} <span className="font-normal text-muted-foreground">{b.purchase.date ? `· ${fmtDate(b.purchase.date)}` : "· opening / imported stock"}</span></p>
                            <p className="text-muted-foreground">Cost {b.purchase.cost != null ? formatINR(b.purchase.cost) : "—"} · up to <b>{b.maxQty}</b> returnable{have ? ` · ${have} in return` : ""}</p>
                            {!b.eligible && <p className="font-medium text-rose-600">{b.reason}</p>}</div>
                          <div className="flex items-center gap-2">
                            <input type="number" min={1} max={b.maxQty - have} value={qty[key] ?? ""} onChange={(e) => setQty((p) => ({ ...p, [key]: e.target.value }))} disabled={!b.eligible}
                              aria-label={`Quantity from ${b.purchase.ref || "stock without a purchase record"}`} placeholder="Qty" className="h-[32px] w-20 rounded-lg border border-input bg-card px-2 text-right tabular-nums outline-none focus:border-[#4361EE] disabled:opacity-50" />
                            <Button size="sm" disabled={!b.eligible} onClick={() => addBatch(b)}><Plus className="h-3.5 w-3.5" />Add</Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Persistent return cart */}
      <section className={cn(card, "space-y-3")}>
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wider"><Undo2 className="h-4 w-4 text-[#4361EE]" />Return cart</h3>
          <p className="text-[12.5px] text-muted-foreground">{draft.lines.length} line{draft.lines.length === 1 ? "" : "s"}</p>
        </div>
        {err(errors.lines)}
        {draft.lines.length === 0 ? <p className="rounded-xl border border-dashed border-border p-6 text-center text-[13px] text-muted-foreground">Nothing added yet.</p> : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[1240px] text-[13px]">
              <thead><tr className="bg-[#EEF1FD]"><th className="px-4 py-3.5 text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">SKU</th><th className="px-4 py-3.5 text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Item</th><th className="px-4 py-3.5 text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Item ID</th><th className="px-4 py-3.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Purchase</th><th className="px-4 py-3.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Cost</th><th className="px-4 py-3.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Condition</th><th className="px-4 py-3.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Reason</th><th className="px-4 py-3.5 text-center text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Warranty</th><th className="px-4 py-3.5 text-right text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">Action</th></tr></thead>
              <tbody>
                {draft.lines.map((l) => (
                  <FragmentRow key={l.key} open={remarkFor === l.key}
                    row={(
                      <tr className="border-t border-border align-top">
                        <td className="whitespace-nowrap px-4 py-4 font-medium">{l.itemId}</td>
                        <td className="min-w-[200px] px-4 py-4 font-medium" title={l.name}>{l.name}</td>
                        <td className="whitespace-nowrap px-4 py-4">{l.unit ? <b>{l.unit.unitCode}</b> : <span className="inline-flex items-center gap-1.5">Qty <input type="number" min={1} value={l.qty} aria-label={`Quantity of ${l.name}`} onChange={(e) => setLine(l.key as string, { qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} className="h-[28px] w-14 rounded-md border border-input bg-card px-1.5 text-right tabular-nums outline-none focus:border-[#4361EE]" /></span>}</td>
                        <td className="whitespace-nowrap px-4 py-4 text-center">{linePurchaseRef(l) || "—"}</td>
                        <td className="whitespace-nowrap px-4 py-4 text-center tabular-nums">{l.unitCost != null ? formatINR(l.unitCost) : "—"}</td>
                        <td className="whitespace-nowrap px-4 py-4 text-center">{l.unit?.condition || "—"}</td>
                        <td className="min-w-[300px] px-4 py-4 text-center"><Select className="h-[36px] !border-rose-300 !bg-rose-50 font-semibold !text-rose-700 hover:!border-rose-400 [&_.rox-filled-text]:!text-rose-700 [&_span]:!text-center [&_span:last-child]:!text-rose-400" value={l.reason ?? ""} onChange={(e) => setLine(l.key as string, { reason: e.target.value })} options={reasonOptions(l.reason ?? "")} /></td>
                        <td className="min-w-[170px] px-4 py-4 text-center">{l.unit?.warranty || "—"}</td>
                        <td className="whitespace-nowrap px-4 py-4 text-right">
                          <button type="button" aria-label={`Edit remark for ${l.name}`} title="Inspection remark" onClick={() => setRemarkFor(remarkFor === l.key ? "" : (l.key as string))} className="mr-1 rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-[#4361EE]"><Pencil className="h-4 w-4" /></button>
                          <button type="button" aria-label={`Remove ${l.name}`} title="Remove" onClick={() => onPatch({ lines: draft.lines.filter((x) => x.key !== l.key) })} className="rounded-lg p-1.5 text-muted-foreground hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                        </td>
                      </tr>
                    )}
                    extra={l.unit ? (
                      <tr className="bg-muted/20"><td colSpan={9} className="px-4 py-3"><Input aria-label="Inspection remark" value={l.unit.inspection ?? ""} onChange={(e) => setLine(l.key as string, { unit: { ...(l.unit as NonNullable<typeof l.unit>), inspection: e.target.value } })} placeholder="Inspection remark for this item (optional)" /></td></tr>
                    ) : null} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
function FragmentRow({ row, extra, open }: { row: React.ReactNode; extra: React.ReactNode; open: boolean }) { return <>{row}{open && extra}</>; }

/* ── Step 4: resolution + dispatch ──────────────────────────────────────── */
function StepDispatch({ draft, errors, onPatch, totals }: { draft: ReturnDraft; errors: StepErrors; onPatch: (p: Partial<ReturnDraft>) => void; totals: ReturnType<typeof returnTotals> }) {
  const courier = draft.dispatchMethod === "courier";
  return (
    <div className="space-y-5">
      <section className={cn(card, "space-y-4")}>
        <div><h2 className="flex items-center gap-2 text-[15px] font-bold"><Undo2 className="h-4 w-4 text-[#4361EE]" />What do you want from the vendor?</h2>
          <p className="mt-1 text-[12.5px] text-muted-foreground">This is what you are asking for. The vendor may settle differently; that is recorded separately.</p></div>
        <div role="radiogroup" aria-label="Requested resolution" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {RESOLUTIONS.filter((r) => r.value !== "repair").map((r) => {
            const on = draft.resolution === r.value;
            return (
              <button key={r.value} type="button" role="radio" aria-checked={on} onClick={() => onPatch({ resolution: r.value as Resolution })}
                className={cn("flex items-start gap-3 rounded-xl border-[1.5px] p-3.5 text-left transition", on ? "border-[#4361EE] bg-[#EEF1FD]" : "border-border hover:border-[#4361EE]/50")}>
                <span className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border-2", on ? "border-[#4361EE]" : "border-zinc-300")}>{on && <span className="h-2 w-2 rounded-full bg-[#4361EE]" />}</span>
                <span><span className="block text-[13.5px] font-semibold">{r.label}</span><span className="block text-[12px] text-muted-foreground">{r.hint}</span></span>
              </button>
            );
          })}
        </div>
        {err(errors.resolution)}
      </section>

      <section className={cn(card, "space-y-4")}>
        <h2 className="flex items-center gap-2 text-[15px] font-bold"><Truck className="h-4 w-4 text-[#4361EE]" />Dispatch details</h2>
        <p className="-mt-2 text-[12.5px] text-muted-foreground">Tracking and final dispatch details can be added later, when the goods actually leave.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div><Label>Dispatch method <span className="text-rose-600">*</span></Label>
            <Select className="mt-1.5 h-[36px]" value={draft.dispatchMethod} onChange={(e) => onPatch({ dispatchMethod: e.target.value })} placeholder="Select…" options={DISPATCH_METHODS.map((m) => ({ label: m.label, value: m.value }))} />{err(errors.dispatchMethod)}</div>
          <div><Label>Expected dispatch date <span className="font-normal">(optional)</span></Label>
            <div className="mt-1.5"><DateTimeField value={draft.expectedDispatchDate} onChange={(v) => onPatch({ expectedDispatchDate: v })} placeholder="Pick date & time" title="Expected dispatch" /></div></div>
          <div><Label>Vendor RMA / authorization no. <span className="font-normal">(optional)</span></Label><Input className="mt-1.5" value={draft.rmaNumber} onChange={(e) => onPatch({ rmaNumber: e.target.value })} /></div>
          {courier && <div><Label>Courier name</Label><Input className="mt-1.5" value={draft.courierName} onChange={(e) => onPatch({ courierName: e.target.value })} /></div>}
          {courier && <div><Label>Tracking number <span className="font-normal">(optional)</span></Label><Input className="mt-1.5" value={draft.trackingNumber} onChange={(e) => onPatch({ trackingNumber: e.target.value })} /></div>}
          <div className="sm:col-span-2"><Label>Delivery address</Label><Textarea className="mt-1.5 min-h-[64px]" value={draft.deliveryAddress} onChange={(e) => onPatch({ deliveryAddress: e.target.value })} placeholder="Where the vendor receives the goods" /></div>
          <div className="sm:col-span-2"><Label>Internal remarks <span className="font-normal">(optional)</span></Label><Textarea className="mt-1.5 min-h-[64px]" value={draft.remarks} onChange={(e) => onPatch({ remarks: e.target.value })} /></div>
        </div>
      </section>

      <section className={cn(card, "space-y-2")}>
        <h3 className="text-[13px] font-bold uppercase tracking-wider">Estimated return value</h3>
        <div className="grid gap-1.5 text-[13px] sm:max-w-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">Original purchase value</span><b className="tabular-nums">{formatINR(totals.value)}</b></div>
          <div className="flex justify-between"><span className="text-muted-foreground">GST</span><b className="tabular-nums">{formatINR(totals.tax)}</b></div>
          <div className="flex justify-between border-t border-border pt-1.5"><span className="font-semibold">Estimated total</span><b className="tabular-nums">{formatINR(totals.total)}</b></div>
        </div>
        <p className="text-[12px] text-muted-foreground">Uses the cost recorded when each item was received, never today&apos;s price. The final vendor-approved credit or refund is entered at settlement.</p>
      </section>
    </div>
  );
}

/* ── Step 5: review ─────────────────────────────────────────────────────── */
function StepReview({ draft, vendor, totals, onEdit }: { draft: ReturnDraft; vendor?: Vendor; totals: ReturnType<typeof returnTotals>; onEdit: (n: number) => void }) {
  const Sec = ({ title, step, children }: { title: string; step: number; children: React.ReactNode }) => (
    <section className={cn(card, "space-y-3")}>
      <div className="flex items-center justify-between"><h3 className="text-[13px] font-bold uppercase tracking-wider">{title}</h3><button type="button" onClick={() => onEdit(step)} className="inline-flex items-center gap-1 text-[12px] font-medium text-[#4361EE] hover:underline"><Pencil className="h-3 w-3" />Edit</button></div>
      {children}
    </section>
  );
  const kv = (k: string, v: React.ReactNode) => <div className="border-b border-border/60 pb-2"><p className="text-[11px] text-muted-foreground">{k}</p><p className="text-[13px] font-medium">{v || "—"}</p></div>;
  const refs = [...new Set(draft.lines.map(linePurchaseRef).filter(Boolean))];
  return (
    <div className="space-y-5">
      <Sec title="Vendor" step={0}>
        <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {kv("Vendor", draft.vendorName)}{kv("Vendor ID", vendor?.id)}{kv("Contact", [vendor?.contactPerson, vendor?.phone].filter(Boolean).join(" · "))}{kv("GSTIN", vendor?.gstNumber)}
          <div className="sm:col-span-2">{kv("Original purchase references", refs.join(", "))}</div>
        </div>
      </Sec>
      <Sec title="Return details" step={1}>
        <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {kv("Primary reason", draft.primaryReason ? reasonLabel(draft.primaryReason) : "")}{kv("Specific reason", draft.secondaryReason)}
          {kv("Requested resolution", draft.resolution ? resolutionLabel(draft.resolution) : "")}{kv("Warranty", draft.warrantyEligibility === "yes" ? "Under warranty" : draft.warrantyEligibility === "no" ? "Expired" : draft.warrantyEligibility === "unknown" ? "Not sure" : "")}
          <div className="sm:col-span-2">{kv("Description", [draft.description, draft.defectDescription].filter(Boolean).join(" — "))}</div>
          {draft.inspectionRemarks && <div className="sm:col-span-2">{kv("Inspection remarks", draft.inspectionRemarks)}</div>}
        </div>
        {draft.attachments.length > 0 && <div className="flex gap-2">{draft.attachments.map((a, i) => /* eslint-disable-next-line @next/next/no-img-element */ <img key={i} src={a} alt={`Attachment ${i + 1}`} className="h-14 w-14 rounded-lg border border-border object-cover" />)}</div>}
      </Sec>
      <Sec title={`Selected inventory (${draft.lines.length})`} step={2}>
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
      <Sec title="Dispatch" step={3}>
        <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {kv("Method", draft.dispatchMethod ? dispatchMethodLabel(draft.dispatchMethod) : "")}{kv("Expected dispatch", draft.expectedDispatchDate ? fmtDate(draft.expectedDispatchDate) : "")}
          {kv("Vendor RMA no.", draft.rmaNumber)}{draft.dispatchMethod === "courier" && kv("Courier / tracking", [draft.courierName, draft.trackingNumber].filter(Boolean).join(" · "))}
          <div className="sm:col-span-2">{kv("Delivery address", draft.deliveryAddress)}</div><div className="sm:col-span-2">{kv("Internal remarks", draft.remarks)}</div>
        </div>
      </Sec>
      <section className={cn(card, "grid gap-3 sm:grid-cols-4")}>
        {[["SKUs", totals.skus], ["Item lines", totals.items], ["Quantity", totals.qty]].map(([k, v]) => <div key={String(k)}><p className="text-[11px] text-muted-foreground">{k}</p><p className="text-xl font-extrabold tabular-nums">{v}</p></div>)}
        <div><p className="text-[11px] text-muted-foreground">Estimated return value</p><p className="text-xl font-extrabold tabular-nums">{formatINR(totals.total)}</p><p className="text-[11px] text-muted-foreground">{formatINR(totals.value)} + {formatINR(totals.tax)} GST</p></div>
      </section>
      <p className="px-1 text-[12px] text-muted-foreground">No stock moves and nothing is posted to accounts when you submit. Items are reserved when the return is approved and leave stock when it is dispatched. <Link href="/inventory/vendor-returns" className="text-[#4361EE] hover:underline">Back to list</Link></p>
    </div>
  );
}

