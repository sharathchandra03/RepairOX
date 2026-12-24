/* GET /api/share/:token — PUBLIC (no login) customer view of ONE document.
   Returns a scrubbed copy of the document row + the store's print settings so
   the /d/:token page can render the same printout staff see. Never returns
   internal notes, costs or other records. Rate limited per IP. */
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { invoiceIsDraft, publicDocRow, publicSettingsRow, type ShareDocType } from "@/lib/document-share-server";
export const dynamic = "force-dynamic";

const hits = new Map<string, { n: number; t: number }>();
function limited(ip: string): boolean {
  const now = Date.now(), w = hits.get(ip);
  if (!w || now - w.t > 60_000) { hits.set(ip, { n: 1, t: now }); return false; }
  w.n += 1;
  if (hits.size > 5000) hits.clear();
  return w.n > 60;
}
const TABLE: Record<ShareDocType, string> = { invoice: "invoices", ticket: "tickets", quotation: "quotations" };

export async function GET(req: Request, { params }: { params: { token: string } }) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  if (limited(ip)) return NextResponse.json({ ok: false, error: "Too many requests. Please try again in a minute." }, { status: 429 });
  const token = params.token ?? "";
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return NextResponse.json({ ok: false, error: "This link is not valid." }, { status: 404 });
  let admin;
  try { admin = createAdminClient(); } catch { return NextResponse.json({ ok: false, error: "Document viewing is unavailable right now." }, { status: 503 }); }

  const { data: link } = await admin.from("document_share_links")
    .select("id, organization_id, doc_type, doc_id, format, revoked_at, open_count").eq("token", token).maybeSingle();
  const { data: settingsRow } = link
    ? await admin.from("organization_settings").select("*").eq("organization_id", link.organization_id).maybeSingle()
    : { data: null };
  const store = { name: (settingsRow?.store_name as string) || null, phone: (settingsRow?.phone as string) || (settingsRow?.mobile as string) || null };
  if (!link || link.revoked_at) {
    return NextResponse.json({ ok: false, error: "This link is no longer active.", store }, { status: 404 });
  }
  const type = link.doc_type as ShareDocType;
  // Document ids repeat across companies (0158): look it up inside the link's company.
  const { data: row } = await admin.from(TABLE[type]).select("*").eq("id", link.doc_id).eq("organization_id", link.organization_id).maybeSingle();
  if (!row || row.deleted_at || row.organization_id !== link.organization_id) {
    return NextResponse.json({ ok: false, error: "This document is no longer available.", store }, { status: 404 });
  }
  if (type === "invoice" && invoiceIsDraft(row)) {
    return NextResponse.json({ ok: false, error: "This invoice is not ready yet.", store }, { status: 404 });
  }
  let ticketNo: string | null = null;
  if (type === "invoice" && row.ticket_id) {
    const { data: t } = await admin.from("tickets").select("ticket_no").eq("id", row.ticket_id).eq("organization_id", link.organization_id).maybeSingle();
    ticketNo = (t?.ticket_no as string) ?? null;
  }
  // Fire-and-forget open tracking.
  void admin.from("document_share_links").update({ last_opened_at: new Date().toISOString(), open_count: (link.open_count ?? 0) + 1 }).eq("id", link.id);

  return NextResponse.json({
    ok: true,
    type,
    format: link.format,
    row: publicDocRow(row),
    ticketNo,
    settings: publicSettingsRow(settingsRow),
    store,
  }, { headers: { "Cache-Control": "no-store" } });
}
