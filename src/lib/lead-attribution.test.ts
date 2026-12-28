import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAttributionCandidates, buildCandidate } from "./lead-attribution";
import type { Lead } from "./leads-data";

const lead = (o: Partial<Lead> & { id: string }): Lead =>
  ({ leadNo: o.id.toUpperCase(), name: "L", number: "", email: "", status: "New Lead", finalResult: "", createdAt: "2025-03-01T10:00:00Z", ...o }) as unknown as Lead;
const rec = (o: Record<string, unknown> = {}) => ({ id: "w1", label: "WK-001", phone: "98765 43210", createdAt: "2025-03-05T10:00:00Z", ...o });

test("phone match on an open lead is a high-confidence candidate with a clear best", () => {
  const c = buildCandidate("walk_in", rec(), [lead({ id: "a", number: "+91 98765 43210" })])!;
  assert.equal(c.best?.lead.id, "a");
  assert.equal(c.ambiguous, false);
  assert.equal(c.matches[0].gapDays, 4);
});

test("a record that predates the lead is not a match", () => {
  const l = lead({ id: "a", number: "9876543210", createdAt: "2025-03-10T00:00:00Z" });
  assert.equal(buildCandidate("walk_in", rec(), [l]), null);
});

test("a record older than the attribution window is not a match", () => {
  const l = lead({ id: "a", number: "9876543210", createdAt: "2025-01-01T00:00:00Z" });
  assert.equal(buildCandidate("walk_in", rec(), [l]), null);
});

test("a lead that already holds a walk-in cannot take a second one", () => {
  const l = lead({ id: "a", number: "9876543210", linkedWalkInId: "other" });
  assert.equal(buildCandidate("walk_in", rec(), [l]), null);
});

test("a record already linked from the lead side is not listed again", () => {
  const l = lead({ id: "a", number: "9876543210", linkedWalkInId: "w1" });
  assert.equal(buildCandidate("walk_in", rec(), [l]), null);
});

test("a record with its own linkedLeadId is skipped", () => {
  assert.equal(buildCandidate("walk_in", rec({ linkedLeadId: "a" }), [lead({ id: "a", number: "9876543210" })]), null);
});

test("two leads at the same confidence make the match ambiguous (no best)", () => {
  const c = buildCandidate("walk_in", rec(), [lead({ id: "a", number: "9876543210" }), lead({ id: "b", number: "9876543210", createdAt: "2025-03-03T00:00:00Z" })])!;
  assert.equal(c.ambiguous, true);
  assert.equal(c.best, null);
  assert.equal(c.matches[0].lead.id, "b"); // created closest before the record
});

test("email-only match is medium confidence and never a clear best", () => {
  const c = buildCandidate("walk_in", rec({ phone: "" , email: "A@x.com" }), [lead({ id: "a", email: "a@x.com" })])!;
  assert.equal(c.matches[0].confidence, "medium");
  assert.equal(c.best, null);
});

test("name alone never matches; no identity means no candidate", () => {
  assert.equal(buildCandidate("walk_in", { id: "w", label: "WK", customer: "Same Name", createdAt: "2025-03-05T10:00:00Z" }, [lead({ id: "a", name: "Same Name" })]), null);
});

test("clear matches sort before ambiguous ones", () => {
  const leads = [lead({ id: "a", number: "9876543210" }), lead({ id: "b", number: "9123456780" }), lead({ id: "c", number: "9123456780" })];
  const out = buildAttributionCandidates(leads, [
    { id: "w2", label: "WK-2", phone: "9123456780", createdAt: "2025-03-09T00:00:00Z" },
    { id: "w1", label: "WK-1", phone: "9876543210", createdAt: "2025-03-05T00:00:00Z" },
  ], []);
  assert.deepEqual(out.map((c) => c.id), ["w1", "w2"]);
});
