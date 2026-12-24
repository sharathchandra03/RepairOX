"use client";
import { useCallback, useEffect, useState } from "react";
import { usePermissions } from "@/lib/permissions-context";
import type { FeatureKey, PlanRow } from "@/lib/plans";

export type BillingState = {
  plan: string;
  effectivePlan: PlanRow;
  status: string;
  trialEndsAt: string | null;
  trialDaysLeft: number | null;
  currentPeriodEnd: string | null;
  billingInterval: string | null;
  isInternal: boolean;
  usage: { stores: number; users: number };
  plans: PlanRow[];
};

/* Company plan + entitlements. The server (API + DB triggers) is the real
   gate; this only drives UI (locks, upgrade prompts, usage bars). */
export function useBilling() {
  const { apiFetch, authReady } = usePermissions();
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [paymentsConfigured, setPaymentsConfigured] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const res = await apiFetch("/api/billing");
    if (res.ok && res.json?.ok) {
      setBilling(res.json.billing ?? null);
      setPaymentsConfigured(!!res.json.paymentsConfigured);
    }
    setLoading(false);
  }, [apiFetch]);

  useEffect(() => {
    if (authReady) void refresh();
  }, [authReady, refresh]);

  /** True when billing isn't set up (older DB) so nothing is ever locked by mistake. */
  const hasFeature = useCallback(
    (key: FeatureKey) => (billing ? billing.effectivePlan.features.includes(key) : true),
    [billing]
  );
  return { billing, loading, paymentsConfigured, refresh, hasFeature };
}
