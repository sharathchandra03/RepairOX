import { NextResponse } from "next/server";
import { getBillingSnapshot } from "@/lib/billing";
import { requireStaffOrg } from "@/lib/billing-server";
export const dynamic = "force-dynamic";

/* GET /api/billing — the caller's company plan, entitlements and usage.
   Any signed-in staff member may read it (needed for upgrade prompts). */
export async function GET(req: Request) {
  const g = await requireStaffOrg(req);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const snap = await getBillingSnapshot(g.admin, g.orgId);
  if (!snap) return NextResponse.json({ ok: true, billing: null });
  const { orgId: _orgId, ...billing } = snap;
  return NextResponse.json({
    ok: true,
    billing,
    paymentsConfigured: !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
  });
}
