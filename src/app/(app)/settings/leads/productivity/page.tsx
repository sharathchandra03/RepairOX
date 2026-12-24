"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Settings → Leads → Productivity.
   Org-level Work Session / Productivity configuration for Sales Agents. Today
   it holds the break-reminder threshold. Gated by CAP.lead.settings — a
   view-tier user sees it read-only.
   ────────────────────────────────────────────────────────────────────────── */
import { Gauge } from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { RequireCapability } from "@/components/common/require-capability";
import { ProductivitySettingsSection } from "@/components/leads/settings/productivity-settings-card";
import { CAP } from "@/lib/capabilities";
import { useCanEdit } from "@/lib/use-can-edit";

export default function LeadProductivitySettingsPage() {
  return (
    <RequireCapability
      anyOf={CAP.settings.viewAny}
      title="Settings are restricted"
      description="Your role can't view settings. Ask an administrator to grant it in Settings → Roles & Permissions."
    >
      <ProductivitySettingsInner />
    </RequireCapability>
  );
}

function ProductivitySettingsInner() {
  const canEdit = useCanEdit(CAP.lead.settings);
  return (
    <SettingsPage
      breadcrumbs={[{ label: "Leads", href: "/settings/leads/form-edit" }, { label: "Productivity" }]}
      title="Productivity"
      description="Keep Sales Agent work-session time accurate."
      canEdit={canEdit}
    >
      <SettingsSection title="Break Reminder" description="Remind agents to resume work after a break." icon={Gauge}>
        <ProductivitySettingsSection canEdit={canEdit} />
      </SettingsSection>
    </SettingsPage>
  );
}
