"use client";

import { useEffect, useState } from "react";
import { Settings2 } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import type { PlatformPlan } from "@/lib/platform-ui";

export type PlatformSettings = {
  trial_end_behaviour: "lock" | "downgrade" | string;
  default_trial_days: number | string;
  default_trial_plan: string;
};

const BEHAVIOUR = [
  { label: "Lock the company (read-only, lock screen)", value: "lock" },
  { label: "Keep working on the Free plan limits", value: "downgrade" },
];
const DAYS = [3, 5, 7, 10, 14, 21, 30].map((d) => ({ label: `${d} days`, value: String(d) }));

/* Platform console → Trial settings: what happens when a trial ends, and the
   default trial length / plan for new signups and new companies. */
export function PlatformSettingsForm({
  open, onClose, plans, settings, onSaved,
}: {
  open: boolean;
  onClose: () => void;
  plans: PlatformPlan[];
  settings: PlatformSettings;
  onSaved: () => void;
}) {
  const { apiFetch } = usePermissions();
  const [behaviour, setBehaviour] = useState(String(settings.trial_end_behaviour));
  const [days, setDays] = useState(String(settings.default_trial_days));
  const [plan, setPlan] = useState(String(settings.default_trial_plan));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBehaviour(String(settings.trial_end_behaviour));
    setDays(String(settings.default_trial_days));
    setPlan(String(settings.default_trial_plan));
  }, [open, settings]);

  const dayOptions = DAYS.some((d) => d.value === days) ? DAYS : [...DAYS, { label: `${days} days`, value: days }];

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await apiFetch("/api/platform/settings", {
        method: "PATCH",
        body: JSON.stringify({ trialEndBehaviour: behaviour, defaultTrialDays: Number(days), defaultTrialPlan: plan }),
      });
      if (!res.ok || !res.json?.ok) { toast.error("Settings not saved", { description: res.json?.error ?? "Please try again." }); return; }
      toast.success("Trial settings saved");
      onSaved();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title="Trial settings"
      subtitle="Applies to every client company on RepairOX"
      icon={Settings2}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} loading={busy}>Save settings</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label className="inline-flex items-center gap-1.5">
            When a trial or paid period ends
            <InfoHint content="Lock: the company sees a lock screen and can't add or change anything, but nothing is deleted. Free plan: it keeps working within the Free plan limits (1 store, 3 users)." />
          </Label>
          <Select value={behaviour} onChange={(e) => setBehaviour(e.target.value)} options={BEHAVIOUR} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Default trial length</Label>
            <Select value={days} onChange={(e) => setDays(e.target.value)} options={dayOptions} />
          </div>
          <div className="space-y-1.5">
            <Label className="inline-flex items-center gap-1.5">
              Trial plan
              <InfoHint content="The plan a new company uses during its trial (its store and user limits and features)." />
            </Label>
            <Select
              value={plan}
              onChange={(e) => setPlan(e.target.value)}
              options={plans.filter((p) => p.id !== "free").map((p) => ({ label: p.name, value: p.id }))}
            />
          </div>
        </div>
      </div>
    </RoxCenteredForm>
  );
}
