import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { EMAIL_RE } from "@/lib/mailer";
import { normalizeEmail } from "@/lib/auth";
import { requestIp } from "@/lib/platform-server";
import { passwordProblem, provisionCompany } from "@/lib/provision-company";
import { burstLimited, hashCode, MAX_CODE_ATTEMPTS, normalizePhone, signupConfig } from "@/lib/signup-server";

export const dynamic = "force-dynamic";

const CODE_MESSAGES: Record<string, string> = {
  wrong: "That code is not right. Check the e-mail and try again.",
  locked: "Too many wrong codes. Ask for a new one.",
  expired: "This code has expired. Ask for a new one.",
  missing: "Ask for a code first, then enter it here.",
};

/* POST /api/signup/complete — verify the e-mail code and create the company.
   body: { email, code, companyName, ownerName, phone, password, storeName?,
           city?, website (honeypot, must stay empty) }
   Creates a brand-new, EMPTY company on a free trial (length + plan from the
   platform settings). The browser then signs in with the new password.
   The code check is one atomic, row-locked database call: parallel guesses
   can't get past the attempt limit, and a code works once. */
export async function POST(req: Request) {
  const ip = requestIp(req);
  if (burstLimited(`signup-complete:${ip}`, 8)) {
    return NextResponse.json({ ok: false, error: "Too many attempts. Please wait a minute." }, { status: 429 });
  }
  let admin;
  try { admin = createAdminClient(); } catch { return NextResponse.json({ ok: false, error: "Signup is unavailable right now." }, { status: 503 }); }
  const cfg = await signupConfig(admin);
  if (!cfg.enabled) return NextResponse.json({ ok: false, error: "Self-service signup is not open. Please contact RepairOX for an account." }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");
  // Bots fill every field; people never see this one.
  if (str("website")) return NextResponse.json({ ok: true });

  const email = normalizeEmail(str("email"));
  const companyName = str("companyName");
  const ownerName = str("ownerName");
  const phone = normalizePhone(str("phone"));
  const password = typeof body.password === "string" ? body.password : "";
  if (!EMAIL_RE.test(email)) return NextResponse.json({ ok: false, field: "email", error: "Enter a valid e-mail address." }, { status: 400 });
  if (companyName.length < 2 || companyName.length > 120) return NextResponse.json({ ok: false, field: "companyName", error: "Enter your company name." }, { status: 400 });
  if (ownerName.length < 2) return NextResponse.json({ ok: false, field: "ownerName", error: "Enter your name." }, { status: 400 });
  if (phone.length !== 10) return NextResponse.json({ ok: false, field: "phone", error: "Enter a 10-digit mobile number." }, { status: 400 });
  const pw = passwordProblem(password);
  if (pw) return NextResponse.json({ ok: false, field: "password", error: pw }, { status: 400 });

  // ── Prove the e-mail (when e-mail sending is configured) ──
  let codeAccepted = false;
  if (cfg.needsCode) {
    const code = str("code").replace(/\D/g, "");
    if (code.length !== 6) return NextResponse.json({ ok: false, field: "code", error: "Enter the 6-digit code from the e-mail." }, { status: 400 });
    const { data: verdict, error: vErr } = await admin.rpc("signup_check_code", {
      p_email: email, p_hash: hashCode(email, code), p_max_attempts: MAX_CODE_ATTEMPTS,
    });
    if (vErr) return NextResponse.json({ ok: false, error: "Could not check the code. Please try again." }, { status: 500 });
    if (verdict !== "ok") {
      return NextResponse.json({ ok: false, field: "code", error: CODE_MESSAGES[String(verdict)] ?? CODE_MESSAGES.wrong }, { status: 400 });
    }
    codeAccepted = true;
  }
  const releaseCode = async () => {
    if (codeAccepted) await admin.rpc("signup_release_code", { p_email: email }).then(() => {}, () => {});
  };

  // ── One free trial per mobile number ──
  const { data: phoneUsed } = await admin
    .from("organizations").select("id").eq("owner_phone", phone).eq("is_internal", false).limit(1);
  if ((phoneUsed?.length ?? 0) > 0) {
    await releaseCode();
    return NextResponse.json({ ok: false, field: "phone", error: "A trial was already started with this mobile number. Contact RepairOX to continue." }, { status: 409 });
  }

  const result = await provisionCompany(admin, {
    companyName,
    storeName: str("storeName") || companyName,
    city: str("city"),
    ownerName,
    ownerEmail: email,
    ownerPhone: phone,
    password,
    plan: cfg.trialPlan,
    trialDays: cfg.trialDays,
    source: "self_signup",
    signupIp: ip,
  });
  if (!result.ok) {
    if (result.reason !== "owner_already_has_company") await releaseCode();
    return NextResponse.json({ ok: false, reason: result.reason, field: result.reason === "owner_already_has_company" ? "email" : undefined, error: result.error }, { status: result.status });
  }
  await admin.from("platform_company_events").insert({
    organization_id: result.organizationId,
    action: "create",
    description: `Self signup: ${cfg.trialDays}-day ${cfg.trialPlan} trial`,
    actor_email: email,
  }).then(() => {}, () => {});
  return NextResponse.json({ ok: true, email, trialDays: cfg.trialDays });
}
