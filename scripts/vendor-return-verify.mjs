// Purchase Return workflow verification (DB layer, ALWAYS rolled back).
//   node scripts/vendor-return-verify.mjs
// Applies migration 0138 INSIDE the transaction, then drives vendor_return_transition as real users:
// reservation, dispatch (no double deduction), vendor mismatch, duplicate units, partial acceptance,
// receive-back, cancel-after-dispatch, permissions and the direct-write guard.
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
  await client.query(fs.readFileSync(path.resolve(ROOT, "supabase/migrations/0138_purchase_return_workflow.sql"), "utf8"));
  const mkUser = async (name, roleId) => {
    const authId = crypto.randomUUID();
    const email = `vr-${authId.slice(0, 8)}@example.test`;
    await sys(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), now(), now(), '{}'::jsonb, '{}'::jsonb)`, [authId, email]);
    await sys(`insert into staff (auth_user_id, organization_id, branch_id, name, email, role_id, status, login_enabled)
       values ($1, $2, $3, $4, $5, $6, 'active', true)`, [authId, org.id, store.id, name, email, roleId]);
    return authId;
  };
  const maker = await mkUser("VR Maker", await mkRole(`vr-maker-${tag}`, ["vendor_returns_create"]));
  const boss = await mkUser("VR Boss", await mkRole(`vr-boss-${tag}`, ["full_access"]));
  const nobody = await mkUser("VR None", await mkRole(`vr-none-${tag}`, ["manage_repair_jobs"]));
  // Fixtures: one tracked SKU with 3 units from Acme + 1 from Other, 1 untracked-looking sold unit.
  const sku = `T-VR-${tag}`;
  await sys(`insert into inventory_items (id, organization_id, branch_id, name, item_type, item_kind, active, current_stock, reserved_stock, selling_price, min_stock, track_units, store)
             values ($1, $2, $3, 'VR Test Part', 'Product', 'part', true, 4, 0, 500, 0, true, 'Main')`, [sku, org.id, store.id]);
  const unit = async (code, vendor, status = "in_stock") => (await sys(`insert into inventory_serials (organization_id, branch_id, item_id, unit_code, status, vendor, received_doc)
      values ($1, $2, $3, $4, $5, $6, 'GRN-T') returning id`, [org.id, store.id, sku, code, status, vendor]))[0].id;
  const u1 = await unit(`${sku}-U1`, "Acme"), u2 = await unit(`${sku}-U2`, "Acme"), u3 = await unit(`${sku}-U3`, "Acme"), uo = await unit(`${sku}-U4`, "Other Vendor");
  const lines = (...ids) => JSON.stringify(ids.map((id, i) => ({ key: `k${i}${id.slice(0, 4)}`, itemId: sku, name: "VR Test Part", qty: 1, unitCost: 100, unit: { unitId: id, unitCode: `U${i}` } })));
  const mk = (uid, id, ids, party = "Acme") => tryAs(uid, `insert into inventory_docs (id, doc_type, status, party, lines, data) values ($1, 'vendor_return', 'draft', $2, $3, '{"v2":true,"primaryReason":"defective","resolution":"credit_note"}')`, [id, party, lines(...ids)]);
  const tr = (uid, id, action, payload = {}) => tryAs(uid, `select public.vendor_return_transition($1, $2, $3::jsonb) as d`, [id, action, JSON.stringify(payload)]);
  const stock = async () => (await sys(`select current_stock::int cs, reserved_stock::int rs from inventory_items where id = $1`, [sku]))[0];
  const unitStatus = async (id) => (await sys(`select status from inventory_serials where id = $1`, [id]))[0].status;

  section("Drafts + direct-write guard");
  const R1 = `RMA-T${tag}1`;
  ok("Creator can save a v2 draft", !(await mk(maker, R1, [u1, u2])).error);
  ok("Draft moves no stock", (await stock()).cs === 4 && (await stock()).rs === 0 && (await unitStatus(u1)) === "in_stock");
  ok("Direct status change is refused (must use workflow)", !!(await tryAs(boss, `update inventory_docs set status = 'sent' where id = $1`, [R1])).error);
  ok("User without any purchase-return key cannot create", !!(await mk(nobody, `RMA-T${tag}x`, [u1])).error);
  ok("Unrelated user cannot run a transition", !!(await tr(nobody, R1, "submit")).error);

  section("Submit validations");
  const R2 = `RMA-T${tag}2`;
  await mk(maker, R2, [uo]);
  ok("A unit bought from another vendor cannot be returned to this vendor", /vendor_mismatch/.test((await tr(maker, R2, "submit")).error ?? ""));
  ok("Submit works for the vendor's own units", !(await tr(maker, R1, "submit")).error);
  const R3 = `RMA-T${tag}3`;
  await mk(maker, R3, [u2, u3]);
  ok("The same Item ID cannot be on two active returns", /in_other_return/.test((await tr(maker, R3, "submit")).error ?? ""));

  section("Approval reserves, never deducts");
  ok("Maker (no approve key) cannot approve", !!(await tr(maker, R1, "approve")).error);
  ok("Approver approves", !(await tr(boss, R1, "approve")).error);
  const afterApprove = await stock();
  ok("On-hand unchanged, reserved +2", afterApprove.cs === 4 && afterApprove.rs === 2);
  ok("Units are return_reserved", (await unitStatus(u1)) === "return_reserved" && (await unitStatus(u2)) === "return_reserved");
  ok("Approving twice is refused", !!(await tr(boss, R1, "approve")).error);

  section("Cancel releases the reservation (before dispatch only)");
  const R4 = `RMA-T${tag}4`;
  await mk(maker, R4, [u3]); await tr(maker, R4, "submit"); await tr(boss, R4, "approve");
  ok("Reserved +1 more", (await stock()).rs === 3);
  ok("Cancel from return_pending needs a reason", /reason_required/.test((await tr(boss, R4, "cancel")).error ?? ""));
  ok("Cancel with a reason works", !(await tr(boss, R4, "cancel", { note: "changed mind" })).error);
  ok("Reservation released and unit sellable again", (await stock()).rs === 2 && (await unitStatus(u3)) === "in_stock");

  section("Dispatch removes stock ONCE");
  ok("Dispatch works", !(await tr(boss, R1, "dispatch", { dispatch: { method: "courier" } })).error);
  const afterDispatch = await stock();
  ok("On-hand 4 → 2 and reserved 2 → 0 (no double deduction)", afterDispatch.cs === 2 && afterDispatch.rs === 0);
  ok("Units are at the vendor (rma)", (await unitStatus(u1)) === "rma");
  ok("Dispatching again is refused", !!(await tr(boss, R1, "dispatch")).error);
  ok("Cancel after dispatch is refused", /cancel_after_dispatch/.test((await tr(boss, R1, "cancel", { note: "x" })).error ?? ""));
  ok("An outward stock movement was logged", Number((await sys(`select count(*) c from stock_movements where doc_number like $1`, [`${R1}/%`]))[0].c) === 1);

  section("Partial vendor acceptance + receive back");
  const keys = (await sys(`select l->>'key' k from inventory_docs d, jsonb_array_elements(d.lines) l where d.id = $1 order by 1`, [R1])).map((r) => r.k);
  ok("Acknowledge: one accepted, one rejected", !(await tr(boss, R1, "acknowledge", { lines: [{ key: keys[0], outcome: "accepted" }, { key: keys[1], outcome: "rejected" }] })).error);
  ok("Overall status is partially_accepted", (await sys(`select status from inventory_docs where id = $1`, [R1]))[0].status === "partially_accepted");
  ok("Settle the accepted item (credit note, received)", !(await tr(boss, R1, "settle", { lines: [{ key: keys[0], resolution: "credit_note", amount: 118, ref: "CN-1", received: true }] })).error);
  ok("Cannot complete while the rejected item is outstanding", /unresolved_items/.test((await tr(boss, R1, "complete")).error ?? ""));
  ok("Rejected item is physically received back and restocked", !(await tr(boss, R1, "receive_back", { lines: [{ key: keys[1], kind: "rejected", disposition: "restock", condition: "Defective" }] })).error);
  ok("Stock +1 and unit back in_stock", (await stock()).cs === 3 && (await unitStatus(u2)) === "in_stock");
  ok("Complete now succeeds", !(await tr(boss, R1, "complete")).error);
  ok("Completed return is locked", !!(await tr(boss, R1, "settle", { lines: [] })).error);
} catch (e) {
  fail++;
  console.log("  ERROR ", e.message);
} finally {
  await client.query("rollback").catch(() => {});
  await client.end();
}
console.log(`\n${pass} passed, ${fail} failed (all changes rolled back)`);
process.exit(fail ? 1 : 0);
