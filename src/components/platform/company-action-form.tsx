"use client";

import { useEffect, useState } from "react";
import { Ban, CalendarPlus, CreditCard, Layers, PlayCircle } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Label, Select, Textarea } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { requireFields } from "@/lib/form-validation";
import type { PlatformCompany, PlatformPlan } from "@/lib/platform-ui";

export type CompanyAction = "extend_trial" | "start_trial" | "activate" | "set_plan" | "suspend";

const META: Record<CompanyAction, { title: string; icon: typeof Ban; cta: string }> = {
  extend_trial: { title: "Extend trial", icon: CalendarPlus, cta: "Extend trial" },
  start_trial: { title: "Start a new trial", icon: PlayCircle, cta: "Start trial" },
  activate: { title: "Activate (paid)", icon: CreditCard, cta: "Activate" },
  set_plan: { title: "Change plan", icon: Layers, cta: "Change plan" },
  suspend: { title: "Suspend company", icon: Ban, cta: "Suspend" },
};
const DAYS = [3, 7, 14, 30].map((d) => ({ label: `${d} days`, value: String(d) }));
const MONTHS = [
  { label: "1 month", value: "1" },
  { label: "3 months", value: "3" },
  { label: "6 months", value: "6" },
  { label: "12 months", value: "12" },
  { label: "No end date", value: "" },
];

/* One centered form for every platform action on a company. */
export function CompanyActionForm({
  action, company, plans, onClose, onDone,
}: {
  action: CompanyAction | null;
  company: PlatformCompany;
  plans: PlatformPlan[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { apiFetch } = usePermissions();
  const [days, setDays] = useState("7");
  const [months, setMonths] = useState("1");
  const [plan, setPlan] = useState(company.plan ?? "pro");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!action) return;
    setDays("7"); setMonths("1"); setPlan(company.plan && company.plan !== "free" ? company.plan : "pro"); setReason(""); setTried(false);
  }, [action, company.plan]);

  if (!action) return null;
  const meta = META[action];
  const planOptions = (action === "start_trial" ? plans.filter((p) => p.id !== "free") : plans)
    .map((p) => ({ label: `${p.name} · ${p.max_stores ?? "∞"} stores · ${p.max_users ?? "∞"} users`, value: p.id }));

  async function submit() {
    if (busy || !action) return;
    setTried(true);
    if (action === "suspend" && !requireFields([["Reason", !reason.trim()]])) return;
    const body: Record<string, unknown> = { action };
    if (action === "extend_trial" || action === "start_trial") body.days = Number(days);
    if (action === "start_trial" || action === "activate" || action === "set_plan") body.plan = plan;
    if (action === "activate") body.months = months || null;
    if (action === "suspend") body.reason = reason.trim();
    setBusy(true);
    try {
      const res = await apiFetch(`/api/platform/companies/${company.id}`, { method: "PATCH", body: JSON.stringify(body) });
      if (!res.ok || !res.json?.ok) { toast.error(`${meta.title} failed`, { description: res.json?.error ?? "Please try again." }); return; }
      toast.success(`${meta.title}: done`, { description: company.name });
      onDone();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <RoxCenteredForm
      open={!!action}
      onClose={onClose}
      title={meta.title}
      subtitle={company.name}
      icon={meta.icon}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} loading={busy} variant={action === "suspend" ? "destructive" : "primary"}>{meta.cta}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {(action === "extend_trial" || action === "start_trial") && (
          <div className="space-y-1.5">
            <Label className="inline-flex items-center gap-1.5">
              {action === "extend_trial" ? "Add" : "Trial length"}
              {action === "extend_trial" && <InfoHint content="Days are added to the current end date, or from today if the trial already ended." />}
            </Label>
            <Select value={days} onChange={(e) => setDays(e.target.value)} options={DAYS} />
          </div>
        )}
        {(action === "start_trial" || action === "activate" || action === "set_plan") && (
          <div className="space-y-1.5">
            <Label>Plan</Label>
            <Select value={plan} onChange={(e) => setPlan(e.target.value)} options={planOptions} />
          </div>
        )}
        {action === "activate" && (
          <div className="space-y-1.5">
            <Label className="inline-flex items-center gap-1.5">
              Paid for
              <InfoHint content="When the paid period ends the company follows the trial-end setting (locked or Free plan) until it renews." />
            </Label>
            <Select value={months} onChange={(e) => setMonths(e.target.value)} options={MONTHS} />
          </div>
        )}
        {action === "suspend" && (
          <div className="space-y-1.5">
            <Label className="inline-flex items-center gap-1.5 text-amber-700">
              Reason *
              <InfoHint content="The company sees this reason on its lock screen. Nothing is deleted; Unsuspend restores access." />
            </Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="e.g. Payment pending since March"
              className="border-amber-300 bg-amber-50/60 focus:border-amber-500"
              aria-invalid={tried && !reason.trim() ? true : undefined}
            />
          </div>
        )}
      </div>
    </RoxCenteredForm>
  );
}
