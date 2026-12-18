"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Shop → Assigned → one Lead, read-only.
   The "order slip": everything the store needs to be READY before the customer
   arrives (who, what device, what issue, where, notes), plus the one action
   that matters — Create Ticket, pre-filled from this lead. Opens a full page
   (view-page standard), never a drawer. Read-only: no edit, no reassignment.
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Ticket as TicketIcon, UserRound, Smartphone, StickyNote, Route as RouteIcon, Phone, Mail, MapPin, ClipboardCheck } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailHero, DetailSection, DetailField, SummaryCard } from "@/components/common/detail-page";
import { Button } from "@/components/ui/button";
import { Can } from "@/components/common/can";
import { CAP } from "@/lib/capabilities";
import { useLeads } from "@/lib/leads-context";
import { fetchLeadForPush, ticketHrefFor } from "@/lib/store-assigned";
import { getLeadDevices, type Lead } from "@/lib/leads-data";
import { formatDateTime } from "@/lib/time-format";
import { useStoreSettings } from "@/lib/store-settings";

export default function AssignedLeadPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { leads } = useLeads();
  const { settings } = useStoreSettings();
  const tz = settings.timeZone || "Asia/Kolkata";
  const local = leads.find((l) => l.id === id);
  const [fetched, setFetched] = useState<Lead | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (local) return;
    let alive = true;
    void fetchLeadForPush(id).then((l) => { if (alive) { setFetched(l); setDone(true); } });
    return () => { alive = false; };
  }, [id, local]);
  const lead = local ?? fetched;

  if (!lead) {
    return (
      <div className="space-y-4">
        <BackPill fallback="/assigned" />
        <p className="text-sm text-muted-foreground">{done ? "This lead is not assigned to a store you can access." : "Loading…"}</p>
      </div>
    );
  }
  const devices = getLeadDevices(lead);
  const address = [lead.locationUnit, lead.location].filter(Boolean).join(", ");
  const ticketed = !!lead.linkedTicketId;

  return (
    <div className="space-y-6 pb-10">
      <DetailHero>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <BackPill fallback="/assigned" href="/assigned" />
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#4361EE]">Assigned to {lead.assignedStore || "your store"}</p>
              <h1 className="font-display text-[26px] font-extrabold tracking-tight">{lead.leadNo}</h1>
              <p className="text-sm text-muted-foreground">{lead.name || "Customer"}{lead.number ? ` · ${lead.number}` : ""}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ticketed ? (
              <Button variant="outline" className="gap-1.5" onClick={() => router.push(`/tickets/${lead.linkedTicketId}`)}>
                <ClipboardCheck className="h-4 w-4" /> Open ticket {lead.linkedTicketId}
              </Button>
            ) : (
              <Can permission={CAP.ticket.create}>
                <Button className="gap-1.5" onClick={() => router.push(ticketHrefFor({ kind: "lead", id: lead.id }))}>
                  <TicketIcon className="h-4 w-4" /> Create Ticket
                </Button>
              </Can>
            )}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <SummaryCard label="Sales agent" value={lead.assignedToName || lead.agent || "—"} />
          <SummaryCard label="Assigned on" value={lead.routedAt ? formatDateTime(lead.routedAt, { timeZone: tz }) : "—"} />
          <SummaryCard label="Devices" value={String(Math.max(devices.length, lead.device ? 1 : 0))} />
          <SummaryCard label="Ticket" value={lead.linkedTicketId || "Not created"} />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <DetailSection icon={UserRound} title="Customer" accent="blue">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DetailField label="Name" value={lead.name} highlight />
            <DetailField label="Phone" value={lead.number ? <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{lead.number}</span> : ""} />
            <DetailField label="Alternate phone" value={lead.alternateNumber} />
            <DetailField label="Email" value={lead.email ? <span className="inline-flex items-center gap-1"><Mail className="h-3 w-3" />{lead.email}</span> : ""} />
            <div className="sm:col-span-2">
              <DetailField label="Address" value={address ? <span className="inline-flex items-start gap-1"><MapPin className="mt-0.5 h-3 w-3 shrink-0" />{address}</span> : ""} />
            </div>
          </div>
        </DetailSection>

        <DetailSection icon={RouteIcon} title="Assignment" accent="sky">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DetailField label="Lead ID" value={lead.leadNo} highlight />
            <DetailField label="Store" value={lead.assignedStore} />
            <DetailField label="Sales agent" value={lead.assignedToName || lead.agent} />
            <DetailField label="Source" value={lead.source} />
            <DetailField label="Priority" value={lead.priority} />
            <DetailField label="Created" value={lead.date ? `${lead.date}${lead.time ? ` ${lead.time}` : ""}` : ""} />
          </div>
        </DetailSection>
      </div>

      <DetailSection icon={Smartphone} title={devices.length > 1 ? `Devices (${devices.length})` : "Device & issue"} accent="violet">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {(devices.length ? devices : [{ id: "d0", label: lead.device, issue: lead.issue, category: lead.category, subCategory: lead.subCategory, estimate: lead.estimate }]).map((d: any, i: number) => (
            <div key={d.id || i} className="space-y-2 rounded-xl border border-border bg-card/60 p-3.5">
              <p className="text-sm font-bold">{d.label || lead.device || `Device ${i + 1}`}</p>
              <DetailField flat label="Issue" value={d.issue || lead.issue} />
              <DetailField flat label="Category" value={[d.category, d.subCategory].filter(Boolean).join(" · ")} />
              <DetailField flat label="Estimate" value={d.estimate != null ? `₹${d.estimate}` : ""} />
            </div>
          ))}
        </div>
      </DetailSection>

      {(lead.comments || lead.finalRemarks) && (
        <DetailSection icon={StickyNote} title="Notes" accent="amber">
          <div className="space-y-2">
            {lead.comments && <p className="whitespace-pre-wrap rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">{lead.comments}</p>}
            {lead.finalRemarks && <p className="whitespace-pre-wrap rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">{lead.finalRemarks}</p>}
          </div>
        </DetailSection>
      )}
    </div>
  );
}
