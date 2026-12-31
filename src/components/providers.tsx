"use client";

import { Fragment, useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PermissionsProvider, usePermissions } from "@/lib/permissions-context";
import { ThemeProvider } from "@/lib/theme-context";
import { StoreProvider } from "@/lib/store";
import { StoreProvider as ActiveStoreProvider } from "@/lib/store-context";
import { StoreSettingsProvider } from "@/lib/store-settings";
import { LeadsProvider } from "@/lib/leads-context";
import { WorkSessionProvider } from "@/lib/work-session-context";
import { DealsProvider } from "@/lib/lead-deals-context";
import { QuotationsProvider } from "@/lib/quotations-context";
import { FieldProvider } from "@/lib/field-context";
import { CatalogProvider } from "@/lib/catalog-context";
import { TicketFieldOptionsProvider } from "@/lib/ticket-field-options";
import { InventoryOpsProvider } from "@/lib/inventory-ops-context";
import { PayablesProvider } from "@/lib/payables-context";
import { CashBankProvider } from "@/lib/cash-bank-context";
import { EmployeeLedgerProvider } from "@/lib/employee-ledger";
import { AccountingProvider } from "@/lib/accounting-service";
import { DisplayIdRegistry } from "@/lib/display-id";
import { Toaster } from "@/components/ui/toaster";

/**
 * Every data provider loads its data in an effect gated on `authReady`, which
 * flips true once at page load (usually BEFORE anyone signs in) and never
 * changes again. Keying the data tree by the signed-in user id remounts it on
 * login / logout / user switch, so each provider performs a fresh load with a
 * valid session (no reload needed) and never shows the previous user's data.
 */
function SessionScope({ children }: { children: ReactNode }) {
  const { currentUser } = usePermissions();
  const pathname = usePathname();
  // On the login screen the key is FIXED, so the session changing mid-sign-in
  // (or a restored session) never remounts the form — no blank flash, no wiped
  // password. Leaving /login switches to the user id, so the data tree mounts
  // fresh with a valid session on the page we land on (no reload needed).
  const key = pathname === "/login" ? "login" : currentUser?.id ?? "anon";
  return <Fragment key={key}>{children}</Fragment>;
}

export function Providers({ children }: { children: ReactNode }) {
  // Scrolling over a focused number field must never change its value.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement && el.type === "number" && e.target === el) el.blur();
    };
    document.addEventListener("wheel", onWheel, { passive: true });
    return () => document.removeEventListener("wheel", onWheel);
  }, []);
  return (
    <PermissionsProvider>
      {/* Theme sits just inside Permissions so it can resolve the signed-in
          user's persisted preference, and wraps everything else so the whole
          app re-themes together. */}
      <ThemeProvider>
        {/* Active-store (multi-store) context. Sits above the business data
            store so reads can be filtered and writes stamped to the currently
            selected store, and above everything that renders the header
            selector / owner dashboard. */}
        <SessionScope>
        <ActiveStoreProvider>
        <StoreProvider>
        <TicketFieldOptionsProvider>
          <StoreSettingsProvider>
            {/* Work Session & Productivity. Sits inside StoreSettings (reads the
                org timezone) and only needs identity + permissions, so it sits
                high, outside the lead/field data providers it doesn't depend on. */}
            <WorkSessionProvider>
              <CatalogProvider>
                <AccountingProvider>
                  <LeadsProvider>
                    <DealsProvider>
                      <QuotationsProvider>
                        <FieldProvider><InventoryOpsProvider><PayablesProvider><CashBankProvider><EmployeeLedgerProvider><DisplayIdRegistry />{children}</EmployeeLedgerProvider></CashBankProvider></PayablesProvider></InventoryOpsProvider></FieldProvider>
                      </QuotationsProvider>
                    </DealsProvider>
                  </LeadsProvider>
                </AccountingProvider>
              </CatalogProvider>
            </WorkSessionProvider>
          </StoreSettingsProvider>
        </TicketFieldOptionsProvider>
        </StoreProvider>
        </ActiveStoreProvider>
        </SessionScope>
        {/* App-wide toast channel — surfaces background failures (e.g. failed
            Supabase saves) that would otherwise fail silently. */}
        <Toaster />
      </ThemeProvider>
    </PermissionsProvider>
  );
}
