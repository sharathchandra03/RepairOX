/* Automated Bills → Channels. Each company connects its OWN channels.
   GET  /api/messaging              → what is set up (never returns a secret).
   PUT  /api/messaging              → { email?, whatsapp?, sms? } save; a blank secret keeps the stored one.
   POST /api/messaging              → { channel, to } send a test message through the saved settings. */
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { normalizePhone } from "@/lib/automated-bills";
import { maskedChannels, mergeChannelInput, readChannels, sendEmailWith, sendSmsWith, sendWhatsAppWith, TEMPLATE_BODY } from "@/lib/messaging/providers";
import { escapeHtml } from "@/lib/mailer";
export const dynamic = "force-dynamic";
const KEYS = ["manage_integrations", "manage_settings", "manage_invoices"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function row(g: Extract<Awaited<ReturnType<typeof requirePermission>>, { ok: true }>) {
  const { data } = await g.admin.from("organization_messaging").select("email, whatsapp, sms").eq("organization_id", g.orgId).maybeSingle();
  return data as { email?: any; whatsapp?: any; sms?: any } | null;
}
function status(r: Awaited<ReturnType<typeof row>>) {
  const c = readChannels(r);
  return { email: !!c.email, whatsapp: !!c.whatsapp, sms: !!c.sms };
}

export async function GET(req: Request) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const r = await row(g);
  return NextResponse.json({ ok: true, configured: status(r), values: maskedChannels(r), templateBody: TEMPLATE_BODY });
}

export async function PUT(req: Request) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  const cur = await row(g);
  const merged = mergeChannelInput(cur, body);
  if ("error" in merged) return NextResponse.json({ ok: false, error: merged.error }, { status: 400 });
  const { error } = await g.admin.from("organization_messaging").upsert({ organization_id: g.orgId, ...merged, updated_by: g.staffId, updated_at: new Date().toISOString() });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const r = await row(g);
  return NextResponse.json({ ok: true, configured: status(r), values: maskedChannels(r) });
}

export async function POST(req: Request) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const body = (await req.json().catch(() => ({}))) as { channel?: unknown; to?: unknown };
  const to = typeof body.to === "string" ? body.to.trim() : "";
  const c = readChannels(await row(g));
  const { data: s } = await g.admin.from("organization_settings").select("store_name").eq("organization_id", g.orgId).maybeSingle();
  const store = (s?.store_name as string) || "Your store";
  const sample = { name: "Test", number: "INV-TEST", amount: "₹100", store, due: "today", link: "https://example.com/test" };
  if (body.channel === "email") {
    if (!c.email) return NextResponse.json({ ok: false, error: "Save your email settings first." }, { status: 400 });
    if (!EMAIL.test(to)) return NextResponse.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });
    const r = await sendEmailWith(c.email, { to, fromName: store, subject: `Test email from ${store}`, text: `This is a test email from ${store}. Automated bills will be delivered to your customers.`, html: `<p>This is a test email from <b>${escapeHtml(store)}</b>. Automated bills will be delivered to your customers.</p>` });
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: r.error }, { status: 502 });
  }
  const digits = normalizePhone(to);
  if (body.channel === "whatsapp" || body.channel === "sms") {
    if (digits.length < 11) return NextResponse.json({ ok: false, error: "Enter a valid mobile number." }, { status: 400 });
    if (body.channel === "whatsapp") {
      if (!c.whatsapp) return NextResponse.json({ ok: false, error: "Save your WhatsApp settings first." }, { status: 400 });
      const r = await sendWhatsAppWith(c.whatsapp, digits, sample);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: r.error }, { status: 502 });
    }
    if (!c.sms) return NextResponse.json({ ok: false, error: "Save your SMS settings first." }, { status: 400 });
    const r = await sendSmsWith(c.sms, digits, sample);
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: r.error }, { status: 502 });
  }
  return NextResponse.json({ ok: false, error: "Unknown channel." }, { status: 400 });
}
