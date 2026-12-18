"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Shop → Assigned.
   The store's "order slip" bucket: every Lead routed to this store (L-003) and
   every Field job (FJ-003) that concerns it, so staff know what is coming and
   can prepare — then bill the customer WITHOUT asking for a phone number. The
   customer quotes the id; Create Ticket pre-fills everything from the record and
   links the Ticket back to it, so the Sales Agent sees the outcome.

   Default view: TODAY. Searching by id ignores the date strip. Open to anyone
   with shop-module access (no extra permission yet, by product decision).
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Ticket as TicketIcon, ClipboardCheck, Truck, UserRound, Store as StoreIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/tabs";
import { Pagination } from "@/components/ui/pagination";
import { DateRangePicker } from "@/components/filters/date-range-picker";
import { TableSearch } from "@/components/common/table-utility-bar";
import { EmptyStateCharacter } from "@/components/common/empty-state-character";
import { Can } from "@/components/common/can";
import { CAP } from "@/lib/capabilities";
import { cn } from "@/lib/utils";
import { STANDARD_DATE_STRIP, type ListDatePreset } from "@/lib/date-filter";
import { useStoreSettings } from "@/lib/store-settings";
import { useStoreAssigned, ticketHrefFor, viewHrefFor, type AssignedItem, type AssignedKind } from "@/lib/store-assigned";
import { FIELD_STATUS_LABEL } from "@/lib/field-data";
import { formatClock } from "@/lib/time-format";

const PAGE_SIZES = [10, 20, 50, 100];

type KindTab = "all" | AssignedKind;

export default function AssignedPage() {
  const router = useRouter();
  const { settings } = useStoreSettings();
  const tz = settings.timeZone || "Asia/Kolkata";
  const [preset, setPreset] = useState<ListDatePreset>("today"); // default = today
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<KindTab>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const { items, loading, error, hydrated } = useStoreAssigned({ preset, from: customFrom, to: customTo, q, tz });

  const counts = useMemo(() => ({
    all: items.length,
    lead: items.filter((i) => i.kind === "lead").length,
    field: items.filter((i) => i.kind === "field").length,
  }), [items]);
  const rows = useMemo(() => (kind === "all" ? items : items.filter((i) => i.kind === kind)), [items, kind]);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = useMemo(() => rows.slice((currentPage - 1) * pageSize, currentPage * pageSize), [rows, currentPage, pageSize]);
  useEffect(() => { setPage(1); }, [preset, customFrom, customTo, q, kind, pageSize]);

  const searching = q.trim().length > 0;

  return (
    <div className="space-y-5 rox-lock-root">
      <PageHeader
        eyebrow="Shop"
        title="Assigned"
        subtitle="Customers assigned to your store, ready to bill. Find them by Lead ID or Field ID."
      />

      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 max-w-full overflow-x-auto px-0.5 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <SegmentedTabs
              value={preset}
              onChange={(v) => setPreset(v as ListDatePreset)}
              options={STANDARD_DATE_STRIP.map((d) => ({ label: d.label, value: d.value }))}
              size="sm"
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <TableSearch
              value={q}
              onChange={setQ}
              placeholder="Search by ID (L-003, FJ-003)…"
              animatedPrefix="Search by "
              animatedWords={["lead ID  L-003", "field ID  FJ-003"]}
              className="w-64"
            />
          </div>
        </div>
        <DateRangePicker
          open={preset === "custom"}
          from={customFrom}
          to={customTo}
          onFromChange={(v) => { setCustomFrom(v); setPreset("custom"); }}
          onToChange={(v) => { setCustomTo(v); setPreset("custom"); }}
        />
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedTabs
            value={kind}
            onChange={(v) => setKind(v as KindTab)}
            size="sm"
            options={[
              { label: `All · ${counts.all}`, value: "all" },
              { label: `Leads · ${counts.lead}`, value: "lead" },
              { label: `Field · ${counts.field}`, value: "field" },
            ]}
          />
          {searching && <span className="text-[12px] text-muted-foreground">Showing every date for “{q.trim()}”.</span>}
        </div>
      </div>

      <div className="rox-table-card rox-grid-scroll rox-lock-grow overflow-auto shadow-card">
        <table className="w-full table-fixed text-[14px]" style={{ minWidth: 1180 }}>
          <colgroup>
            <col style={{ width: 130 }} /><col style={{ width: 190 }} /><col style={{ width: 250 }} /><col style={{ width: 150 }} />
            <col style={{ width: 150 }} /><col style={{ width: 130 }} /><col style={{ width: 160 }} /><col style={{ width: 170 }} />
          </colgroup>
          <thead className="rox-table-head sticky top-0 z-[6] [&_th]:!text-white"
            style={{ background: "#5368D4", color: "#ffffff", borderBottom: "2px solid rgba(255,255,255,0.35)" }}>
            <tr className="text-[12px] font-bold uppercase tracking-wider">
              <th className="px-4 py-4 text-left">ID</th>
              <th className="px-4 py-4 text-left">Customer</th>
              <th className="px-4 py-4 text-left">Device &amp; issue</th>
              <th className="px-4 py-4 text-left">Sales agent</th>
              <th className="px-4 py-4 text-left">Store</th>
              <th className="px-4 py-4 text-left">Date &amp; time</th>
              <th className="px-4 py-4 text-center">Status</th>
              <th className="px-4 py-4 text-center">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {paged.map((it) => (
              <Row key={`${it.kind}:${it.id}`} item={it} tz={tz}
                onView={() => router.push(viewHrefFor(it))}
                onTicket={() => router.push(ticketHrefFor(it))}
                onOpenTicket={() => router.push(`/tickets/${it.linkedTicketId}`)} />
            ))}
          </tbody>
        </table>
        {hydrated && rows.length === 0 && !loading && (
          <div className="flex flex-col items-center gap-2 p-12 text-center">
            <EmptyStateCharacter variant="field" />
            <p className="font-semibold">{searching ? `No lead or field job matches “${q.trim()}”` : "Nothing assigned for this period"}</p>
            <p className="text-sm text-muted-foreground">
              {searching ? "Check the ID with the customer (for example L-003 or FJ-003)." : "New assignments from Sales and Field appear here the moment they are routed to your store."}
            </p>
            {error && <p className="text-xs text-rose-600">{error}</p>}
          </div>
        )}
        {(!hydrated || (loading && rows.length === 0)) && <div className="p-12 text-center text-sm text-muted-foreground">Loading assignments…</div>}
      </div>

      <Pagination page={currentPage} totalPages={totalPages} onPageChange={setPage} totalItems={rows.length} pageSize={pageSize}
        pageSizeOptions={PAGE_SIZES} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} itemLabel="assignment" className="rox-lock-footer -mt-3 !py-0" />
    </div>
  );
}

/** Two-line date + time, same shape on every row. Field jobs carry wall-clock values (no zone shift). */
function whenParts(it: AssignedItem, tz: string): { date: string; time: string } {
  if (!it.at) return { date: "—", time: "" };
  const d = new Date(it.at);
  if (isNaN(d.getTime())) return { date: "—", time: "" };
  const zone = it.kind === "lead" ? { timeZone: tz } : {};
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const date = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), ...zone });
  return { date, time: formatClock(d, zone) };
}

const CELL = "px-4 align-middle";

function Row({ item: it, tz, onView, onTicket, onOpenTicket }: {
  item: AssignedItem; tz: string; onView: () => void; onTicket: () => void; onOpenTicket: () => void;
}) {
  const isLead = it.kind === "lead";
  const ticketed = !!it.linkedTicketId;
  const when = whenParts(it, tz);
  const statusLabel = it.job ? FIELD_STATUS_LABEL[it.job.status] : "Awaiting customer";
  return (
    <tr onClick={onView} className="rox-table-row group h-[68px] cursor-pointer transition hover:bg-muted/40">
      <td className={CELL}>
        <p className="font-bold text-[#3347B8] tnum">{it.refNo || "—"}</p>
        <p className={cn("flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide", isLead ? "text-sky-700" : "text-violet-700")}>
          {isLead ? <UserRound className="h-3 w-3" /> : <Truck className="h-3 w-3" />}
          {isLead ? "Lead" : it.leadNo ? `Field · ${it.leadNo}` : "Field"}
        </p>
      </td>
      <td className={CELL}>
        <p className="truncate font-medium">{it.customer || "—"}</p>
        <p className="truncate text-[12px] text-muted-foreground tnum">{it.phone || "—"}</p>
      </td>
      <td className={CELL}>
        <p className="truncate font-medium">{it.device || "—"}</p>
        <p className="truncate text-[12px] text-muted-foreground" title={it.issue}>{it.issue || "—"}</p>
      </td>
      <td className={CELL}><p className="truncate">{it.agentName || <span className="text-zinc-300">—</span>}</p></td>
      <td className={CELL}>
        <p className="flex items-center gap-1.5 truncate"><StoreIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span className="truncate">{it.storeName || <span className="text-zinc-300">—</span>}</span></p>
      </td>
      <td className={CELL}>
        <p className="font-medium tnum">{when.date}</p>
        <p className="text-[12px] text-muted-foreground tnum">{when.time || "\u00A0"}</p>
      </td>
      <td className={cn(CELL, "text-center")}>
        {ticketed ? (
          <button onClick={(e) => { e.stopPropagation(); onOpenTicket(); }} title={`Open ticket ${it.linkedTicketId}`}
            className="inline-flex h-7 w-[132px] items-center justify-center gap-1 rounded-full bg-emerald-50 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100">
            <ClipboardCheck className="h-3 w-3 shrink-0" /><span className="truncate">{it.linkedTicketId}</span>
          </button>
        ) : (
          <span className="inline-flex h-7 w-[132px] items-center justify-center rounded-full bg-amber-50 px-2 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
            <span className="truncate">{statusLabel}</span>
          </span>
        )}
      </td>
      <td className={CELL} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-center gap-1.5">
          {ticketed ? (
            <Button size="sm" variant="outline" className="h-8 w-[128px] gap-1.5" onClick={onOpenTicket}><TicketIcon className="h-3.5 w-3.5" /> View Ticket</Button>
          ) : (
            <Can permission={CAP.ticket.create} fallback={<span className="inline-block w-[128px]" />}>
              <Button size="sm" className="h-8 w-[128px] gap-1.5" onClick={onTicket}><TicketIcon className="h-3.5 w-3.5" /> Create Ticket</Button>
            </Can>
          )}
          <button onClick={onView} title="View details" aria-label={`View ${it.refNo}`}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-500 transition hover:bg-[#EEF1FD] hover:text-[#4361EE]">
            <Eye className="h-4 w-4" />
          </button>
        </div>
      </td>
    </tr>
  );
}
