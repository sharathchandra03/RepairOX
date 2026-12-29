"use client";
import { useState, useEffect } from "react";

import {
  ChevronDown, Menu,
  ShoppingBag, Check, LayoutGrid, LogOut, MessageCircle, 
  Clock, Coffee, Play, BarChart3, Building2, User, Repeat,
} from "lucide-react";
import { AppLauncher } from "@/components/layout/app-launcher";
import { RepairPriceCalculator } from "@/components/layout/repair-price-calculator";
import { SupportMenu } from "@/components/layout/support-menu";
import { useCompanyAccess } from "@/components/company/company-access";
import { NotificationBell } from "@/components/layout/notification-bell";
import { Avatar } from "@/components/ui/avatar";
import { Dropdown, MenuItem, MenuLabel } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { useStoreSettings } from "@/lib/store-settings";
import { UniversalSearch } from "@/components/layout/universal-search";
import { LeadSearch } from "@/components/layout/lead-search";
import { AssignedSearch } from "@/components/layout/assigned-search";
import { FieldSearch } from "@/components/layout/field-search";
import { StoreSelector } from "@/components/layout/store-selector";
import { AgentScopeSelector } from "@/components/layout/agent-scope-selector";
import { useRouter, usePathname } from "next/navigation";
import { navGroups } from "@/lib/mock-data";
import {
  WORKSPACE_MAP, type WorkspaceId,
} from "@/lib/permissions";
import { usePermissions } from "@/lib/permissions-context";
import { Can } from "@/components/common/can";
import { useWorkSession, type WorkStatus } from "@/lib/work-session-context";
import { useLeads } from "@/lib/leads-context";

const WORK_STATUS_META: Record<WorkStatus, { label: string; dot: string; text: string }> = {
  working: { label: "Working", dot: "bg-emerald-500", text: "text-emerald-700" },
  on_break: { label: "On Break", dot: "bg-amber-500", text: "text-amber-700" },
  interrupted: { label: "Needs Review", dot: "bg-rose-500", text: "text-rose-700" },
  logged_out: { label: "Not Working", dot: "bg-zinc-400", text: "text-zinc-600" },
};

export function Topbar({
  onMenu,
  activeWorkspace,
  setActiveWorkspace,
  chatOpen,
  onToggleChat,
  chatUnread,
}: {
  onMenu: () => void;
  activeWorkspace: WorkspaceId;
  setActiveWorkspace: (id: WorkspaceId) => void;
  chatOpen: boolean;
  onToggleChat: () => void;
  chatUnread: number;
}) {
  const router = useRouter();
  const [calcOpen, setCalcOpen] = useState(false);
  // On Shop → Assigned the header search is dedicated to Lead / Field IDs.
  const onAssigned = (usePathname() || "").startsWith("/assigned");
  const meta = WORKSPACE_MAP[activeWorkspace];
  const { settings: storeSettings } = useStoreSettings();
  // Profile chip flip: flips on hover, then alternates every 3s while hovered.
  const [chipHover, setChipHover] = useState(false);
  const [chipFlipped, setChipFlipped] = useState(false);
  useEffect(() => {
    if (!chipHover) { setChipFlipped(false); return; }
    setChipFlipped(true);
    const t = setInterval(() => setChipFlipped((f) => !f), 3000);
    return () => clearInterval(t);
  }, [chipHover]);
  const { allowedWorkspaces: allowed, role, isPreviewing, currentUser, logout } = usePermissions();
  // RepairOX platform admins (not a company role) get the Platform Console.
  const { access: companyAccess } = useCompanyAccess();
  const { status: workStatus, startBreak, endBreak, startWork, endWork } = useWorkSession();
  // Work Session is Sales-Agent-only this phase — the owner never sees the Work
  // Status / Start Work controls (Online ≠ Working; owner ≠ agent). endWork on
  // logout stays unconditional (idempotent no-op for a user with no session).
  const { currentUserIsSalesAgent, salesAgentsReady } = useLeads();
  const showWorkStatus = salesAgentsReady && currentUserIsSalesAgent();
  const displayName = currentUser?.name ?? "User";
  const displayEmail = currentUser?.email ?? "";
  const workMeta = WORK_STATUS_META[workStatus];

  async function handleLogout(to: string = "/login") {
    // Close the work session (and any open break) BEFORE auth logout, but never
    // block logout on it — a hanging/failing close is recovered later as an
    // interrupted session.
    try {
      await Promise.race([
        endWork("logout"),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    } catch {
      /* swallow — logout must always proceed */
    }
    logout();
    router.push(to);
  }

  function switchWorkspace(id: WorkspaceId) {
    setActiveWorkspace(id);
    router.push(navGroups[id][0]?.items[0] ?? "/dashboard");
  }

  return (
    <header className="rox-chrome-head border-b-2 border-[color:var(--chrome-head-border)] bg-gradient-to-r from-[color:var(--chrome-head-from)] via-[color:var(--chrome-head-via)] to-[color:var(--chrome-head-to)] shadow-[0_10px_24px_-16px_rgba(30,40,80,0.6)]">
      <div className="rox-topbar flex h-[60px] items-center gap-3 px-4 sm:px-6">
        {/* LEFT — context selectors */}
        <div className="flex shrink-0 items-center gap-3">

        {/* Mobile menu */}
        <button
          onClick={onMenu}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-white hover:bg-white/15 lg:hidden"
          aria-label="Open menu"
        >
          <Menu className="h-4 w-4" />
        </button>

        {/* Workspace switcher — dropdown when the role has access to more than one */}
        <div className="hidden lg:flex items-center shrink-0">
          {allowed.length > 1 ? (
            <Dropdown
              align="left"
              width="w-64"
              trigger={({ open, toggle }) => (
                <button
                  onClick={toggle}
                  className={cn(
                    "relative flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-all active:scale-95",
                    open ? "border-white/70 bg-white/[0.3] text-white" : "border-white/40 bg-white/[0.2] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_-6px_rgba(15,23,55,0.5)] hover:bg-white/[0.28] hover:border-white/60"
                  )}
                >
                  <LayoutGrid className="h-3.5 w-3.5 text-[#C7D2FF]" />
                  {meta.label}
                  <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
                </button>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>Switch module</MenuLabel>
                  {allowed.map((w) => (
                    <MenuItem
                      key={w.id}
                      onClick={() => { switchWorkspace(w.id); close(); }}
                      className={w.id === activeWorkspace ? "bg-muted" : ""}
                    >
                      <span className="flex flex-1 items-center justify-between">
                        <span>
                          <span className="block font-semibold">{w.label}</span>
                          <span className="block text-[11px] font-normal text-muted-foreground">{w.tagline}</span>
                        </span>
                        {w.id === activeWorkspace && <Check className="h-3.5 w-3.5 text-[#4361EE]" />}
                      </span>
                    </MenuItem>
                  ))}
                </>
              )}
            </Dropdown>
          ) : (
            <span className="rounded-full border px-3 py-1.5 text-[12px] font-semibold border-white/40 bg-white/[0.2] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_-6px_rgba(15,23,55,0.5)] hover:bg-white/[0.28] hover:border-white/60">
              {meta.label}
            </span>
          )}
        </div>

        {/* Store context selector — shows the current store / All Shops and
            lets authorized users switch. Sits beside the module switcher so the
            two context selectors read together (see design reference). */}
        <div className="relative left-[18px] shrink-0 empty:hidden">
          <StoreSelector />
        </div>

        {/* Agent scope selector — Lead-Management-only "Agents" pill, next to
            the store selector. Renders only inside the Leads workspace and only
            for owners who may view all agents' performance. Agent scope and
            Store scope are independent dimensions (see the component). */}
        <div className="relative left-3 shrink-0 empty:hidden">
          <AgentScopeSelector activeWorkspace={activeWorkspace} />
        </div>

        </div>
        {/* CENTRE — search. Takes the free space between the two groups and
            centres itself there, so it adapts when the sidebar opens/closes
            and never collides with the left chips or the POS button. */}
        <div className="flex min-w-[180px] flex-1 justify-center pl-4 pr-1 [&>div]:w-full [&>div]:max-w-[480px] [&>div]:min-w-0">
          {onAssigned ? <AssignedSearch /> : activeWorkspace === "leads" ? <LeadSearch /> : activeWorkspace === "operations" ? <FieldSearch /> : <UniversalSearch />}
  
        </div>
        {/* RIGHT — actions + profile */}
        <div className="flex shrink-0 items-center justify-end gap-3.5">

        {/* POS shortcut — only for roles allowed to transact at the counter */}
        <Can permission="use_pos">
          <button
            onClick={() => router.push("/pos")}
            className="group relative hidden md:inline-flex items-center gap-1.5 rox-chrome-keep rounded-full h-9 px-4 bg-gradient-to-r from-[#6F87FF] to-[#4F6BF5] text-white font-semibold text-[13px] transition-all duration-300 hover:scale-[1.04] active:scale-[0.97]"
          >
            {/* Thin glowing border light */}
            <span className="absolute -inset-[1.5px] rounded-full bg-transparent ring-[1.5px] ring-white/40 animate-[glow-pulse_2.5s_ease-in-out_infinite]" />
            <ShoppingBag className="h-3.5 w-3.5 relative z-10" />
            <span className="relative z-10">POS</span>
          </button>
        </Can>

        <RepairPriceCalculator open={calcOpen} onClose={() => setCalcOpen(false)} />
        {/* Contact Support — vendor channels + in-app Report Bug / Share An Idea */}
        <SupportMenu />

        {/* Chat — opens the full Chat page (team chat + customer channels) */}
        <button
          onClick={onToggleChat}
          title="Chat"
          aria-label="Chat"
          aria-pressed={chatOpen}
          className={cn(
            "relative grid h-9 w-9 place-items-center rounded-xl transition",
            chatOpen
              ? "bg-white/20 text-white"
              : "text-white/90 hover:bg-white/15 hover:text-white"
          )}
        >
          <MessageCircle className="h-[22px] w-[22px]" strokeWidth={1.75} />
          {chatUnread > 0 && (
            <span className="absolute -top-1 -right-1 flex h-[15px] min-w-[15px] items-center justify-center rox-chrome-keep rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-none text-white ring-2 ring-[#475686]">
              {chatUnread > 99 ? "99+" : chatUnread}
            </span>
          )}
        </button>

        {/* Icon actions */}
        <div className="flex items-center gap-1.5">
          <NotificationBell />
          <AppLauncher onOpenCalculator={() => setCalcOpen(true)} />
        </div>
        {/* Profile menu — shows the previewed role's label while previewing,
            without touching the real admin identity. Opens account actions. */}
        <Dropdown
          align="right"
          width="w-72"
          trigger={({ open, toggle }) => (
            <button
              onClick={toggle}
              onMouseEnter={() => setChipHover(true)}
              onMouseLeave={() => setChipHover(false)}
              onFocus={() => setChipHover(true)}
              onBlur={() => setChipHover(false)}
              className={cn(
                "hidden md:flex shrink-0 items-center gap-2.5 rounded-full border pl-1 pr-3 py-1 transition",
                isPreviewing ? "rox-chrome-keep border-amber-300 bg-amber-500 text-white" : "rox-chrome-keep border-[#6F87FF] bg-[#4361EE] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_-6px_rgba(15,23,55,0.5)] hover:bg-[#3A52D8]", open && "bg-[#3A52D8]"
              )}
            >
              <span data-flipped={chipFlipped} className="rox-flip h-[34px] w-[34px] shrink-0 rounded-full ring-2 ring-white/40">
                <span className="rox-flip-inner">
                  <span className="rox-flip-face"><Avatar name={displayName} src={currentUser?.avatarUrl} size={34} /></span>
                  <span className="rox-flip-face rox-flip-back">
                    {storeSettings.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={storeSettings.logo} alt="Store logo" className="h-full w-full object-contain p-[3px]" />
                    ) : (
                      <ShoppingBag className="h-4 w-4 text-[#4361EE]" />
                    )}
                  </span>
                </span>
              </span>
              <div className={cn("max-w-[110px] text-left leading-tight", activeWorkspace === "leads" && "hidden xl:block")}>
                <p className="truncate whitespace-nowrap text-[12px] font-semibold text-white" title={displayName}>{displayName}</p>
                <p className="truncate whitespace-nowrap text-[10px] text-white/80" title={role.label}>{role.label}</p>
              </div>
              <ChevronDown className={cn("h-3 w-3 text-white/80 transition-transform", open && "rotate-180")} />
            </button>
          )}
        >
          {(close) => (
            <>
              <div className="flex items-center gap-3 px-2.5 py-2.5">
                <Avatar name={displayName} src={currentUser?.avatarUrl} size={40} />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-zinc-800" title={displayName}>{displayName}</p>
                  <p className="truncate text-[11px] text-muted-foreground" title={displayEmail}>{displayEmail}</p>
                  <p className="truncate text-[10.5px] font-medium text-[#4361EE]">{role.label}</p>
                </div>
              </div>
              <div className="my-1 h-px bg-border" />
              {/* My Profile — personal account management, available to EVERY
                  authenticated user regardless of Settings permission. */}
              <MenuItem icon={User} onClick={() => { router.push("/account"); close(); }}>
                My Profile
              </MenuItem>
              {companyAccess?.isPlatformAdmin && (
                <MenuItem icon={Building2} onClick={() => { router.push("/platform"); close(); }}>
                  Platform Console
                </MenuItem>
              )}

              {/* Work Status + context actions. Separate from Online presence
                  (the green roster dot) — this is the user's WORK status,
                  derived from their open work session. Sales Agents only —
                  hidden for the owner / any non-Sales-Agent. */}
              {showWorkStatus && (
                <>
                  <div className="my-1 h-px bg-border" />
                  <MenuLabel>
                    <span className="flex items-center gap-1.5">
                      <span className={cn("h-1.5 w-1.5 rounded-full", workMeta.dot)} />
                      <span className={workMeta.text}>Work status: {workMeta.label}</span>
                    </span>
                  </MenuLabel>
                  {workStatus === "working" && (
                    <MenuItem icon={Coffee} onClick={() => { void startBreak(); close(); }}>
                      Start Break
                    </MenuItem>
                  )}
                  {workStatus === "on_break" && (
                    <MenuItem icon={Play} onClick={() => { void endBreak(); close(); }}>
                      Resume Work
                    </MenuItem>
                  )}
                  {(workStatus === "logged_out" || workStatus === "interrupted") && (
                    <MenuItem icon={Clock} onClick={() => { void startWork(); close(); }}>
                      Start Work
                    </MenuItem>
                  )}
                  <MenuItem icon={BarChart3} onClick={() => { router.push("/account/productivity"); close(); }}>
                    Productivity
                  </MenuItem>
                </>
              )}

              <div className="my-1 h-px bg-border" />
              {/* Switch User — ends the work session and signs out so a
                  colleague can sign in on this shared counter device. */}
              <MenuItem icon={Repeat} onClick={() => { void handleLogout("/login?switch=1"); close(); }}>
                Switch User
              </MenuItem>
              <MenuItem icon={LogOut} danger onClick={() => { void handleLogout(); close(); }}>
                Log out
              </MenuItem>
            </>
          )}
        </Dropdown>
        </div>
      </div>
    </header>
  );
}
