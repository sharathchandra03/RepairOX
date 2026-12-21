/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — how the permission switches depend on each other (pure logic).
   Used by the Access editor so that:
     • an option whose prerequisite is OFF is greyed out and can't be turned on
       ("Create Walk-In" needs "View Walk-Ins"),
     • turning a prerequisite OFF turns its dependents OFF too (no half-states),
     • switches that do nothing in the app are not offered,
     • duplicate switches (same effect) are shown once,
     • "shortcut" keys that silently re-grant many actions are made visible.
   ────────────────────────────────────────────────────────────────────────── */
import type { PermissionKey } from "@/lib/permissions";
import { PERMISSION_MODULES, allModuleKeys, type ModuleDef } from "@/lib/permission-levels";
import { CAP } from "@/lib/capabilities";

/** The ONE "can open it at all" key (any-of) of each module. Every other option in the module needs it. */
export const MODULE_GATE: Record<string, PermissionKey[]> = {
  dashboard: ["view_dashboard"],
  tickets: ["view_ticket"],
  invoices: ["view_invoice"],
  walkin: ["walkin_view"],
  leads: ["leads_view"],
  lead_shared_access: ["leads_search"],
  lead_reassignment: ["leads_view"],
  deals: ["deals_view"],
  field: ["view_field_jobs"],
  inventory: ["view_inventory"],
  vendor_returns: ["view_inventory"],
  loss_damage: ["loss_damage_view"],
  stock_audit: ["stock_audit_view"],
  catalog: ["view_device_catalog"],
  customers: ["view_customers"],
  loyalty: ["view_loyalty"],
  employees: ["view_employees"],
  accounts: ["view_expenses", "view_ledger", "payables_view", "view_financial_reports"],
  // Each report view is its own standalone "can open" key.
  reports: ["view_reports", "view_ticket_reports", "view_sales_reports", "view_inventory_reports", "view_audit_logs", "view_profit_margin", "view_profitability", "view_revenue_totals"],
  stores: ["stores_list_view"],
  employees_admin: ["view_users"],
  settings: ["view_settings"],
  work_session: ["work_sessions_view_own"],
  trash: ["settings_trash_view"],
};

/** Specific "needs" beyond the module gate (all of these must be ON). */
export const NEEDS: Partial<Record<PermissionKey, PermissionKey[]>> = {
  // Walk-In
  walkin_bulk_delete: ["walkin_delete"],
  walkin_followup_reschedule: ["walkin_followup_create"],
  walkin_followup_complete: ["walkin_followup_create"],
  walkin_followup_cancel: ["walkin_followup_create"],
  walkin_final_status_change: ["walkin_edit"],
  walkin_convert_to_ticket: ["create_ticket"],
  // Tickets
  assign_technicians: ["assign_technician"],
  remove_parts: ["add_parts"],
  push_to_invoice: ["create_invoice"],
  convert_from_ticket: ["create_invoice"],
  complete_warranty: ["create_warranty"],
  // Invoices
  create_partial_invoice: ["create_invoice"],
  duplicate_invoice: ["create_invoice"],
  discount_over_limit: ["apply_invoice_discount"],
  edit_price_after_creation: ["edit_invoice"],
  refunds_process: ["refunds_initiate"],
  refunds_approve: ["refunds_process"],
  manage_refunds: ["refunds_initiate"],
  // Leads
  leads_reassign: ["leads_assign"],
  leads_pending_access: ["leads_assign_intake"],
  quotations_send: ["quotations_create"],
  quotations_convert_to_invoice: ["quotations_create", "create_invoice"],
  deals_edit: ["deals_create"],
  leads_push_to_ticket: ["create_ticket"],
  field_push_to_ticket: ["create_ticket"],
  // Inventory
  inventory_edit_cost: ["inventory_view_cost"],
  returns_restock: ["returns_accept"],
  // Stock audit
  stock_audit_approve: ["stock_audit_review"],
  stock_audit_approve_high: ["stock_audit_approve"],
  stock_audit_cancel: ["stock_audit_create"],
  stock_audit_see_system_qty: ["stock_audit_count"],
  // Customers / People / Money
  merge_customer: ["edit_customer"],
  payables_pay: ["payables_view"],
  payables_void: ["payables_pay"],
  // Stores
  stores_view_all: ["multi_store_access"],
  stores_multi_select: ["multi_store_access"],
  owner_performance_view: ["owner_dashboard_view"],
  owner_consolidated_reports_view: ["owner_dashboard_view"],
  owner_export: ["owner_dashboard_view"],
  // Admin
  roles_delete: ["manage_roles"],
  roles_preview: ["manage_roles"],
};

/** Switches that do the same thing: shown once, toggled together. First = the one shown. */
export const ALIASES: PermissionKey[][] = [
  ["change_ticket_status", "update_repair_status"],
  ["add_user", "create_users"],
  ["manage_roles", "manage_permissions"],
];

/** Coarse "shortcut" keys: one key that silently allows a whole group of actions. */
export const SHORTCUT_KEYS = new Set<PermissionKey>([
  "manage_repair_jobs", "manage_invoices", "manage_payments", "manage_warranties", "manage_customers",
  "manage_inventory", "manage_purchases", "manage_vendors", "manage_sales", "manage_reports", "manage_settings",
  "manage_users", "manage_categories", "manage_brands", "manage_models", "manage_price_list", "manage_field_jobs",
]);

/** "Whose records can they see" keys (scope, not an action). */
export const SCOPE_KEYS = new Set<PermissionKey>([
  "tickets_view_all", "invoices_view_all", "leads_view_all", "leads_view_team", "customers_view_all",
  "field_view_all", "deals_view_all", "quotations_view_all", "leads_performance_view_all",
  "work_sessions_view_team", "work_sessions_view_all",
]);

/** Switches that are in the catalogue but enforce NOTHING anywhere in the app/database today.
 *  Not offered, so nobody believes they protect something. (A test fails if one gets wired up.) */
export const DEAD_KEYS = new Set<PermissionKey>([
  "reorder_widgets", "ticket_device_status_change", "edit_internal_notes", "void_payment", "reconcile_payment",
  "walkin_followup_notifications", "leads_options_manage", "leads_smart_lists_manage", "leads_campaigns_manage",
  "inventory_item_duplicate", "inventory_print_labels", "inventory_bulk_update", "inventory_reject",
  "purchases_approve", "purchases_receive", "inventory_transfer_receive", "edit_brand", "create_model", "edit_model",
  "import_csv", "delete_category", "delete_brand", "delete_model", "catalog_reset", "view_login_activity",
  "delete_employee", "process_payroll", "export_payroll", "manage_advance_salary", "reopen_day",
  "reports_builder_use", "reports_comparison_use", "reports_saved_manage", "reports_print", "reports_scheduled_manage",
  "audit_export", "stores_environment_set", "stores_prefixes_manage", "stores_settings_manage",
  "stores_roles_assign_per_store", "reset_passwords", "deactivate_accounts", "settings_qc_configure",
  "settings_workflow_configure", "settings_walkin_fields_configure", "settings_customer_edit",
  "settings_device_categories_manage", "settings_device_colours_manage",
]);

/* ── derived tables ───────────────────────────────────────────────────── */
/** Standalone switches that work without their module's main "view" key. */
const STANDALONE = new Set<PermissionKey>(["upload_files", "notifications_view", "notifications_mark_read", "view_activity_log", "print_documents"]);
const GATE_KEYS = new Set<PermissionKey>([...Object.values(MODULE_GATE).flat(), ...STANDALONE]);
const MODULES_OF = new Map<PermissionKey, ModuleDef[]>();
for (const m of PERMISSION_MODULES) for (const k of allModuleKeys(m)) MODULES_OF.set(k, [...(MODULES_OF.get(k) ?? []), m]);
export const modulesOfKey = (k: PermissionKey): ModuleDef[] => MODULES_OF.get(k) ?? [];

const ALIAS_OF = new Map<PermissionKey, PermissionKey[]>();
for (const g of ALIASES) for (const k of g) ALIAS_OF.set(k, g);
export const aliasGroup = (k: PermissionKey): PermissionKey[] => ALIAS_OF.get(k) ?? [k];
/** Hidden because another switch is shown for the same thing. */
export const isAliasHidden = (k: PermissionKey): boolean => { const g = ALIAS_OF.get(k); return !!g && g[0] !== k; };

/** Shown in the editor? (not dead, not an alias duplicate) */
export const isOffered = (k: PermissionKey): boolean => !DEAD_KEYS.has(k) && !isAliasHidden(k);

/** What a key still needs that is currently OFF (empty = free to turn on). */
export function missingFor(k: PermissionKey, on: Set<PermissionKey>): PermissionKey[] {
  const miss: PermissionKey[] = [];
  const has = (x: PermissionKey) => aliasGroup(x).some((a) => on.has(a));
  if (!GATE_KEYS.has(k)) {
    const mods = modulesOfKey(k).filter((m) => MODULE_GATE[m.id]);
    if (mods.length > 0 && !mods.some((m) => MODULE_GATE[m.id].some(has))) miss.push(MODULE_GATE[mods[0].id][0]);
  }
  for (const n of NEEDS[k] ?? []) if (!has(n)) miss.push(n);
  return miss;
}

/** Turn off everything whose prerequisite is off. Returns the keys that were removed. */
export function cascade(keys: Set<PermissionKey>, protect?: Set<PermissionKey>): PermissionKey[] {
  const removed: PermissionKey[] = [];
  for (let i = 0; i < 12; i++) {
    let changed = false;
    for (const k of [...keys]) {
      if (protect?.has(k)) continue;
      if (missingFor(k, keys).length > 0) { keys.delete(k); removed.push(k); changed = true; }
    }
    if (!changed) break;
  }
  return removed;
}

/** Turning a key on/off also moves its duplicates. */
export function setWithAliases(keys: Set<PermissionKey>, k: PermissionKey, on: boolean): void {
  for (const a of aliasGroup(k)) { if (on) keys.add(a); else keys.delete(a); }
}

/* ── shortcut coverage: which shortcut keys silently allow which actions ── */
let COVER: Map<PermissionKey, PermissionKey[]> | null = null;
export function shortcutsCovering(k: PermissionKey): PermissionKey[] {
  if (!COVER) {
    COVER = new Map();
    const walk = (o: unknown) => {
      if (Array.isArray(o)) {
        const arr = o as PermissionKey[];
        const sc = arr.filter((x) => SHORTCUT_KEYS.has(x));
        if (sc.length) for (const x of arr) if (!SHORTCUT_KEYS.has(x)) COVER!.set(x, [...new Set([...(COVER!.get(x) ?? []), ...sc])]);
      } else if (o && typeof o === "object") Object.values(o as object).forEach(walk);
    };
    walk(CAP);
  }
  return COVER.get(k) ?? [];
}
/** Every offered key a shortcut covers (used to turn a shortcut off WITHOUT losing the rest). */
export function keysCoveredBy(shortcut: PermissionKey): PermissionKey[] {
  shortcutsCovering("view_ticket"); // build
  return [...COVER!.entries()].filter(([, s]) => s.includes(shortcut)).map(([k]) => k).filter((k) => isOffered(k));
}
