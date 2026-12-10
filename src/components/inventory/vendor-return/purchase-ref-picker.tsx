"use client";
/* Purchase documents of the chosen vendor, as clear selectable cards. Each kind has
   its own icon, colour and name so a user can tell a Purchase Order from a GRN or a
   Direct Purchase at a glance, plus a small legend explaining each kind. */
import { Check, ClipboardList, PackageCheck, ShoppingCart } from "lucide-react";
import { docValue, type InvDoc } from "@/lib/inventory-ops";
import { cn, formatINR } from "@/lib/utils";

type Ref = { id: string; type: "grn" | "purchase_order"; label: string; date: string };
type Kind = "po" | "grn" | "direct";

const KIND: Record<Kind, { name: string; desc: string; icon: React.ComponentType<{ className?: string }>; chip: string; ring: string; tag: string }> = {
  po: { name: "Purchase Order", desc: "Order you placed with the vendor", icon: ClipboardList, chip: "bg-[#EEF1FD] text-[#4361EE]", ring: "border-[#4361EE] bg-[#F5F7FF] ring-[#4361EE]/20", tag: "bg-[#EEF1FD] text-[#3450D8] ring-[#B3BFF6]" },
  grn: { name: "Goods Received (GRN)", desc: "Delivery received against an order", icon: PackageCheck, chip: "bg-teal-50 text-teal-700", ring: "border-teal-500 bg-teal-50/60 ring-teal-500/20", tag: "bg-teal-50 text-teal-800 ring-teal-200" },
  direct: { name: "Direct Purchase", desc: "Bought and added to stock directly", icon: ShoppingCart, chip: "bg-violet-50 text-violet-600", ring: "border-violet-500 bg-violet-50/60 ring-violet-500/20", tag: "bg-violet-50 text-violet-800 ring-violet-200" },
};
const kindOf = (r: Ref): Kind => (r.type === "purchase_order" ? "po" : r.label === "GRN" ? "grn" : "direct");
const fmt = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); };

export function PurchaseRefPicker({ refs, docs, selected, onToggle, onClear }: {
  refs: Ref[]; docs: InvDoc[]; selected: string[]; onToggle: (id: string) => void; onClear: () => void;
}) {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const present = (Object.keys(KIND) as Kind[]).filter((k) => refs.some((r) => kindOf(r) === k));
  return (
    <div className="space-y-2.5">
      {/* Legend: what each kind means */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {present.map((k) => {
          const K = KIND[k];
          return (
            <span key={k} className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span className={cn("grid h-5 w-5 place-items-center rounded-md", K.chip)}><K.icon className="h-3 w-3" /></span>
              <b className="font-semibold text-foreground">{K.name}</b> · {K.desc}
            </span>
          );
        })}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {refs.map((r) => {
          const k = kindOf(r);
          const K = KIND[k];
          const on = selected.includes(r.id);
          const d = byId.get(r.id);
          const units = d ? d.lines.reduce((n, l) => n + (l.qty || 0), 0) : 0;
          return (
            <button key={r.id} type="button" onClick={() => onToggle(r.id)} aria-pressed={on}
              className={cn("group relative flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40",
                on ? cn("ring-2", K.ring) : "border-sky-200 bg-gradient-to-br from-sky-50 to-sky-50/30 hover:border-sky-400 hover:shadow-sm")}>
              <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", K.chip)}><K.icon className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className={cn("inline-flex rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wider ring-1 ring-inset", K.tag)}>{K.name}</span>
                <span className="mt-0.5 block font-mono text-[13.5px] font-bold text-foreground">{r.id}</span>
                <span className="block text-[11.5px] text-muted-foreground">
                  {fmt(r.date)}{d ? ` · ${d.lines.length} item${d.lines.length === 1 ? "" : "s"} · ${units} unit${units === 1 ? "" : "s"}` : ""}
                </span>
                {d && <span className="mt-0.5 block text-[12.5px] font-bold tabular-nums text-emerald-700">{formatINR(docValue(d))}</span>}
              </span>
              <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition", on ? "border-[#4361EE] bg-[#4361EE] text-white" : "border-zinc-300 bg-white group-hover:border-[#4361EE]/60")}>
                {on && <Check className="h-3 w-3" strokeWidth={3.5} />}
              </span>
            </button>
          );
        })}
      </div>
      {selected.length > 0 && (
        <p className="text-[12px] text-muted-foreground">
          {selected.length} selected · only items from {selected.length === 1 ? "this document" : "these documents"} can be returned.{" "}
          <button type="button" className="font-semibold text-[#4361EE] hover:underline" onClick={onClear}>Clear</button>
        </p>
      )}
    </div>
  );
}
