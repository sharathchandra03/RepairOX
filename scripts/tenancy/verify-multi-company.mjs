// Cross-company isolation checks. Run INSIDE a rolled-back transaction after
// the multi-company migrations, e.g.:
//   node scripts/tenancy/rehearse.mjs <migrations...> scripts/tenancy/verify-multi-company.mjs
// (after the migrations are applied, run it alone: it still only uses a
//  transaction that is rolled back, so nothing is left behind).
import crypto from "node:crypto";

export default async function verify(c) {
  let pass = 0;
  const fails = [];
  const ok = (cond, msg) => { if (cond) pass++; else fails.push(msg); };
  const q = async (sql, params) => (await c.query(sql, params)).rows;
  const one = async (sql, params) => (await q(sql, params))[0];
  const asUser = async (uid) => {
    await c.query("reset role");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
    await c.query("set local role authenticated");
  };
  const asAnon = async () => {
    await c.query("reset role");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    await c.query("set local role anon");
  };
  const asServer = async () => {
    await c.query("reset role");
    await c.query("select set_config('request.jwt.claims', '', true)");
  };
  const expectError = async (sql, params, pattern, msg) => {
    await c.query("savepoint e");
    try { await c.query(sql, params); fails.push(`${msg}: expected an error, none raised`); }
    catch (e) { if (pattern && !pattern.test(e.message)) fails.push(`${msg}: wrong error "${e.message}"`); else pass++; }
    await c.query("rollback to savepoint e");
  };

  await asServer();
  const A = await one("select id from organizations where is_internal order by created_at limit 1");
  ok(!!A, "original company exists");
  const ownerA = await one("select auth_user_id from staff where organization_id = $1 and role_id = 'platform_owner' and auth_user_id is not null limit 1", [A.id]);
  ok(!!ownerA, "original company has a platform owner login");

  // ── Provision company B exactly like the signup / console path does ──
  const uidB = crypto.randomUUID();
  const emailB = `mc-test-${uidB.slice(0, 8)}@example.test`;
  await c.query(
    `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
     values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2, '', now(), now(), now(), '{}', '{}')`,
    [uidB, emailB]);
  const made = (await one("select public.create_organization($1::jsonb) r", [JSON.stringify({
    name: "Test Repairs B", store_name: "B Main", owner_auth_user_id: uidB, owner_name: "Owner B",
    owner_email: emailB, owner_phone: "9000000001", plan: "pro", trial_days: 7, signup_source: "platform",
  })])).r;
  const B = made.organization_id;
  ok(!!B && B !== A.id, "create_organization returns a new company");
  const orgB = await one("select * from organizations where id = $1", [B]);
  ok(orgB.subscription_status === "trialing" && orgB.plan === "pro" && !orgB.is_internal, "new company is a 7-day Pro trial");
  const days = (new Date(orgB.trial_ends_at) - new Date(orgB.created_at)) / 86400000;
  ok(Math.abs(days - 7) < 0.01, `trial ends 7 days after creation (got ${days})`);
  const rolesB = await q("select id from roles where organization_id = $1 order by id", [B]);
  ok(rolesB.length >= 6, `new company has its own built-in roles (${rolesB.length})`);
  ok(!rolesB.some((r) => r.id === "platform_owner" || r.id === "developer_admin"), "no platform roles in a client company");
  ok(!!(await one("select 1 x from role_permissions where organization_id = $1 and permission_key = '*'", [B])) === false, "no '*' wildcard in a client company");
  ok((await one("select count(*)::int n from branches where organization_id = $1", [B])).n === 1, "exactly one store");
  ok((await one("select count(*)::int n from organization_settings where organization_id = $1", [B])).n === 1, "settings row");
  ok((await one("select role_id from staff where auth_user_id = $1", [uidB])).role_id === "master_shop_owner", "owner is Master Shop Owner");
  await expectError("select public.create_organization($1::jsonb)", [JSON.stringify({ name: "Dup", owner_auth_user_id: uidB, owner_name: "x", owner_email: emailB })], /owner_already_has_company/, "one login cannot own two companies");

  // ── Every company table: B sees nothing of A ──
  const tables = (await q(`select c.relname t from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r'
      and exists (select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='organization_id' and not a.attisdropped)`)).map((r) => r.t);
  await asUser(uidB);
  const leaks = [];
  for (const t of tables) {
    await c.query("savepoint s");
    try {
      const r = await one(`select count(*)::int n from public."${t}" where organization_id is distinct from $1`, [B]);
      if (r.n > 0) leaks.push(`${t}(${r.n})`);
    } catch (e) { if (!/permission denied/.test(e.message)) leaks.push(`${t}: ${e.message}`); }
    await c.query("rollback to savepoint s");
  }
  ok(leaks.length === 0, `company B sees no company A rows (leaks: ${leaks.join(", ")})`);
  ok((await one("select count(*)::int n from organizations")).n === 1, "B sees only its own organization row");
  ok((await one("select count(*)::int n from staff")).n === 1, "B sees only its own staff");
  ok((await one("select count(*)::int n from roles")).n === rolesB.length, "B sees only its own roles");
  ok((await one("select count(*)::int n from plans")).n >= 1, "plans catalogue still readable");
  ok((await one("select public.auth_has_any(array['manage_invoices']) v")).v === true, "B owner has full action access in B");
  ok((await one("select public.auth_org_access_state() v")).v === "ok", "trial company is ok");

  // ── Same business id in two companies ──
  await asServer();
  const abA = await one("select id from assigned_by_options where organization_id = $1 limit 1", [A.id]);
  const custA = await one("select id from customers where organization_id = $1 limit 1", [A.id]);
  await asUser(uidB);
  if (abA) {
    await c.query("insert into assigned_by_options (id, name) values ($1, 'B option')", [abA.id]);
    const upd = await c.query("update assigned_by_options set name = 'B renamed' where id = $1", [abA.id]);
    ok(upd.rowCount === 1, "update by a shared id touches only my company's row");
  }
  if (custA) {
    await c.query("savepoint cu");
    try {
      await c.query("insert into customers (id) values ($1)", [custA.id]);
      pass++;
    } catch (e) { fails.push(`same customer id in two companies: ${e.message}`); }
    await c.query("rollback to savepoint cu");
  }
  await asServer();
  if (abA) ok((await one("select name from assigned_by_options where organization_id = $1 and id = $2", [A.id, abA.id])).name !== "B renamed", "company A row untouched");

  // ── Escalation paths are closed ──
  await asUser(uidB);
  await expectError("update staff set organization_id = $1 where auth_user_id = $2", [A.id, uidB], /cross_organization|row-level|violates/, "owner cannot move into another company");
  await expectError("select public.tenant_resolve_org($1)", [A.id], /cross_organization_forbidden/, "cannot name another company");
  await expectError("select public.next_lead_id($1::uuid)", [A.id], /cross_organization_forbidden/, "cannot use another company's lead counter");
  await expectError("insert into roles (id, label, is_custom) values ('developer_admin', 'Dev', true)", [], /role_id_reserved|permission denied/, "cannot mint a platform role");
  await expectError("update organizations set plan = 'business', is_internal = true where id = $1", [B], /permission denied/, "cannot change own plan from the browser");
  await expectError("select public.create_organization('{}'::jsonb)", [], /permission denied/, "browser cannot create companies");
  ok((await one("select public.is_platform_admin() v")).v === false, "client owner is not a platform admin");
  const nextQ = await one("select public.next_quotation_no() v");
  ok(nextQ.v === "QT-0001", `new company quotations start at QT-0001 (got ${nextQ.v})`);

  // ── Anonymous key sees nothing ──
  await asAnon();
  for (const t of ["staff", "organizations", "roles", "role_permissions"]) {
    await c.query("savepoint an");
    try { const r = await one(`select count(*)::int n from public."${t}"`); ok(r.n === 0, `anon reads no ${t}`); }
    catch (e) { ok(/permission denied/.test(e.message), `anon blocked on ${t}`); }
    await c.query("rollback to savepoint an");
  }
  await expectError("select public.tenant_resolve_org($1)", [A.id], /organization_required|permission denied/, "anon cannot name a company");

  // ── Trial lock ──
  await asServer();
  await c.query("update organizations set trial_ends_at = now() - interval '1 day' where id = $1", [B]);
  ok((await one("select public.org_access_state($1) v", [B])).v === "expired", "lapsed trial is expired");
  await asUser(uidB);
  await expectError("insert into assigned_by_options (id, name) values ('AB-LOCK', 'x')", [], /company_access_ended/, "expired company cannot write");
  ok((await one("select count(*)::int n from staff")).n === 1, "expired company can still read its data");
  await asServer();
  await c.query("update platform_settings set value = '\"downgrade\"' where key = 'trial_end_behaviour'");
  ok((await one("select public.org_access_state($1) v", [B])).v === "ok", "downgrade mode keeps a lapsed company working");
  await c.query("update platform_settings set value = '\"lock\"' where key = 'trial_end_behaviour'");
  await c.query("update organizations set trial_ends_at = now() + interval '3 days', suspended_at = now() where id = $1", [B]);
  ok((await one("select public.org_access_state($1) v", [B])).v === "suspended", "suspended company is suspended");
  await c.query("update organizations set suspended_at = null where id = $1", [B]);

  // ── Original company still works ──
  await asUser(ownerA.auth_user_id);
  ok((await one("select public.auth_org_access_state() v")).v === "ok", "original company is ok");
  ok((await one("select count(*)::int n from organizations")).n === 1, "A sees only its own organization row");
  ok((await one("select count(*)::int n from staff where organization_id <> $1", [A.id])).n === 0, "A sees no B staff");
  ok((await one("select public.auth_has_any(array['manage_invoices']) v")).v === true, "A owner keeps full access");
  ok((await one("select public.is_platform_admin() v")).v === true, "A platform owner is a platform admin");
  const invA = await one("select count(*)::int n from invoices");
  // Trigger-heavy rows still update cleanly for the original company.
  for (const t of ["tickets", "invoices", "inventory_items", "customers", "leads", "walk_ins", "inventory_docs"]) {
    await c.query("savepoint tr");
    try {
      const r = await c.query(`update public."${t}" set updated_at = updated_at where ctid = (select ctid from public."${t}" where organization_id = $1 limit 1)`, [A.id]);
      ok(r.rowCount <= 1, `A no-op update on ${t}`);
    } catch (e) { fails.push(`A update on ${t} failed: ${e.message}`); }
    await c.query("rollback to savepoint tr");
  }
  await asServer();
  const maxQ = await one("select coalesce(max(nullif(substring(quotation_no from '^QT-(\\d+)$'), '')::int), 0) n from quotations where organization_id = $1", [A.id]);
  await asUser(ownerA.auth_user_id);
  const nextA = await one("select public.next_quotation_no() v");
  ok(nextA.v === `QT-${String(maxQ.n + 1).padStart(4, "0")}`, `A quotation numbering continues (max ${maxQ.n}, next ${nextA.v})`);
  await asServer();
  const itemA = await one("select id from inventory_items where organization_id = $1 limit 1", [A.id]);
  if (itemA) {
    await c.query("savepoint w");
    try { await c.query("select public.inventory_weighted_avg_cost($1, $2)", [itemA.id, A.id]); pass++; }
    catch (e) { fails.push(`server weighted cost with company: ${e.message}`); }
    await c.query("rollback to savepoint w");
    await expectError("select public.inventory_weighted_avg_cost($1)", [itemA.id], /organization_required/, "server call without a company is refused");
  }
  ok(invA.n === (await one("select count(*)::int n from invoices where organization_id = $1", [A.id])).n, "A still sees all of its invoices");

  // ── Platform console + signup helpers (server only) ──
  await asServer();
  const overview = await q("select * from public.platform_company_overview()");
  const ovB = overview.find((r) => r.id === B);
  ok(!!ovB && ovB.stores === 1 && ovB.users === 1 && ovB.access_state === "ok", "platform overview lists the new company with counts");
  ok(overview.some((r) => r.id === A.id && r.is_internal), "platform overview lists the original company");
  ok((await one("select public.auth_user_id_by_email($1) v", [emailB.toUpperCase()])).v === uidB, "server can find a login by e-mail (case-insensitive)");
  await asUser(uidB);
  await expectError("select * from public.platform_company_overview()", [], /permission denied/, "a company owner cannot list companies");
  await expectError("select public.auth_user_id_by_email($1)", [emailB], /permission denied/, "a company owner cannot look up logins");
  await expectError("select * from public.platform_settings", [], /permission denied/, "a company owner cannot read platform settings");

  // ── Hardening (0161) ──
  await asServer();
  const anonDefiner = await q(`select p.oid::regprocedure::text sig from pg_proc p
     where p.pronamespace='public'::regnamespace and p.prosecdef and p.prorettype <> 'trigger'::regtype
       and has_function_privilege('anon', p.oid, 'execute')`);
  const polText = (await q(`select string_agg(coalesce(qual,'')||' '||coalesce(with_check,''), ' ') t from pg_policies where schemaname in ('public','storage')`))[0].t ?? "";
  const notHelpers = anonDefiner.filter((r) => !new RegExp(`\\b${r.sig.split("(")[0]}\\(`).test(polText));
  ok(notHelpers.length === 0, `anon can run only RLS helper functions (also: ${notHelpers.map((r) => r.sig).join(", ")})`);
  for (const t of ["schema_migrations", "schema_backfill_marks"]) {
    ok((await one(`select has_table_privilege('anon', 'public.${t}', 'DELETE') v`)).v === false, `anon cannot change ${t}`);
  }
  await asAnon();
  await expectError("select public.field_purge_old_points(0)", [], /permission denied/, "anon cannot purge GPS points");
  await expectError("select public.next_lead_id($1::uuid)", [A.id], /permission denied|cross_organization|organization_required/, "anon cannot use a company's counter");
  await asUser(uidB);
  await expectError("select public.field_ops_staff_with($1, null, array['manage_field_jobs'])", [A.id], /permission denied/, "a company user cannot list another company's staff");
  // A row of company B can't point at company A's store / staff.
  const branchA = (await (async () => { await asServer(); return one("select id from branches where organization_id = $1 limit 1", [A.id]); })()).id;
  const staffA = (await one("select id from staff where organization_id = $1 limit 1", [A.id])).id;
  await asUser(uidB);
  await expectError("insert into customers (id, branch_id) values ('CUS-XORG', $1)", [branchA], /foreign key|violates|row-level/, "B row cannot reference A's store");
  await expectError("insert into notes (owner_staff_id, title) values ($1, 'x')", [staffA], /foreign key|violates|row-level|column/, "B row cannot reference A's staff");
  // '*' stays out of client companies, even from the server.
  await asServer();
  await expectError("insert into role_permissions (organization_id, role_id, permission_key) values ($1, 'master_shop_owner', '*')", [B], /reserved for RepairOX/, "no '*' grant inside a client company");
  // Signup codes: single use, attempt-limited.
  const sEmail = `code-${uidB.slice(0, 6)}@example.test`;
  await c.query("insert into signup_verifications (email, code_hash, expires_at) values ($1, 'goodhash', now() + interval '10 minutes')", [sEmail]);
  ok((await one("select public.signup_check_code($1, 'bad', 3) v", [sEmail])).v === "wrong", "wrong code is rejected");
  ok((await one("select public.signup_check_code($1, 'goodhash', 3) v", [sEmail])).v === "ok", "right code is accepted");
  ok((await one("select public.signup_check_code($1, 'goodhash', 3) v", [sEmail])).v === "missing", "a code works only once");
  await c.query("insert into signup_verifications (email, code_hash, expires_at) values ($1, 'goodhash', now() + interval '10 minutes')", [sEmail]);
  for (let i = 0; i < 3; i++) await one("select public.signup_check_code($1, 'bad', 3) v", [sEmail]);
  ok((await one("select public.signup_check_code($1, 'goodhash', 3) v", [sEmail])).v === "locked", "after too many wrong codes even the right one is refused");

  await asServer();
  console.log(`\nmulti-company checks: ${pass} passed, ${fails.length} failed`);
  for (const f of fails) console.log("  ✗", f);
  if (fails.length) throw new Error(`${fails.length} multi-company check(s) failed`);
}
