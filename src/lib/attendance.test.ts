import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SHIFT, dayResult, monthDays, summarizeMonth, suggestedPay, type DayInput, type ManualMark } from "./attendance";
import type { WorkSessionRecord } from "./work-session";

const TZ = "Asia/Kolkata";
const NOW = new Date("2026-07-20T12:00:00Z").getTime(); // Mon 20 Jul 2026, 17:30 IST
const sess = (startIST: string, endIST: string | null, o: Partial<WorkSessionRecord> = {}): WorkSessionRecord => {
  const iso = (t: string) => new Date(`${t}+05:30`).toISOString();
  return { id: `${startIST}`, staffId: "S", branchId: null, startedAt: iso(startIST), endedAt: endIST ? iso(endIST) : null, status: endIST ? "completed" : "open", breaks: [], lastSeenAt: iso(endIST ?? startIST), ...o };
};
const base = (o: Partial<DayInput>): DayInput => ({ date: "2026-07-14", tz: TZ, nowMs: NOW, rules: DEFAULT_SHIFT, sessions: [], tracked: true, ...o });
const mark = (status: ManualMark["status"], o: Partial<ManualMark> = {}): ManualMark => ({ status, inAt: null, outAt: null, note: "", markedBy: "", ...o });

test("CRM: a full day of login time is present, with lateness against shift start + grace", () => {
  const brk = { startedAt: new Date("2026-07-14T13:00:00+05:30").toISOString(), endedAt: new Date("2026-07-14T14:00:00+05:30").toISOString() };
  const r = dayResult(base({ sessions: [sess("2026-07-14T10:20:00", "2026-07-14T19:20:00", { breaks: [brk] })] }));
  assert.equal(r.kind, "present"); assert.equal(r.source, "crm"); assert.equal(r.netMs, 8 * 3_600_000);
  assert.equal(r.late, true); assert.equal(r.lateMin, 20);
  assert.equal(dayResult(base({ sessions: [sess("2026-07-14T10:10:00", "2026-07-14T19:00:00")] })).late, false); // inside the 15 min grace
});
test("CRM: half day, short hours, absent, and a day still in progress", () => {
  assert.equal(dayResult(base({ sessions: [sess("2026-07-14T10:00:00", "2026-07-14T15:00:00")] })).kind, "half_day");
  assert.equal(dayResult(base({ sessions: [sess("2026-07-14T10:00:00", "2026-07-14T11:00:00")] })).kind, "short");
  assert.equal(dayResult(base({})).kind, "absent");
  const open = sess("2026-07-20T10:00:00", null, { lastSeenAt: new Date(NOW - 60_000).toISOString() });
  const today = dayResult(base({ date: "2026-07-20", sessions: [open] }));
  assert.equal(today.live, true);
  assert.ok(["present", "half_day", "today_pending"].includes(today.kind));
});
test("closed-app time never counts: a session not heard from for 5+ minutes stops at its last heartbeat", () => {
  const stale = sess("2026-07-14T10:00:00", null, { lastSeenAt: new Date("2026-07-14T11:00:00+05:30").toISOString() });
  const r = dayResult(base({ sessions: [stale] }));
  assert.equal(r.netMs, 3_600_000); assert.equal(r.kind, "short"); assert.equal(r.live, false);
});
test("a manual mark beats the CRM record; non-CRM staff with no mark are 'not marked', never silently absent", () => {
  const full = sess("2026-07-14T10:00:00", "2026-07-14T19:00:00");
  assert.equal(dayResult(base({ sessions: [full], manual: mark("leave", { note: "fever" }) })).kind, "leave");
  assert.equal(dayResult(base({ sessions: [full], manual: mark("leave") })).source, "manual");
  assert.equal(dayResult(base({ tracked: false })).kind, "not_marked");
  const m = dayResult(base({ tracked: false, manual: mark("present", { inAt: new Date("2026-07-14T10:30:00+05:30").toISOString(), outAt: new Date("2026-07-14T18:30:00+05:30").toISOString() }) }));
  assert.equal(m.kind, "present"); assert.equal(m.netMs, 8 * 3_600_000); assert.equal(m.late, true);
});
test("week off, holiday, future days, joining date and the tracking start", () => {
  assert.equal(dayResult(base({ date: "2026-07-12" })).kind, "week_off"); // Sunday
  assert.equal(dayResult(base({ date: "2026-07-15", holiday: "Festival" })).kind, "holiday");
  assert.equal(dayResult(base({ date: "2026-07-25" })).kind, "upcoming");
  assert.equal(dayResult(base({ date: "2026-07-20" })).kind, "today_pending");
  assert.equal(dayResult(base({ date: "2026-07-03", joinDate: "2026-07-10" })).kind, "not_joined");
  assert.equal(dayResult(base({ date: "2026-07-03", trackFrom: "2026-07-10" })).kind, "not_marked");
  assert.equal(dayResult(base({ date: "2026-07-14", trackFrom: "2026-07-10" })).kind, "absent");
  const onOff = dayResult(base({ date: "2026-07-12", sessions: [sess("2026-07-12T10:00:00", "2026-07-12T19:00:00")] }));
  assert.equal(onOff.kind, "present"); assert.equal(onOff.extra, true);
});
test("month summary: paid days, working days, lateness; suggested pay by salary type", () => {
  const days = monthDays("2026-07");
  const results = days.map((d) => {
    if (d === "2026-07-01") return dayResult(base({ date: d, sessions: [sess(`${d}T10:30:00`, `${d}T19:00:00`)] }));       // present, late
    if (d === "2026-07-02") return dayResult(base({ date: d, sessions: [sess(`${d}T10:00:00`, `${d}T15:00:00`)] }));       // half day
    if (d === "2026-07-03") return dayResult(base({ date: d, manual: mark("leave") }));
    if (d === "2026-07-06") return dayResult(base({ date: d, holiday: "Fest" }));
    return dayResult(base({ date: d, tracked: false }));
  });
  const s = summarizeMonth(results);
  assert.equal(s.days, 31); assert.equal(s.present, 1); assert.equal(s.halfDays, 1); assert.equal(s.leave, 1); assert.equal(s.holidays, 1);
  assert.equal(s.lateCount, 1); assert.equal(s.weekOffs, 4); // 5, 12, 19, 26 Jul (Sundays up to now count as rule rows; later ones too)
  assert.equal(s.payableDays, 1 + 0.5 + 1 + 1 + 4);
  assert.equal(suggestedPay({ type: "monthly", amount: 31000, summary: s }), null); // unmarked days → no figure
  s.notMarked = 0;
  const pay = suggestedPay({ type: "monthly", amount: 31000, summary: s })!;
  assert.equal(pay.amount, 1000 * (s.payableDays + s.remaining));
  assert.equal(suggestedPay({ type: "daily", amount: 500, summary: s })!.amount, 500 * (1 + 0.5 + 1 + 1));
  assert.equal(suggestedPay({ type: "commission", amount: 500, summary: s }), null);
  assert.equal(suggestedPay({ type: "monthly", amount: 0, summary: s }), null);
});
