import "server-only";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Customer document share links (server side).
   Used by /api/share/link (issue), /api/share/email (send) and
   /api/share/[token] (public view). Tables are service-role only
   (migration 0145). Permission keys mirror CAP.invoice.share /
   CAP.ticket.sendComms / CAP.quotation.send.
   ────────────────────────────────────────────────────────────────────────── */
import { randomBytes } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CAP } from "@/lib/capabilities";

export type ShareDocType = "invoice" | "ticket" | "quotation";
export type ShareFormat = "a4" | "thermal";

export const SHARE_KEYS: Record<ShareDocType, readonly string[]> = {
  invoice: CAP.invoice.share,
  ticket: CAP.ticket.sendComms,
  quotation: CAP.quotation.send,
};
export const ALL_SHARE_KEYS = Array.from(new Set([...SHARE_KEYS.invoice, ...SHARE_KEYS.ticket, ...SHARE_KEYS.quotation]));

const TABLE: Record<ShareDocType, string> = { invoice: "invoices", ticket: "tickets", quotation: "quotations" };

export function isShareDocType(v: unknown): v is ShareDocType {
  return v === "invoice" || v === "ticket" || v === "quotation";
}
export function isShareFormat(v: unknown): v is ShareFormat {
  return v === "a4" || v === "thermal";
}

/** Proformas are always stored as status "draft" (non-financial) — they ARE shareable. */
export function invoiceIsDraft(row: Record<string, any>): boolean {
  const meta = row.devices && !Array.isArray(row.devices) ? row.devices : {};
  return row.status === "draft" && meta.documentType !== "proforma";
}

type Caller = { staffId: string; orgId: string; branchId: string | null };

export type DocCheck =
  | { ok: true; row: Record<string, any>; caller: Caller }
  | { ok: false; status: number; error: string };

/** Resolve the caller and the document, enforcing permission, org and store scope. */
export async function checkShareAccess(
  admin: SupabaseClient,
  authUserId: string,
  permissions: Set<string>,
  roleIsAdmin: boolean,
  type: ShareDocType,
  docId: string,
): Promise<DocCheck> {
  const all = roleIsAdmin || permissions.has("*") || permissions.has("full_access");
  if (!all && !SHARE_KEYS[type].some((k) => permissions.has(k))) {
    return { ok: false, status: 403, error: "You don't have permission to share this document." };
  }
  const { data: me } = await admin.from("staff").select("id, organization_id, branch_id").eq("auth_user_id", authUserId).maybeSingle();
  if (!me) return { ok: false, status: 403, error: "Staff account not found." };
  const { data: row } = await admin.from(TABLE[type]).select("*").eq("id", docId).eq("organization_id", me.organization_id).maybeSingle();
  if (!row || row.deleted_at || row.organization_id !== me.organization_id) {
    return { ok: false, status: 404, error: "Document not found." };
  }
  if (!all && !permissions.has("multi_store_access") && row.branch_id && row.branch_id !== me.branch_id) {
    const { data: grant } = await admin.from("user_stores").select("branch_id").eq("staff_id", me.id).eq("branch_id", row.branch_id).maybeSingle();
    if (!grant) return { ok: false, status: 403, error: "This document belongs to a store you can't access." };
  }
  if (type === "invoice" && invoiceIsDraft(row)) {
    return { ok: false, status: 409, error: "Draft invoices can't be shared. Finalise the invoice first." };
  }
  return { ok: true, row, caller: { staffId: me.id, orgId: me.organization_id, branchId: me.branch_id ?? null } };
}

/** Return the active link for (doc, format), creating it once. */
export async function getOrCreateShareLink(
  admin: SupabaseClient,
  type: ShareDocType,
  row: Record<string, any>,
  format: ShareFormat,
  createdBy: string,
): Promise<{ id: string; token: string } | { error: string }> {
  const existing = await admin.from("document_share_links").select("id, token")
    .eq("organization_id", row.organization_id).eq("doc_type", type).eq("doc_id", row.id).eq("format", format)
    .is("revoked_at", null).maybeSingle();
  if (existing.data) return existing.data as { id: string; token: string };
  const token = randomBytes(18).toString("base64url");
  const ins = await admin.from("document_share_links").insert({
    organization_id: row.organization_id, branch_id: row.branch_id ?? null, doc_type: type, doc_id: row.id,
    format, token, created_by: createdBy,
  }).select("id, token").single();
  if (ins.error) {
    // Lost a race with another tab: read the winner.
    const again = await admin.from("document_share_links").select("id, token")
      .eq("organization_id", row.organization_id).eq("doc_type", type).eq("doc_id", row.id).eq("format", format)
      .is("revoked_at", null).maybeSingle();
    if (again.data) return again.data as { id: string; token: string };
    return { error: ins.error.message };
  }
  return ins.data as { id: string; token: string };
}

export function shareOrigin(req: Request): string {
  const env = process.env.PUBLIC_APP_URL?.replace(/\/+$/, "");
  if (env) return env;
  return req.headers.get("origin") || new URL(req.url).origin;
}

/* ─── Sanitising what the public page receives ─────────────────────────── */
const SECRET_KEYS = new Set(["cost", "costState", "commission", "unitCost", "costPrice", "buyingPrice", "purchasePrice", "margin", "profit"]);
const ROW_DROP = new Set(["organization_id", "created_by", "updated_by", "deleted_at", "deleted_by", "internal_notes", "pinned_at", "assigned_to", "sales_agent_id", "role_scope", "linked_lead_id", "contact_id", "customer_id"]);

function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (SECRET_KEYS.has(k)) continue;
      out[k] = scrub(val);
    }
    return out;
  }
  return v;
}
export function publicDocRow(row: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (ROW_DROP.has(k)) continue;
    out[k] = scrub(v);
  }
  return out;
}
/** Only the org-settings columns the printouts use (WHITELIST — never secrets like api_key). */
const PRINT_SETTING_COLUMNS = [
  "store_name", "alternate_name", "logo", "phone", "mobile", "fax", "email", "company_email", "website",
  "address", "city", "state", "country", "postal_code", "registration_number", "hsn_code",
  "invoice_terms", "invoice_footer", "invoice_slogan", "invoice_warranty_text", "ticket_terms", "ticket_footer",
  "ticket_warranty_text", "print_footer", "print_slogan", "terms_and_conditions", "warranty_text", "refund_policy",
  "custom_print_templates", "time_format", "timezone", "decimal_format", "price_format", "default_currency",
  "status_colors", "invoice_status_colors", "ticket_status_config", "warranty_status_config",
];
export function publicSettingsRow(row: Record<string, any> | null): Record<string, unknown> {
  if (!row) return {};
  const out: Record<string, unknown> = {};
  for (const k of PRINT_SETTING_COLUMNS) if (k in row) out[k] = row[k];
  return out;
}
