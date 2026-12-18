"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Store Manager default store scope (view + Push to Ticket).

   A "Store Manager" here is a user who can PUSH a lead / field job to a Ticket
   but cannot edit leads or manage field jobs (view-only on those tables). In a
   multi-store organisation they see the Lead Table and the Field table limited
   to THEIR store by default (leads assigned to their store, or created in it;
   trips operated by it) — no modification rights, just the store filter.

   Pure UI scoping on top of RLS (0148 leads_sel_push_ticket + auth_branch_visible);
   the database stays the real boundary.
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo } from "react";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { CAP, allow } from "@/lib/capabilities";

export interface StoreManagerScope {
  isStoreManager: boolean;
  /** The store the manager operates by default (their own, or the one selected in the header). */
  scopeStoreId: string;
  scopeStoreName: string;
}

export function useStoreManagerScope(): StoreManagerScope {
  const { can, currentUser } = usePermissions();
  const { stores, activeStoreId } = useStoreContext();
  return useMemo(() => {
    const hasPush = allow(can, ["leads_push_to_ticket", "field_push_to_ticket"]);
    const canEditWork = allow(can, CAP.lead.edit) || allow(can, CAP.field.edit);
    const isStoreManager = hasPush && !canEditWork;
    if (!isStoreManager) return { isStoreManager: false, scopeStoreId: "", scopeStoreName: "" };
    const home =
      (currentUser?.branchId && stores.find((s) => s.id === currentUser.branchId))
      || (currentUser?.branch ? stores.find((s) => s.name === currentUser.branch) : undefined)
      || stores[0];
    const active = activeStoreId ? stores.find((s) => s.id === activeStoreId) : undefined;
    const pick = active || home;
    return { isStoreManager: true, scopeStoreId: pick?.id ?? "", scopeStoreName: pick?.name ?? "" };
  }, [can, currentUser?.branchId, currentUser?.branch, stores, activeStoreId]);
}
