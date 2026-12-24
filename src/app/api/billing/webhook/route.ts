import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { activatePlan } from "@/lib/billing-server";
export const dynamic = "force-dynamic";

/* POST /api/billing/webhook — Razorpay events. THE only place a paid plan is
   unlocked. Verifies the HMAC signature on the RAW body, is idempotent on the
   gateway event id, and trusts only the org_id/plan_id stored in the
   subscription notes at checkout (never anything from the browser). */
export async function POST(req: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: "Webhook not configured." }, { status: 501 });

  const raw = await req.text();
  const sig = req.headers.get("x-razorpay-signature") ?? "";
  const expected = crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return NextResponse.json({ ok: false, error: "Bad signature." }, { status: 400 });
  }

  let event: any;
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ ok: false, error: "Bad payload." }, { status: 400 }); }
  const sub = event?.payload?.subscription?.entity;
  const eventId =
    req.headers.get("x-razorpay-event-id") ?? `${event?.event}:${event?.created_at}:${sub?.id ?? ""}`;
  const orgId: string | undefined = sub?.notes?.org_id;
  const planId: string | undefined = sub?.notes?.plan_id;
  const interval: "monthly" | "yearly" = sub?.notes?.interval === "yearly" ? "yearly" : "monthly";

  const admin = createAdminClient();
  // Idempotency: a repeated delivery of the same event is acknowledged and ignored.
  const { error: dup } = await admin.from("billing_events").insert({
    id: eventId, organization_id: orgId ?? null, gateway: "razorpay",
    event_type: String(event?.event ?? ""), payload: event,
  });
  if (dup) return NextResponse.json({ ok: true, duplicate: true });
  if (!orgId) return NextResponse.json({ ok: true, ignored: true });

  const periodEnd = sub?.current_end ? new Date(sub.current_end * 1000).toISOString() : null;
  switch (event.event) {
    case "subscription.activated":
    case "subscription.charged":
    case "subscription.resumed":
      if (planId) {
        await activatePlan(admin, orgId, {
          plan: planId, interval, periodEnd, gateway: "razorpay",
          customerId: sub?.customer_id, subscriptionId: sub?.id,
        });
      }
      break;
    case "subscription.pending":
      await admin.from("organizations").update({ subscription_status: "past_due" }).eq("id", orgId);
      break;
    case "subscription.halted":
    case "subscription.cancelled":
    case "subscription.completed":
      await admin.from("organizations").update({ subscription_status: "canceled" }).eq("id", orgId);
      break;
  }
  return NextResponse.json({ ok: true });
}
