import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { createAdminClient } from "@/lib/supabase-admin";
import { EMAIL_RE, escapeHtml, sendMail } from "@/lib/mailer";
import { normalizeEmail } from "@/lib/auth";
import { requestIp } from "@/lib/platform-server";
import { loginState } from "@/lib/provision-company";
import { burstLimited, CODE_TTL_MIN, hashCode, newCode, signupConfig } from "@/lib/signup-server";

export const dynamic = "force-dynamic";

/* POST /api/signup/start  { email } — e-mail a 6-digit code that proves the
   person owns the address.
   • Limits (durable, counted in the DB): 3 codes per e-mail per 15 minutes,
     8 per IP per hour; plus a per-instance burst limit.
   • The answer is the same whether or not the e-mail already has an account,
     so this endpoint can't be used to find out who uses RepairOX. An existing
     user gets a "you already have an account" e-mail instead of a code. */
export async function POST(req: Request) {
  const ip = requestIp(req);
  if (burstLimited(`signup-start:${ip}`, 6)) {
    return NextResponse.json({ ok: false, error: "Too many attempts. Please wait a minute." }, { status: 429 });
  }
  let admin;
  try { admin = createAdminClient(); } catch { return NextResponse.json({ ok: false, error: "Signup is unavailable right now." }, { status: 503 }); }
  const cfg = await signupConfig(admin);
  if (!cfg.enabled) return NextResponse.json({ ok: false, reason: cfg.reason, error: "Self-service signup is not open. Please contact RepairOX for an account." }, { status: 403 });
  if (!cfg.needsCode) return NextResponse.json({ ok: true, codeSent: false });

  const body = (await req.json().catch(() => ({}))) as { email?: unknown };
  const email = normalizeEmail(String(body.email ?? ""));
  if (!EMAIL_RE.test(email) || /[%_\\]/.test(email.split("@")[1] ?? "")) {
    return NextResponse.json({ ok: false, error: "Enter a valid e-mail address." }, { status: 400 });
  }

  // Durable limits FIRST (before any lookup).
  const since15 = new Date(Date.now() - 15 * 60_000).toISOString();
  const since60 = new Date(Date.now() - 60 * 60_000).toISOString();
  const [{ count: perEmail }, { count: perIp }] = await Promise.all([
    admin.from("signup_verifications").select("id", { count: "exact", head: true }).eq("email", email).gte("created_at", since15),
    admin.from("signup_verifications").select("id", { count: "exact", head: true }).eq("ip", ip).gte("created_at", since60),
  ]);
  if ((perEmail ?? 0) >= 3 || (perIp ?? 0) >= 8) {
    return NextResponse.json({ ok: false, error: "Too many codes requested. Please try again later." }, { status: 429 });
  }

  const exists = (await loginState(admin, email)).kind === "exists";
  const code = newCode();
  // An existing account gets an unguessable placeholder row (it still counts
  // toward the limits above, and no code that could ever match is issued).
  const { error } = await admin.from("signup_verifications").insert({
    email,
    code_hash: exists ? randomBytes(32).toString("hex") : hashCode(email, code),
    expires_at: new Date(Date.now() + CODE_TTL_MIN * 60_000).toISOString(),
    ip,
  });
  if (error) return NextResponse.json({ ok: false, error: "Could not start signup. Please try again." }, { status: 500 });

  try {
    if (exists) {
      const origin = new URL(req.url).origin;
      await sendMail({
        to: email,
        subject: "You already have a RepairOX account",
        text: `Someone (hopefully you) tried to start a new RepairOX trial with this e-mail. This e-mail already has an account, so no new company was created. Sign in at ${origin}/login. If this wasn't you, you can ignore this e-mail.`,
        html: `<p>Someone (hopefully you) tried to start a new RepairOX trial with this e-mail.</p><p>This e-mail already has an account, so no new company was created. <a href="${escapeHtml(origin)}/login">Sign in here</a>.</p><p>If this wasn't you, you can ignore this e-mail.</p>`,
        fromName: "RepairOX",
      });
    } else {
      await sendMail({
        to: email,
        subject: `Your RepairOX code: ${code}`,
        text: `Your RepairOX verification code is ${code}. It expires in ${CODE_TTL_MIN} minutes. If you did not ask for it, ignore this e-mail.`,
        html: `<p>Your RepairOX verification code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${escapeHtml(code)}</p><p>It expires in ${CODE_TTL_MIN} minutes. If you did not ask for it, you can ignore this e-mail.</p>`,
        fromName: "RepairOX",
      });
    }
  } catch {
    return NextResponse.json({ ok: false, error: "We could not send the e-mail. Check the address and try again." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, codeSent: true, expiresInMinutes: CODE_TTL_MIN });
}
