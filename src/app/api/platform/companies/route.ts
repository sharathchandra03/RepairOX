import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/platform-server";
import { provisionCompany, temporaryPassword } from "@/lib/provision-company";
import { EMAIL_RE } from "@/lib/mailer";

export const dynamic = "force-dynamic";

/* GET /api/platform/companies — every company on the platform with its plan,
   trial, access state and size. RepairOX platform admins only. */
export async function GET(req: Request) {
  const guard = await requirePlatformAdmin(req);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin } = guard;
  const [{ data: companies, error }, { data: plans }, { data: settings }] = await Promise.all([
    admin.rpc("platform_company_overview"),
    admin.from("plans").select("id, name, max_stores, max_users, price_monthly, sort_order").order("sort_order"),
    admin.from("platform_settings").select("key, value"),
  ]);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const cfg = Object.fromEntries((settings ?? []).map((s: any) => [s.key, s.value]));
  return NextResponse.json({ ok: true, companies: companies ?? [], plans: plans ?? [], settings: cfg });
}

/* POST /api/platform/companies — create a brand-new, empty company and its
   owner login. Body: { companyName, storeName?, city?, ownerName, ownerEmail,
   ownerPhone?, plan, trialDays (0 = active now), periodEnd?, password? }.
   When no password is given a temporary one is generated and returned ONCE so
   the admin can hand it to the owner (shown as "reset required"). */
export async function POST(req: Request) {
  const guard = await requirePlatformAdmin(req);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user } = guard;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const str = (k: string) => (typeof body[k] === "string" ? (body[k] as string).trim() : "");

  const companyName = str("companyName");
  const ownerName = str("ownerName");
  const ownerEmail = str("ownerEmail").toLowerCase();
  const plan = str("plan") || "pro";
  const trialDays = Number.isFinite(Number(body.trialDays)) ? Math.round(Number(body.trialDays)) : 7;
  if (!companyName) return NextResponse.json({ ok: false, error: "Enter the company name." }, { status: 400 });
  if (!ownerName) return NextResponse.json({ ok: false, error: "Enter the owner's name." }, { status: 400 });
  if (!EMAIL_RE.test(ownerEmail)) return NextResponse.json({ ok: false, error: "Enter a valid owner e-mail." }, { status: 400 });
  if (trialDays < 0 || trialDays > 365) return NextResponse.json({ ok: false, error: "Trial length must be 0–365 days." }, { status: 400 });
  let periodEnd: string | null = null;
  if (trialDays === 0 && str("periodEnd")) {
    const t = Date.parse(str("periodEnd"));
    if (Number.isNaN(t)) return NextResponse.json({ ok: false, error: "Paid-until date is not valid." }, { status: 400 });
    periodEnd = new Date(t).toISOString();
  }

  const given = str("password");
  const password = given || temporaryPassword();
  const result = await provisionCompany(admin, {
    companyName,
    storeName: str("storeName"),
    city: str("city"),
    ownerName,
    ownerEmail,
    ownerPhone: str("ownerPhone"),
    password,
    plan,
    trialDays,
    periodEnd,
    source: "platform",
    createdBy: user.id,
    // Generated passwords (server or console "Generate") are temporary: reset required.
    temporaryPassword: !given || body.temporary === true,
  });
  if (!result.ok) return NextResponse.json({ ok: false, reason: result.reason, error: result.error }, { status: result.status });
  await admin.from("platform_company_events").insert({
    organization_id: result.organizationId,
    action: "create",
    description: trialDays > 0 ? `Company created with a ${trialDays}-day ${plan} trial` : `Company created on ${plan}`,
    actor_auth_id: user.id,
    actor_email: user.email ?? null,
  }).then(() => {}, () => {});
  return NextResponse.json({
    ok: true,
    organizationId: result.organizationId,
    login: { email: ownerEmail, temporaryPassword: given ? null : password },
  });
}
