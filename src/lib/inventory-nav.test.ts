import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { INVENTORY_NAV, INVENTORY_ADD_MENU, allNavLinks, sectionForPath } from "./inventory-nav";

const ROOT = path.resolve(__dirname, "../app/(app)/inventory");
/** Pages intentionally NOT in the sidebar: reached from another page / the + Add menu, or old URLs that only redirect. */
const NOT_IN_MENU = new Set(["/inventory/add-item", "/inventory/docs", "/inventory/reservations", "/inventory/price-sync", "/inventory/part-grades"]);

function listPages(dir: string, base = "/inventory"): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith("[") || e.name === "new") continue;
    const sub = path.join(dir, e.name);
    const href = `${base}/${e.name}`;
    if (fs.existsSync(path.join(sub, "page.tsx"))) out.push(href);
    // only top-level pages belong in the menu; nested pages are reached from their parent
  }
  return out;
}

test("every top-level inventory page is in the sidebar (or explicitly listed as not)", () => {
  const linked = new Set(allNavLinks().map((l) => l.href));
  const missing = listPages(ROOT).filter((h) => !linked.has(h) && !NOT_IN_MENU.has(h));
  assert.deepEqual(missing, [], `Add these pages to INVENTORY_NAV (or NOT_IN_MENU in this test): ${missing.join(", ")}`);
});

test("no link appears twice and every link points at a real page", () => {
  const hrefs = allNavLinks().map((l) => l.href);
  assert.equal(new Set(hrefs).size, hrefs.length, "duplicate sidebar link");
  for (const h of hrefs) {
    const dir = h === "/inventory" ? ROOT : path.join(ROOT, h.replace("/inventory/", ""));
    assert.ok(fs.existsSync(path.join(dir, "page.tsx")), `${h} has no page.tsx`);
  }
});

test("direct-link groups have no sub-items and groups have 2+ pages", () => {
  for (const s of INVENTORY_NAV) {
    if (s.href) assert.equal(s.items.length, 0, `${s.label} is a direct link and must not have sub-items`);
    else assert.ok(s.items.length >= 2, `${s.label} has one page: make it a direct link instead`);
  }
  assert.equal(INVENTORY_NAV[0].label, "Dashboard");
  assert.equal(INVENTORY_NAV[0].items.length, 0);
});

test("section lookup finds direct links and nested pages", () => {
  assert.equal(sectionForPath("/inventory"), "dashboard");
  assert.equal(sectionForPath("/inventory/reports"), "reports");
  assert.equal(sectionForPath("/inventory/vendor-returns/new"), "purchasing");
  assert.equal(sectionForPath("/inventory/low-stock"), "planning");
});

test("+ Add menu targets real pages", () => {
  for (const a of INVENTORY_ADD_MENU) {
    const p = a.href.split("?")[0].replace("/inventory/", "").replace(/\/new$/, "");
    assert.ok(fs.existsSync(path.join(ROOT, p, "page.tsx")), `${a.href} has no page`);
  }
});
