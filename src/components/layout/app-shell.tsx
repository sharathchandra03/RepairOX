"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Sidebar, MobileSidebar } from "./sidebar";
import { InventorySidebar } from "@/components/inventory/inventory-sidebar";
import { isInventoryPath } from "@/lib/inventory-nav";
import { AdminSidebar } from "@/components/layout/admin-sidebar";
import { isAdminPath } from "@/lib/admin-nav";
import { ChromeThemeApplier } from "@/components/layout/chrome-theme-applier";
import { EmptyCellAligner } from "@/components/common/empty-cell-aligner";
import { Topbar } from "./topbar";
import { motion } from "framer-motion";
import { usePathname, useRouter } from "next/navigation";
import { navGroups } from "@/lib/mock-data";
import { expandableNavGroups } from "@/lib/mock-data";
import { type WorkspaceId } from "@/lib/permissions";
import { usePermissions } from "@/lib/permissions-context";
import { CompanyLockScreen, LockedBanner, TrialBanner, isCompanyLocked, lockAllowsPath, useCompanyAccess } from "@/components/company/company-access";
import { PreviewBanner } from "@/components/common/preview-banner";
import { DemoBanner } from "@/components/common/demo-banner";
import { cn } from "@/lib/utils";
import { TeamChatProvider } from "@/components/chat/team-chat-context";
import { useTeamChat } from "@/hooks/use-team-chat";
import { OPEN_CHAT_EVENT } from "@/lib/team-chat";
import { ReportContextProvider, workspaceToModule, moduleToWorkspace } from "@/lib/reports/report-context";
import type { ReportModuleId } from "@/lib/reports/types";
import { ComingSoonPage } from "@/components/common/coming-soon";
import { getComingSoonContentByHref, FEATURE_BY_HREF } from "@/lib/feature-visibility";
import { useSessionTracker } from "@/lib/use-session-tracker";
import { useFieldNotifications } from "@/lib/use-field-notifications";
import { useLoginAlerts } from "@/lib/use-login-alerts";
import { useSalesPresenceTracker } from "@/lib/use-sales-presence";
import { useWorkSessionAutoStart } from "@/lib/work-session-context";
import { useLeads } from "@/lib/leads-context";

/** Resolve which workspace a given pathname belongs to, based on navGroups. */
function workspaceForPath(pathname: string): WorkspaceId | null {
  const entries = Object.entries(navGroups) as [WorkspaceId, { items: string[] }[]][];
  for (const [id, groups] of entries) {
    for (const g of groups) {
      if (g.items.some((href) => pathname === href || pathname.startsWith(href + "/"))) {
        return id;
      }
    }
  }
  // Also check expandable nav groups (Employees, Accounts sub-pages)
  const expandEntries = Object.entries(expandableNavGroups) as [WorkspaceId, { children: { href: string }[] }[]][];
  for (const [id, groups] of expandEntries) {
    for (const g of groups) {
      if (g.children.some((child) => pathname === child.href || pathname.startsWith(child.href + "/"))) {
        return id;
      }
    }
  }
  return null;
}

/** Route-level feature visibility gate. Intercepts direct navigation to
 *  routes marked as "coming_soon" (shows the premium Coming Soon page inline)
 *  or "hidden" (redirects to dashboard). Passes through for "visible". */
function FeatureGate({ pathname, getVisibilityByHref, router, children }: {
  pathname: string;
  getVisibilityByHref: (href: string) => "visible" | "coming_soon" | "hidden";
  router: ReturnType<typeof useRouter>;
  children: React.ReactNode;
}) {
  // Skip gate for the coming-soon page itself, login, workspaces, and other meta routes
  const skipPaths = ["/coming-soon", "/login", "/workspaces", "/roles-permissions", "/settings/roles-permissions"];
  if (skipPaths.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return <>{children}</>;
  }

  // Find the best matching feature for this pathname.
  // Try exact match first, then check if it's a sub-route of a known feature.
  let visibility = getVisibilityByHref(pathname);

  // If no exact match in the registry, check parent paths
  if (visibility === "visible" && !FEATURE_BY_HREF[pathname]) {
    // Walk up the path to find a parent that might be gated
    const segments = pathname.split("/").filter(Boolean);
    for (let i = segments.length - 1; i >= 1; i--) {
      const parentPath = "/" + segments.slice(0, i).join("/");
      if (FEATURE_BY_HREF[parentPath]) {
        visibility = getVisibilityByHref(parentPath);
        break;
      }
    }
  }

  if (visibility === "hidden") {
    // Redirect to dashboard for hidden features
    router.replace("/dashboard");
    return <div className="h-[60vh]" />;
  }

  if (visibility === "coming_soon") {
    // Show the Coming Soon page inline (no redirect needed)
    const content = getComingSoonContentByHref(pathname);
    return <ComingSoonPage content={content} />;
  }

  return <>{children}</>;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const teamChat = useTeamChat();
  const { allowedWorkspaces: allowed, currentUser, authReady, getVisibilityByHref, isDemoMode } = usePermissions();
  // Work Session is Sales-Agent-only this phase. Resolve the signed-in user's
  // eligibility (excludes the owner / full_access) once the directory loads.
  const { currentUserIsSalesAgent, salesAgentsReady } = useLeads();
  const isSalesAgent = salesAgentsReady && currentUserIsSalesAgent();
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>(allowed[0]?.id ?? "shop");
  const pathname = usePathname();
  const router = useRouter();
  // A chat link (bell notification) opens the full Chat page on that thread.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const key = String((e as CustomEvent).detail?.threadKey ?? "");
      router.push(key ? `/chat?thread=${encodeURIComponent(key)}` : "/chat");
    };
    window.addEventListener(OPEN_CHAT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, onOpen);
  }, [router]);
  // Company access (trial / suspension). The server blocks writes on its own;
  // this shows the lock screen so nobody keeps working in a locked company.
  const { access: companyAccess } = useCompanyAccess();
  // Record this device as a real, revocable session (Settings → Active Sessions)
  // and heartbeat its last-activity while the app is open. Also enforces
  // single-device login: if this device's session was revoked because the
  // account signed in elsewhere, the heartbeat gets a 410 and signs out cleanly.
  // No effect in local mode.
  useSessionTracker();

  // Owner-only: surface "an employee signed in on a device" alerts into the
  // owner's own topbar bell (durable notifications written by the sessions
  // route). Empty / no-op for every non-owner. No effect in local mode.
  useLoginAlerts();
  // Field Operations: DB-owned trip notifications (assign / accept / handover / delivered) → bell.
  useFieldNotifications(currentUser?.roleId !== "ninja");

  // Publish app-wide "online" presence for the signed-in user, with an idle
  // timeout (option C). Marks the user online whenever ANY RepairOX page is open
  // and they are active; untracks after 5 min idle so the shared Sales Agents
  // Online roster reflects who is actively working right now.
  useSalesPresenceTracker({ id: currentUser?.id, name: currentUser?.name });

  // Work Session auto-start + liveness heartbeat (Attendance & Productivity).
  // Idempotent (in-tab single-flight → server open-session SELECT → DB unique
  // index resume); closes nothing — logout handles the close. Strictly separate
  // from presence above (Online ≠ Working). ONLY eligible Sales Agents are
  // tracked this phase — the owner (a non-Sales-Agent) never gets a session.
  // Attendance: every CRM employee who is in attendance is clocked from login to logout (breaks off, closed-app time never counted),
  // not only Sales Agents. Owners are off by default (staff.track_attendance); Ninja shifts are started explicitly in the field app.
  const clockedForAttendance = !!currentUser && currentUser.trackAttendance !== false && currentUser.loginEnabled && currentUser.roleId !== "ninja" && !isDemoMode;
  useWorkSessionAutoStart(isSalesAgent || clockedForAttendance);

  // Route guard — once the session is restored, bounce anyone who isn't
  // signed in back to the login screen. Access is centrally controlled.
  useEffect(() => {
    if (authReady && !currentUser) router.replace("/login");
  }, [authReady, currentUser, router]);

  // Demo auto-refresh: after a demo user logs in, the login function sets a flag.
  // Once the app-shell mounts with the session active, we do one hard reload
  // to ensure all providers load with fresh seed data.
  useEffect(() => {
    if (!authReady || !currentUser || !isDemoMode) return;
    if (typeof window === "undefined") return;
    const flag = localStorage.getItem("repairox-demo-needs-reload");
    if (flag) {
      localStorage.removeItem("repairox-demo-needs-reload");
      window.location.reload();
    }
  }, [authReady, currentUser, isDemoMode]);

  // Keep the active workspace in sync with the current route (e.g. deep links, back/forward nav)
  useEffect(() => {
    const resolved = workspaceForPath(pathname);
    if (resolved && resolved !== activeWorkspace) setActiveWorkspace(resolved);
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-collapse the sidebar on the Lead Table so the dense data grid gets the
  // full horizontal workspace immediately. This fires ONCE on *entering* the
  // Lead Table context (not on every interaction while already there), and the
  // user's prior expanded/collapsed state is restored when they leave. The user
  // can still manually re-expand while on the Lead Table — we never force it
  // back collapsed on a route update that stays within the Lead Table.
  // Pickup & Drop (/field) is a dense data grid too — same enter-collapse / leave-restore.
  const isLeadTable = pathname === "/leads/list" || pathname.startsWith("/leads/list/") || pathname === "/field" || pathname === "/settings/roles-permissions" || pathname.startsWith("/settings/roles-permissions/");
  const wasLeadTable = useRef(false);
  const collapsedBeforeLeadTable = useRef<boolean | null>(null);
  useEffect(() => {
    if (isLeadTable && !wasLeadTable.current) {
      // Entering the Lead Table: remember the current state, then collapse.
      collapsedBeforeLeadTable.current = collapsed;
      setCollapsed(true);
    } else if (!isLeadTable && wasLeadTable.current) {
      // Leaving the Lead Table: restore whatever the sidebar was before.
      if (collapsedBeforeLeadTable.current !== null) {
        setCollapsed(collapsedBeforeLeadTable.current);
      }
      collapsedBeforeLeadTable.current = null;
    }
    wasLeadTable.current = isLeadTable;
  }, [isLeadTable]); // eslint-disable-line react-hooks/exhaustive-deps

  // If the active workspace disappears (e.g. previewing a role without access,
  // or a permission edit revokes it), snap to the first workspace still allowed.
  useEffect(() => {
    if (allowed.length > 0 && !allowed.some((w) => w.id === activeWorkspace)) {
      setActiveWorkspace(allowed[0].id);
    }
  }, [allowed, activeWorkspace]);

  // Bidirectional sync: when the report context scope changes, update workspace.
  const handleReportScopeChange = useCallback((mod: ReportModuleId) => {
    const ws = moduleToWorkspace(mod);
    if (ws !== activeWorkspace) setActiveWorkspace(ws);
  }, [activeWorkspace]);

  // Hold rendering until we know who (if anyone) is signed in — avoids a flash
  // of app content before the guard above redirects an unauthenticated user.
  if (!authReady || !currentUser) {
    return <div className="h-screen bg-[hsl(var(--background))]" />;
  }
  // Trial ended or company suspended: everything except the personal account
  // pages shows the lock screen (data is kept; RepairOX can reactivate it).
  if (isCompanyLocked(companyAccess) && !lockAllowsPath(pathname)) {
    return <CompanyLockScreen />;
  }

  return (
    <ReportContextProvider
      externalScope={workspaceToModule(activeWorkspace)}
      onScopeChange={handleReportScopeChange}
    >
    <div className="flex h-screen overflow-hidden bg-[hsl(var(--background))]" data-sidebar-collapsed={collapsed ? "true" : "false"}>
      {/* Inventory has its own dedicated sidebar (sectioned, collapsible); the
          main RepairOX sidebar is swapped out on /inventory/* and returns via
          the "RepairOX menu" pill. */}
      {isInventoryPath(pathname) ? (
        <InventorySidebar />
      ) : isAdminPath(pathname) ? (
        // Admin Hub (Employees + Accounts) — same pattern as Inventory.
        <AdminSidebar />
      ) : (
        <Sidebar
          collapsed={collapsed}
          setCollapsed={setCollapsed}
          activeWorkspace={activeWorkspace}
          setActiveWorkspace={setActiveWorkspace}
        />
      )}
      <MobileSidebar
        open={open}
        setOpen={setOpen}
        activeWorkspace={activeWorkspace}
        setActiveWorkspace={setActiveWorkspace}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto [overscroll-behavior:none]">
        <div className="sticky top-0 z-[35]">
          <LockedBanner />
          <TrialBanner />
          <PreviewBanner />
          <DemoBanner />
          <Topbar
            onMenu={() => setOpen(true)}
            activeWorkspace={activeWorkspace}
            setActiveWorkspace={setActiveWorkspace}
            chatOpen={pathname === "/chat" || pathname.startsWith("/chat/")}
            onToggleChat={() => router.push("/chat")}
            chatUnread={teamChat.unreadTotal}
          />
        </div>
        <motion.main
          key={pathname}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className={cn("rox-page-main min-w-0 flex-1 px-4 pt-2 pb-4 sm:px-6 lg:px-8", (pathname === "/chat" || pathname.startsWith("/chat/")) && "rox-page-bleed")}
        >
          <TeamChatProvider value={teamChat}>
            <FeatureGate pathname={pathname} getVisibilityByHref={getVisibilityByHref} router={router}>
              {children}
            </FeatureGate>
          </TeamChatProvider>
        </motion.main>
      </div>
      <ChromeThemeApplier />
      <EmptyCellAligner />
    </div>
    </ReportContextProvider>
  );
}
