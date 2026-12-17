"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — display ids (permanent, CRM-wide).
   Records keep an internal primary key (TK-mxomxy79-2enzce, WK-…, a UUID) that
   users must NEVER see. People see the short business number only:
     Ticket T-092 · Invoice INV-098 · Lead L-040 · Field FJ-001 · Walk-In WK-012.
   This registry maps each internal id to its business number. It is fed once by
   <DisplayIdRegistry/> (mounted in providers) from the live ticket / walk-in / lead /
   field stores, so ANY screen, log or notification can turn a raw id into the short one:
     displayId("TK-mxomxy79-2enzce")            → "T-092"
     humanizeIds("Deducted parts for ticket TK-…") → "Deducted parts for ticket T-092"
   Use these wherever an id is shown. Never print `ticket.id` / `ticketId` directly.
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useSyncExternalStore } from "react";
import { useStore } from "@/lib/store";
import { useLeads } from "@/lib/leads-context";
import { useField } from "@/lib/field-context";
import { displayId, humanizeIds, setDisplayIds, subscribeDisplayIds, displayIdVersion } from "@/lib/display-id-core";
import { walkInDisplayId } from "@/lib/walk-in-data";

export { displayId, humanizeIds, setDisplayIds };

/** Re-renders the caller whenever the registry changes. */
export function useDisplayId() {
  useSyncExternalStore(subscribeDisplayIds, displayIdVersion, () => 0);
  return { displayId, humanizeIds };
}

/** Mount ONCE inside the data providers. Renders nothing. */
export function DisplayIdRegistry() {
  const { tickets, walkIns } = useStore();
  const { leads } = useLeads();
  const { jobs } = useField();
  useEffect(() => {
    const e: [string, string][] = [];
    for (const t of tickets) if (t.ticketNo) e.push([t.id, t.ticketNo]);
    for (const w of walkIns) e.push([w.id, walkInDisplayId(w)]);
    for (const l of leads) if (l.leadNo) e.push([l.id, l.leadNo]);
    for (const j of jobs) if (j.jobNo) e.push([j.id, j.jobNo]);
    setDisplayIds(e);
  }, [tickets, walkIns, leads, jobs]);
  return null;
}
