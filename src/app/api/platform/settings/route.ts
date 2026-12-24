import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/platform-server";

export const dynamic = "force-dynamic";

/* PATCH /api/platform/settings — platform-wide switches.
   body: { trialEndBehaviour?: "lock" | "downgrade", defaultTrialDays?: 1–90,
           defaultTrialPlan?: <paid plan id> } */
export async function PATCH(req: Request) {
  const guard = await requirePlatformAdmin(req);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin } = guard;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const rows: { key: string; value: unknown; updated_at: string }[] = [];
  const at = new Date().toISOString();

  if (body.trialEndBehaviour !== undefined) {
    if (body.trialEndBehaviour !== "lock" && body.trialEndBehaviour !== "downgrade") {
      return NextResponse.json({ ok: false, error: "Choose lock or downgrade." }, { status: 400 });
    }
    rows.push({ key: "trial_end_behaviour", value: body.trialEndBehaviour, updated_at: at });
  }
  if (body.defaultTrialDays !== undefined) {
    const d = Math.round(Number(body.defaultTrialDays));
    if (!(d >= 1 && d <= 90)) return NextResponse.json({ ok: false, error: "Trial length must be 1–90 days." }, { status: 400 });
    rows.push({ key: "default_trial_days", value: d, updated_at: at });
  }
  if (body.defaultTrialPlan !== undefined) {
    const plan = String(body.defaultTrialPlan);
    const { data } = await admin.from("plans").select("id").eq("id", plan).maybeSingle();
    if (!data || plan === "free") return NextResponse.json({ ok: false, error: "Choose a paid plan." }, { status: 400 });
    rows.push({ key: "default_trial_plan", value: plan, updated_at: at });
  }
  if (!rows.length) return NextResponse.json({ ok: false, error: "Nothing to update." }, { status: 400 });
  const { error } = await admin.from("platform_settings").upsert(rows, { onConflict: "key" });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
