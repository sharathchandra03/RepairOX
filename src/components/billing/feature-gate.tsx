"use client";
import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBilling } from "@/lib/use-billing";
import { FEATURE_LABELS, type FeatureKey } from "@/lib/plans";

/* Wrap any paid-only section. Shows an "Upgrade to unlock" panel when the
   company's current plan does not include the feature. Does not replace
   server/DB enforcement; pair it with a server check for real data. */
export function FeatureGate({ feature, children }: { feature: FeatureKey; children: React.ReactNode }) {
  const { loading, hasFeature } = useBilling();
  if (loading || hasFeature(feature)) return <>{children}</>;
  return (
    <div className="mx-auto mt-16 max-w-md rounded-2xl border-2 border-[#B3BFF6] bg-[#F7F9FF] p-8 text-center">
      <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] text-white">
        <Lock className="h-5 w-5" />
      </div>
      <h2 className="font-display text-lg font-bold">{FEATURE_LABELS[feature]} is a paid feature</h2>
      <p className="mt-1 text-[13px] text-muted-foreground">Upgrade your plan to unlock it. Your data is safe and nothing is deleted.</p>
      <Link href="/settings/store/billing" className="mt-4 inline-block">
        <Button size="sm">View plans</Button>
      </Link>
    </div>
  );
}
