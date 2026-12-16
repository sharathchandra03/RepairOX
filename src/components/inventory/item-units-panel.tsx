"use client";
/* Units of ONE SKU: every physical piece with its own Unit ID, optional serial /
   IMEI, status, supplier and the document it arrived on. The panel also checks
   the register against the stock count: "In stock" units should equal on-hand
   quantity. A gap is shown with a one-click fix instead of being hidden. */
import Link from "next/link";
import { useMemo, useState } from "react";
import { Hash, Plus, Printer, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, Label } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { ChoiceChips } from "@/components/inventory/choice-chips";
import { PrintLabelsDialog } from "@/components/inventory/print-labels-dialog";
import { useStore } from "@/lib/store";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { SERIAL_STATUS_LABEL, unitReconciliation, type Serial, type SerialStatus } from "@/lib/inventory-ops";
import type { InventoryItem } from "@/lib/inventory-data";
import { cn } from "@/lib/utils";

const STATUSES = Object.keys(SERIAL_STATUS_LABEL) as SerialStatus[];
const PAGE = 50;
const cell = "h-[30px] w-full rounded-lg border border-input bg-card px-2 font-mono text-[12.5px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15";

export function ItemUnitsPanel({ item, canEdit }: { item: InventoryItem; canEdit: boolean }) {
  const { serials, saveSerials, issueUnits } = useInventoryOps();
  const { updateInventoryItem } = useStore();
  const [labelUnits, setLabelUnits] = useState<Serial[] | null>(null);
  const [labelOpen, setLabelOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | SerialStatus>("all");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  const units = useMemo(
    // Oldest first: this is the order units are used (FIFO).
    () => serials.filter((s) => s.itemId === item.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.unitCode ?? "").localeCompare(b.unitCode ?? "", undefined, { numeric: true })),
    [serials, item.id],
  );
  const inStock = units.filter((u) => u.status === "in_stock").length;
  const { missing, extra } = unitReconciliation(item.currentStock, inStock);
  const nextUp = units.find((u) => u.status === "in_stock")?.id;
  const shown = units.filter((u) => filter === "all" || u.status === filter);
  const known = useMemo(() => new Set(serials.map((s) => s.serial.toLowerCase()).filter(Boolean)), [serials]);
  const blanks = units.filter((u) => !u.serial && u.status === "in_stock");
  const parsed = useMemo(() => [...new Set(text.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean))], [text]);
  const dupes = parsed.filter((p) => known.has(p.toLowerCase()));

  async function generateMissing() {
    if (busy || missing < 1) return;
    setBusy(true);
    const made = await issueUnits(item, missing, { condition: item.condition, location: item.physicalLocation, vendor: item.vendor });
    setBusy(false);
    if (made) toast.success(`${made.length} unit ID${made.length === 1 ? "" : "s"} created`);
  }
  async function enableUnits() {
    if (busy) return;
    setBusy(true);
    await updateInventoryItem(item.id, { trackUnits: true });
    const made = item.currentStock > 0 ? await issueUnits(item, item.currentStock, { condition: item.condition, location: item.physicalLocation, vendor: item.vendor }) : [];
    setBusy(false);
    if (made) toast.success(item.currentStock > 0 ? `Unit IDs are on. ${made.length} created for the ${item.currentStock} in stock.` : "Unit IDs are on. Each piece you receive will get one.");
  }
  async function fillSerials() {
    if (busy || parsed.length === 0 || dupes.length > 0) return;
    setBusy(true);
    const take = parsed.slice(0, blanks.length);
    const ok = await saveSerials(take.map((serial, i) => ({ ...blanks[i], serial })));
    setBusy(false);
    if (ok) {
      toast.success(`${take.length} serial${take.length === 1 ? "" : "s"} assigned${parsed.length > take.length ? `. ${parsed.length - take.length} left over: there are no more units without a serial.` : ""}`);
      setOpen(false); setText("");
    }
  }
  async function saveSerial(u: Serial, value: string) {
    const v = value.trim();
    if (v === u.serial) return;
    if (v && known.has(v.toLowerCase())) { toast.error(`${v} is already registered on another unit`); return; }
    await saveSerials([{ ...u, serial: v }]);
  }

  if (!item.trackUnits && units.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-8 text-center">
        <Hash className="mx-auto h-6 w-6 text-muted-foreground" />
        <p className="mt-2 text-[14px] font-semibold">This SKU is tracked by quantity only</p>
        <p className="mx-auto mt-1 max-w-md text-[12.5px] text-muted-foreground">Turn on Unit IDs and every piece gets its own ID{item.currentStock > 0 ? `. The ${item.currentStock} in stock will get IDs now` : ""}. When the part is used on a ticket or invoice, the oldest unit is used first.</p>
        {canEdit && <Button className="mt-4 gap-2" disabled={busy} onClick={enableUnits}><Hash className="h-4 w-4" />{busy ? "Working…" : item.currentStock > 0 ? `Turn on and create ${item.currentStock} unit ID${item.currentStock === 1 ? "" : "s"}` : "Turn on Unit IDs"}</Button>}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Chip label="Units registered" value={units.length} />
        <Chip label="In stock" value={inStock} tone="emerald" />
        <Chip label="On hand" value={item.currentStock} />
        <Chip label="No serial yet" value={blanks.length} tone={blanks.length ? "amber" : undefined} />
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" className="h-8 gap-1.5 rounded-full text-[12.5px]" onClick={() => { setLabelUnits(null); setLabelOpen(true); }}><Printer className="h-3.5 w-3.5" />Print labels</Button>
          {canEdit && blanks.length > 0 && <Button variant="outline" className="h-8 gap-1.5 rounded-full text-[12.5px]" onClick={() => setOpen(true)}><ScanLine className="h-3.5 w-3.5" />Add serials / IMEIs</Button>}
          {canEdit && missing > 0 && <Button className="h-8 gap-1.5 rounded-full text-[12.5px]" disabled={busy} onClick={generateMissing}><Plus className="h-3.5 w-3.5" />Create {missing} unit ID{missing === 1 ? "" : "s"}</Button>}
        </div>
      </div>

      {missing > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-[12.5px] text-amber-800">{item.currentStock} on hand but only {inStock} unit{inStock === 1 ? "" : "s"} registered as in stock. {missing} piece{missing === 1 ? " has" : "s have"} no Unit ID yet.</p>}
      {extra > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-[12.5px] text-amber-800">{inStock} units are marked in stock but only {item.currentStock} are on hand. Mark the sold or installed ones below so the register matches the shelf.</p>}

      <p className="text-[12px] text-muted-foreground">Units are used oldest first. When this part goes on a ticket or invoice, the unit marked <span className="rounded-full bg-[#4361EE] px-1.5 py-px text-[9.5px] font-bold uppercase text-white">Next</span> is taken and tagged with that ticket or invoice number.</p>
      <ChoiceChips ariaLabel="Unit status" value={filter} onChange={(v) => { setFilter(v); setLimit(PAGE); }} options={[{ label: `All (${units.length})`, value: "all" as const }, ...STATUSES.map((k) => ({ label: `${SERIAL_STATUS_LABEL[k]} (${units.filter((u) => u.status === k).length})`, value: k }))]} />

      <div className="overflow-hidden rounded-xl border border-border">
        <table className="w-full table-fixed text-[13px]">
          <colgroup><col className="w-[200px]" /><col /><col className="w-[140px]" /><col className="w-[13%]" /><col className="w-[13%]" /><col className="w-[14%]" /><col className="w-[44px]" /></colgroup>
          <thead className="bg-[#EEF1FD] text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
            <tr><th className="px-3 py-2">Unit ID</th><th className="px-3 py-2">Serial / IMEI</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Supplier</th><th className="px-3 py-2">Received</th><th className="px-3 py-2">Used in</th><th className="px-1 py-2" /></tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">No units in this view.</td></tr>}
            {shown.slice(0, limit).map((u) => (
              <tr key={u.id} className="border-t border-border align-middle">
                <td className="px-3 py-2 font-mono text-[12.5px] font-semibold"><span>{u.unitCode || <span className="font-sans font-normal text-muted-foreground">legacy</span>}</span>{u.id === nextUp && <span title="This unit is used first (oldest in stock)" className="ml-2 rounded-full bg-[#4361EE] px-1.5 py-px font-sans text-[9.5px] font-bold uppercase tracking-wide text-white">Next</span>}</td>
                <td className="px-3 py-2">
                  {canEdit ? <input defaultValue={u.serial} key={u.serial} placeholder="Add serial / IMEI" onBlur={(e) => void saveSerial(u, e.target.value)} className={cell} /> : <span className="font-mono text-[12.5px]">{u.serial || "—"}</span>}
                </td>
                <td className="px-3 py-2">
                  {canEdit ? <Select className="h-[30px]" value={u.status} onChange={(e) => void saveSerials([{ ...u, status: e.target.value as SerialStatus }])} options={STATUSES.map((k) => ({ label: SERIAL_STATUS_LABEL[k], value: k }))} /> : SERIAL_STATUS_LABEL[u.status]}
                </td>
                <td className="truncate px-3 py-2 text-muted-foreground" title={u.vendor}>{u.vendor || "—"}</td>
                <td className="px-3 py-2 text-[12px] leading-tight text-muted-foreground"><span className={cn("block font-medium", u.receivedDoc && "text-foreground")}>{u.receivedDoc || "Opening stock"}</span>{u.createdAt ? new Date(u.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : ""}</td>
                <td className="px-3 py-2 text-[12px] leading-tight">{u.ticketId ? <><Link href={u.usedType === "invoice" ? `/invoice/${encodeURIComponent(u.ticketId)}` : `/tickets/${encodeURIComponent(u.ticketId)}`} className="block font-semibold text-[#4361EE] hover:underline">{u.ticketId}</Link><span className="text-muted-foreground">{u.usedType === "invoice" ? "Invoice" : u.usedType === "ticket" ? "Ticket" : ""}{u.usedAt ? ` · ${new Date(u.usedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}` : ""}</span></> : <span className="text-muted-foreground">{u.status === "removed" ? (u.notes || "Removed") : "—"}</span>}</td>
                <td className="px-1 py-2"><button type="button" aria-label={`Print label for ${u.unitCode}`} title="Print this label" disabled={!u.unitCode} onClick={() => { setLabelUnits([u]); setLabelOpen(true); }} className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"><Printer className="h-3.5 w-3.5" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length > limit && <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="text-[12.5px] font-semibold text-[#4361EE] hover:underline">Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}</button>}

      <PrintLabelsDialog open={labelOpen} onClose={() => setLabelOpen(false)} item={item} units={units} selected={labelUnits ?? undefined} />

      <RoxCenteredForm
        open={open}
        onClose={() => { setOpen(false); setText(""); }}
        title="Add serials / IMEIs"
        subtitle={`${blanks.length} unit${blanks.length === 1 ? "" : "s"} of ${item.name} still have no serial`}
        icon={ScanLine}
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setOpen(false); setText(""); }}>Cancel</Button><Button onClick={fillSerials} disabled={busy || parsed.length === 0 || dupes.length > 0}>{busy ? "Saving…" : `Assign ${Math.min(parsed.length, blanks.length) || ""}`}</Button></div>}
      >
        <div className="space-y-2">
          <Label>One serial / IMEI per line (or comma separated) *</Label>
          <textarea rows={7} data-filled={String(text.trim() !== "")} value={text} onChange={(e) => setText(e.target.value)} className="w-full rounded-xl border border-input bg-card px-3 py-2 font-mono text-[12.5px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15" />
          <p className="text-[12px] text-muted-foreground">They are given to the units without a serial, in Unit ID order. {parsed.length} found{dupes.length > 0 && <span className="text-rose-600"> · already registered: {dupes.slice(0, 3).join(", ")}{dupes.length > 3 ? "…" : ""}</span>}{parsed.length > blanks.length && <span className="text-amber-700"> · only {blanks.length} will be used</span>}</p>
        </div>
      </RoxCenteredForm>
    </div>
  );
}

function Chip({ label, value, tone }: { label: string; value: number; tone?: "emerald" | "amber" }) {
  return (
    <span className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] ring-1 ring-inset", tone === "emerald" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : tone === "amber" ? "bg-amber-50 text-amber-700 ring-amber-200" : "bg-muted/50 text-foreground ring-border")}>
      <span className="font-bold tabular-nums">{value}</span><span className="text-muted-foreground">{label}</span>
    </span>
  );
}
