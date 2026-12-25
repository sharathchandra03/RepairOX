import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/platform-server";
import { localDateKey } from "@/lib/work-session";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

/* GET /api/platform/companies/[id] — one company: overview row, its stores,
   and the platform history (trial / plan / suspension changes). */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const guard = await requirePlatformAdmin(req);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin } = guard;
  const [{ data: all, error }, { data: plans }, { data: stores }, { data: history }] = await Promise.all([
    admin.rpc("platform_company_overview"),
    admin.from("plans").select("id, name, max_stores, max_users, price_monthly, sort_order").order("sort_order"),
    admin.from("branches").select("id, name, code, is_active, created_at").eq("organization_id", params.id).order("created_at"),
    admin.from("platform_company_events")
      .select("id, action, description, actor_email, created_at")
      .eq("organization_id", params.id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const company = ((all ?? []) as { id: string }[]).find((c) => c.id === params.id);
  if (!company) return NextResponse.json({ ok: false, error: "Company not found." }, { status: 404 });
  const usage = await loadUsage(admin, params.id);
  return NextResponse.json({ ok: true, company, plans: plans ?? [], stores: stores ?? [], history: history ?? [], usage });
}
const ONLINE_MS = 3 * 60_000; // heartbeat is 60s, so 3 min = online now
const USAGE_DAYS = 14;
/* Per-company team usage: who is online, hours per day, last sign-in. Read-only. */
async function loadUsage(admin: any, orgId: string) {
  const now = Date.now();
  const [{ data: staff }, { data: ws }, { data: us }] = await Promise.all([
    admin.from("staff").select("id, name, role_id, status, last_login, branch").eq("organization_id", orgId).eq("login_enabled", true),
    admin.from("app_usage_daily")
      .select("staff_id, day, seconds")
      .eq("organization_id", orgId).gte("day", new Date(now - (USAGE_DAYS + 1) * 86_400_000).toISOString().slice(0, 10)).limit(5000),
    admin.from("user_sessions")
      .select("staff_id, browser, os, device_type, last_activity, login_at")
      .eq("organization_id", orgId).is("revoked_at", null).order("last_activity", { ascending: false }).limit(1000),
  ]);
  // Real time in app (migration 0162): only counted while the app is open,
  // visible and used. Closing the app stops the count.
  const { data: settings } = await admin.from("organization_settings").select("timezone").eq("organization_id", orgId).maybeSingle();
  const tz = (settings?.timezone as string | null) || "Asia/Kolkata";
  const days: string[] = [];
  for (let i = USAGE_DAYS - 1; i >= 0; i--) {
    const k = localDateKey(now - i * 86_400_000, tz);
    if (!days.includes(k)) days.push(k);
  }
  const perDay: Record<string, number> = Object.fromEntries(days.map((d) => [d, 0]));
  const perStaff: Record<string, Record<string, number>> = {};
  for (const r of (ws ?? []) as { staff_id: string; day: string; seconds: number }[]) {
    if (!(r.day in perDay) || !(r.seconds > 0)) continue;
    const ms = r.seconds * 1000;
    perDay[r.day] += ms;
    (perStaff[r.staff_id] ??= {})[r.day] = ms;
  }
  const today = days[days.length - 1];
  const device: Record<string, { last: number; label: string }> = {};
  for (const r of us ?? []) {
    const t = Date.parse(r.last_activity);
    if (!device[r.staff_id] || t > device[r.staff_id].last) {
      device[r.staff_id] = { last: t, label: [r.browser, r.os].filter(Boolean).join(" on ") || "Unknown device" };
    }
  }
  const members = ((staff ?? []) as any[]).map((m) => {
    const mine = perStaff[m.id] ?? {};
    const activeDays = Object.values(mine).filter((v) => v > 0).length;
    const total = Object.values(mine).reduce((a, b) => a + b, 0);
    const dev = device[m.id];
    return {
      id: m.id as string,
      name: m.name as string,
      role: m.role_id as string | null,
      active: m.status === "active",
      lastLogin: m.last_login as string | null,
      lastSeen: dev ? new Date(dev.last).toISOString() : null,
      device: dev?.label ?? null,
      online: !!dev && now - dev.last <= ONLINE_MS,
      todayMin: Math.round((mine[today] ?? 0) / 60_000),
      avgMin: activeDays ? Math.round(total / activeDays / 60_000) : 0,
      activeDays,
    };
  }).sort((a, b) => Number(b.online) - Number(a.online) || b.todayMin - a.todayMin);
  return {
    days: days.map((d) => ({ day: d, minutes: Math.round(perDay[d] / 60_000) })),
    members,
    onlineNow: members.filter((m) => m.online).length,
    activeToday: members.filter((m) => m.todayMin > 0 || m.online).length,
  };
}

/* PATCH /api/platform/companies/[id] — platform admin actions on one company.
   body.action:
     extend_trial  { days }            add days to the trial (from today if it already ended)
     start_trial   { days, plan? }     (re)start a trial on a plan
     activate      { plan, months? | periodEnd? }  paid / manual activation
     suspend       { reason }          lock the company (data kept, read-only)
     unsuspend                         restore access
     set_plan      { plan }            change plan without touching dates
     notes         { notes }           internal notes (never shown to the company)
   Every change is written to the company's audit log. The original (internal)
   company can never be suspended or put on a trial from here. */
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const guard = await requirePlatformAdmin(req);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user } = guard;
  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  const action = String(body.action ?? "");

  const { data: org } = await admin
    .from("organizations")
    .select("id, name, plan, subscription_status, trial_ends_at, current_period_end, is_internal, suspended_at")
    .eq("id", params.id)
    .maybeSingle();
  if (!org) return NextResponse.json({ ok: false, error: "Company not found." }, { status: 404 });

  const planExists = async (id: string) =>
    !!id && !!(await admin.from("plans").select("id").eq("id", id).maybeSingle()).data;
  const days = Math.round(Number(body.days ?? 0));
  const now = Date.now();
  let patch: Record<string, unknown> | null = null;
  let summary = "";

  if (org.is_internal && ["suspend", "start_trial", "extend_trial"].includes(action)) {
    return NextResponse.json({ ok: false, error: "The RepairOX company itself can't be suspended or put on a trial." }, { status: 400 });
  }

  switch (action) {
    case "extend_trial": {
      if (!(days >= 1 && days <= 365)) return NextResponse.json({ ok: false, error: "Extend by 1–365 days." }, { status: 400 });
      const base = org.trial_ends_at && Date.parse(org.trial_ends_at) > now ? Date.parse(org.trial_ends_at) : now;
      patch = { subscription_status: "trialing", trial_ends_at: new Date(base + days * DAY).toISOString() };
      summary = `Trial extended by ${days} day(s)`;
      break;
    }
    case "start_trial": {
      if (!(days >= 1 && days <= 365)) return NextResponse.json({ ok: false, error: "Trial length must be 1–365 days." }, { status: 400 });
      const plan = String(body.plan ?? org.plan ?? "pro");
      if (!(await planExists(plan)) || plan === "free") return NextResponse.json({ ok: false, error: "Choose a paid plan for the trial." }, { status: 400 });
      patch = { plan, subscription_status: "trialing", trial_ends_at: new Date(now + days * DAY).toISOString(), current_period_end: null };
      summary = `Trial started: ${days} day(s) on ${plan}`;
      break;
    }
    case "activate": {
      const plan = String(body.plan ?? "");
      if (!(await planExists(plan))) return NextResponse.json({ ok: false, error: "Choose a plan." }, { status: 400 });
      let end: string | null = null;
      if (body.periodEnd) {
        const t = Date.parse(String(body.periodEnd));
        if (Number.isNaN(t) || t <= now) return NextResponse.json({ ok: false, error: "Paid-until must be a future date." }, { status: 400 });
        end = new Date(t).toISOString();
      } else if (body.months !== undefined && body.months !== null && body.months !== "") {
        const m = Math.round(Number(body.months));
        if (!(m >= 1 && m <= 60)) return NextResponse.json({ ok: false, error: "Months must be 1–60." }, { status: 400 });
        const d = new Date(now);
        d.setMonth(d.getMonth() + m);
        end = d.toISOString();
      }
      patch = { plan, subscription_status: "active", trial_ends_at: null, current_period_end: end, gateway: "manual" };
      summary = `Activated on ${plan}${end ? ` until ${end.slice(0, 10)}` : " (no end date)"}`;
      break;
    }
    case "suspend": {
      const reason = String(body.reason ?? "").trim();
      if (!reason) return NextResponse.json({ ok: false, error: "Give a reason for the suspension." }, { status: 400 });
      patch = { suspended_at: new Date(now).toISOString(), suspended_reason: reason.slice(0, 300) };
      summary = `Suspended: ${reason}`;
      break;
    }
    case "unsuspend":
      patch = { suspended_at: null, suspended_reason: null };
      summary = "Suspension lifted";
      break;
    case "set_plan": {
      const plan = String(body.plan ?? "");
      if (!(await planExists(plan))) return NextResponse.json({ ok: false, error: "Choose a plan." }, { status: 400 });
      patch = { plan };
      summary = `Plan set to ${plan}`;
      break;
    }
    case "notes": {
      const notes = String(body.notes ?? "").slice(0, 4000);
      const { error } = await admin.from("organization_platform_meta")
        .upsert({ organization_id: org.id, internal_notes: notes, updated_at: new Date(now).toISOString() }, { onConflict: "organization_id" });
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      await admin.from("platform_company_events").insert({
        organization_id: org.id, action, description: "Internal notes updated", actor_auth_id: user.id, actor_email: user.email ?? null,
      }).then(() => {}, () => {});
      return NextResponse.json({ ok: true });
    }
    default:
      return NextResponse.json({ ok: false, error: "Unknown action." }, { status: 400 });
  }

  const { error } = await admin.from("organizations").update({ ...patch, updated_at: new Date(now).toISOString() }).eq("id", org.id);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });

  // Platform history lives in its own server-only table: the company can't
  // write fake entries into it and never sees which RepairOX person acted.
  await admin.from("platform_company_events").insert({
    organization_id: org.id,
    action,
    description: summary,
    actor_auth_id: user.id,
    actor_email: user.email ?? null,
    previous_value: {
      plan: org.plan, subscription_status: org.subscription_status, trial_ends_at: org.trial_ends_at,
      current_period_end: org.current_period_end, suspended_at: org.suspended_at,
    },
    new_value: patch,
  }).then(() => {}, () => {});

  return NextResponse.json({ ok: true });
}
