"use client";

import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useStore } from "@/lib/store";
import type { Ticket, TicketStatus } from "@/lib/mock-data";
import type { Invoice, InvoiceStatus, WalkIn, WalkInStatus } from "@/lib/mock-data";
import { walkInDisplayId } from "@/lib/walk-in-data";

/* ─── Search Scope ───────────────────────────────────────────────────── */

export type SearchScope = "tickets" | "walkins" | "invoices" | "settings";

export const SEARCH_SCOPES: { id: SearchScope; label: string }[] = [
  { id: "tickets", label: "Tickets" },
  { id: "invoices", label: "Invoices" },
  { id: "walkins", label: "Walk-Ins" },
  { id: "settings", label: "Settings" },
];

/* ─── Result Types ───────────────────────────────────────────────────── */

export type TicketResult = {
  type: "ticket";
  id: string;
  /** Human-readable ticket number for display; `id` stays the routing key. */
  displayId?: string;
  customer: string;
  phone: string;
  device: string;
  model: string;
  issue: string;
  status: TicketStatus;
  amount: number;
  dueDate?: string;
  imei?: string;
  href: string;
};

export type WalkInResult = {
  type: "walkin";
  id: string;
  /** Human-readable walk-in number (WK-001). `id` stays the routing key. */
  displayId: string;
  customer: string;
  phone: string;
  model: string;
  issue: string;
  source: string;
  status: WalkInStatus;
  date: string;
  href: string;
};
export type InvoiceResult = {
  type: "invoice";
  id: string;
  /** Human-readable linked ticket number (T-045), or empty when unlinked. */
  linkedTicketNo: string;
  customer: string;
  phone: string;
  invoiceType: string;
  category?: string;
  amount: number;
  status: InvoiceStatus;
  href: string;
};

export type SettingsResult = {
  type: "settings";
  id: string;
  label: string;
  section: string;
  description: string;
  href: string;
};

export type SearchResult = TicketResult | WalkInResult | InvoiceResult | SettingsResult;

/* ─── Settings Data ──────────────────────────────────────────────────── */

type SettingsEntry = { label: string; section: string; description: string; href: string };

const SETTINGS_ENTRIES: SettingsEntry[] = [
  { label: "My Account", section: "Account", description: "Profile, active sessions and billing", href: "/account" },
  { label: "Store Information", section: "Store", description: "Store name, logo, contact and address", href: "/settings/store" },
  { label: "Store Configuration", section: "Store", description: "Create and manage stores and store logins", href: "/settings/store/configuration" },
  { label: "Printing", section: "Store", description: "Store, ticket & invoice print terms, warranty, footer", href: "/settings/store/printing" },
  { label: "Expenses", section: "Store", description: "Expense categories", href: "/settings/store/expenses" },
  { label: "Billing & Plan", section: "Store", description: "Current plan, usage and upgrade", href: "/settings/store/billing" },
  { label: "Currency & Format", section: "Financial", description: "Currency and decimal places for amounts", href: "/settings/financial/currency" },
  { label: "Tax & GST", section: "Financial", description: "GSTIN, HSN code and GST rates", href: "/settings/financial/tax" },
  { label: "Accounting", section: "Financial", description: "Cash drawer or bank for each payment mode", href: "/settings/financial/accounting" },
  { label: "Inventory Settings", section: "Inventory", description: "Stock rules and new-item defaults", href: "/settings/inventory/general" },
  { label: "Item Lists", section: "Inventory", description: "Units, categories and other inventory lists", href: "/settings/inventory/lists" },
  { label: "Barcode & Labels", section: "Inventory", description: "Default label size and paper", href: "/settings/inventory/barcode" },
  { label: "Price List", section: "Price List", description: "Device catalog and price list settings", href: "/settings/inventory/price-lists" },
  { label: "Ticket Settings", section: "Tickets", description: "Ticket columns, status colours, terms", href: "/settings/tickets/general" },
  { label: "Quality Check", section: "Tickets", description: "Quality control checklists and inspection items", href: "/settings/tickets/qc" },
  { label: "Workflow", section: "Tickets", description: "Default status and resolution time", href: "/settings/tickets/workflow" },
  { label: "Assigned By & To", section: "Tickets", description: "Assignment and dropdown options", href: "/settings/tickets/assigned" },
  { label: "Device Categories", section: "Tickets", description: "Device types and categories", href: "/settings/categories" },
  { label: "Device Colours", section: "Tickets", description: "Colours offered on tickets", href: "/settings/colours" },
  { label: "Lead Form Options", section: "Leads", description: "Dropdown values on the Lead Form", href: "/settings/leads/form-edit" },
  { label: "Lead Productivity", section: "Leads", description: "Break reminder for sales agents", href: "/settings/leads/productivity" },
  { label: "Lead Store Mode & SLA", section: "Leads", description: "Single or multi-store leads, first-response SLA", href: "/settings/leads/store-mode" },
  { label: "Walk-In Sources", section: "Walk-In", description: "Walk-in sources and sales assignment rule", href: "/settings/walk-in" },
  { label: "Walk-In Notification Sound", section: "Walk-In", description: "Sound for walk-in follow-up alerts", href: "/settings/notifications/walk-in" },
  { label: "Field Assignment Rules", section: "Field", description: "Accept time and store locations", href: "/settings/field" },
  { label: "Invoice Settings", section: "Invoice", description: "Invoice defaults and status colours", href: "/settings/invoice/general" },
  { label: "Invoice Numbering", section: "Invoice", description: "Retail and business series", href: "/settings/invoice/numbering" },
  { label: "Invoice Payment", section: "Invoice", description: "Payment modes and default", href: "/settings/invoice/payment" },
  { label: "Invoice Refunds", section: "Invoice", description: "Refund reasons, approval and restock rules", href: "/settings/invoice/refunds" },
  { label: "Customer Master", section: "Customers", description: "Customer records", href: "/customers" },
  { label: "Customer Groups", section: "Customers", description: "Segment customers into groups", href: "/settings/customers/groups" },
  { label: "Loyalty", section: "Customers", description: "Loyalty program and rewards", href: "/settings/customers/loyalty" },
  { label: "Email", section: "Integrations", description: "Customer emails, reply-to, signature, test email", href: "/settings/integrations/email" },
  { label: "WhatsApp", section: "Integrations", description: "WhatsApp message templates and country code", href: "/settings/integrations/whatsapp" },
  { label: "Google", section: "Integrations", description: "Google review link for happy customers", href: "/settings/integrations/google" },
  { label: "Alerts", section: "Notifications", description: "Choose which alerts reach your bell", href: "/settings/notifications/alerts" },
  { label: "Desktop Notifications", section: "Notifications", description: "Browser pop-ups for new alerts", href: "/settings/notifications/push" },
  { label: "Date & Time", section: "System", description: "Time zone and 12/24-hour clock", href: "/settings/system/timezone" },
  { label: "Backup & Export", section: "System", description: "Download your records as Excel", href: "/settings/system/backup" },
  { label: "Preferences", section: "System", description: "Light/dark theme, sidebar and header colours", href: "/settings/system/preferences" },
  { label: "Dashboard", section: "System", description: "Dashboard layout and widgets", href: "/settings/dashboard" },
  { label: "Trash Bin", section: "System", description: "Restore deleted records", href: "/settings/system/trash" },
  { label: "Roles & Permissions", section: "Roles & Permissions", description: "Manage roles, permissions and users", href: "/settings/roles-permissions" },
  { label: "Add User", section: "Roles & Permissions", description: "Create a staff member and login", href: "/settings/roles-permissions/add-user" },
];

/* ─── Search Providers ───────────────────────────────────────────────── */

function searchTickets(tickets: Ticket[], query: string): TicketResult[] {
  const q = query.toLowerCase();
  const results: TicketResult[] = [];

  for (const t of tickets) {
    // Build a searchable string from EVERY meaningful ticket field so a user
    // can find a ticket by anything recorded on it — not just the customer /
    // device basics. This includes the contact's company name, email, address,
    // GST number, assigned technician, parts, and full per-device details.
    const items = t.items?.map((i) => [i.serial, i.device, i.model, i.issue, i.service].filter(Boolean).join(" ")).join(" ") || "";
    const deviceInfo = t.devices
      ?.map((d) =>
        [
          d.brand, d.model, d.category, d.type, d.imei, d.issue, d.description,
          d.jobType, d.source, d.assignedBy, d.assignedTo, d.accessories,
          d.notes, d.deviceColour, d.warranty,
          // parts on each device
          ...(d.parts?.map((p) => `${p.name} ${p.sku}`) ?? []),
        ].filter(Boolean).join(" "),
      )
      .join(" ") || "";
    // Top-level parts (legacy / single-device tickets)
    const partsInfo = t.parts?.map((p) => `${p.name} ${p.sku}`).join(" ") || "";

    const searchable = [
      t.ticketNo, t.id, t.customer, t.phone, t.email, t.company,
      t.address, t.source, t.device, t.model, t.issue, t.service,
      t.technician, t.priority, t.status, t.customerType, t.gstNumber,
      t.internalNotes, t.warrantyIssue, t.parentTicketNo,
      items, deviceInfo, partsInfo,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    if (searchable.includes(q)) {
      results.push({
        type: "ticket",
        id: t.id,
        displayId: t.ticketNo ?? t.id,
        customer: t.customer,
        phone: t.phone,
        device: t.device,
        model: t.model,
        issue: t.issue,
        status: t.status,
        amount: t.amount,
        dueDate: t.dueDate,
        imei: t.items?.[0]?.serial || t.devices?.[0]?.imei || undefined,
        href: `/tickets/${t.id}`,
      });
    }
    if (results.length >= 20) break;
  }

  return results;
}

function searchWalkIns(walkIns: WalkIn[], query: string): WalkInResult[] {
  const q = query.toLowerCase();
  const results: WalkInResult[] = [];
  for (const w of walkIns) {
    const displayId = walkInDisplayId(w);
    const deviceInfo = w.devices
      ?.map((d) => [d.model, d.brand, d.category, d.issue].filter(Boolean).join(" "))
      .join(" ") || "";
    const searchable = [
      displayId, w.id, w.customer, w.phone, w.altPhone, w.email,
      w.source, w.category, w.model, w.issue, (w.reasons || []).join(" "),
      w.salesPersonName, w.status, w.customerComments, w.notes,
      deviceInfo,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (searchable.includes(q)) {
      results.push({
        type: "walkin",
        id: w.id,
        displayId,
        customer: w.customer,
        phone: w.phone,
        model: w.model,
        issue: w.issue ?? "",
        source: w.source,
        status: w.status,
        date: w.date,
        href: `/walk-in`,
      });
    }
    if (results.length >= 20) break;
  }
  return results;
}
function searchInvoices(invoices: Invoice[], query: string, tickets: Ticket[]): InvoiceResult[] {
  const q = query.toLowerCase();
  const results: InvoiceResult[] = [];
  // Resolve an invoice's linked ticket (stored as the ticket's primary key) to
  // its human-readable number (T-045) for search + display.
  const ticketNoById = new Map<string, string>();
  for (const t of tickets) ticketNoById.set(t.id, t.ticketNo ?? t.id);

  for (const inv of invoices) {
    const linkedTicketNo = inv.ticketId ? (ticketNoById.get(inv.ticketId) ?? inv.ticketId) : "";
    const searchable = [
      inv.id, linkedTicketNo, inv.customer, inv.phone, inv.email, inv.company,
      inv.invoiceType, inv.serviceCategory, inv.status, inv.total,
      inv.gstNumber, inv.employee, inv.paymentMode, inv.notes,
    ]
      .filter((v) => v !== undefined && v !== null && v !== "")
      .join(" ")
      .toLowerCase();

    if (searchable.includes(q)) {
      results.push({
        type: "invoice",
        id: inv.id,
        linkedTicketNo,
        customer: inv.customer,
        phone: inv.phone,
        invoiceType: inv.invoiceType,
        category: inv.serviceCategory,
        amount: inv.total,
        status: inv.status,
        href: `/invoice/${inv.id}`,
      });
    }
    if (results.length >= 20) break;
  }

  return results;
}

function searchSettings(query: string): SettingsResult[] {
  const q = query.toLowerCase();
  const results: SettingsResult[] = [];

  for (const entry of SETTINGS_ENTRIES) {
    const searchable = `${entry.label} ${entry.section} ${entry.description}`.toLowerCase();
    if (searchable.includes(q)) {
      results.push({
        type: "settings",
        id: entry.href,
        label: entry.label,
        section: entry.section,
        description: entry.description,
        href: entry.href,
      });
    }
    if (results.length >= 15) break;
  }

  return results;
}

/* ─── Hook ───────────────────────────────────────────────────────────── */

export function useUniversalSearch() {
  const { tickets, invoices, walkIns } = useStore();
  const [scope, setScope] = useState<SearchScope>("tickets");
  const [query, setQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [debouncedQuery, setDebouncedQuery] = useState("");

  // Debounce the query (250ms)
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!query.trim()) {
      setDebouncedQuery("");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    debounceRef.current = setTimeout(() => {
      setDebouncedQuery(query.trim());
      setIsLoading(false);
    }, 250);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  const results: SearchResult[] = useMemo(() => {
    if (!debouncedQuery) return [];

    switch (scope) {
      case "tickets":
        return searchTickets(tickets, debouncedQuery);
      case "walkins":
        return searchWalkIns(walkIns, debouncedQuery);
      case "invoices":
        return searchInvoices(invoices, debouncedQuery, tickets);
      case "settings":
        return searchSettings(debouncedQuery);
      default:
        return [];
    }
  }, [scope, debouncedQuery, tickets, invoices, walkIns]);

  const resetSearch = useCallback(() => {
    setQuery("");
    setDebouncedQuery("");
  }, []);

  return {
    scope,
    setScope,
    query,
    setQuery,
    results,
    isLoading,
    resetSearch,
  };
}
