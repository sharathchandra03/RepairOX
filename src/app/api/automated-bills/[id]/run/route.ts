/* POST /api/automated-bills/:id/run → create the NEXT invoice now and send it (a quick way to test a schedule). */
import { NextResponse } from "next/server";
import { requirePermission, ADMIN_ROLES } from "@/lib/api-auth";
import { runAutomatedBills } from "@/lib/automated-bills-server";
import { loadScopedBill } from "@/lib/automated-bills-access";
import { shareOrigin } from "@/lib/document-share-server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const g = await requirePermission(req, ["manage_invoices"]);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const { id } = await ctx.params;
  const row = await loadScopedBill(g.admin, id, g.staffId, g.orgId, g.permissions, ADMIN_ROLES.includes(g.roleId));
  if (!row) return NextResponse.json({ ok: false, error: "Automated bill not found." }, { status: 404 });
  if (row.status !== "active") return NextResponse.json({ ok: false, error: "Resume this schedule first." }, { status: 409 });
  const sum = await runAutomatedBills(g.admin, { origin: shareOrigin(req), orgId: g.orgId, billId: id, force: true });
  return NextResponse.json({ ok: true, summary: sum });
}
