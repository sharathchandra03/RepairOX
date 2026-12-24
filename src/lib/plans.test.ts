import assert from "node:assert/strict";
import test from "node:test";
import { effectivePlanId, isOverLimit, trialDaysLeft, type OrgBillingRow } from "@/lib/plans";
const plans = [{ id: "free" }, { id: "starter" }, { id: "pro" }, { id: "business" }];
const now = new Date("2025-06-10T00:00:00Z");
const org = (p: Partial<OrgBillingRow>): OrgBillingRow => ({
  plan: "pro", subscription_status: "active", trial_ends_at: null, current_period_end: null, is_internal: false, ...p,
});
test("internal company is never limited", () => {
  assert.equal(effectivePlanId(org({ is_internal: true, plan: "free" }), plans, now), "business");
});
test("free stays free", () => assert.equal(effectivePlanId(org({ plan: "free" }), plans, now), "free"));
test("trial running keeps the trial plan, expired falls to free", () => {
  assert.equal(effectivePlanId(org({ subscription_status: "trialing", trial_ends_at: "2025-06-12T00:00:00Z" }), plans, now), "pro");
  assert.equal(effectivePlanId(org({ subscription_status: "trialing", trial_ends_at: "2025-06-09T00:00:00Z" }), plans, now), "free");
});
test("active paid plan lapses after period end", () => {
  assert.equal(effectivePlanId(org({ current_period_end: "2025-07-01T00:00:00Z" }), plans, now), "pro");
  assert.equal(effectivePlanId(org({ current_period_end: "2025-06-01T00:00:00Z" }), plans, now), "free");
});
test("past_due has a 5 day grace", () => {
  assert.equal(effectivePlanId(org({ subscription_status: "past_due", current_period_end: "2025-06-07T00:00:00Z" }), plans, now), "pro");
  assert.equal(effectivePlanId(org({ subscription_status: "past_due", current_period_end: "2025-06-01T00:00:00Z" }), plans, now), "free");
});
test("canceled and unknown plans are free", () => {
  assert.equal(effectivePlanId(org({ subscription_status: "canceled" }), plans, now), "free");
  assert.equal(effectivePlanId(org({ plan: "ghost" }), plans, now), "free");
});
test("limits", () => {
  assert.equal(isOverLimit(null, 999), false);
  assert.equal(isOverLimit(3, 2), false);
  assert.equal(isOverLimit(3, 3), true);
});
test("trial days left", () => {
  assert.equal(trialDaysLeft(org({ subscription_status: "trialing", trial_ends_at: "2025-06-13T00:00:00Z" }), now), 3);
  assert.equal(trialDaysLeft(org({}), now), null);
});
