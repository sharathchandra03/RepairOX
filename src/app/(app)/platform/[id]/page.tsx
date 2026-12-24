"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  Ban, Building2, CalendarPlus, CreditCard, History, Layers, Loader2, Mail, NotebookPen, Phone,
  PlayCircle, ShieldCheck, Store, Unlock, UserRound,
} from "lucide-react";
import { BackLink } from "@/components/common/back-pill";
import { DetailField, DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { PinnedRail } from "@/components/common/pinned-rail";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { useCompanyAccess } from "@/components/company/company-access";
import { CompanyActionForm, type CompanyAction } from "@/components/platform/company-action-form";
import { daysUntil } from "@/lib/company-access";
import { fmtDate, fmtDateShort } from "@/lib/date-labels";
import { cn } from "@/lib/utils";
import { COMPANY_STATUS_DOT, COMPANY_STATUS_TONE, companyStatus, type PlatformCompany, type PlatformPlan } from "@/lib/platform-ui";

type StoreRow = { id: string; name: string; code: string | null; is_active: boolean; created_at: string };
type HistoryRow = { id: string; action: string; description: string; actor_email: string | null; created_at: string };

/* Platform console → one company (full page, View-page standard). */
export default function PlatformCompanyPage() {
  const { id } = useParams<{ id: string }>();
  const { apiFetch } = usePermissions();
  const { access } = useCompanyAccess();
  const [company, setCompany] = useState<PlatformCompany | null>(null);
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<CompanyAction | null>(null);
  const [confirmUnsuspend, setConfirmUnsuspend] = useState(false);
  const [notes, setNotes] = useState("");
  const [editingNotes, setEditingNotes] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/platform/companies/${id}`);
    if (!res.ok || !res.json?.ok) { setError(res.json?.error ?? "Could not load this company."); return; }
    setError(null);
    setCompany(res.json.company as PlatformCompany);
    setPlans(res.json.plans as PlatformPlan[]);
    setStores(res.json.stores as StoreRow[]);
    setHistory(res.json.history as HistoryRow[]);
    setNotes((res.json.company as PlatformCompany).internal_notes ?? "");
  }, [apiFetch, id]);

  useEffect(() => { if (access?.isPlatformAdmin && id) void load(); }, [access?.isPlatformAdmin, id, load]);

  async function unsuspend() {
    const res = await apiFetch(`/api/platform/companies/${id}`, { method: "PATCH", body: JSON.stringify({ action: "unsuspend" }) });
    if (!res.ok || !res.json?.ok) { toast.error("Could not lift the suspension", { description: res.json?.error }); return; }
    toast.success("Access restored", { description: company?.name });
    void load();
  }

  async function saveNotes() {
    if (savingNotes) return;
    setSavingNotes(true);
    try {
      const res = await apiFetch(`/api/platform/companies/${id}`, { method: "PATCH", body: JSON.stringify({ action: "notes", notes }) });
      if (!res.ok || !res.json?.ok) { toast.error("Notes not saved", { description: res.json?.error }); return; }
      toast.success("Notes saved");
      setEditingNotes(false);
      void load();
    } finally {
      setSavingNotes(false);
    }
  }

  if (access && !access.isPlatformAdmin) {
    return <p className="mt-16 text-center text-[14px] text-muted-foreground">RepairOX platform admins only.</p>;
  }
  if (error) {
    return (
      <div className="space-y-4">
        <BackLink href="/platform" label="Companies" />
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">{error}</div>
      </div>
    );
  }
  if (!company) {
    return <div className="grid place-items-center py-24 text-muted-foreground"><Loader2 className="h-6 w-6 animate-spin text-[#4361EE]" /></div>;
  }

  const st = companyStatus(company);
  const plan = plans.find((p) => p.id === company.plan);
  const effective = plans.find((p) => p.id === company.effective_plan);
  const trialLeft = company.subscription_status === "trialing" ? daysUntil(company.trial_ends_at) : null;
  const suspended = !!company.suspended_at;
  const actions: { key: CompanyAction | "unsuspend"; icon: typeof Ban; title: string; sub: string; danger?: boolean; show: boolean }[] = [
    { key: "extend_trial", icon: CalendarPlus, title: "Extend trial", sub: "Add days to the free trial", show: !company.is_internal },
    { key: "activate", icon: CreditCard, title: "Activate (paid)", sub: "Convert to a paid plan", show: true },
    { key: "start_trial", icon: PlayCircle, title: "Start a new trial", sub: "Restart a trial on a plan", show: !company.is_internal },
    { key: "set_plan", icon: Layers, title: "Change plan", sub: "Limits and features only", show: true },
    suspended
      ? { key: "unsuspend", icon: Unlock, title: "Lift suspension", sub: "Restore access now", show: !company.is_internal }
      : { key: "suspend", icon: Ban, title: "Suspend company", sub: "Lock access, keep all data", danger: true, show: !company.is_internal },
  ];

  return (
    <div className="space-y-6">
      <BackLink href="/platform" label="Companies" />

      <DetailHero>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_10px_24px_-12px_rgba(67,97,238,0.8)]">
              <Building2 className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5B6BB5]">RepairOX company</p>
              <h1 className="truncate text-2xl font-extrabold tracking-tight">{company.name}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className={cn("inline-flex h-6 min-w-[120px] items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset", COMPANY_STATUS_TONE[st.key])}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", COMPANY_STATUS_DOT[st.key])} />
                  {st.label}
                </span>
                <span className="inline-flex h-6 items-center rounded-full bg-white px-2.5 text-[11px] font-semibold text-zinc-700 ring-1 ring-inset ring-zinc-200">
                  {plan?.name ?? company.plan ?? "—"} plan
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label="Stores" value={`${company.stores} / ${effective?.max_stores ?? "∞"}`} />
          <SummaryCard label="Active users" value={`${company.users} / ${effective?.max_users ?? "∞"}`} />
          <SummaryCard label="Tickets" value={company.tickets} />
          <SummaryCard label="Invoices" value={company.invoices} />
          <SummaryCard
            label={company.subscription_status === "trialing" ? "Trial ends" : "Paid until"}
            value={company.subscription_status === "trialing"
              ? (company.trial_ends_at ? `${fmtDateShort(company.trial_ends_at)}${trialLeft !== null ? ` · ${trialLeft}d` : ""}` : "—")
              : (company.current_period_end ? fmtDateShort(company.current_period_end) : "No end date")}
            tone={trialLeft !== null && trialLeft <= 2 ? "text-amber-700" : undefined}
          />
          <SummaryCard label="Created" value={fmtDateShort(company.created_at)} />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <DetailSection icon={UserRound} title="Owner" accent="green">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <DetailField label="Name" value={company.owner_name ?? "—"} />
              <DetailField label="Login e-mail" value={company.owner_email ? <a className="inline-flex items-center gap-1.5 text-[#4361EE] hover:underline" href={`mailto:${company.owner_email}`}><Mail className="h-3.5 w-3.5" />{company.owner_email}</a> : "—"} />
              <DetailField label="Mobile" value={company.owner_phone ? <a className="inline-flex items-center gap-1.5 text-[#4361EE] hover:underline" href={`tel:${company.owner_phone}`}><Phone className="h-3.5 w-3.5" />{company.owner_phone}</a> : "—"} />
              <DetailField label="How it joined" value={company.signup_source === "self_signup" ? "Self signup (free trial page)" : company.signup_source === "legacy" ? "Original company" : "Created by RepairOX"} />
            </div>
          </DetailSection>

          <DetailSection icon={ShieldCheck} title="Subscription & access" accent="emerald">
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField flat label="Plan" value={plan?.name ?? company.plan ?? "—"} />
              <DetailField flat label="Plan in effect now" value={effective?.name ?? company.effective_plan ?? "—"} />
              <DetailField flat label="Billing status" value={company.subscription_status ?? "—"} />
              <DetailField flat label="Access" value={company.access_state === "ok" ? "Working" : company.access_state === "expired" ? "Locked — trial / period ended" : company.access_state === "suspended" ? "Locked — suspended" : "—"} />
              <DetailField flat label="Trial ends" value={company.trial_ends_at ? fmtDate(company.trial_ends_at) : "—"} />
              <DetailField flat label="Paid until" value={company.current_period_end ? fmtDate(company.current_period_end) : "—"} />
              {suspended && <DetailField flat label="Suspended on" value={fmtDate(company.suspended_at!)} />}
              {suspended && <DetailField flat label="Suspension reason" value={company.suspended_reason ?? "—"} />}
              <DetailField flat label="Last activity" value={company.last_activity ? fmtDate(company.last_activity) : "—"} />
            </div>
          </DetailSection>

          <DetailSection icon={Store} title={`Stores (${stores.length})`} accent="indigo">
            {stores.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">No stores.</p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border">
                <table className="w-full text-[13px]">
                  <thead className="bg-[#EEF1FD] text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                    <tr><th className="px-3 py-2 text-left">Store</th><th className="px-3 py-2 text-left">Code</th><th className="px-3 py-2 text-left">Status</th><th className="px-3 py-2 text-left">Created</th></tr>
                  </thead>
                  <tbody>
                    {stores.map((s) => (
                      <tr key={s.id} className="border-t border-border">
                        <td className="px-3 py-2 font-medium">{s.name}</td>
                        <td className="px-3 py-2">{s.code ?? "—"}</td>
                        <td className="px-3 py-2">{s.is_active ? "Active" : "Archived"}</td>
                        <td className="px-3 py-2">{fmtDateShort(s.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </DetailSection>
        </div>

        <PinnedRail>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick actions</p>
            <div className="space-y-2">
              {actions.filter((a) => a.show).map((a) => (
                <button
                  key={a.key}
                  type="button"
                  onClick={() => (a.key === "unsuspend" ? setConfirmUnsuspend(true) : setAction(a.key))}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:border-[#4361EE]/40 hover:bg-[#F7F9FF]",
                    a.danger && "hover:border-rose-300 hover:bg-rose-50/60"
                  )}
                >
                  <span className={cn("grid h-8 w-8 place-items-center rounded-lg", a.danger ? "bg-rose-50 text-rose-600" : "bg-[#EEF1FD] text-[#4361EE]")}>
                    <a.icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold">{a.title}</span>
                    <span className="block text-[11.5px] text-muted-foreground">{a.sub}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground"><History className="h-3.5 w-3.5" /> Platform history</p>
            {history.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground">No platform changes yet.</p>
            ) : (
              <ol className="space-y-3">
                {history.map((h) => (
                  <li key={h.id} className="border-l-2 border-[#D6DDFB] pl-3">
                    <p className="text-[12.5px] font-medium text-zinc-800">{h.description}</p>
                    <p className="text-[11px] text-muted-foreground">{fmtDate(h.created_at)}{h.actor_email ? ` · ${h.actor_email}` : ""}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <div className="mb-3 flex items-center justify-between">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-700"><NotebookPen className="h-3.5 w-3.5" /> Internal notes</p>
              {!editingNotes && (
                <button type="button" className="text-[11px] font-medium text-[#4361EE] hover:underline" onClick={() => setEditingNotes(true)}>
                  {company.internal_notes ? "Edit" : "Add note"}
                </button>
              )}
            </div>
            {editingNotes ? (
              <div className="space-y-2">
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="Only RepairOX sees these notes" className="border-amber-300 bg-amber-50/60 focus:border-amber-500" />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => { setEditingNotes(false); setNotes(company.internal_notes ?? ""); }}>Cancel</Button>
                  <Button size="sm" onClick={saveNotes} loading={savingNotes}>Save</Button>
                </div>
              </div>
            ) : company.internal_notes ? (
              <p className="whitespace-pre-wrap rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-800">{company.internal_notes}</p>
            ) : (
              <p className="rounded-xl border border-dashed border-amber-200 px-3.5 py-3 text-[12.5px] text-muted-foreground">No notes. Only RepairOX sees these.</p>
            )}
          </div>
        </PinnedRail>
      </div>

      <CompanyActionForm action={action} company={company} plans={plans} onClose={() => setAction(null)} onDone={() => void load()} />
      <ConfirmDialog
        open={confirmUnsuspend}
        onClose={() => setConfirmUnsuspend(false)}
        onConfirm={() => { setConfirmUnsuspend(false); void unsuspend(); }}
        title="Lift the suspension?"
        description={`${company.name} gets access back immediately.`}
        confirmLabel="Lift suspension"
        danger={false}
      />
    </div>
  );
}
