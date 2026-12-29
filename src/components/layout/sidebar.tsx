"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Home, Ticket, FileText, Boxes, Users, Recycle, ClipboardList,
  Store, Wallet, Settings, BarChart3, ChevronLeft, ChevronRight,
  Map, BookUser, Package, Wrench,
  ClipboardCheck, Truck, Receipt, Activity, ChevronDown,
  UsersRound, BookOpen, Landmark, FolderTree, Banknote, WalletCards, ShieldCheck,
  IndianRupee, ReceiptIndianRupee, Building2, Trophy, Lightbulb, LayoutGrid, Clock, Briefcase,
  Repeat,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/ui/logo";
import { WalkInIcon } from "@/components/ui/icon-walk-in";
import { ThinScroll } from "@/components/layout/thin-scroll";
import { SidebarTooltip } from "@/components/layout/sidebar-tooltip";
import { navItems, navGroups, expandableNavGroups, type NavItem as NavItemDef, type ExpandableNavGroup } from "@/lib/mock-data";
import { type WorkspaceId } from "@/lib/permissions";
import { usePermissions } from "@/lib/permissions-context";

export const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Briefcase,
  Home, Ticket, FileText, Boxes, Users, Recycle, ClipboardList,
  Store, Wallet, Settings, BarChart3, Map, BookUser, Package,
  Wrench, ClipboardCheck, Truck, Receipt, Activity,
  UsersRound, BookOpen, Landmark, FolderTree, Banknote, WalletCards, ShieldCheck,
  IndianRupee, ReceiptIndianRupee, Building2, Trophy, Lightbulb, LayoutGrid, Clock,
  Repeat,
  WalkIn: WalkInIcon,
};

/* Nav item — icon always centred in collapsed mode, no overflow */
/** Subtle icon motion on row hover (lift handled by the row itself). */
export const ICON_ANIM = "transition-transform duration-300 ease-out group-hover:-rotate-6 group-hover:scale-110 motion-reduce:transform-none";

function NavItem({ item, collapsed, pathname, comingSoon, dark = false }: {
  item: NavItemDef;
  collapsed: boolean;
  pathname: string;
  comingSoon?: boolean;
  dark?: boolean;
}) {
  const Icon = ICONS[item.icon] ?? Home;
  // New-tab items (e.g. Leads → Price List) point at their canonical target
  // route and open in a new browser tab, so they never take a "coming soon"
  // redirect and never carry an active state in this sidebar.
  const href = item.newTab
    ? (item.targetHref ?? item.href)
    : comingSoon
      ? `/coming-soon?from=${encodeURIComponent(item.href)}`
      : item.href;
  // Exact match for module root pages (e.g. /operations, /lead-management) to
  // avoid them staying "active" when a sibling sub-route like /operations/reports is open.
  // "/leads/intelligence" (Lead Intelligence) is exact-match too, so it does NOT
  // light up when "/leads/intelligence/agents" (Agent Intelligence) is open — the
  // two are sibling sections, each with its own independent active pill.
  const isModuleRoot = item.href === "/operations" || item.href === "/field" || item.href === "/lead-management" || item.href === "/dashboard" || item.href === "/leads/intelligence";
  // "/field" is a module root (so Dashboards/Reports don't light it up) BUT its
  // record pages (/field/<tripId>) belong to it — View Assignment keeps it active.
  const fieldRecordPage = item.href === "/field" && pathname.startsWith("/field/") && !/^\/field\/(insights|activity|dashboard|reports|ops-report)(\/|$)/.test(pathname);
  const active = !item.newTab && !comingSoon && (fieldRecordPage || (isModuleRoot
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(item.href + "/")));
  return (
    // Enter/exit (opacity+height) is for permission-driven add/remove ONLY.
    // We deliberately do NOT use the `layout` prop here: during a collapse/expand
    // the aside's width animates, and `layout` would re-measure + spring every
    // item on every frame, fighting the width transition and making it feel
    // "hard". Without it, the width transition stays perfectly smooth.
    <motion.li
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      // Vertical padding + equal negative margin leaves room inside the clipping box
      // for the hover lift / ring / underline, so the top edge is never cut off.
      style={{ overflow: "hidden", paddingTop: 4, paddingBottom: 4, marginTop: -4, marginBottom: -4 }}
    >
      <SidebarTooltip label={item.label} enabled={collapsed}>
      <Link
        href={href}
        target={item.newTab ? "_blank" : undefined}
        rel={item.newTab ? "noopener noreferrer" : undefined}
        className={cn(
          "group relative flex items-center rounded-xl text-sm font-medium transition-colors",
          "transform-gpu hover:-translate-y-0.5 motion-reduce:transform-none",
          // Padding/justify change on the SAME curve as the width so the icon
          // glides to centre instead of snapping.
          "[transition:padding_360ms_cubic-bezier(0.4,0,0.2,1),background-color_200ms_ease,transform_220ms_cubic-bezier(0.22,1,0.36,1),box-shadow_220ms_ease]",
          collapsed ? "mx-auto w-10 justify-center px-0 py-2.5" : "gap-3 px-3 py-3",
          active ? ("rox-nav-active text-white") : comingSoon ? (dark ? "text-white/50 hover:bg-white/10 hover:text-white/75" : "text-slate-400 hover:bg-white/70 hover:text-slate-600") : dark ? "text-white hover:bg-white/15 hover:ring-1 hover:ring-inset hover:ring-white/25 hover:shadow-[0_8px_18px_-10px_rgba(10,20,50,0.55)] hover:text-white" : "text-slate-500 hover:bg-white hover:shadow-[0_6px_16px_-8px_rgba(67,97,238,0.35)] hover:text-slate-900"
        )}
      >
        {active && (
          <motion.span
            layoutId="sidebar-active"
            className={cn("absolute inset-0 rounded-xl", dark ? "bg-gradient-to-r from-[color:var(--chrome-pill-from)] to-[color:var(--chrome-pill-to)] shadow-[0_8px_20px_-8px_rgba(67,97,238,0.7)]" : "bg-[#4361EE] shadow-[0_8px_24px_-8px_rgba(67,97,238,0.45)]")}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
          />
        )}
        {/* Hover underline — sweeps in from the left and stays while hovered */}
        {!active && !collapsed && (
          <span className="pointer-events-none absolute bottom-1 left-3 right-3 h-0.5 origin-left scale-x-0 rounded-full bg-[color:var(--chrome-line)] transition-transform duration-300 ease-out group-hover:scale-x-100" />
        )}
        <span className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center">
          <Icon className={cn(ICON_ANIM, "h-[18px] w-[18px]", active ? ("text-white") : comingSoon ? "text-zinc-300" : dark ? "text-white group-hover:text-white" : "text-zinc-400 group-hover:text-zinc-700")} />
        </span>
        {/* Label: fades out AND collapses its width on the same curve as the
            aside, so the icon glides to centre instead of snapping and the text
            never pops. Width-collapse (max-width + opacity) keeps the 72px rail
            perfectly centred when collapsed. */}
        <span
          className={cn(
            "relative flex items-center gap-2 overflow-hidden whitespace-nowrap [transition:opacity_200ms_ease,max-width_360ms_cubic-bezier(0.4,0,0.2,1),margin_360ms_cubic-bezier(0.4,0,0.2,1)]",
            collapsed ? "pointer-events-none ml-0 max-w-0 opacity-0" : "ml-0 max-w-[180px] opacity-100",
            dark && "font-semibold [text-shadow:0_1px_1px_rgba(15,23,55,0.35)]"
          )}
        >
          {item.label}
          {comingSoon && (
            <span className="inline-flex items-center rounded-full bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-600 ring-1 ring-inset ring-amber-200">
              Soon
            </span>
          )}
        </span>
      </Link>
      </SidebarTooltip>
    </motion.li>
  );
}

/* Expandable nav group — collapsible section with children */
function ExpandableNavSection({ group, collapsed, pathname, dark = false }: {
  group: ExpandableNavGroup;
  collapsed: boolean;
  pathname: string;
  dark?: boolean;
}) {
  const Icon = ICONS[group.icon] ?? Home;
  // Auto-expand if any child is active
  const childActive = group.children.some(
    (child) => pathname === child.href || pathname.startsWith(child.href + "/")
  );
  const [expanded, setExpanded] = useState(childActive);

  // Keep expanded in sync when navigating
  if (childActive && !expanded) {
    setExpanded(true);
  }

  if (collapsed) {
    // In collapsed mode, show just the parent icon with a tooltip
    return (
      <li>
        <SidebarTooltip label={group.label} enabled>
        <button
          onClick={() => setExpanded(!expanded)}
          className={cn(
            "group relative mx-auto flex w-10 items-center justify-center rounded-xl py-2.5 text-sm font-medium transition-[background-color,box-shadow,transform] duration-200 transform-gpu hover:-translate-y-0.5 motion-reduce:transform-none",
            childActive ? (dark ? "text-white" : "text-[#4361EE]") : dark ? "text-white hover:bg-white/15 hover:ring-1 hover:ring-inset hover:ring-white/25 hover:shadow-[0_8px_18px_-10px_rgba(10,20,50,0.55)] hover:text-white" : "text-slate-500 hover:bg-white hover:shadow-[0_6px_16px_-8px_rgba(67,97,238,0.35)] hover:text-slate-900"
          )}
        >
          <span className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center">
            <Icon className={cn(ICON_ANIM, "h-[18px] w-[18px]", childActive ? (dark ? "text-white" : "text-[#4361EE]") : dark ? "text-white group-hover:text-white" : "text-zinc-400 group-hover:text-zinc-700")} />
          </span>
        </button>
        </SidebarTooltip>
      </li>
    );
  }

  return (
    <li>
      <button
        onClick={() => setExpanded(!expanded)}
        className={cn(
          "group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-[background-color,box-shadow,transform] duration-200 transform-gpu hover:-translate-y-0.5 motion-reduce:transform-none",
          childActive ? (dark ? "text-white" : "text-[#4361EE]") : dark ? "text-white hover:bg-white/15 hover:ring-1 hover:ring-inset hover:ring-white/25 hover:shadow-[0_8px_18px_-10px_rgba(10,20,50,0.55)] hover:text-white" : "text-slate-500 hover:bg-white hover:shadow-[0_6px_16px_-8px_rgba(67,97,238,0.35)] hover:text-slate-900"
        )}
      >
        {/* Hover underline — sweeps in from the left */}
        {!childActive && (
          <span className="pointer-events-none absolute bottom-1 left-3 right-3 h-0.5 origin-left scale-x-0 rounded-full bg-[color:var(--chrome-line)] transition-transform duration-300 ease-out group-hover:scale-x-100" />
        )}
        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
          <Icon className={cn(ICON_ANIM, "h-[18px] w-[18px]", childActive ? (dark ? "text-white" : "text-[#4361EE]") : dark ? "text-white group-hover:text-white" : "text-zinc-400 group-hover:text-zinc-700")} />
        </span>
        <span className={cn("flex-1 whitespace-nowrap text-left", dark && "font-semibold [text-shadow:0_1px_1px_rgba(15,23,55,0.35)]")}>{group.label}</span>
        <motion.span
          animate={{ rotate: expanded ? 180 : 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
        >
          <ChevronDown className={cn("h-3.5 w-3.5", childActive ? (dark ? "text-white" : "text-[#4361EE]") : dark ? "text-white" : "text-zinc-400")} />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden pl-4 space-y-0.5"
          >
            {group.children.map((child) => {
              const ChildIcon = ICONS[child.icon] ?? Home;
              const active = pathname === child.href || pathname.startsWith(child.href + "/");
              return (
                <motion.li
                  key={child.href}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.15 }}
                >
                  <Link
                    href={child.href}
                    className={cn(
                      "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-[background-color,box-shadow,transform] duration-200 transform-gpu hover:-translate-y-0.5 motion-reduce:transform-none",
                      active
                        ? (dark ? "bg-white text-[#2B3FCF] shadow-sm" : "bg-[#EEF1FD] text-[#4361EE]")
                        : dark ? "text-white hover:bg-white/15 hover:ring-1 hover:ring-inset hover:ring-white/25 hover:shadow-[0_8px_18px_-10px_rgba(10,20,50,0.55)] hover:text-white" : "text-slate-500 hover:bg-white hover:shadow-[0_6px_16px_-8px_rgba(67,97,238,0.35)] hover:text-slate-900"
                    )}
                  >
                    {/* Hover underline — sweeps in from the left */}
                    {!active && (
                      <span className="pointer-events-none absolute bottom-0.5 left-2.5 right-2.5 h-0.5 origin-left scale-x-0 rounded-full bg-[color:var(--chrome-line)] transition-transform duration-300 ease-out group-hover:scale-x-100" />
                    )}
                    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
                      <ChildIcon className={cn(ICON_ANIM, "h-[15px] w-[15px]", active ? "text-[#4361EE]" : dark ? "text-white group-hover:text-white" : "text-zinc-400 group-hover:text-zinc-600")} />
                    </span>
                    <span className={cn("whitespace-nowrap", dark && "font-semibold [text-shadow:0_1px_1px_rgba(15,23,55,0.35)]")}>{child.label}</span>
                    {active && (
                      <motion.span
                        layoutId="sidebar-child-active"
                        className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-0.5 rounded-full bg-[#4361EE]"
                        transition={{ type: "spring", stiffness: 380, damping: 30 }}
                      />
                    )}
                  </Link>
                </motion.li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

/* Workspace switcher pill row — only shows workspaces the active role can access */
function WorkspaceSwitcher({ active, collapsed, onChange, allowed, dark = false }: {
  active: WorkspaceId;
  collapsed: boolean;
  onChange: (id: WorkspaceId) => void;
  allowed: ReturnType<typeof usePermissions>["allowedWorkspaces"];
  dark?: boolean;
}) {
  if (allowed.length <= 1) return null; // single-workspace users never see a switcher

  if (collapsed) {
    const WORKSPACE_ICONS: Record<WorkspaceId, React.ComponentType<{ className?: string }>> = {
      shop: Store,
      leads: UsersRound,
      operations: Truck,
    };
    return (
      <div className="mb-3 flex flex-col items-center px-2">
        {/* Module selector — grouped into one compact capsule so it reads as a
            distinct control, separate from the section navigation below. */}
        <div className={cn("flex flex-col items-center gap-1 rounded-2xl border-2 p-1", dark ? "border-white/25 bg-white/10" : "border-[#4361EE]/25 bg-[#4361EE]/[0.04]")}>
          {allowed.map((w) => {
            const Icon = WORKSPACE_ICONS[w.id];
            return (
              <SidebarTooltip key={w.id} label={w.label} enabled>
              <button
                onClick={() => onChange(w.id)}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-lg transition",
                  active === w.id
                    ? (dark ? "rox-nav-active bg-gradient-to-r from-[color:var(--chrome-pill-from)] to-[color:var(--chrome-pill-to)] text-white" : "bg-[#4361EE] text-white")
                    : dark ? "text-white/90 hover:bg-white/15 hover:text-white" : "text-zinc-500 hover:bg-white hover:text-zinc-700"
                )}
              >
                <Icon className="h-4 w-4" />
              </button>
              </SidebarTooltip>
            );
          })}
        </div>
        {/* Divider — communicates the shift from modules to navigation. */}
        <div className={cn("mt-3 h-0.5 w-8 rounded-full", dark ? "bg-white/25" : "bg-slate-300")} />
      </div>
    );
  }
  return (
    <div className={cn("mx-3 mb-2 flex items-center gap-1 rounded-xl p-1", dark ? "bg-white/10 ring-1 ring-inset ring-white/25" : "bg-muted")}>
      {allowed.map((w) => (
        <button
          key={w.id}
          title={w.label}
          onClick={() => onChange(w.id)}
          className={cn(
            "flex-1 truncate rounded-lg px-1.5 py-1.5 text-[11.5px] font-semibold leading-tight transition",
            active === w.id
              ? (dark ? "rox-nav-active bg-gradient-to-r from-[color:var(--chrome-pill-from)] to-[color:var(--chrome-pill-to)] text-white shadow-sm" : "bg-[#4361EE] text-white shadow-sm")
              : dark ? "text-white/90 hover:text-white" : "text-zinc-500 hover:text-zinc-800"
          )}
        >
          {w.navLabel ?? w.label}
        </button>
      ))}
    </div>
  );
}

export function Sidebar({ collapsed, setCollapsed, activeWorkspace, setActiveWorkspace }: {
  collapsed: boolean;
  setCollapsed: (v: boolean) => void;
  activeWorkspace: WorkspaceId;
  setActiveWorkspace: (id: WorkspaceId) => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { can, allowedWorkspaces, getVisibilityByHref } = usePermissions();
  const itemMap = Object.fromEntries(navItems.map((n) => [n.href, n]));
  const groups = navGroups[activeWorkspace];
  const visibleItem = (item: NavItemDef | undefined): item is NavItemDef =>
    !!item && (!item.permission || (Array.isArray(item.permission) ? item.permission.some(can) : can(item.permission)));

  /** Check feature visibility — "hidden" items are excluded entirely. */
  const featureVisible = (href: string): boolean => getVisibilityByHref(href) !== "hidden";
  /** Check if an item is "coming_soon". */
  const isComingSoon = (href: string): boolean => getVisibilityByHref(href) === "coming_soon";

  function handleWorkspaceChange(id: WorkspaceId) {
    setActiveWorkspace(id);
    router.push(navGroups[id][0]?.items[0] ?? "/dashboard");
  }

  return (
    <aside
      className={cn(
        "rox-sidebar z-30 hidden h-full shrink-0 flex-col border-r-2 border-[color:var(--chrome-side-border)] shadow-[4px_0_14px_-8px_rgba(30,40,80,0.45)] bg-gradient-to-b from-[color:var(--chrome-side-from)] via-[color:var(--chrome-side-via)] to-[color:var(--chrome-side-to)] text-white lg:flex",
        // Smooth collapse/expand: a single, well-tuned width transition with a
        // gentle ease-in-out curve. `will-change: width` lets the browser
        // promote the animation so it stays fluid, and the inner content fades
        // on the SAME curve (see below) so nothing snaps independently.
        "overflow-hidden [transition:width_360ms_cubic-bezier(0.4,0,0.2,1)] [will-change:width]",
        collapsed ? "w-[72px]" : "rox-sidebar-expanded w-[256px]"
      )}
    >
      {/* Logo + collapse toggle */}
      <div className={cn(
        "flex items-center pt-6 pb-7 shrink-0 [transition:padding_360ms_cubic-bezier(0.4,0,0.2,1)]",
        collapsed ? "flex-col gap-3 px-2" : "justify-between px-4"
      )}>
        <Link href="/dashboard" className="overflow-hidden shrink-0">
          <AnimatePresence initial={false} mode="wait">
            {collapsed ? (
              <motion.div key="m" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                <Logo mark />
              </motion.div>
            ) : (
              <motion.div key="f" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                <Logo onDark className="text-white" />
              </motion.div>
            )}
          </AnimatePresence>
        </Link>
        <motion.button
          onClick={() => setCollapsed(!collapsed)}
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.95 }}
          className="rox-chrome-keep rox-breathe group relative grid h-[28.2px] w-[28.2px] shrink-0 place-items-center rounded-full bg-gradient-to-r from-[color:var(--chrome-pill-from)] to-[color:var(--chrome-pill-to)] text-[color:var(--chrome-pill-text)] transition-transform"
          aria-label="Toggle sidebar"
        >
          {/* Soft blue outer glow, matching the POS button */}
          <span className="pointer-events-none absolute -inset-[1.5px] rounded-full ring-[1.5px] ring-[color:var(--chrome-pill-to)] opacity-60 animate-[glow-pulse_2.5s_ease-in-out_infinite]" />
          <span className="rox-breathe-ring" aria-hidden />
          <span className="rox-breathe-ring rox-breathe-ring-2" aria-hidden />
          {/* Double chevron — a second arrow sits just inside the first and
              shares the same nudge animation for a cohesive "collapse" cue. */}
          {collapsed ? (
            <span className="relative z-10 flex items-center -space-x-2 arrow-nudge-right">
              <ChevronRight className="h-3.5 w-3.5" />
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          ) : (
            <span className="relative z-10 flex items-center -space-x-2 arrow-nudge-left">
              <ChevronLeft className="h-3.5 w-3.5" />
              <ChevronLeft className="h-3.5 w-3.5" />
            </span>
          )}
        </motion.button>
      </div>

      {/* Workspace switcher */}
      <WorkspaceSwitcher dark active={activeWorkspace} collapsed={collapsed} onChange={handleWorkspaceChange} allowed={allowedWorkspaces} />

      {/* Grouped nav — scrollable middle zone, filtered live by the active role's permissions */}
      <ThinScroll className="px-3 pb-2 pt-1">
        {groups.map((group) => {
          const items = group.items.map((href) => itemMap[href]).filter(visibleItem).filter((item) => featureVisible(item.href));
          // For ADMINISTRATION group, also render expandable groups
          // Employees + Accounts no longer expand here: the single "Admin Hub"
          // entry opens them in their own sidebar (see admin-sidebar.tsx).
          const visibleExpandables: ExpandableNavGroup[] = [];

          if (items.length === 0 && visibleExpandables.length === 0) return null;
          return (
            <div key={group.label} className="mb-6">
              {/* Group heading: fades + collapses its height on the same curve
                  so the section labels don't pop when toggling. */}
              <p
                className={cn(
                  "px-3 text-[10px] font-bold uppercase tracking-widest text-[#E3E8FF] select-none overflow-hidden [transition:opacity_200ms_ease,max-height_360ms_cubic-bezier(0.4,0,0.2,1),margin_360ms_cubic-bezier(0.4,0,0.2,1)]",
                  collapsed ? "mb-0 max-h-0 opacity-0" : "mb-1 max-h-5 opacity-100"
                )}
                aria-hidden={collapsed}
              >
                {group.label}
              </p>
              <ul className="space-y-1.5">
                {/* Expandable groups (Employees, Accounts) come first in Administration */}
                {visibleExpandables.map((eg) => (
                  <ExpandableNavSection
                    key={eg.id}
                    group={{
                      ...eg,
                      children: eg.children.filter(visibleItem).filter((c) => featureVisible(c.href)),
                    }}
                    collapsed={collapsed}
                    pathname={pathname}
                    dark
                  />
                ))}
                {/* Regular flat nav items */}
                <AnimatePresence initial={false}>
                  {items.map((item) => (
                    <NavItem key={item.href} item={item} collapsed={collapsed} pathname={pathname} comingSoon={isComingSoon(item.href)} dark />
                  ))}
                </AnimatePresence>
              </ul>
            </div>
          );
        })}
      </ThinScroll>


    </aside>
  );
}

/** Mobile drawer */
export function MobileSidebar({ open, setOpen, activeWorkspace, setActiveWorkspace }: {
  open: boolean;
  setOpen: (v: boolean) => void;
  activeWorkspace: WorkspaceId;
  setActiveWorkspace: (id: WorkspaceId) => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { can, allowedWorkspaces: allowed, getVisibilityByHref } = usePermissions();
  const itemMap = Object.fromEntries(navItems.map((n) => [n.href, n]));
  const groups = navGroups[activeWorkspace];
  const expandableGroups = expandableNavGroups[activeWorkspace] ?? [];
  const visibleItem = (item: NavItemDef | undefined): item is NavItemDef =>
    !!item && (!item.permission || (Array.isArray(item.permission) ? item.permission.some(can) : can(item.permission)));
  const visibleExpandableGroup = (group: ExpandableNavGroup): boolean =>
    !group.permission || (Array.isArray(group.permission) ? group.permission.some(can) : can(group.permission));

  const featureVisible = (href: string): boolean => getVisibilityByHref(href) !== "hidden";
  const isComingSoon = (href: string): boolean => getVisibilityByHref(href) === "coming_soon";

  function handleWorkspaceChange(id: WorkspaceId) {
    setActiveWorkspace(id);
    router.push(navGroups[id][0]?.items[0] ?? "/dashboard");
    setOpen(false);
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-foreground/40 backdrop-blur-[2px] lg:hidden"
          />
          <motion.aside
            initial={{ x: -280 }}
            animate={{ x: 0 }}
            exit={{ x: -280 }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
            className="fixed inset-y-0 left-0 z-50 flex w-[280px] flex-col border-r border-border bg-card lg:hidden"
          >
            {/* Logo */}
            <div className="flex items-center justify-between px-4 pt-6 pb-4">
              <Link href="/dashboard" onClick={() => setOpen(false)}>
                <Logo />
              </Link>
              <button onClick={() => setOpen(false)} className="grid h-7 w-7 place-items-center rounded-lg border border-border text-muted-foreground hover:bg-muted transition">
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Workspace switcher */}
            <WorkspaceSwitcher active={activeWorkspace} collapsed={false} onChange={handleWorkspaceChange} allowed={allowed} />

            {/* Nav */}
            <ThinScroll className="px-3 pb-4">
              {groups.map((group) => {
                const items = group.items.map((href) => itemMap[href]).filter(visibleItem).filter((item) => featureVisible(item.href)).filter((item) => item.href !== "/admin-hub");
                const isAdminGroup = group.label === "ADMINISTRATION";
                const visibleExpandables = isAdminGroup
                  ? expandableGroups.filter(visibleExpandableGroup).filter((eg) =>
                      eg.children.some((c) => visibleItem(c) && featureVisible(c.href))
                    )
                  : [];

                if (items.length === 0 && visibleExpandables.length === 0) return null;
                return (
                  <div key={group.label} className="mb-6">
                    <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/70 select-none">
                      {group.label}
                    </p>
                    <ul className="space-y-1.5">
                      {visibleExpandables.map((eg) => (
                        <ExpandableNavSection
                          key={eg.id}
                          group={{
                            ...eg,
                            children: eg.children.filter(visibleItem).filter((c) => featureVisible(c.href)),
                          }}
                          collapsed={false}
                          pathname={pathname}
                        />
                      ))}
                      <AnimatePresence initial={false}>
                        {items.map((item) => (
                          <NavItem key={item.href} item={item} collapsed={false} pathname={pathname} comingSoon={isComingSoon(item.href)} />
                        ))}
                      </AnimatePresence>
                    </ul>
                  </div>
                );
              })}
            </ThinScroll>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
