"use client";

/* Inventory → Serial / IMEI Units: track individual high-value units (phones,
   logic boards, refurbished devices) from receipt to the ticket they were
   installed in, and through vendor RMA. */

import { requireFields } from "@/lib/form-validation";
import { useMemo, useState } from "react";
import { Package, Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Can } from "@/components/common/can";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { TableSearch } from "@/components/common/table-utility-bar";
import { InventorySearchBox } from "@/components/inventory/inventory-search-box";
import { BulkBar } from "@/components/inventory/bulk-bar";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { InvPageHeader, StatusTabs, useInventoryScope } from "@/components/inventory/inv-ui";
import { useDisplayId } from "@/lib/display-id";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { SERIAL_STATUS_LABEL, type Serial, type SerialStatus } from "@/lib/inventory-ops";
import type { InventoryItem } from "@/lib/inventory-data";

const STATUSES = Object.keys(SERIAL_STATUS_LABEL) as SerialStatus[];
const field = "mt-1.5 h-[34px] w-full rounded-xl border border-input bg-card px-3 text-[13px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15";

export default function SerialsPage() {
  const { serials, saveSerials, removeSerial, issueUnits } = useInventoryOps();
  const { displayId } = useDisplayId();
  const { inventory } = useInventoryScope();
  const { can } = usePermissions();
  const canEdit = allow(can, CAP.inventory.adjust);
  const [tab, setTab] = useState<"all" | SerialStatus>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState<InventoryItem | null>(null);
  const [text, setText] = useState("");
  const [vendor, setVendor] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Serial | null>(null);
  const [draft, setDraft] = useState<Serial | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const nameOf = useMemo(() => new Map(inventory.map((i) => [i.id, i.name])), [inventory]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return serials.filter((s) => (tab === "all" || s.status === tab) && (!q || `${s.serial} ${s.unitCode ?? ""} ${s.itemId} ${nameOf.get(s.itemId) ?? ""} ${s.ticketId} ${s.vendor}`.toLowerCase().includes(q)));
  }, [serials, tab, query, nameOf]);

  const parsed = useMemo(() => [...new Set(text.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean))], [text]);
  const existing = useMemo(() => new Set(serials.map((s) => s.serial.toLowerCase())), [serials]);
  const dupes = parsed.filter((p) => existing.has(p.toLowerCase()));

  function reset() { setItem(null); setText(""); setVendor(""); }

  async function add() {
    if (saving) return;
    if (!requireFields([["Item", !item], ["Serial numbers / IMEIs", parsed.length === 0]])) return;
    if (!item || dupes.length > 0) return;
    setSaving(true);
    // Every serial becomes a unit with its own auto Unit ID.
    const made = await issueUnits(item, parsed.length, { serials: parsed, vendor: vendor.trim() });
    const ok = !!made;
    setSaving(false);
    if (ok) { toast.success(`${parsed.length} serial${parsed.length === 1 ? "" : "s"} added`); setOpen(false); reset(); }
  }

  const update = (s: Serial, patch: Partial<Serial>) => saveSerials([{ ...s, ...patch }]);

  const openEdit = (s: Serial) => { setEditing(s); setDraft({ ...s }); };
  const draftSerial = draft?.serial.trim() ?? "";
  const editDupe = !!draft && !!draftSerial && serials.some((x) => x.id !== draft.id && x.serial.trim().toLowerCase() === draftSerial.toLowerCase());
  async function saveEdit() {
    if (!draft || editSaving || editDupe) return;
    setEditSaving(true);
    const ticket = draft.ticketId.trim();
    // Giving an in-stock unit a ticket means it was fitted, same rule as before.
    const status = ticket && draft.status === "in_stock" && editing?.ticketId !== ticket ? "installed" : draft.status;
    const ok = await saveSerials([{ ...draft, serial: draftSerial, ticketId: ticket, vendor: draft.vendor.trim(), status }]);
    setEditSaving(false);
    if (ok !== false) { toast.success(`${draft.unitCode || "Unit"} updated`); setEditing(null); setDraft(null); }
  }
  const dash = <span className="text-muted-foreground">—</span>;
  const columns: InvColumn<Serial>[] = [
    { key: "unit", pct: 14, align: "center", header: "Unit ID", render: (s) => <span className="font-mono text-[12.5px] font-semibold">{s.unitCode || "—"}</span> },
    { key: "serial", pct: 16, align: "center", header: "Serial / IMEI", render: (s) => <span className="font-mono text-[12.5px]">{s.serial || <span className="font-sans text-muted-foreground">not added</span>}</span> },
    { key: "item", pct: 24, align: "left", header: "Item", render: (s) => <div className="min-w-0 text-left"><p className="truncate font-medium" title={nameOf.get(s.itemId)}>{nameOf.get(s.itemId) ?? "Unknown item"}</p><p className="truncate text-[11.5px] text-muted-foreground">{s.itemId}</p></div> },
    {
      key: "status", pct: 14, align: "center", header: "Status", render: (s) => canEdit
        ? <div className="mx-auto w-full max-w-[150px]" onClick={(e) => e.stopPropagation()}><Select className="h-[30px]" value={s.status} onChange={(e) => update(s, { status: e.target.value as SerialStatus })} options={STATUSES.map((k) => ({ label: SERIAL_STATUS_LABEL[k], value: k }))} /></div>
        : <span>{SERIAL_STATUS_LABEL[s.status]}</span>,
    },
    { key: "ticket", pct: 13, align: "center", header: <span className="whitespace-nowrap">Installed in ticket</span>, render: (s) => s.ticketId ? <span className="block truncate font-semibold text-[#4361EE]" title={displayId(s.ticketId)}>{displayId(s.ticketId)}</span> : dash },
    { key: "vendor", pct: 13, align: "center", header: "Vendor", render: (s) => <span className="block truncate text-muted-foreground" title={s.vendor}>{s.vendor || "—"}</span> },
    { key: "act", pct: 6, align: "center", header: "", render: (s) => canEdit ? (
      <div className="flex items-center justify-center gap-2">
        <button aria-label="Edit unit" title="Edit" onClick={(e) => { e.stopPropagation(); openEdit(s); }} className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-[#EEF1FD] hover:text-[#4361EE]"><Pencil className="h-4 w-4" /></button>
        {s.status === "in_stock" && <button aria-label="Delete serial" title="Delete" onClick={(e) => { e.stopPropagation(); void removeSerial(s.id); }} className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>}
      </div>) : null },
  ];
  const count = (st: SerialStatus) => serials.filter((s) => s.status === st).length;

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader
        icon={Smartphone}
        title="Unit Register"
        subtitle="Every individual piece in stock, and where it ended up"
        hint="An item label identifies the product type (one label for every A2337 screen). A Unit ID identifies one physical piece, so you can see which exact screen was sold, which ticket it was fitted in, and which supplier to claim from if it fails. This register lists every piece across all items. It only contains items where 'Track each piece' is switched on in the item form. Open one item's pieces from Item Master with the Unit IDs button."
        actions={<Can permission={CAP.inventory.adjust}><Button className="gap-2" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />Add Serials</Button></Can>}
      />
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <StatusTabs value={tab} onChange={setTab} options={[{ value: "all", label: `All (${serials.length})` }, ...STATUSES.map((k) => ({ value: k, label: `${SERIAL_STATUS_LABEL[k]} (${count(k)})` }))]} />
        <TableSearch value={query} onChange={setQuery} placeholder="Search pieces by unit ID, IMEI / serial, item, ticket or vendor…" animatedPrefix="Search by " animatedWords={["unit ID", "serial / IMEI", "item name", "ticket", "vendor"]} className="w-full sm:w-64" />
      </div>
      {canEdit && (() => {
        const chosen = serials.filter((u) => selected.has(u.id));
        // Only units still in stock can go; sold / installed / at-vendor units are part of a record.
        const free = chosen.filter((u) => u.status === "in_stock");
        return <BulkBar count={chosen.length} deletable={free.length} noun={free.length === 1 ? "unit" : "units"}
          note="only units still in stock can be deleted" onClear={() => setSelected(new Set())}
          onDelete={async () => { for (const u of free) await removeSerial(u.id); setSelected(new Set()); }} />;
      })()}
      <InvTable fill selectable={canEdit} selected={selected} onSelectedChange={setSelected} selectLabel="Select all units" columns={columns} rows={rows} rowKey={(s) => s.id} onRowClick={canEdit ? openEdit : undefined} resetKey={`${tab}|${query}`} itemLabel="unit" emptyTitle="No tracked pieces yet" emptyHint="Switch on 'Track each piece' for an expensive item (phones, boards, whole screens). Its pieces then appear here with their own Unit IDs." />

      <RoxCenteredForm
        open={!!editing}
        onClose={() => { setEditing(null); setDraft(null); }}
        width="max-w-2xl"
        title="Edit Unit"
        subtitle={editing?.unitCode || editing?.id}
        icon={Smartphone}
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setEditing(null); setDraft(null); }}>Cancel</Button><Button onClick={saveEdit} disabled={editSaving || editDupe}>{editSaving ? "Saving…" : "Save"}</Button></div>}
      >
        {draft && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label>Item</Label><div className="mt-1.5 flex items-center gap-2.5 rounded-xl border border-border bg-muted/30 px-3 py-2.5"><Package className="h-4 w-4 shrink-0 text-[#4361EE]" /><p className="truncate text-[13.5px] font-semibold">{nameOf.get(draft.itemId) ?? "Unknown item"}</p><span className="ml-auto shrink-0 text-[12px] text-muted-foreground">{draft.itemId}</span></div></div>
            <div><Label>Serial / IMEI</Label><div className="mt-1.5"><Input invalid={editDupe} className="font-mono" value={draft.serial} onChange={(e) => setDraft({ ...draft, serial: e.target.value })} /></div>{editDupe && <p className="mt-1 text-[11.5px] font-medium text-rose-600">Another unit already has this serial</p>}</div>
            <div><Label>Status</Label><div className="mt-1.5"><Select className="h-[38px]" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as SerialStatus })} options={STATUSES.map((k) => ({ label: SERIAL_STATUS_LABEL[k], value: k }))} /></div></div>
            <div><Label>Installed in ticket</Label><div className="mt-1.5"><Input placeholder="e.g. TKT-0123" value={draft.ticketId} onChange={(e) => setDraft({ ...draft, ticketId: e.target.value })} /></div></div>
            <div><Label>Vendor</Label><div className="mt-1.5"><Input value={draft.vendor} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} /></div></div>
            <div><Label>Condition</Label><div className="mt-1.5"><Input value={draft.condition ?? ""} onChange={(e) => setDraft({ ...draft, condition: e.target.value })} /></div></div>
            <div><Label>Location</Label><div className="mt-1.5"><Input value={draft.location ?? ""} onChange={(e) => setDraft({ ...draft, location: e.target.value })} /></div></div>
            <div className="sm:col-span-2"><Label>Notes</Label><div className="mt-1.5"><Textarea rows={2} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></div></div>
          </div>
        )}
      </RoxCenteredForm>
      <RoxCenteredForm
        open={open}
        onClose={() => { setOpen(false); reset(); }}
        title="Add Serial / IMEI Units"
        subtitle="One serial per line (or comma separated)"
        icon={Smartphone}
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setOpen(false); reset(); }}>Cancel</Button><Button onClick={add} disabled={dupes.length > 0 || saving}>{saving ? "Saving…" : `Add ${parsed.length || ""} unit${parsed.length === 1 ? "" : "s"}`}</Button></div>}
      >
        <div className="space-y-4">
          <div>
            <Label>Item *</Label>
            {item ? (
              <div className="mt-1.5 flex items-center justify-between gap-3 rounded-xl border border-input px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5"><Package className="h-4 w-4 shrink-0 text-[#4361EE]" /><p className="truncate text-[13.5px] font-semibold">{item.name}</p></div>
                <button onClick={() => setItem(null)} className="text-[12px] font-semibold text-[#4361EE] hover:underline">Change</button>
              </div>
            ) : <div className="mt-1.5"><InventorySearchBox kind="part" onSelect={setItem} placeholder="Search the part by name or SKU…" /></div>}
          </div>
          <div>
            <Label>Serial numbers / IMEIs *</Label>
            <textarea rows={5} data-filled={String(text.trim() !== "")} placeholder={"356938035643809\n356938035643817"} value={text} onChange={(e) => setText(e.target.value)} className="mt-1.5 w-full rounded-xl border border-input bg-card px-3 py-2 font-mono text-[12.5px] outline-none focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15" />
            <p className="mt-1 text-[12px] text-muted-foreground">{parsed.length} unique serial{parsed.length === 1 ? "" : "s"} found{dupes.length > 0 && <span className="text-rose-600"> · already registered: {dupes.slice(0, 3).join(", ")}{dupes.length > 3 ? "…" : ""}</span>}</p>
          </div>
          <div><Label>Vendor (optional)</Label><input className={field} value={vendor} onChange={(e) => setVendor(e.target.value)} /></div>
        </div>
      </RoxCenteredForm>
    </div>
  );
}
