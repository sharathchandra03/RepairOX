import test from "node:test";
import assert from "node:assert/strict";
import {
  accountBalance, accountTransactions, totalBalance, unlinkedBalance, validateBankDraft, withCashAccount, CASH_ACCOUNT_ID, type AccountEntry, type BankDraft,
} from "./cash-bank";
import type { FinanceAccount, SupplierPayment, SupplierRefund } from "./supplier-payables";

const acc = (o: Partial<FinanceAccount>): FinanceAccount => ({ id: "FA-0001", name: "HDFC", kind: "bank", detail: "", openingBalance: 5000, active: true, ...o });
const entry = (o: Partial<AccountEntry>): AccountEntry => ({
  id: "CB-00001", accountId: "FA-0001", date: "2026-01-02", kind: "payment_in", direction: "in", amount: 1000, mode: "upi", party: "Ram", refType: "", refId: "", refLabel: "",
  sourceKey: "", remarks: "", transferGroup: "", status: "posted", voidReason: "", createdByName: "", createdAt: "2026-01-02T10:00:00Z", storeId: "", category: "", ...o,
});
const pay = (o: Partial<SupplierPayment>): SupplierPayment => ({
  id: "SP-0001", vendorId: "", vendorName: "Acme", amount: 400, mode: "upi", account: "", accountId: "FA-0001", reference: "", paidAt: "2026-01-03T09:00:00Z", poRef: "", proformaId: "",
  note: "", status: "posted", voidReason: "", createdByName: "", createdAt: "2026-01-03T09:00:00Z", ...o,
});
const refund = (o: Partial<SupplierRefund>): SupplierRefund => ({
  id: "SR-0001", vendorName: "Acme", creditNoteId: "SCN-0001", amount: 100, mode: "upi", accountId: "FA-0001", reference: "", receivedAt: "2026-01-04T09:00:00Z", note: "", status: "posted", voidReason: "", createdByName: "", ...o,
});

test("balance = opening + in − out − supplier payments + supplier refunds; void rows are ignored", () => {
  const a = acc({});
  const entries = [entry({}), entry({ id: "CB-2", direction: "out", kind: "expense", amount: 250 }), entry({ id: "CB-3", amount: 9999, status: "void" })];
  assert.equal(accountBalance(a, entries, [pay({}), pay({ id: "SP-2", amount: 77, status: "void" })], [refund({})]), 5000 + 1000 - 250 - 400 + 100);
});
test("other accounts' rows do not count", () => {
  assert.equal(accountBalance(acc({}), [entry({ accountId: "FA-0002" })], [pay({ accountId: "FA-0002" })], []), 5000);
});
test("unlinked rows are counted in the total but not in any account", () => {
  const a = acc({});
  const entries = [entry({ accountId: "", amount: 20000 })];
  assert.equal(unlinkedBalance(entries, [], []), 20000);
  assert.equal(accountBalance(a, entries, [], []), 5000);
  // Cash in hand (virtual) 0 + bank 5000 + unlinked 20000
  assert.equal(totalBalance([a], entries, [], []), 25000);
});
test("an inactive account is left out of the total", () => {
  assert.equal(totalBalance([acc({ active: false })], [], [], []), 0);
});
test("a virtual Cash in hand account stands in when the company has none", () => {
  assert.equal(withCashAccount([])[0].id, CASH_ACCOUNT_ID);
  assert.equal(withCashAccount([acc({ id: "FA-CASH", isCashInHand: true })]).length, 1);
});
test("statement runs from the opening balance, newest first, void rows do not move it", () => {
  const rows = accountTransactions(acc({}), [entry({}), entry({ id: "CB-2", date: "2026-01-02", createdAt: "2026-01-02T11:00:00Z", amount: 50, status: "void" })], [pay({})], [refund({})]);
  assert.deepEqual(rows.map((r) => r.balance), [5000 + 1000 - 400 + 100, 5000 + 1000 - 400, 5000 + 1000, 5000 + 1000]);
  assert.equal(rows[0].type, "Supplier Refund");
});
test("the Unlinked statement starts from zero", () => {
  const rows = accountTransactions(null, [entry({ accountId: "", amount: 20000 })], [], []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].balance, 20000);
});

const draft = (o: Partial<BankDraft> = {}): BankDraft => ({
  name: "Main", openingBalance: "", openingDate: "2026-01-01", withBank: true, accountNumber: "123456789012", accountNumber2: "123456789012",
  holderName: "Elisa Wolf", ifsc: "HDFC0000075", bankName: "HDFC", branchName: "Old Madras", upiId: "", ...o,
});
test("bank form validation", () => {
  assert.equal(validateBankDraft(draft()), "");
  assert.match(validateBankDraft(draft({ name: " " })), /name/i);
  assert.match(validateBankDraft(draft({ accountNumber2: "123456789013" })), /match/i);
  assert.match(validateBankDraft(draft({ ifsc: "HDFC123" })), /IFSC/);
  assert.match(validateBankDraft(draft({ accountNumber: "12", accountNumber2: "12" })), /9 to 18/);
  assert.match(validateBankDraft(draft({ holderName: "" })), /bank detail/i);
  assert.match(validateBankDraft(draft({ upiId: "nope" })), /UPI/);
  assert.equal(validateBankDraft(draft({ withBank: false, accountNumber: "", accountNumber2: "", holderName: "", ifsc: "", bankName: "", branchName: "" })), "");
});
