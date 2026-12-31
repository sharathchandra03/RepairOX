/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Capability resolution (UI enforcement helper)

   The permission CATALOG (permissions.ts) and the MATRIX (permission-levels.ts)
   define fine-grained keys per feature. Historically the UI gated many actions
   on a few COARSE keys (manage_repair_jobs, manage_invoices, manage_sales,
   use_pos, …). To enforce the granular keys WITHOUT breaking existing roles,
   every action resolves to a small OR-set: the granular key(s) that should now
   gate it, PLUS the coarse legacy key(s) that used to. `full_access` (and the
   DB wildcard `*`) already imply everything via checkGrantedPermission, so they
   never need listing here.

   Usage (client):
     const { can } = usePermissions();
     if (allow(can, "ticket.delete")) { … }
     <Can permission={CAP.ticket.delete}>…</Can>   // key[] with mode="any"

   This is the SINGLE place the granular↔legacy fallback is expressed, so the
   whole app stays consistent and a new feature only has to add one entry here.
   ────────────────────────────────────────────────────────────────────────── */

import type { PermissionKey } from "@/lib/permissions";

/** For each logical action, the keys that GRANT it (checked with mode "any").
 *  First entries are the precise granular keys; trailing entries are the
 *  backward-compatible coarse keys so pre-existing roles keep working. */
export const CAP = {
  /* Administrative capabilities. These are DELIBERATELY separate:
       • manageRoles  — view/create/edit roles + change permission grants
                        (gates the Permission Matrix + role CRUD).
       • addUser      — create/add staff & assign an existing role + store(s),
                        WITHOUT the authority to redesign the permission system.
     `add_user` implies neither `manage_roles` nor `manage_users`; and
     `manage_roles` does NOT imply `add_user` (owners get both explicitly).
     Coarse `manage_users` is kept only as a fallback for pre-existing roles
     that were configured before the split. */
  admin: {
    // Manage Roles & Permissions — the permission-administration capability.
    manageRoles: ["manage_roles", "manage_permissions"],
    // Add User — create staff & assign role/store. `manage_users` is a coarse
    // legacy fallback so existing user-managers keep the ability to add users.
    addUser: ["add_user", "create_users", "manage_users"],
    // Delete Role — permanently delete a role (destructive). Granular key first;
    // `manage_roles` is the coarse fallback so existing permission-admins keep
    // it, and owners hold it via full_access.
    deleteRole: ["roles_delete", "manage_roles"],
    // Manage existing users (edit / suspend / delete / reset). Broader than add.
    manageUsers: ["manage_users"],
    editUser: ["edit_users", "manage_users"],
    deleteUser: ["delete_users", "manage_users"],
    assignRole: ["assign_roles", "manage_users", "manage_roles"],
  },
  store: {
    // View All Shops (the consolidated context) — a real capability.
    viewAll: ["stores_view_all", "multi_store_access"],
    // Operate/switch across stores.
    multiStore: ["multi_store_access"],
    create: ["stores_create", "manage_branches"],
    edit: ["stores_edit", "manage_branches"],
    // View the store list / a store's administration detail.
    listView: ["stores_list_view", "manage_branches", "multi_store_access", "stores_view_all"],
    // View a store's members (People With Access).
    viewUsers: ["stores_users_view", "stores_users_assign", "manage_branches", "manage_users"],
    assignUsers: ["stores_users_assign", "manage_branches", "manage_users"],
    removeUsers: ["stores_users_remove", "manage_branches", "manage_users"],
    // Manage store logins / credential actions (reset password, temp password).
    manageCredentials: ["stores_credentials_manage", "manage_branches", "manage_users"],
    // Assign a role to a store member.
    assignRoles: ["stores_roles_assign", "manage_branches", "manage_users", "assign_roles"],
    // Activate / deactivate (archive) a store.
    deactivate: ["stores_deactivate", "manage_branches"],
    // Permanently delete a store (guarded further server-side: empty stores only).
    delete: ["stores_delete"],
    // View a store's reports.
    reportsView: ["stores_reports_view", "multi_store_access", "manage_branches"],
  },
  /* Inventory Master capabilities. These gate the CANONICAL item record — see /
     search an inventory item, and CREATE a new item in the Inventory Master.
     They are DISTINCT from invoice line-item creation (CAP.invoice.*): a user
     who can bill an invoice can SEARCH + SELECT existing inventory as a line
     item, but may only see the "Add Inventory" (create master record) action
     when they hold an inventory create key. Granular keys first, coarse
     `manage_inventory` fallback; `full_access`/`*` implied by can(). */
  inventory: {
    // View / search existing inventory items. Any inventory-touching key grants
    // it so invoice/ticket billers can find items to add as line items.
    view: ["view_inventory", "create_item", "edit_item", "adjust_stock", "manage_inventory", "manage_purchases"],
    // Create a NEW Inventory Master record (the "Add Inventory" action).
    create: ["create_item", "manage_inventory"],
    // Edit an existing Inventory Master record.
    edit: ["edit_item", "manage_inventory"],
    // Delete an Inventory Master record.
    delete: ["delete_item", "manage_inventory"],
    // Receive a physical customer return (no stock change yet).
    returnAccept: ["returns_accept", "adjust_stock", "manage_inventory"],
    // Execute the disposition-gated restock (increments saleable stock).
    returnRestock: ["returns_restock", "approve_inventory", "manage_inventory"],
    // Inventory operations (Phases 2–3). Granular key first, coarse fallback.
    // Purchasing docs carry unit COST — keep purchase/vendor gates tight.
    purchase: ["manage_purchases", "manage_inventory"],
    vendors: ["manage_vendors", "manage_purchases", "manage_inventory"],
    transfer: ["transfer_inventory", "manage_inventory"],
    adjust: ["adjust_stock", "manage_inventory"],
    approve: ["approve_inventory", "manage_inventory"],
  },
  /* Money-sensitive VISIBILITY gates (gap audit v3). Owners hold these via
     full_access; grant explicitly to let a role SEE these figures. */
  sensitive: {
    // See cost/buying price. `manage_inventory` implies it (a stock manager
    // already sees cost). Otherwise a plain inventory viewer does NOT.
    viewCost: ["inventory_view_cost", "manage_inventory", "manage_purchases"],
    editCost: ["inventory_edit_cost", "manage_inventory"],
    // CP / labour / net-margin profitability figures (granular-first).
    viewProfit: ["view_profitability", "view_profit_margin", "view_financial_reports"],
    viewRevenue: ["view_revenue_totals", "view_financial_reports"],
  },
  /* Own-vs-all record scope. When a user LACKS the *_view_all key they should
     see only their own/assigned records (UI filters to created_by/assigned).
     Coarse module-manage keys imply "view all" so existing managers are
     unaffected. */
  recordScope: {
    ticketsViewAll: ["tickets_view_all", "manage_repair_jobs"],
    invoicesViewAll: ["invoices_view_all", "manage_invoices"],
    // Mirrors CAP.lead.viewTeam / the DB's auth_lead_see_all(). manage_sales is
    // a write key and does NOT widen lead visibility in RLS, so it isn't here.
    // leads_performance_view_all is the LEADERBOARD key, NOT a lead-row
    // visibility key — kept out so an agent with the scoreboard still only sees
    // their own/assigned lead rows.
    leadsViewAll: ["leads_view_all", "leads_view_team", "view_sales_reports", "view_financial_reports", "manage_reports", "manage_users"],
    fieldViewAll: ["field_view_all", "manage_field_jobs"],
    customersViewAll: ["customers_view_all", "manage_customers"],
  },
  /* High-trust data-integrity + pricing actions. */
  integrity: {
    editLocked: ["edit_locked_records"],
    backdate: ["backdate_records"],
    discountOverLimit: ["discount_over_limit"],
    editPriceAfterCreation: ["edit_price_after_creation", "edit_invoice"],
    archive: ["archive_records"],
    manageSavedFilters: ["manage_saved_filters"],
  },
  /* Settings sections — the EDIT/SAVE capability for each settings page. These
     gate whether a user can SAVE changes on that page (view-tier users see the
     page read-only). Granular key first, coarse `manage_settings` fallback,
     `full_access`/`*` implied by can(). */
  settings: {
    // Field settings (Ninja accept window). Writes also need an org admin (org_settings RLS).
    field: ["manage_field_jobs", "manage_settings"],
    // Invoice-related settings pages
    invoiceGeneral: ["edit_invoice_settings", "manage_settings"],
    invoiceNumbering: ["edit_numbering", "edit_invoice_settings", "manage_settings"],
    invoiceTax: ["settings_invoice_tax_edit", "edit_invoice_settings", "manage_settings"],
    paymentModes: ["settings_payment_modes_manage", "edit_invoice_settings", "manage_settings"],
    // Ticket settings
    ticketSettings: ["edit_ticket_settings", "manage_settings"],
    ticketAssignees: ["settings_ticket_assignees_manage", "edit_ticket_settings", "manage_settings"],
    // Store identity + printing + numbering prefixes
    storeInfo: ["edit_store_details", "edit_org_profile", "manage_settings"],
    printing: ["edit_printing_settings", "manage_settings"],
    // System / preferences / backup / integrations (full tier)
    system: ["settings_system_manage", "system_administrator", "manage_settings"],
    integrations: ["manage_integrations", "manage_settings"],
    // Settings → System → Backup & Export (full data export of the org).
    backup: ["backup_restore", "system_administrator", "manage_settings"],
    // Notifications config
    notifications: ["manage_notifications", "manage_settings"],
    // Financial (currency/tax/accounting/expense categories)
    financial: ["settings_financial_edit", "manage_settings"],
    // Inventory + barcode settings
    inventorySettings: ["settings_inventory_edit", "manage_inventory", "manage_settings"],
    barcode: ["settings_barcode_edit", "manage_settings"],
    // Device categories (ticket category wheel + Settings → Device Categories)
    deviceCategoryCreate: ["create_category", "manage_categories", "manage_settings"],
    // Dashboard config
    dashboard: ["settings_dashboard_configure", "edit_dashboard_targets", "manage_settings"],
    // Cross-cutting controls (unchanged)
    moduleAccess: ["settings_feature_visibility_manage", "manage_settings"],
    webhooks: ["manage_webhooks", "manage_integrations"],
    rolePreview: ["roles_preview", "manage_roles"],
    activityLog: ["view_activity_log", "view_audit_logs"],
    // Trash Bin: granular keys ONLY (no coarse manage_settings fallback) so the
    // feature stays OFF for every role until explicitly granted; owners hold it
    // through full_access.
    trashView: ["settings_trash_view", "settings_trash_restore"],
    trashRestore: ["settings_trash_restore"],
    // Can the user even OPEN settings (read-only view)? Anything above implies it.
    viewAny: ["view_settings", "manage_settings"],
  },
  /* Personal Account (My Account). Profile + Active Sessions are self-scoped
     and ungated — every authenticated user manages their OWN account (the
     server scopes every write to the caller's auth_user_id). Only Billing /
     Subscription stays permission-controlled: it exposes organization-level
     subscription info, so it is gated on the existing `manage_subscription`
     key (coarse `manage_settings` fallback; `full_access`/`*` implied). */
  account: {
    billing: ["manage_subscription", "manage_settings"],
  },
  customer: {
    view: ["view_customers", "manage_customers"],
    // Open the CUSTOMER MASTER pages (/customers). Sales Agents hold view_customers
    // only so Add Lead can de-duplicate; they work Leads / Follow-ups / Contacts.
    master: ["view_customer_history", "manage_customers"],
    create: ["create_customer", "manage_customers"],
    // Deliberately bypassing the duplicate-match warning ("Create Anyway")
    // is a more sensitive variant of create — gated on the manage tier only.
    createForceDuplicate: ["manage_customers"],
    edit: ["edit_customer", "manage_customers"],
    delete: ["delete_customer", "manage_customers"],
    merge: ["merge_customer", "manage_customers"],
    manageGroups: ["manage_customer_groups", "manage_customers"],
    export: ["export_customers", "manage_customers"],
    import: ["import_customers", "manage_customers"],
  },
  loyalty: {
    view: ["view_loyalty", "manage_loyalty"],
    awardPoints: ["loyalty_award_points", "manage_loyalty"],
    redeemPoints: ["loyalty_redeem_points", "manage_loyalty"],
    changeTier: ["loyalty_tier_change", "manage_loyalty"],
    manage: ["manage_loyalty"],
  },
  ticket: {
    view: ["view_ticket", "manage_repair_jobs"],
    create: ["create_ticket", "manage_repair_jobs"],
    edit: ["edit_ticket", "manage_repair_jobs"],
    delete: ["delete_ticket", "manage_repair_jobs"],
    changeStatus: ["change_ticket_status", "update_repair_status", "manage_repair_jobs"],
    changePriority: ["change_ticket_priority", "edit_ticket", "manage_repair_jobs"],
    // "+ Add" a Source / Job Type value from the ticket form (migration 0129 RLS mirrors this).
    addFieldOption: ["create_ticket", "edit_ticket", "manage_repair_jobs", "edit_ticket_settings", "manage_settings"],
    pin: ["pin_ticket", "edit_ticket", "manage_repair_jobs"],
    assign: ["assign_technician", "assign_technicians", "manage_repair_jobs"],
    parts: ["add_parts", "remove_parts", "manage_repair_jobs"],
    qc: ["perform_qc", "manage_repair_jobs"],
    pushToInvoice: ["push_to_invoice", "manage_repair_jobs", "manage_invoices"],
    print: ["print_ticket", "print_documents", "manage_repair_jobs"],
    transfer: ["transfer_ticket", "manage_repair_jobs"],
    sendComms: ["ticket_send_comms", "send_communications", "manage_repair_jobs"],
    downloadPdf: ["print_ticket", "print_documents", "view_ticket", "manage_repair_jobs"],
  },
  warranty: {
    view: ["view_warranty", "manage_repair_jobs"],
    create: ["create_warranty", "manage_repair_jobs"],
    edit: ["edit_warranty", "manage_repair_jobs"],
    complete: ["complete_warranty", "edit_warranty", "manage_repair_jobs"],
    convert: ["convert_warranty_to_ticket", "create_ticket", "manage_repair_jobs"],
  },
  invoice: {
    view: ["view_invoice", "manage_invoices"],
    create: ["create_invoice", "manage_invoices"],
    createPartial: ["create_partial_invoice", "create_invoice", "manage_invoices"],
    edit: ["edit_invoice", "manage_invoices"],
    delete: ["delete_invoice", "manage_invoices"],
    duplicate: ["duplicate_invoice", "create_invoice", "manage_invoices"],
    cancel: ["cancel_invoice", "change_invoice_status", "manage_invoices"],
    changeStatus: ["change_invoice_status", "manage_invoices"],
    updatePayment: ["update_payment", "manage_payments", "manage_invoices"],
    applyDiscount: ["apply_invoice_discount", "manage_invoices"],
    print: ["print_invoice", "print_documents", "manage_invoices"],
    share: ["share_invoice", "send_communications", "manage_invoices"],
    export: ["export_invoices", "export_reports", "manage_invoices"],
    convertFromTicket: ["convert_from_ticket", "create_invoice", "manage_invoices"],
    /* Refunds & Returns (granular-first + coarse manage_refunds fallback).
       Segregation of duties: initiate ≠ process ≠ approve. */
    refundView: ["refunds_view", "manage_refunds", "manage_invoices"],
    refundInitiate: ["refunds_initiate", "manage_refunds"],
    refundProcess: ["refunds_process", "manage_refunds"],
    refundApprove: ["refunds_approve", "manage_refunds"],
  },
  walkin: {
    view: ["walkin_view", "use_pos", "manage_repair_jobs"],
    create: ["walkin_create", "use_pos", "manage_repair_jobs", "manage_sales"],
    edit: ["walkin_edit", "use_pos", "manage_repair_jobs"],
    delete: ["walkin_delete", "manage_repair_jobs"],
    bulkDelete: ["walkin_bulk_delete", "walkin_delete", "manage_repair_jobs"],
    convert: ["walkin_convert_to_ticket", "create_ticket", "manage_repair_jobs"],
    pin: ["walkin_pin", "walkin_edit", "use_pos", "manage_repair_jobs"],
    finalStatus: ["walkin_final_status_change", "walkin_edit", "use_pos", "manage_repair_jobs"],
    import: ["walkin_import", "import_data", "use_pos", "manage_repair_jobs"],
    export: ["walkin_export", "export_reports", "export_csv", "use_pos"],
    followup: ["walkin_followup_create", "walkin_followup_reschedule", "walkin_followup_complete", "walkin_edit", "use_pos", "manage_repair_jobs"],
    followupCancel: ["walkin_followup_cancel", "walkin_edit", "use_pos", "manage_repair_jobs"],
    reportsView: ["walkin_reports_view", "view_reports", "use_pos"],
  },
  lead: {
    view: ["leads_view", "manage_sales"],
    create: ["leads_create", "manage_sales"],
    edit: ["leads_edit", "manage_sales"],
    delete: ["leads_delete", "manage_sales"],
    // First assignment of an owner. `assign` (generic) + manage_sales fallback.
    assign: ["leads_assign", "assign", "manage_sales"],
    // Change an EXISTING owner. leads_assign implies it (assigners can reassign)
    // — but ONLY for leads the user owns/created or, with a see-all key, any
    // visible lead. Changing the owner of someone else's lead (e.g. as its
    // follow-up agent) needs `reassignAny`. Mirrors leads_ownership_guard (0050).
    reassign: ["leads_reassign", "leads_assign", "assign", "manage_sales"],
    reassignAny: ["leads_reassign", "assign", "manage_sales"],
    // Lead Reassignment: change an EXISTING owner / give a follow-up to another
    // agent. GRANULAR key only (no manage_sales fallback) so an admin can turn it
    // off per role; managers/owners get it from the migration seed + defaults.
    reassignAccess: ["leads_reassign_access"],
    stageChange: ["leads_stage_change", "manage_sales"],
    priorityChange: ["leads_priority_change", "manage_sales"],
    pin: ["leads_pin", "leads_edit", "manage_sales"],
    // Work a lead's follow-ups (schedule/complete/cancel). Editing implies it.
    followup: ["leads_followup", "leads_edit", "manage_sales"],
    // Message the people on a lead (Field Manager / Ninja). The DB boundary is
    // chain membership (lead_message_send); this only gates the Sales-side UI.
    message: ["leads_message", "leads_followup", "leads_edit", "manage_sales"],
    // Push a lead straight to a Ticket. Sales (edit/manage_sales) keep it; a
    // view-only Store Manager gets it from the granular key. LOCKSTEP with
    // lead_push_link_ticket() (0148).
    pushToTicket: ["leads_push_to_ticket", "leads_edit", "manage_sales"],
    convert: ["leads_convert", "manage_sales"],
    import: ["leads_import", "import_data", "manage_sales"],
    export: ["leads_export", "export_reports", "manage_sales"],
    // Scope: see every lead in the user's STORE scope (team = store). MUST match
    // the DB's auth_lead_see_all() (migration 0049) so UI = RLS. `manage_sales`
    // is deliberately NOT here — it is a write key, not a visibility key.
    // `leads_performance_view_all` is deliberately NOT here either: it is the
    // shared Agent Performance LEADERBOARD key (a read-only scoreboard), not a
    // lead-row visibility key. A plain Sales Agent may hold it to see the
    // leaderboard, but must still see ONLY their own/assigned leads in the Lead
    // Table. Only true owner/manager keys below grant see-all lead rows. MUST
    // match the DB's auth_lead_see_all() (migration 0076) so UI = RLS.
    viewTeam: ["leads_view_team", "leads_view_all", "view_sales_reports", "view_financial_reports", "manage_reports", "manage_users"],
    // Scope: see every lead in the org/store (own-vs-all record scope).
    viewAll: ["leads_view_all", "view_sales_reports", "view_financial_reports", "manage_reports", "manage_users"],
    // Sales Agent identity marker. Resolve ELIGIBILITY with the exact-key check
    // in lib/sales-agents.ts (never via can(), which honours full_access) — an
    // owner is not a Sales Agent merely because they can do everything.
    salesAgent: ["leads_sales_agent"],
    // Performance views (derived metrics). Own = the caller's leads only.
    performanceOwn: ["leads_performance_view_own", "leads_view", "manage_sales"],
    performanceAll: ["leads_performance_view_all", "leads_view_all", "view_sales_reports", "manage_reports"],
    // Manage the org-level Lead Store Mode (Single/Multi) + Default Lead Store.
    // Granular key first; coarse admin fallbacks preserve existing owner access.
    settings: ["leads_store_mode_manage", "manage_settings", "manage_sales"],
    // Assign Leads (manual intake): create an incoming lead with an initial
    // Sales Agent. Granular key ONLY — deliberately NO manage_sales / leads_assign
    // fallback so it never silently widens existing roles. MUST match the DB
    // guard (leads_ownership_guard / leads_ins in migration 0086).
    assignIntake: ["leads_assign_intake"],
    // Pending Leads queue (unassigned inbound). Separate from assignIntake and
    // from every lead-visibility key. MUST match pending_leads RLS (0086).
    pendingAccess: ["leads_pending_access"],
    // Lead Intelligence Search. MUST match the array gate in lead_search() /
    // lead_repeat_check() (migration 0088): search is always limited to the
    // leads the caller may already see, plus others' leads only with
    // `sharedReference`.
    search: ["leads_search", "leads_view", "manage_sales"],
    // Open/search OTHER agents' permitted leads READ-ONLY. Granular key only —
    // never implied by manage_sales / viewTeam. MUST match lead_search().
    sharedReference: ["leads_shared_reference"],
    // Read a Customer's cross-agent lead history. MUST match
    // lead_reference_get() / lead_customer_history() (migration 0088).
    customerHistory: ["leads_customer_history"],
    // Read-only reference of any kind (open another agent's lead).
    referenceRead: ["leads_shared_reference", "leads_customer_history"],
  },
  deal: {
    // See the Deal page / a lead's deal panel. Submitting a request implies
    // seeing one's own, so create/manage_sales fall back here.
    view: ["deals_view", "deals_view_all", "deals_create", "deals_approve", "manage_sales"],
    // Submit a discount-approval request (Discounted Lead → Deal). A Sales Agent
    // who can create leads can request a deal.
    create: ["deals_create", "leads_create", "manage_sales"],
    // Edit / resubmit one's OWN request (after Changes Requested).
    edit: ["deals_edit", "deals_create", "manage_sales"],
    delete: ["deals_delete", "manage_sales"],
    // Internal approval conversation.
    comment: ["deals_comment", "deals_create", "deals_approve", "manage_sales"],
    // APPROVAL-side authority — SEPARATE from submitting. A Sales Agent does NOT
    // get these by default; only managers/owners (or manage_sales fallback).
    approve: ["deals_approve", "manage_sales"],
    reject: ["deals_reject", "deals_approve", "manage_sales"],
    requestChanges: ["deals_request_changes", "deals_approve", "manage_sales"],
    // See every deal in authorized stores (the Deal queue). Review authority
    // (approve) implies seeing the queue; manage_reports/manage_sales too.
    viewAll: ["deals_view_all", "deals_approve", "manage_sales", "manage_reports"],
    settings: ["deals_settings", "manage_settings"],
  },
  quotation: {
    // See quotations. A Sales Agent who can view/work leads can view
    // quotations; manage_sales / reports keys fall back here.
    view: ["quotations_view", "quotations_create", "leads_view", "manage_sales", "view_sales_reports", "manage_reports"],
    create: ["quotations_create", "manage_sales"],
    send: ["quotations_send", "send_communications", "manage_sales"],
    // See every quotation in authorized stores (owner/manager scope). Without
    // it, a Sales Agent sees only quotations they created / own. Mirrors the
    // lead see-all keys so UI = scope.
    viewAll: ["quotations_view_all", "leads_view_all", "view_sales_reports", "view_financial_reports", "manage_reports", "manage_users"],
    delete: ["quotations_delete", "quotations_create", "manage_sales"],
    convertToInvoice: ["quotations_convert_to_invoice", "create_invoice", "manage_invoices"],
  },
  dashboard: {
    editTargets: ["edit_dashboard_targets", "manage_settings"],
    export: ["export_dashboard", "export_reports", "manage_reports"],
  },
  /* Field Management — Pickup & Drop. Every array here MUST be a SUBSET of the
     matching `auth_has_any([...])` array in migration 0091 (field_jobs_sel /
     _ins / _upd) — UI never grants more than RLS allows. Granular key first,
     coarse fallback after (existing roles keep working). */
  field: {
    /** See the Pickup & Drop workspace + trips. */
    view: ["view_field_jobs", "field_view_all", "manage_field_jobs", "update_pickup", "update_drop"],
    /** Create a Field Assignment (direct or routed from a Lead). */
    create: ["manage_field_jobs", "route_leads"],
    /** Edit trip details (address / device / schedule / location). */
    edit: ["manage_field_jobs"],
    /** Assign / reassign the Field Engineer. */
    assignNinja: ["assign_ninja", "manage_field_jobs"],
    assignFieldManager: ["assign_field_manager", "manage_field_jobs"],
    /** Change status (any leg). Leg-specific keys below. */
    updateStatus: ["manage_field_jobs", "assign_ninja", "field_pickup_status_change", "field_drop_status_change", "update_pickup", "update_drop"],
    advancePickup: ["field_pickup_status_change", "update_pickup", "manage_field_jobs"],
    advanceDrop: ["field_drop_status_change", "update_drop", "manage_field_jobs"],
    /** Cancel a trip (non-destructive). */
    cancel: ["manage_field_jobs"],
    /** See / edit the trip's service location + customer contact details. */
    viewLocation: ["view_field_jobs", "field_view_all", "manage_field_jobs", "update_pickup", "update_drop"],
    editLocation: ["manage_field_jobs"],
    /** Dashboards + reports. Team/store dashboards need the field-wide scope. */
    dashboard: ["view_field_reports", "field_view_all", "manage_field_jobs"],
    reports: ["view_field_reports", "field_view_all", "manage_field_jobs"],
    /** Cross-engineer (team) visibility: every trip in the authorised stores. */
    viewAll: ["field_view_all", "manage_field_jobs"],
    /** Ninja live location + Live Operations Map. LOCKSTEP with auth_field_location_viewer() (0098). */
    liveLocation: ["field_live_location_view", "manage_field_jobs", "assign_ninja", "field_view_all"],
    /** Salary + incentives of every Field Engineer. LOCKSTEP with field_pay_reader() / field_pay_manager() (0115). No coarse fallback on purpose. */
    payView: ["field_pay_view", "field_pay_manage"],
    payManage: ["field_pay_manage"],
    /** Push a trip straight to a repair Ticket. LOCKSTEP with the ticket page gate. */
    pushToTicket: ["field_push_to_ticket", "manage_field_jobs"],
    /** Confirm store receipt / release a repaired device (store reception). */
    storeHandoff: ["receive_store_handoff", "manage_field_jobs"],
  },
  expense: {
    view: ["view_expenses", "view_financial_reports"],
    create: ["create_expense", "manage_payments"],
    edit: ["edit_expense", "manage_payments"],
    delete: ["delete_expense", "manage_payments"],
  },
  /* Work Session & Productivity (Attendance). Three concepts stay separate:
     Online Presence (existing), Work Status (derived from the open session),
     Work Session (persisted records). Granular key(s) first, coarse
     `manage_attendance`/reports fallbacks after; `full_access`/`*` implied by
     can(). The `viewTeam`/`viewAll` fallback arrays MUST stay in lockstep with
     the RLS `auth_has_any([...])` owner-key array in `auth_work_sessions_see`
     (migration 0075) — drop/add `view_sales_reports`/`manage_reports` from both
     together. */
  workSession: {
    // See & operate one's OWN productivity. Any owner/team key implies it, plus
    // the coarse HR fallback so an attendance manager sees their own too.
    viewOwn: ["work_sessions_view_own", "work_sessions_view_team", "work_sessions_view_all", "manage_attendance"],
    // Team (store-scoped) owner report.
    viewTeam: ["work_sessions_view_team", "work_sessions_view_all", "manage_attendance", "view_sales_reports", "manage_reports"],
    // All eligible Sales Agents (authorized stores) — owner report + export.
    viewAll: ["work_sessions_view_all", "manage_attendance", "view_sales_reports", "manage_reports"],
    // Review / correct a completed or interrupted session (append-only).
    correct: ["work_sessions_correct", "manage_attendance"],
  },
  /* Purchase Returns (vendor_return v2). Granular key first, then the coarse purchasing keys so existing roles keep access.
     CAP ↔ DB lockstep: `vr_key_ok()` in migration 0138 must list the same arrays. */
  /* Cash & Bank. CAP ↔ DB lockstep: cb_key_ok() in migration 0168 lists the same arrays. No new permission key:
     it rides on the existing finance keys. `post` (record a customer payment / expense into the books) is DB-only. */
  cashBank: {
    view: ["view_financial_reports", "manage_payments"],
    manage: ["manage_payments"],
  },
  /* Employee attendance (CRM login time + manual marks). CAP ↔ DB lockstep: att_key_ok() in migration 0172 lists the same arrays. */
  attendance: {
    view: ["work_sessions_view_team", "work_sessions_view_all", "manage_attendance"],
    mark: ["manage_attendance"],
  },
  /* Employee directory: who may add / edit the HR profile (the staff API enforces the same keys). */
  employees: {
    add: ["add_user", "create_users", "manage_users"],
    edit: ["edit_users", "manage_users"],
  },
  /* Employee ledger (salary, advances, loans). CAP ↔ DB lockstep: el_key_ok() in migration 0171 lists the same arrays. */
  employeeLedger: {
    view: ["view_financial_reports", "manage_payments", "manage_users"],
    manage: ["manage_payments"],
  },
  /* Supplier payables. CAP ↔ DB lockstep: pay_key_ok() in migration 0139 lists the same arrays. */
  payables: {
    view: ["payables_view", "payables_record", "payables_pay", "payables_void", "view_financial_reports", "manage_purchases", "manage_inventory", "manage_payments"],
    record: ["payables_record", "manage_purchases", "manage_inventory", "manage_payments"],
    pay: ["payables_pay", "manage_payments", "manage_inventory"],
    void: ["payables_void", "manage_inventory", "manage_payments"],
  },
  vendorReturn: {
    view: ["vendor_returns_create", "vendor_returns_approve", "vendor_returns_dispatch", "vendor_returns_settle", "vendor_returns_cancel", "manage_purchases", "manage_inventory"],
    create: ["vendor_returns_create", "manage_purchases", "manage_inventory"],
    approve: ["vendor_returns_approve", "approve_inventory", "manage_inventory"],
    dispatch: ["vendor_returns_dispatch", "manage_purchases", "manage_inventory"],
    settle: ["vendor_returns_settle", "manage_purchases", "manage_inventory"],
    cancel: ["vendor_returns_cancel", "manage_purchases", "manage_inventory"],
  },
  /* Loss & Damage — GRANULAR ONLY (no coarse manage_inventory fallback) so every step can be turned
     off per role in Roles & Permissions. Migration 0126 seeds existing inventory roles so nobody
     loses access today. Money figures stay behind CAP.sensitive.viewCost.
     CAP ↔ DB lockstep: the `auth_has_any` arrays in `inv_doc_allowed` and `loss_damage_guard`
     (migration 0126) must list the same keys. */
  lossDamage: {
    view: ["loss_damage_view", "loss_damage_reports", "loss_damage_report", "loss_damage_verify", "loss_damage_approve", "loss_damage_reject"],
    reports: ["loss_damage_reports"],
    report: ["loss_damage_report"],
    export: ["loss_damage_export"],
    // Verify = confirm the physical count + cost. Investigate also needs it.
    verify: ["loss_damage_verify"],
    // Approve = write stock off, quarantine for repair, or restore a repaired part.
    approve: ["loss_damage_approve"],
    reject: ["loss_damage_reject"],
  },
  /* Stock Audit — GRANULAR ONLY (no coarse manage_inventory fallback) so counting, reviewing and approving
     can each be switched off per role. Migration 0128 seeds existing inventory roles.
     CAP ↔ DB lockstep: the `auth_has_any` arrays in `inv_doc_allowed` and `stock_audit_guard` (0128) list the same keys. */
  stockAudit: {
    view: ["stock_audit_view", "stock_audit_reports", "stock_audit_create", "stock_audit_count", "stock_audit_review", "stock_audit_approve", "stock_audit_approve_high", "stock_audit_cancel"],
    reports: ["stock_audit_reports"],
    create: ["stock_audit_create"],
    count: ["stock_audit_count"],
    seeSystemQty: ["stock_audit_see_system_qty"],
    export: ["stock_audit_export"],
    review: ["stock_audit_review"],
    approve: ["stock_audit_approve", "stock_audit_approve_high"],
    approveHigh: ["stock_audit_approve_high"],
    cancel: ["stock_audit_cancel"],
  },
} satisfies Record<string, Record<string, PermissionKey[]>>;

/** True when the caller's `can()` grants ANY of the keys for an action.
 *  `full_access` / `*` are already handled inside `can` (checkGrantedPermission). */
export function allow(can: (k: PermissionKey) => boolean, keys: PermissionKey[]): boolean {
  return keys.some(can);
}
