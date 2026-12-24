"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, ArrowUpRight, Ban, Building2, CalendarPlus, CheckCircle2, Clock3, CreditCard, Crown, Eye,
  FileText, MoreHorizontal, Plus, RefreshCw, Settings2, ShieldAlert, Store, Ticket, Unlock, Users,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/tabs";
import { TableSearch } from "@/components/common/table-utility-bar";
import { Pagination } from "@/components/ui/pagination";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { HeroStars } from "@/components/common/detail-page";
import { usePermissions } from "@/lib/permissions-context";
import { useCompanyAccess } from "@/components/company/company-access";
import { CreateCompanyForm } from "@/components/platform/create-company-form";
import { PlatformSettingsForm, type PlatformSettings } from "@/components/platform/platform-settings-form";
import { CompanyActionForm, type CompanyAction } from "@/components/platform/company-action-form";
import { fmtDateShort, timeAgo } from "@/lib/date-labels";
import { cn } from "@/lib/utils";
import {
  COMPANY_STATUS_DOT, COMPANY_STATUS_TONE, companyBucket, companyStatus, isEndingSoon, trialLeft, trialRemainingShare,
  type CompanyBucket, type PlatformCompany, type PlatformPlan,
} from "@/lib/platform-ui";

/* RepairOX Platform Console — every client company on the platform.
   Platform admins only (checked again on every API call). */

const PAGE_SIZES = [10, 20, 50, 100];
const DAY = 86_400_000;

export default function PlatformConsolePage() {
  const router = useRouter();
  const { apiFetch } = usePermissions();
  const { access } = useCompanyAccess();
  const [companies, setCompanies] = useState<PlatformCompany[] | null>(null);
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [settings, setSettings] = useState<PlatformSettings>({ trial_end_behaviour: "lock", default_trial_days: 7, default_trial_plan: "pro" });
  const [error, setError] = useState<string | null>(null);
  const [bucket, setBucket] = useState<CompanyBucket>("all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [action, setAction] = useState<{ kind: CompanyAction; company: PlatformCompany } | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiFetch("/api/platform/companies");
    setLoading(false);
    if (!res.ok || !res.json?.ok) { setError(res.json?.error ?? "Could not load companies."); return; }
    setError(null);
    setCompanies(res.json.companies as PlatformCompany[]);
    setPlans(res.json.plans as PlatformPlan[]);
    setSettings((s) => ({ ...s, ...(res.json.settings ?? {}) }));
  }, [apiFetch]);

  useEffect(() => { if (access?.isPlatformAdmin) void load(); }, [access?.isPlatformAdmin, load]);

  const planById = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);
  const own = useMemo(() => (companies ?? []).filter((c) => c.is_internal), [companies]);
  const clients = useMemo(() => (companies ?? []).filter((c) => !c.is_internal), [companies]);

  const stats = useMemo(() => {
    const now = Date.now();
    const s = { total: clients.length, newThisMonth: 0, selfSignup: 0, trial: 0, ending: 0, startedWeek: 0, active: 0, paid: 0, freePlan: 0, pastDue: 0, expired: 0, suspended: 0 };
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    for (const c of clients) {
      const created = Date.parse(c.created_at);
      if (created >= monthStart.getTime()) s.newThisMonth++;
      if (c.signup_source === "self_signup") s.selfSignup++;
      const b = companyBucket(c);
      if (b === "trial") { s.trial++; if (now - created < 7 * DAY) s.startedWeek++; }
      if (isEndingSoon(c)) s.ending++;
      if (b === "active") {
        s.active++;
        const st = companyStatus(c).key;
        if (st === "free") s.freePlan++; else if (st === "past_due") s.pastDue++; else s.paid++;
      }
      if (b === "expired") s.expired++;
      if (b === "suspended") s.suspended++;
    }
    return s;
  }, [clients]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return clients.filter((c) => {
      if (bucket === "ending" ? !isEndingSoon(c) : bucket !== "all" && companyBucket(c) !== bucket) return false;
      if (!needle) return true;
      return [c.name, c.owner_name, c.owner_email, c.owner_phone, c.slug].some((v) => (v ?? "").toLowerCase().includes(needle));
    });
  }, [clients, bucket, q]);

  useEffect(() => { setPage(1); }, [bucket, q, pageSize]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  if (access && !access.isPlatformAdmin) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-card">
        <ShieldAlert className="mx-auto h-8 w-8 text-rose-500" />
        <p className="mt-3 text-[15px] font-semibold">RepairOX platform admins only</p>
        <p className="mt-1 text-[13px] text-muted-foreground">This console manages every company on RepairOX.</p>
      </div>
    );
  }

  const loaded = companies !== null;

  return (
    <div className="space-y-5 rox-lock-root">
      <PageHeader
        eyebrow="RepairOX Platform"
        title="Client Companies"
        subtitle="Create companies, run trials and manage plans. Every company works in its own separate space."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()} loading={loading} aria-label="Refresh">
              {!loading && <RefreshCw className="h-3.5 w-3.5" />} Refresh
            </Button>
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              <Settings2 className="h-3.5 w-3.5" /> Trial settings
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)} disabled={!plans.length}>
              <Plus className="h-3.5 w-3.5" /> New company
            </Button>
          </div>
        }
      />

      {/* Your own company — kept out of the client list */}
      {own.map((c) => <OwnCompanyBanner key={c.id} company={c} onOpen={() => router.push(`/platform/${c.id}`)} />)}

      {/* Grouped KPIs */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          tone="indigo" icon={Building2} label="Client companies" value={loaded ? stats.total : "—"}
          description="Companies using RepairOX (yours not counted)"
          active={bucket === "all"} onClick={() => setBucket("all")}
          support={[
            { label: "New this month", value: stats.newThisMonth },
            { label: "Self signup", value: stats.selfSignup },
          ]}
        />
        <KpiCard
          tone="sky" icon={Clock3} label="On free trial" value={loaded ? stats.trial : "—"}
          description={`${settings.default_trial_days}-day trial on the ${planById.get(String(settings.default_trial_plan))?.name ?? "Pro"} plan`}
          active={bucket === "trial" || bucket === "ending"} onClick={() => setBucket("trial")}
          progress={stats.total ? stats.trial / stats.total : 0}
          support={[
            { label: "Ending ≤2 days", value: stats.ending, alert: stats.ending > 0, onClick: () => setBucket("ending") },
            { label: "Started this week", value: stats.startedWeek },
          ]}
        />
        <KpiCard
          tone="emerald" icon={CheckCircle2} label="Active" value={loaded ? stats.active : "—"}
          description="Paid or on the Free plan, working normally"
          active={bucket === "active"} onClick={() => setBucket("active")}
          progress={stats.total ? stats.active / stats.total : 0}
          support={[
            { label: "Paid plans", value: stats.paid },
            { label: "Payment due", value: stats.pastDue, alert: stats.pastDue > 0 },
          ]}
        />
        <KpiCard
          tone="rose" icon={AlertTriangle} label="Needs attention" value={loaded ? stats.expired + stats.suspended : "—"}
          description="Locked: data kept, read-only until you act"
          urgent={stats.expired + stats.suspended > 0}
          active={bucket === "expired" || bucket === "suspended"} onClick={() => setBucket("expired")}
          support={[
            { label: "Trial ended", value: stats.expired, alert: stats.expired > 0, onClick: () => setBucket("expired") },
            { label: "Suspended", value: stats.suspended, alert: stats.suspended > 0, onClick: () => setBucket("suspended") },
          ]}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <SegmentedTabs
          size="sm"
          value={bucket}
          onChange={(v) => setBucket(v as CompanyBucket)}
          options={[
            { label: `All (${stats.total})`, value: "all" },
            { label: `On trial (${stats.trial})`, value: "trial" },
            { label: `Ending soon (${stats.ending})`, value: "ending" },
            { label: `Active (${stats.active})`, value: "active" },
            { label: `Trial ended (${stats.expired})`, value: "expired" },
            { label: `Suspended (${stats.suspended})`, value: "suspended" },
          ]}
        />
        <TableSearch
          value={q}
          onChange={setQ}
          className="lg:w-[340px]"
          placeholder="Search companies by name, owner, e-mail or phone…"
          animatedPrefix="Search by "
          animatedWords={["company name", "owner", "e-mail", "phone"]}
        />
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">{error}</div>}

      <div className="rox-table-card rox-grid-scroll rox-lock-grow overflow-auto shadow-card">
        <table className="w-full table-fixed text-[14px]" style={{ minWidth: 1180 }}>
          <colgroup>
            <col style={{ width: "23%" }} />
            <col style={{ width: "17%" }} />
            <col style={{ width: 130 }} />
            <col style={{ width: 168 }} />
            <col style={{ width: 170 }} />
            <col style={{ width: 150 }} />
            <col style={{ width: 150 }} />
            <col style={{ width: 64 }} />
          </colgroup>
          <thead className="rox-table-head sticky top-0 z-[6]" style={{ background: "#5368D4", color: "#ffffff", borderBottom: "2px solid rgba(255,255,255,0.35)" }}>
            <tr className="whitespace-nowrap text-left text-[12px] font-bold uppercase tracking-wider">
              <th className="px-4 py-4">Company</th>
              <th className="px-3 py-4">Owner</th>
              <th className="px-3 py-4">Plan</th>
              <th className="px-3 py-4">Status</th>
              <th className="px-3 py-4">Trial / renewal</th>
              <th className="px-3 py-4">Usage</th>
              <th className="px-3 py-4">Activity</th>
              <th className="px-2 py-4 text-center"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {!loaded && !error && Array.from({ length: 4 }).map((_, i) => (
              <tr key={i} className="h-[68px] border-t border-zinc-500">
                {Array.from({ length: 8 }).map((__, j) => (
                  <td key={j} className="px-3 py-4"><div className="h-3.5 w-3/4 animate-pulse rounded bg-muted" /></td>
                ))}
              </tr>
            ))}
            {loaded && paged.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-14">
                  <EmptyState
                    filtered={clients.length > 0}
                    onCreate={() => setCreateOpen(true)}
                    onClear={() => { setBucket("all"); setQ(""); }}
                  />
                </td>
              </tr>
            )}
            {paged.map((c) => (
              <CompanyRow
                key={c.id}
                c={c}
                plan={planById.get(c.plan ?? "")}
                effective={planById.get(c.effective_plan ?? "")}
                onOpen={() => router.push(`/platform/${c.id}`)}
                onAction={(kind) => setAction({ kind, company: c })}
              />
            ))}
          </tbody>
        </table>
      </div>
      <Pagination
        page={page}
        totalPages={totalPages}
        onPageChange={setPage}
        totalItems={filtered.length}
        pageSize={pageSize}
        pageSizeOptions={PAGE_SIZES}
        onPageSizeChange={setPageSize}
        itemLabel="company"
        className="rox-lock-footer -mt-3 !py-0"
      />

      <CreateCompanyForm
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        plans={plans}
        defaultTrialDays={Number(settings.default_trial_days) || 7}
        defaultPlan={String(settings.default_trial_plan || "pro")}
        onCreated={() => void load()}
      />
      <PlatformSettingsForm open={settingsOpen} onClose={() => setSettingsOpen(false)} plans={plans} settings={settings} onSaved={() => void load()} />
      {action && (
        <CompanyActionForm action={action.kind} company={action.company} plans={plans} onClose={() => setAction(null)} onDone={() => void load()} />
      )}
    </div>
  );
}

/* ── Your own company (internal) ─────────────────────────────────────────── */
function OwnCompanyBanner({ company: c, onOpen }: { company: PlatformCompany; onOpen: () => void }) {
  const stats: [string, number, typeof Store][] = [
    ["Stores", c.stores, Store],
    ["Users", c.users, Users],
    ["Tickets", c.tickets, Ticket],
    ["Invoices", c.invoices, FileText],
  ];
  return (
    <div className="relative overflow-hidden rounded-2xl border border-[#B3BFF6]/70 bg-gradient-to-r from-white via-[#F3F6FF] to-[#E8EDFF] px-4 py-2.5 shadow-[0_18px_50px_-34px_rgba(67,97,238,0.55)]">
      <HeroStars />
      <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] text-white shadow-[0_10px_24px_-12px_rgba(67,97,238,0.8)]">
            <Crown className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#5B6BB5]">Your company</p>
            <p className="truncate text-[15px] font-extrabold leading-tight tracking-tight">{c.name}</p>
            <p className="text-[12px] text-muted-foreground">Internal · unlimited stores and users · never expires</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stats.map(([label, n, Icon]) => (
            <div key={label} className="flex min-w-[92px] items-center gap-2 rounded-lg border border-zinc-800/80 bg-white/70 px-2.5 py-1 backdrop-blur-sm">
              <Icon className="h-4 w-4 text-[#4361EE]" />
              <div className="leading-tight">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-[#5B6BB5]">{label}</p>
                <p className="text-[13px] font-bold tabular-nums">{n}</p>
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={onOpen} className="ml-1">
            Open <ArrowUpRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ── Grouped KPI card ────────────────────────────────────────────────────── */
const KPI_TONE = {
  indigo: { from: "#4361EE", to: "#7C8CF5", icon: "bg-[#EEF1FD] text-[#4361EE]", wash: "from-[#EEF1FD]/80" },
  sky: { from: "#0284C7", to: "#38BDF8", icon: "bg-sky-50 text-sky-700", wash: "from-sky-50/80" },
  emerald: { from: "#059669", to: "#34D399", icon: "bg-emerald-50 text-emerald-700", wash: "from-emerald-50/80" },
  rose: { from: "#E11D48", to: "#FB7185", icon: "bg-rose-50 text-rose-700", wash: "from-rose-50/80" },
} as const;
type Support = { label: string; value: number; alert?: boolean; onClick?: () => void };

function KpiCard({
  tone, icon: Icon, label, value, description, support, progress, onClick, active, urgent,
}: {
  tone: keyof typeof KPI_TONE;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number | string;
  description: string;
  support: [Support, Support];
  progress?: number;
  onClick: () => void;
  active?: boolean;
  urgent?: boolean;
}) {
  const t = KPI_TONE[tone];
  return (
    <div
      role="button"
      tabIndex={0}
      title={description}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } }}
      className={cn(
        "group relative flex h-[64px] cursor-pointer items-center gap-3 overflow-hidden rounded-xl border-2 bg-card py-2 pl-3.5 pr-3 text-left shadow-card transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40",
        urgent ? "border-rose-300 bg-rose-50/30" : active ? "border-[#4361EE]/50 bg-[#F7F9FF]" : "border-zinc-200 hover:border-[#4361EE]/30",
      )}
    >
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-[3px]" style={{ background: `linear-gradient(to bottom, ${t.from}, ${t.to})` }} />
      <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg", t.icon)}><Icon className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
        <div className="flex items-center gap-2">
          <p className={cn("text-[20px] font-extrabold leading-tight tabular-nums", urgent ? "text-[#B42318]" : "text-foreground")}>{value}</p>
          {typeof progress === "number" && (
            <div className="h-1 w-12 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full" style={{ width: `${progress > 0 ? Math.max(progress * 100, 6) : 0}%`, background: `linear-gradient(to right, ${t.from}, ${t.to})` }} />
            </div>
          )}
        </div>
      </div>
      <div className="shrink-0 space-y-0.5 border-l border-border pl-3 text-[11px] leading-4">
        {support.map((sp) => (
          <div key={sp.label} className="flex items-center justify-between gap-2.5">
            <span className="text-muted-foreground">{sp.label}</span>
            {sp.onClick ? (
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => { e.stopPropagation(); sp.onClick!(); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); sp.onClick!(); } }}
                className={cn("rounded px-1 font-bold tabular-nums hover:bg-muted hover:underline", sp.alert ? "text-[#B42318]" : "text-foreground")}
              >
                {sp.value}
              </span>
            ) : (
              <span className={cn("px-1 font-bold tabular-nums", sp.alert ? "text-[#B42318]" : "text-foreground")}>{sp.value}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── One client company row ──────────────────────────────────────────────── */
function CompanyRow({
  c, plan, effective, onOpen, onAction,
}: {
  c: PlatformCompany;
  plan?: PlatformPlan;
  effective?: PlatformPlan;
  onOpen: () => void;
  onAction: (a: CompanyAction) => void;
}) {
  const st = companyStatus(c);
  const left = trialLeft(c);
  const initials = c.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "C";
  const lastActive = c.last_activity ? timeAgo(Date.parse(c.last_activity)) : null;

  return (
    <tr onClick={onOpen} className="rox-table-row group h-[68px] cursor-pointer border-t border-zinc-500 align-middle transition hover:bg-muted/40">
      <td className="px-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#EEF1FD] to-[#D6DDFB] text-[12px] font-bold text-[#2B3FA8] ring-1 ring-inset ring-[#B3BFF6]">
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold text-foreground transition-colors group-hover:text-[#4361EE]" title={c.name}>{c.name}</p>
            <p className="truncate text-[12px] text-muted-foreground">
              {c.signup_source === "self_signup" ? "Signed up themselves" : "Created by RepairOX"} · {fmtDateShort(c.created_at)}
            </p>
          </div>
        </div>
      </td>
      <td className="px-3 py-4">
        <p className="truncate font-medium" title={c.owner_name ?? ""}>{c.owner_name ?? "—"}</p>
        <p className="truncate text-[12px] text-muted-foreground" title={c.owner_email ?? ""}>{c.owner_email ?? c.owner_phone ?? ""}</p>
      </td>
      <td className="px-3 py-4">
        <p className="truncate font-semibold">{plan?.name ?? c.plan ?? "—"}</p>
        <p className="truncate text-[12px] text-muted-foreground">
          {(effective ?? plan)?.max_stores ?? "∞"} stores · {(effective ?? plan)?.max_users ?? "∞"} users
        </p>
      </td>
      <td className="px-3 py-4">
        <span className={cn("flex h-7 w-full min-w-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", COMPANY_STATUS_TONE[st.key])} title={st.label}>
          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", COMPANY_STATUS_DOT[st.key])} />
          <span className="min-w-0 flex-1 truncate">{st.label}</span>
        </span>
      </td>
      <td className="px-3 py-4"><RenewalCell c={c} left={left} /></td>
      <td className="px-3 py-4">
        <UsageBar label="stores" used={c.stores} max={(effective ?? plan)?.max_stores ?? null} />
        <UsageBar label="users" used={c.users} max={(effective ?? plan)?.max_users ?? null} />
      </td>
      <td className="px-3 py-4">
        <p className="truncate text-[13px] tabular-nums"><b>{c.tickets}</b> tickets · <b>{c.invoices}</b> inv.</p>
        <p className="truncate text-[12px] text-muted-foreground">{lastActive ? `Active ${lastActive}` : "No activity yet"}</p>
      </td>
      <td className="px-2 py-4 text-center" onClick={(e) => e.stopPropagation()}>
        <Dropdown
          width="w-52"
          trigger={({ toggle, open }) => (
            <button
              type="button"
              onClick={toggle}
              aria-label={`Actions for ${c.name}`}
              className={cn("grid h-8 w-8 place-items-center rounded-lg border border-transparent text-muted-foreground transition hover:border-border hover:bg-card hover:text-foreground", open && "border-border bg-card text-foreground")}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem icon={Eye} onClick={() => { close(); onOpen(); }}>View company</MenuItem>
              <MenuItem icon={CalendarPlus} onClick={() => { close(); onAction("extend_trial"); }}>Extend trial</MenuItem>
              <MenuItem icon={CreditCard} onClick={() => { close(); onAction("activate"); }}>Activate (paid)</MenuItem>
              {c.suspended_at ? (
                <MenuItem icon={Unlock} onClick={() => { close(); onOpen(); }}>Lift suspension…</MenuItem>
              ) : (
                <MenuItem icon={Ban} danger onClick={() => { close(); onAction("suspend"); }}>Suspend</MenuItem>
              )}
            </>
          )}
        </Dropdown>
      </td>
    </tr>
  );
}

function RenewalCell({ c, left }: { c: PlatformCompany; left: number | null }) {
  if (c.access_state === "suspended") {
    return (
      <>
        <p className="truncate text-[13px] font-semibold text-rose-700">Suspended</p>
        <p className="truncate text-[12px] text-muted-foreground" title={c.suspended_reason ?? ""}>{c.suspended_reason ?? "—"}</p>
      </>
    );
  }
  if (c.access_state === "expired") {
    const ended = c.subscription_status === "trialing" || c.subscription_status === "canceled" ? c.trial_ends_at : c.current_period_end;
    return (
      <>
        <p className="truncate text-[13px] font-semibold text-rose-700">Ended {ended ? fmtDateShort(ended) : ""}</p>
        <p className="truncate text-[12px] text-muted-foreground">Locked · data kept</p>
      </>
    );
  }
  if (left !== null && c.trial_ends_at) {
    const share = trialRemainingShare(c);
    const soon = left <= 2;
    return (
      <>
        <p className={cn("truncate text-[13px] font-semibold tabular-nums", soon ? "text-amber-700" : "text-foreground")}>
          {left === 0 ? "Ends today" : `${left} day${left === 1 ? "" : "s"} left`}
        </p>
        <div className="mt-1 flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className={cn("h-full rounded-full", soon ? "bg-amber-500" : "bg-sky-500")} style={{ width: `${Math.max(share * 100, 4)}%` }} />
          </div>
          <span className="shrink-0 text-[11px] text-muted-foreground">{fmtDateShort(c.trial_ends_at)}</span>
        </div>
      </>
    );
  }
  return (
    <>
      <p className="truncate text-[13px] font-semibold">{c.current_period_end ? `Paid until ${fmtDateShort(c.current_period_end)}` : "No end date"}</p>
      <p className="truncate text-[12px] text-muted-foreground">{c.subscription_status === "past_due" ? "Payment due" : "Renews manually"}</p>
    </>
  );
}

function UsageBar({ label, used, max }: { label: string; used: number; max: number | null }) {
  const share = max ? Math.min(1, used / max) : 0;
  const full = max !== null && used >= max;
  return (
    <div className="flex items-center gap-2 text-[12px] leading-5">
      <span className="w-[62px] shrink-0 truncate tabular-nums">
        <b className={cn(full && "text-amber-700")}>{used}</b>
        <span className="text-muted-foreground"> / {max ?? "∞"}</span>
      </span>
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden title={`${used} of ${max ?? "unlimited"} ${label}`}>
        <div className={cn("h-full rounded-full", full ? "bg-amber-500" : "bg-[#4361EE]/70")} style={{ width: max ? `${Math.max(share * 100, used ? 6 : 0)}%` : "0%" }} />
      </div>
      <span className="w-9 shrink-0 text-muted-foreground">{label}</span>
    </div>
  );
}

function EmptyState({ filtered, onCreate, onClear }: { filtered: boolean; onCreate: () => void; onClear: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-[#EEF1FD] to-[#D6DDFB] text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]">
        <Building2 className="h-7 w-7" />
      </span>
      {filtered ? (
        <>
          <p className="mt-4 text-[15px] font-semibold">No company matches this filter</p>
          <p className="mt-1 text-[13px] text-muted-foreground">Try another status or clear the search.</p>
          <Button variant="outline" size="sm" className="mt-4" onClick={onClear}>Show all companies</Button>
        </>
      ) : (
        <>
          <p className="mt-4 text-[15px] font-semibold">No client companies yet</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Create a company for a client. They get their own empty RepairOX with a free trial, their own stores, staff and roles.
          </p>
          <Button size="sm" className="mt-4" onClick={onCreate}><Plus className="h-3.5 w-3.5" /> Create the first company</Button>
        </>
      )}
    </div>
  );
}
