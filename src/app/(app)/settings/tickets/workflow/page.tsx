"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { GitBranch, Flag, ArrowRight } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsNote } from "@/components/settings/settings-page";
import { Input } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { cn } from "@/lib/utils";
import { useStoreSettings } from "@/lib/store-settings";
import { usePermissions } from "@/lib/permissions-context";
import { STATUS_LABEL, type TicketStatus } from "@/lib/mock-data";

/* The real ticket lifecycle order, as implemented by the status system
 * (mock-data.ts TicketStatus + deriveTicketStatus rollup). This is a fixed
 * system-controlled progression — statuses themselves are code-level, so we
 * surface them read-only and let admins configure the parts that are genuinely
 * variable (default status, default SLA). */
const LIFECYCLE_ORDER: TicketStatus[] = [
  "in_progress",
  "waiting_approval",
  "waiting_parts",
  "repaired",
  "repaired_collected",
  "return",
  "return_collected",
];

/** Statuses eligible to be a NEW ticket's default. Terminal/collected states
 *  are excluded because a ticket should never START in a completed state. */
const DEFAULTABLE: TicketStatus[] = [
  "in_progress",
  "waiting_approval",
  "waiting_parts",
];

export default function WorkflowSettingsPage() {
  const { settings, updateSettings } = useStoreSettings();
  const { can } = usePermissions();
  const canManage = can("edit_ticket_settings") || can("manage_settings");

  const [defaultStatus, setDefaultStatus] = useState<string>(settings.ticketDefaultStatus);
  const [resMinutes, setResMinutes] = useState<string>(String(settings.ticketDefaultResolutionMinutes));
  const [saving, setSaving] = useState(false);

  useEffect(() => { setDefaultStatus(settings.ticketDefaultStatus); }, [settings.ticketDefaultStatus]);
  useEffect(() => { setResMinutes(String(settings.ticketDefaultResolutionMinutes)); }, [settings.ticketDefaultResolutionMinutes]);

  const handleSave = useCallback(() => {
    if (!canManage) return;
    setSaving(true);
    const mins = Math.max(1, Math.round(Number(resMinutes) || 59));
    updateSettings({
      ticketDefaultStatus: DEFAULTABLE.includes(defaultStatus as TicketStatus) ? defaultStatus : "in_progress",
      ticketDefaultResolutionMinutes: mins,
    });
    setTimeout(() => setSaving(false), 400);
  }, [canManage, defaultStatus, resMinutes, updateSettings]);

  const color = (s: TicketStatus) => settings.statusColors[s] || "#71717A";

  return (
    <SettingsPage
      breadcrumbs={[
        { label: "Tickets", href: "/settings/tickets/general" },
        { label: "Workflow" },
      ]}
      title="Workflow"
      description="Defaults and lifecycle for tickets."
      onSave={handleSave}
      saving={saving}
      canEdit={canManage}
    >
      <SettingsSection title="Defaults for New Tickets" description="Existing tickets are never rewritten" icon={Flag} tone="violet">
        <div className="space-y-1.5">
          <p className="text-[12.5px] font-medium text-muted-foreground">Default status</p>
          <div className="flex flex-wrap gap-2">
            {DEFAULTABLE.map((s) => {
              const active = defaultStatus === s;
              const c = color(s);
              return (
                <button
                  key={s}
                  disabled={!canManage}
                  onClick={() => setDefaultStatus(s)}
                  className={cn(
                    "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-left transition disabled:cursor-not-allowed",
                    active ? "border-[#4361EE] bg-indigo-50/50" : "border-border hover:border-zinc-300"
                  )}
                >
                  <span className="h-2 w-2 rounded-full ring-1 ring-inset ring-black/10" style={{ backgroundColor: c }} />
                  <span className="text-[12.5px] font-medium">{STATUS_LABEL[s]}</span>
                  {active && <span className="text-[10px] font-semibold text-[#4361EE]">Default</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="mt-3 w-40 space-y-1 border-t pt-3">
          <label className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            Resolution time (min)
            <InfoHint>Used to compute a ticket&apos;s due date when no custom resolution time is entered. Drives the overdue indicator in the ticket table. New tickets are due {Number(resMinutes) || 59} minute(s) after creation.</InfoHint>
          </label>
          <Input
            type="number"
            min={1}
            value={resMinutes}
            disabled={!canManage}
            onChange={(e: any) => setResMinutes(e.target.value)}
          />
        </div>
      </SettingsSection>

      <SettingsSection title="Status Lifecycle" description="System-controlled" icon={GitBranch} tone="indigo">
        <div className="flex flex-wrap items-center gap-1.5">
          {LIFECYCLE_ORDER.map((s, i) => {
            const c = color(s);
            return (
              <div key={s} className="flex items-center gap-1.5">
                <span
                  className="inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium ring-1 ring-inset"
                  style={{ backgroundColor: `${c}15`, color: c, boxShadow: `inset 0 0 0 1px ${c}30` }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c }} />
                  {STATUS_LABEL[s]}
                </span>
                {i < LIFECYCLE_ORDER.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-zinc-300" />}
              </div>
            );
          })}
        </div>
        <p className="mt-2.5 text-[11.5px] text-muted-foreground">
          Multi-device tickets derive their status from their devices. Colours are managed in{" "}
          <Link href="/settings/tickets/general" className="font-medium text-[#4361EE] hover:underline">Ticket Settings</Link>.
        </p>
        <SettingsNote tone="warn" className="mt-3">
          <span className="font-semibold text-amber-900">Invoice required for “Repaired &amp; Collected”.</span>{" "}
          A ticket can only move there after an invoice is generated for it. This is always enforced and cannot be bypassed from Settings.
        </SettingsNote>
      </SettingsSection>
    </SettingsPage>
  );
}
