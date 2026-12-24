"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Lock, LogOut, Mail, Phone, ShieldCheck, Sparkles, UserCog } from "lucide-react";
import { usePermissions } from "@/lib/permissions-context";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtDateShort as formatDate } from "@/lib/date-labels";
import type { CompanyAccessState } from "@/lib/company-access";

/* ──────────────────────────────────────────────────────────────────────────
   Company access in the browser: trial banner + lock screen.

   The server is the real gate (DB write guard a0_company_access_guard and
   requirePermission refuse writes once access ends); this only shows the user
   what is going on and stops them working in a company that is locked.
   ────────────────────────────────────────────────────────────────────────── */

export type CompanyAccess = {
  state: CompanyAccessState;
  message: string;
  companyName: string | null;
  plan: string | null;
  planName: string | null;
  subscriptionStatus: string | null;
  trialEndsAt: string | null;
  trialDaysLeft: number | null;
  periodEndsAt: string | null;
  isInternal: boolean;
  suspendedReason: string | null;
  isOwner: boolean;
  isPlatformAdmin: boolean;
};

export const SUPPORT_PHONE = process.env.NEXT_PUBLIC_SUPPORT_PHONE || "+91 7996611169";
export const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "";

/** Pages a locked company can still open (personal account, sign out). */
const LOCK_ALLOWED = ["/account"];

type Ctx = { access: CompanyAccess | null; refresh: () => Promise<void> };
const CompanyAccessContext = createContext<Ctx>({ access: null, refresh: async () => {} });

export function CompanyAccessProvider({ children }: { children: React.ReactNode }) {
  const { apiFetch, authReady, currentUser } = usePermissions();
  const [access, setAccess] = useState<CompanyAccess | null>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await apiFetch("/api/company/access");
      if (res.ok && res.json?.ok) setAccess(res.json as CompanyAccess);
    } finally {
      inFlight.current = false;
    }
  }, [apiFetch]);

  const signedIn = authReady && !!currentUser;
  useEffect(() => {
    if (!signedIn) { setAccess(null); return; }
    void refresh();
    // Re-check every 5 minutes and whenever the tab comes back, so a trial that
    // ends (or an extension / unsuspend by RepairOX) shows without a reload.
    const t = setInterval(() => void refresh(), 5 * 60_000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [signedIn, refresh]);

  const value = useMemo(() => ({ access, refresh }), [access, refresh]);
  return <CompanyAccessContext.Provider value={value}>{children}</CompanyAccessContext.Provider>;
}

export function useCompanyAccess() {
  return useContext(CompanyAccessContext);
}

export function isCompanyLocked(access: CompanyAccess | null): boolean {
  return !!access && (access.state === "expired" || access.state === "suspended");
}

export function lockAllowsPath(pathname: string): boolean {
  return LOCK_ALLOWED.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

/* ── Trial banner (slim strip above the top bar) ────────────────────────── */
export function TrialBanner() {
  const { access } = useCompanyAccess();
  if (!access || access.isInternal || access.state !== "ok" || access.trialDaysLeft === null) return null;
  const days = access.trialDaysLeft;
  const urgent = days <= 2;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-1.5 text-[12.5px] font-medium",
        urgent ? "bg-amber-50 text-amber-900 border-b border-amber-200" : "bg-[#EEF1FD] text-[#2B3FA8] border-b border-[#D6DDFB]"
      )}
      role="status"
    >
      <span className="inline-flex items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5" />
        Free trial{access.planName ? ` · ${access.planName} plan` : ""}:{" "}
        <b>{days === 0 ? "ends today" : `${days} day${days === 1 ? "" : "s"} left`}</b>
        {access.trialEndsAt && <span className="opacity-80">(until {formatDate(access.trialEndsAt)})</span>}
      </span>
      <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`} className="font-semibold underline-offset-2 hover:underline">
        Talk to us to upgrade · {SUPPORT_PHONE}
      </a>
    </div>
  );
}

/* ── Locked banner (shown on the pages a locked company may still open) ─── */
export function LockedBanner() {
  const { access } = useCompanyAccess();
  if (!isCompanyLocked(access)) return null;
  return (
    <div className="flex items-center justify-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-1.5 text-[12.5px] font-medium text-rose-800" role="alert">
      <Lock className="h-3.5 w-3.5" />
      {access!.message}
    </div>
  );
}

/* ── Full-screen lock ────────────────────────────────────────────────────── */
export function CompanyLockScreen() {
  const { access } = useCompanyAccess();
  const { logout } = usePermissions();
  const router = useRouter();
  if (!access) return null;
  const suspended = access.state === "suspended";
  const endedOn = access.subscriptionStatus === "trialing" ? access.trialEndsAt : access.periodEndsAt;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F9FF] px-4 py-10">
      <div className="w-full max-w-[520px] overflow-hidden rounded-2xl border border-[#D6DDFB] bg-white shadow-[0_24px_60px_-34px_rgba(40,60,160,0.45)]">
        <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-5 text-white">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30">
            <Lock className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[16px] font-bold leading-tight">
              {suspended ? "Account suspended" : "Your free trial has ended"}
            </p>
            <p className="truncate text-[12.5px] text-white/80">{access.companyName ?? "Your company"}</p>
          </div>
        </div>

        <div className="space-y-4 px-6 pb-6 pt-6">
          <p className="text-[14px] leading-relaxed text-zinc-700">{access.message}</p>
          {suspended && access.suspendedReason && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-800">
              Reason: {access.suspendedReason}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 text-[12.5px]">
            <div className="rounded-xl border border-border bg-[#F7F9FF] px-3.5 py-2.5">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Plan</p>
              <p className="font-semibold text-zinc-800">{access.planName ?? access.plan ?? "—"}</p>
            </div>
            <div className="rounded-xl border border-border bg-[#F7F9FF] px-3.5 py-2.5">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{suspended ? "Status" : "Ended on"}</p>
              <p className="inline-flex items-center gap-1.5 font-semibold text-zinc-800">
                <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                {suspended ? "Suspended" : endedOn ? formatDate(endedOn) : "—"}
              </p>
            </div>
          </div>
          <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12.5px] text-emerald-800">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            Nothing has been deleted. Your customers, tickets and invoices come back as soon as the account is active again.
          </p>

          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`} className="flex-1">
              <Button type="button" className="w-full">
                <Phone className="h-4 w-4" />
                Call RepairOX · {SUPPORT_PHONE}
              </Button>
            </a>
            {SUPPORT_EMAIL && (
              <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Activate ${access.companyName ?? "my company"}`)}`} className="flex-1">
                <Button type="button" variant="outline" className="w-full">
                  <Mail className="h-4 w-4" />
                  Email us
                </Button>
              </a>
            )}
          </div>
          <div className="flex items-center justify-between border-t border-border pt-4">
            <Button type="button" variant="ghost" size="sm" onClick={() => router.push("/account")}>
              <UserCog className="h-4 w-4" />
              My Account
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => { logout(); router.replace("/login"); }}
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
