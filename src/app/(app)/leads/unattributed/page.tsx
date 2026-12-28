"use client";

import { PageHeader } from "@/components/layout/page-header";
import { RequireCapability } from "@/components/common/require-capability";
import { CAP } from "@/lib/capabilities";
import { InfoHint } from "@/components/ui/info-hint";
import { UnattributedConversions } from "@/components/leads/unattributed-conversions";

export default function UnattributedLeadsPage() {
  return (
    <RequireCapability anyOf={CAP.lead.view}>
      <div className="space-y-5">
        <PageHeader
          eyebrow="Sales"
          title={<span className="inline-flex items-center gap-2">Unattributed Conversions<InfoHint label="About Unattributed Conversions">Walk-Ins and Tickets that were created without a lead link, for a customer who still has an open lead. Link them here so the lead shows its real outcome.</InfoHint></span>}
          subtitle="Operational records created without a lead link that still match an open lead — attribute them so no lead is left showing the wrong outcome."
        />
        <UnattributedConversions />
      </div>
    </RequireCapability>
  );
}
