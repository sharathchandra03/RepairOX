/* GET    /api/automated-bills/:id  → the schedule + its invoices + send history.
   PATCH  /api/automated-bills/:id  → { action: "pause" | "resume" } or a full edit (same body as create).
   DELETE /api/automated-bills/:id  → stop it (already-created invoices stay). */
import { NextResponse } from "next/server";
import { requirePermission, ADMIN_ROLES } from "@/lib/api-auth";
import { firstSlotOnOrAfter, nextRunFor, parseBillInput } from "@/lib/automated-bills";
import { rowToBill, todayIn } from "@/lib/automated-bills-server";
import { loadScopedBill } from "@/lib/automated-bills-access";
export const dynamic = "force-dynamic";
const KEYS = ["manage_invoices"];
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const { id } = await ctx.params;
  const row = await loadScopedBill(g.admin, id, g.staffId, g.orgId, g.permissions, ADMIN_ROLES.includes(g.roleId));
  if (!row) return NextResponse.json({ ok: false, error: "Automated bill not found." }, { status: 404 });
  const [inv, msgs] = await Promise.all([
    g.admin.from("automated_bill_invoices").select("invoice_id, due_date, created_at").eq("organization_id", g.orgId).eq("bill_id", id).order("created_at", { ascending: false }).limit(100),
    g.admin.from("automated_bill_messages").select("invoice_id, kind, channel, to_address, status, error, created_at").eq("organization_id", g.orgId).eq("bill_id", id).order("created_at", { ascending: false }).limit(100),
  ]);
  const ids = (inv.data ?? []).map((r) => r.invoice_id as string);
  const { data: invRows } = ids.length
    ? await g.admin.from("invoices").select("id, status, total, paid_amount").eq("organization_id", g.orgId).in("id", ids)
    : { data: [] as any[] };
  const byId = new Map((invRows ?? []).map((r) => [r.id as string, r]));
  return NextResponse.json({
    ok: true, bill: rowToBill(row),
    invoices: (inv.data ?? []).map((r) => ({ invoiceId: r.invoice_id, dueDate: r.due_date, createdAt: r.created_at, status: byId.get(r.invoice_id as string)?.status ?? "—", total: Number(byId.get(r.invoice_id as string)?.total ?? 0) })),
    messages: (msgs.data ?? []).map((m) => ({ invoiceId: m.invoice_id, kind: m.kind, channel: m.channel, to: m.to_address, status: m.status, error: m.error, at: m.created_at })),
  });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const { id } = await ctx.params;
  const row = await loadScopedBill(g.admin, id, g.staffId, g.orgId, g.permissions, ADMIN_ROLES.includes(g.roleId));
  if (!row) return NextResponse.json({ ok: false, error: "Automated bill not found." }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const { data: s } = await g.admin.from("organization_settings").select("timezone").eq("organization_id", g.orgId).maybeSingle();
  const today = todayIn(s?.timezone as string | undefined);
  const now = new Date().toISOString();

  if (body.action === "pause") {
    const { error } = await g.admin.from("automated_bills").update({ status: "paused", updated_at: now }).eq("id", id).eq("organization_id", g.orgId);
    return error ? NextResponse.json({ ok: false, error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
  }
  if (body.action === "resume") {
    // Skip the slots missed while paused instead of billing them all at once.
    const idx = firstSlotOnOrAfter(row.start_date, row.repeat_every, row.repeat_unit, today);
    const next = nextRunFor(row.start_date, row.end_date, row.repeat_every, row.repeat_unit, idx);
    const patch = next
      ? { status: "active", occurrence_index: Math.max(idx, row.occurrence_index ?? 0), next_run_date: nextRunFor(row.start_date, row.end_date, row.repeat_every, row.repeat_unit, Math.max(idx, row.occurrence_index ?? 0)), updated_at: now }
      : { status: "completed", next_run_date: null, updated_at: now };
    const { error } = await g.admin.from("automated_bills").update(patch).eq("id", id).eq("organization_id", g.orgId);
    return error ? NextResponse.json({ ok: false, error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
  }

  const p = parseBillInput(body);
  if (!p.ok) return NextResponse.json({ ok: false, error: p.error }, { status: 400 });
  const v = p.value;
  const idx = firstSlotOnOrAfter(v.startDate, v.repeatEvery, v.repeatUnit, today);
  const next = nextRunFor(v.startDate, v.endDate, v.repeatEvery, v.repeatUnit, idx);
  const { error } = await g.admin.from("automated_bills").update({
    customer_id: v.customerId, customer_name: v.customerName, phone: v.phone || null, email: v.email || null, items: v.items,
    tax_rate: v.taxRate, discount: v.discount, notes: v.notes || null, terms: v.terms || null, start_date: v.startDate, end_date: v.endDate,
    repeat_every: v.repeatEvery, repeat_unit: v.repeatUnit, payment_terms_days: v.paymentTermsDays, channels: v.channels, reminders: v.reminders,
    occurrence_index: idx, next_run_date: next, status: next ? (row.status === "paused" ? "paused" : "active") : "completed", last_error: null, updated_at: now,
  }).eq("id", id).eq("organization_id", g.orgId);
  return error ? NextResponse.json({ ok: false, error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const { id } = await ctx.params;
  const row = await loadScopedBill(g.admin, id, g.staffId, g.orgId, g.permissions, ADMIN_ROLES.includes(g.roleId));
  if (!row) return NextResponse.json({ ok: false, error: "Automated bill not found." }, { status: 404 });
  const { error } = await g.admin.from("automated_bills").update({ deleted_at: new Date().toISOString(), status: "paused" }).eq("id", id).eq("organization_id", g.orgId);
  return error ? NextResponse.json({ ok: false, error: error.message }, { status: 500 }) : NextResponse.json({ ok: true });
}
