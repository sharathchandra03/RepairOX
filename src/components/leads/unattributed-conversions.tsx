"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Unattributed Conversions (attribution safety net)
   Walk-Ins and Tickets created WITHOUT a lead link, for a customer who still
   has an OPEN lead. The user reviews each pair and links it, so the lead shows
   its real outcome. All matching rules live in lib/lead-attribution.ts (tested);
   the link itself goes through linkOperationalRecord, which also blocks
   attributing one record to two leads.
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useState } from "react";
import {
  Link2, Search, ShoppingBag, Ticket as TicketIcon, ShieldCheck, ScanSearch, UserCheck, GitMerge,
  CheckCircle2, AlertTriangle, ArrowRight, Sparkles, Phone, Mail,
} from "lucide-react";
import { useLeads } from "@/lib/leads-context";
import { useStore } from "@/lib/store";
import { usePermissions } from "@/lib/permissions-context";
import { allow, CAP } from "@/lib/capabilities";
import { walkInDisplayId } from "@/lib/walk-in-data";
import { useDisplayId } from "@/lib/display-id";
import {
  ATTRIBUTION_WINDOW_DAYS, buildAttributionCandidates,
  type AttributionCandidate, type AttributionMatch,
} from "@/lib/lead-attribution";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/ui/tabs";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Avatar } from "@/components/ui/avatar";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";

const PAGE = 20;
const KIND_LABEL = { walk_in: "Walk-In", ticket: "Ticket" } as const;

const fmtDate = (ms: number | null) =>
  ms === null ? "" : new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function gapText(d: number | null): string {
  if (d === null) return "";
  if (d === 0) return "Lead created the same day";
  return `Lead created ${d} day${d === 1 ? "" : "s"} before`;
}

/* ── Small pieces ───────────────────────────────────────────────────────── */
function Heading({ children, hint, className }: { children: React.ReactNode; hint: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      {children}
      <InfoHint label={`About ${typeof children === "string" ? children : "this section"}`}>{hint}</InfoHint>
    </span>
  );
}

function Stat({ label, hint, value, sub, tone }: {
  label: string; hint: React.ReactNode; value: number; sub: string; tone: "blue" | "emerald" | "amber" | "violet";
}) {
  const t = {
    blue: "from-[#2B3FA8] to-[#4361EE]",
    emerald: "from-emerald-600 to-emerald-400",
    amber: "from-amber-600 to-amber-400",
    violet: "from-violet-700 to-violet-400",
  }[tone];
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-card">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <Heading hint={hint}>{label}</Heading>
        </p>
        <span className={cn("h-2 w-8 rounded-full bg-gradient-to-r", t)} />
      </div>
      <p className="mt-1.5 text-3xl font-extrabold tabular-nums text-zinc-900">{value}</p>
      <p className="text-[11px] text-muted-foreground">{sub}</p>
    </div>
  );
}

function MatchRow({ m, best, canLink, busy, onLink }: {
  m: AttributionMatch; best: boolean; canLink: boolean; busy: boolean; onLink: () => void;
}) {
  const owner = m.lead.assignedToName || m.lead.agent || "Unassigned";
  return (
    <div className={cn(
      "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3 py-2.5",
      best ? "border-emerald-200 bg-emerald-50/60" : "border-border bg-card"
    )}>
      <div className="flex min-w-0 items-center gap-2.5">
        <Avatar name={owner} size={32} />
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold text-zinc-900">
            {m.lead.leadNo} <span className="font-normal text-zinc-500">· {m.lead.name || "Unnamed"}</span>
          </p>
          <p className="truncate text-[11px] text-muted-foreground">
            {owner}{m.gapDays !== null && <> · {gapText(m.gapDays)}</>}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {best && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
            <Sparkles className="h-3 w-3" /> Best match
          </span>
        )}
        <span
          title={m.confidence === "high" ? "Same customer record or same phone number." : "Same email only. Check before linking."}
          className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
            m.confidence === "high" ? "bg-[#EEF1FD] text-[#3347B8]" : "bg-amber-100 text-amber-700")}
        >
          {m.matchedOn} match
        </span>
        {canLink && (
          <button
            onClick={onLink}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#4361EE] px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-[#3A52D8] disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" /> Link
          </button>
        )}
      </div>
    </div>
  );
}

/* ── Main ───────────────────────────────────────────────────────────────── */
export function UnattributedConversions() {
  const { leads, linkOperationalRecord } = useLeads();
  const { walkIns, tickets } = useStore();
  const { can } = usePermissions();
  const { displayId } = useDisplayId();
  const canAttribute = allow(can, CAP.lead.assign) || allow(can, CAP.lead.reassign);

  const [tab, setTab] = useState<"all" | "walk_in" | "ticket">("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pending, setPending] = useState<{ c: AttributionCandidate; m: AttributionMatch } | null>(null);

  // Ticket ids are internal; resolve the business number at render time so it
  // updates when the display-id registry loads.
  const lab = (c: { kind: string; id: string; label: string }) => (c.kind === "ticket" ? displayId(c.id) : c.label);
  const candidates = useMemo(
    () =>
      buildAttributionCandidates(
        leads,
        walkIns.map((w) => ({
          id: w.id, label: walkInDisplayId(w), customer: w.customer, phone: w.phone, email: w.email,
          customerId: w.customerId, createdAt: w.createdAt, linkedLeadId: w.linkedLeadId,
        })),
        tickets.map((t) => ({
          id: t.id, label: t.id, customer: t.customer, phone: t.phone, email: t.email,
          customerId: t.customerId, createdAt: t.createdAt, linkedLeadId: t.linkedLeadId,
        })),
      ),
    [leads, walkIns, tickets],
  );

  const counts = useMemo(() => ({
    all: candidates.length,
    walk_in: candidates.filter((c) => c.kind === "walk_in").length,
    ticket: candidates.filter((c) => c.kind === "ticket").length,
    clear: candidates.filter((c) => c.best).length,
    choose: candidates.filter((c) => c.ambiguous).length,
  }), [candidates]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qd = q.replace(/\D/g, "");
    return candidates.filter((c) => {
      if (tab !== "all" && c.kind !== tab) return false;
      if (!q) return true;
      return (
        c.customer.toLowerCase().includes(q) || lab(c).toLowerCase().includes(q) ||
        (c.email || "").toLowerCase().includes(q) ||
        (qd.length >= 3 && (c.phone || "").replace(/\D/g, "").includes(qd)) ||
        c.matches.some((m) => (m.lead.leadNo || "").toLowerCase().includes(q))
      );
    });
  }, [candidates, tab, query]);

  async function confirmLink() {
    if (!pending) return;
    const { c, m } = pending;
    const key = `${c.kind}:${c.id}`;
    setPending(null);
    setBusyKey(key);
    try {
      await linkOperationalRecord(m.lead.id, c.kind, c.id, lab(c));
      toast.success("Linked", { description: `${lab(c)} is now attributed to ${m.lead.leadNo}.` });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* How it works */}
      <section className="overflow-hidden rounded-2xl border border-[#B3BFF6] bg-card shadow-card">
        <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-3.5 text-white">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><ShieldCheck className="h-[18px] w-[18px]" /></span>
          <div className="min-w-0">
            <h2 className="text-[14px] font-bold">
              <Heading hint={
                <>
                  Sometimes a customer with an open lead walks in, or a ticket is made for them, without anyone
                  linking it to the lead. The lead then looks unconverted. This page finds those records and
                  lets you connect them, so the lead shows its real outcome.
                </>
              }>What is “Unattributed”?</Heading>
            </h2>
            <p className="text-[12px] text-white/80">Records that belong to a lead but are not linked to it yet.</p>
          </div>
        </div>
        <ol className="grid gap-3 p-4 sm:grid-cols-3">
          {[
            { icon: ScanSearch, t: "We look for matches", d: "A Walk-In or Ticket with no lead is compared with open leads by customer record, phone or email. Never by name." },
            { icon: UserCheck, t: "You confirm the pair", d: `Only leads created before the record and within ${ATTRIBUTION_WINDOW_DAYS} days are offered. Pick the right lead and press Link.` },
            { icon: GitMerge, t: "The lead is updated", d: "The lead gets the record linked, a conversion event in its journey, and is marked Back-matched." },
          ].map((s, i) => (
            <li key={s.t} className="flex gap-3 rounded-xl bg-[#F7F9FF] p-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#EEF1FD] text-[#3347B8] ring-1 ring-inset ring-[#D6DCFA]"><s.icon className="h-[18px] w-[18px]" /></span>
              <div>
                <p className="text-[12.5px] font-semibold text-zinc-900">{i + 1}. {s.t}</p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{s.d}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="blue" label="To review" value={counts.all} sub="Records waiting for a decision"
          hint="Walk-Ins and Tickets with no lead link that match at least one open lead." />
        <Stat tone="emerald" label="Clear matches" value={counts.clear} sub="One lead fits, high confidence"
          hint="Exactly one open lead matches by customer record or phone. These are the quickest to confirm." />
        <Stat tone="amber" label="Needs your choice" value={counts.choose} sub="More than one lead fits"
          hint="Two or more leads match equally well (for example the same customer enquired twice). Pick the one this visit really belongs to." />
        <Stat tone="violet" label="Walk-Ins / Tickets" value={counts.walk_in + counts.ticket} sub={`${counts.walk_in} walk-ins · ${counts.ticket} tickets`}
          hint="How the pending records split between counter visits and repair tickets." />
      </div>

      {/* List */}
      <section className="rounded-2xl border border-border bg-card shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
          <h2 className="text-[13px] font-bold uppercase tracking-wider text-foreground">
            <Heading hint="Each card is one record with the open lead(s) it could belong to. Link only when you are sure they are the same customer enquiry. A link cannot be undone from this page.">
              Records to review
            </Heading>
          </h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedTabs
              size="sm"
              value={tab}
              onChange={(v) => { setTab(v as typeof tab); setShown(PAGE); }}
              options={[
                { value: "all", label: `All (${counts.all})` },
                { value: "walk_in", label: `Walk-Ins (${counts.walk_in})` },
                { value: "ticket", label: `Tickets (${counts.ticket})` },
              ]}
            />
            <div className="w-56">
              <Input value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }}
                placeholder="Search name, phone, ID or lead" iconLeft={<Search className="h-4 w-4" />} />
            </div>
          </div>
        </div>

        {!canAttribute && (
          <p className="mx-5 mt-4 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" /> You can review these records, but linking needs the lead assign or reassign permission.
          </p>
        )}

        <div className="p-5">
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-4 py-12 text-center">
              <CheckCircle2 className="h-9 w-9 text-emerald-500" />
              <p className="text-[14px] font-semibold text-zinc-800">
                {candidates.length === 0 ? "All caught up" : "No records match this filter"}
              </p>
              <p className="max-w-sm text-[12px] text-muted-foreground">
                {candidates.length === 0
                  ? "Every Walk-In and Ticket that matches an open lead is already linked."
                  : "Try another tab or clear the search."}
              </p>
            </div>
          ) : (
            <ul className="space-y-3.5">
              {visible.slice(0, shown).map((c) => {
                const key = `${c.kind}:${c.id}`;
                const isWalk = c.kind === "walk_in";
                return (
                  <li key={key} className="overflow-hidden rounded-2xl border border-border">
                    <div className="flex flex-wrap items-center gap-3 bg-[#F7F9FF] px-4 py-3">
                      <span className={cn("grid h-10 w-10 place-items-center rounded-xl text-white",
                        isWalk ? "bg-gradient-to-br from-amber-500 to-amber-400" : "bg-gradient-to-br from-indigo-600 to-indigo-400")}>
                        {isWalk ? <ShoppingBag className="h-5 w-5" /> : <TicketIcon className="h-5 w-5" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-bold text-zinc-900">
                          {c.customer} <span className="font-normal text-zinc-500">· {lab(c)}</span>
                        </p>
                        <p className="flex flex-wrap items-center gap-x-3 text-[11.5px] text-muted-foreground">
                          <span className="font-medium text-zinc-600">{KIND_LABEL[c.kind]}</span>
                          {c.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{c.phone}</span>}
                          {c.email && <span className="inline-flex items-center gap-1"><Mail className="h-3 w-3" />{c.email}</span>}
                          {c.createdMs !== null && <span>{fmtDate(c.createdMs)}</span>}
                        </p>
                      </div>
                      {c.ambiguous && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                          <AlertTriangle className="h-3 w-3" /> {c.matches.filter((m) => m.confidence === c.matches[0].confidence).length} leads fit. Choose one.
                        </span>
                      )}
                    </div>
                    <div className="space-y-2 p-3">
                      {c.matches.slice(0, 4).map((m) => (
                        <MatchRow key={m.lead.id} m={m} best={c.best?.lead.id === m.lead.id}
                          canLink={canAttribute} busy={busyKey === key}
                          onLink={() => setPending({ c, m })} />
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {visible.length > shown && (
            <button onClick={() => setShown((n) => n + PAGE)}
              className="mx-auto mt-4 flex items-center gap-1.5 rounded-lg border border-border px-4 py-2 text-[12px] font-semibold text-[#4361EE] hover:bg-[#EEF1FD]">
              Show more ({visible.length - shown} left) <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={confirmLink}
        danger={false}
        title="Link this record to the lead?"
        confirmLabel="Link"
        description={pending
          ? `${KIND_LABEL[pending.c.kind]} ${lab(pending.c)} (${pending.c.customer}) will be linked to lead ${pending.m.lead.leadNo} owned by ${pending.m.lead.assignedToName || pending.m.lead.agent || "no one"}. The lead's journey records the conversion and marks it Back-matched. This cannot be undone from this page.`
          : ""}
      />
    </div>
  );
}
