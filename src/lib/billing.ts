import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { effectivePlanId, isOverLimit, limitMessage, trialDaysLeft, type PlanLimitReason, type PlanRow } from "@/lib/plans";
/* Server-side billing snapshot + limit checks. The DB triggers in migration
   0154 are the final block; these checks give a clean API error first. */
export type BillingSnapshot = {
  orgId: string;
  plan: string;
  effectivePlan: PlanRow;
  status: string;
  trialEndsAt: string | null;
  trialDaysLeft: number | null;
  currentPeriodEnd: string | null;
  billingInterval: string | null;
  isInternal: boolean;
  usage: { stores: number; users: number };
  plans: PlanRow[];
};
export async function getBillingSnapshot(admin: SupabaseClient, orgId: string): Promise<BillingSnapshot | null> {
  const [{ data: org }, { data: plans }, stores, users] = await Promise.all([
    admin.from("organizations")
      .select("plan, subscription_status, trial_ends_at, current_period_end, billing_interval, is_internal")
      .eq("id", orgId).maybeSingle(),
    admin.from("plans").select("*").order("sort_order", { ascending: true }),
    admin.from("branches").select("*", { count: "exact", head: true }).eq("organization_id", orgId).eq("is_active", true),
    admin.from("staff").select("*", { count: "exact", head: true }).eq("organization_id", orgId).eq("status", "active"),
  ]);
  if (!org || !plans?.length) return null;
  const planRows = plans as PlanRow[];
  const effId = effectivePlanId(org as any, planRows);
  const effective = planRows.find((p) => p.id === effId) ?? planRows[0];
  return {
    orgId,
    plan: (org.plan as string) ?? "free",
    effectivePlan: effective,
    status: (org.subscription_status as string) ?? "active",
    trialEndsAt: (org.trial_ends_at as string) ?? null,
    trialDaysLeft: trialDaysLeft(org as any),
    currentPeriodEnd: (org.current_period_end as string) ?? null,
    billingInterval: (org.billing_interval as string) ?? null,
    isInternal: !!org.is_internal,
    usage: { stores: stores.count ?? 0, users: users.count ?? 0 },
    plans: planRows,
  };
}
export type LimitCheck =
  | { ok: true }
  | { ok: false; status: 402; body: { ok: false; reason: "plan_limit"; limit: PlanLimitReason; max: number | null; plan: string; error: string } };
/** Check whether the company can add `adding` more active stores/users. */
export async function checkPlanLimit(
  admin: SupabaseClient, orgId: string, kind: PlanLimitReason, adding = 1
): Promise<LimitCheck> {
  const snap = await getBillingSnapshot(admin, orgId);
  if (!snap) return { ok: true }; // billing not set up yet (migration pending): never block
  const max = kind === "stores" ? snap.effectivePlan.max_stores : snap.effectivePlan.max_users;
  const current = kind === "stores" ? snap.usage.stores : snap.usage.users;
  if (!isOverLimit(max, current + adding - 1)) return { ok: true };
  return {
    ok: false, status: 402,
    body: { ok: false, reason: "plan_limit", limit: kind, max, plan: snap.effectivePlan.id, error: limitMessage(kind, max, snap.effectivePlan.name) },
  };
}
/** Map the DB trigger error (PLAN_LIMIT_STORES / PLAN_LIMIT_USERS) to a clean 402 body. */
export function planLimitFromDbError(message: string | undefined | null) {
  const m = /PLAN_LIMIT_(STORES|USERS)/.exec(message ?? "");
  if (!m) return null;
  return { ok: false as const, reason: "plan_limit" as const, limit: m[1].toLowerCase() as PlanLimitReason, error: message ?? "Plan limit reached." };
}
