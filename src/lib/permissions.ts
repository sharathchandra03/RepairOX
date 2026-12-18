/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Role & Permission model
   Single source of truth for workspaces, permission capabilities and roles.
   This is UI-side and permission-ready: swap `CURRENT_USER` for a real
   session payload from the backend (profile, org, branch, role, allowed
   workspaces/pages/actions) without touching any consuming component.
   ────────────────────────────────────────────────────────────────────────── */

/* ── Workspaces ──────────────────────────────────────────────────────────
   RepairOX is organised into exactly 3 top-level workspaces. A business may
   use one, two or all three — the shell adapts based on what the signed-in
   user's role is allowed to access. */
export type WorkspaceId = "leads" | "shop" | "operations";

export interface WorkspaceDef {
  id: WorkspaceId;
  label: string;
  /** Compact label for tight 3-across UI (sidebar pill switcher) — falls back to `label` */
  navLabel?: string;
  short: string;
  tagline: string;
  /** Tailwind text/bg classes used for badges & topbar chip — kept within the existing palette */
  color: string;
  bg: string;
  /** First page to land on when this workspace is opened */
  homeHref: string;
}

export const WORKSPACES: WorkspaceDef[] = [
  {
    id: "shop",
    label: "Shop Management",
    navLabel: "Shop",
    tagline: "Tickets, billing and customers — end to end",
    short: "SH",
    color: "text-[#4361EE]",
    bg: "bg-[#EEF1FD]",
    homeHref: "/dashboard",
  },
  {
    id: "leads",
    label: "Lead Management",
    navLabel: "Leads",
    tagline: "Capture, score and convert every enquiry",
    short: "LM",
    color: "text-violet-700",
    bg: "bg-violet-50",
    homeHref: "/lead-management",
  },
  {
    id: "operations",
    label: "Field Management",
    navLabel: "Field",
    tagline: "Technicians, field visits and route planning",
    short: "FM",
    color: "text-emerald-700",
    bg: "bg-emerald-50",
    homeHref: "/operations",
  },
];

export const WORKSPACE_MAP: Record<WorkspaceId, WorkspaceDef> = Object.fromEntries(
  WORKSPACES.map((w) => [w.id, w])
) as Record<WorkspaceId, WorkspaceDef>;

/* ── Permission capabilities ─────────────────────────────────────────────
   The full catalogue of capabilities the Super Admin / Master Shop Owner
   can grant per role. Grouped for a scannable permission matrix UI.
   Expanded for enterprise-grade access control across all RepairOX modules. */
export type PermissionKey =
  /* Access Levels */
  | "full_access"
  | "view_only"
  | "create"
  | "edit"
  | "delete"
  | "approve"
  | "assign"
  /* Account / Auth */
  | "view_users"
  | "create_users"
  | "edit_users"
  | "delete_users"
  | "manage_users"
  | "manage_roles"
  /* Add User — the capability to create/add employees & assign an existing role
     + authorized store(s). DELIBERATELY SEPARATE from manage_roles: a role may
     grant `add_user` (create staff) WITHOUT `manage_roles` (redesign the
     permission system). OFF by default for every role except the owner roles. */
  | "add_user"
  /* Delete Role — the capability to permanently delete a role (and reassign its
     members). DELIBERATELY SEPARATE from manage_roles so an admin can grant the
     ability to CREATE/EDIT roles without granting the destructive DELETE. Owners
     hold it via full_access; manage_roles is the coarse fallback so existing
     permission-administrators keep the ability. OFF by default otherwise. */
  | "roles_delete"
  | "assign_roles"
  | "reset_passwords"
  | "deactivate_accounts"
  | "view_login_activity"
  | "manage_branches"
  /* Dashboard */
  | "view_dashboard"
  | "view_kpi_cards"
  | "reorder_widgets"
  | "view_charts"
  | "view_activity_log"
  | "export_dashboard"
  | "edit_dashboard_targets"
  /* Tickets */
  | "create_ticket"
  | "edit_ticket"
  | "delete_ticket"
  | "view_ticket"
  | "assign_technician"
  | "change_ticket_status"
  | "add_parts"
  | "remove_parts"
  | "view_qc"
  | "perform_qc"
  | "view_internal_notes"
  | "view_customer_details"
  | "view_device_details"
  | "push_to_invoice"
  | "manage_repair_jobs"
  | "update_repair_status"
  | "assign_technicians"
  /* Warranty (record type inside the Ticket architecture) */
  | "view_warranty"
  | "create_warranty"
  | "edit_warranty"
  | "complete_warranty"
  | "convert_warranty_to_ticket"
  /* Invoices */
  | "create_invoice"
  | "edit_invoice"
  | "delete_invoice"
  | "view_invoice"
  | "print_invoice"
  | "update_payment"
  | "mark_overdue"
  | "share_invoice"
  | "convert_from_ticket"
  | "view_payment_history"
  | "manage_invoices"
  | "manage_payments"
  | "manage_refunds"
  | "manage_warranties"
  /* Refunds (granular; coarse fallback manage_refunds). Segregation of duties:
     initiate ≠ process ≠ approve. */
  | "refunds_view"
  | "refunds_initiate"
  | "refunds_process"
  | "refunds_approve"
  /* Inventory */
  | "view_inventory"
  | "create_item"
  | "edit_item"
  | "delete_item"
  | "adjust_stock"
  | "stock_movement"
  | "approve_inventory"
  /* Customer returns (physical item return receipt + disposition-gated restock) */
  | "returns_accept"
  | "returns_restock"
  | "manage_barcode"
  | "manage_categories"
  | "manage_brands"
  | "manage_models"
  | "manage_price_list"
  | "manage_inventory"
  | "manage_purchases"
  | "manage_vendors"
  | "transfer_inventory"
  /* Loss & Damage (inventory incidents). Granular ONLY (no coarse fallback) so each step can be
     switched off per role; seeded onto existing inventory roles by migration 0126. */
  /* Purchase Returns (vendor returns v2). Coarse purchasing keys remain fallbacks in CAP.vendorReturn; migration 0138. */
  /* Supplier payables (Accounts & Finance). Coarse manage_purchases / manage_payments remain fallbacks in CAP.payables; migration 0139. */
  | "payables_view"
  | "payables_record"
  | "payables_pay"
  | "payables_void"
  | "vendor_returns_create"
  | "vendor_returns_approve"
  | "vendor_returns_dispatch"
  | "vendor_returns_settle"
  | "vendor_returns_cancel"
  | "loss_damage_view"
  | "loss_damage_reports"
  | "loss_damage_report"
  | "loss_damage_export"
  | "loss_damage_verify"
  | "loss_damage_approve"
  | "loss_damage_reject"
  | "stock_audit_view"
  | "stock_audit_reports"
  | "stock_audit_create"
  | "stock_audit_count"
  | "stock_audit_see_system_qty"
  | "stock_audit_export"
  | "stock_audit_review"
  | "stock_audit_approve"
  | "stock_audit_approve_high"
  | "stock_audit_cancel"
  /* Customers */
  | "view_customers"
  | "create_customer"
  | "edit_customer"
  | "delete_customer"
  | "view_customer_history"
  | "merge_customer"
  | "export_customers"
  | "manage_customers"
  | "manage_customer_groups"
  | "assign_customer_groups"
  /* Loyalty */
  | "view_loyalty"
  | "manage_loyalty"
  | "loyalty_view_points"
  | "loyalty_award_points"
  | "loyalty_redeem_points"
  | "loyalty_tier_change"
  /* Expenses / Accounts */
  | "view_expenses"
  | "create_expense"
  | "edit_expense"
  | "delete_expense"
  | "post_to_ledger"
  | "view_ledger"
  | "manual_ledger_entry"
  | "close_day"
  | "reopen_day"
  | "bank_transfer"
  | "cash_settlement"
  | "view_transaction_details"
  | "view_financial_reports"
  /* Payroll / HR */
  | "view_employees"
  | "create_employee"
  | "edit_employee"
  | "delete_employee"
  | "assign_salary"
  | "process_payroll"
  | "view_payouts"
  | "manage_advance_salary"
  | "manage_attendance"
  | "manage_permissions"
  /* Sales / POS */
  | "manage_sales"
  | "use_pos"
  | "send_communications"
  /* Price List / Device Catalog */
  | "view_device_catalog"
  | "create_category"
  | "edit_category"
  | "delete_category"
  | "create_brand"
  | "edit_brand"
  | "delete_brand"
  | "create_model"
  | "edit_model"
  | "delete_model"
  | "upload_images"
  | "import_csv"
  | "export_csv"
  | "edit_parts_pricing"
  /* Settings */
  | "view_settings"
  | "edit_org_profile"
  | "edit_store_details"
  | "edit_invoice_settings"
  | "edit_ticket_settings"
  | "edit_numbering"
  | "edit_printing_settings"
  | "manage_integrations"
  | "manage_notifications"
  | "manage_settings"
  | "manage_subscription"
  /* Reports */
  | "view_reports"
  | "export_reports"
  | "view_inventory_reports"
  | "view_sales_reports"
  | "view_ticket_reports"
  | "view_audit_logs"
  | "manage_reports"
  | "import_data"
  /* Documents & Communication */
  | "print_documents"
  | "upload_files"
  /* System */
  | "access_api"
  | "backup_restore"
  | "system_administrator"
  /* Field Management (Pickup & Drop logistics) */
  | "view_field_jobs"
  | "manage_field_jobs"
  | "route_leads"
  | "receive_store_handoff"
  | "assign_field_manager"
  | "assign_ninja"
  | "update_pickup"
  | "update_drop"
  | "view_field_reports"
  /* ── EXPANDED CAPABILITY REGISTRY (v2) ──────────────────────────────────
     Additive keys. Existing keys above are retained and remain valid; the new
     keys give finer-grained, per-action control and make owner/multi-store
     capabilities individually selectable. See docs/authorization-capabilities-final.md. */
  /* Owner Dashboard & Organization */
  | "owner_dashboard_view"
  | "owner_performance_view"
  | "owner_consolidated_reports_view"
  | "owner_export"
  /* Multi-store / store context */
  | "multi_store_access"
  | "stores_list_view"
  | "stores_switch"
  | "stores_view_all"
  | "stores_multi_select"
  | "stores_reports_view"
  | "stores_create"
  | "stores_edit"
  | "stores_deactivate"
  | "stores_delete"
  | "stores_environment_set"
  | "stores_prefixes_manage"
  | "stores_settings_manage"
  | "stores_credentials_manage"
  | "stores_users_view"
  | "stores_users_assign"
  | "stores_users_remove"
  | "stores_roles_assign"
  | "stores_roles_assign_per_store"
  /* Tickets — finer actions */
  | "ticket_device_status_change"
  | "change_ticket_priority"
  | "edit_internal_notes"
  | "pin_ticket"
  | "ticket_send_comms"
  | "transfer_ticket"
  | "print_ticket"
  /* Invoices — finer actions */
  | "create_partial_invoice"
  | "cancel_invoice"
  | "change_invoice_status"
  | "apply_invoice_discount"
  | "export_invoices"
  | "duplicate_invoice"
  /* Payments */
  | "void_payment"
  | "reconcile_payment"
  /* Walk-In (module had zero keys) */
  | "walkin_view"
  | "walkin_create"
  | "walkin_edit"
  | "walkin_delete"
  | "walkin_bulk_delete"
  | "walkin_convert_to_ticket"
  | "walkin_pin"
  | "walkin_import"
  | "walkin_export"
  | "walkin_final_status_change"
  | "walkin_followup_create"
  | "walkin_followup_reschedule"
  | "walkin_followup_complete"
  | "walkin_followup_cancel"
  | "walkin_followup_notifications"
  | "walkin_reports_view"
  /* Leads — granular */
  | "leads_view"
  | "leads_create"
  | "leads_edit"
  | "leads_delete"
  | "leads_assign"
  | "leads_reassign"
  /* Lead Reassignment: change an existing owner AND hand a follow-up to another agent.
     Managers/owners hold it by default; Sales Agents do not (they see the controls locked). */
  | "leads_reassign_access"
  | "leads_view_team"
  | "leads_followup"
  | "leads_stage_change"
  | "leads_priority_change"
  | "leads_pin"
  | "leads_convert"
  | "leads_import"
  | "leads_export"
  | "leads_options_manage"
  | "leads_smart_lists_manage"
  | "leads_map_view"
  | "leads_inbox_view"
  | "leads_campaigns_manage"
  /* Sales Agent identity + performance (Lead Management Phase 1).
     `leads_sales_agent` marks a ROLE as an eligible lead owner: only active
     users whose role holds this exact key appear in the Lead Agent / Follow-up
     Agent pickers and may be set as a lead's owner (enforced in the DB by
     lead_agent_eligible()). It is NOT implied by full_access or '*' — an owner
     is not a Sales Agent merely because they can do everything. */
  | "leads_sales_agent"
  | "leads_performance_view_own"
  | "leads_performance_view_all"
  /* Lead Management configuration — org-level Lead Store Mode (Single/Multi)
     + Default Lead Store. Distinct from the coarse manage_settings. */
  | "leads_store_mode_manage"
  /* Lead Assignment workspace — manual intake + the future Pending queue.
     Distinct from leads_assign (re-owning existing leads) and from any
     lead-visibility key: neither grants all-lead / cross-store scope. */
  | "leads_assign_intake"
  | "leads_pending_access"
  /* Lead Intelligence Search + shared READ-ONLY reference (migration 0088).
     Search, cross-agent read, customer history, edit and store scope are all
     separate concepts. None of these grants edit, performance-all or
     org-wide lead visibility. */
  | "leads_search"
  | "leads_shared_reference"
  | "leads_customer_history"
  /* Lead conversation: message the people on the lead (Field Manager / Ninja). */
  | "leads_message"
  /* Push to Ticket: send a lead / field job straight to a repair Ticket (store
     manager "view + push" capability). Does NOT grant edit, assign or delete. */
  | "leads_push_to_ticket"
  | "field_push_to_ticket"
  /* Deals & quotations */
  | "deals_view"
  | "deals_create"
  | "deals_edit"
  | "deals_delete"
  /* Deal / discount-approval workflow (attached to a Lead).
     create/edit (above) = submit & revise an approval request;
     the keys below are the APPROVAL-side authority (separate from submitting). */
  | "deals_comment"
  | "deals_approve"
  | "deals_reject"
  | "deals_request_changes"
  | "deals_view_all"
  | "deals_settings"
  | "quotations_view"
  | "quotations_view_all"
  | "quotations_create"
  | "quotations_send"
  | "quotations_delete"
  | "quotations_convert_to_invoice"
  /* Companies & contacts */
  | "companies_view"
  | "companies_create"
  | "companies_edit"
  | "companies_delete"
  | "contacts_view"
  | "contacts_create"
  | "contacts_manage"
  /* Communications — granular */
  | "comms_call_log"
  | "comms_email_send"
  | "comms_whatsapp_send"
  | "comms_tasks_manage"
  | "comms_meetings_manage"
  | "comms_activities_view"
  /* Field — leg granularity */
  | "field_pickup_status_change"
  | "field_drop_status_change"
  /* Inventory — finer actions */
  | "inventory_item_duplicate"
  | "inventory_reject"
  | "inventory_print_labels"
  | "inventory_bulk_update"
  /* Purchasing */
  | "purchases_approve"
  | "purchases_receive"
  | "inventory_transfer_receive"
  /* Catalog */
  | "catalog_reset"
  /* Reports — finer */
  | "reports_print"
  | "reports_builder_use"
  | "reports_comparison_use"
  | "reports_saved_manage"
  | "reports_scheduled_manage"
  /* Settings — split per section */
  | "settings_qc_configure"
  | "settings_workflow_configure"
  | "settings_walkin_fields_configure"
  | "settings_inventory_edit"
  | "settings_customer_edit"
  | "settings_financial_edit"
  | "settings_device_categories_manage"
  | "settings_device_colours_manage"
  | "settings_barcode_edit"
  | "settings_feature_visibility_manage"
  | "settings_system_manage"
  | "settings_dashboard_configure"
  /* Account security (self-service, now selectable) */
  | "account_sessions_manage"
  | "account_pin_manage"
  | "account_password_change"
  /* Notifications & audit */
  | "notifications_view"
  | "notifications_mark_read"
  | "audit_export"
  /* Payroll */
  | "export_payroll"
  /* ── GAP-AUDIT ADDITIONS (v3) ─────────────────────────────────────────────
     Granular controllables surfaced by the permission gap audit. Each is an
     independent toggle so access can be tuned person-to-person. All OFF by
     default (owners receive the sensitive ones via migration 0038). */
  /* Sensitive data visibility */
  | "inventory_view_cost"          // see buying / purchase / wholesale cost
  | "inventory_edit_cost"          // edit buying / cost price
  | "view_profit_margin"           // see profit & margin figures anywhere
  | "view_profitability"           // see CP/labour/profit/net-margin figures (money-sensitive opt-in)
  | "view_revenue_totals"          // see revenue totals / KPI money figures
  /* Record scope (own vs all) */
  | "tickets_view_all"             // see all tickets, not only own/assigned
  | "invoices_view_all"
  | "leads_view_all"
  | "field_view_all"
  | "field_live_location_view"
  | "field_pay_view"                // see every Field Engineer's salary + incentive
  | "field_pay_manage"              // change salary, incentive plans, device lists, monthly inputs
  | "customers_view_all"
  /* Locked / date integrity */
  | "edit_locked_records"          // edit finalized/closed records
  | "backdate_records"             // set/change record dates (backdate)
  /* Pricing controls */
  | "discount_over_limit"          // apply discount beyond the configured cap
  | "edit_price_after_creation"    // override price after a record is created
  /* Data operations */
  | "archive_records"              // soft-delete / archive (distinct from delete)
  | "manage_saved_filters"         // create/manage saved filters & views
  | "import_customers"
  | "import_inventory"
  /* Settings — finer sections */
  | "settings_invoice_tax_edit"
  | "settings_payment_modes_manage"
  | "settings_ticket_assignees_manage"
  | "manage_webhooks"
  /* Roles admin */
  | "roles_preview"                // preview / impersonate a role
  /* Work Session & Productivity (Attendance) */
  | "work_sessions_view_own"       // see & operate the signed-in user's own work sessions / My Productivity
  | "work_sessions_view_team"      // owner/manager — see work records for agents in the caller's store scope
  | "work_sessions_view_all"       // owner — see every eligible Sales Agent's records + run the owner report/export
  | "work_sessions_correct"        // review & correct a completed/interrupted session (append-only)
  /* Trash Bin (Settings) — OFF by default for every role except owners (full_access) */
  | "settings_trash_view"          // open Settings → Trash Bin and see deleted tickets/invoices/walk-ins/leads
  | "settings_trash_restore";      // restore a deleted record from the Trash Bin

export interface PermissionDef {
  key: PermissionKey;
  label: string;
}

export interface PermissionGroup {
  id: string;
  label: string;
  description: string;
  permissions: PermissionDef[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: "access",
    label: "Access Levels",
    description: "Baseline capability level applied across allowed workspaces",
    permissions: [
      { key: "full_access", label: "Full Access" },
      { key: "view_only", label: "View Only" },
      { key: "create", label: "Create" },
      { key: "edit", label: "Edit" },
      { key: "delete", label: "Delete" },
      { key: "approve", label: "Approve" },
      { key: "assign", label: "Assign" },
    ],
  },
  {
    id: "admin",
    label: "Account & Auth",
    description: "User accounts, role assignment and authentication controls",
    permissions: [
      { key: "view_users", label: "View Users" },
      { key: "create_users", label: "Create Users" },
      { key: "edit_users", label: "Edit Users" },
      { key: "delete_users", label: "Delete Users" },
      { key: "manage_users", label: "Manage Users" },
      { key: "manage_roles", label: "Manage Roles & Permissions" },
      { key: "roles_delete", label: "Delete Role" },
      { key: "add_user", label: "Add User (create staff & assign role/store)" },
      { key: "assign_roles", label: "Assign Roles" },
      { key: "reset_passwords", label: "Reset Passwords" },
      { key: "deactivate_accounts", label: "Deactivate Accounts" },
      { key: "view_login_activity", label: "View Login Activity" },
      { key: "manage_branches", label: "Manage Branches" },
    ],
  },
  {
    id: "dashboard",
    label: "Dashboard",
    description: "Dashboard visibility, widgets and data export",
    permissions: [
      { key: "view_dashboard", label: "View Dashboard" },
      { key: "view_kpi_cards", label: "View KPI Cards" },
      { key: "reorder_widgets", label: "Reorder Widgets" },
      { key: "view_charts", label: "View Charts" },
      { key: "view_activity_log", label: "View Activity Log" },
      { key: "export_dashboard", label: "Export Dashboard Data" },
      { key: "edit_dashboard_targets", label: "Edit Dashboard Targets" },
    ],
  },
  {
    id: "tickets",
    label: "Tickets & Repairs",
    description: "Repair job lifecycle — creation, assignment, QC and status tracking",
    permissions: [
      { key: "create_ticket", label: "Create Ticket" },
      { key: "edit_ticket", label: "Edit Ticket" },
      { key: "delete_ticket", label: "Delete Ticket" },
      { key: "view_ticket", label: "View Ticket" },
      { key: "assign_technician", label: "Assign Technician" },
      { key: "assign_technicians", label: "Assign Technicians (Bulk)" },
      { key: "change_ticket_status", label: "Change Status" },
      { key: "update_repair_status", label: "Update Repair Status" },
      { key: "add_parts", label: "Add Parts" },
      { key: "remove_parts", label: "Remove Parts" },
      { key: "view_qc", label: "View QC" },
      { key: "perform_qc", label: "Perform QC" },
      { key: "view_internal_notes", label: "View Internal Notes" },
      { key: "view_customer_details", label: "View Customer Details" },
      { key: "view_device_details", label: "View Device Details" },
      { key: "push_to_invoice", label: "Push to Invoice" },
      { key: "manage_repair_jobs", label: "Manage Repair Jobs" },
      { key: "view_warranty", label: "View Warranty" },
      { key: "create_warranty", label: "Create Warranty" },
      { key: "edit_warranty", label: "Edit Warranty" },
      { key: "complete_warranty", label: "Complete Warranty" },
      { key: "convert_warranty_to_ticket", label: "Convert Warranty to Ticket" },
    ],
  },
  {
    id: "invoices",
    label: "Invoices & Billing",
    description: "Invoice lifecycle, payments and financial operations",
    permissions: [
      { key: "create_invoice", label: "Create Invoice" },
      { key: "edit_invoice", label: "Edit Invoice" },
      { key: "delete_invoice", label: "Delete Invoice" },
      { key: "view_invoice", label: "View Invoice" },
      { key: "print_invoice", label: "Print Invoice" },
      { key: "update_payment", label: "Update Payment" },
      { key: "mark_overdue", label: "Mark Overdue" },
      { key: "share_invoice", label: "Share Invoice" },
      { key: "convert_from_ticket", label: "Convert from Ticket" },
      { key: "view_payment_history", label: "View Payment History" },
      { key: "manage_invoices", label: "Manage Invoices" },
      { key: "manage_payments", label: "Manage Payments" },
      { key: "manage_refunds", label: "Manage Refunds" },
      { key: "refunds_view", label: "View Refunds" },
      { key: "refunds_initiate", label: "Initiate Refund" },
      { key: "refunds_process", label: "Process / Settle Refund" },
      { key: "refunds_approve", label: "Approve / Reverse Refund" },
      { key: "manage_warranties", label: "Manage Warranties" },
    ],
  },
  {
    id: "inventory",
    label: "Inventory & Stock",
    description: "Stock management, transfers, approvals and cataloguing",
    permissions: [
      { key: "view_inventory", label: "View Inventory" },
      { key: "create_item", label: "Create Item" },
      { key: "edit_item", label: "Edit Item" },
      { key: "delete_item", label: "Delete Item" },
      { key: "adjust_stock", label: "Adjust Stock" },
      { key: "stock_movement", label: "Stock Movement" },
      { key: "approve_inventory", label: "Approve Inventory" },
      { key: "returns_accept", label: "Accept Customer Return" },
      { key: "returns_restock", label: "Restock Returned Item" },
      { key: "manage_barcode", label: "Manage Barcode" },
      { key: "manage_categories", label: "Manage Categories" },
      { key: "manage_brands", label: "Manage Brands" },
      { key: "manage_models", label: "Manage Models" },
      { key: "manage_price_list", label: "Manage Price List" },
      { key: "manage_inventory", label: "Manage Inventory" },
      { key: "manage_purchases", label: "Manage Purchases" },
      { key: "manage_vendors", label: "Manage Vendors" },
      { key: "transfer_inventory", label: "Transfer Inventory" },
    ],
  },
  {
    id: "stock_audit",
    label: "Stock Audit",
    description: "Count physical stock, review variances and approve corrections — each step is its own switch",
    permissions: [
      { key: "stock_audit_view", label: "View Stock Audits" },
      { key: "stock_audit_reports", label: "View Stock Audit Reports" },
      { key: "stock_audit_count", label: "Enter Physical Counts" },
      { key: "stock_audit_export", label: "Export Stock Audits" },
      { key: "stock_audit_create", label: "Create / Start Stock Audits" },
      { key: "stock_audit_see_system_qty", label: "See System Quantity During Blind Count" },
      { key: "stock_audit_review", label: "Review Counts / Request Recount" },
      { key: "stock_audit_approve", label: "Approve Stock Correction" },
      { key: "stock_audit_approve_high", label: "Approve High-Variance Audits" },
      { key: "stock_audit_cancel", label: "Cancel Stock Audits" },
    ],
  },
  {
    id: "payables",
    label: "Supplier Payables",
    description: "Supplier proformas, invoices and payments in Accounts & Finance",
    permissions: [
      { key: "payables_view", label: "View Payables" },
      { key: "payables_record", label: "Record Supplier Proformas, Invoices & Credit Notes" },
      { key: "payables_pay", label: "Record Supplier Payments" },
      { key: "payables_void", label: "Void Payments & Bills" },
    ],
  },
  {
    id: "vendor_returns",
    label: "Purchase Returns",
    description: "Return stock to vendors: create, approve, dispatch, vendor acknowledgement and settlement",
    permissions: [
      { key: "vendor_returns_create", label: "Create / Submit Purchase Returns" },
      { key: "vendor_returns_approve", label: "Approve / Reject Purchase Returns" },
      { key: "vendor_returns_dispatch", label: "Dispatch Returns & Record Vendor Acknowledgement" },
      { key: "vendor_returns_settle", label: "Record Settlement, Receive Items Back & Complete" },
      { key: "vendor_returns_cancel", label: "Cancel Purchase Returns" },
    ],
  },
  {
    id: "loss_damage",
    label: "Loss & Damage",
    description: "Report, verify and approve lost or damaged stock — each step is its own switch",
    permissions: [
      { key: "loss_damage_view", label: "View Loss & Damage Register" },
      { key: "loss_damage_reports", label: "View Loss & Damage Reports" },
      { key: "loss_damage_report", label: "Report Loss / Damage" },
      { key: "loss_damage_export", label: "Export Loss & Damage" },
      { key: "loss_damage_verify", label: "Verify / Investigate Incidents" },
      { key: "loss_damage_approve", label: "Approve Write-off / Quarantine" },
      { key: "loss_damage_reject", label: "Reject Incidents" },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    description: "Customer records, history and data management",
    permissions: [
      { key: "view_customers", label: "View Customers" },
      { key: "create_customer", label: "Create Customer" },
      { key: "edit_customer", label: "Edit Customer" },
      { key: "delete_customer", label: "Delete Customer" },
      { key: "view_customer_history", label: "View History" },
      { key: "merge_customer", label: "Merge Customer" },
      { key: "export_customers", label: "Export Customers" },
      { key: "manage_customers", label: "Manage Customers" },
      { key: "manage_customer_groups", label: "Manage Customer Groups" },
      { key: "assign_customer_groups", label: "Assign Customer Groups" },
    ],
  },
  {
    id: "loyalty",
    label: "Customer Loyalty",
    description: "Loyalty program, points, tiers and redemption",
    permissions: [
      { key: "view_loyalty", label: "View Loyalty Program" },
      { key: "manage_loyalty", label: "Manage Loyalty Settings" },
      { key: "loyalty_view_points", label: "View Customer Points" },
      { key: "loyalty_award_points", label: "Award/Adjust Points" },
      { key: "loyalty_redeem_points", label: "Process Redemption" },
      { key: "loyalty_tier_change", label: "Change Customer Tier" },
    ],
  },
  {
    id: "expenses",
    label: "Expenses & Accounts",
    description: "Expense tracking, ledger management and financial controls",
    permissions: [
      { key: "view_expenses", label: "View Expenses" },
      { key: "create_expense", label: "Create Expense" },
      { key: "edit_expense", label: "Edit Expense" },
      { key: "delete_expense", label: "Delete Expense" },
      { key: "post_to_ledger", label: "Post to Ledger" },
      { key: "view_ledger", label: "View Ledger" },
      { key: "manual_ledger_entry", label: "Manual Ledger Entry" },
      { key: "close_day", label: "Close Day" },
      { key: "reopen_day", label: "Reopen Day" },
      { key: "bank_transfer", label: "Bank Transfer" },
      { key: "cash_settlement", label: "Cash Settlement" },
      { key: "view_transaction_details", label: "View Transaction Details" },
      { key: "view_financial_reports", label: "View Financial Reports" },
    ],
  },
  {
    id: "payroll",
    label: "Payroll & HR",
    description: "Employee management, compensation and attendance",
    permissions: [
      { key: "view_employees", label: "View Employees" },
      { key: "create_employee", label: "Create Employee" },
      { key: "edit_employee", label: "Edit Employee" },
      { key: "delete_employee", label: "Delete Employee" },
      { key: "assign_salary", label: "Assign Salary" },
      { key: "process_payroll", label: "Process Payroll" },
      { key: "view_payouts", label: "View Payouts" },
      { key: "manage_advance_salary", label: "Manage Advance Salary" },
      { key: "manage_attendance", label: "Manage Attendance" },
      { key: "manage_permissions", label: "Manage Permissions" },
    ],
  },
  {
    id: "sales",
    label: "Sales & POS",
    description: "Point-of-sale, sales management and communications",
    permissions: [
      { key: "manage_sales", label: "Manage Sales" },
      { key: "use_pos", label: "Use POS" },
      { key: "send_communications", label: "Send SMS / Email / WhatsApp" },
    ],
  },
  {
    id: "catalog",
    label: "Price List & Device Catalog",
    description: "Device categories, brands, models and pricing",
    permissions: [
      { key: "view_device_catalog", label: "View Device Catalog" },
      { key: "create_category", label: "Create Category" },
      { key: "edit_category", label: "Edit Category" },
      { key: "delete_category", label: "Delete Category" },
      { key: "create_brand", label: "Create Brand" },
      { key: "edit_brand", label: "Edit Brand" },
      { key: "delete_brand", label: "Delete Brand" },
      { key: "create_model", label: "Create Model" },
      { key: "edit_model", label: "Edit Model" },
      { key: "delete_model", label: "Delete Model" },
      { key: "upload_images", label: "Upload Images" },
      { key: "import_csv", label: "Import CSV" },
      { key: "export_csv", label: "Export CSV" },
      { key: "edit_parts_pricing", label: "Edit Parts Pricing" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    description: "Organisation, store, invoice and system configuration",
    permissions: [
      { key: "view_settings", label: "View Settings" },
      { key: "edit_org_profile", label: "Edit Organization Profile" },
      { key: "edit_store_details", label: "Edit Store Details" },
      { key: "edit_invoice_settings", label: "Edit Invoice Settings" },
      { key: "edit_ticket_settings", label: "Edit Ticket Settings" },
      { key: "edit_numbering", label: "Edit Numbering" },
      { key: "edit_printing_settings", label: "Edit Printing Settings" },
      { key: "manage_integrations", label: "Manage Integrations" },
      { key: "manage_notifications", label: "Manage Notifications" },
      { key: "manage_settings", label: "Manage Settings" },
      { key: "manage_subscription", label: "Manage Subscription" },
    ],
  },
  {
    id: "reports",
    label: "Reports & Data",
    description: "Reports, audit logs, data import/export",
    permissions: [
      { key: "view_reports", label: "View Reports" },
      { key: "export_reports", label: "Export Reports" },
      { key: "view_inventory_reports", label: "View Inventory Reports" },
      { key: "view_sales_reports", label: "View Sales Reports" },
      { key: "view_ticket_reports", label: "View Ticket Reports" },
      { key: "view_audit_logs", label: "View Audit Logs" },
      { key: "manage_reports", label: "Manage Reports" },
      { key: "import_data", label: "Import Data" },
    ],
  },
  {
    id: "communication",
    label: "Communication & Documents",
    description: "Customer-facing outputs and document management",
    permissions: [
      { key: "print_documents", label: "Print Documents" },
      { key: "upload_files", label: "Upload Files" },
    ],
  },
  {
    id: "field",
    label: "Field Management",
    description: "Pickup & drop logistics — routing, field jobs, ninja assignment",
    permissions: [
      { key: "view_field_jobs", label: "View Field Jobs" },
      { key: "manage_field_jobs", label: "Manage Field Jobs" },
      { key: "route_leads", label: "Route Leads (Store / Field)" },
      { key: "field_push_to_ticket", label: "Push Field Job to Ticket (also needs Create Ticket)" },
      { key: "receive_store_handoff", label: "Receive Store-to-Store" },
      { key: "assign_field_manager", label: "Assign Field Manager" },
      { key: "assign_ninja", label: "Assign Ninja" },
      { key: "update_pickup", label: "Update Pickup" },
      { key: "update_drop", label: "Update Drop" },
      { key: "view_field_reports", label: "View Field Reports" },
      { key: "field_pay_view", label: "View Field Engineer Salary & Incentives" },
      { key: "field_pay_manage", label: "Manage Field Engineer Salary & Incentive Plans" },
    ],
  },
  {
    id: "system",
    label: "System & Platform",
    description: "Platform-level technical and administrative controls",
    permissions: [
      { key: "access_api", label: "Access API" },
      { key: "backup_restore", label: "Backup & Restore" },
      { key: "system_administrator", label: "System Administrator" },
    ],
  },

  /* ── EXPANDED GROUPS (v2) — additive. These surface the new fine-grained and
     owner/multi-store capabilities as their own selectable toggles. ────────── */
  {
    id: "owner",
    label: "Owner Dashboard & Organization",
    description: "Consolidated multi-store overview and organization-level views",
    permissions: [
      { key: "owner_dashboard_view", label: "View Owner Dashboard" },
      { key: "owner_performance_view", label: "View Store Performance" },
      { key: "owner_consolidated_reports_view", label: "View Consolidated Reports" },
      { key: "owner_export", label: "Export Owner Data" },
    ],
  },
  {
    id: "stores",
    label: "Multi-Store & Store Management",
    description: "Store switching, All Shops, store creation and store administration",
    permissions: [
      { key: "multi_store_access", label: "Multi-Store Access (see All Shops / switch stores)" },
      { key: "stores_list_view", label: "View Store List" },
      { key: "stores_switch", label: "Switch Store" },
      { key: "stores_view_all", label: "View All Shops (Consolidated)" },
      { key: "stores_multi_select", label: "Select Multiple Stores" },
      { key: "stores_reports_view", label: "View Store Reports" },
      { key: "stores_create", label: "Create Store" },
      { key: "stores_edit", label: "Edit Store" },
      { key: "stores_deactivate", label: "Activate / Deactivate Store" },
      { key: "stores_delete", label: "Delete Store" },
      { key: "stores_environment_set", label: "Set Store Environment (Demo/Live)" },
      { key: "stores_prefixes_manage", label: "Manage Store Numbering Prefixes" },
      { key: "stores_settings_manage", label: "Manage Per-Store Settings" },
      { key: "stores_credentials_manage", label: "Manage Store Logins" },
      { key: "stores_users_view", label: "View Store Members" },
      { key: "stores_users_assign", label: "Assign Users to Stores" },
      { key: "stores_users_remove", label: "Remove Users from Stores" },
      { key: "stores_roles_assign", label: "Assign Roles to Users" },
      { key: "stores_roles_assign_per_store", label: "Assign Per-Store Role Override" },
    ],
  },
  {
    id: "walkin",
    label: "Walk-In",
    description: "Walk-in enquiries, conversions and follow-ups",
    permissions: [
      { key: "walkin_view", label: "View Walk-Ins" },
      { key: "walkin_create", label: "Create Walk-In" },
      { key: "walkin_edit", label: "Edit Walk-In" },
      { key: "walkin_delete", label: "Delete Walk-In" },
      { key: "walkin_bulk_delete", label: "Bulk Delete Walk-Ins" },
      { key: "walkin_convert_to_ticket", label: "Convert to Ticket" },
      { key: "walkin_pin", label: "Pin Walk-In" },
      { key: "walkin_import", label: "Import Walk-Ins" },
      { key: "walkin_export", label: "Export Walk-Ins" },
      { key: "walkin_final_status_change", label: "Change Final Status (Won/Lost)" },
      { key: "walkin_followup_create", label: "Set / Schedule Follow-Up" },
      { key: "walkin_followup_reschedule", label: "Reschedule Follow-Up" },
      { key: "walkin_followup_complete", label: "Complete Follow-Up" },
      { key: "walkin_followup_cancel", label: "Cancel Follow-Up" },
      { key: "walkin_followup_notifications", label: "Follow-Up Notifications" },
      { key: "walkin_reports_view", label: "View Walk-In Reports" },
    ],
  },
  {
    id: "leads_crm",
    label: "Leads & Sales CRM",
    description: "Lead lifecycle, pipeline, deals, quotations and CRM records",
    permissions: [
      { key: "leads_view", label: "View Leads" },
      { key: "leads_create", label: "Create Lead" },
      { key: "leads_edit", label: "Edit Lead" },
      { key: "leads_delete", label: "Delete Lead" },
      { key: "leads_assign", label: "Assign Lead" },
      { key: "leads_reassign", label: "Reassign Lead (change owner)" },
      { key: "leads_reassign_access", label: "Lead Reassignment (change a lead's owner or give a follow-up to another agent)" },
      { key: "leads_view_team", label: "View Team Leads (all leads in their store scope)" },
      { key: "leads_followup", label: "Manage Lead Follow-ups" },
      { key: "leads_stage_change", label: "Change Stage (Kanban)" },
      { key: "leads_priority_change", label: "Change Lead Priority" },
      { key: "leads_pin", label: "Pin Lead" },
      { key: "leads_convert", label: "Convert Lead" },
      { key: "leads_import", label: "Import Leads" },
      { key: "leads_export", label: "Export Leads" },
      { key: "leads_options_manage", label: "Manage Lead Options" },
      { key: "leads_smart_lists_manage", label: "Manage Smart Lists" },
      { key: "leads_map_view", label: "View Map" },
      { key: "leads_inbox_view", label: "View Inbox" },
      { key: "leads_campaigns_manage", label: "Manage Campaigns" },
      { key: "leads_sales_agent", label: "Sales Agent — eligible lead owner (listed in the Agent picker)" },
      { key: "leads_performance_view_own", label: "View Own Sales Performance" },
      { key: "leads_performance_view_all", label: "View All Sales Agents' Performance" },
      { key: "leads_store_mode_manage", label: "Manage Lead Store Mode (Single/Multi) & Default Lead Store" },
      { key: "leads_assign_intake", label: "Assign Leads (create an incoming lead & assign it to a Sales Agent)" },
      { key: "leads_pending_access", label: "Access Pending Leads (unassigned inbound queue)" },
      { key: "leads_search", label: "Lead Intelligence Search (search your permitted customers & leads)" },
      { key: "leads_shared_reference", label: "View Shared Lead Reference (read-only access to other agents' leads)" },
      { key: "leads_customer_history", label: "View Customer Lead History (read-only, across agents)" },
      { key: "leads_message", label: "Lead Conversation (message the Field Manager / Ninja on a lead)" },
      { key: "leads_push_to_ticket", label: "Push Lead to Ticket (view-only store manager: open a Ticket from a lead; also needs Create Ticket)" },
      { key: "deals_view", label: "View Deals (own / submitted)" },
      { key: "deals_create", label: "Create / Submit Deal (discount approval request)" },
      { key: "deals_edit", label: "Edit / Resubmit Own Deal" },
      { key: "deals_delete", label: "Delete Deal" },
      { key: "deals_comment", label: "Comment on Deal" },
      { key: "deals_approve", label: "Approve Deals" },
      { key: "deals_reject", label: "Reject Deals" },
      { key: "deals_request_changes", label: "Request Changes on Deals" },
      { key: "deals_view_all", label: "View All Deals (authorized stores)" },
      { key: "deals_settings", label: "Manage Deal Settings" },
      { key: "quotations_view", label: "View Quotations" },
      { key: "quotations_view_all", label: "View All Quotations (authorized stores)" },
      { key: "quotations_create", label: "Create / Edit Quotation" },
      { key: "quotations_send", label: "Send Quotation" },
      { key: "quotations_delete", label: "Delete Quotation" },
      { key: "quotations_convert_to_invoice", label: "Convert Quote to Invoice" },
      { key: "companies_view", label: "View Companies" },
      { key: "companies_create", label: "Create Company" },
      { key: "companies_edit", label: "Edit Company" },
      { key: "companies_delete", label: "Delete / Merge Company" },
      { key: "contacts_view", label: "View Contacts" },
      { key: "contacts_create", label: "Create Contact" },
      { key: "contacts_manage", label: "Manage Contacts" },
      { key: "comms_call_log", label: "Log Calls" },
      { key: "comms_email_send", label: "Send Email" },
      { key: "comms_whatsapp_send", label: "Send WhatsApp" },
      { key: "comms_tasks_manage", label: "Manage Tasks" },
      { key: "comms_meetings_manage", label: "Manage Meetings" },
      { key: "comms_activities_view", label: "View Activities" },
    ],
  },
  {
    id: "account",
    label: "Account Security",
    description: "Self-service session, PIN and password controls",
    permissions: [
      { key: "account_sessions_manage", label: "Manage Own Sessions" },
      { key: "account_pin_manage", label: "Manage Access PIN" },
      { key: "account_password_change", label: "Change Own Password" },
    ],
  },
  {
    id: "extras",
    label: "Additional Fine-Grained Actions",
    description: "Extra per-action toggles across tickets, invoices, inventory, reports and settings",
    permissions: [
      /* Tickets */
      { key: "ticket_device_status_change", label: "Change Per-Device Status" },
      { key: "change_ticket_priority", label: "Change Ticket Priority" },
      { key: "edit_internal_notes", label: "Edit Internal Notes" },
      { key: "pin_ticket", label: "Pin Ticket" },
      { key: "ticket_send_comms", label: "Send Ticket Receipt (WhatsApp/Email)" },
      { key: "transfer_ticket", label: "Transfer Ticket" },
      { key: "print_ticket", label: "Print Ticket" },
      /* Invoices */
      { key: "create_partial_invoice", label: "Create Partial / Selective Invoice" },
      { key: "cancel_invoice", label: "Cancel Invoice" },
      { key: "change_invoice_status", label: "Change Invoice Status" },
      { key: "apply_invoice_discount", label: "Apply Discount / Override Price" },
      { key: "export_invoices", label: "Export Invoices" },
      { key: "duplicate_invoice", label: "Duplicate Invoice" },
      /* Payments */
      { key: "void_payment", label: "Void Payment" },
      { key: "reconcile_payment", label: "Reconcile Payment" },
      /* Field legs */
      { key: "field_pickup_status_change", label: "Advance Pickup Status" },
      { key: "field_drop_status_change", label: "Advance Drop Status" },
      /* Inventory */
      { key: "inventory_item_duplicate", label: "Duplicate Item" },
      { key: "inventory_reject", label: "Reject Inventory Document" },
      { key: "inventory_print_labels", label: "Print Labels" },
      { key: "inventory_bulk_update", label: "Bulk Update Items" },
      { key: "purchases_approve", label: "Approve Purchase Order" },
      { key: "purchases_receive", label: "Receive Purchase Order" },
      { key: "inventory_transfer_receive", label: "Receive Parts Transfer" },
      /* Catalog */
      { key: "catalog_reset", label: "Reset Catalog (Destructive)" },
      /* Reports */
      { key: "reports_print", label: "Print / PDF Reports" },
      { key: "reports_builder_use", label: "Use Report Builder" },
      { key: "reports_comparison_use", label: "Use Comparison Engine" },
      { key: "reports_saved_manage", label: "Manage Saved Reports" },
      { key: "reports_scheduled_manage", label: "Manage Scheduled Reports" },
      /* Payroll */
      { key: "export_payroll", label: "Export Payroll" },
      /* Notifications & audit */
      { key: "notifications_view", label: "View Notifications" },
      { key: "notifications_mark_read", label: "Mark Notifications Read" },
      { key: "audit_export", label: "Export Audit Log" },
    ],
  },
  {
    id: "settings_v2",
    label: "Settings (Per-Section)",
    description: "Fine-grained settings sections, split from the catch-all Manage Settings",
    permissions: [
      { key: "settings_qc_configure", label: "Configure Quality Check" },
      { key: "settings_workflow_configure", label: "Configure Ticket Workflow" },
      { key: "settings_walkin_fields_configure", label: "Configure Walk-In Fields" },
      { key: "settings_inventory_edit", label: "Edit Inventory Settings" },
      { key: "settings_customer_edit", label: "Edit Customer Settings" },
      { key: "settings_financial_edit", label: "Edit Financial Settings" },
      { key: "settings_device_categories_manage", label: "Manage Device Categories" },
      { key: "settings_device_colours_manage", label: "Manage Device Colours" },
      { key: "settings_barcode_edit", label: "Edit Barcode Settings" },
      { key: "settings_feature_visibility_manage", label: "Manage Feature Visibility" },
      { key: "settings_system_manage", label: "Manage System Settings" },
      { key: "settings_dashboard_configure", label: "Configure Dashboard" },
    ],
  },
  {
    id: "sensitive_data",
    label: "Sensitive Data Visibility",
    description: "Control who can SEE money-sensitive figures — cost prices, profit, revenue",
    permissions: [
      { key: "inventory_view_cost", label: "View Cost / Purchase Price" },
      { key: "inventory_edit_cost", label: "Edit Cost / Buying Price" },
      { key: "view_profit_margin", label: "View Profit / Margin" },
      { key: "view_profitability", label: "View Profitability (CP / Labour / Net Margin)" },
      { key: "view_revenue_totals", label: "View Revenue Totals" },
    ],
  },
  {
    id: "record_scope",
    label: "Record Scope (Own vs All)",
    description: "Restrict a user to only their OWN records, or allow seeing everyone's within their store",
    permissions: [
      { key: "tickets_view_all", label: "View All Tickets (not just own/assigned)" },
      { key: "invoices_view_all", label: "View All Invoices (not just own)" },
      { key: "leads_view_all", label: "View All Leads (not just own)" },
      { key: "field_view_all", label: "View All Field Jobs (not just own)" },
      { key: "field_live_location_view", label: "View Ninja Live Location & Live Map" },
      { key: "customers_view_all", label: "View All Customers (not just own)" },
    ],
  },
  {
    id: "data_integrity",
    label: "Data Integrity & Pricing Controls",
    description: "High-trust actions: editing locked records, backdating, discount limits and price overrides",
    permissions: [
      { key: "edit_locked_records", label: "Edit Completed / Locked Records" },
      { key: "backdate_records", label: "Backdate / Change Record Dates" },
      { key: "discount_over_limit", label: "Apply Discount Above Limit" },
      { key: "edit_price_after_creation", label: "Override Price After Creation" },
      { key: "archive_records", label: "Archive Records (soft-delete)" },
      { key: "manage_saved_filters", label: "Manage Saved Filters / Views" },
      { key: "import_customers", label: "Import Customers" },
      { key: "import_inventory", label: "Import Inventory" },
    ],
  },
  {
    id: "settings_v3",
    label: "Settings (More Sections)",
    description: "Additional granular settings sections surfaced by the gap audit",
    permissions: [
      { key: "settings_invoice_tax_edit", label: "Edit Invoice Tax Settings" },
      { key: "settings_payment_modes_manage", label: "Manage Payment Modes" },
      { key: "settings_ticket_assignees_manage", label: "Manage Ticket Assignees (By / To)" },
      { key: "manage_webhooks", label: "Manage Webhooks" },
      { key: "roles_preview", label: "Preview / Impersonate a Role" },
    ],
  },
  {
    id: "work_sessions",
    label: "Attendance & Productivity",
    description: "Work-session time tracking — own productivity vs team/all-agent review.",
    permissions: [
      { key: "work_sessions_view_own", label: "View Own Productivity" },
      { key: "work_sessions_view_team", label: "View Team Productivity" },
      { key: "work_sessions_view_all", label: "View All Sales Agent Productivity" },
      { key: "work_sessions_correct", label: "Review / Correct Interrupted Sessions" },
    ],
  },
  {
    id: "trash_bin",
    label: "Trash Bin",
    description: "Settings → Trash Bin — deleted tickets, invoices, walk-ins and leads. Off by default.",
    permissions: [
      { key: "settings_trash_view", label: "View Trash Bin" },
      { key: "settings_trash_restore", label: "Restore Deleted Records" },
    ],
  },
];

export const ALL_PERMISSIONS: PermissionDef[] = PERMISSION_GROUPS.flatMap((g) => g.permissions);

/* ── Roles ───────────────────────────────────────────────────────────────
   Permissions are assigned by the Super Admin / Master Shop Owner — end
   users never choose their own role. `permissions: "all"` grants every
   capability in the catalogue (Platform Owner). */
export interface RoleDef {
  id: string;
  label: string;
  summary: string;
  workspaces: WorkspaceId[];
  permissions: PermissionKey[] | "all";
}

export const ROLES: RoleDef[] = [
  {
    id: "platform_owner",
    label: "Platform Owner",
    summary: "Full access to every business on the platform.",
    workspaces: ["leads", "shop", "operations"],
    permissions: "all",
  },
  {
    id: "developer_admin",
    label: "Developer / Admin",
    summary: "Platform maintenance and troubleshooting.",
    workspaces: ["leads", "shop", "operations"],
    permissions: [
      "view_dashboard", "view_kpi_cards", "view_charts", "view_activity_log", "export_dashboard",
      "view_audit_logs", "view_reports", "manage_reports", "export_reports", "import_data",
      "manage_users", "manage_roles", "add_user", "manage_branches", "assign_roles", "reset_passwords",
      "deactivate_accounts", "view_login_activity", "view_users", "create_users", "edit_users", "delete_users",
      "manage_settings", "manage_integrations", "manage_notifications",
      "access_api", "backup_restore", "system_administrator",
      "upload_files", "print_documents",
    ],
  },
  {
    id: "master_shop_owner",
    label: "Master Shop Owner",
    summary: "Full access to all branches, billing, reports, employees, and settings.",
    workspaces: ["leads", "shop", "operations"],
    permissions: [
      "full_access", "create", "edit", "delete", "approve", "assign",
      "view_users", "create_users", "edit_users", "delete_users",
      "manage_users", "manage_roles", "add_user", "manage_branches", "assign_roles", "reset_passwords",
      "deactivate_accounts", "view_login_activity",
      "view_dashboard", "view_kpi_cards", "reorder_widgets", "view_charts", "view_activity_log", "export_dashboard", "edit_dashboard_targets",
      "create_ticket", "edit_ticket", "delete_ticket", "view_ticket", "assign_technician",
      "assign_technicians", "change_ticket_status", "update_repair_status",
      "add_parts", "remove_parts", "view_qc", "perform_qc",
      "view_internal_notes", "view_customer_details", "view_device_details", "push_to_invoice",
      "manage_repair_jobs",
      "view_warranty", "create_warranty", "edit_warranty", "complete_warranty", "convert_warranty_to_ticket",
      "create_invoice", "edit_invoice", "delete_invoice", "view_invoice", "print_invoice",
      "update_payment", "mark_overdue", "share_invoice", "convert_from_ticket", "view_payment_history",
      "manage_invoices", "manage_payments", "manage_refunds", "manage_warranties",
      "view_inventory", "create_item", "edit_item", "delete_item", "adjust_stock", "stock_movement",
      "approve_inventory", "loss_damage_view", "loss_damage_reports", "loss_damage_report", "loss_damage_export", "loss_damage_verify", "loss_damage_approve", "loss_damage_reject", "stock_audit_view", "stock_audit_reports", "stock_audit_count", "stock_audit_export", "stock_audit_create", "stock_audit_see_system_qty", "stock_audit_review", "stock_audit_approve", "stock_audit_approve_high", "stock_audit_cancel", "manage_barcode", "manage_categories", "manage_brands", "manage_models", "manage_price_list",
      "manage_inventory", "manage_purchases", "manage_vendors", "transfer_inventory",
      "view_customers", "create_customer", "edit_customer", "delete_customer",
      "view_customer_history", "merge_customer", "export_customers", "manage_customers",
      "manage_customer_groups", "assign_customer_groups",
      "view_expenses", "create_expense", "edit_expense", "delete_expense",
      "post_to_ledger", "view_ledger", "manual_ledger_entry", "close_day", "reopen_day",
      "bank_transfer", "cash_settlement", "view_transaction_details", "view_financial_reports",
      "view_employees", "create_employee", "edit_employee", "delete_employee",
      "assign_salary", "process_payroll", "view_payouts", "manage_advance_salary", "manage_attendance", "manage_permissions",
      "manage_sales", "use_pos", "send_communications",
      "view_device_catalog", "create_category", "edit_category", "delete_category",
      "create_brand", "edit_brand", "delete_brand", "create_model", "edit_model", "delete_model",
      "upload_images", "import_csv", "export_csv", "edit_parts_pricing",
      "view_settings", "edit_org_profile", "edit_store_details", "edit_invoice_settings",
      "edit_ticket_settings", "edit_numbering", "edit_printing_settings",
      "manage_integrations", "manage_notifications", "manage_settings", "manage_subscription",
      "view_reports", "export_reports", "view_inventory_reports", "view_sales_reports",
      "view_ticket_reports", "view_audit_logs", "manage_reports", "import_data",
      "print_documents", "upload_files",
      "view_field_jobs", "manage_field_jobs", "route_leads", "receive_store_handoff",
      "assign_field_manager", "assign_ninja", "update_pickup", "update_drop", "view_field_reports",
      // Multi-store: Master Shop Owner sees All Shops + can switch stores by default.
      "multi_store_access", "stores_list_view", "stores_switch", "stores_view_all", "stores_multi_select",
    ],
  },
  {
    id: "shop_owner_branch_manager",
    label: "Shop Owner / Branch Manager",
    summary: "Full control of their assigned branch.",
    workspaces: ["leads", "shop", "operations"],
    permissions: [
      "create", "edit", "delete", "approve", "assign", "leads_reassign_access",
      "view_dashboard", "view_kpi_cards", "view_charts", "view_activity_log", "export_dashboard",
      "create_ticket", "edit_ticket", "delete_ticket", "view_ticket",
      "assign_technician", "assign_technicians", "change_ticket_status", "update_repair_status",
      "add_parts", "remove_parts", "view_qc", "perform_qc",
      "view_internal_notes", "view_customer_details", "view_device_details", "push_to_invoice",
      "manage_repair_jobs",
      "view_warranty", "create_warranty", "edit_warranty", "complete_warranty", "convert_warranty_to_ticket",
      "create_invoice", "edit_invoice", "delete_invoice", "view_invoice", "print_invoice",
      "update_payment", "mark_overdue", "share_invoice", "convert_from_ticket", "view_payment_history",
      "manage_invoices", "manage_payments", "manage_refunds", "manage_warranties",
      "view_inventory", "create_item", "edit_item", "delete_item", "adjust_stock", "stock_movement",
      "approve_inventory", "loss_damage_view", "loss_damage_reports", "loss_damage_report", "loss_damage_export", "loss_damage_verify", "loss_damage_approve", "loss_damage_reject", "stock_audit_view", "stock_audit_reports", "stock_audit_count", "stock_audit_export", "stock_audit_create", "stock_audit_see_system_qty", "stock_audit_review", "stock_audit_approve", "manage_barcode", "manage_categories", "manage_brands", "manage_models", "manage_price_list",
      "manage_inventory", "manage_purchases", "manage_vendors", "transfer_inventory",
      "view_customers", "create_customer", "edit_customer", "delete_customer",
      "view_customer_history", "merge_customer", "export_customers", "manage_customers",
      "manage_customer_groups", "assign_customer_groups",
      "view_expenses", "create_expense", "edit_expense", "delete_expense",
      "post_to_ledger", "view_ledger", "manual_ledger_entry", "close_day",
      "bank_transfer", "cash_settlement", "view_transaction_details", "view_financial_reports",
      "view_employees", "create_employee", "edit_employee", "assign_salary", "view_payouts",
      "manage_sales", "use_pos", "send_communications",
      "view_device_catalog", "edit_parts_pricing",
      "view_settings", "edit_store_details", "edit_invoice_settings", "edit_ticket_settings",
      "edit_printing_settings", "manage_settings",
      "view_reports", "export_reports", "view_inventory_reports", "view_sales_reports",
      "view_ticket_reports", "manage_reports",
      "print_documents", "upload_files",
      "view_field_jobs", "manage_field_jobs", "route_leads", "receive_store_handoff",
      "assign_field_manager", "assign_ninja", "update_pickup", "update_drop", "view_field_reports",
      // Add User (create staff for their OWN store) — a Branch Manager may add
      // users but NOT manage roles/permissions and NOT see other stores.
      // Deliberately excludes: full_access, multi_store_access, stores_view_all,
      // manage_roles, manage_branches (those are owner-only).
      "view_users", "create_users", "edit_users", "assign_roles", "add_user",
    ],
  },
  {
    id: "store_manager",
    label: "Store Manager (View + Push to Ticket)",
    summary: "Sees the leads and field trips assigned to their store (read-only) and can push them straight to a Ticket. No lead editing.",
    workspaces: ["leads", "shop"],
    permissions: [
      "view_dashboard", "view_ticket", "create_ticket", "edit_ticket", "change_ticket_status",
      "view_customer_details", "view_device_details", "push_to_invoice",
      "manage_repair_jobs", "view_customers", "create_customer", "view_inventory",
      "use_pos", "print_documents", "upload_files",
      // Read-only lead + field visibility for the assigned store, plus Push to Ticket.
      "leads_view", "leads_view_team", "leads_push_to_ticket",
      "view_field_jobs", "field_push_to_ticket", "receive_store_handoff",
    ],
  },
  {
    id: "reception",
    label: "Reception",
    summary: "Create repair jobs, manage customers, create tickets, and collect payments.",
    workspaces: ["shop", "leads"],
    permissions: [
      "create", "edit",
      "view_dashboard", "view_kpi_cards", "view_charts",
      "create_ticket", "edit_ticket", "view_ticket", "change_ticket_status",
      "add_parts", "view_customer_details", "view_device_details", "push_to_invoice",
      "manage_repair_jobs",
      "view_warranty", "create_warranty", "edit_warranty", "convert_warranty_to_ticket",
      "create_invoice", "view_invoice", "print_invoice", "update_payment", "convert_from_ticket",
      "manage_invoices", "manage_payments", "use_pos",
      "view_customers", "create_customer", "edit_customer", "view_customer_history", "manage_customers",
      "assign_customer_groups",
      "view_inventory", "loss_damage_view",
      "print_documents", "upload_files", "send_communications",
      // Reception receives store-to-store handoffs and sees field jobs.
      "view_field_jobs", "receive_store_handoff",
    ],
  },
  {
    id: "technician",
    label: "Technician",
    summary: "View assigned jobs, update repair status, add notes, and record parts used.",
    workspaces: ["shop"],
    permissions: [
      "view_only",
      "view_dashboard",
      "view_ticket", "change_ticket_status", "update_repair_status",
      "add_parts", "view_internal_notes", "view_device_details",
      "view_warranty", "complete_warranty",
      "view_inventory", "loss_damage_view", "stock_audit_view",
      "upload_files",
    ],
  },
  {
    id: "senior_technician",
    label: "Senior Technician",
    summary: "Technician responsibilities plus assign jobs and approve repairs.",
    workspaces: ["shop"],
    permissions: [
      "view_only", "approve", "assign",
      "view_dashboard", "view_kpi_cards",
      "view_ticket", "assign_technician", "change_ticket_status", "update_repair_status",
      "add_parts", "remove_parts", "view_qc", "perform_qc",
      "view_internal_notes", "view_device_details",
      "assign_technicians",
      "view_inventory", "adjust_stock", "loss_damage_view", "loss_damage_report", "stock_audit_view", "stock_audit_count",
      "upload_files",
    ],
  },
  {
    id: "inventory_manager",
    label: "Inventory Manager",
    summary: "Manage stock, vendors, purchase orders, and parts transfers.",
    workspaces: ["operations"],
    permissions: [
      "create", "edit",
      "view_dashboard", "view_kpi_cards",
      "view_inventory", "create_item", "edit_item", "delete_item", "adjust_stock", "stock_movement",
      "approve_inventory", "loss_damage_view", "loss_damage_reports", "loss_damage_report", "loss_damage_export", "loss_damage_verify", "loss_damage_approve", "loss_damage_reject", "stock_audit_view", "stock_audit_reports", "stock_audit_count", "stock_audit_export", "stock_audit_create", "stock_audit_see_system_qty", "stock_audit_review", "stock_audit_approve", "manage_barcode", "manage_categories", "manage_brands", "manage_models", "manage_price_list",
      "manage_inventory", "manage_purchases", "manage_vendors", "transfer_inventory",
      "view_device_catalog", "create_category", "edit_category", "create_brand", "edit_brand",
      "create_model", "edit_model", "upload_images", "import_csv", "export_csv", "edit_parts_pricing",
      "export_reports", "view_inventory_reports",
      "print_documents", "upload_files",
    ],
  },
  {
    id: "sales_executive",
    label: "Sales Executive",
    summary: "Manage device sales, accessory sales, and invoicing.",
    workspaces: ["leads", "shop"],
    permissions: [
      "create", "edit",
      "view_dashboard", "view_kpi_cards", "view_charts",
      "view_customers", "create_customer", "edit_customer", "view_customer_history", "manage_customers",
      "manage_customer_groups", "assign_customer_groups",
      "create_invoice", "edit_invoice", "view_invoice", "print_invoice", "update_payment",
      "share_invoice", "manage_invoices",
      "manage_sales", "use_pos", "send_communications",
      "view_device_catalog",
      "view_sales_reports",
      "print_documents",
      // Sales owns the fulfilment routing decision + high-level progress view.
      "route_leads", "view_field_jobs",
    ],
  },
  {
    // A dedicated Lead Management role. Every user on this role is an ELIGIBLE
    // LEAD OWNER (leads_sales_agent) identified by their own user id. Visibility
    // is OWN / ASSIGNED / FOLLOW-UP only: no leads_view_all / leads_view_team /
    // report keys, no manage_sales (the coarse key that would imply delete),
    // no multi-store, no Add User, no Manage Roles. The owner can widen any of
    // this later in Roles & Permissions.
    id: "sales_agent",
    label: "Sales Agent",
    summary: "Captures and works their own leads — owned, assigned and follow-up leads only.",
    workspaces: ["leads"],
    permissions: [
      // Identity: eligible lead owner (appears in the Agent / Follow-up Agent pickers).
      "leads_sales_agent",
      // Lead work — scoped by the DB to own / assigned / follow-up leads.
      "leads_view", "leads_create", "leads_edit", "leads_followup", "leads_assign",
      "leads_stage_change", "leads_priority_change", "leads_pin",
      "leads_performance_view_own",
      // Deal / discount-approval: a Sales Agent may SUBMIT & revise their own
      // discount request and comment on it — but NOT approve/reject (that
      // authority is a manager/owner capability; see the deals module).
      "deals_view", "deals_create", "deals_edit", "deals_comment",
      // Comments / activities on their leads.
      "comms_call_log", "comms_activities_view",
      // Identity resolution during capture (Customer Master + CRM Contacts).
      "view_customers", "contacts_view", "contacts_create",
      // Device picker + Price List quotes.
      "view_device_catalog",
      "view_dashboard",
      // Self-service + notifications.
      "account_password_change", "account_pin_manage",
      "notifications_view", "notifications_mark_read",
    ],
  },
  {
    id: "field_manager",
    label: "Field Manager",
    summary: "Runs pickup & drop logistics — assigns ninjas, schedules and tracks field jobs.",
    workspaces: ["shop"],
    permissions: [
      "view_only", "assign",
      "view_dashboard", "view_kpi_cards",
      "view_field_jobs", "manage_field_jobs", "assign_ninja", "field_live_location_view",
      "update_pickup", "update_drop", "view_field_reports", "field_pay_view", "field_pay_manage",
      "view_customer_details", "view_device_details",
      "view_ticket",
      "print_documents", "upload_files", "send_communications",
    ],
  },
  {
    id: "ninja",
    label: "Ninja",
    summary: "Field agent who physically picks up and drops devices to customers.",
    workspaces: ["shop"],
    permissions: [
      "view_only",
      "view_field_jobs", "update_pickup", "update_drop",
      "view_customer_details", "view_device_details",
      "upload_files",
      // Field sales (migration 0106): create tickets + invoices for their own jobs, read stock.
      "create_ticket", "view_ticket", "create_invoice", "view_invoice", "view_inventory",
    ],
  },
  {
    id: "cashier_accounts",
    label: "Cashier / Accounts",
    summary: "Manage billing, payments, refunds, and financial reports.",
    workspaces: ["shop"],
    permissions: [
      "view_only",
      "view_dashboard", "view_kpi_cards",
      "create_invoice", "edit_invoice", "view_invoice", "print_invoice",
      "update_payment", "mark_overdue", "view_payment_history",
      "manage_invoices", "manage_payments", "manage_refunds",
      "view_expenses", "create_expense", "edit_expense",
      "post_to_ledger", "view_ledger", "close_day", "cash_settlement", "view_transaction_details",
      "view_financial_reports",
      "use_pos", "export_reports",
      "print_documents",
    ],
  },
  {
    id: "read_only_user",
    label: "Read Only User",
    summary: "View reports, dashboards, and permitted data only.",
    workspaces: ["leads", "shop", "operations"],
    permissions: [
      "view_only",
      "view_dashboard", "view_kpi_cards", "view_charts",
      "view_ticket", "view_invoice", "view_inventory", "loss_damage_view", "stock_audit_view", "view_customers",
      "view_expenses", "view_ledger", "view_employees",
      "view_financial_reports", "view_reports", "view_inventory_reports", "view_sales_reports", "view_ticket_reports",
      "view_device_catalog", "view_settings",
    ],
  },
];

const ROLE_MAP: Record<string, RoleDef> = Object.fromEntries(ROLES.map((r) => [r.id, r]));

function getRole(roleId: string): RoleDef | undefined {
  return ROLE_MAP[roleId];
}


export function getAllowedWorkspaces(roleId: string): WorkspaceDef[] {
  const role = getRole(roleId);
  if (!role) return [];
  return WORKSPACES.filter((w) => role.workspaces.includes(w.id));
}

/* ── Session defaults (local-mode fallback) ──────────────────────────────
   When Supabase is NOT configured (local/demo mode), these defaults are used
   as the "signed-in user". In production (Supabase mode), the real session is
   loaded from `auth.users` → `staff` by `permissions-context.tsx` and the
   `CURRENT_USER` constant below is only used as a last-resort fallback when
   the session is still loading or unavailable.

   Consuming components should use `usePermissions().currentUser` instead of
   importing CURRENT_USER directly. The context provides the real DB-backed
   session in production and falls back to this constant in local mode. */
export const CURRENT_USER = {
  name: "Sharath K.",
  email: "ksharath2003@gmail.com",
  organization: "RepairOX – BTM Layout",
  branch: "BTM Layout (HQ)",
  roleId: "platform_owner",
};

/** @deprecated Use `usePermissions().role` instead for context-aware role. */
export function currentRole(): RoleDef {
  return getRole(CURRENT_USER.roleId) ?? ROLES[ROLES.length - 1];
}

