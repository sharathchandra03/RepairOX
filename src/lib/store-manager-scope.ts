"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Store Manager store scope (view + Push to Ticket).

   A "Store Manager" is a store-level user who holds Push to Ticket and is NOT an
   owner / all-stores user. Their Lead Table and Pickup & Drop table show ONLY
   the stores they are linked to:
     • their own assigned location (staff.branch_id), plus
     • any extra stores an administrator granted them (user_stores).
   `useStoreContext().stores` already resolves exactly that set, so it is the
   scope. With more than one store they get a store filter limited to those
   stores (the dropdown still LISTS every shop, greyed out where they have no
   access). UI scoping on top of RLS; the database stays the real boundary.
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useSyncExternalStore } from "react";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { allow } from "@/lib/capabilities";
import { OWNER_ROLE_IDS } from "@/lib/access-overrides";

export interface StoreManagerScope {
  isStoreManager: boolean;
  /** Every store the manager may see (own + granted). Empty = none resolved. */
  scopeStoreIds: string[];
  scopeStoreNames: string[];
}

export function useStoreManagerScope(): StoreManagerScope {
  const { can, activeRoleId } = usePermissions();
  const { stores } = useStoreContext();
  return useMemo(() => {
    const hasPush = allow(can, ["leads_push_to_ticket", "field_push_to_ticket"]);
    // Only true owners (full_access / owner roles) are exempt. A manager who ALSO has the multi-store
    // permissions is still scoped: `stores` already narrows to the stores they are linked to
    // (their grants), or to every store when they have no grants.
    const isOwner = can("full_access") || OWNER_ROLE_IDS.has(activeRoleId);
    if (!hasPush || isOwner) return { isStoreManager: false, scopeStoreIds: [], scopeStoreNames: [] };
    return { isStoreManager: true, scopeStoreIds: stores.map((s) => s.id), scopeStoreNames: stores.map((s) => s.name) };
  }, [can, activeRoleId, stores]);
}

/** Is this lead ASSIGNED to one of these stores (Route Lead → Store / Pickup & Drop / On-Site)?
 *  Store managers see only leads assigned to their store(s), not every lead created in it. */
export function leadInStores(l: { assignedStoreId?: string; assignedStore?: string }, ids: string[], names: string[]): boolean {
  if (ids.length === 0) return false;
  if (l.assignedStoreId) return ids.includes(l.assignedStoreId);
  return !!l.assignedStore && names.includes(l.assignedStore);
}

/* The manager's own store FILTER choice on the Lead Table (empty = all of their stores). */
let leadStoreSel: string[] = [];
const subs = new Set<() => void>();
export function setLeadStoreSelection(ids: string[]) { leadStoreSel = ids; subs.forEach((f) => f()); }
export function useLeadStoreSelection(): [string[], (ids: string[]) => void] {
  const v = useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => leadStoreSel, () => leadStoreSel);
  return [v, setLeadStoreSelection];
}
