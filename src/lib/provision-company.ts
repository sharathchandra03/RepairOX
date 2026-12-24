import "server-only";
import { randomInt } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeEmail } from "@/lib/auth";
import { authUserIdByEmail, escapeLike } from "@/lib/tenancy-server";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — create a brand-new, empty company. SERVER ONLY.

   1. create the owner's login (Supabase Auth, hashed password), marked
      `rox_provisioning` so a crash between the steps can be cleaned up
   2. create_organization(): company + first store + settings + this
      company's own copy of the built-in roles + the owner (Master Shop
      Owner), all in ONE database transaction
   3. if step 2 fails, the login from step 1 is removed again — but only after
      confirming the company really was not created (a timeout can hide a
      commit), so a failed attempt never leaves a half-made company behind.
   The new company starts with zero customers / tickets / invoices.
   ────────────────────────────────────────────────────────────────────────── */

export type ProvisionInput = {
  companyName: string;
  storeName?: string;
  storeAddress?: string;
  city?: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone?: string;
  password: string;
  plan: string;
  /** 0 = no trial (active / paid from day one). */
  trialDays: number;
  /** Paid companies only: when the paid period ends (ISO). */
  periodEnd?: string | null;
  source: "platform" | "self_signup";
  createdBy?: string | null;
  signupIp?: string | null;
  temporaryPassword?: boolean;
};

export type ProvisionResult =
  | { ok: true; organizationId: string; branchId: string; staffId: string; authUserId: string }
  | { ok: false; status: number; reason: string; error: string };

const FRIENDLY: Record<string, string> = {
  owner_already_has_company: "This e-mail already belongs to a RepairOX account. Sign in instead, or use another e-mail.",
  company_name_invalid: "Enter a company name (up to 120 characters).",
  owner_email_invalid: "Enter a valid e-mail address.",
  owner_name_required: "Enter the owner's name.",
  plan_unknown: "Choose a valid plan.",
  trial_days_invalid: "Trial length must be between 0 and 365 days.",
  role_templates_missing: "Company templates are not set up yet. Run the database update first.",
};

/** A login left behind by a provisioning attempt that crashed is reusable after this long. */
const STALE_PROVISIONING_MS = 10 * 60_000;

export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return "Use at least 8 characters for the password.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Use letters and numbers in the password.";
  return null;
}

/** Last 10 digits of a phone number (Indian mobile format), "" when empty. */
export function normalizePhone(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** A readable temporary password (no look-alike characters). */
export function temporaryPassword(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += letters[randomInt(letters.length)];
  for (let i = 0; i < 4; i++) out += digits[randomInt(digits.length)];
  return out;
}

export type LoginState =
  | { kind: "none" }
  | { kind: "exists" }
  /** A login from a crashed provisioning attempt, with no company: safe to remove. */
  | { kind: "stale"; authUserId: string };

/** Does this e-mail already have a RepairOX login (in ANY company)? */
export async function loginState(admin: SupabaseClient, email: string): Promise<LoginState> {
  const norm = normalizeEmail(email);
  const { data: staff } = await admin.from("staff").select("id").ilike("email", escapeLike(norm)).limit(1);
  if ((staff?.length ?? 0) > 0) return { kind: "exists" };
  const authId = await authUserIdByEmail(admin, norm);
  if (!authId) return { kind: "none" };
  const { data: u } = await admin.auth.admin.getUserById(authId);
  const meta = (u?.user?.app_metadata ?? {}) as Record<string, unknown>;
  const created = u?.user?.created_at ? Date.parse(u.user.created_at) : Date.now();
  if (meta.rox_provisioning === true && Date.now() - created > STALE_PROVISIONING_MS) {
    const { data: owner } = await admin.from("staff").select("id").eq("auth_user_id", authId).limit(1);
    if (!owner?.length) return { kind: "stale", authUserId: authId };
  }
  return { kind: "exists" };
}

export async function emailHasLogin(admin: SupabaseClient, email: string): Promise<boolean> {
  return (await loginState(admin, email)).kind === "exists";
}

export async function provisionCompany(admin: SupabaseClient, input: ProvisionInput): Promise<ProvisionResult> {
  const email = normalizeEmail(input.ownerEmail);
  const pwIssue = passwordProblem(input.password);
  if (pwIssue) return { ok: false, status: 400, reason: "weak_password", error: pwIssue };

  const state = await loginState(admin, email);
  if (state.kind === "exists") {
    return { ok: false, status: 409, reason: "owner_already_has_company", error: FRIENDLY.owner_already_has_company };
  }
  if (state.kind === "stale") {
    const { error: delErr } = await admin.auth.admin.deleteUser(state.authUserId);
    if (delErr) return { ok: false, status: 409, reason: "owner_already_has_company", error: FRIENDLY.owner_already_has_company };
  }

  const { data: created, error: authErr } = await admin.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    user_metadata: { name: input.ownerName.trim(), company: input.companyName.trim() },
    app_metadata: { rox_provisioning: true },
  });
  if (authErr || !created?.user) {
    const dup = /registered|exists/i.test(authErr?.message ?? "");
    return {
      ok: false,
      status: dup ? 409 : 400,
      reason: dup ? "owner_already_has_company" : "auth_failed",
      error: dup ? FRIENDLY.owner_already_has_company : authErr?.message ?? "Could not create the login.",
    };
  }
  const authUserId = created.user.id;

  const { data, error } = await admin.rpc("create_organization", {
    p: {
      name: input.companyName.trim(),
      store_name: input.storeName?.trim() || "Main Store",
      store_address: input.storeAddress?.trim() || "",
      city: input.city?.trim() || "",
      owner_auth_user_id: authUserId,
      owner_name: input.ownerName.trim(),
      owner_email: email,
      owner_phone: normalizePhone(input.ownerPhone) || null,
      plan: input.plan,
      trial_days: input.trialDays,
      period_end: input.periodEnd ?? null,
      signup_source: input.source,
      created_by: input.createdBy ?? null,
      signup_ip: input.signupIp ?? null,
      temporary_password: !!input.temporaryPassword,
    },
  });

  if (error || !data) {
    // A network error can hide a successful commit: look before deleting.
    const { data: made } = await admin
      .from("staff").select("id, organization_id, branch_id").eq("auth_user_id", authUserId).maybeSingle();
    if (made?.organization_id) {
      await admin.auth.admin.updateUserById(authUserId, { app_metadata: { rox_provisioning: false } }).catch(() => {});
      return { ok: true, organizationId: made.organization_id as string, branchId: made.branch_id as string, staffId: made.id as string, authUserId };
    }
    const { error: delErr } = await admin.auth.admin.deleteUser(authUserId);
    if (delErr) console.error("[provisionCompany] could not remove the unused login", authUserId, delErr.message);
    const code = Object.keys(FRIENDLY).find((k) => (error?.message ?? "").includes(k));
    return {
      ok: false,
      status: code === "owner_already_has_company" ? 409 : 400,
      reason: code ?? "create_failed",
      error: code ? FRIENDLY[code] : `Could not create the company: ${error?.message ?? "unknown error"}`,
    };
  }

  await admin.auth.admin.updateUserById(authUserId, { app_metadata: { rox_provisioning: false } }).catch(() => {});
  const r = data as { organization_id: string; branch_id: string; staff_id: string };
  return { ok: true, organizationId: r.organization_id, branchId: r.branch_id, staffId: r.staff_id, authUserId };
}
