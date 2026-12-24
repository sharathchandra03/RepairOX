/* Platform console — company status vocabulary + pill tones (client-safe).
   One place decides how a company's state reads everywhere in the console. */
import { daysUntil } from "@/lib/company-access";

export type PlatformCompany = {
  id: string;
  name: string;
  slug: string | null;
  plan: string | null;
  subscription_status: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  is_internal: boolean;
  suspended_at: string | null;
  suspended_reason: string | null;
  owner_name: string | null;
  owner_email: string | null;
  owner_phone: string | null;
  signup_source: string | null;
  created_at: string;
  access_state: "ok" | "expired" | "suspended" | "missing";
  effective_plan: string | null;
  stores: number;
  users: number;
  tickets: number;
  invoices: number;
  last_activity: string | null;
  internal_notes: string | null;
};

export type PlatformPlan = { id: string; name: string; max_stores: number | null; max_users: number | null; price_monthly: number; sort_order: number };

export type CompanyStatusKey = "internal" | "trial" | "active" | "expired" | "suspended" | "past_due" | "free";

/** Ring/background/text classes per status (rounded-full pill, ring-1 ring-inset). */
export const COMPANY_STATUS_TONE: Record<CompanyStatusKey, string> = {
  internal: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  trial: "bg-sky-50 text-sky-700 ring-sky-200",
  active: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  expired: "bg-rose-50 text-rose-700 ring-rose-200",
  suspended: "bg-rose-100 text-rose-800 ring-rose-300",
  past_due: "bg-amber-50 text-amber-800 ring-amber-200",
  free: "bg-zinc-100 text-zinc-700 ring-zinc-200",
};

export const COMPANY_STATUS_DOT: Record<CompanyStatusKey, string> = {
  internal: "bg-indigo-500",
  trial: "bg-sky-500",
  active: "bg-emerald-500",
  expired: "bg-rose-500",
  suspended: "bg-rose-700",
  past_due: "bg-amber-500",
  free: "bg-zinc-400",
};

export function companyStatus(c: PlatformCompany): { key: CompanyStatusKey; label: string } {
  if (c.is_internal) return { key: "internal", label: "RepairOX (internal)" };
  if (c.access_state === "suspended") return { key: "suspended", label: "Suspended" };
  if (c.access_state === "expired") {
    return { key: "expired", label: c.subscription_status === "trialing" || c.subscription_status === "canceled" ? "Trial ended" : "Expired" };
  }
  if (c.subscription_status === "trialing") {
    const d = daysUntil(c.trial_ends_at);
    return { key: "trial", label: d === null ? "Trial" : d === 0 ? "Trial · ends today" : `Trial · ${d}d left` };
  }
  if (c.subscription_status === "past_due") return { key: "past_due", label: "Payment due" };
  if ((c.effective_plan ?? c.plan) === "free") return { key: "free", label: "Free plan" };
  return { key: "active", label: "Active" };
}

/** Trial days left (null when not on a trial or the trial already ended). */
export function trialLeft(c: PlatformCompany): number | null {
  if (c.subscription_status !== "trialing" || c.access_state !== "ok") return null;
  return daysUntil(c.trial_ends_at);
}

/** Share of the trial still left, 0..1 (for the progress bar). */
export function trialRemainingShare(c: PlatformCompany, now = Date.now()): number {
  if (!c.trial_ends_at) return 0;
  const end = Date.parse(c.trial_ends_at), start = Date.parse(c.created_at);
  const total = Math.max(end - start, 86_400_000);
  return Math.max(0, Math.min(1, (end - now) / total));
}

/** A trial that ends within this many days counts as "ending soon". */
export const ENDING_SOON_DAYS = 2;
export function isEndingSoon(c: PlatformCompany): boolean {
  const d = trialLeft(c);
  return d !== null && d <= ENDING_SOON_DAYS;
}

/** Filter strip buckets. */
export type CompanyBucket = "all" | "trial" | "ending" | "active" | "expired" | "suspended";
export function companyBucket(c: PlatformCompany): Exclude<CompanyBucket, "all"> | null {
  const s = companyStatus(c).key;
  if (s === "trial") return "trial";
  if (s === "active" || s === "past_due" || s === "free" || s === "internal") return "active";
  if (s === "expired") return "expired";
  if (s === "suspended") return "suspended";
  return null;
}
