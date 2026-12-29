/* GET  /api/automated-bills  → this company's recurring-bill schedules.
   POST /api/automated-bills  → create one. Permission: manage_invoices.
   Invoices are generated and sent by the daily cron (/api/cron/automated-bills). */
import { NextResponse } from "next/server";
import { requirePermission, ADMIN_ROLES } from "@/lib/api-auth";
import { firstSlotOnOrAfter, nextRunFor, parseBillInput } from "@/lib/automated-bills";
import { rowToBill, todayIn } from "@/lib/automated-bills-server";
import { visibleBranchIds, resolveBillBranch } from "@/lib/automated-bills-access";
export const dynamic = "force-dynamic";
const KEYS = ["manage_invoices"];

export async function GET(req: Request) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const branches = await visibleBranchIds(g.admin, g.staffId, g.orgId, g.permissions, ADMIN_ROLES.includes(g.roleId));
  let q = g.admin.from("automated_bills").select("*").eq("organization_id", g.orgId).is("deleted_at", null).order("created_at", { ascending: false }).limit(500);
  if (branches) q = q.or(`branch_id.is.null,branch_id.in.(${branches.join(",")})`);
  const { data, error } = await q;
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, bills: (data ?? []).map(rowToBill) });
}

export async function POST(req: Request) {
  const g = await requirePermission(req, KEYS);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const p = parseBillInput(body);
  if (!p.ok) return NextResponse.json({ ok: false, error: p.error }, { status: 400 });
  const v = p.value;
  const branch = await resolveBillBranch(g.admin, g.staffId, g.orgId, g.permissions, ADMIN_ROLES.includes(g.roleId), typeof body.branchId === "string" ? body.branchId : null);
  if (!branch.ok) return NextResponse.json({ ok: false, error: branch.error }, { status: 403 });
  const { data: s } = await g.admin.from("organization_settings").select("timezone").eq("organization_id", g.orgId).maybeSingle();
  // A start date in the past is billed from today on, never back-filled.
  const idx = firstSlotOnOrAfter(v.startDate, v.repeatEvery, v.repeatUnit, todayIn(s?.timezone as string | undefined));
  const next = nextRunFor(v.startDate, v.endDate, v.repeatEvery, v.repeatUnit, idx);
  if (!next) return NextResponse.json({ ok: false, error: "The end date has already passed. Choose a later end date." }, { status: 400 });
  const { data, error } = await g.admin.from("automated_bills").insert({
    organization_id: g.orgId, branch_id: branch.branchId, customer_id: v.customerId, customer_name: v.customerName,
    phone: v.phone || null, email: v.email || null, items: v.items, tax_rate: v.taxRate, discount: v.discount,
    notes: v.notes || null, terms: v.terms || null, start_date: v.startDate, end_date: v.endDate, repeat_every: v.repeatEvery,
    repeat_unit: v.repeatUnit, payment_terms_days: v.paymentTermsDays, next_run_date: next, occurrence_index: idx,
    channels: v.channels, reminders: v.reminders, created_by: g.staffId,
  }).select("*").single();
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, bill: rowToBill(data) });
}
