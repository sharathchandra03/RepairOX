"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Store "Assigned" bucket (the kitchen-order slip for a store).

   When a Sales Agent routes a Lead to a store (Walk-In) or creates a Field job
   (Pickup & Drop / On-Site), the store sees it here as ONE list, keyed by the
   business id the customer quotes at the counter — L-003 for a lead, FJ-003 for
   a field job — never by phone number. A customer may give a different number
   than the one captured on the lead; the id is the identity that connects the
   Ticket back to the Lead and its Sales Agent.

   Data sources
     • Leads: DB mode → SECURITY DEFINER RPC store_assigned_leads (0148), so shop
       staff who cannot read the Lead Table can still see what is coming to
       THEIR store. Local mode → the in-memory leads.
     • Field jobs: useField().jobs (already store-scoped by RLS).
   ────────────────────────────────────────────────────────────────────────── */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { rowToLead, useLeads } from "@/lib/leads-context";
import { useField } from "@/lib/field-context";
import { useStoreContext } from "@/lib/store-context";
import { isInListDateRangeTz, type ListDatePreset } from "@/lib/date-filter";
import type { Lead } from "@/lib/leads-data";
import type { FieldJob } from "@/lib/field-data";

export type AssignedKind = "lead" | "field";

export interface AssignedItem {
  kind: AssignedKind;
  /** lead.id or job.id (the record to open / prefill from). */
  id: string;
  /** The id the customer quotes: L-003 / FJ-003. */
  refNo: string;
  /** For a field job, the originating lead's L-id (searchable). */
  leadNo: string;
  customer: string;
  phone: string;
  device: string;
  issue: string;
  storeId: string;
  storeName: string;
  /** The Sales Agent who owns the lead (credit holder). */
  agentName: string;
  /** ISO instant used for the date strip (routed / scheduled). */
  at: string;
  /** Free-form schedule hint ("Pickup 3 Jun, 10:00"). */
  note: string;
  linkedTicketId: string;
  lead?: Lead;
  job?: FieldJob;
}

/** Normalise an id the way a counter person types it: "l 3", "L-003", "fj003". */
export function normaliseRef(raw: string): string {
  return String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function matchesRef(item: AssignedItem, q: string): boolean {
  const n = normaliseRef(q);
  if (!n) return true;
  return normaliseRef(item.refNo).includes(n) || normaliseRef(item.leadNo).includes(n);
}

function leadToItem(l: Lead, storeName: string): AssignedItem {
  const dev = (Array.isArray(l.devices) && l.devices.length > 1) ? `${l.device || "Device"} +${l.devices.length - 1}` : l.device;
  return {
    kind: "lead", id: l.id, refNo: l.leadNo, leadNo: l.leadNo,
    customer: l.name, phone: l.number, device: dev || "", issue: l.issue || "",
    storeId: l.assignedStoreId || "", storeName: storeName || l.assignedStore || "",
    agentName: l.assignedToName || l.agent || "",
    at: l.routedAt || (l.date ? `${l.date}T${l.time || "00:00"}` : ""),
    note: "", linkedTicketId: l.linkedTicketId || "", lead: l,
  };
}

function jobToItem(j: FieldJob, storeName: string): AssignedItem {
  const day = j.pickupDate || "";
  const when = [day, j.pickupTime].filter(Boolean).join(" ");
  return {
    kind: "field", id: j.id, refNo: j.jobNo, leadNo: j.leadNo || "",
    customer: j.customer, phone: j.phone, device: j.device || "", issue: j.issue || "",
    storeId: j.branchId || "", storeName: storeName || j.branch || "",
    agentName: j.salesPersonName || "",
    at: day ? `${day}T${j.pickupTime || "00:00"}` : (j.createdAt || ""),
    note: when ? `Scheduled ${when}` : "", linkedTicketId: j.linkedTicketId || "", job: j,
  };
}

const ROLLING_PRESETS: ListDatePreset[] = ["today", "yesterday", "7days", "thismonth", "lastmonth"];

export function useStoreAssigned(opts: { preset: ListDatePreset; from?: string; to?: string; q: string; tz: string }) {
  const { preset, from, to, q, tz } = opts;
  const { leads: ctxLeads, mode } = useLeads();
  const { jobs } = useField();
  const { stores, activeStoreId } = useStoreContext();
  const [dbLeads, setDbLeads] = useState<Lead[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const useDb = mode === "db" && isSupabaseConfigured && !!supabase;
  const seq = useRef(0);

  const storeName = useCallback((id: string) => stores.find((s) => s.id === id)?.name || "", [stores]);

  const refresh = useCallback(async () => {
    if (!useDb) return;
    const my = ++seq.current;
    setLoading(true);
    // Rolling presets only need recent rows; wide presets load the newest 300.
    const winFrom = ROLLING_PRESETS.includes(preset) ? new Date(Date.now() - 70 * 86_400_000).toISOString() : null;
    const { data, error: err } = await supabase!.rpc("store_assigned_leads", { p_from: winFrom, p_to: null, p_q: q.trim() || null });
    if (my !== seq.current) return;
    setLoading(false);
    if (err) { setError(err.message); return; }
    setError("");
    setDbLeads(((data as any[]) || []).map(rowToLead).map((l, i) => {
      const r = (data as any[])[i];
      return Object.assign(l, { assignedStore: r.store_name || l.assignedStore });
    }));
  }, [useDb, preset, q]);

  useEffect(() => { void refresh(); }, [refresh]);
  // Keep the slip fresh while the page is open (new assignments land all day).
  useEffect(() => {
    if (!useDb) return;
    const iv = setInterval(() => void refresh(), 30_000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(iv); window.removeEventListener("focus", onFocus); };
  }, [useDb, refresh]);

  const all = useMemo<AssignedItem[]>(() => {
    const leadRows: Lead[] = useDb
      ? (dbLeads ?? [])
      : ctxLeads.filter((l) => (l.fulfilmentRoute || "").toUpperCase() === "STORE_VISIT" && !!(l.assignedStore || l.assignedStoreId));
    const leadItems = leadRows.map((l) => leadToItem(l, storeName(l.assignedStoreId || "") || l.assignedStore));
    const fieldItems = jobs.filter((j) => j.status !== "cancelled").map((j) => jobToItem(j, storeName(j.branchId || "") || j.branch));
    return [...leadItems, ...fieldItems];
  }, [useDb, dbLeads, ctxLeads, jobs, storeName]);

  const items = useMemo(() => {
    const hasQ = !!normaliseRef(q);
    return all
      .filter((it) => {
        // Active store scope (a specific store selected in the header).
        if (activeStoreId && it.storeId && it.storeId !== activeStoreId) return false;
        // Searching by id ignores the date window — the customer is standing at the counter.
        if (hasQ) return matchesRef(it, q);
        return !it.at || isInListDateRangeTz(it.at, preset, from, to, tz);
      })
      .sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  }, [all, q, preset, from, to, tz, activeStoreId]);

  return { items, loading, error, refresh, hydrated: !useDb || dbLeads !== null || !!error };
}

/** Fetch ONE lead for ticket prefill when the user cannot read it from the Lead Table. */
export async function fetchLeadForPush(leadId: string): Promise<Lead | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data, error } = await supabase.rpc("store_assigned_lead_get", { p_lead: leadId });
  if (error || !data) return null;
  return rowToLead(data);
}

/** Link the created Ticket back to the lead for users who cannot UPDATE leads. */
export async function linkTicketToLeadRpc(leadId: string, ticketId: string, label?: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const { data, error } = await supabase.rpc("lead_push_link_ticket", { p_lead: leadId, p_ticket: ticketId, p_label: label ?? null });
  return !error && data === true;
}

/** Where "Create Ticket" goes: the record id (never the phone) drives the prefill. */
export function ticketHrefFor(item: Pick<AssignedItem, "kind" | "id">): string {
  return item.kind === "lead"
    ? `/tickets/new?fromLead=${encodeURIComponent(item.id)}&from=assigned`
    : `/tickets/new?fromFieldJob=${encodeURIComponent(item.id)}&from=assigned`;
}
/** Full-page view: leads open the store-bucket detail, field jobs the existing trip page. */
export function viewHrefFor(item: Pick<AssignedItem, "kind" | "id">): string {
  return item.kind === "lead" ? `/assigned/${item.id}` : `/field/${item.id}`;
}

/** Link a created Ticket into the chain Lead → Field job → Ticket in one server call
 *  (works for users who can't edit leads / field jobs: store manager, reception, Ninja). */
export async function chainLinkTicket(ticketId: string, opts: { leadId?: string | null; jobId?: string | null }): Promise<{ ok: boolean; leadNo?: string; jobNo?: string }> {
  if (!isSupabaseConfigured || !supabase || !ticketId) return { ok: false };
  const isUuid = (v?: string | null) => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const { data, error } = await supabase.rpc("chain_link_ticket", {
    p_ticket: ticketId, p_lead: isUuid(opts.leadId) ? opts.leadId : null, p_job: isUuid(opts.jobId) ? opts.jobId : null,
  });
  if (error || !data) return { ok: false };
  return { ok: !!(data as any).ok, leadNo: (data as any).lead_no ?? undefined, jobNo: (data as any).job_no ?? undefined };
}
