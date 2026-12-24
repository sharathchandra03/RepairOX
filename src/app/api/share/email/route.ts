/* POST /api/share/email  { type, id, format, to, message?, pdfBase64?, pdfName? }
   Sends the customer an email with a "View document" button (the share link)
   and, when provided, the PDF attached. Same permission / scope / draft rules
   as /api/share/link. Every attempt is logged in document_share_emails. */
import { NextResponse } from "next/server";
import { requirePermission, ADMIN_ROLES } from "@/lib/api-auth";
import {
  ALL_SHARE_KEYS, checkShareAccess, getOrCreateShareLink, isShareDocType, isShareFormat, shareOrigin, type ShareDocType,
} from "@/lib/document-share-server";
import { mailerConfigured, sendMail, EMAIL_RE, escapeHtml } from "@/lib/mailer";
export const dynamic = "force-dynamic";

const NOUN: Record<ShareDocType, string> = { invoice: "invoice", ticket: "service ticket", quotation: "quotation" };
const MAX_PDF_BYTES = 6 * 1024 * 1024;

function money(n: unknown): string {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "";
}

export async function POST(req: Request) {
  const guard = await requirePermission(req, ALL_SHARE_KEYS);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  if (!mailerConfigured()) {
    return NextResponse.json({ ok: false, error: "Email sending is not set up yet. Add the SMTP settings to the server environment." }, { status: 503 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!isShareDocType(body.type) || typeof body.id !== "string" || !body.id || body.id.length > 80) {
    return NextResponse.json({ ok: false, error: "Invalid document." }, { status: 400 });
  }
  const to = typeof body.to === "string" ? body.to.trim() : "";
  if (!EMAIL_RE.test(to) || to.length > 200) return NextResponse.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });
  const format = isShareFormat(body.format) ? body.format : "a4";
  const note = typeof body.message === "string" ? body.message.trim().slice(0, 2000) : "";

  const type = body.type;
  const access = await checkShareAccess(guard.admin, guard.user.id, guard.permissions, ADMIN_ROLES.includes(guard.roleId), type, body.id);
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
  const link = await getOrCreateShareLink(guard.admin, type, access.row, format, access.caller.staffId);
  if ("error" in link) return NextResponse.json({ ok: false, error: link.error }, { status: 400 });
  const url = `${shareOrigin(req)}/d/${link.token}`;

  let attachment: { filename: string; content: Buffer; contentType: string } | undefined;
  if (typeof body.pdfBase64 === "string" && body.pdfBase64) {
    const buf = Buffer.from(body.pdfBase64, "base64");
    if (buf.length > MAX_PDF_BYTES) return NextResponse.json({ ok: false, error: "The PDF is too large to attach." }, { status: 413 });
    if (buf.subarray(0, 4).toString() === "%PDF") {
      const name = typeof body.pdfName === "string" && /^[\w .()-]{1,120}\.pdf$/i.test(body.pdfName) ? body.pdfName : `${access.row.id}.pdf`;
      attachment = { filename: name, content: buf, contentType: "application/pdf" };
    }
  }

  const { data: s } = await guard.admin.from("organization_settings").select("store_name, phone, mobile, email, logo, email_config")
    .eq("organization_id", access.row.organization_id).maybeSingle();
  const storeName = (s?.store_name as string) || "Our store";
  const storePhone = (s?.phone as string) || (s?.mobile as string) || "";
  const storeEmail = (s?.email as string) || "";
  // Settings → Integrations → Email.
  const ec = (s?.email_config && typeof s.email_config === "object" ? s.email_config : {}) as { replyTo?: unknown; signature?: unknown; bccStore?: unknown };
  const replyTo = typeof ec.replyTo === "string" && EMAIL_RE.test(ec.replyTo.trim()) ? ec.replyTo.trim() : storeEmail;
  const signature = typeof ec.signature === "string" ? ec.signature.trim().slice(0, 600) : "";
  const bcc = ec.bccStore === true && EMAIL_RE.test(replyTo) ? replyTo : undefined;
  const row = access.row;
  const ref = (row.quotation_no as string) || (row.ticket_no as string) || row.id;
  const customer = (row.customer as string) || (row.customer_name as string) || "";
  const amount = type === "invoice" ? money(row.total) : type === "quotation" ? money(row.amount) : money(row.amount);
  const noun = NOUN[type];
  const subject = `Your ${noun} ${ref} from ${storeName}`;

  const lines = [
    `Hi${customer ? ` ${customer}` : ""},`,
    `Your ${noun} ${ref}${amount ? ` (${amount})` : ""} from ${storeName} is ready.`,
  ];
  const text = [
    ...lines, "", note, note ? "" : null, `View or download it here: ${url}`,
    attachment ? "A PDF copy is attached." : null, "", signature || null, signature ? "" : null, `${storeName}${storePhone ? ` · ${storePhone}` : ""}`,
  ].filter((l) => l !== null).join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#F3F5FB;font-family:Arial,Helvetica,sans-serif;color:#1F2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px -12px rgba(30,40,90,.25)">
<tr><td style="background:linear-gradient(90deg,#2B3FA8,#4361EE);background-color:#3450D8;padding:20px 24px;color:#fff">
<div style="font-size:18px;font-weight:700">${escapeHtml(storeName)}</div>
<div style="font-size:13px;opacity:.85;margin-top:2px">${escapeHtml(noun[0].toUpperCase() + noun.slice(1))} ${escapeHtml(ref)}</div></td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 10px;font-size:15px">${escapeHtml(lines[0])}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${escapeHtml(lines[1])}</p>
${note ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;white-space:pre-line;background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:12px">${escapeHtml(note)}</p>` : ""}
<p style="margin:22px 0;text-align:center"><a href="${escapeHtml(url)}" style="display:inline-block;background:#4361EE;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 26px;border-radius:12px">View ${escapeHtml(noun)}</a></p>
${attachment ? `<p style="margin:0 0 8px;font-size:13px;color:#6B7280;text-align:center">A PDF copy is attached to this email.</p>` : ""}
<p style="margin:0;font-size:12px;color:#9CA3AF;text-align:center;word-break:break-all">Or open: ${escapeHtml(url)}</p>
${signature ? `<p style="margin:18px 0 0;font-size:13px;line-height:1.5;white-space:pre-line;color:#374151">${escapeHtml(signature)}</p>` : ""}
</td></tr>
<tr><td style="border-top:1px solid #E5E7EB;padding:14px 24px;font-size:12px;color:#6B7280">${escapeHtml(storeName)}${storePhone ? ` · ${escapeHtml(storePhone)}` : ""}${storeEmail ? ` · ${escapeHtml(storeEmail)}` : ""}</td></tr>
</table></td></tr></table></body></html>`;

  const log = { organization_id: row.organization_id, doc_type: type, doc_id: row.id, link_id: link.id, to_email: to, sent_by: access.caller.staffId };
  try {
    await sendMail({ to, subject, html, text, replyTo: replyTo || undefined, bcc, fromName: storeName, attachments: attachment ? [attachment] : undefined });
  } catch (e: any) {
    const msg = String(e?.message ?? "Email could not be sent.").slice(0, 500);
    await guard.admin.from("document_share_emails").insert({ ...log, status: "failed", error: msg });
    return NextResponse.json({ ok: false, error: `Email could not be sent: ${msg}` }, { status: 502 });
  }
  await guard.admin.from("document_share_emails").insert({ ...log, status: "sent" });
  return NextResponse.json({ ok: true, url });
}
