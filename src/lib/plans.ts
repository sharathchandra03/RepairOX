/* Subscription plan helpers. Pure and client-safe (no server imports).
   MUST mirror the DB function public.org_effective_plan() (migration 0154). */
export type PlanId = "free" | "starter" | "pro" | "business";
export type SubscriptionStatus = "trialing" | "active" | "past_due" | "canceled";
export type FeatureKey = "reports" | "lead_intelligence" | "field_ops" | "multi_store" | "api_access" | "messaging_channels";
export type PlanRow = {
  id: string;
  name: string;
  description: string | null;
  price_monthly: number;
  price_yearly: number;
  max_stores: number | null;
  max_users: number | null;
  features: string[];
  sort_order: number;
};
export type OrgBillingRow = {
  plan: string | null;
  subscription_status: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  is_internal: boolean | null;
};
export const PAST_DUE_GRACE_DAYS = 5;
export const FEATURE_LABELS: Record<FeatureKey, string> = {
  reports: "Reports",
  lead_intelligence: "Lead Intelligence",
  field_ops: "Field Management (Pickup & Drop)",
  multi_store: "Multi-store access",
  api_access: "API access",
  messaging_channels: "Customer messaging (SMS, Email, WhatsApp, Facebook, Live chat)",
};
/** The plan id the company may use right now. */
export function effectivePlanId(org: OrgBillingRow, plans: Pick<PlanRow, "id">[], now = new Date()): string {
  if (org.is_internal) return "business";
  const plan = org.plan ?? "free";
  if (plan === "free" || !plans.some((p) => p.id === plan)) return "free";
  const t = now.getTime();
  const trialEnd = org.trial_ends_at ? Date.parse(org.trial_ends_at) : null;
  const periodEnd = org.current_period_end ? Date.parse(org.current_period_end) : null;
  switch (org.subscription_status) {
    case "trialing":
      return trialEnd !== null && trialEnd > t ? plan : "free";
    case "active":
      return periodEnd === null || periodEnd > t ? plan : "free";
    case "past_due":
      return periodEnd !== null && periodEnd + PAST_DUE_GRACE_DAYS * 86_400_000 > t ? plan : "free";
    default:
      return "free";
  }
}
/** null max = unlimited. */
export function isOverLimit(max: number | null, current: number): boolean {
  return max !== null && current >= max;
}
export function trialDaysLeft(org: OrgBillingRow, now = new Date()): number | null {
  if (org.subscription_status !== "trialing" || !org.trial_ends_at) return null;
  const ms = Date.parse(org.trial_ends_at) - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / 86_400_000);
}
export type PlanLimitReason = "stores" | "users";
export function limitMessage(kind: PlanLimitReason, max: number | null, planName: string): string {
  const what = kind === "stores" ? "stores" : "users";
  return `Your ${planName} plan allows ${max ?? "unlimited"} active ${what}. Upgrade your plan to add more.`;
}
