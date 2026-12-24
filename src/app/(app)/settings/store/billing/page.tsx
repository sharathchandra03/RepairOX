"use client";
import { useState } from "react";
import { Building2, Check, Crown, Minus, Sparkles, Users } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsNote } from "@/components/settings/settings-page";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { useBilling } from "@/lib/use-billing";
import { FEATURE_LABELS, type FeatureKey, type PlanRow } from "@/lib/plans";
import { cn } from "@/lib/utils";
import { RequireCapability } from "@/components/common/require-capability";
import { CAP } from "@/lib/capabilities";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const FEATURE_ORDER = Object.keys(FEATURE_LABELS) as FeatureKey[];

function UsageBar({ icon: Icon, label, used, max }: { icon: React.ElementType; label: string; used: number; max: number | null }) {
  const pct = max === null ? 0 : Math.min(100, Math.round((used / Math.max(1, max)) * 100));
  const full = max !== null && used >= max;
  return (
    <div className="rounded-xl border border-[#E3E8FB] bg-white p-4">
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#EEF1FD] text-[#3347B8]"><Icon className="h-4 w-4" /></span>
        <div className="flex-1">
          <div className="text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
          <div className="font-display text-xl font-bold leading-tight">
            {used}
            <span className="text-[13px] font-semibold text-muted-foreground"> / {max === null ? "Unlimited" : max}</span>
          </div>
        </div>
        {full && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-600">Limit reached</span>}
      </div>
      {max !== null && (
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#E3E8FB]">
          <div className={cn("h-full rounded-full transition-all", full ? "bg-red-500" : "bg-[#4361EE]")} style={{ width: `${Math.max(pct, 4)}%` }} />
        </div>
      )}
    </div>
  );
}

function Row({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-start gap-2.5 text-[13px] leading-snug", on ? "text-foreground" : "text-muted-foreground/60")}>
      <span className={cn("mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full",
        on ? "bg-emerald-100 text-emerald-700" : "bg-muted text-muted-foreground/60")}>
        {on ? <Check className="h-3 w-3" strokeWidth={3} /> : <Minus className="h-3 w-3" />}
      </span>
      <span>{children}</span>
    </li>
  );
}

function PlanCard({ plan, interval, current, busy, disabled, onUpgrade }: {
  plan: PlanRow; interval: "monthly" | "yearly"; current: boolean; busy: boolean; disabled: boolean; onUpgrade: () => void;
}) {
  const price = interval === "monthly" ? plan.price_monthly : plan.price_yearly;
  const popular = plan.id === "pro";
  return (
    <div className={cn(
      "relative flex flex-col rounded-2xl border-2 bg-white p-5 shadow-sm transition",
      current ? "border-[#4361EE] bg-[#F5F7FF] ring-4 ring-[#4361EE]/10" : "border-zinc-200 hover:border-[#4361EE]/40"
    )}>
      {(current || popular) && (
        <span className={cn("absolute -top-2.5 right-4 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white",
          current ? "bg-[#4361EE]" : "bg-amber-500")}>
          {current ? "Current plan" : "Most popular"}
        </span>
      )}
      <h3 className="font-display text-[17px] font-bold">{plan.name}</h3>
      <p className="mt-1 min-h-[34px] text-[12px] leading-snug text-muted-foreground">{plan.description}</p>
      <div className="mt-3 flex h-[44px] items-baseline gap-1">
        <span className="font-display text-[30px] font-bold leading-none">{inr(price)}</span>
        <span className="text-[12px] font-medium text-muted-foreground">/ {interval === "monthly" ? "month" : "year"}</span>
      </div>
      <div className="my-4 h-px bg-[#E3E8FB]" />
      <ul className="flex-1 space-y-2.5">
        <Row on>{plan.max_stores === null ? "Unlimited stores" : `${plan.max_stores} store${plan.max_stores === 1 ? "" : "s"}`}</Row>
        <Row on>{plan.max_users === null ? "Unlimited users" : `${plan.max_users} users`}</Row>
        {FEATURE_ORDER.map((f) => <Row key={f} on={plan.features.includes(f)}>{FEATURE_LABELS[f]}</Row>)}
      </ul>
      <button
        type="button"
        disabled={current || plan.id === "free" || disabled}
        onClick={onUpgrade}
        className={cn(
          "mt-5 h-10 w-full rounded-xl text-[13px] font-bold transition",
          current ? "cursor-default bg-[#EEF1FD] text-[#3347B8]"
            : plan.id === "free" ? "cursor-default bg-muted text-muted-foreground"
            : "bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] text-white shadow-md hover:brightness-110 disabled:opacity-60"
        )}
      >
        {current ? "Your current plan" : plan.id === "free" ? "Included for everyone" : busy ? "Opening checkout..." : `Upgrade to ${plan.name}`}
      </button>
    </div>
  );
}

export default function BillingPage() {
  return (
    <RequireCapability
      anyOf={CAP.account.billing}
      title="Billing is restricted"
      description="Your role can't view the organization's plan and billing. Ask an administrator to grant it in Settings → Roles & Permissions."
    >
      <BillingInner />
    </RequireCapability>
  );
}

function BillingInner() {
  const { apiFetch } = usePermissions();
  const { billing, loading, paymentsConfigured } = useBilling();
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");
  const [busy, setBusy] = useState<string | null>(null);
  const crumbs = [{ label: "Store", href: "/settings/store" }, { label: "Billing & Plan" }];

  async function upgrade(planId: string) {
    setBusy(planId);
    const res = await apiFetch("/api/billing/checkout", { method: "POST", body: JSON.stringify({ plan: planId, interval }) });
    setBusy(null);
    if (res.ok && res.json?.url) { window.location.href = res.json.url; return; }
    toast.error(res.json?.error ?? "Could not start checkout");
  }

  if (loading) {
    return <SettingsPage breadcrumbs={crumbs} title="Billing & Plan"><div className="h-60 animate-pulse rounded-2xl bg-muted" /></SettingsPage>;
  }
  if (!billing) {
    return <SettingsPage breadcrumbs={crumbs} title="Billing & Plan"><p className="text-sm text-muted-foreground">Billing is not set up for this workspace yet.</p></SettingsPage>;
  }

  const cur = billing.effectivePlan;
  const onTrial = billing.status === "trialing" && billing.trialDaysLeft !== null;
  const lapsed = billing.plan !== "free" && cur.id === "free" && !billing.isInternal;
  const statusLabel = billing.isInternal ? "Internal" : onTrial ? "Trial" : lapsed ? "Ended" : billing.status === "past_due" ? "Payment due" : "Active";

  return (
    <SettingsPage breadcrumbs={crumbs} title="Billing & Plan" description="Your current plan, usage and upgrade options.">
      {billing.isInternal && (
        <SettingsNote tone="success">
          This is an internal company. All features are unlocked and no limits apply.
        </SettingsNote>
      )}
      {onTrial && (
        <SettingsNote tone="warn">
          <span className="inline-flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5" /> {billing.trialDaysLeft} day(s) left in your free trial. Pick a plan to keep every feature.</span>
        </SettingsNote>
      )}
      {lapsed && (
        <SettingsNote tone="warn" className="border-red-200 bg-red-50 text-red-700">
          Your paid plan has ended and you are on Free. Your data is safe. Existing stores and users keep working, but you cannot add more until you upgrade.
        </SettingsNote>
      )}

      <SettingsSection icon={Crown} tone="emerald" title="Current plan" description="What your company can use right now"
        action={
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-[12px] font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200">
            {cur.name} · {statusLabel}
          </span>
        }>
        <div className="grid gap-4 md:grid-cols-2">
          <UsageBar icon={Building2} label="Active stores" used={billing.usage.stores} max={cur.max_stores} />
          <UsageBar icon={Users} label="Active users" used={billing.usage.users} max={cur.max_users} />
        </div>
        {billing.currentPeriodEnd && billing.status === "active" && !billing.isInternal && (
          <p className="mt-3 text-[12px] text-muted-foreground">Renews on {new Date(billing.currentPeriodEnd).toLocaleDateString()}</p>
        )}
      </SettingsSection>

      <SettingsSection icon={Sparkles} tone="blue" title="Plans" description="Upgrade any time. Your data is never deleted."
        action={
          <div className="inline-flex rounded-full bg-white p-0.5 text-[12px] font-bold ring-1 ring-inset ring-[#B3BFF6]">
            {(["monthly", "yearly"] as const).map((i) => (
              <button key={i} type="button" onClick={() => setInterval(i)}
                className={cn("rounded-full px-3.5 py-1 transition", interval === i ? "bg-[#4361EE] text-white" : "text-[#3347B8] hover:bg-[#EEF1FD]")}>
                {i === "monthly" ? "Monthly" : "Yearly · 2 months free"}
              </button>
            ))}
          </div>
        }>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {billing.plans.map((p) => (
            <PlanCard key={p.id} plan={p} interval={interval} current={p.id === cur.id}
              busy={busy === p.id} disabled={busy !== null || billing.isInternal} onUpgrade={() => upgrade(p.id)} />
          ))}
        </div>
        {!paymentsConfigured && !billing.isInternal && (
          <p className="mt-4 text-[12px] text-muted-foreground">Online payment is not switched on yet. Contact RepairOX support to activate a plan.</p>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
