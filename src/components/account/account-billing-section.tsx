"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Billing / Subscription entry on My Account (permission-controlled)
   Billing exposes ORGANIZATION-level subscription information, so it is gated
   on `CAP.account.billing` (`manage_subscription`, coarse `manage_settings`
   fallback). The caller has already checked the capability.
   The plan, usage and upgrade flow live in ONE place, Settings → Store →
   Billing & Plan, so this section only points there instead of duplicating it.
   ────────────────────────────────────────────────────────────────────────── */
import Link from "next/link";
import { ArrowRight, CreditCard } from "lucide-react";
import { DetailSection } from "@/components/common/detail-page";

export function AccountBillingSection() {
  return (
    <DetailSection icon={CreditCard} title="Billing & Subscription" accent="emerald">
      <p className="-mt-1 mb-4 text-[12px] text-muted-foreground">
        Your organization&apos;s plan, usage and upgrade options.
      </p>
      <Link
        href="/settings/store/billing"
        className="group flex items-center gap-4 rounded-xl border border-border bg-card px-5 py-4 transition hover:border-[#4361EE]/40 hover:shadow-card"
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
          <CreditCard className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Open Billing &amp; Plan</span>
          <span className="block text-[12px] text-muted-foreground">See your current plan, store and user limits, and upgrade.</span>
        </span>
        <ArrowRight className="h-4 w-4 text-[#4361EE] transition-transform group-hover:translate-x-0.5" />
      </Link>
    </DetailSection>
  );
}
