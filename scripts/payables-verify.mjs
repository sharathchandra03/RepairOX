// Supplier payables verification (DB layer, ALWAYS rolled back).
//   node scripts/payables-verify.mjs
// Applies migrations 0139 + 0141 INSIDE the transaction, then drives the payment RPCs as real users:
// partial payments, advances, over-allocation refusal, vendor mismatch, void, permissions, duplicate invoice no.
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

try {
  await client.query("begin");
  const [org] = await sys(`select id from organizations order by created_at limit 1`);
  const [store] = await sys(`select id from branches where organization_id = $1 order by created_at limit 1`, [org.id]);
  const tag = crypto.randomUUID().slice(0, 6);
  const mkRole = async (id, keys) => {
    await sys(`insert into roles (id, label, is_custom) values ($1, $1, true) on conflict (id) do nothing`, [id]);
    for (const k of keys) await sys(`insert into role_permissions (role_id, permission_key) values ($1, $2) on conflict do nothing`, [id, k]);
    return id;
  };
  for (const f of ["0139_supplier_payables.sql", "0141_payables_accounts_refunds_controls.sql"]) await client.query(fs.readFileSync(path.resolve(ROOT, "supabase/migrations", f), "utf8"));
  const mkUser = async (name, roleId) => {
    const authId = crypto.randomUUID();
    const email = `pay-${authId.slice(0, 8)}@example.test`;
    await sys(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb)`, [authId, email]);
    await sys(`insert into staff (auth_user_id, organization_id, branch_id, name, email, role_id, status, login_enabled)
       values ($1, $2, $3, $4, $5, $6, 'active', true)`, [authId, org.id, store.id, name, email, roleId]);
    return authId;
  };
  const clerk = await mkUser("P Clerk", await mkRole(`pay-clerk-${tag}`, ["payables_view", "payables_record"]));
  const payer = await mkUser("P Payer", await mkRole(`pay-payer-${tag}`, ["payables_view", "payables_pay"]));
  const boss = await mkUser("P Boss", await mkRole(`pay-boss-${tag}`, ["full_access"]));
  const nobody = await mkUser("P None", await mkRole(`pay-none-${tag}`, ["manage_repair_jobs"]));
  const mkBill = (uid, id, ref, total, kind = "invoice", vendor = "Acme") => tryAs(uid, `insert into supplier_bills (id, kind, vendor_name, supplier_ref, total) values ($1, $2, $3, $4, $5)`, [id, kind, vendor, ref, total]);
  const pay = (uid, id, amount, allocs = [], vendor = "Acme") => tryAs(uid, `select public.payables_record_payment($1::jsonb) as d`, [JSON.stringify({ id, vendor_name: vendor, amount, mode: "upi", allocations: allocs })]);
  const owed = async (id) => Number((await sys(`select b.total - coalesce((select sum(amount) from supplier_allocations where bill_id = b.id), 0) as o from supplier_bills b where b.id = $1`, [id]))[0].o);

  section("Recording bills");
  const I1 = `SI-T${tag}1`;
  ok("Clerk can record a supplier invoice", !(await mkBill(clerk, I1, `INV-${tag}`, 1000)).error);
  ok("The same supplier invoice number is refused", !!(await mkBill(clerk, `SI-T${tag}2`, `inv-${tag}`, 500)).error);
  ok("A user without payables access cannot record", !!(await mkBill(nobody, `SI-T${tag}3`, `X-${tag}`, 500)).error);
  ok("Unrelated user cannot read bills", (await tryAs(nobody, `select id from supplier_bills where id = $1`, [I1])).rows.length === 0);

  section("Payments");
  ok("Clerk (no pay key) cannot record a payment", !!(await pay(clerk, `SP-T${tag}0`, 100)).error);
  ok("Payer records a PART payment against the invoice", !(await pay(payer, `SP-T${tag}1`, 400, [{ bill_id: I1, amount: 400 }])).error);
  ok("Balance is now 600", (await owed(I1)) === 600);
  ok("Paying more than is owed is refused", /over_allocated_bill/.test((await pay(payer, `SP-T${tag}2`, 900, [{ bill_id: I1, amount: 900 }])).error ?? ""));
  ok("Applying more than the payment is refused", /over_allocated_source|over_alloc/.test((await pay(payer, `SP-T${tag}3`, 100, [{ bill_id: I1, amount: 200 }])).error ?? ""));
  ok("A failed payment leaves nothing behind (atomic)", Number((await sys(`select count(*) c from supplier_payments where id in ($1, $2)`, [`SP-T${tag}2`, `SP-T${tag}3`]))[0].c) === 0);
  ok("A payment cannot settle another supplier's invoice", /vendor_mismatch/.test((await pay(payer, `SP-T${tag}4`, 100, [{ bill_id: I1, amount: 100 }], "Other Co")).error ?? ""));
  ok("Payments cannot be inserted directly (RPC only)", !!(await tryAs(payer, `insert into supplier_payments (id, vendor_name, amount, mode) values ($1, 'Acme', 5, 'cash')`, [`SP-T${tag}9`])).error);

  section("Advance, then invoice");
  ok("Advance for a PO is held unallocated", !(await pay(payer, `SP-T${tag}5`, 300, [])).error);
  const I2 = `SI-T${tag}4`;
  await mkBill(clerk, I2, `INV2-${tag}`, 1000);
  ok("The advance is applied to the new invoice later", !(await tryAs(payer, `select public.payables_allocate('payment', $1, $2::jsonb)`, [`SP-T${tag}5`, JSON.stringify([{ bill_id: I2, amount: 300 }])])).error);
  ok("The same advance cannot be applied twice", !!(await tryAs(payer, `select public.payables_allocate('payment', $1, $2::jsonb)`, [`SP-T${tag}5`, JSON.stringify([{ bill_id: I2, amount: 1 }])])).error);
  ok("Invoice 2 owes 700", (await owed(I2)) === 700);

  section("Credit note");
  const C1 = `SCN-T${tag}1`;
  await mkBill(clerk, C1, "", 200, "credit_note");
  ok("A credit note reduces an invoice", !(await tryAs(payer, `select public.payables_allocate('credit_note', $1, $2::jsonb)`, [C1, JSON.stringify([{ bill_id: I2, amount: 200 }])])).error);
  ok("Invoice 2 owes 500", (await owed(I2)) === 500);
  ok("A credit note cannot be used beyond its value", !!(await tryAs(payer, `select public.payables_allocate('credit_note', $1, $2::jsonb)`, [C1, JSON.stringify([{ bill_id: I2, amount: 1 }])])).error);

  section("Void");
  ok("Payer (no void key) cannot void a payment", !!(await tryAs(payer, `select public.payables_void_payment($1, 'oops')`, [`SP-T${tag}1`])).error);
  ok("A reason is required", !!(await tryAs(boss, `select public.payables_void_payment($1, '')`, [`SP-T${tag}1`])).error);
  ok("Boss voids a payment", !(await tryAs(boss, `select public.payables_void_payment($1, 'wrong supplier')`, [`SP-T${tag}1`])).error);
  ok("What it settled is owed again (invoice 1 back to 1000)", (await owed(I1)) === 1000);
  ok("The voided payment stays on record with its reason", (await sys(`select status, void_reason from supplier_payments where id = $1`, [`SP-T${tag}1`]))[0].void_reason === "wrong supplier");
  ok("A bill with money applied cannot be voided", /has_payments/.test((await tryAs(boss, `select public.payables_void_bill($1, 'x')`, [I2])).error ?? ""));
  ok("An untouched bill can be voided", !(await tryAs(boss, `select public.payables_void_bill($1, 'duplicate')`, [I1])).error);

  section("Accounts, refunds");
  const acctRows = await tryAs(boss, `insert into finance_accounts (id, name, kind, opening_balance) values ($1, $2, 'bank', 10000) returning id`, [`FA-T${tag}`, `HDFC ${tag}`]);
  ok("An owner creates an account", !acctRows.error);
  ok("Duplicate account name is refused", !!(await tryAs(boss, `insert into finance_accounts (id, name, kind) values ($1, $2, 'cash')`, [`FA-T${tag}b`, `hdfc ${tag}`])).error);
  ok("Clerk (no pay key) cannot create an account", !!(await tryAs(clerk, `insert into finance_accounts (id, name, kind) values ($1, 'X', 'cash')`, [`FA-T${tag}c`])).error);
  ok("A payment can name the account it left from", !(await tryAs(payer, `select public.payables_record_payment($1::jsonb)`, [JSON.stringify({ id: `SP-T${tag}A`, vendor_name: "Acme", amount: 50, mode: "upi", account_id: `FA-T${tag}`, allocations: [] })])).error);
  ok("An unknown account is refused", /account_invalid/.test((await tryAs(payer, `select public.payables_record_payment($1::jsonb)`, [JSON.stringify({ id: `SP-T${tag}B`, vendor_name: "Acme", amount: 50, mode: "upi", account_id: "FA-NOPE", allocations: [] })])).error ?? ""));
  const R1 = `SCN-T${tag}R`;
  await tryAs(clerk, `insert into supplier_bills (id, kind, vendor_name, supplier_ref, total, settle_as) values ($1, 'credit_note', 'Acme', '', 300, 'refund')`, [R1]);
  const refund = (uid, id, amount) => tryAs(uid, `select public.payables_record_refund($1::jsonb)`, [JSON.stringify({ id, credit_note_id: R1, amount, mode: "bank_transfer", account_id: `FA-T${tag}` })]);
  ok("Clerk (no pay key) cannot record a refund", !!(await refund(clerk, `SR-T${tag}0`, 100)).error);
  ok("Payer records a PART refund", !(await refund(payer, `SR-T${tag}1`, 100)).error);
  ok("A refund beyond the credit note is refused", /over_allocated_source/.test((await refund(payer, `SR-T${tag}2`, 250)).error ?? ""));
  ok("A refund cannot be written directly (RPC only)", !!(await tryAs(payer, `insert into supplier_refunds (id, vendor_name, credit_note_id, amount, mode) values ($1, 'Acme', $2, 1, 'cash')`, [`SR-T${tag}9`, R1])).error);
  const I3 = `SI-T${tag}5`;
  await mkBill(clerk, I3, `INV3-${tag}`, 1000);
  ok("The refunded part of a credit note cannot also offset an invoice", /over_allocated_source/.test((await tryAs(payer, `select public.payables_allocate('credit_note', $1, $2::jsonb)`, [R1, JSON.stringify([{ bill_id: I3, amount: 250 }])])).error ?? ""));
  ok("…but the unrefunded rest can", !(await tryAs(payer, `select public.payables_allocate('credit_note', $1, $2::jsonb)`, [R1, JSON.stringify([{ bill_id: I3, amount: 200 }])])).error);
  ok("A credit note with a refund cannot be voided", /has_payments/.test((await tryAs(boss, `select public.payables_void_bill($1, 'x')`, [R1])).error ?? ""));
  ok("Voiding the refund frees the credit again", !(await tryAs(boss, `select public.payables_void_refund($1, 'wrong amount')`, [`SR-T${tag}1`])).error);

  section("Purchase order approval");
  await sys(`update organization_settings set po_approval_limit = 5000 where organization_id = $1`, [org.id]);
  const buyer = await mkUser("P Buyer", await mkRole(`pay-buyer-${tag}`, ["manage_purchases"]));
  const approver = await mkUser("P Approver", await mkRole(`pay-approver-${tag}`, ["manage_purchases", "approve_inventory"]));
  const po = (uid, id, status, total) => tryAs(uid, `insert into inventory_docs (id, doc_type, status, party, lines, data) values ($1, 'purchase_order', $2, 'Acme', '[{"itemId":"X","name":"x","qty":10,"unitCost":1000}]', $3::jsonb)`, [id, status, JSON.stringify({ grandTotal: total })]);
  const setStatus = (uid, id, status, extra = "") => tryAs(uid, `update inventory_docs set status = $2 ${extra} where id = $1 returning status`, [id, status]);
  ok("A small PO can be sent straight away", !(await po(buyer, `PO-T${tag}1`, "sent", 3000)).error);
  ok("A new PO cannot start as approved", !!(await po(buyer, `PO-T${tag}x`, "approved", 9000)).error);
  ok("A new big PO cannot be created already sent", /needs_approval/.test((await po(buyer, `PO-T${tag}2`, "sent", 9000)).error ?? ""));
  ok("A big PO is saved as a draft", !(await po(buyer, `PO-T${tag}3`, "draft", 9000)).error);
  ok("…but cannot go draft → sent", /needs_approval/.test((await setStatus(buyer, `PO-T${tag}3`, "sent")).error ?? ""));
  ok("…it is submitted for approval", !(await setStatus(buyer, `PO-T${tag}3`, "pending_approval")).error);
  ok("…and cannot jump pending → sent", /needs_approval/.test((await setStatus(buyer, `PO-T${tag}3`, "sent")).error ?? ""));
  ok("The creator (no approve key) cannot approve", !!(await setStatus(buyer, `PO-T${tag}3`, "approved")).error);
  ok("Items cannot be changed while waiting for approval", /locked_after_approval/.test((await tryAs(buyer, `update inventory_docs set lines = '[{"itemId":"X","name":"x","qty":99,"unitCost":1000}]'::jsonb, data = '{"grandTotal":99000}'::jsonb where id = $1`, [`PO-T${tag}3`])).error ?? ""));
  ok("A different approver approves", !(await setStatus(approver, `PO-T${tag}3`, "approved")).error);
  ok("The approver is stamped by the server", !!(await sys(`select data->>'approvedBy' a from inventory_docs where id = $1`, [`PO-T${tag}3`]))[0].a);
  ok("An approved PO can be sent", !(await setStatus(buyer, `PO-T${tag}3`, "sent")).error);
  await po(approver, `PO-T${tag}4`, "draft", 9000); await setStatus(approver, `PO-T${tag}4`, "pending_approval");
  ok("An approver cannot approve their OWN order", /self_approval/.test((await setStatus(approver, `PO-T${tag}4`, "approved")).error ?? ""));
  ok("An owner can approve their own (flagged)", await (async () => { await po(boss, `PO-T${tag}5`, "draft", 9000); await setStatus(boss, `PO-T${tag}5`, "pending_approval"); const r = await setStatus(boss, `PO-T${tag}5`, "approved"); return !r.error && (await sys(`select data->>'selfApproved' f from inventory_docs where id = $1`, [`PO-T${tag}5`]))[0].f === "true"; })());

  section("Receiving more than ordered");
  await sys(`update inventory_docs set status = 'sent', lines = '[{"itemId":"X","name":"x","qty":10,"unitCost":1,"received":0}]'::jsonb, data = '{"grandTotal":10}'::jsonb where id = $1`, [`PO-T${tag}1`]);
  const grn = (uid, id, qty, status = "draft", data = "{}") => tryAs(uid, `insert into inventory_docs (id, doc_type, status, party, ref, lines, data) values ($1, 'grn', $2, 'Acme', $3, $4::jsonb, $5::jsonb)`, [id, status, `PO-T${tag}1`, JSON.stringify([{ itemId: "X", name: "x", qty, unitCost: 1 }]), data]);
  ok("A GRN draft for 6 is fine", !(await grn(buyer, `GRN-T${tag}1`, 6)).error);
  ok("Posting 6 works", !(await setStatus(buyer, `GRN-T${tag}1`, "posted")).error);
  ok("A second GRN for 5 (11 > 10) cannot be posted", /over_receipt/.test((await (async () => { await grn(buyer, `GRN-T${tag}2`, 5); return setStatus(buyer, `GRN-T${tag}2`, "posted"); })()).error ?? ""));
  ok("The buyer cannot self-approve an over-receipt with a reason", /over_receipt/.test((await setStatus(buyer, `GRN-T${tag}2`, "posted", `, data = '{"overReceiveReason":"free spare"}'::jsonb`)).error ?? ""));
  ok("An approver with a reason can", !(await setStatus(approver, `GRN-T${tag}2`, "posted", `, data = '{"overReceiveReason":"free spare"}'::jsonb`)).error);
} catch (e) {
  fail++;
  console.log("  ERROR ", e.message);
} finally {
  await client.query("rollback").catch(() => {});
  await client.end();
}
console.log(`\n${pass} passed, ${fail} failed (all changes rolled back)`);
process.exit(fail ? 1 : 0);
