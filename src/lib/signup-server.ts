import "server-only";
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mailerConfigured } from "@/lib/mailer";
import { hasCompanyLifecycle } from "@/lib/tenancy-server";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — self-service trial signup helpers (SERVER ONLY).

   Signup is OPEN only when:
     • the multi-company database update (0160) is applied, and
     • SIGNUP_ENABLED is not "false", and
     • e-mail can be verified (SMTP configured), or SIGNUP_ALLOW_UNVERIFIED=true
       is set on purpose (testing only — anyone could sign up with any e-mail).
   Otherwise the page says "ask RepairOX for an account" and platform admins
   create companies from the platform console.
   ────────────────────────────────────────────────────────────────────────── */

export const CODE_TTL_MIN = 15;
export const MAX_CODE_ATTEMPTS = 5;

export type SignupConfig = {
  enabled: boolean;
  needsCode: boolean;
  trialDays: number;
  trialPlan: string;
  trialPlanName: string | null;
  reason?: string;
};

export async function signupConfig(admin: SupabaseClient): Promise<SignupConfig> {
  const base = { enabled: false, needsCode: true, trialDays: 7, trialPlan: "pro", trialPlanName: null };
  if (process.env.SIGNUP_ENABLED === "false") return { ...base, reason: "disabled" };
  if (!(await hasCompanyLifecycle(admin))) return { ...base, reason: "not_ready" };
  const allowUnverified = process.env.SIGNUP_ALLOW_UNVERIFIED === "true";
  const canMail = mailerConfigured();
  if (!canMail && !allowUnverified) return { ...base, reason: "no_email" };
  const { data: rows } = await admin.from("platform_settings").select("key, value").in("key", ["default_trial_days", "default_trial_plan"]);
  const cfg = Object.fromEntries((rows ?? []).map((r: any) => [r.key, r.value]));
  const trialDays = Number(cfg.default_trial_days ?? 7) || 7;
  const trialPlan = String(cfg.default_trial_plan ?? "pro");
  const { data: plan } = await admin.from("plans").select("name").eq("id", trialPlan).maybeSingle();
  return { enabled: true, needsCode: canMail, trialDays, trialPlan, trialPlanName: (plan?.name as string) ?? null };
}

function secret(): string {
  return process.env.SIGNUP_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "repairox-signup";
}

export function hashCode(email: string, code: string): string {
  return createHmac("sha256", secret()).update(`${email.toLowerCase()}:${code}`).digest("hex");
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/* Small in-memory burst limiter (per server instance). The DB counts in the
   routes are the durable limit. */
const hits = new Map<string, { n: number; t: number }>();
export function burstLimited(key: string, max = 10, windowMs = 60_000): boolean {
  const now = Date.now();
  // Bound memory by dropping EXPIRED windows (never every counter at once, so
  // flooding the map with fake keys can't reset a real attacker's count).
  if (hits.size > 5000) {
    for (const [k, w] of hits) if (now - w.t > windowMs) hits.delete(k);
    if (hits.size > 5000) {
      let n = hits.size - 5000;
      for (const k of hits.keys()) { if (n-- <= 0) break; hits.delete(k); }
    }
  }
  const w = hits.get(key);
  if (!w || now - w.t > windowMs) { hits.set(key, { n: 1, t: now }); return false; }
  w.n += 1;
  return w.n > max;
}

export { normalizePhone } from "@/lib/provision-company";
