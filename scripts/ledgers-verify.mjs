// Store-wise books + Employee ledger verification (DB layer, ALWAYS rolled back).
//   node scripts/ledgers-verify.mjs [path/to/0171_store_ledgers_employee_ledger.sql]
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
const mig = process.argv[2] || "supabase/migrations/0171_store_ledgers_employee_ledger.sql";
try {
  await client.query("begin");
  const [org] = await sys(`select id from organizations order by created_at limit 1`);
  const [storeA] = await sys(`select id from branches where organization_id = $1 order by created_at limit 1`, [org.id]);
  const tag = crypto.randomUUID().slice(0, 6);
  const [storeB] = await sys(`insert into branches (organization_id, name) values ($1, $2) returning id`, [org.id, `Verify Store ${tag}`]);
  await client.query(fs.readFileSync(path.resolve(ROOT, mig), "utf8"));
  const mkRole = async (id, keys) => {
    await sys(`insert into roles (id, label, is_custom, organization_id) values ($1, $1, true, $2) on conflict do nothing`, [id, org.id]);
    for (const k of keys) await sys(`insert into role_permissions (role_id, permission_key, organization_id) values ($1, $2, $3) on conflict do nothing`, [id, k, org.id]);
    return id;
  };
  const mkUser = async (name, roleId, branch) => {
    const authId = crypto.randomUUID();
    const email = `lg-${authId.slice(0, 8)}@example.test`;
    await sys(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb)`, [authId, email]);
    const [st] = await sys(`insert into staff (auth_user_id, organization_id, branch_id, name, email, role_id, status, login_enabled, salary_amount)
       values ($1, $2, $3, $4, $5, $6, 'active', true, 30000) returning id`, [authId, org.id, branch, name, email, roleId]);
    return { authId, staffId: st.id };
  };
  const boss = await mkUser("LG Boss", await mkRole(`lg-boss-${tag}`, ["manage_payments", "multi_store_access"]), storeA.id);          // all stores
  const mgrA = await mkUser("LG Manager A", await mkRole(`lg-mgra-${tag}`, ["manage_payments"]), storeA.id);                            // store A only
  const mgrB = await mkUser("LG Manager B", await mkRole(`lg-mgrb-${tag}`, ["manage_payments"]), storeB.id);                            // store B only
  const viewer = await mkUser("LG Viewer", await mkRole(`lg-view-${tag}`, ["view_financial_reports"]), storeA.id);
  const seller = await mkUser("LG Seller", await mkRole(`lg-sell-${tag}`, ["manage_invoices"]), storeA.id);
  const emp = await mkUser("LG Employee", await mkRole(`lg-emp-${tag}`, ["manage_repair_jobs"]), storeA.id);
  const empB = await mkUser("LG Employee B", await mkRole(`lg-empb-${tag}`, ["manage_repair_jobs"]), storeB.id);
  const rpc = (uid, fn, arg) => tryAs(uid, `select public.${fn}($1::jsonb) as d`, [JSON.stringify(arg)]);
  const cash = (await sys(`select id from finance_accounts where organization_id = $1 and is_cash_in_hand`, [org.id]))[0]?.id;
  const BANK = `FA-L${tag}`;
  await sys(`insert into finance_accounts (id, organization_id, name, kind, opening_balance) values ($1, $2, $3, 'bank', 100000)`, [BANK, org.id, `Bank ${tag}`]);
  const bal = async (id) => Number((await as(boss.authId, `select public.cash_bank_balance($1) as b`, [id]))[0].b);

  section("Store on Cash & Bank rows");
  const a1 = await rpc(boss.authId, "cash_bank_adjust", { account_id: BANK, op: "add", amount: 1000, category: "Owner capital", store_id: storeB.id });
  ok("Add money with a store keeps the store and category", a1.rows[0]?.d?.store_id === storeB.id && a1.rows[0]?.d?.category === "Owner capital", a1.error ?? "");
  const a2 = await rpc(mgrA.authId, "cash_bank_adjust", { account_id: BANK, op: "add", amount: 10, category: "Other income" });
  ok("No store chosen → the poster's own store", a2.rows[0]?.d?.store_id === storeA.id, a2.error ?? "");
  ok("A store manager cannot book against another store", /store_invalid/.test((await rpc(mgrA.authId, "cash_bank_adjust", { account_id: BANK, op: "add", amount: 10, store_id: storeB.id })).error ?? ""));
  const p1 = await rpc(seller.authId, "cash_bank_post", { kind: "payment_in", direction: "in", amount: 500, mode: "upi", account_id: BANK, ref_type: "invoice", ref_id: `INV-${tag}`, ref_label: "INV", source_key: `s-${tag}-1` });
  ok("An automatic posting takes the poster's store", p1.rows[0]?.d?.store_id === storeA.id, p1.error ?? "");
  const tr = await rpc(boss.authId, "cash_bank_transfer", { from_id: BANK, to_id: cash, amount: 200, store_id: storeB.id });
  ok("A transfer's two legs share the chosen store", !tr.error && Number((await sys(`select count(*) c from account_entries where transfer_group = $1 and store_id = $2`, [tr.rows[0].d.group, storeB.id]))[0].c) === 2, tr.error ?? "");

  section("Who can read which store");
  const seen = async (u) => (await tryAs(u.authId, `select distinct store_id from account_entries where account_id = $1`, [BANK])).rows.map((r) => r.store_id).sort();
  const bossSees = await seen(boss);
  ok("A multi-store user sees every store", bossSees.includes(storeA.id) && bossSees.includes(storeB.id));
  const aSees = await seen(mgrA);
  ok("A store-A user sees only store A", aSees.length === 1 && aSees[0] === storeA.id, JSON.stringify(aSees));
  const bSees = await seen(mgrB);
  ok("A store-B user sees only store B", bSees.length === 1 && bSees[0] === storeB.id, JSON.stringify(bSees));
  ok("A seller still cannot read the books", (await tryAs(seller.authId, `select id from account_entries`)).rows.length === 0);

  section("Employee ledger: permissions and rules");
  const base = { staff_id: emp.staffId, date: "2026-07-01" };
  const sd = await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "salary_due", amount: 30000, period: "2026-07" });
  ok("Salary due is a credit and moves no cash", !sd.error && sd.rows[0].d.direction === "cr" && sd.rows[0].d.account_entry_id === null, sd.error ?? "");
  ok("The same month cannot be booked twice", /salary_exists/.test((await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "salary_due", amount: 1, period: "2026-07" })).error ?? ""));
  ok("Salary due needs a month", /period_required/.test((await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "salary_due", amount: 1 })).error ?? ""));
  ok("A viewer cannot post", !!(await rpc(viewer.authId, "employee_ledger_post", { ...base, kind: "advance", amount: 5, account_id: BANK, mode: "upi" })).error);
  ok("A seller cannot post", !!(await rpc(seller.authId, "employee_ledger_post", { ...base, kind: "advance", amount: 5, account_id: BANK, mode: "upi" })).error);
  ok("Zero amount refused", /bad_amount/.test((await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "advance", amount: 0, account_id: BANK })).error ?? ""));
  ok("Unknown employee refused", /staff_invalid/.test((await rpc(boss.authId, "employee_ledger_post", { ...base, staff_id: crypto.randomUUID(), kind: "advance", amount: 5, account_id: BANK })).error ?? ""));
  ok("Money out needs an account", !!(await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "advance", amount: 5, mode: "upi" })).error);
  ok("Paying more than the account holds is refused", /insufficient/.test((await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "advance", amount: 99999999, account_id: BANK, mode: "upi" })).error ?? ""));

  section("Employee ledger: money moves through Cash & Bank");
  const bankBefore = await bal(BANK);
  const adv = await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "advance", amount: 5000, account_id: BANK, mode: "upi", remarks: "Diwali" });
  ok("An advance is a debit", !adv.error && adv.rows[0].d.direction === "dr", adv.error ?? "");
  ok("…and takes the money out of the account", (await bal(BANK)) === bankBefore - 5000);
  const cb = (await sys(`select * from account_entries where organization_id = $1 and id = $2`, [org.id, adv.rows[0]?.d?.account_entry_id]))[0];
  ok("…as a Cash & Bank row for the employee, tagged with the employee's store", cb?.direction === "out" && cb.ref_type === "employee" && cb.party === "LG Employee" && cb.category === "Salary advance" && cb.store_id === storeA.id);
  const paid = await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "salary_paid", amount: 25000, account_id: BANK, mode: "bank_transfer", period: "2026-07" });
  ok("Salary paid goes out of the account", !paid.error && (await bal(BANK)) === bankBefore - 30000, paid.error ?? "");
  const rep = await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "repayment", amount: 1000, account_id: BANK, mode: "upi" });
  ok("A repayment is a credit and brings the money in", !rep.error && rep.rows[0].d.direction === "cr" && (await bal(BANK)) === bankBefore - 29000, rep.error ?? "");
  const loan = await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "loan", amount: 2000, mode: "cash" });
  ok("Cash with no account uses Cash in hand", !loan.error && loan.rows[0].d.account_id === cash, loan.error ?? "");
  const net = Number((await sys(`select coalesce(sum(case when direction='dr' then amount else -amount end),0) n from employee_ledger_entries where organization_id=$1 and staff_id=$2 and status='posted'`, [org.id, emp.staffId]))[0].n);
  ok("Ledger balance = debits − credits (5000 + 25000 + 2000 − 30000 − 1000 = 1000 Dr)", net === 1000, String(net));

  section("Employee ledger: store scope");
  const mine = async (u) => (await tryAs(u.authId, `select id from employee_ledger_entries where staff_id = $1`, [emp.staffId])).rows.length;
  ok("The all-stores user reads the employee's ledger", (await mine(boss)) >= 5);
  ok("A manager of the employee's store reads it", (await mine(mgrA)) >= 5);
  ok("A manager of another store cannot", (await mine(mgrB)) === 0);
  ok("A viewer with reports access can read it", (await mine(viewer)) >= 5);
  ok("A seller cannot", (await mine(seller)) === 0);
  await rpc(boss.authId, "employee_ledger_post", { staff_id: empB.staffId, kind: "advance", amount: 100, account_id: BANK, mode: "upi" });
  ok("Another store's employee is tagged with that store", (await sys(`select store_id from employee_ledger_entries where staff_id = $1`, [empB.staffId]))[0].store_id === storeB.id);

  section("Employee ledger: void");
  ok("A reason is required", /reason/.test((await tryAs(boss.authId, `select public.employee_ledger_void($1, '')`, [adv.rows[0].d.id])).error ?? ""));
  ok("A viewer cannot void", !!(await tryAs(viewer.authId, `select public.employee_ledger_void($1, 'x')`, [adv.rows[0].d.id])).error);
  const before = await bal(BANK);
  ok("Voiding an advance works", !(await tryAs(boss.authId, `select public.employee_ledger_void($1, 'entered twice')`, [adv.rows[0].d.id])).error);
  ok("…and gives the money back to the account", (await bal(BANK)) === before + 5000);
  ok("…and voids the Cash & Bank row", (await sys(`select status from account_entries where organization_id=$1 and id=$2`, [org.id, adv.rows[0].d.account_entry_id]))[0].status === "void");
  ok("A void entry cannot be voided again", !!(await tryAs(boss.authId, `select public.employee_ledger_void($1, 'again')`, [adv.rows[0].d.id])).error);
  ok("A voided month can be booked again", !(await tryAs(boss.authId, `select public.employee_ledger_void($1, 'redo')`, [sd.rows[0].d.id])).error && !(await rpc(boss.authId, "employee_ledger_post", { ...base, kind: "salary_due", amount: 31000, period: "2026-07" })).error);
  ok("Ledger rows cannot be inserted directly", !!(await tryAs(boss.authId, `insert into employee_ledger_entries (id, staff_id, kind, direction, amount) values ('EL-X${tag}', $1, 'advance', 'dr', 5)`, [emp.staffId])).error);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
} catch (e) { console.error("ERROR", e.message); process.exitCode = 1; }
finally { await client.query("rollback").catch(() => {}); await client.end(); console.log("rolled back"); }
