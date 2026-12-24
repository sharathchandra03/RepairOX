"use client";
/* Settings → Leads → Store Mode & SLA
   Org-level Lead Management configuration (Single vs Multi store, default lead
   store, first-response SLA). Moved here from Store Information so it lives
   inside the Leads section of Settings. Both controls save instantly. */
import { Target } from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { LeadStoreModeSection } from "@/components/leads/settings/lead-store-mode-card";
import { LeadFirstResponseSlaSection } from "@/components/leads/settings/lead-sla-card";
import { RequireCapability } from "@/components/common/require-capability";
import { CAP } from "@/lib/capabilities";
import { useCanEdit } from "@/lib/use-can-edit";

export default function LeadStoreModePage() {
  return (
    <RequireCapability
      anyOf={CAP.settings.viewAny}
      title="Settings are restricted"
      description="Your role can't view settings. Ask an administrator to grant it in Settings → Roles & Permissions."
    >
      <Inner />
    </RequireCapability>
  );
}

function Inner() {
  const canEdit = useCanEdit(CAP.lead.settings);
  return (
    <SettingsPage
      breadcrumbs={[{ label: "Leads", href: "/settings/leads/form-edit" }, { label: "Store Mode & SLA" }]}
      title="Store Mode & SLA"
      description="Which store gets new leads, and how fast they need a first response."
      canEdit={canEdit}
    >
      <SettingsSection title="Lead store & first-response SLA" description="Saves instantly." icon={Target}>
        <LeadStoreModeSection canEdit={canEdit} />
        <div className="mt-3 border-t border-border pt-3">
          <LeadFirstResponseSlaSection canEdit={canEdit} />
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
