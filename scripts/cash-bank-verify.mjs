// Cash & Bank verification (DB layer, ALWAYS rolled back).
//   node scripts/cash-bank-verify.mjs [path/to/0168_cash_bank.sql]
// Applies the migration INSIDE the transaction (when it is not already applied), then drives the RPCs as real users.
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
const ok = (label, cond, extra = "") => {
  cond ? pass++ : fail++;
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${label}${extra ? `  — ${extra}` : ""}`);
};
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
  try {
    const rows = await as(authUid, sql, params);
    await client.query("release savepoint sp");
    return { rows, error: null };
  } catch (e) {
    await client.query("rollback to savepoint sp");
    await client.query("reset role");
    return { rows: [], error: e.message };
  }
}

let balUser = null;
const mig = process.argv[2] || "supabase/migrations/0168_cash_bank.sql";
try {
  await client.query("begin");
  const [org] = await sys(`select id from organizations order by created_at limit 1`);
  const [store] = await sys(`select id from branches where organization_id = $1 order by created_at limit 1`, [org.id]);
  const tag = crypto.randomUUID().slice(0, 6);
  await client.query(fs.readFileSync(path.resolve(ROOT, mig), "utf8"));
  const mkRole = async (id, keys) => {
    await sys(`insert into roles (id, label, is_custom, organization_id) values ($1, $1, true, $2) on conflict do nothing`, [id, org.id]);
    for (const k of keys) await sys(`insert into role_permissions (role_id, permission_key, organization_id) values ($1, $2, $3) on conflict do nothing`, [id, k, org.id]);
    return id;
  };
  const mkUser = async (name, roleId) => {
    const authId = crypto.randomUUID();
    const email = `cb-${authId.slice(0, 8)}@example.test`;
    await sys(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb)`, [authId, email]);
    await sys(`insert into staff (auth_user_id, organization_id, branch_id, name, email, role_id, status, login_enabled)
       values ($1, $2, $3, $4, $5, $6, 'active', true)`, [authId, org.id, store.id, name, email, roleId]);
    return authId;
  };
  const boss = await mkUser("CB Boss", await mkRole(`cb-boss-${tag}`, ["manage_payments"]));
  const seller = await mkUser("CB Seller", await mkRole(`cb-seller-${tag}`, ["manage_invoices"]));
  const viewer = await mkUser("CB Viewer", await mkRole(`cb-viewer-${tag}`, ["view_financial_reports"]));
  const nobody = await mkUser("CB None", await mkRole(`cb-none-${tag}`, ["manage_repair_jobs"]));
  balUser = boss;
  const bal = async (id) => Number((await as(balUser, `select public.cash_bank_balance($1) as b`, [id]))[0].b);
  const rpc = (uid, fn, arg) => tryAs(uid, `select public.${fn}($1::jsonb) as d`, [JSON.stringify(arg)]);
  section("Setup");
  const cash = (await sys(`select id from finance_accounts where organization_id = $1 and is_cash_in_hand`, [org.id]))[0]?.id;
  ok("The company has a Cash in hand account", !!cash);
  const BANK = `FA-T${tag}`;
  await sys(`insert into finance_accounts (id, organization_id, name, kind, opening_balance, bank_name, account_number, ifsc) values ($1, $2, $3, 'bank', 5000, 'HDFC', '123456789012', 'HDFC0000075')`, [BANK, org.id, `HDFC ${tag}`]);
  ok("Opening balance is the starting balance", (await bal(BANK)) === 5000);
  section("Automatic posting");
  const post = (uid, o) => rpc(uid, "cash_bank_post", o);
  const inv = { kind: "payment_in", direction: "in", amount: 1000, mode: "cash", party: "Ram", ref_type: "invoice", ref_id: `INV-${tag}`, ref_label: "INV-1", source_key: `k-${tag}-1` };
  const r1 = await post(seller, inv);
  ok("A user who can invoice can post a customer payment", !r1.error, r1.error ?? "");
  ok("Cash with no account lands in Cash in hand", r1.rows[0]?.d?.account_id === cash);
  ok("Posting the same source twice returns the same row", (await post(seller, inv)).rows[0]?.d?.id === r1.rows[0]?.d?.id);
  const r2 = await post(seller, { ...inv, mode: "upi", amount: 20000, source_key: `k-${tag}-2` });
  ok("UPI with no account is Unlinked", r2.rows[0]?.d?.account_id === null);
  ok("A payment can be posted straight to a bank account", !(await post(seller, { ...inv, mode: "upi", amount: 700, account_id: BANK, source_key: `k-${tag}-3` })).error && (await bal(BANK)) === 5700);
  ok("A non-existent account is refused", !!(await post(seller, { ...inv, account_id: "FA-NOPE", source_key: `k-${tag}-4` })).error);
  ok("A viewer cannot post", !!(await post(viewer, { ...inv, source_key: `k-${tag}-5` })).error);
  ok("A stranger cannot post", !!(await post(nobody, { ...inv, source_key: `k-${tag}-6` })).error);
  ok("Zero or negative amounts are refused", !!(await post(seller, { ...inv, amount: 0, source_key: `k-${tag}-7` })).error);
  ok("Entries cannot be inserted directly", !!(await tryAs(boss, `insert into account_entries (id, kind, direction, amount) values ('CB-X${tag}', 'payment_in', 'in', 5)`)).error);
  section("Who can read");
  ok("A viewer can read the entries", (await tryAs(viewer, `select id from account_entries where ref_id = $1`, [`INV-${tag}`])).rows.length >= 3);
  ok("A seller (invoices only) cannot read the book", (await tryAs(seller, `select id from account_entries`)).rows.length === 0);
  section("Transfer");
  const cashBefore = await bal(cash);
  ok("A seller cannot transfer", !!(await rpc(seller, "cash_bank_transfer", { from_id: cash, to_id: BANK, amount: 100 })).error);
  ok("Same account on both sides is refused", /same_account/.test((await rpc(boss, "cash_bank_transfer", { from_id: BANK, to_id: BANK, amount: 100 })).error ?? ""));
  ok("Transferring more than the balance is refused", /insufficient/.test((await rpc(boss, "cash_bank_transfer", { from_id: BANK, to_id: cash, amount: 999999 })).error ?? ""));
  const t = await rpc(boss, "cash_bank_transfer", { from_id: BANK, to_id: cash, amount: 700, remarks: "to till" });
  ok("A transfer succeeds", !t.error, t.error ?? "");
  ok("Bank went down, cash went up by the same amount", (await bal(BANK)) === 5000 && (await bal(cash)) === cashBefore + 700);
  ok("Both legs share one group", Number((await sys(`select count(*) c from account_entries where transfer_group = $1`, [t.rows[0].d.group]))[0].c) === 2);
  section("Add / reduce money");
  ok("Add money raises the balance", !(await rpc(boss, "cash_bank_adjust", { account_id: BANK, op: "add", amount: 250, remarks: "found" })).error && (await bal(BANK)) === 5250);
  const red = await rpc(boss, "cash_bank_adjust", { account_id: BANK, op: "reduce", amount: 50 });
  ok("Reduce money lowers the balance", !red.error && (await bal(BANK)) === 5200);
  ok("A seller cannot adjust", !!(await rpc(seller, "cash_bank_adjust", { account_id: BANK, op: "add", amount: 1 })).error);
  section("Void");
  ok("A reason is required", /reason/.test((await tryAs(boss, `select public.cash_bank_void($1, '')`, [red.rows[0].d.id])).error ?? ""));
  ok("A manual row can be voided", !(await tryAs(boss, `select public.cash_bank_void($1, 'typo')`, [red.rows[0].d.id])).error && (await bal(BANK)) === 5250);
  ok("An automatic row cannot be voided by hand", !!(await tryAs(boss, `select public.cash_bank_void($1, 'x')`, [r1.rows[0].d.id])).error);
  ok("Voiding a transfer voids both legs", !(await tryAs(boss, `select public.cash_bank_void($1, 'wrong')`, [t.rows[0].d.out_id])).error && (await bal(BANK)) === 5950 && (await bal(cash)) === cashBefore);
  ok("A source change voids its rows", Number((await tryAs(seller, `select public.cash_bank_void_source('invoice', $1, 'edited') as n`, [`INV-${tag}`])).rows[0].n) >= 3);
  section("Unlinked → account");
  const U = await post(seller, { ...inv, mode: "upi", amount: 300, source_key: `k-${tag}-8`, ref_id: `INV2-${tag}` });
  const unl = async () => Number((await sys(`select coalesce(sum(amount),0) s from account_entries where organization_id=$1 and account_id is null and status='posted'`, [org.id]))[0].s);
  ok("Unlinked holds the new payment", (await unl()) >= 300);
  ok("A seller cannot move transactions", !!(await tryAs(seller, `select public.cash_bank_move_all('', $1)`, [BANK])).error);
  const before = await bal(BANK);
  ok("Moving Unlinked into a bank account works", !(await tryAs(boss, `select public.cash_bank_move_all('', $1)`, [BANK])).error);
  ok("Unlinked is now empty", (await unl()) === 0);
  ok("The bank balance rose by what was unlinked", (await bal(BANK)) > before);
  ok("Moving to the same account is refused", !!(await tryAs(boss, `select public.cash_bank_move_all($1, $1)`, [BANK])).error);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
} catch (e) { console.error("ERROR", e.message); process.exitCode = 1; }
finally { await client.query("rollback").catch(() => {}); await client.end(); console.log("rolled back"); }
