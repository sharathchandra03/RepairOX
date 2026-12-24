import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CompanyAccessState } from "@/lib/company-access";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — multi-company schema helpers (SERVER ONLY).

   The multi-company migrations (0158–0160) and this code ship separately, so
   the server must work on BOTH databases during a rollout:
     • before 0158  roles / role_permissions / feature_visibility have no
                    organization_id and business tables have single-column keys;
     • after 0158   everything is keyed by (organization_id, id);
     • after 0160   company lifecycle exists (org_access_state, platform admins,
                    create_organization).
   Deploy order is therefore free: code first, then `npm run db:migrate`.
   Once a probe sees the new schema it is cached for the process lifetime.
   ────────────────────────────────────────────────────────────────────────── */

const MISSING = new Set(["42703", "42P01", "42883", "PGRST202", "PGRST204", "PGRST205"]);

type Probe = { value: boolean; at: number };
let keysProbe: Probe | null = null;
let lifecycleProbe: Probe | null = null;
const RETRY_MS = 30_000;

async function probe(
  cache: Probe | null,
  set: (p: Probe) => void,
  run: () => PromiseLike<{ error: { code?: string } | null }>
): Promise<boolean> {
  if (cache?.value) return true;
  if (cache && Date.now() - cache.at < RETRY_MS) return cache.value;
  const { error } = await run();
  if (!error) { set({ value: true, at: Date.now() }); return true; }
  if (MISSING.has(error.code ?? "")) { set({ value: false, at: Date.now() }); return false; }
  // Unknown error (network, timeout): assume the target schema, don't cache.
  return true;
}

/** True once roles / permissions are per company and business keys are composite (0158). */
export function hasCompanyKeys(admin: SupabaseClient): Promise<boolean> {
  return probe(keysProbe, (p) => (keysProbe = p), () => admin.from("roles").select("organization_id").limit(1));
}

/** True once the company lifecycle (trials, suspension, platform admins) exists (0160). */
export function hasCompanyLifecycle(admin: SupabaseClient): Promise<boolean> {
  return probe(lifecycleProbe, (p) => (lifecycleProbe = p), () => admin.from("platform_settings").select("key").limit(1));
}

/** Adds organization_id to a row only when the table carries it (0158+). */
export function withOrg<T extends Record<string, unknown>>(row: T, orgId: string | null, enabled: boolean): T {
  return enabled && orgId ? { ...row, organization_id: orgId } : row;
}

/** ok | expired | suspended | missing. Before 0160 every company is "ok". */
export async function companyAccessState(admin: SupabaseClient, orgId: string | null): Promise<CompanyAccessState> {
  if (!orgId) return "missing";
  if (!(await hasCompanyLifecycle(admin))) return "ok";
  const { data, error } = await admin.rpc("org_access_state", { p_org: orgId });
  if (error) {
    if (MISSING.has(error.code ?? "")) return "ok";
    // Fail closed for a real database error: better a retry than a write that
    // should have been blocked.
    throw new Error(`company access check failed: ${error.message}`);
  }
  return (data as CompanyAccessState) ?? "missing";
}

/** Is this signed-in user a RepairOX platform admin (0160 platform_admins)? */
export async function isPlatformAdmin(admin: SupabaseClient, authUserId: string): Promise<boolean> {
  if (!(await hasCompanyLifecycle(admin))) return false;
  const { data } = await admin.from("platform_admins").select("auth_user_id").eq("auth_user_id", authUserId).maybeSingle();
  return !!data;
}

/** Escape %, _ and \ so a user-typed value matches literally in ilike(). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The login (auth user id) for an e-mail, or null. Uses the server-only
 *  lookup from 0160; before that, a bounded page scan of auth users. */
export async function authUserIdByEmail(admin: SupabaseClient, email: string): Promise<string | null> {
  const target = email.trim().toLowerCase();
  if (!target) return null;
  const { data, error } = await admin.rpc("auth_user_id_by_email", { p_email: target });
  if (!error) return (data as string | null) ?? null;
  if (!MISSING.has(error.code ?? "")) throw new Error(`login lookup failed: ${error.message}`);
  for (let page = 1; page <= 20; page++) {
    const { data: list, error: listErr } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (listErr || !list?.users?.length) break;
    const hit = list.users.find((u) => (u.email ?? "").toLowerCase() === target);
    if (hit) return hit.id;
    if (list.users.length < 200) break;
  }
  return null;
}
