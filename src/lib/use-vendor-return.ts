"use client";
/* Purchase Return workflow client. Every state change after the draft goes through the
   `vendor_return_transition` RPC (migration 0138) so stock, reservations, units and status
   change in ONE database transaction. This hook only sends the request and mirrors the result. */
import { useCallback, useRef } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useInventoryActions } from "@/lib/use-inventory-actions";
import { usePayables } from "@/lib/payables-context";
import { creditNoteDue } from "@/lib/supplier-payables";
import { toast } from "@/components/ui/toaster";
import { CAP, allow } from "@/lib/capabilities";
import type { PermissionKey } from "@/lib/permissions";
import { rowToDoc, type InvDoc } from "@/lib/inventory-ops";
import { ACTION_KEY, type VrAction, type VrKey } from "@/lib/vendor-return";

const KEY_CAP: Record<VrKey, PermissionKey[]> = {
  create: CAP.vendorReturn.create, approve: CAP.vendorReturn.approve, dispatch: CAP.vendorReturn.dispatch,
  settle: CAP.vendorReturn.settle, cancel: CAP.vendorReturn.cancel,
};

const ERRORS: Record<string, string> = {
  vendor_return_unit_in_other_return: "One of these items is already on another purchase return.",
  vendor_return_duplicate_unit: "The same Item ID is on this return twice.",
  vendor_return_reason_required: "A reason is required for this step.",
  vendor_return_vendor_required: "Select a vendor first.",
  vendor_return_no_items: "Add at least one item.",
  vendor_return_cancel_after_dispatch: "This return has already been dispatched. Record the vendor's decision and receive the goods back instead of cancelling.",
  vendor_return_unresolved_items: "Every item must be resolved before the return can be completed.",
  vendor_return_use_workflow: "Use the return's workflow actions to change its status.",
};
export function friendlyReturnError(msg: string): string {
  for (const [k, v] of Object.entries(ERRORS)) if (msg.includes(k)) return v;
  const m = /vendor_return_unit_unavailable: (.+)/.exec(msg) ?? /vendor_return_vendor_mismatch: (.+)/.exec(msg) ?? /vendor_return_not_enough_stock: (.+)/.exec(msg);
  if (m) return `${m[1]}`.replace(/\(needs .*\)/, "").trim();
  if (msg.includes("vendor_return_forbidden")) return "You don't have permission for this step.";
  if (msg.includes("vendor_return_transition") && (msg.includes("does not exist") || msg.includes("schema cache"))) return "Apply migration 0138 (npm run db:migrate) to use the purchase return workflow.";
  return msg;
}

export function useVendorReturn() {
  const ops = useInventoryOps();
  const { can, isDemoMode } = usePermissions();
  const { receiveReplacementUnits } = useInventoryActions();
  const pay = usePayables();
  const useDb = isSupabaseConfigured && !!supabase && !isDemoMode;
  const inflight = useRef(new Set<string>());

  /** The vendor agreed a credit note: record it in Accounts & Finance so it reduces what we owe (once, never twice). */
  const bookCreditNote = useCallback(async (doc: InvDoc) => {
    if (!allow(can, CAP.payables.record)) { if (creditNoteDue(doc, pay.bills) + creditNoteDue(doc, pay.bills, "refund") > 0) toast.info("A credit note or refund was agreed. Ask Accounts to record it from this return's page."); return; }
    const vendor = ops.vendors.find((v) => v.name === doc.party);
    for (const settleAs of ["offset", "refund"] as const) {
      const amount = creditNoteDue(doc, pay.bills, settleAs);
      if (amount <= 0) continue;
      const wanted = settleAs === "refund" ? "refund" : "credit_note";
      const refs = [...new Set(doc.lines.map((l) => (l.settlement?.resolution === wanted ? l.settlement.ref : "")).filter(Boolean))];
      const bill = await pay.recordBill({
        kind: "credit_note", settleAs, vendorId: vendor?.id ?? "", vendorName: doc.party, supplierRef: "", billDate: new Date().toISOString().slice(0, 10), dueDate: "", poRef: "",
        grnRefs: [], returnRef: doc.id, proformaId: "", subtotal: amount, tax: 0, total: amount, fileUrl: "",
        notes: `${settleAs === "refund" ? "Refund due" : "Credit note"} from purchase return ${doc.id}${refs.length ? ` (supplier ref ${refs.join(", ")})` : ""}`,
      });
      if (bill) toast.success(`${settleAs === "refund" ? "Refund due" : "Credit note"} ${bill.id} for ₹${amount.toLocaleString("en-IN")} recorded in Accounts`);
    }
  }, [can, pay, ops.vendors]);

  const canDo = useCallback((action: VrAction) => allow(can, KEY_CAP[ACTION_KEY[action]]), [can]);

  /** Run one workflow step. Concurrent clicks on the same step are ignored (the database also rejects a repeat). */
  const run = useCallback(async (id: string, action: VrAction, payload: Record<string, unknown> = {}): Promise<InvDoc | null> => {
    if (!canDo(action)) { toast.error("You don't have permission for this step."); return null; }
    if (!useDb || !supabase) { toast.error("Approvals, dispatch and settlement need the live database. Demo / local mode can only save drafts."); return null; }
    const k = `${id}:${action}`;
    if (inflight.current.has(k)) return null;
    inflight.current.add(k);
    try {
      const { data, error } = await supabase.rpc("vendor_return_transition", { p_id: id, p_action: action, p_payload: payload });
      if (error) { toast.error(friendlyReturnError(error.message)); return null; }
      const doc = rowToDoc(data);
      ops.applyDoc(doc);
      void ops.refresh();             // units + stock changed on the server
      if (action === "settle") await bookCreditNote(doc);
      return doc;
    } finally { inflight.current.delete(k); }
  }, [canDo, useDb, ops, bookCreditNote]);

  /** Replacement arrived: stock in + new Unit IDs through the normal receiving path, then link them to the returned unit. */
  const receiveReplacement = useCallback(async (doc: InvDoc, keys: string[]): Promise<InvDoc | null> => {
    const lines = doc.lines.filter((l) => l.key && keys.includes(l.key) && l.outcome === "replacement_pending");
    if (lines.length === 0) return null;
    if (!canDo("record_replacement")) { toast.error("You don't have permission for this step."); return null; }
    const out: { key: string; unitCodes: string[] }[] = [];
    for (const l of lines) {
      const codes = await receiveReplacementUnits(l.itemId, l.unit ? 1 : l.qty, doc.id, doc.party);
      if (codes === null) {
        if (out.length) toast.error("Some replacements were received but not all. Reload and receive the rest from the return.");
        break;
      }
      out.push({ key: l.key as string, unitCodes: codes });
    }
    if (out.length === 0) return null;
    return run(doc.id, "record_replacement", { lines: out });
  }, [canDo, receiveReplacementUnits, run]);

  return { run, receiveReplacement, canDo, useDb };
}
