import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase-admin";
import { hasCompanyLifecycle, isPlatformAdmin } from "@/lib/tenancy-server";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — platform (super-admin) guard. SERVER ONLY.

   Platform admins are RepairOX's own people who run the platform console:
   create companies, start / extend trials, suspend, convert to paid. Being a
   platform admin is a row in `platform_admins` (migration 0160) — it is NOT a
   role inside any company, so no company admin can ever grant it to itself.
   ────────────────────────────────────────────────────────────────────────── */

export type PlatformGuard =
  | { ok: true; admin: SupabaseClient; user: User }
  | { ok: false; status: number; error: string };

export async function requirePlatformAdmin(req: Request): Promise<PlatformGuard> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7) : "";
  if (!token) return { ok: false, status: 401, error: "Not signed in." };
  let admin: SupabaseClient;
  try {
    admin = createAdminClient();
  } catch (e: any) {
    return { ok: false, status: 500, error: e?.message ?? "Server not configured." };
  }
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: "Invalid session." };
  if (!(await hasCompanyLifecycle(admin))) {
    return { ok: false, status: 503, error: "The platform console needs the multi-company database update (migration 0160)." };
  }
  if (!(await isPlatformAdmin(admin, data.user.id))) {
    return { ok: false, status: 403, error: "RepairOX platform admins only." };
  }
  return { ok: true, admin, user: data.user };
}

/** Client IP for rate limiting. Prefers headers the hosting platform sets
 *  itself (a browser cannot forge them on Vercel); the first x-forwarded-for
 *  hop is only a fallback for self-hosting behind a proxy that rewrites it. */
export function requestIp(req: Request): string {
  const h = req.headers;
  return (
    h.get("x-vercel-forwarded-for")?.split(",")[0].trim() ||
    h.get("cf-connecting-ip")?.trim() ||
    h.get("x-real-ip")?.trim() ||
    (h.get("x-forwarded-for") ?? "").split(",")[0].trim() ||
    "local"
  );
}
