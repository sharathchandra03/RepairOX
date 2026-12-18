import { test } from "node:test";
import assert from "node:assert/strict";
import { indexOverrides, personCan, personWorkspaces, personPageMode, diffToOverrides } from "./access-overrides";

const role = new Set(["view_ticket", "create_ticket", "delete_ticket"]);
const roleHas = (k: string) => role.has(k);

test("no exceptions = role", () => {
  assert.equal(personCan(null, "delete_ticket" as any, roleHas), true);
  assert.equal(personCan(indexOverrides([]), "manage_roles" as any, roleHas), false);
});
test("deny removes, grant adds", () => {
  const pa = indexOverrides([{ kind: "permission", key: "delete_ticket", effect: "deny" }, { kind: "permission", key: "manage_roles", effect: "grant" }]);
  assert.equal(personCan(pa, "delete_ticket" as any, roleHas), false);
  assert.equal(personCan(pa, "manage_roles" as any, roleHas), true);
  assert.equal(personCan(pa, "create_ticket" as any, roleHas), true);
});
test("deny beats full_access", () => {
  const pa = indexOverrides([{ kind: "permission", key: "delete_ticket", effect: "deny" }]);
  assert.equal(personCan(pa, "delete_ticket" as any, () => true), false);
  assert.equal(personCan(pa, "anything" as any, () => true), true);
});
test("areas and pages", () => {
  const pa = indexOverrides([{ kind: "area", key: "leads", effect: "deny" }, { kind: "area", key: "operations", effect: "grant" }, { kind: "page", key: "tickets", effect: "hidden" }]);
  assert.deepEqual(personWorkspaces(pa, ["shop", "leads"] as any).sort(), ["operations", "shop"]);
  assert.equal(personPageMode(pa, "tickets", "visible"), "hidden");
  assert.equal(personPageMode(pa, "invoice", "coming_soon"), "coming_soon");
});
test("diff produces only the differences", () => {
  const out = diffToOverrides({
    roleKeys: role, roleHasAll: false, wantKeys: new Set(["view_ticket", "create_ticket", "manage_roles"]),
    consideredKeys: ["view_ticket", "create_ticket", "delete_ticket", "manage_roles"],
    roleWs: ["shop"], wantWs: ["shop", "leads"], allWs: ["shop", "leads", "operations"],
    rolePageHidden: () => false, wantPageHidden: new Map([["tickets", false], ["invoice", true]]),
  });
  assert.deepEqual(out, [
    { kind: "permission", key: "delete_ticket", effect: "deny" },
    { kind: "permission", key: "manage_roles", effect: "grant" },
    { kind: "area", key: "leads", effect: "grant" },
    { kind: "page", key: "invoice", effect: "hidden" },
  ]);
});
