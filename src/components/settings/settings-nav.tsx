"use client";

import { useState, useMemo } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { withOrigin } from "@/lib/settings-origin";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search, ChevronDown, Building2, CreditCard,
  Package, Ticket, FileText, UserCheck, Plug, Bell, Settings2,
  ShieldCheck, Truck, Footprints, Tags, Target,
} from "lucide-react";
import { usePermissions } from "@/lib/permissions-context";
import { allow } from "@/lib/capabilities";
import { CAP } from "@/lib/capabilities";
import type { PermissionKey } from "@/lib/permissions";

/* ─── Navigation Structure ───────────────────────────────────────────── */

/** Optional `anyOf` gates a nav item on holding at least one of the keys.
 *  Items without `anyOf` are always visible (their own page/RLS still guards
 *  any privileged action inside). */
type NavChild = { label: string; href: string; anyOf?: PermissionKey[] };
type NavSection = { id: string; label: string; icon: any; anyOf?: PermissionKey[]; children: NavChild[] };

const SETTINGS_NAV: NavSection[] = [
  // NOTE: Personal "Account" (Profile / Active Sessions / Billing) has moved to
  // the global My Account page (/account), reachable from the top-right profile
  // menu by EVERY authenticated user — see the `my-account` steering standard.
  // It is intentionally no longer a Settings section (that avoids a duplicate
  // account UI and keeps Settings for organization-level configuration).
  {
    id: "store", label: "Store", icon: Building2,
    children: [
      { label: "Store Information", href: "/settings/store" },
      { label: "Store Configuration", href: "/settings/store/configuration" },
      { label: "Printing", href: "/settings/store/printing" },
      { label: "Expenses", href: "/settings/store/expenses" },
    ],
  },
  {
    id: "financial", label: "Financial", icon: CreditCard,
    children: [
      { label: "Currency", href: "/settings/financial/currency" },
      { label: "Tax", href: "/settings/financial/tax" },
      { label: "Accounting", href: "/settings/financial/accounting" },
    ],
  },
  {
    id: "inventory", label: "Inventory", icon: Package,
    children: [
      { label: "Inventory Settings", href: "/settings/inventory/general" },
      { label: "Item Lists", href: "/settings/inventory/lists" },
      { label: "Barcode", href: "/settings/inventory/barcode" },
    ],
  },
  {
    // Price List is its own top-level section (moved out of Inventory). Same
    // page/content, just surfaced as a standalone section in the Settings nav.
    id: "price-list", label: "Price List", icon: Tags,
    children: [
      { label: "Price List Settings", href: "/settings/inventory/price-lists" },
    ],
  },
  {
    id: "tickets", label: "Tickets", icon: Ticket,
    children: [
      { label: "Ticket Settings", href: "/settings/tickets/general" },
      { label: "Quality Check", href: "/settings/tickets/qc" },
      { label: "Workflow", href: "/settings/tickets/workflow" },
      { label: "Assigned & Options", href: "/settings/tickets/assigned" },
      { label: "Device Categories", href: "/settings/categories" },
      { label: "Device Colours", href: "/settings/colours" },
    ],
  },
  {
    // Lead Management settings — moved here from the Leads module sidebar so
    // every setting lives in ONE place. (Lead Store Mode + first-response SLA
    // stay in Store Information: they are store-level configuration.)
    id: "leads", label: "Leads", icon: Target,
    children: [
      { label: "Lead Form Options", href: "/settings/leads/form-edit" },
      { label: "Productivity", href: "/settings/leads/productivity" },
      { label: "Lead Store Mode & SLA", href: "/settings/store" },
    ],
  },
  {
    id: "walk-in", label: "Walk-In", icon: Footprints,
    children: [
      { label: "Sources & Assignment", href: "/settings/walk-in" },
    ],
  },
  {
    id: "field", label: "Field", icon: Truck,
    children: [
      { label: "Assignment Rules", href: "/settings/field" },
    ],
  },
  {
    id: "invoice", label: "Invoice", icon: FileText,
    children: [
      { label: "Invoice Settings", href: "/settings/invoice/general" },
      { label: "Numbering", href: "/settings/invoice/numbering" },
      { label: "Tax", href: "/settings/invoice/tax" },
      { label: "Payment", href: "/settings/invoice/payment" },
      { label: "Refunds", href: "/settings/invoice/refunds" },
    ],
  },
  {
    id: "customers", label: "Customers", icon: UserCheck,
    children: [
      // The operational Customer Master is a standalone /customers page. It is
      // intentionally NOT surfaced in the Shop workspace nav — the only entry
      // point is here (Settings → Customers), and its Back button returns to
      // this section. Settings otherwise keeps only the CONFIG surfaces.
      { label: "Customer Master", href: "/customers" },
      { label: "Customer Groups", href: "/settings/customers/groups" },
      { label: "Loyalty", href: "/settings/customers/loyalty" },
    ],
  },
  {
    id: "integrations", label: "Integrations", icon: Plug,
    children: [
      { label: "API", href: "/settings/integrations/api" },
      { label: "Email", href: "/settings/integrations/email" },
      { label: "SMS", href: "/settings/integrations/sms" },
      { label: "WhatsApp", href: "/settings/integrations/whatsapp" },
      { label: "Google", href: "/settings/integrations/google" },
    ],
  },
  {
    id: "notifications", label: "Notifications", icon: Bell,
    children: [
      { label: "Email", href: "/settings/notifications/email" },
      { label: "SMS", href: "/settings/notifications/sms" },
      { label: "Push", href: "/settings/notifications/push" },
      { label: "Walk-In Sound", href: "/settings/notifications/walk-in" },
    ],
  },
  {
    id: "system", label: "System", icon: Settings2,
    children: [
      { label: "Language", href: "/settings/system/language" },
      { label: "Time Zone", href: "/settings/system/timezone" },
      { label: "Backup", href: "/settings/system/backup" },
      { label: "Preferences", href: "/settings/system/preferences" },
      { label: "Module Access", href: "/settings/module-access" },
      { label: "Branches", href: "/settings/branches" },
      { label: "Dashboard", href: "/settings/dashboard" },
      // Deleted tickets / invoices / walk-ins / leads. OFF by default — only
      // roles granted the Trash Bin permission see this entry.
      { label: "Trash Bin", href: "/settings/system/trash", anyOf: CAP.settings.trashView as PermissionKey[] },
    ],
  },
  {
    // Section shows when the user can EITHER manage roles OR add users. The two
    // children are gated independently: a delegate with Add User (but not
    // Manage Roles & Permissions) sees only "Add User".
    id: "roles", label: "Roles & Permissions", icon: ShieldCheck,
    anyOf: [...CAP.admin.manageRoles, ...CAP.admin.addUser] as PermissionKey[],
    children: [
      { label: "Roles & Permissions", href: "/settings/roles-permissions", anyOf: CAP.admin.manageRoles as PermissionKey[] },
      { label: "Add User", href: "/settings/roles-permissions/add-user", anyOf: CAP.admin.addUser as PermissionKey[] },
    ],
  },
];

/* ─── Component ──────────────────────────────────────────────────────── */

export function SettingsNav({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { can } = usePermissions();

  // Permission-aware view of the nav: drop children the user can't access and
  // hide any section that ends up empty or is gated and denied. Items with no
  // `anyOf` are always kept.
  const visibleNav = useMemo(() => {
    return SETTINGS_NAV
      .filter((section) => !section.anyOf || allow(can, section.anyOf))
      .map((section) => ({
        ...section,
        children: section.children.filter((c) => !c.anyOf || allow(can, c.anyOf)),
      }))
      .filter((section) => section.children.length > 0);
  }, [can]);
  // Preserve the originating module across Settings-internal navigation so the
  // "← Back to <Module>" control keeps pointing at the right place.
  const fromKey = searchParams.get("from");
  const [search, setSearch] = useState("");

  // Determine which section is active based on path
  const activeSection = useMemo(() => {
    for (const section of visibleNav) {
      if (section.children.some((c) => pathname === c.href || pathname.startsWith(c.href + "/"))) {
        return section.id;
      }
    }
    // Default to store
    return "store";
  }, [pathname, visibleNav]);

  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    init[activeSection] = true;
    return init;
  });

  const toggleSection = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Filter sections by search (over the permission-filtered nav)
  const filteredNav = useMemo(() => {
    if (!search.trim()) return visibleNav;
    const q = search.toLowerCase();
    return visibleNav.map((section) => {
      const matchedChildren = section.children.filter(
        (c) => c.label.toLowerCase().includes(q) || section.label.toLowerCase().includes(q)
      );
      if (matchedChildren.length === 0 && !section.label.toLowerCase().includes(q)) return null;
      return { ...section, children: matchedChildren.length > 0 ? matchedChildren : section.children };
    }).filter(Boolean) as NavSection[];
  }, [search]);

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-5 pt-6 pb-4">
        <h2 className="font-display text-xl font-bold tracking-tight">Settings</h2>
        <p className="text-[12px] text-muted-foreground mt-1">Manage your workspace</p>
      </div>

      {/* Search */}
      <div className="px-5 pb-5">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search settings..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-9 rounded-lg border border-border bg-muted/50 pl-9 pr-3 text-[13px] placeholder:text-muted-foreground transition focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15 focus:outline-none"
          />
        </div>
      </div>

      {/* Navigation accordion */}
      <nav className="flex-1 overflow-y-auto px-3 pb-6">
        {filteredNav.map((section) => {
          const Icon = section.icon;
          const isExpanded = expanded[section.id] || (search.trim().length > 0);
          const hasActive = section.children.some((c) => pathname === c.href || pathname.startsWith(c.href + "/"));

          return (
            <div key={section.id} className="mb-1">
              {/* Section header */}
              <button
                onClick={() => toggleSection(section.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                  hasActive ? "text-[#4361EE]" : "text-foreground hover:bg-muted/60"
                }`}
              >
                <Icon className={`h-[18px] w-[18px] shrink-0 ${hasActive ? "text-[#4361EE]" : "text-muted-foreground"}`} />
                <span className="flex-1 text-[14px] font-semibold">{section.label}</span>
                <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
              </button>

              {/* Children */}
              <AnimatePresence initial={false}>
                {isExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="pl-[30px] py-1 space-y-0.5">
                      {section.children.map((child) => {
                        const isActive = pathname === child.href || pathname.startsWith(child.href + "/");
                        return (
                          <Link
                            key={child.href}
                            href={withOrigin(child.href, fromKey)}
                            onClick={onNavigate}
                            className={`block rounded-md px-3 py-2 text-[13px] transition-colors ${
                              isActive
                                ? "bg-[#4361EE]/8 text-[#4361EE] font-medium"
                                : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                            }`}
                          >
                            {child.label}
                          </Link>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </nav>
    </div>
  );
}
