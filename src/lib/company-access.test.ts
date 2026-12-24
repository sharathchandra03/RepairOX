import { test } from "node:test";
import assert from "node:assert/strict";
import { companyAccessMessage, daysUntil, isCompanyAccessError } from "./company-access";
import { companyBucket, companyStatus, type PlatformCompany } from "./platform-ui";

const DAY = 86_400_000;
const base: PlatformCompany = {
  id: "c1", name: "Acme", slug: "acme", plan: "pro", subscription_status: "trialing",
  trial_ends_at: new Date(Date.now() + 3 * DAY).toISOString(), current_period_end: null, is_internal: false,
  suspended_at: null, suspended_reason: null, owner_name: "A", owner_email: "a@x.in", owner_phone: "9000000000",
  signup_source: "self_signup", created_at: new Date().toISOString(), access_state: "ok", effective_plan: "pro",
  stores: 1, users: 1, tickets: 0, invoices: 0, last_activity: null, internal_notes: null,
};

test("daysUntil rounds up and never goes negative", () => {
  const now = Date.now();
  assert.equal(daysUntil(new Date(now + 1).toISOString(), now), 1);
  assert.equal(daysUntil(new Date(now + 7 * DAY).toISOString(), now), 7);
  assert.equal(daysUntil(new Date(now - DAY).toISOString(), now), 0);
  assert.equal(daysUntil(null, now), null);
  assert.equal(daysUntil("not a date", now), null);
});

test("status labels follow access state first", () => {
  assert.equal(companyStatus(base).key, "trial");
  assert.equal(companyStatus({ ...base, access_state: "expired" }).label, "Trial ended");
  assert.equal(companyStatus({ ...base, access_state: "suspended" }).key, "suspended");
  assert.equal(companyStatus({ ...base, is_internal: true, access_state: "suspended" }).key, "internal");
  assert.equal(companyStatus({ ...base, subscription_status: "active", trial_ends_at: null }).key, "active");
  assert.equal(companyStatus({ ...base, subscription_status: "active", plan: "free", effective_plan: "free" }).key, "free");
});

test("filter buckets", () => {
  assert.equal(companyBucket(base), "trial");
  assert.equal(companyBucket({ ...base, access_state: "expired" }), "expired");
  assert.equal(companyBucket({ ...base, subscription_status: "past_due" }), "active");
  assert.equal(companyBucket({ ...base, access_state: "suspended" }), "suspended");
});

test("messages and error detection", () => {
  assert.match(companyAccessMessage("expired"), /trial has ended/);
  assert.equal(companyAccessMessage("ok"), "");
  assert.equal(isCompanyAccessError("ERROR: company_access_ended"), true);
  assert.equal(isCompanyAccessError("duplicate key"), false);
});
