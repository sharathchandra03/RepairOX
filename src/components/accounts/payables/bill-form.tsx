"use client";
/* Record a supplier document: PROFORMA (a payment request, not yet a liability), INVOICE (the liability) or
   CREDIT NOTE. Linked to the PO and the goods-received notes it covers, with a live PO · GRN · invoice check.
   An invoice can start from a proforma. Advances already paid for the PO / proforma and money paid earlier on
   the GRN are applied automatically so nothing is paid twice. */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileText, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePayables } from "@/lib/payables-context";
import { docValue } from "@/lib/inventory-ops";
import { SUPPLIER_DOC_ACCEPT, removeSupplierDoc, uploadSupplierDoc } from "@/lib/supplier-docs";
import {
  KIND_LABEL, dueDateFor, legacyGrnPaid, paymentUnallocated, threeWayMatch, validateBill, type BillKind, type SupplierBill,
} from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

export type BillPrefill = { settleAs?: "offset" | "refund"; kind?: BillKind; vendorName?: string; poRef?: string; grnRefs?: string[]; proformaId?: string; returnRef?: string; total?: number };
const day = (iso: string) => (iso ? iso.slice(0, 10) : "");
const num = (s: string) => (s === "" ? 0 : Number(s));

export function BillForm({ open, onClose, prefill, onSaved }: { open: boolean; onClose: () => void; prefill?: BillPrefill; onSaved?: (b: SupplierBill) => void }) {
  const { vendors, docs } = useInventoryOps();
  const { bills, payments, allocations, recordBill, recordPayment, allocate } = usePayables();
  const [kind, setKind] = useState<BillKind>("invoice");
  const [vendorName, setVendorName] = useState("");
  const [ref, setRef] = useState("");
  const [billDate, setBillDate] = useState(new Date().toISOString());
  const [dueDate, setDueDate] = useState("");
  const [dueTouched, setDueTouched] = useState(false);
  const [poRef, setPoRef] = useState("");
  const [grnRefs, setGrnRefs] = useState<string[]>([]);
  const [proformaId, setProformaId] = useState("");
  const [subtotal, setSubtotal] = useState("");
  const [tax, setTax] = useState("");
  const [total, setTotal] = useState("");
  const [notes, setNotes] = useState("");
  const [settleAs, setSettleAs] = useState<"offset" | "refund">("offset");
  const [carry, setCarry] = useState(true);
  const [useAdvance, setUseAdvance] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Reset from the prefill each time the form opens.
  useEffect(() => {
    if (!open) return;
    setKind(prefill?.kind ?? "invoice"); setVendorName(prefill?.vendorName ?? ""); setRef(""); setBillDate(new Date().toISOString()); setDueDate(""); setDueTouched(false);
    setPoRef(prefill?.poRef ?? ""); setGrnRefs(prefill?.grnRefs ?? []); setProformaId(prefill?.proformaId ?? "");
    setSubtotal(""); setTax(""); setTotal(prefill?.total ? String(prefill.total) : ""); setNotes(""); setSettleAs(prefill?.settleAs ?? "offset"); setCarry(true); setUseAdvance(true); setErrors({}); setFile(null);
  }, [open, prefill]);

  const vendor = vendors.find((v) => v.name === vendorName);
  const vendorPos = useMemo(() => docs.filter((d) => d.type === "purchase_order" && d.party === vendorName && d.status !== "cancelled" && d.status !== "draft"), [docs, vendorName]);
  const invoiced = useMemo(() => new Set(bills.filter((b) => b.kind === "invoice" && b.status !== "void").flatMap((b) => b.grnRefs)), [bills]);
  const vendorGrns = useMemo(() => docs.filter((d) => d.type === "grn" && d.status === "posted" && d.party === vendorName && (!poRef || d.ref === poRef || !d.ref) && !invoiced.has(d.id)), [docs, vendorName, poRef, invoiced]);
  const vendorProformas = useMemo(() => bills.filter((b) => b.kind === "proforma" && b.status === "open" && b.vendorName === vendorName), [bills, vendorName]);
  const po = docs.find((d) => d.id === poRef);
  const chosenGrns = vendorGrns.filter((g) => grnRefs.includes(g.id));
  const carryAmount = chosenGrns.reduce((n, g) => n + legacyGrnPaid(g), 0);

  // Advances already paid for this PO / proforma (held, not yet applied to an invoice).
  const advances = useMemo(() => payments.filter((p) => p.vendorName === vendorName && p.status === "posted" && paymentUnallocated(p, allocations) > 0 && ((poRef && p.poRef === poRef) || (proformaId && p.proformaId === proformaId))), [payments, allocations, vendorName, poRef, proformaId]);
  const advanceHeld = advances.reduce((n, p) => n + paymentUnallocated(p, allocations), 0);

  // Due date follows the supplier's payment terms until the user sets one.
  useEffect(() => { if (!dueTouched) setDueDate(dueDateFor(day(billDate), vendor?.paymentTerms)); }, [billDate, vendor?.paymentTerms, dueTouched]);
  // Total follows subtotal + tax until the user types a total.
  const [totalTouched, setTotalTouched] = useState(false);
  useEffect(() => { if (open) setTotalTouched(false); }, [open]);
  useEffect(() => { if (!totalTouched && (subtotal || tax)) setTotal(String(Math.round((num(subtotal) + num(tax)) * 100) / 100)); }, [subtotal, tax, totalTouched]);
  // Picking goods received fills the amount for an invoice.
  function toggleGrn(id: string) {
    const next = grnRefs.includes(id) ? grnRefs.filter((x) => x !== id) : [...grnRefs, id];
    setGrnRefs(next);
    if (kind === "invoice" && !totalTouched) { const v = vendorGrns.filter((g) => next.includes(g.id)).reduce((n, g) => n + docValue(g), 0); setTotal(v ? String(v) : ""); setSubtotal(""); setTax(""); }
  }
  const proformaPick = (id: string) => {
    setProformaId(id);
    const pf = bills.find((b) => b.id === id);
    if (pf) { setPoRef(pf.poRef); if (!totalTouched) setTotal(String(pf.total)); }
  };

  const match = kind === "invoice" && poRef ? threeWayMatch(po, docs.filter((d) => d.type === "grn" && d.ref === poRef), { total: num(total), grnRefs, poRef }) : null;

  async function save() {
    const draft = { kind, vendorName, supplierRef: ref, billDate: day(billDate), dueDate, subtotal, tax, total };
    const e = validateBill(draft, bills);
    setErrors(e);
    if (Object.keys(e).length) { toast.error("Please fix the highlighted fields."); return; }
    setSaving(true);
    let uploaded = "";
    try {
      if (file) {
        const up = await uploadSupplierDoc(file);
        if ("error" in up) { toast.error(up.error); return; }
        uploaded = up.path;
      }
      const bill = await recordBill({ kind, vendorId: vendor?.id ?? "", vendorName, supplierRef: ref.trim(), billDate: day(billDate), dueDate: kind === "credit_note" ? "" : dueDate, poRef, grnRefs: kind === "invoice" ? grnRefs : [],
        returnRef: prefill?.returnRef ?? "", proformaId: kind === "invoice" ? proformaId : "", subtotal: num(subtotal) || num(total) - num(tax), tax: num(tax), total: num(total), fileUrl: uploaded, notes, settleAs: kind === "credit_note" ? settleAs : "offset" });
      if (!bill) { if (uploaded) await removeSupplierDoc(uploaded); return; }
      let applied = 0;
      if (bill.kind === "invoice") {
        // 1) money already paid on these GRNs before this module existed
        if (carry && carryAmount > 0) {
          const amt = Math.min(carryAmount, bill.total);
          const p = await recordPayment({ vendorId: bill.vendorId, vendorName, amount: amt, mode: "other", note: `Carried over from payments recorded on ${grnRefs.join(", ")}`, allocations: [{ billId: bill.id, amount: amt }] });
          if (p) applied += amt;
        }
        // 2) advances paid for this PO / proforma
        if (useAdvance) {
          let left = bill.total - applied;
          for (const a of advances) {
            if (left <= 0.005) break;
            const take = Math.min(left, paymentUnallocated(a, allocations));
            if (take > 0 && (await allocate("payment", a.id, [{ billId: bill.id, amount: take }]))) { applied += take; left -= take; }
          }
        }
      }
      toast.success(`${bill.id} recorded${applied > 0 ? ` · ${formatINR(applied)} already paid applied` : ""}`);
      onSaved?.(bill); onClose();
    } finally { setSaving(false); }
  }

  const err = (k: string) => (errors[k] ? <p role="alert" className="mt-1 text-[12px] font-medium text-rose-600">{errors[k]}</p> : null);
  return (
    <RoxCenteredForm open={open} onClose={onClose} icon={FileText} width="max-w-3xl" title={`Record ${KIND_LABEL[kind].toLowerCase()}`}
      subtitle={kind === "proforma" ? "A request for payment. It is not owed until the tax invoice arrives." : kind === "invoice" ? "The supplier's tax invoice. This is what you owe." : "A reduction the supplier gives you, e.g. for returned goods."}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button><Button onClick={save} disabled={saving} loading={saving}>Record {KIND_LABEL[kind].toLowerCase()}</Button></div>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div><Label>Document type</Label>
          <Select className="mt-1.5 h-[36px]" value={kind} onChange={(e) => setKind(e.target.value as BillKind)} options={[{ label: "Supplier invoice", value: "invoice" }, { label: "Proforma invoice", value: "proforma" }, { label: "Credit note", value: "credit_note" }]} /></div>
        <div><Label>Supplier *</Label>
          <Select className="mt-1.5 h-[36px]" value={vendorName} onChange={(e) => { setVendorName(e.target.value); setPoRef(""); setGrnRefs([]); setProformaId(""); }} placeholder="Select supplier" options={vendors.filter((v) => v.active || v.name === vendorName).map((v) => ({ label: v.name, value: v.name }))} />{err("vendor")}</div>
        <div><Label>{kind === "credit_note" ? "Credit note no. (optional)" : "Supplier's document no. *"}</Label>
          <Input className="mt-1.5" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Number printed on their document" />{err("ref")}</div>
        <div><Label>Document date *</Label><div className="mt-1.5"><DateTimeField value={billDate} onChange={setBillDate} title="Document date" /></div>{err("date")}</div>

        {vendorName && kind !== "credit_note" && (
          <>
            <div><Label>Purchase order <span className="font-normal">(optional)</span></Label>
              <Select className="mt-1.5 h-[36px]" value={poRef} onChange={(e) => { setPoRef(e.target.value); setGrnRefs([]); }} placeholder={vendorPos.length ? "Select PO" : "No sent POs for this supplier"} options={[{ label: "None", value: "" }, ...vendorPos.map((p) => ({ label: `${p.id} · ${formatINR(docValue(p))}`, value: p.id }))]} /></div>
            {kind === "invoice" && (
              <div><Label>From proforma <span className="font-normal">(optional)</span></Label>
                <Select className="mt-1.5 h-[36px]" value={proformaId} onChange={(e) => proformaPick(e.target.value)} placeholder={vendorProformas.length ? "Select proforma" : "No open proformas"} options={[{ label: "None", value: "" }, ...vendorProformas.map((p) => ({ label: `${p.supplierRef || p.id} · ${formatINR(p.total)}`, value: p.id }))]} /></div>
            )}
          </>
        )}
      </div>

      {vendorName && kind === "invoice" && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5"><Label>Goods received this invoice covers</Label><InfoHint>Tick the goods-received notes (and direct purchases) the supplier is billing you for. Their value fills the amount and is checked against the invoice.</InfoHint></div>
          {vendorGrns.length === 0 ? <p className="rounded-xl border border-dashed border-input px-3 py-3 text-[12.5px] text-muted-foreground">No received goods waiting for an invoice from {vendorName}. You can still record the invoice and link goods later.</p> : (
            <ul className="max-h-40 divide-y divide-border overflow-auto rounded-xl border border-border">
              {vendorGrns.map((g) => (
                <li key={g.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                  <Checkbox checked={grnRefs.includes(g.id)} onChange={() => toggleGrn(g.id)} aria-label={`Include ${g.id}`} />
                  <span className="font-semibold text-[#4361EE]">{g.id}</span><span className="text-muted-foreground">{g.ref || "Direct purchase"}</span>
                  <span className="ml-auto font-semibold tabular-nums">{formatINR(docValue(g))}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div><Label>Subtotal (₹)</Label><Input className="mt-1.5" inputMode="decimal" value={subtotal} onChange={(e) => setSubtotal(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" /></div>
        <div><Label>GST (₹)</Label><Input className="mt-1.5" inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0" /></div>
        <div className="sm:col-span-2"><Label>Total (₹) *</Label><Input className="mt-1.5 font-semibold" inputMode="decimal" value={total} onChange={(e) => { setTotalTouched(true); setTotal(e.target.value.replace(/[^0-9.]/g, "")); }} placeholder="0" />{err("total")}</div>
        {kind !== "credit_note" && <div className="sm:col-span-2"><Label>{kind === "proforma" ? "Pay by" : "Due date"}</Label><div className="mt-1.5"><DateTimeField value={dueDate} onChange={(v) => { setDueTouched(true); setDueDate(day(v)); }} title="Due date" /></div>{err("due")}
          {vendor?.paymentTerms && <p className="mt-1 text-[11.5px] text-muted-foreground">From payment terms: {vendor.paymentTerms}</p>}</div>}
        {kind === "credit_note" && (
          <div className="sm:col-span-4"><Label>How will this credit be settled?</Label>
            <Select className="mt-1.5 h-[36px]" value={settleAs} onChange={(e) => setSettleAs(e.target.value as "offset" | "refund")}
              options={[{ label: "Reduce what I owe: apply it to a supplier invoice", value: "offset" }, { label: "Supplier pays me back in money (refund)", value: "refund" }]} /></div>
        )}
        <div className="sm:col-span-4"><Label>Attach the supplier's document <span className="font-normal">(PDF or photo, optional)</span></Label>
          <div className="mt-1.5 flex items-center gap-2">
            <input ref={fileRef} type="file" accept={SUPPLIER_DOC_ACCEPT} className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
            <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => fileRef.current?.click()}><Paperclip className="h-4 w-4" />{file ? "Change file" : "Choose file"}</Button>
            {file && <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-[#EEF1FD] px-3 py-1 text-[12px] font-medium text-[#4361EE]"><span className="truncate">{file.name}</span><button type="button" aria-label="Remove file" onClick={() => setFile(null)}><X className="h-3.5 w-3.5" /></button></span>}
          </div></div>
        <div className={kind === "credit_note" ? "sm:col-span-4" : "sm:col-span-2"}><Label>Notes <span className="font-normal">(optional)</span></Label><Textarea className="mt-1.5 min-h-[40px]" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      </div>

      {match && num(total) > 0 && (
        <div className="space-y-1.5 rounded-xl border border-border bg-muted/30 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">PO · goods received · invoice</p>
          <div className="grid grid-cols-3 gap-3 text-[13px]"><div><p className="text-[11px] text-muted-foreground">Ordered</p><b className="tabular-nums">{formatINR(match.ordered)}</b></div>
            <div><p className="text-[11px] text-muted-foreground">Received</p><b className="tabular-nums">{formatINR(match.received)}</b></div><div><p className="text-[11px] text-muted-foreground">Invoiced</p><b className="tabular-nums">{formatINR(match.invoiced)}</b></div></div>
          {match.flags.map((f, i) => (
            <p key={i} className={cn("flex items-start gap-1.5 text-[12.5px] font-medium", f.level === "ok" ? "text-emerald-700" : f.level === "warn" ? "text-amber-700" : "text-rose-700")}>
              {f.level === "ok" ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}{f.text}</p>
          ))}
        </div>
      )}

      {kind === "invoice" && (carryAmount > 0 || advanceHeld > 0) && (
        <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-[13px]">
          {carryAmount > 0 && <label className="flex items-center gap-2"><Checkbox checked={carry} onChange={setCarry} aria-label="Carry over earlier payment" />Already paid {formatINR(carryAmount)} on these goods-received notes. Count it against this invoice.</label>}
          {advanceHeld > 0 && <label className="flex items-center gap-2"><Checkbox checked={useAdvance} onChange={setUseAdvance} aria-label="Apply advance" />Advance of {formatINR(advanceHeld)} was paid for {proformaId ? "this proforma" : poRef}. Apply it to this invoice.</label>}
        </div>
      )}
    </RoxCenteredForm>
  );
}
