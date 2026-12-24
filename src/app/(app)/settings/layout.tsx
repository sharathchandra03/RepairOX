"use client";

import { Suspense, useState } from "react";
import { usePathname } from "next/navigation";
import { SettingsNav } from "@/components/settings/settings-nav";
import { SettingsBackBar } from "@/components/settings/settings-back-bar";
import { Menu, X } from "lucide-react";

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const pathname = usePathname();
  // Roles & Permissions and Customer Master are full-width, data-dense
  // modules (multi-panel / multi-column KPI + table layouts) — give them room
  // to breathe instead of the narrow forms container used by simple settings
  // forms (toggles, single-column inputs, etc.).
  const isWide =
    pathname.startsWith("/settings/roles-permissions") ||
    // Billing & Plan shows four plan cards side by side.
    pathname.startsWith("/settings/store/billing") ||
    pathname.startsWith("/settings/customers/manage") ||
    // Device Catalog (Price List) is a data-grid-heavy admin page — it needs the
    // full width so its 6-tab bar stays on one line and its tables/galleries
    // use the available space.
    pathname.startsWith("/settings/inventory/price-lists") ||
    // Trash Bin is a wide data table (6+ columns with people + dates).
    pathname.startsWith("/settings/system/trash") ||
    // Lead Form Options is a two-pane field/option editor.
    pathname.startsWith("/settings/leads/form-edit");
  // List/editor pages that need a bit more room than a plain form.
  const MEDIUM = [
    "/settings/store/configuration", "/settings/store/billing", "/settings/categories", "/settings/tickets/qc",
    "/settings/tickets/assigned", "/settings/tickets/general", "/settings/customers/groups", "/settings/inventory/lists",
    "/settings/integrations/whatsapp", "/settings/notifications/alerts", "/settings/system/backup", "/settings/system/preferences",
  ];
  const isMedium = MEDIUM.some((p) => pathname === p || pathname.startsWith(p + "/"));

  return (
    <div className="flex -mx-4 -mt-2 -mb-4 sm:-mx-6 lg:-mx-8" style={{ height: "calc(100vh - 56px)" }}>
      {/* Desktop left nav — fixed height, own scroll for dropdowns */}
      <aside className="hidden lg:flex w-[290px] shrink-0 flex-col border-r border-border bg-card overflow-y-auto" style={{ height: "calc(100vh - 56px)", position: "sticky", top: 0 }}>
        <Suspense fallback={null}>
          <SettingsNav onNavigate={() => {}} />
        </Suspense>
      </aside>

      {/* Mobile nav toggle */}
      <button
        onClick={() => setMobileNavOpen(true)}
        className="lg:hidden fixed bottom-6 left-6 z-40 grid h-12 w-12 place-items-center rounded-full bg-[#4361EE] text-white shadow-lg hover:bg-[#3651d4] transition"
        aria-label="Open settings menu"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Mobile/Tablet nav drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-foreground/40 backdrop-blur-[2px]" onClick={() => setMobileNavOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[300px] flex flex-col bg-card shadow-2xl overflow-y-auto">
            <div className="flex items-center justify-between p-4 border-b border-border">
              <span className="text-sm font-bold">Settings</span>
              <button onClick={() => setMobileNavOpen(false)} className="grid h-8 w-8 place-items-center rounded-lg border border-border text-muted-foreground hover:bg-muted">
                <X className="h-4 w-4" />
              </button>
            </div>
            <Suspense fallback={null}>
              <SettingsNav onNavigate={() => setMobileNavOpen(false)} />
            </Suspense>
          </aside>
        </div>
      )}

      {/* Right content area — scrolls independently */}
      <main className="flex-1 min-w-0 overflow-y-auto">
        <div className={`${isWide ? "max-w-none" : isMedium ? "max-w-5xl" : "max-w-[820px]"} mx-auto px-4 py-6 sm:px-6 lg:px-8`}>
          {/* Origin-aware "← Back to <Module>" — renders only when Settings was
              opened from another module (via ?from=). Reusable across modules. */}
          <Suspense fallback={null}>
            <SettingsBackBar />
          </Suspense>
          {children}
        </div>
      </main>
    </div>
  );
}
