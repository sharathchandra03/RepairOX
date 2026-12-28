/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Unattributed records: candidate builder (pure, unit-tested).

   An "unattributed" record is a Walk-In or Ticket that has no lead behind it,
   although the same customer (Customer Master id, phone or email, never name)
   has an OPEN lead. This module decides which records qualify and which leads
   may claim them. Linking itself stays in LeadsProvider.linkOperationalRecord.

   A lead may claim a record only when ALL hold:
     1. identity matches (done by findOpenLeadMatches: open lead, no name match);
     2. the lead does not already hold a record of that kind (a lead has ONE
        linked walk-in and ONE linked ticket, linking again would overwrite it);
     3. the lead existed BEFORE the record (a record that predates the lead
        cannot be that lead's conversion);
     4. the record was created within ATTRIBUTION_WINDOW_DAYS of the lead, the
        same window used for "already owned by another agent" hints.
   A record already linked from either side is never listed.
   ────────────────────────────────────────────────────────────────────────── */
import {
  ACTIVE_OWNERSHIP_WINDOW_DAYS,
  findOpenLeadMatches,
  leadCreatedMs,
  operationalRecordAttributedElsewhere,
  type Lead,
  type OpenLeadMatch,
} from "@/lib/leads-data";

export const ATTRIBUTION_WINDOW_DAYS = ACTIVE_OWNERSHIP_WINDOW_DAYS;
const DAY_MS = 24 * 60 * 60 * 1000;

export type AttributionKind = "walk_in" | "ticket";

/** Minimal record shape, so the logic does not depend on the full store types. */
export interface AttributionSource {
  id: string;
  label: string;
  customer?: string;
  phone?: string;
  email?: string;
  customerId?: string;
  createdAt?: string;
  linkedLeadId?: string;
}

export interface AttributionMatch extends OpenLeadMatch {
  /** Days between lead creation and the record (0 = same day). null = unknown. */
  gapDays: number | null;
}

export interface AttributionCandidate {
  kind: AttributionKind;
  id: string;
  label: string;
  customer: string;
  phone?: string;
  email?: string;
  createdMs: number | null;
  matches: AttributionMatch[];
  /** More than one lead fits at the best confidence: the user must choose. */
  ambiguous: boolean;
  /** One clear high-confidence lead: safe to suggest as the answer. */
  best: AttributionMatch | null;
}

function recordMs(iso?: string): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

function holdsKind(lead: Lead, kind: AttributionKind): boolean {
  return kind === "walk_in" ? !!lead.linkedWalkInId : !!lead.linkedTicketId;
}

export function buildCandidate(kind: AttributionKind, rec: AttributionSource, leads: Lead[]): AttributionCandidate | null {
  if (rec.linkedLeadId) return null;
  if (!rec.phone && !rec.email && !rec.customerId) return null;
  if (operationalRecordAttributedElsewhere(leads, kind, rec.id)) return null;

  const created = recordMs(rec.createdAt);
  const matches: AttributionMatch[] = [];
  for (const m of findOpenLeadMatches(leads, { phone: rec.phone, email: rec.email, customerId: rec.customerId })) {
    if (holdsKind(m.lead, kind)) continue;
    const leadMs = leadCreatedMs(m.lead);
    let gapDays: number | null = null;
    if (created !== null && leadMs > 0) {
      if (created < leadMs) continue;                                   // record predates the lead
      if (created - leadMs > ATTRIBUTION_WINDOW_DAYS * DAY_MS) continue; // outside the window
      gapDays = Math.floor((created - leadMs) / DAY_MS);
    }
    matches.push({ ...m, gapDays });
  }
  if (matches.length === 0) return null;

  const rank = (c: string) => (c === "high" ? 0 : 1);
  // Best confidence first, then the lead created closest before the record.
  matches.sort((a, b) => rank(a.confidence) - rank(b.confidence) || (a.gapDays ?? 1e9) - (b.gapDays ?? 1e9));
  const topConf = matches[0].confidence;
  const atTop = matches.filter((m) => m.confidence === topConf);
  const ambiguous = atTop.length > 1;
  return {
    kind, id: rec.id, label: rec.label, customer: rec.customer || "Unnamed customer",
    phone: rec.phone, email: rec.email, createdMs: created,
    matches, ambiguous,
    best: !ambiguous && topConf === "high" ? matches[0] : null,
  };
}

export function buildAttributionCandidates(
  leads: Lead[],
  walkIns: AttributionSource[],
  tickets: AttributionSource[],
): AttributionCandidate[] {
  const out: AttributionCandidate[] = [];
  for (const w of walkIns) { const c = buildCandidate("walk_in", w, leads); if (c) out.push(c); }
  for (const t of tickets) { const c = buildCandidate("ticket", t, leads); if (c) out.push(c); }
  // Clear single answers first (fast to clear), then newest record first.
  out.sort((a, b) => Number(!!b.best) - Number(!!a.best) || (b.createdMs ?? 0) - (a.createdMs ?? 0));
  return out;
}
