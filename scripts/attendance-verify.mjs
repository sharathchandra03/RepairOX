// Employee attendance verification (DB layer, ALWAYS rolled back).
//   node scripts/attendance-verify.mjs [path/to/0172_employee_hr_attendance.sql]
// Applies the migration INSIDE the transaction, then drives the RPCs and reads as real users.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const ROOT = process.cwd();
function parseEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i === -1) continue;
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}
const env = { ...parseEnv(path.resolve(ROOT, ".env.local")), ...process.env };
const conn = env.SUPABASE_DB_URL || env.DATABASE_URL;
if (!conn) { console.error("SUPABASE_DB_URL missing in .env.local — cannot verify."); process.exit(1); }
const pg = (await import("pg")).default;
const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
await client.connect();
let pass = 0, fail = 0;
const ok = (label, cond, extra = "") => { cond ? pass++ : fail++; console.log(`  ${cond ? "PASS" : "FAIL"}  ${label}${extra ? `  — ${extra}` : ""}`); };
const section = (t) => console.log(`\n▸ ${t}`);
async function sys(sql, params = []) {
  await client.query("reset role");
  await client.query(`select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true)`);
  return (await client.query(sql, params)).rows;
}
async function as(authUid, sql, params = []) {
  await client.query("reset role");
  await client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: authUid, role: "authenticated" })]);
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [authUid]);
  await client.query("set local role authenticated");
  const rows = (await client.query(sql, params)).rows;
  await client.query("reset role");
  return rows;
}
async function tryAs(authUid, sql, params = []) {
  await client.query("savepoint sp");
  try { const rows = await as(authUid, sql, params); await client.query("release savepoint sp"); return { rows, error: null }; }
  catch (e) { await client.query("rollback to savepoint sp"); await client.query("reset role"); return { rows: [], error: e.message }; }
}
const mig = process.argv[2] || "supabase/migrations/0172_employee_hr_attendance.sql";
try {
  await client.query("begin");
  const [org] = await sys(`select id from organizations order by created_at limit 1`);
  const [storeA] = await sys(`select id from branches where organization_id = $1 order by created_at limit 1`, [org.id]);
  const tag = crypto.randomUUID().slice(0, 6);
  const [storeB] = await sys(`insert into branches (organization_id, name) values ($1, $2) returning id`, [org.id, `Att Store ${tag}`]);
  await client.query(fs.readFileSync(path.resolve(ROOT, mig), "utf8"));
  const mkRole = async (id, keys) => {
    await sys(`insert into roles (id, label, is_custom, organization_id) values ($1, $1, true, $2) on conflict do nothing`, [id, org.id]);
    for (const k of keys) await sys(`insert into role_permissions (role_id, permission_key, organization_id) values ($1, $2, $3) on conflict do nothing`, [id, k, org.id]);
    return id;
  };
  const mkUser = async (name, roleId, branch, login = true) => {
    const authId = login ? crypto.randomUUID() : null;
    if (login) await sys(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb)`, [authId, `at-${authId.slice(0, 8)}@example.test`]);
    const [st] = await sys(`insert into staff (auth_user_id, organization_id, branch_id, name, role_id, status, login_enabled, salary_amount) values ($1, $2, $3, $4, $5, 'active', $6, 0) returning id`, [authId, org.id, branch, name, roleId, login]);
    return { authId, staffId: st.id };
  };
  const boss = await mkUser("AT Boss", await mkRole(`at-boss-${tag}`, ["manage_attendance", "multi_store_access"]), storeA.id);
  const mgrA = await mkUser("AT Manager A", await mkRole(`at-mga-${tag}`, ["manage_attendance"]), storeA.id);
  const viewer = await mkUser("AT Viewer", await mkRole(`at-view-${tag}`, ["work_sessions_view_team"]), storeA.id);
  const seller = await mkUser("AT Seller", await mkRole(`at-sell-${tag}`, ["manage_invoices"]), storeA.id);
  const empA = await mkUser("AT Employee A (no login)", await mkRole(`at-emp-${tag}`, ["manage_repair_jobs"]), storeA.id, false);
  const empB = await mkUser("AT Employee B (no login)", `at-emp-${tag}`, storeB.id, false);
  const rpc = (uid, fn, arg) => tryAs(uid, `select public.${fn}($1::jsonb) as d`, [JSON.stringify(arg)]);
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const mark = (u, staff, date, status, extra = {}) => rpc(u.authId, "attendance_mark", { staff_id: staff.staffId, date, status, ...extra });

  section("HR profile on staff");
  const [row] = await sys(`select shift_start::text s, shift_end::text e, week_off, grace_minutes, full_day_minutes, half_day_minutes, track_attendance from staff where id = $1`, [empA.staffId]);
  ok("New staff get a default shift, week off and day rules", row.s.startsWith("10:00") && row.e.startsWith("19:00") && JSON.stringify(row.week_off) === "[0]" && row.grace_minutes === 15 && row.full_day_minutes === 480 && row.half_day_minutes === 240 && row.track_attendance === true);
  await sys(`update staff set employee_code = $1 where id = $2`, [`E-${tag}`, empA.staffId]);
  ok("An employee code is unique per company (any letter case)", !!(await tryAs(boss.authId, `select 1`)).error === false && (await (async () => { try { await client.query("savepoint s1"); await client.query(`update staff set employee_code = $1 where id = $2`, [`e-${tag}`, empB.staffId]); await client.query("release savepoint s1"); return false; } catch { await client.query("rollback to savepoint s1"); return true; } })()));

  section("Marking attendance");
  const m1 = await mark(boss, empA, day(3), "present", { in_at: `${day(3)}T04:30:00Z`, out_at: `${day(3)}T13:30:00Z`, note: "Counter" });
  ok("An attendance manager can mark a non-CRM employee", !m1.error, m1.error ?? "");
  const [saved] = await sys(`select status, store_id, marked_by_name, note from employee_attendance where staff_id = $1 and att_date = $2`, [empA.staffId, day(3)]);
  ok("The mark keeps the status, the employee's store and who marked it", saved?.status === "present" && saved.store_id === storeA.id && saved.marked_by_name === "AT Boss" && saved.note === "Counter");
  ok("Marking the same day again replaces it", !(await mark(boss, empA, day(3), "half_day")).error && (await sys(`select count(*)::int c, max(status) s from employee_attendance where staff_id = $1 and att_date = $2`, [empA.staffId, day(3)]))[0].s === "half_day");
  ok("A viewer cannot mark", !!(await mark(viewer, empA, day(2), "present")).error);
  ok("A seller cannot mark", !!(await mark(seller, empA, day(2), "present")).error);
  ok("An unknown status is refused", /bad_status/.test((await mark(boss, empA, day(2), "sleeping")).error ?? ""));
  ok("Present in the future is refused", /future/.test((await mark(boss, empA, day(-5), "present")).error ?? ""));
  ok("Leave can be planned ahead", !(await mark(boss, empA, day(-5), "leave")).error);
  ok("Out before in is refused", /bad_times/.test((await mark(boss, empA, day(2), "present", { in_at: `${day(2)}T10:00:00Z`, out_at: `${day(2)}T09:00:00Z` })).error ?? ""));
  ok("An unknown employee is refused", /staff_invalid/.test((await rpc(boss.authId, "attendance_mark", { staff_id: crypto.randomUUID(), date: day(1), status: "present" })).error ?? ""));

  section("Store scope");
  ok("A manager can mark staff of their own store", !(await mark(mgrA, empA, day(4), "absent")).error);
  ok("…but not another store's staff", /store_invalid/.test((await mark(mgrA, empB, day(4), "absent")).error ?? ""));
  ok("The all-stores manager can mark any store", !(await mark(boss, empB, day(4), "present")).error);
  const seen = async (u) => (await tryAs(u.authId, `select distinct store_id from employee_attendance where staff_id in ($1, $2)`, [empA.staffId, empB.staffId])).rows.map((r) => r.store_id).sort();
  const bs = await seen(boss);
  ok("The all-stores manager reads every store", bs.includes(storeA.id) && bs.includes(storeB.id));
  const as_ = await seen(mgrA);
  ok("A store manager reads only their store", as_.length === 1 && as_[0] === storeA.id, JSON.stringify(as_));
  ok("A viewer (team key) reads their store", (await seen(viewer)).includes(storeA.id));
  ok("A seller reads nothing", (await seen(seller)).length === 0);
  ok("Rows cannot be written directly", !!(await tryAs(boss.authId, `insert into employee_attendance (staff_id, att_date, status) values ($1, $2, 'present')`, [empA.staffId, day(9)])).error);

  section("Mark many, clear");
  const many = await rpc(boss.authId, "attendance_mark_many", { date: day(5), status: "present", staff_ids: [empA.staffId, empB.staffId] });
  ok("Everyone can be marked in one go", !many.error && Number(many.rows[0].d) === 2);
  const bad = await rpc(mgrA.authId, "attendance_mark_many", { date: day(6), status: "present", staff_ids: [empA.staffId, empB.staffId] });
  ok("It is all or none: one forbidden employee stops the whole batch", !!bad.error && (await sys(`select count(*)::int c from employee_attendance where att_date = $1 and staff_id in ($2, $3)`, [day(6), empA.staffId, empB.staffId]))[0].c === 0);
  ok("A manual mark can be cleared", Number((await tryAs(boss.authId, `select public.attendance_clear($1, $2) as n`, [empA.staffId, day(5)])).rows[0].n) === 1);
  ok("A viewer cannot clear", !!(await tryAs(viewer.authId, `select public.attendance_clear($1, $2)`, [empA.staffId, day(4)])).error);
  ok("A store manager cannot clear another store's mark", !!(await tryAs(mgrA.authId, `select public.attendance_clear($1, $2)`, [empB.staffId, day(4)])).error);

  section("Holidays");
  ok("An attendance manager can add a holiday", !(await tryAs(boss.authId, `select public.holiday_set($1, 'Founders day')`, [day(1)])).error);
  ok("Everyone in the company can read holidays", (await tryAs(seller.authId, `select hdate from company_holidays`)).rows.length >= 1);
  ok("A seller cannot add a holiday", !!(await tryAs(seller.authId, `select public.holiday_set($1, 'x')`, [day(2)])).error);
  ok("A holiday needs a name", !!(await tryAs(boss.authId, `select public.holiday_set($1, '  ')`, [day(2)])).error);
  ok("A holiday can be removed", Number((await tryAs(boss.authId, `select public.holiday_remove($1) as n`, [day(1)])).rows[0].n) === 1);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
} catch (e) { console.error("ERROR", e.message); process.exitCode = 1; }
finally { await client.query("rollback").catch(() => {}); await client.end(); console.log("rolled back"); }
