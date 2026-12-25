"use client";

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { withOrigin } from "@/lib/settings-origin";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search, ChevronDown, Building2,
  Package, Ticket, FileText, UserCheck, Settings2, Wallet, Plug, Bell,
  ShieldCheck, Truck, Footprints, Tags, Target,
} from "lucide-react";
import { usePermissions } from "@/lib/permissions-context";
import { useCompanyAccess } from "@/components/company/company-access";
import { allow } from "@/lib/capabilities";
import { CAP } from "@/lib/capabilities";
import type { PermissionKey } from "@/lib/permissions";

/* ─── Navigation Structure ───────────────────────────────────────────── */

/** Optional `anyOf` gates a nav item on holding at least one of the keys.
 *  Items without `anyOf` are always visible (their own page/RLS still guards
 *  any privileged action inside). */
/** `platformOnly` items show only to RepairOX platform admins (platform_admins
 *  table), never to a client company — not even its owner. */
type NavChild = { label: string; href: string; anyOf?: PermissionKey[]; platformOnly?: boolean };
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
      { label: "Billing & Plan", href: "/settings/store/billing", anyOf: CAP.account.billing as PermissionKey[] },
      // Every client company on RepairOX: create companies, trials, plans, suspend.
      { label: "Companies (clients)", href: "/platform", platformOnly: true },
    ],
  },
  {
    id: "financial", label: "Financial", icon: Wallet,
    children: [
      { label: "Currency & Format", href: "/settings/financial/currency" },
      { label: "Tax & GST", href: "/settings/financial/tax" },
      { label: "Accounting", href: "/settings/financial/accounting" },
    ],
  },
  {
    id: "inventory", label: "Inventory", icon: Package,
    children: [
      { label: "Inventory Settings", href: "/settings/inventory/general" },
      { label: "Item Lists", href: "/settings/inventory/lists" },
      { label: "Barcode & Labels", href: "/settings/inventory/barcode" },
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
      { label: "Store Mode & SLA", href: "/settings/leads/store-mode" },
    ],
  },
  {
    id: "walk-in", label: "Walk-In", icon: Footprints,
    children: [
      { label: "Sources & Assignment", href: "/settings/walk-in" },
      { label: "Notification Sound", href: "/settings/notifications/walk-in" },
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
      { label: "Email", href: "/settings/integrations/email" },
      { label: "WhatsApp", href: "/settings/integrations/whatsapp" },
      { label: "Google", href: "/settings/integrations/google" },
    ],
  },
  {
    // Personal: every user tunes their own alerts.
    id: "notifications", label: "Notifications", icon: Bell,
    children: [
      { label: "Alerts", href: "/settings/notifications/alerts" },
      { label: "Desktop Notifications", href: "/settings/notifications/push" },
    ],
  },
  {
    id: "system", label: "System", icon: Settings2,
    children: [
      { label: "Date & Time", href: "/settings/system/timezone" },
      { label: "Preferences", href: "/settings/system/preferences" },
      { label: "Dashboard", href: "/settings/dashboard" },
      { label: "Backup & Export", href: "/settings/system/backup", anyOf: CAP.settings.backup as PermissionKey[] },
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
  const { access: companyAccess } = useCompanyAccess();
  const isPlatformAdmin = !!companyAccess?.isPlatformAdmin;

  // Permission-aware view of the nav: drop children the user can't access and
  // hide any section that ends up empty or is gated and denied. Items with no
  // `anyOf` are always kept.
  const visibleNav = useMemo(() => {
    return SETTINGS_NAV
      .filter((section) => !section.anyOf || allow(can, section.anyOf))
      .map((section) => ({
        ...section,
        children: section.children.filter((c) => (!c.platformOnly || isPlatformAdmin) && (!c.anyOf || allow(can, c.anyOf))),
      }))
      .filter((section) => section.children.length > 0);
  }, [can, isPlatformAdmin]);
  // Preserve the originating module across Settings-internal navigation so the
  // "← Back to <Module>" control keeps pointing at the right place.
  const fromKey = searchParams.get("from");
  const [search, setSearch] = useState("");

  // ONE active item: the child whose href is the LONGEST match for the current
  // path. Prefix matching alone lit up several items at once (e.g. "Roles &
  // Permissions" stayed active on /settings/roles-permissions/add-user, and
  // "Store Information" on every /settings/store/* page).
  const active = useMemo(() => {
    let best: { sectionId: string; href: string } | null = null;
    for (const section of SETTINGS_NAV) {
      for (const c of section.children) {
        const hit = pathname === c.href || pathname.startsWith(c.href + "/");
        if (hit && (!best || c.href.length > best.href.length)) best = { sectionId: section.id, href: c.href };
      }
    }
    return best;
  }, [pathname]);
  const activeSection = active?.sectionId ?? "store";
  const activeHref = active?.href ?? "";
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    init[activeSection] = true;
    return init;
  });

  // Opening a page from elsewhere (search, links) expands its section.
  useEffect(() => {
    setExpanded((prev) => (prev[activeSection] ? prev : { ...prev, [activeSection]: true }));
  }, [activeSection]);
  // Scroll the nav so a just-opened section is fully in view (or, if it is taller
  // than the nav, so its header sits at the top). Runs after the 200ms open animation.
  const navRef = useRef<HTMLElement | null>(null);
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const revealSection = useCallback((id: string) => {
    window.setTimeout(() => {
      const nav = navRef.current;
      const el = sectionRefs.current[id];
      if (!nav || !el) return;
      const n = nav.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const pad = 8;
      let delta = 0;
      if (r.top < n.top + pad) delta = r.top - n.top - pad;
      else if (r.bottom > n.bottom - pad) delta = Math.min(r.bottom - n.bottom + pad, r.top - n.top - pad);
      if (Math.abs(delta) > 1) nav.scrollBy({ top: delta, behavior: "smooth" });
    }, 230);
  }, []);
  const toggleSection = (id: string) => {
    const opening = !expanded[id];
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
    if (opening) revealSection(id);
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
  }, [search, visibleNav]);

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="px-5 pb-4 pt-6">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] text-white shadow-sm">
            <Settings2 className="h-4.5 w-4.5" />
          </span>
          <div>
            <h2 className="font-display text-lg font-bold leading-tight tracking-tight">Settings</h2>
            <p className="text-[11.5px] text-muted-foreground">Configure how your business runs</p>
          </div>
        </div>
      </div>
      {/* Search */}
      <div className="px-5 pb-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search settings pages…"
            aria-label="Search settings pages"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-full rounded-xl border border-input bg-card pl-9 pr-3 text-[13px] transition focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
          />
        </div>
      </div>
      {/* Navigation accordion */}
      <nav ref={navRef} className="flex-1 overflow-y-auto px-3 pb-6 rox-rail-scroll">
        {filteredNav.map((section) => {
          const Icon = section.icon;
          const isExpanded = expanded[section.id] || search.trim().length > 0;
          const hasActive = section.id === activeSection && section.children.some((c) => c.href === activeHref);
          return (
            <div key={section.id} ref={(el) => { sectionRefs.current[section.id] = el; }} className="mb-0.5">
              <button
                onClick={() => toggleSection(section.id)}
                aria-expanded={isExpanded}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${hasActive ? "bg-[#EEF1FD]/70" : "hover:bg-muted/60"}`}
              >
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg transition-colors ${hasActive ? "bg-[#4361EE] text-white shadow-sm" : "bg-muted text-muted-foreground"}`}>
                  <Icon className="h-[15px] w-[15px]" />
                </span>
                <span className={`flex-1 text-[13.5px] font-semibold ${hasActive ? "text-[#3347B8]" : "text-foreground"}`}>{section.label}</span>
                <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
              </button>
              <AnimatePresence initial={false}>
                {isExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="relative ml-[23px] space-y-0.5 border-l border-border py-1 pl-3">
                      {section.children.map((child) => {
                        const isActive = child.href === activeHref;
                        return (
                          <Link
                            key={child.href}
                            href={withOrigin(child.href, fromKey)}
                            onClick={onNavigate}
                            aria-current={isActive ? "page" : undefined}
                            className={`relative block rounded-lg px-3 py-1.5 text-[13px] transition-colors ${
                              isActive
                                ? "bg-[#4361EE] font-semibold text-white shadow-[0_6px_14px_-8px_rgba(67,97,238,0.9)]"
                                : "font-medium text-foreground/80 hover:bg-muted/60 hover:text-foreground"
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
        {filteredNav.length === 0 && (
          <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">No settings match “{search}”.</p>
        )}
      </nav>
    </div>
  );
}
