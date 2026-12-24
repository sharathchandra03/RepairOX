/* End-to-end test of company creation + isolation through the real app API.
   Run from app/ with the dev server on :3000:
     npx tsx --conditions=react-server scripts/tenancy/e2e-company.ts
   Creates throw-away companies (names start "ZZ Test"), checks everything,
   then deletes them again. Never touches the original company's data. */
import fs from "node:fs";
import crypto from "node:crypto";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")])
);
for (const [k, v] of Object.entries(env)) process.env[k] ??= v;
const APP = process.env.E2E_APP_URL || "http://localhost:3000";
const SB = env.NEXT_PUBLIC_SUPABASE_URL;
const SR = env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let pass = 0;
const fails: string[] = [];
const ok = (c: unknown, m: string) => { if (c) pass++; else fails.push(m); };

async function rest(path: string, token: string | null, init: RequestInit = {}) {
  const res = await fetch(`${SB}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: token ? ANON : SR, Authorization: `Bearer ${token ?? SR}`, "Content-Type": "application/json", Prefer: "return=representation,count=exact", ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, count: Number((res.headers.get("content-range") ?? "/0").split("/")[1]) };
}
async function api(path: string, token: string, init: RequestInit = {}) {
  const res = await fetch(`${APP}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}
async function signIn(email: string, password: string): Promise<string> {
  const res = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
  });
  const j: any = await res.json();
  if (!j.access_token) throw new Error(`sign-in failed for ${email}: ${JSON.stringify(j).slice(0, 200)}`);
  return j.access_token;
}

async function main() {
  // Node 20 has no global WebSocket; supabase-js needs one to construct.
  if (!(globalThis as any).WebSocket) (globalThis as any).WebSocket = class { constructor() { throw new Error("realtime not used in this test"); } };
  const { createAdminClient } = await import("../../src/lib/supabase-admin");
  const { provisionCompany } = await import("../../src/lib/provision-company");
  const admin = createAdminClient();
  const tag = crypto.randomBytes(3).toString("hex");
  const created: { orgs: string[]; users: string[] } = { orgs: [], users: [] };

  const A = (await rest("organizations?select=id,name&is_internal=eq.true", null)).body[0];
  const aCounts = async () => ({
    customers: (await rest(`customers?select=id&organization_id=eq.${A.id}&limit=1`, null)).count,
    roles: (await rest(`roles?select=id&organization_id=eq.${A.id}&limit=1`, null)).count,
    grants: (await rest(`role_permissions?select=role_id&organization_id=eq.${A.id}&limit=1`, null)).count,
    staff: (await rest(`staff?select=id&organization_id=eq.${A.id}&limit=1`, null)).count,
    stores: (await rest(`branches?select=id&organization_id=eq.${A.id}&limit=1`, null)).count,
  });
  const before = await aCounts();

  try {
    // 1. Create company B exactly like the Platform Console does.
    const email = `zz-test-${tag}@example.com`;
    const password = `Test${tag}9x`;
    const r = await provisionCompany(admin, {
      companyName: `ZZ Test Repairs ${tag}`, storeName: "ZZ Main", city: "Bengaluru", ownerName: "ZZ Owner",
      ownerEmail: email, ownerPhone: "9000012345", password, plan: "pro", trialDays: 7, source: "platform",
    });
    ok(r.ok, `provisionCompany: ${!r.ok ? r.error : ""}`);
    if (!r.ok) return;
    created.orgs.push(r.organizationId); created.users.push(r.authUserId);

    // 2. The owner signs in and uses the app.
    const tB = await signIn(email, password);
    const acc = await api("/api/company/access", tB);
    ok(acc.json?.state === "ok" && acc.json?.trialDaysLeft === 7 && acc.json?.isOwner === true && !acc.json?.isPlatformAdmin, `access = 7-day trial owner (${JSON.stringify(acc.json)})`);
    const staff = await api("/api/staff", tB);
    ok(staff.status === 200 && staff.json?.members?.length === 1, `B staff list has only its owner (${staff.json?.members?.length})`);
    const stores = await api("/api/owner/stores", tB);
    ok(stores.status === 200 && stores.json?.stores?.length === 1 && stores.json.stores[0].name === "ZZ Main", `B sees only its own store (${stores.json?.stores?.map((s: any) => s.name)})`);
    for (const t of ["customers", "tickets", "invoices", "leads", "inventory_items", "walk_ins"]) {
      const q = await rest(`${t}?select=id&limit=1`, tB);
      ok(q.status === 200 && q.count === 0, `B starts with 0 ${t} (got ${q.count})`);
    }
    const rolesB = await rest("roles?select=id", tB);
    ok(rolesB.body?.length >= 6 && !rolesB.body.some((x: any) => x.id === "platform_owner"), `B has its own built-in roles (${rolesB.body?.length})`);
    const orgsSeen = await rest("organizations?select=id", tB);
    ok(orgsSeen.body?.length === 1 && orgsSeen.body[0].id === r.organizationId, "B sees only its own company row");

    // 3. B changes things: a custom role, a permission change, a customer with an id A also uses, a staff member.
    const newRole = await api("/api/roles", tB, { method: "POST", body: JSON.stringify({ id: "zz_counter", label: "Counter Staff", permissions: ["view_dashboard"] }) });
    ok(newRole.status === 200, `B creates its own role (${newRole.status} ${newRole.json?.error ?? ""})`);
    const techEdit = await api("/api/roles/technician", tB, { method: "PATCH", body: JSON.stringify({ permissions: ["view_dashboard"] }) });
    ok(techEdit.status === 200, `B edits ITS Technician role (${techEdit.status} ${techEdit.json?.error ?? ""})`);
    const aTech = await rest(`role_permissions?select=permission_key&organization_id=eq.${A.id}&role_id=eq.technician`, null);
    ok(aTech.body.length > 1, `your Technician role keeps its ${aTech.body.length} permissions`);
    const star = await api("/api/roles/zz_counter", tB, { method: "PATCH", body: JSON.stringify({ permissions: "all" }) });
    ok(star.status === 403, `B can't give a role the platform wildcard (${star.status})`);
    const aCust = (await rest(`customers?select=id&organization_id=eq.${A.id}&limit=1`, null)).body[0];
    if (aCust) {
      const ins = await rest("customers", tB, { method: "POST", body: JSON.stringify({ id: aCust.id }) });
      ok(ins.status === 201, `B can use the same customer id as you (${aCust.id}) (${ins.status} ${JSON.stringify(ins.body).slice(0, 120)})`);
    }
    const addStaff = await api("/api/staff", tB, { method: "POST", body: JSON.stringify({ name: "ZZ Tech", email: `zz-tech-${tag}@example.com`, hasLogin: true, password: `Tech${tag}9x`, roleId: "technician" }) });
    ok(addStaff.status === 200 && addStaff.json?.member, `B adds its own staff (${addStaff.status} ${addStaff.json?.error ?? addStaff.json?.reason ?? ""})`);
    if (addStaff.json?.member?.authUserId) created.users.push(addStaff.json.member.authUserId);
    const techAuth = (await rest(`staff?select=auth_user_id&email=eq.zz-tech-${tag}@example.com`, null)).body?.[0]?.auth_user_id;
    if (techAuth && !created.users.includes(techAuth)) created.users.push(techAuth);

    // 4. B can't touch A.
    const aOwner = (await rest(`staff?select=id&organization_id=eq.${A.id}&role_id=eq.platform_owner&limit=1`, null)).body[0];
    const steal = await api(`/api/staff/${aOwner.id}`, tB, { method: "PATCH", body: JSON.stringify({ password: "Hacked12345" }) });
    ok(steal.status === 404, `B can't reset your owner's password (${steal.status})`);
    const del = await api(`/api/staff/${aOwner.id}`, tB, { method: "DELETE" });
    ok(del.status === 404, `B can't delete your staff (${del.status})`);
    const plat = await api("/api/platform/companies", tB);
    ok(plat.status === 403, `B can't open the Platform Console (${plat.status})`);
    const selfUpgrade = await rest(`organizations?id=eq.${r.organizationId}`, tB, { method: "PATCH", body: JSON.stringify({ plan: "business", is_internal: true }) });
    ok(selfUpgrade.status >= 400, `B can't upgrade itself (${selfUpgrade.status})`);

    // 5. Platform admin actions (a temporary test platform admin, removed below).
    const pEmail = `zz-platform-${tag}@example.com`;
    const pUser = await admin.auth.admin.createUser({ email: pEmail, password: `Plat${tag}9x`, email_confirm: true });
    created.users.push(pUser.data.user!.id);
    await rest("platform_admins", null, { method: "POST", body: JSON.stringify({ auth_user_id: pUser.data.user!.id, email: pEmail }) });
    const tP = await signIn(pEmail, `Plat${tag}9x`);
    const list = await api("/api/platform/companies", tP);
    ok(list.status === 200 && list.json.companies.some((c: any) => c.id === r.organizationId) && list.json.companies.some((c: any) => c.id === A.id), "Platform Console lists both companies");
    const make = await api("/api/platform/companies", tP, { method: "POST", body: JSON.stringify({ companyName: `ZZ Test Second ${tag}`, ownerName: "ZZ Two", ownerEmail: `zz-two-${tag}@example.com`, plan: "starter", trialDays: 14 }) });
    ok(make.status === 200 && make.json?.login?.temporaryPassword, `console creates a company with a temporary password (${make.status} ${make.json?.error ?? ""})`);
    if (make.json?.organizationId) {
      created.orgs.push(make.json.organizationId);
      const u = (await rest(`staff?select=auth_user_id&organization_id=eq.${make.json.organizationId}`, null)).body?.[0]?.auth_user_id;
      if (u) created.users.push(u);
      const t2 = await signIn(`zz-two-${tag}@example.com`, make.json.login.temporaryPassword);
      ok((await rest("staff?select=id", t2)).body.length === 1, "second company sees only its own owner");
    }
    const ext = await api(`/api/platform/companies/${r.organizationId}`, tP, { method: "PATCH", body: JSON.stringify({ action: "extend_trial", days: 3 }) });
    const extAcc = await api("/api/company/access", tB);
    ok(ext.status === 200 && extAcc.json?.trialDaysLeft === 10, `extend trial by 3 → 10 days left (${ext.status} ${JSON.stringify(ext.json)} / ${JSON.stringify(extAcc.json)})`);

    // 6. Trial ends → locked, data kept, sign-out still works.
    const exp = await rest(`organizations?id=eq.${r.organizationId}`, null, { method: "PATCH", body: JSON.stringify({ trial_ends_at: new Date(Date.now() - 60_000).toISOString() }) });
    ok(exp.status === 200, "trial end date moved into the past");
    const lockAcc = await api("/api/company/access", tB);
    ok(lockAcc.json?.state === "expired", `trial ended → expired (${lockAcc.json?.state})`);
    const lockedWrite = await rest("customers", tB, { method: "POST", body: JSON.stringify({ id: `ZZ-LOCK-${tag}` }) });
    ok(lockedWrite.status >= 400 && JSON.stringify(lockedWrite.body).includes("company_access_ended"), `locked company can't add data (${lockedWrite.status})`);
    const lockedApi = await api("/api/staff", tB, { method: "POST", body: JSON.stringify({ name: "x", roleId: "technician" }) });
    ok(lockedApi.status === 403, `locked company can't add staff (${lockedApi.status})`);
    ok((await rest("customers?select=id", tB)).body.length >= 1, "locked company still sees its data");
    const act = await api(`/api/platform/companies/${r.organizationId}`, tP, { method: "PATCH", body: JSON.stringify({ action: "activate", plan: "pro", months: 1 }) });
    ok(act.status === 200 && (await api("/api/company/access", tB)).json?.state === "ok", "activate (paid) unlocks it");
    const sus = await api(`/api/platform/companies/${r.organizationId}`, tP, { method: "PATCH", body: JSON.stringify({ action: "suspend", reason: "E2E test" }) });
    const susAcc = await api("/api/company/access", tB);
    ok(sus.status === 200 && susAcc.json?.state === "suspended" && susAcc.json?.suspendedReason === "E2E test", `suspend shows the reason (${sus.status} ${JSON.stringify(sus.json)} / ${JSON.stringify(susAcc.json)})`);
    await api(`/api/platform/companies/${r.organizationId}`, tP, { method: "PATCH", body: JSON.stringify({ action: "unsuspend" }) });
    ok((await api("/api/company/access", tB)).json?.state === "ok", "lift suspension restores access");
    const hist = await api(`/api/platform/companies/${r.organizationId}`, tP);
    ok(hist.json?.history?.length >= 4, `platform history recorded (${hist.json?.history?.length})`);
    const noSuspendA = await api(`/api/platform/companies/${A.id}`, tP, { method: "PATCH", body: JSON.stringify({ action: "suspend", reason: "x" }) });
    ok(noSuspendA.status === 400, "your own company can't be suspended from the console");
  } finally {
    // 7. Clean up every test record.
    for (const id of created.orgs) await rest(`organizations?id=eq.${id}`, null, { method: "DELETE" });
    for (const u of created.users) await admin.auth.admin.deleteUser(u).catch(() => {});
    const left = (await rest(`organizations?select=id&name=like.ZZ%20Test*`, null)).body.length;
    ok(left === 0, `test companies removed (${left} left)`);
  }

  const after = await aCounts();
  ok(JSON.stringify(before) === JSON.stringify(after), `your company unchanged: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  console.log(`\nE2E: ${pass} passed, ${fails.length} failed`);
  for (const f of fails) console.log("  ✗", f);
  process.exitCode = fails.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
