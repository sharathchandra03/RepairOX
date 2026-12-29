/* GET /api/cron/automated-bills — called once a day by Vercel Cron (vercel.json).
   Creates every invoice that is due and sends invoices + payment reminders.
   Protected by CRON_SECRET (Vercel sends it as "Authorization: Bearer <secret>"). */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { createAdminClient } from "@/lib/supabase-admin";
import { runAutomatedBills } from "@/lib/automated-bills-server";
import { shareOrigin } from "@/lib/document-share-server";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = !!secret && got.length === secret.length && timingSafeEqual(Buffer.from(got), Buffer.from(secret));
  if (!ok) return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  const summary = await runAutomatedBills(createAdminClient(), { origin: shareOrigin(req) });
  return NextResponse.json({ ok: true, summary });
}
