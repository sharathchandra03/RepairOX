/* Settings → Integrations → Email.
   GET  /api/settings/email  → whether outgoing email is set up on the server + the sender address.
   POST /api/settings/email  { to? } → sends a test email (defaults to the caller's own address).
   SMTP credentials live only in the server environment; nothing secret is returned. */
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { mailerConfigured, mailerFromAddress, sendMail, EMAIL_RE, escapeHtml } from "@/lib/mailer";

export const dynamic = "force-dynamic";

const KEYS = ["manage_integrations", "manage_settings"];

export async function GET(req: Request) {
  const guard = await requirePermission(req, KEYS);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const from = mailerFromAddress();
  // Show the sender, but only the address part (no display-name parsing surprises).
  const addr = (from.match(/<([^>]+)>/)?.[1] ?? from).trim();
  return NextResponse.json({ ok: true, configured: mailerConfigured(), from: addr });
}

export async function POST(req: Request) {
  const guard = await requirePermission(req, KEYS);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  if (!mailerConfigured()) {
    return NextResponse.json({ ok: false, error: "Email sending is not set up on the server yet." }, { status: 503 });
  }
  const body = (await req.json().catch(() => ({}))) as { to?: unknown };
  const to = typeof body.to === "string" && body.to.trim() ? body.to.trim() : guard.user.email ?? "";
  if (!EMAIL_RE.test(to) || to.length > 200) return NextResponse.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });

  const { data: s } = await guard.admin.from("organization_settings").select("store_name, email, email_config").eq("organization_id", guard.orgId).maybeSingle();
  const storeName = (s?.store_name as string) || "RepairOX";
  const ec = (s?.email_config && typeof s.email_config === "object" ? s.email_config : {}) as { replyTo?: unknown; signature?: unknown };
  const replyTo = typeof ec.replyTo === "string" && EMAIL_RE.test(ec.replyTo.trim()) ? ec.replyTo.trim() : ((s?.email as string) || undefined);
  const signature = typeof ec.signature === "string" ? ec.signature.trim().slice(0, 600) : "";

  const text = `This is a test email from ${storeName}.\n\nIf you can read this, customer emails (invoices, tickets, quotations) will be delivered.${signature ? `\n\n${signature}` : ""}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1F2937;font-size:15px;line-height:1.5">
<p>This is a test email from <b>${escapeHtml(storeName)}</b>.</p>
<p>If you can read this, customer emails (invoices, tickets, quotations) will be delivered.</p>
${signature ? `<p style="white-space:pre-line;color:#374151">${escapeHtml(signature)}</p>` : ""}</div>`;
  try {
    await sendMail({ to, subject: `Test email from ${storeName}`, text, html, replyTo, fromName: storeName });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: `Email could not be sent: ${String(e?.message ?? "").slice(0, 300)}` }, { status: 502 });
  }
  return NextResponse.json({ ok: true, to });
}
