"use client";
import { useRef } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { useScrollEdges } from "@/hooks/use-scroll-edges";
import { TRIP_GROUP_LABEL, newCount, type GroupMoney, type TripGroup, type Bucket } from "@/lib/field-dashboard";

export const inr = (n: number | null | undefined) => (n == null ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`);

/** Bounded scroll frame with the shared grid look (thin border, scroll-edge shadows). */
export function Frame({ children, lock = false, className }: { children: React.ReactNode; /** Fill the rest of a locked page and scroll inside (both axes) instead of growing the page. */ lock?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollEdges(ref);
  return <div ref={ref} className={cn("rox-table-card rox-grid-scroll overflow-auto shadow-card", lock && "rox-lock-grow", className)}>{children}</div>;
}

const FZ = { ["--rox-frozen-offset" as string]: "0px" } as React.CSSProperties;

export function Head({ cols, firstWidth }: { cols: string[]; firstWidth?: number }) {
  return (
    <thead className="rox-table-head sticky top-0 z-[6] [&_.rox-frozen]:!bg-[#5368D4] [&_th]:!text-white"
      style={{ background: "#5368D4", color: "#fff", borderBottom: "2px solid rgba(255,255,255,0.35)" }}>
      <tr className="text-[12px] font-bold uppercase tracking-wider">
        {cols.map((c, i) => (
          <th key={c} className={cn("px-3 py-4", i === 0 ? "rox-frozen rox-frozen-left rox-frozen-left-edge text-left" : "text-center")}
            style={i === 0 ? { ...FZ, minWidth: firstWidth } : undefined}>{c}</th>
        ))}
      </tr>
    </thead>
  );
}

/** First (frozen) cell: the row name with its Report 🔍 action underneath. */
export function NameCell({ label, sub, onReport, reportLabel = "Report" }: { label: string; sub?: string; onReport?: () => void; reportLabel?: string }) {
  return (
    <td className="rox-frozen rox-frozen-left rox-frozen-left-edge px-4 py-3 text-left align-middle" style={FZ}>
      <p className="truncate text-[13px] font-bold uppercase tracking-wide text-foreground" title={label}>{label}</p>
      {sub && <p className="truncate text-[11px] text-muted-foreground">{sub}</p>}
      {onReport && (
        <button onClick={onReport} className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[#4361EE]/40 bg-[#EEF1FD] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#4361EE] transition hover:bg-[#4361EE] hover:text-white">
          {reportLabel} <Search className="h-3 w-3" />
        </button>
      )}
    </td>
  );
}


type StatTone = "sky" | "emerald" | "violet" | "amber" | "rose" | "zinc";





export function EmptyRows({ text }: { text: string }) {
  return <div className="p-12 text-center text-sm text-muted-foreground">{text}</div>;
}
