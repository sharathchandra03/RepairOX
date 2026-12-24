import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase-admin";

/** Any signed-in staff member (no permission needed): resolves their org. */
export async function requireStaffOrg(req: Request): Promise<
  | { ok: true; admin: SupabaseClient; orgId: string; userId: string }
  | { ok: false; status: number; error: string }
> {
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
  const { data: staff } = await admin
    .from("staff").select("organization_id").eq("auth_user_id", data.user.id).maybeSingle();
  if (!staff?.organization_id) return { ok: false, status: 403, error: "No organization." };
  return { ok: true, admin, orgId: staff.organization_id as string, userId: data.user.id };
}

/** Apply a paid plan to a company (used by the webhook and manual activation). */
export async function activatePlan(
  admin: SupabaseClient,
  orgId: string,
  input: {
    plan: string;
    interval: "monthly" | "yearly";
    periodEnd: string | null;
    gateway?: string;
    customerId?: string | null;
    subscriptionId?: string | null;
  }
) {
  return admin.from("organizations").update({
    plan: input.plan,
    subscription_status: "active",
    billing_interval: input.interval,
    current_period_end: input.periodEnd,
    trial_ends_at: null,
    ...(input.gateway ? { gateway: input.gateway } : {}),
    ...(input.customerId ? { gateway_customer_id: input.customerId } : {}),
    ...(input.subscriptionId ? { gateway_subscription_id: input.subscriptionId } : {}),
  }).eq("id", orgId);
}
