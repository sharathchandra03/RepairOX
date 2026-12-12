"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Direct Purchase editor — stock bought from a supplier WITHOUT a Purchase Order.
   Same structure as the PO editor but only what a purchase counter needs:
     supplier · receiving details · items (search, or create a new inventory item
     on the spot and it is added to the list) · shipping / discount / totals.
   Two ways to save:
     Create                    → a plain direct purchase, numbered DP-0001 (Direct Purchase list only)
     Save with GRN      → also a GRN: shows in Receive Stock (GRN) and can be printed to share
   Both are `inventory_docs` rows of type "grn" with no PO reference (lib/direct-purchase.ts).
   Stock only moves when the purchase is saved to stock (a dialog asks on Save Stock; drafts can be saved later from the list). Create: /inventory/direct-purchase/new  Edit a draft: ?edit=GRN-0007
   ────────────────────────────────────────────────────────────────────────── */
import { LineItemsCard, LineItemsEmpty } from "@/components/inventory/line-items-card";
import { PriceSummary } from "@/components/inventory/price-summary";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calculator, Check, FileCheck2, Plus, PackagePlus, PackageCheck, Save, ShoppingCart, Trash2, Truck } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailHero, SummaryCard, ACCENT } from "@/components/common/detail-page";
import { NoPermission } from "@/components/common/no-permission";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { AddVendorLink, AddVendorModal } from "@/components/inventory/add-vendor-modal";
import { AddInventoryModal } from "@/components/inventory/add-inventory-modal";
import { InventorySearchBox } from "@/components/inventory/inventory-search-box";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useInventoryActions } from "@/lib/use-inventory-actions";
import { useInventoryScope } from "@/components/inventory/inv-ui";
import { useStoreSettings } from "@/lib/store-settings";
import { useStoreContext } from "@/lib/store-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { availableStock } from "@/lib/inventory-analytics";
import { computePoTotals, isIntraState, GST_RATES, type PoCharge, type PoDiscount } from "@/lib/purchase-order";
import type { DocLine, InvDoc } from "@/lib/inventory-ops";
import { prefixForKind, type PurchaseKind } from "@/lib/direct-purchase";
import { DOC_META } from "@/lib/inventory-ops";
import { SupplierSummary, SupplierSummaryPlaceholder } from "@/components/inventory/supplier-summary";
import { LogisticsPicker } from "@/components/inventory/logistics-picker";
import { cleanLogistics, emptyLogistics, readLogistics, type Logistics } from "@/lib/logistics";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import type { InventoryItem } from "@/lib/inventory-data";
import { cn, formatINR } from "@/lib/utils";
import { InventoryFinishScreen } from "@/components/inventory/finish-screen";
import { PrintReceiptLabelsDialog, useReceiptUnits } from "@/components/inventory/print-receipt-labels-dialog";
import { IndianRupee, Tags as TagsIcon, Printer as PrinterIcon, ClipboardList as ClipboardListIcon, Plus as PlusIcon, Package as PackageIcon } from "lucide-react";


type Line = DocLine & { unitCost: number; taxPct: number };
const inputCls = "h-[32px] w-full rounded-lg border border-input bg-card px-2 text-[13px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15";
const TH = "px-2 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]";

const NOTE_PHRASES = ["Goods received in good condition", "Box damaged, parts OK", "Some items short", "Bill to follow"];
function Card({ title, icon: Icon, accent, children, className, action }: {  action?: React.ReactNode; title: string; icon: React.ComponentType<{ className?: string }>; accent: keyof typeof ACCENT; children: React.ReactNode; className?: string }) {
  const a = ACCENT[accent];
  return (
    <section className={cn("relative flex min-w-0 flex-col overflow-hidden rounded-2xl border-[1.5px] border-border bg-card shadow-card", className)}>
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", a.bar)} />
      <div className="flex items-center justify-between gap-2.5 border-b border-border/70 px-5 py-3">
        <h2 className="flex items-center gap-2.5 text-[12.5px] font-bold uppercase tracking-wider">
          <span className={cn("grid h-7 w-7 place-items-center rounded-lg", a.chip)}><Icon className="h-4 w-4" /></span>{title}
        </h2>
        {action}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-5 text-[13px]">{children}</div>
    </section>
  );
}
function Row({ label, value, muted }: { label: string; value: number; muted?: boolean }) {
  return (
    <div className={cn("flex items-center justify-between", muted && "pl-3 text-[12.5px]")}>
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("tabular-nums", muted ? "text-muted-foreground" : "font-semibold")}>{formatINR(value)}</span>
    </div>
  );
}

export default function DirectPurchaseEditorPage() {
  const router = useRouter();
  const { can, currentUser } = usePermissions();
  const canPurchase = allow(can, CAP.inventory.purchase);
  const canCreateItem = allow(can, CAP.inventory.create);
  const { settings } = useStoreSettings();
  const { stores } = useStoreContext();
  const { vendors, getDoc, saveDoc, nextDocId, ready } = useInventoryOps();
  const { createDoc, runAction } = useInventoryActions();
  const [askPush, setAskPush] = useState<PurchaseKind | null>(null);
  const { inventory } = useInventoryScope();

  const [editId, setEditId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [vendorName, setVendorName] = useState("");
  const [billNo, setBillNo] = useState("");
  const [receivedBy, setReceivedBy] = useState("");
  const [receivedAt, setReceivedAt] = useState(() => new Date().toISOString());
  const [location, setLocation] = useState("");
  const [supplierAddress, setSupplierAddress] = useState("");
  const [logistics, setLogistics] = useState<Logistics>(emptyLogistics);
  const [lines, setLines] = useState<Line[]>([]);
  const [shipping, setShipping] = useState("");
  const [discount, setDiscount] = useState<PoDiscount>({ type: "amount", value: 0 });
  const [roundOff, setRoundOff] = useState(true);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ id: string; vendor: string; items: number; total: number; pushed: boolean } | null>(null);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const receipt = useReceiptUnits(done?.pushed ? done.id : null);
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [vendorOpen, setVendorOpen] = useState(false);

  useEffect(() => { setEditId(new URLSearchParams(window.location.search).get("edit")); }, []);
  // Opened from another screen (e.g. the invoice form's "Purchase Inventory")? Back and the finish screen return exactly there.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  useEffect(() => {
    const r = new URLSearchParams(window.location.search).get("returnTo");
    setReturnTo(r && r.startsWith("/") && !r.startsWith("//") ? r : null);
  }, []);
  const backHref = returnTo ?? "/inventory/direct-purchase";
  const backLabel = returnTo ? "Back to invoice" : "Back to Direct Purchase";
  const editing: InvDoc | undefined = editId ? getDoc(editId) : undefined;

  useEffect(() => {
    if (loaded || !ready || editId === null) return;
    if (editId && !editing) return;
    if (editing) {
      const d = editing.data;
      const str = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
      setVendorName(editing.party); setBillNo(str("billNo")); setReceivedBy(str("receivedBy"));
      if (str("receivedAt")) setReceivedAt(str("receivedAt"));
      setLogistics(readLogistics(editing.data)); setSupplierAddress(str("supplierAddress"));
      setLocation(str("deliveryLocation")); setNotes(str("notes"));
      let ch: PoCharge[] = [];
      try { ch = JSON.parse(str("extraCharges") || "[]"); } catch { ch = []; }
      setShipping(ch[0]?.amount ? String(ch[0].amount) : "");
      setDiscount({ type: d.discountType === "percent" ? "percent" : "amount", value: Number(d.discountValue ?? 0) });
      setRoundOff(d.roundOff === true);
      setLines(editing.lines.map((l) => ({ ...l, unitCost: l.unitCost ?? 0, taxPct: l.taxPct ?? 0 })));
    } else {
      setReceivedBy(currentUser?.name ?? "");
      setLocation(settings.storeName || stores[0]?.name || "");
    }
    setLoaded(true);
  }, [ready, editId, editing, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const vendor = vendors.find((v) => v.name === vendorName);
  const intra = isIntraState({ gstin: settings.registrationNumber, state: settings.state }, { gstin: vendor?.gstNumber, state: settings.state });
  const charges: PoCharge[] = useMemo(() => (Number(shipping) > 0 ? [{ label: "Shipping", amount: Number(shipping) }] : []), [shipping]);
  const totals = useMemo(() => computePoTotals(lines, { discount, charges, roundOff, intraState: intra }), [lines, discount, charges, roundOff, intra]);
  const docNo = editing?.id ?? nextDocId("grn", prefixForKind("direct"));
  const locations = useMemo(() => [...new Set([settings.storeName, ...stores.map((s) => s.name), ...inventory.map((i) => i.store)].filter(Boolean))].sort(), [settings.storeName, stores, inventory]);

  function lineFrom(it: InventoryItem, qty = 1): Line {
    return {
      itemId: it.id, name: it.name, qty, description: it.brandModel ?? "",
      hsn: it.hsnCode && it.hsnCode !== "—" ? it.hsnCode : "", uom: it.uom || "Piece",
      unitCost: it.costState === "configured" ? it.costPrice ?? 0 : 0, taxPct: Number(it.costTax ?? it.tax ?? 0),
    };
  }
  function addItem(it: InventoryItem) {
    setLines((p) => (p.some((l) => l.itemId === it.id) ? (toast.error(`${it.name} is already on this purchase`), p) : [...p, lineFrom(it)]));
  }
  const patch = (i: number, v: Partial<Line>) => setLines((p) => p.map((l, idx) => (idx === i ? { ...l, ...v } : l)));
  function openAdd(term = "") { setAddName(term); setAddOpen(true); }

  const invalidLine = lines.find((l) => !(Number.isInteger(l.qty) && l.qty > 0) || l.unitCost < 0);
  const canSave = !!vendorName && lines.length > 0 && !invalidLine && !saving;

  /** Validate first, then ask whether to add the stock now. */
  function ask(kind: PurchaseKind) {
    if (!canSave) { void save(kind); return; }   // save() shows the right validation message
    setAskPush(kind);
  }
  async function save(kind: PurchaseKind, push = false) {
    if (!canSave) {
      toast.error(!vendorName ? "Choose a supplier" : lines.length === 0 ? "Add at least one item" : "Each line needs a whole quantity above 0");
      return;
    }
    setSaving(true);
    try {
      const data: InvDoc["data"] = {
        ...(editing?.data ?? {}),
        purchaseKind: kind, billNo, receivedBy, receivedAt, deliveryLocation: location, notes, logistics: cleanLogistics(logistics), supplierAddress,
        extraCharges: JSON.stringify(charges), discountType: discount.type, discountValue: discount.value || 0, roundOff,
        subtotal: totals.subtotal, taxTotal: totals.tax, grandTotal: totals.grandTotal, taxMode: intra ? "CGST+SGST" : "IGST",
      };
      let doc: InvDoc | null;
      if (editing) {
        doc = { ...editing, party: vendorName, ref: "", lines, data };
        if (!(await saveDoc(doc))) doc = null;
      } else {
        doc = await createDoc("grn", { party: vendorName, ref: "", lines, data }, prefixForKind(kind));
      }
      if (doc) {
        let pushed = false;
        if (push) {
          const act = DOC_META.grn.actions("draft").find((a) => a.effect);
          // runAction posts the stock and shows its own success / error message; on failure the draft is kept.
          if (act) pushed = await runAction(doc, act);
          if (!pushed) toast.error(`${doc.id} was saved as a draft but could not be saved to stock. Save it from the list.`);
        } else toast.success(`${doc.id} saved as draft`);
        setDone({ id: doc.id, vendor: vendorName, items: lines.length, total: totals.grandTotal, pushed });
        if (typeof window !== "undefined") window.scrollTo({ top: 0 });
      }
    } finally { setSaving(false); }
  }

  if (done) return (
    <>
    <InventoryFinishScreen
      title={editing ? "Purchase updated" : "Direct purchase recorded"}
      subtitle={done.pushed ? "The stock has been added to your inventory." : "Saved as a draft. No stock is added until you save it to stock."}
      statusLabel={done.pushed ? "Added to stock" : "Draft"}
      stats={[{ label: "Reference", value: done.id, tone: "blue" }, { label: "Supplier", value: done.vendor, tone: "violet" }, { label: "Items", value: done.items, tone: "indigo" }]}
      value={{ label: "Purchase total (incl. GST)", amount: formatINR(done.total), icon: <IndianRupee className="h-5 w-5" /> }}
      actions={[
        { label: "View purchase", sub: "Open the full record", Icon: PackageIcon, primary: true, onClick: () => router.push(`/inventory/docs/${encodeURIComponent(done.id)}`) },
        ...(receipt.units > 0 ? [{ label: "Print labels", sub: `${receipt.units} unit label${receipt.units === 1 ? "" : "s"} ready`, Icon: TagsIcon, tone: "emerald" as const, onClick: () => setLabelsOpen(true) }] : []),
        { label: "Print purchase", sub: "A4 copy / save as PDF", Icon: PrinterIcon, tone: "sky", onClick: () => window.open(`/print/inventory/${encodeURIComponent(done.id)}`, "_blank") },
        returnTo
          ? { label: "Back to invoice", sub: "Continue where you left off", Icon: ClipboardListIcon, tone: "violet", onClick: () => router.push(returnTo) }
          : { label: "View all purchases", sub: "Back to the table", Icon: ClipboardListIcon, tone: "violet", onClick: () => router.push("/inventory/direct-purchase") },
        { label: "Record another", sub: "Start a new purchase", Icon: PlusIcon, tone: "emerald", onClick: () => { setDone(null); if (editing) router.push(returnTo ? `/inventory/direct-purchase/new?returnTo=${encodeURIComponent(returnTo)}` : "/inventory/direct-purchase/new"); else window.location.reload(); } },
      ]}
    />
    <PrintReceiptLabelsDialog open={labelsOpen} onClose={() => setLabelsOpen(false)} docIds={done.id} />
    </>
  );
  if (!canPurchase) return <NoPermission subtitle="Recording purchases needs the Manage Purchases permission." />;
  if (editId && ready && !editing) return <div className="space-y-4"><BackPill href={backHref} label={backLabel} /><p className="py-16 text-center text-muted-foreground">This purchase doesn&apos;t exist or you don&apos;t have access to it.</p></div>;
  if (editing && editing.status !== "draft") return <div className="space-y-4"><BackPill href={`/inventory/docs/${editing.id}`} label="Back to purchase" /><p className="py-16 text-center text-muted-foreground">Only draft purchases can be edited. {editing.id} is already posted.</p></div>;

  const gstSplit = intra ? ([["CGST", totals.tax / 2], ["SGST", totals.tax / 2]] as const) : ([["IGST", totals.tax]] as const);

  return (
    <div className="space-y-5 pb-10">
      <BackPill href={backHref} label={backLabel} />
      <DetailHero>
        <div className="flex items-center gap-4">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_10px_24px_-10px_rgba(67,97,238,0.7)] ring-4 ring-white"><ShoppingCart className="h-6 w-6" /></span>
          <div>
            <h1 className="font-display text-[1.6rem] font-extrabold leading-tight tracking-tight">{editing ? `Edit ${editing.id}` : "New Direct Purchase"}</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Parts bought without a Purchase Order. Stock moves only when you post the purchase.</p>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <SummaryCard label="Document no." value={<span className="font-mono">{docNo}</span>} />
          <SummaryCard label="Supplier" value={vendorName || "Not selected"} tone={vendorName ? undefined : "text-muted-foreground"} />
          <SummaryCard label="Items · units" value={`${lines.length} · ${lines.reduce((n, l) => n + (l.qty || 0), 0)}`} />
          <SummaryCard label="Grand total" value={formatINR(totals.grandTotal)} tone="text-emerald-600" />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Supplier" icon={Truck} accent="violet" action={<AddVendorLink onClick={() => setVendorOpen(true)} />}>
          {vendors.length ? (
            <Select className="h-[34px]" value={vendorName} onChange={(e) => setVendorName(e.target.value)} placeholder="Select supplier" options={vendors.filter((v) => v.active || v.name === vendorName).map((v) => ({ label: v.name, value: v.name }))} />
          ) : (
            <p className="rounded-xl border border-dashed border-input px-3 py-2 text-[12.5px] text-muted-foreground">No vendors yet. <button type="button" onClick={() => setVendorOpen(true)} className="font-semibold text-[#4361EE] hover:underline">Add a supplier</button> first.</p>
          )}
          {!vendor && <SupplierSummaryPlaceholder />}
          {vendor && <SupplierSummary vendor={vendor} address={supplierAddress} onAddress={setSupplierAddress} />}
        </Card>
        <Card title="Receiving details" icon={FileCheck2} accent="teal"
          action={<div className="w-[250px] max-w-full"><DateTimeField value={receivedAt} onChange={setReceivedAt} title="Receiving date" /></div>}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Supplier bill / challan no.</Label>
              <Input value={billNo} onChange={(e) => setBillNo(e.target.value)} placeholder="Optional" />
            </div>
            <div className="space-y-1.5"><Label>Received by</Label><Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} placeholder="Name" /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label>Received at</Label><Select className="h-[34px]" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Select store" options={locations.map((l) => ({ label: l, value: l }))} /></div>
          </div>
          <LogisticsPicker value={logistics} onChange={setLogistics} />
        </Card>
      </div>

      <LineItemsCard
        count={lines.length}
        units={lines.reduce((n, l) => n + (Number(l.qty) || 0), 0)}
        total={totals.subtotal}
        search={<>{addOpen ? <div className="h-8" aria-hidden /> : <InventorySearchBox compact blueFocus kind="part" autoFocus={false} onSelect={addItem} onAddInventory={canCreateItem ? openAdd : undefined} placeholder="Search a part by name, SKU or HSN…" />}</>}
        actions={<>
          {canCreateItem && <Button size="sm" variant="outline" className="gap-1.5 border-white bg-white font-bold text-[#4361EE] shadow-[0_6px_16px_-8px_rgba(10,20,80,0.6)] hover:bg-[#EEF1FD] hover:text-[#3450D8]" onClick={() => openAdd()}><Plus className="h-3.5 w-3.5" />New inventory item</Button>}
        </>}
      >
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[980px] table-fixed text-[13px]">
            <colgroup>
              <col style={{ width: 36 }} /><col style={{ width: "26%" }} /><col style={{ width: 90 }} /><col style={{ width: 76 }} /><col style={{ width: 70 }} />
              <col style={{ width: 104 }} /><col style={{ width: 84 }} /><col style={{ width: 104 }} /><col style={{ width: 108 }} /><col style={{ width: 40 }} />
            </colgroup>
            <thead>
              <tr className="bg-[#EEF1FD] text-left">
                <th className={TH}>#</th><th className={TH}>Item</th><th className={TH}>HSN/SAC</th>
                <th className={cn(TH, "text-center")}>Qty</th><th className={cn(TH, "text-center")}>In stock</th>
                <th className={cn(TH, "text-right")}>Unit cost</th><th className={cn(TH, "text-center")}>GST %</th>
                <th className={cn(TH, "text-right")}>Before tax</th><th className={cn(TH, "text-right")}>Total</th><th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const it = inventory.find((x) => x.id === l.itemId);
                const t = totals.lines[i];
                const bad = !(Number.isInteger(l.qty) && l.qty > 0);
                return (
                  <tr key={l.itemId} className="border-t border-border align-middle even:bg-muted/20">
                    <td className="px-2 py-2 text-[12px] font-semibold text-muted-foreground">{i + 1}</td>
                    <td className="px-2 py-2"><p className="truncate font-semibold" title={l.name}>{l.name}</p><p className="truncate font-mono text-[11px] text-muted-foreground">{l.itemId}</p></td>
                    <td className="px-2 py-2"><input value={l.hsn ?? ""} onChange={(e) => patch(i, { hsn: e.target.value })} className={cn(inputCls, "font-mono")} /></td>
                    <td className="px-2 py-2"><input inputMode="numeric" value={l.qty || ""} onChange={(e) => patch(i, { qty: Number(e.target.value.replace(/[^0-9]/g, "")) })} className={cn(inputCls, "text-center tabular-nums", bad && "border-rose-400")} /></td>
                    <td className="px-2 py-2 text-center tabular-nums text-muted-foreground">{it ? availableStock(it) : "—"}</td>
                    <td className="px-2 py-2"><input inputMode="decimal" value={l.unitCost || ""} placeholder="0" onChange={(e) => patch(i, { unitCost: Number(e.target.value.replace(/[^0-9.]/g, "")) || 0 })} className={cn(inputCls, "text-right tabular-nums")} /></td>
                    <td className="px-2 py-2"><Select className="h-[32px]" value={String(l.taxPct)} onChange={(e) => patch(i, { taxPct: Number(e.target.value) })} options={[...new Set([...GST_RATES, l.taxPct])].map((r) => ({ label: `${r}%`, value: String(r) }))} /></td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatINR(t?.taxable ?? 0)}</td>
                    <td className="px-2 py-2 text-right font-bold tabular-nums">{formatINR(t?.total ?? 0)}</td>
                    <td className="px-1 py-2 text-center"><button onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))} aria-label={`Remove ${l.name}`} className="text-muted-foreground hover:text-rose-600"><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                );
              })}
              {lines.length === 0 && (
                <tr><td colSpan={10}>
                  <LineItemsEmpty hint="Search inventory above. If the part is not in inventory, create it with “New inventory item” and it is added here for you." />
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </LineItemsCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_440px]">
        <Card title="Notes" icon={FileCheck2} accent="amber">
          <div className="grid flex-1 grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
            <div className="flex min-w-0 flex-col gap-2">
              <Textarea rows={3} className="min-h-[96px] flex-1 resize-none !border-amber-300 !bg-amber-50/50 hover:!border-amber-400 focus:!border-amber-500 focus:!ring-amber-500/20" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Condition of goods, remarks for the GRN, anything to remember about this purchase" />
              {/* One-click phrases, appended to the note */}
              <div className="flex flex-wrap gap-1.5">
                {NOTE_PHRASES.map((ph) => (
                  <button key={ph} type="button" onClick={() => setNotes((n) => (n.trim() ? `${n.trim()}\n${ph}` : ph))}
                    className="inline-flex h-7 items-center gap-1 rounded-full bg-amber-50 px-2.5 text-[11.5px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-200 transition hover:bg-amber-100">
                    <Plus className="h-3 w-3" />{ph}
                  </button>
                ))}
              </div>
            </div>
            {/* Ready-to-save checklist, from the form itself */}
            <div className="rounded-xl border border-border bg-muted/30 p-3">
              <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">Ready to save</p>
              <ul className="space-y-2 text-[12.5px]">
                {[
                  { ok: !!vendorName, label: "Supplier chosen" },
                  { ok: lines.length > 0, label: `Items added${lines.length ? ` (${lines.length})` : ""}` },
                  { ok: lines.length > 0 && !invalidLine, label: "Quantities valid" },
                  { ok: !!billNo.trim(), label: "Supplier bill no.", optional: true },
                ].map((c) => (
                  <li key={c.label} className="flex items-center gap-2">
                    <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded-full", c.ok ? "bg-emerald-500 text-white" : c.optional ? "bg-zinc-200 text-zinc-500" : "bg-amber-100 text-amber-700 ring-1 ring-inset ring-amber-300")}>
                      {c.ok ? <Check className="h-2.5 w-2.5" strokeWidth={3.5} /> : <span className="h-1 w-1 rounded-full bg-current" />}
                    </span>
                    <span className={cn(c.ok ? "font-medium text-foreground" : "text-muted-foreground")}>{c.label}{c.optional && !c.ok && <span className="text-[11px]"> · optional</span>}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
        <PriceSummary
          totals={totals}
          gstSplit={gstSplit}
          discount={discount}
          onDiscount={setDiscount}
          discountLabel="Discount"
          roundOff={roundOff}
          onRoundOff={() => setRoundOff((v) => !v)}
          extraFields={[{ label: "Shipping", value: shipping, onChange: setShipping }]}
          chargesLabel="Shipping"
          showBeforeTax={false}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-[1.5px] border-[#4361EE]/20 bg-card px-5 py-3 shadow-card">
        <div className="flex items-center gap-4 text-[13px]">
          <span className="text-muted-foreground">{lines.length} item{lines.length === 1 ? "" : "s"} · {lines.reduce((n, l) => n + (l.qty || 0), 0)} units</span>
          <span className="font-display text-[18px] font-extrabold tabular-nums text-[#4361EE]">{formatINR(totals.grandTotal)}</span>
          {!canSave && !saving && <span className="hidden text-[12px] text-amber-600 sm:inline">{!vendorName ? "Choose a supplier to continue" : lines.length === 0 ? "Add at least one item" : "Fix the highlighted quantities"}</span>}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" className="gap-2" onClick={() => ask("direct")} disabled={saving}><Save className="h-4 w-4" />Save Stock</Button>
          <Button className="gap-2" onClick={() => ask("direct_grn")} disabled={saving}><FileCheck2 className="h-4 w-4" />{saving ? "Saving…" : "Save with GRN"}</Button>
          <InfoHint label="Save with GRN">A GRN note is the receiving record you can print and share. It is also listed under Receive Stock (GRN). A plain Save Stock keeps the purchase only in Direct Purchase.</InfoHint>
        </div>
      </div>

      <RoxCenteredForm open={!!askPush} onClose={() => setAskPush(null)} icon={PackageCheck} width="max-w-md"
        title="Save this purchase to stock?" subtitle={`${lines.length} item${lines.length === 1 ? "" : "s"} · ${lines.reduce((n, l) => n + (l.qty || 0), 0)} units · ${formatINR(totals.grandTotal)}`}
        footer={<div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setAskPush(null)} disabled={saving}>Cancel</Button>
          <Button variant="outline" disabled={saving} onClick={() => { const k = askPush; setAskPush(null); if (k) void save(k, false); }}>Save as draft</Button>
          <Button disabled={saving} loading={saving} className="gap-2" onClick={() => { const k = askPush; setAskPush(null); if (k) void save(k, true); }}><PackageCheck className="h-4 w-4" />Save to Stock</Button>
        </div>}>
        <p className="text-[13px] text-muted-foreground"><b className="text-foreground">Save to Stock</b> adds these quantities to your stock now at the purchase cost, and logs the movement. <b className="text-foreground">Save as draft</b> keeps it for later; no stock changes until you save it to stock from the Direct Purchase list.</p>
      </RoxCenteredForm>
      <AddVendorModal open={vendorOpen} onClose={() => setVendorOpen(false)} onSaved={(v) => setVendorName(v.name)} />
      <AddInventoryModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        initialName={addName}
        purchase
        onCreated={(item, buy) => { setLines((p) => (p.some((l) => l.itemId === item.id) ? p : [...p, { ...lineFrom(item, buy?.qty || 1), ...(buy?.unitCost ? { unitCost: buy.unitCost } : {}) }])); setAddOpen(false); toast.success(`${item.name} added to this purchase`); }}
      />
    </div>
  );
}
