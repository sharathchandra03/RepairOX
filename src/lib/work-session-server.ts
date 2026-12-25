import "server-only";
import type { WorkSessionRecord, BreakInterval } from "@/lib/work-session";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Work Session SERVER helpers (shared by the self + owner routes).

   DB-row ↔ engine-record mapping, caller-staff resolution and range helpers.
   All timestamps are server-authoritative (now()); the DB-row shape maps to
   the pure engine's WorkSessionRecord so the client runs the one engine.
   ────────────────────────────────────────────────────────────────────────── */

// A minimal structural type for the service-role Supabase client. We only use
// the chainable query builder, so `any` here keeps us decoupled from the exact
// generated types while staying confined to server code.
export type AdminLike = any;

export interface StaffRow {
  id: string;
  organization_id: string | null;
  branch_id: string | null;
  role_id?: string | null;
}

export async function resolveStaff(admin: AdminLike, authUserId: string): Promise<StaffRow | null> {
  const { data } = await admin
    .from("staff")
    .select("id, organization_id, branch_id, role_id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  return (data as StaffRow | null) ?? null;
}

/** Map a work_sessions DB row + its break rows into the engine record. */
export function rowToRecord(row: any, breakRows: any[]): WorkSessionRecord {
  const breaks: BreakInterval[] = (breakRows ?? [])
    .slice()
    .sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)))
    .map((b) => ({
      startedAt: b.started_at,
      endedAt: b.ended_at ?? null,
    }));
  return {
    id: row.id,
    staffId: row.staff_id,
    branchId: row.branch_id ?? null,
    startedAt: row.started_at,
    endedAt: row.ended_at ?? null,
    status: row.status,
    breaks,
    lastSeenAt: row.last_seen_at,
  };
}

/** Load a single session row's breaks and return the engine record. */
export async function loadSessionWithBreaks(admin: AdminLike, row: any): Promise<WorkSessionRecord> {
  const { data: breaks } = await admin
    .from("work_session_breaks")
    .select("id, started_at, ended_at")
    .eq("session_id", row.id)
    .order("started_at", { ascending: true });
  return rowToRecord(row, breaks ?? []);
}

/** A wide UTC window around "today" so the client can attribute to local
 *  dates in any timezone (±1 day covers all IANA offsets). */
export function todayRangeFor(nowMs = Date.now()): { from: string; to: string } {
  const from = new Date(nowMs - 36 * 60 * 60 * 1000).toISOString();
  const to = new Date(nowMs + 12 * 60 * 60 * 1000).toISOString();
  return { from, to };
}

/* ── CRM attendance: the app was closed → the session stops ────────────────
   The CRM heartbeats every 60s while the app is open. If an open session has
   not been seen for WEB_GAP_MS, the app was closed (tab shut, laptop asleep,
   browser quit). That session is closed at its LAST heartbeat, so the time the
   app was closed is never counted; the next open / heartbeat starts a fresh
   session. Ninja shifts are excluded: they are started/ended explicitly in the
   field app and a backgrounded phone must not split the shift. */
export const WEB_GAP_MS = 5 * 60 * 1000;
export function gapRolloverApplies(staff: StaffRow): boolean {
  return staff.role_id !== "ninja";
}
/** Close `row` at its last_seen_at if it went quiet for > WEB_GAP_MS.
 *  Returns true when it was closed (caller then opens a new session). */
export async function closeIfAbandoned(admin: AdminLike, row: any, nowMs = Date.now()): Promise<boolean> {
  if (!row || row.ended_at) return false;
  const lastSeen = Date.parse(row.last_seen_at ?? row.started_at);
  if (!(nowMs - lastSeen > WEB_GAP_MS)) return false;
  const endIso = new Date(Math.max(lastSeen, Date.parse(row.started_at))).toISOString();
  const { data: openBreaks } = await admin
    .from("work_session_breaks")
    .select("id, started_at")
    .eq("session_id", row.id)
    .is("ended_at", null);
  for (const b of openBreaks ?? []) {
    const bEnd = Date.parse(b.started_at) > Date.parse(endIso) ? b.started_at : endIso;
    await admin.from("work_session_breaks").update({ ended_at: bEnd }).eq("id", b.id).is("ended_at", null);
  }
  const { data: closed } = await admin
    .from("work_sessions")
    .update({ ended_at: endIso, status: "interrupted", end_reason: "auto_close" })
    .eq("id", row.id)
    .is("ended_at", null)
    .select("id")
    .maybeSingle();
  return !!closed;
}
