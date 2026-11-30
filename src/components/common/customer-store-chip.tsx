"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Customer ORIGIN STORE standing
   Answers, wherever a customer is shown: "which store did this person first
   become a customer at, relative to the store I'm working in?"
     • This store      → calm slate chip   "This store"
     • Another store   → amber chip     "<Store name>"  (name only when the
                                        viewer is authorised for that store,
                                        otherwise the generic "Another store")
     • No data / single-store org → renders nothing (store is obvious).
   Origin store is IDENTITY PROVENANCE (immutable). It is separate from the
   Lead Store and from each ticket/invoice's transaction store, and it never
   carries a Sales Agent. Store names resolve ONLY through the viewer's
   authorised store list (useStoreContext().getStore) — never from an id
   prefix, URL or selection.
   ────────────────────────────────────────────────────────────────────────── */
import { Store as StoreIcon } from "lucide-react";
import { useStoreContext } from "@/lib/store-context";
import { cn } from "@/lib/utils";

export type StoreStandingKind = "this_store" | "other_store" | "other_store_hidden";

export interface StoreStanding {
  kind: StoreStandingKind;
  /** Resolved store name — only when the viewer may see that store. */
  storeName: string | null;
}

/** Pure standing resolver, shared by chip + table cell + filters. */
export function useStoreStanding(originBranchId: string | null | undefined): StoreStanding | null {
  const { stores, activeStoreId, getStore } = useStoreContext();
  // Single-store orgs: origin store is obvious → no indicator anywhere.
  if (!originBranchId || stores.length <= 1) return null;
  const store = getStore(originBranchId);
  // In All-Shops (no active store) there is no "this store" — show the name.
  if (activeStoreId && originBranchId === activeStoreId) {
    return { kind: "this_store", storeName: store?.name ?? null };
  }
  if (store) return { kind: "other_store", storeName: store.name };
  return { kind: "other_store_hidden", storeName: null };
}

const TONE: Record<StoreStandingKind, string> = {
  this_store: "bg-slate-50 text-slate-700 ring-slate-300",
  other_store: "bg-amber-50 text-amber-800 ring-amber-200",
  other_store_hidden: "bg-amber-50 text-amber-800 ring-amber-200",
};

/**
 * Compact pill: [store icon] label. `size="sm"` = h-5 for dense rows/cards,
 * default = h-6 (Pill standard). Truncates + tooltip, never resizes the row.
 */
export function CustomerStoreChip({
  originBranchId,
  size = "md",
  className,
}: {
  originBranchId: string | null | undefined;
  size?: "sm" | "md";
  className?: string;
}) {
  const standing = useStoreStanding(originBranchId);
  if (!standing) return null;
  return <StandingPill standing={standing} size={size} className={className} />;
}

/** Presentational pill (also used by the probe state, which has no local row). */
export function StandingPill({
  standing,
  size = "md",
  className,
}: {
  standing: StoreStanding;
  size?: "sm" | "md";
  className?: string;
}) {
  const label =
    standing.kind === "this_store"
      ? "This store"
      : standing.kind === "other_store"
        ? standing.storeName
        : "Another store";
  const title =
    standing.kind === "this_store"
      ? `First became a customer at this store${standing.storeName ? ` (${standing.storeName})` : ""}`
      : standing.kind === "other_store"
        ? `First became a customer at ${standing.storeName}`
        : "First became a customer at another store you don't have access to";
  return (
    <span
      title={title}
      className={cn(
        "inline-flex min-w-0 max-w-[180px] shrink-0 items-center gap-1 rounded-full font-semibold ring-1 ring-inset",
        size === "sm" ? "h-5 px-2 text-[10.5px]" : "h-6 px-2.5 text-[11px]",
        TONE[standing.kind],
        className,
      )}
    >
      <StoreIcon className="h-3 w-3 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
