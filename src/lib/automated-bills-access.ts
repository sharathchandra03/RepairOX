import "server-only";
/* Store scope for Automated Bills, same rule as shared documents: admins and
   "multi_store_access" see every store; everyone else their own + granted stores. */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function visibleBranchIds(admin: SupabaseClient, staffId: string, orgId: string, perms: Set<string>, isAdmin: boolean): Promise<string[] | null> {
  if (isAdmin || perms.has("*") || perms.has("full_access") || perms.has("multi_store_access")) return null;
  const { data: me } = await admin.from("staff").select("branch_id").eq("id", staffId).eq("organization_id", orgId).maybeSingle();
  const { data: grants } = await admin.from("user_stores").select("branch_id").eq("staff_id", staffId);
  const ids = new Set<string>();
  if (me?.branch_id) ids.add(me.branch_id as string);
  for (const g of grants ?? []) if (g.branch_id) ids.add(g.branch_id as string);
  return ids.size ? Array.from(ids) : ["00000000-0000-0000-0000-000000000000"];
}

export async function resolveBillBranch(
  admin: SupabaseClient, staffId: string, orgId: string, perms: Set<string>, isAdmin: boolean, requested: string | null,
): Promise<{ ok: true; branchId: string | null } | { ok: false; error: string }> {
  const allowed = await visibleBranchIds(admin, staffId, orgId, perms, isAdmin);
  if (requested) {
    const { data: b } = await admin.from("branches").select("id").eq("id", requested).eq("organization_id", orgId).maybeSingle();
    if (!b) return { ok: false, error: "That store was not found." };
    if (allowed && !allowed.includes(requested)) return { ok: false, error: "You can't create bills for that store." };
    return { ok: true, branchId: requested };
  }
  const { data: me } = await admin.from("staff").select("branch_id").eq("id", staffId).eq("organization_id", orgId).maybeSingle();
  return { ok: true, branchId: (me?.branch_id as string | null) ?? null };
}

/** Load one schedule the caller may touch (company + store scope). */
export async function loadScopedBill(admin: SupabaseClient, id: string, staffId: string, orgId: string, perms: Set<string>, isAdmin: boolean) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await admin.from("automated_bills").select("*").eq("id", id).eq("organization_id", orgId).is("deleted_at", null).maybeSingle();
  if (!data) return null;
  const allowed = await visibleBranchIds(admin, staffId, orgId, perms, isAdmin);
  if (allowed && data.branch_id && !allowed.includes(data.branch_id as string)) return null;
  return data as Record<string, any>;
}
