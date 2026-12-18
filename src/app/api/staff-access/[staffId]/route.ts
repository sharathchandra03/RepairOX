import { NextResponse } from "next/server";
import { requirePermission, keysBeyondAuthority, ADMIN_ROLES } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/* Per-person access exceptions (migration 0151).
   GET  /api/staff-access/[staffId]  → { overrides: [{kind,key,effect}] }
   PUT  /api/staff-access/[staffId]  body { overrides: [{kind,key,effect}] } — REPLACES the set.
   Gated on manage_roles. Same-organisation only. Owners can't be restricted.
   No privilege escalation: an editor can only ADD permissions they could grant
   to a role themselves; removing access is always allowed. Audited. */

type Ovr = { kind: "permission" | "page" | "area"; key: string; effect: "grant" | "deny" | "hidden" | "visible" };
const VALID: Record<Ovr["kind"], Ovr["effect"][]> = {
  permission: ["grant", "deny"],
  area: ["grant", "deny"],
  page: ["hidden", "visible"],
};

async function loadTarget(admin: any, callerAuthId: string, staffId: string) {
  const [{ data: me }, { data: target }] = await Promise.all([
    admin.from("staff").select("id, name, organization_id").eq("auth_user_id", callerAuthId).maybeSingle(),
    admin.from("staff").select("id, name, role_id, organization_id").eq("id", staffId).maybeSingle(),
  ]);
  if (!target || !me || target.organization_id !== me.organization_id) return { me, target: null };
  return { me, target };
}

export async function GET(req: Request, { params }: { params: { staffId: string } }) {
  const guard = await requirePermission(req, "manage_roles");
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { target } = await loadTarget(guard.admin, guard.user.id, params.staffId);
  if (!target) return NextResponse.json({ ok: false, error: "Person not found." }, { status: 404 });
  const { data, error } = await guard.admin
    .from("staff_access_overrides").select("kind, key, effect").eq("staff_id", params.staffId);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true, overrides: data ?? [] });
}

export async function PUT(req: Request, { params }: { params: { staffId: string } }) {
  const guard = await requirePermission(req, "manage_roles");
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user, roleId: callerRoleId, permissions: callerPerms } = guard;
  const { me, target } = await loadTarget(admin, user.id, params.staffId);
  if (!target) return NextResponse.json({ ok: false, error: "Person not found." }, { status: 404 });
  if (ADMIN_ROLES.includes(target.role_id)) {
    return NextResponse.json({ ok: false, error: "Owners always have full access and can't be restricted." }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const raw: unknown[] = Array.isArray(body?.overrides) ? body.overrides : [];
  const seen = new Set<string>();
  const rows: Ovr[] = [];
  for (const r of raw as any[]) {
    const kind = r?.kind, key = typeof r?.key === "string" ? r.key.trim() : "", effect = r?.effect;
    if (!(kind in VALID) || !key || key === "*" || !VALID[kind as Ovr["kind"]].includes(effect)) {
      return NextResponse.json({ ok: false, error: `Invalid entry: ${JSON.stringify(r)}` }, { status: 400 });
    }
    const id = `${kind}:${key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({ kind, key, effect });
  }

  const granted = rows.filter((r) => r.kind === "permission" && r.effect === "grant").map((r) => r.key);
  const beyond = keysBeyondAuthority(granted, callerRoleId, callerPerms);
  if (beyond.length > 0) {
    return NextResponse.json(
      { ok: false, reason: "escalation", error: `You can't give permissions you don't have: ${beyond.join(", ")}.`, keys: beyond },
      { status: 403 },
    );
  }

  const { data: beforeRows } = await admin.from("staff_access_overrides").select("kind, key, effect").eq("staff_id", target.id);
  const { error: delErr } = await admin.from("staff_access_overrides").delete().eq("staff_id", target.id);
  if (delErr) return NextResponse.json({ ok: false, error: delErr.message }, { status: 400 });
  if (rows.length) {
    const { error } = await admin.from("staff_access_overrides").insert(rows.map((r) => ({
      organization_id: target.organization_id, staff_id: target.id, kind: r.kind, key: r.key, effect: r.effect, updated_by: me?.id ?? null,
    })));
    if (error) {
      if (beforeRows?.length) {
        await admin.from("staff_access_overrides").insert(beforeRows.map((r: any) => ({ ...r, organization_id: target.organization_id, staff_id: target.id })));
      }
      return NextResponse.json({ ok: false, error: `Could not save: ${error.message}` }, { status: 400 });
    }
  }

  try {
    await admin.from("audit_log").insert({
      organization_id: target.organization_id,
      module: "roles_permissions",
      entity_type: "staff",
      record_id: target.id,
      action_type: "update",
      action: "person_access_changed",
      severity: "info",
      description: `Personal access for ${target.name} updated by ${me?.name ?? "an administrator"}.`,
      previous_value: { overrides: beforeRows ?? [] },
      new_value: { overrides: rows },
    });
  } catch { /* audit is best-effort */ }

  return NextResponse.json({ ok: true });
}
