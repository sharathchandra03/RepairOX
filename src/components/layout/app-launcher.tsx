"use client";
/* RepairOX — topbar App Launcher (the 3x3 dots icon).
   One-tap shortcuts to the screens staff reach for all day. Every tile is
   permission-gated, so a role only sees what it can open. Clock In / Out and
   My Productivity are Sales-Agent-only (same rule as Work Status); Clock In / Out
   flips live between "Clock In" and "Clock Out" from the real work session. */
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  Settings, Clock, Repeat, Banknote, Wallet, Percent, Plug, Receipt, Wrench, FileText, ShoppingBag, Calculator, type LucideIcon,
} from "lucide-react";
import { Dropdown } from "@/components/ui/dropdown";
import { usePermissions } from "@/lib/permissions-context";
import { useWorkSession } from "@/lib/work-session-context";
import { useLeads } from "@/lib/leads-context";
import { CAP } from "@/lib/capabilities";
import type { PermissionKey } from "@/lib/permissions";
import { cn } from "@/lib/utils";

type Tile = {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  anyOf?: PermissionKey[];
  agentOnly?: boolean;
  href?: string;
  action?: "clock" | "calculator";
};

const TILES: Tile[] = [
  // Ordered by how often staff reach for them: create work, take money, helpers, then admin.
  { id: "new-ticket", label: "New Ticket", hint: "Book a new repair ticket", icon: Wrench, href: "/tickets/new", anyOf: ["create_ticket"] },
  { id: "new-invoice", label: "New Invoice", hint: "Create an invoice", icon: FileText, href: "/invoice/create", anyOf: ["create_invoice"] },
  { id: "pos", label: "POS", hint: "Open the point of sale", icon: ShoppingBag, href: "/pos", anyOf: ["use_pos"] },
  { id: "calculator", label: "Price Calculator", hint: "Quote an unusual repair", icon: Calculator, action: "calculator" },
  { id: "clock", label: "Clock In / Out", hint: "Start or end your work day", icon: Clock, action: "clock", agentOnly: true },
  { id: "transactions", label: "Payments", hint: "Payments received and made", icon: Banknote, href: "/shop/payments", anyOf: ["manage_payments"] },
  { id: "cash", label: "Cash & Bank", hint: "Cash, bank accounts, transfers", icon: Wallet, href: "/accounts/cash-bank", anyOf: ["manage_payments", "view_financial_reports"] },
  { id: "shift", label: "Daily Ledger", hint: "Open today's Daily Ledger", icon: Repeat, href: "/accounts/ledger", anyOf: ["view_financial_reports"] },
  { id: "productivity", label: "My Productivity", hint: "Your work sessions and activity", icon: Percent, href: "/account/productivity", agentOnly: true },
  { id: "store-settings", label: "Store Settings", hint: "Store configuration", icon: Settings, href: "/settings/store/configuration", anyOf: ["manage_settings"] },
  { id: "integrations", label: "Integrations", hint: "WhatsApp, email, Google", icon: Plug, href: "/settings/integrations/whatsapp", anyOf: ["manage_integrations"] },
  { id: "billing", label: "Billing", hint: "Plan, usage and invoices", icon: Receipt, href: "/settings/store/billing", anyOf: CAP.account.billing as PermissionKey[] },
];

function GridIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      {[5, 12, 19].flatMap((cx) => [5, 12, 19].map((cy) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.8" />))}
    </svg>
  );
}

export function AppLauncher({ onOpenCalculator }: { onOpenCalculator?: () => void }) {
  const router = useRouter();
  const { can } = usePermissions();
  const { status, startWork, endWork } = useWorkSession();
  const { currentUserIsSalesAgent, salesAgentsReady } = useLeads();
  const isAgent = salesAgentsReady && currentUserIsSalesAgent();
  const clockedIn = status === "working" || status === "on_break";

  const tiles = useMemo(
    () =>
      TILES.filter((t) => {
        if (t.action === "calculator" && !onOpenCalculator) return false;
        if (t.agentOnly && !isAgent) return false;
        if (t.anyOf && !t.anyOf.some((k) => can(k))) return false;
        return true;
      }),
    [can, isAgent, onOpenCalculator]
  );

  if (tiles.length === 0) return null;

  return (
    <Dropdown
      align="right"
      width="w-96"
      trigger={({ open, toggle }) => (
        <button
          onClick={toggle}
          title="Apps"
          aria-label="Apps"
          aria-expanded={open}
          className={cn(
            "grid h-9 w-9 place-items-center rounded-xl transition",
            open ? "bg-white/20 text-white" : "text-white/90 hover:bg-white/15 hover:text-white"
          )}
        >
          <GridIcon className="h-[22px] w-[22px]" />
        </button>
      )}
    >
      {(close) => (
        <div className="p-1.5">
          <p className="px-2 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Quick access</p>
          <div className="grid grid-cols-3 gap-1">
            {tiles.map((t) => {
              const isClock = t.action === "clock";
              const label = isClock ? (clockedIn ? "Clock Out" : "Clock In") : t.label;
              const hint = isClock ? (clockedIn ? "End your work day" : "Start your work day") : t.hint;
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  title={hint}
                  onClick={() => {
                    if (isClock) { void (clockedIn ? endWork() : startWork()); }
                    else if (t.action === "calculator") onOpenCalculator?.();
                    else if (t.href) router.push(t.href);
                    close();
                  }}
                  className="group flex flex-col items-center gap-1.5 rounded-xl px-1.5 py-2.5 text-center transition-colors hover:bg-[#EEF1FD]"
                >
                  <span
                    className={cn(
                      "grid h-11 w-11 place-items-center rounded-xl ring-1 ring-inset transition-colors",
                      isClock && clockedIn
                        ? "bg-emerald-50 text-emerald-600 ring-emerald-200"
                        : "bg-[#EEF1FD] text-[#3347B8] ring-[#D6DCFA] group-hover:bg-white"
                    )}
                  >
                    <Icon className="h-5 w-5" strokeWidth={1.75} />
                  </span>
                  <span className="text-[12px] font-medium leading-tight text-zinc-700">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Dropdown>
  );
}
