"use client";
/* RepairOX — header search while on Shop → Assigned: replaces the Tickets /
   Invoices / Walk-In scope box with a search dedicated to assigned Lead IDs
   (L-003) and Field IDs (FJ-003). Filters the Assigned table live. */
import { useRef } from "react";
import { Search, ClipboardCheck, X } from "lucide-react";
import { useAssignedQuery } from "@/lib/assigned-search";

export function AssignedSearch() {
  const [q, setQ] = useAssignedQuery();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="relative flex-1 max-w-[420px]">
      <div className="relative flex h-9 items-center rounded-full border border-white/40 bg-white/[0.2] shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_-6px_rgba(15,23,55,0.5)] transition focus-within:border-[#4361EE]/40 focus-within:bg-white focus-within:shadow-[0_0_0_3px_rgba(67,97,238,0.10)] hover:bg-white/[0.28] [&:focus-within_*]:text-zinc-800">
        <span className="flex shrink-0 items-center gap-1 border-r border-white/35 py-1.5 pl-3 pr-2.5 text-[11px] font-semibold text-white">
          <ClipboardCheck className="h-3 w-3" /><span className="hidden sm:inline">Assigned</span>
        </span>
        <Search className="ml-2 h-3.5 w-3.5 shrink-0 text-white" />
        <input
          ref={ref}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search Lead ID or Field ID (L-003, FJ-003)…"
          aria-label="Search assigned by Lead ID or Field ID"
          className="h-full min-w-0 flex-1 border-0 bg-transparent px-2 text-[13px] text-white outline-none placeholder:text-white/80 focus:text-zinc-800 focus:outline-none focus:ring-0 focus:placeholder:text-zinc-400"
        />
        {q && (
          <button onClick={() => { setQ(""); ref.current?.focus(); }} aria-label="Clear search"
            className="mr-1.5 grid h-5 w-5 place-items-center rounded-full text-zinc-400 hover:bg-zinc-200 hover:text-zinc-600"><X className="h-3 w-3" /></button>
        )}
      </div>
    </div>
  );
}
