"use client";
/* The two cells every purchasing table shares: WHO (vendor / supplier) and WHAT (items).
   Each sits in its own tinted, fixed-height box so the two columns read as dedicated, highlighted places and every
   row has the same rhythm: name on top (up to two lines), a small detail line under it. No avatar. */
import { useState } from "react";
import { Boxes } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import type { DocLine } from "@/lib/inventory-ops";
import { cn, formatINR } from "@/lib/utils";

const TONE = {
  vendor: "border-[#D6DEFA] bg-[#F1F4FF]",
  items: "border-[#E3D9F9] bg-[#F7F3FF]",
} as const;

function Box({ tone, title, children }: { tone: keyof typeof TONE; title?: string; children: React.ReactNode }) {
  return (
    <div title={title} className={cn("mx-auto flex min-h-[54px] w-full min-w-0 flex-col items-center justify-center rounded-xl border px-3 py-1.5 text-center", TONE[tone])}>
      {children}
    </div>
  );
}

/** Vendor / supplier. `sub` is an optional small line (e.g. the supplier ID). */
export function VendorBox({ name, sub }: { name: string; sub?: string }) {
  return (
    <Box tone="vendor" title={name}>
      <span className="line-clamp-2 break-words text-[13.5px] font-semibold leading-snug text-foreground">{name || "—"}</span>
      {sub && <span className="max-w-full truncate text-[11px] text-muted-foreground">{sub}</span>}
    </Box>
  );
}

/** Items of a document: first item name (+N more) and "N SKUs · M items". Click opens the full list of items. */
export function ItemsBox({ lines, units, docId, showCost = false }: { lines: DocLine[]; units?: number; docId?: string; showCost?: boolean }) {
  const [open, setOpen] = useState(false);
  const { can } = usePermissions();
  const names = lines.map((l) => l.name);
  const first = names[0] ?? "—";
  const costVisible = showCost && allow(can, CAP.sensitive.viewCost);
  const qty = lines.reduce((n, l) => n + (l.unit ? 1 : l.qty || 0), 0);
  const value = lines.reduce((n, l) => n + (l.unit ? 1 : l.qty || 0) * (l.unitCost ?? 0), 0);
  return (
    <>
      <div onClick={(e) => { e.stopPropagation(); if (lines.length) setOpen(true); }} role={lines.length ? "button" : undefined} tabIndex={lines.length ? 0 : undefined}
        onKeyDown={(e) => { if (lines.length && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); setOpen(true); } }}
        aria-label={lines.length ? `View all ${lines.length} SKUs` : undefined} className={cn(lines.length && "cursor-pointer transition hover:[&>div]:border-violet-300 hover:[&>div]:shadow-sm")}>
        <Box tone="items" title="Click to see every item">
          <span className="line-clamp-2 break-words text-[13.5px] font-semibold leading-snug text-foreground">
            {first}{names.length > 1 && <span className="ml-1.5 whitespace-nowrap rounded-full bg-white px-1.5 py-0.5 align-middle text-[10.5px] font-semibold text-violet-700 ring-1 ring-violet-200">+{names.length - 1}</span>}
          </span>
          <span className="max-w-full truncate text-[11px] text-muted-foreground">{names.length} SKU{names.length === 1 ? "" : "s"}{units != null ? ` · ${units} item${units === 1 ? "" : "s"}` : ""}</span>
        </Box>
      </div>
      <RoxCenteredForm open={open} onClose={() => setOpen(false)} icon={Boxes} width="max-w-3xl" title={docId ? `Items in ${docId}` : "Items"} subtitle={`${lines.length} SKU${lines.length === 1 ? "" : "s"} · ${qty} item${qty === 1 ? "" : "s"}${costVisible ? ` · ${formatINR(value)}` : ""}`}
        footer={<div className="flex justify-end"><Button variant="outline" onClick={() => setOpen(false)}>Close</Button></div>}>
        <div className="overflow-hidden rounded-xl border border-border">
          <table className="w-full table-fixed text-[13px]">
            <colgroup><col style={{ width: 40 }} /><col />{lines.some((l) => l.unit) && <col style={{ width: "20%" }} />}<col style={{ width: 70 }} />{costVisible && <col style={{ width: 100 }} />}{costVisible && <col style={{ width: 110 }} />}</colgroup>
            <thead><tr className="bg-[#EEF1FD] text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
              <th className="px-3 py-3 text-center">#</th><th className="px-3 py-3 text-left">SKU / Item</th>{lines.some((l) => l.unit) && <th className="px-3 py-3 text-center">Unit ID</th>}<th className="px-3 py-3 text-center">Qty</th>
              {costVisible && <th className="px-3 py-3 text-center">Unit cost</th>}{costVisible && <th className="px-3 py-3 text-center">Total</th>}</tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={`${l.itemId}-${i}`} className="border-t border-border align-middle">
                  <td className="px-3 py-3 text-center text-muted-foreground">{i + 1}</td>
                  <td className="px-3 py-3"><p className="break-words font-semibold leading-snug">{l.name}</p><p className="truncate text-[11.5px] text-muted-foreground">SKU {l.itemId}{l.reason ? ` · ${l.reason}` : ""}</p></td>
                  {lines.some((x) => x.unit) && <td className="px-3 py-3 text-center font-medium">{l.unit?.unitCode ?? "—"}</td>}
                  <td className="px-3 py-3 text-center font-semibold tabular-nums">{l.unit ? 1 : l.qty}</td>
                  {costVisible && <td className="px-3 py-3 text-center tabular-nums">{l.unitCost != null ? formatINR(l.unitCost) : "—"}</td>}
                  {costVisible && <td className="px-3 py-3 text-center font-semibold tabular-nums">{l.unitCost != null ? formatINR((l.unit ? 1 : l.qty || 0) * l.unitCost) : "—"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </RoxCenteredForm>
    </>
  );
}
