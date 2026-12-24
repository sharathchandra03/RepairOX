import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { orgIdForAuthUser } from "@/lib/tenant";
export const dynamic = "force-dynamic";

/* POST /api/billing/checkout { plan, interval }
   Creates a Razorpay subscription for the caller's company and returns the
   hosted payment link. Company owners only (ADMIN_ROLES pass the guard; no
   other role holds the `manage_billing` key).
   Env: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and one Razorpay plan id per
   RepairOX plan/interval: RAZORPAY_PLAN_STARTER_MONTHLY, ..._YEARLY, etc.
   The plan is NEVER unlocked here. Only the verified webhook does that. */
export async function POST(req: Request) {
  // A company whose trial ended must still be able to pay to unlock itself.
  const guard = await requirePermission(req, ["manage_billing"], { allowInactiveCompany: true });
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user } = guard;
  const body = await req.json().catch(() => ({}));
  const planId = String(body?.plan ?? "").toLowerCase();
  const interval = body?.interval === "yearly" ? "yearly" : "monthly";
  const orgId = await orgIdForAuthUser(admin, user.id);
  if (!orgId) return NextResponse.json({ ok: false, error: "No organization." }, { status: 400 });

  const { data: plan } = await admin.from("plans").select("id, name").eq("id", planId).maybeSingle();
  if (!plan || plan.id === "free") return NextResponse.json({ ok: false, error: "Invalid plan." }, { status: 400 });

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const gatewayPlan = process.env[`RAZORPAY_PLAN_${planId.toUpperCase()}_${interval.toUpperCase()}`];
  if (!keyId || !keySecret || !gatewayPlan) {
    return NextResponse.json(
      { ok: false, reason: "payments_not_configured", error: "Online payments are not set up yet. Contact RepairOX to activate your plan." },
      { status: 501 }
    );
  }
  const res = await fetch("https://api.razorpay.com/v1/subscriptions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
    },
    body: JSON.stringify({
      plan_id: gatewayPlan,
      total_count: interval === "yearly" ? 10 : 120,
      customer_notify: 1,
      // The webhook reads these back to know WHICH company bought WHICH plan.
      notes: { org_id: orgId, plan_id: planId, interval },
    }),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json?.short_url) {
    return NextResponse.json({ ok: false, error: json?.error?.description ?? "Could not start checkout." }, { status: 502 });
  }
  await admin.from("organizations").update({ gateway: "razorpay", gateway_subscription_id: json.id }).eq("id", orgId);
  return NextResponse.json({ ok: true, url: json.short_url });
}
