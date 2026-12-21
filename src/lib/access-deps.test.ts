import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { PERMISSION_MODULES, allModuleKeys } from "./permission-levels";
import { PERMISSION_GROUPS, ALL_PERMISSIONS } from "./permissions";
import { MODULE_GATE, NEEDS, DEAD_KEYS, ALIASES, missingFor, cascade, setWithAliases, isOffered, shortcutsCovering } from "./access-deps";

const S = (...k: string[]): Set<any> => new Set<any>(k);

test("walk-in: nothing works without View Walk-Ins", () => {
  assert.deepEqual(missingFor("walkin_create" as any, S()), ["walkin_view"]);
  assert.deepEqual(missingFor("walkin_create" as any, S("walkin_view")), []);
});
test("turning View off turns every dependent off (cascade)", () => {
  const on = S("walkin_view", "walkin_create", "walkin_edit", "walkin_delete", "walkin_bulk_delete", "walkin_followup_create", "walkin_followup_cancel");
  on.delete("walkin_view" as any);
  const removed = cascade(on);
  assert.equal(on.size, 0);
  assert.ok(removed.includes("walkin_bulk_delete" as any));
});
test("chained needs: bulk delete needs delete", () => {
  const on = S("walkin_view", "walkin_bulk_delete");
  assert.deepEqual(missingFor("walkin_bulk_delete" as any, on), ["walkin_delete"]);
  assert.deepEqual(cascade(on), ["walkin_bulk_delete"]);
});
test("cross-module: pushing to a ticket needs Create Ticket (which needs View Ticket)", () => {
  assert.deepEqual(missingFor("leads_push_to_ticket" as any, S()), ["create_ticket"]);
  const on = S("view_ticket", "create_ticket", "leads_push_to_ticket");
  assert.equal(cascade(on).length, 0);
  on.delete("view_ticket" as any);
  cascade(on);
  assert.equal(on.size, 0);
});
test("duplicates move together", () => {
  const on = S("manage_roles", "manage_permissions");
  setWithAliases(on, "manage_roles" as any, false);
  assert.equal(on.size, 0);
  assert.equal(isOffered("update_repair_status" as any), false);
  assert.equal(isOffered("change_ticket_status" as any), true);
});
test("every gate/need key exists and every module key has a label", () => {
  const all = new Set(ALL_PERMISSIONS.map((p) => p.key));
  for (const k of Object.values(MODULE_GATE).flat()) assert.ok(all.has(k), `gate ${k}`);
  for (const [k, ns] of Object.entries(NEEDS)) { assert.ok(all.has(k as any), `need-key ${k}`); for (const n of ns!) assert.ok(all.has(n), `need ${k}→${n}`); }
  for (const g of ALIASES) for (const k of g) assert.ok(all.has(k), `alias ${k}`);
  for (const m of PERMISSION_MODULES) for (const k of allModuleKeys(m)) assert.ok(all.has(k), `${m.id}:${k} missing from catalogue`);
  for (const id of Object.keys(MODULE_GATE)) assert.ok(PERMISSION_MODULES.some((m) => m.id === id), `module ${id}`);
});
test("no dependency cycles", () => {
  for (const k of Object.keys(NEEDS)) {
    const seen = new Set<string>(); const stack = [k as string];
    while (stack.length) { const x = stack.pop()!; for (const n of (NEEDS as any)[x] ?? []) { assert.notEqual(n, k, `cycle at ${k}`); if (!seen.has(n)) { seen.add(n); stack.push(n); } } }
  }
});
test("a key is never both needed-by-gate and dead; gates are never dead", () => {
  for (const k of Object.values(MODULE_GATE).flat()) assert.ok(!DEAD_KEYS.has(k), `gate ${k} is dead`);
});
test("DEAD keys really are unreferenced (wire one up → remove it from DEAD_KEYS)", () => {
  const walk = (d: string, out: string[] = []) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); const st = fs.statSync(p); if (st.isDirectory()) { if (f === "node_modules" || f === ".next") continue; walk(p, out); } else if (/\.(ts|tsx|sql|mjs)$/.test(f)) out.push(p); } return out; };
  const files = [...walk("src"), ...walk("supabase/migrations"), ...walk("scripts")].filter((f) => !/permissions\.ts$|permission-levels\.ts$|access-deps\.(test\.)?ts$|access-areas\.ts$/.test(f));
  const txt = files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
  for (const k of DEAD_KEYS) assert.ok(!new RegExp(`["'\`]${k}["'\`]`).test(txt), `${k} is now used — remove it from DEAD_KEYS`);
});
test("shortcut coverage is derived from CAP", () => {
  assert.ok(shortcutsCovering("delete_ticket" as any).includes("manage_repair_jobs" as any));
});
