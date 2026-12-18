/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Access areas for the Roles & Permissions editor.
   Groups the existing pieces the way a shop owner thinks:
     AREA  → the workspace it opens (if any)
           → its PAGES (menu sections — show / hide)
           → its MODULES (what they can do: No access · View · Edit · Full control)
   Pure presentation over PERMISSION_MODULES + FEATURE_REGISTRY — no new keys.
   Any module / page not listed here falls into "Other" so nothing is ever lost.
   ────────────────────────────────────────────────────────────────────────── */
import { PERMISSION_MODULES, type ModuleDef } from "@/lib/permission-levels";
import { FEATURE_REGISTRY, type FeatureEntry } from "@/lib/feature-visibility";
import type { WorkspaceId } from "@/lib/permissions";

export interface AccessArea {
  id: string;
  label: string;
  blurb: string;
  /** The workspace this area switches on/off ("Can open"). */
  workspace?: WorkspaceId;
  modules: ModuleDef[];
  pages: FeatureEntry[];
}

const AREA_DEFS: { id: string; label: string; blurb: string; workspace?: WorkspaceId; modules: string[]; pages: string[] }[] = [
  {
    id: "shop", label: "Shop", workspace: "shop",
    blurb: "Tickets, invoices, walk-ins, customers and the store's daily work.",
    modules: ["dashboard", "tickets", "invoices", "walkin", "push_to_ticket", "customers", "loyalty", "catalog"],
    pages: ["dashboard", "tickets", "invoice", "walk_in", "assigned", "price_list", "shop_notes", "contacts", "shop_technicians"],
  },
  {
    id: "leads", label: "Leads & Sales", workspace: "leads",
    blurb: "Leads, follow-ups, deals, quotations and sales performance.",
    modules: ["leads", "lead_shared_access", "sales_agent", "lead_reassignment", "deals"],
    pages: [
      "lead_management", "leads_list", "leads_kanban", "leads_contacts", "leads_companies", "leads_price_list",
      "leads_deals", "leads_quotations", "leads_sales_book", "leads_performance", "leads_intelligence", "leads_productivity",
      "leads_inbox", "leads_tasks", "leads_meetings", "leads_activities", "leads_calls", "leads_email", "leads_whatsapp",
      "leads_smart_lists", "leads_map_view", "leads_unattributed", "leads_campaigns", "leads_reports",
    ],
  },
  {
    id: "field", label: "Field", workspace: "operations",
    blurb: "Pickup & drop trips, field engineers and field reports.",
    modules: ["field"],
    pages: ["operations", "field", "field_insights", "field_activity", "operations_reports"],
  },
  {
    id: "inventory", label: "Inventory & Purchasing",
    blurb: "Stock, items, vendors, purchase orders, returns and stock counts.",
    modules: ["inventory", "vendor_returns", "loss_damage", "stock_audit"],
    pages: ["inventory", "stock", "operations_vendors", "operations_purchase_orders", "operations_transfers", "operations_products"],
  },
  {
    id: "money", label: "Money & Staff",
    blurb: "Payments, expenses, ledger, banking, payroll and attendance.",
    modules: ["accounts", "employees", "work_session"],
    pages: [
      "admin_hub", "shop_payments", "expenses", "accounts_ledger", "accounts_payables", "accounts_receivables",
      "accounts_banking", "accounts_management", "employees_directory", "employees_payroll", "employees_salary_advances",
    ],
  },
  {
    id: "admin", label: "Reports & Admin",
    blurb: "Reports, settings, stores, users and roles.",
    modules: ["reports", "stores", "employees_admin", "settings", "trash", "account"],
    pages: ["reports", "activity", "settings", "settings_roles_permissions"],
  },
];

export const ACCESS_AREAS: AccessArea[] = (() => {
  const modById = new Map(PERMISSION_MODULES.map((m) => [m.id, m]));
  const pageById = new Map(FEATURE_REGISTRY.map((f) => [f.id, f]));
  const usedM = new Set<string>(), usedP = new Set<string>();
  const areas: AccessArea[] = AREA_DEFS.map((a) => ({
    id: a.id, label: a.label, blurb: a.blurb, workspace: a.workspace,
    modules: a.modules.map((id) => { usedM.add(id); return modById.get(id); }).filter(Boolean) as ModuleDef[],
    pages: a.pages.map((id) => { usedP.add(id); return pageById.get(id); }).filter(Boolean) as FeatureEntry[],
  }));
  const restM = PERMISSION_MODULES.filter((m) => !usedM.has(m.id));
  const restP = FEATURE_REGISTRY.filter((f) => !usedP.has(f.id));
  if (restM.length || restP.length) {
    areas.push({ id: "other", label: "Other", blurb: "Everything else.", modules: restM, pages: restP });
  }
  return areas;
})();
