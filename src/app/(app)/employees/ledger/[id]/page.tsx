"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Employees → Employee ledger (one person's account book).
   Salary due, salary paid, advances, loans and repayments in Tally form. DEBIT = money paid to the employee (salary,
   advance, loan), CREDIT = salary owed or money paid back. Balance Dr = the employee owes the company (recover it),
   Cr = the company owes salary. Every payment is also a row in Cash & Bank, so the Daily Ledger shows it too.
   View-detail-pages standard (DetailHero + sections + PinnedRail).
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { BadgeIndianRupee, BookOpen, CalendarDays, HandCoins, Landmark, Plus, Undo2, UserRound, Wallet } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailHero, DetailSection, SummaryCard } from "@/components/common/detail-page";
import { NoPermission } from "@/components/common/no-permission";
import { PinnedRail } from "@/components/common/pinned-rail";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { EmployeeEntryForm, type EmployeeAction } from "@/components/ledger/employee-entry-form";
import { PartyLedgerCard } from "@/components/ledger/party-ledger-card";
import { useEmployeeLedger } from "@/lib/employee-ledger";
import { usePermissions } from "@/lib/permissions-context";
import { useStoreContext } from "@/lib/store-context";
import { employeeLines, monthLabel, sideBalance } from "@/lib/party-ledger";
import { cn, formatINR } from "@/lib/utils";

export default function EmployeeLedgerPage() {
  const { id } = useParams<{ id: string }>();
  const staffId = decodeURIComponent(id);
  const { team, getRoleById } = usePermissions();
  const { entriesOf, summaryOf, canView, canManage, voidEntry } = useEmployeeLedger();
  const { stores, getStore } = useStoreContext();
  const [form, setForm] = useState<{ action: EmployeeAction } | null>(null);
  const [voidFor, setVoidFor] = useState<{ id: string; label: string } | null>(null);
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false);

  const person = team.find((m) => m.id === staffId);
  const entries = useMemo(() => entriesOf(staffId), [entriesOf, staffId]);
  const sum = summaryOf(staffId);
  const raw = useMemo(() => employeeLines(entries), [entries]);
  const storeNames = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s.name])), [stores]);
  const months = useMemo(() => {
    const m = new Map<string, { due: number; paid: number }>();
    for (const e of entries) {
      if (e.status !== "posted" || !e.period) continue;
      const r = m.get(e.period) ?? { due: 0, paid: 0 };
      if (e.kind === "salary_due") r.due += e.amount; else if (e.kind === "salary_paid") r.paid += e.amount;
      m.set(e.period, r);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [entries]);

  if (!canView) return <NoPermission title="Employee ledger" subtitle="Ask an administrator for the View Financial Reports or Manage Payments permission." />;
  if (!person) return <div className="space-y-4"><BackPill href="/employees/directory" label="Back to Employees" /><p className="py-16 text-center text-muted-foreground">This employee doesn&apos;t exist or you don&apos;t have access to them.</p></div>;

  const bal = sum.balance;
  const store = getStore(person.branchId)?.name || person.branch;
  const roleLabel = getRoleById(person.roleId)?.label ?? "";
  const recoverable = Math.max(bal, 0), payable = Math.max(-bal, 0);
  async function doVoid() {
    if (!voidFor) return;
    setBusy(true);
    try { if (await voidEntry(voidFor.id, reason)) { setVoidFor(null); setReason(""); } } finally { setBusy(false); }
  }
  const quick: { a: EmployeeAction; icon: typeof Wallet; t: string; s: string }[] = [
    { a: "pay_salary", icon: Wallet, t: "Pay salary", s: "Book the month and pay it" },
    { a: "advance", icon: HandCoins, t: "Give advance", s: "Money before payday" },
    { a: "loan", icon: Landmark, t: "Give loan", s: "Paid back over time" },
    { a: "repayment", icon: Undo2, t: "Record repayment", s: "Employee pays back" },
  ];
  return (
    <div className="space-y-6">
      <DetailHero>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <BackPill href="/employees/directory" label="Back" />
            <Avatar name={person.name} size={60} />
            <div className="min-w-0">
              <h1 className="font-display text-xl font-extrabold leading-tight text-foreground sm:text-2xl">{person.name}</h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{[person.designation || roleLabel, person.department, person.phone].filter(Boolean).join(" · ")}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20">Employee ledger</span>
                {store && <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground ring-1 ring-inset ring-border">{store}</span>}
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", recoverable > 0 ? "bg-amber-50 text-amber-700 ring-amber-200" : payable > 0 ? "bg-sky-50 text-sky-700 ring-sky-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>
                  {recoverable > 0 ? `Owes company ${formatINR(recoverable)}` : payable > 0 ? `Company owes ${formatINR(payable)}` : "Settled"}
                </span>
              </div>
            </div>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2 self-start">
              <Button size="sm" variant="outline" className="rounded-full" onClick={() => setForm({ action: "advance" })}><Plus className="h-3.5 w-3.5" />Advance / loan</Button>
              <Button size="sm" className="rounded-full" onClick={() => setForm({ action: "pay_salary" })}><Wallet className="h-3.5 w-3.5" />Pay salary</Button>
            </div>
          )}
        </div>
        <div className="relative mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label="Monthly salary" value={formatINR(person.salaryAmount ?? 0)} />
          <SummaryCard label="Salary paid" value={formatINR(sum.salaryPaid)} tone="text-emerald-700" />
          <SummaryCard label="Advances given" value={formatINR(sum.advances)} />
          <SummaryCard label="Loans given" value={formatINR(sum.loans)} />
          <SummaryCard label="Repaid" value={formatINR(sum.repaid)} tone="text-emerald-700" />
          <SummaryCard label={bal >= 0 ? "To recover" : "Salary owed"} value={formatINR(Math.abs(bal))} tone={bal > 0 ? "text-rose-600" : undefined} />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <PartyLedgerCard raw={raw} side="dr" title="Employee ledger" partyName={person.name} partyLines={[person.designation ?? "", store ?? ""].filter(Boolean)} accent="blue" storeNames={storeNames}
            emptyHint="Salary, advances, loans and repayments for this employee appear here."
            rowAction={canManage ? (l) => { const e = entries.find((x) => `el:${x.id}` === l.key); return e && e.status === "posted" ? <button className="text-[12px] font-semibold text-rose-600 hover:underline" onClick={() => setVoidFor({ id: e.id, label: e.id })}>Void</button> : null; } : undefined} />
          <DetailSection id="months" icon={CalendarDays} title="Salary by month" accent="emerald" delay={0.1}>
            {months.length === 0 ? <p className="py-6 text-center text-[13px] text-muted-foreground">No salary booked yet.</p> : (
              <div className="overflow-x-auto rounded-xl border border-border rox-grid-scroll">
                <table className="w-full min-w-[420px] text-[13px]">
                  <thead className="bg-[#EEF1FD] text-[#4361EE]"><tr className="text-[10px] font-semibold uppercase tracking-wider"><th className="px-3 py-2.5 text-left">Month</th><th className="px-3 py-2.5 text-right">Salary due</th><th className="px-3 py-2.5 text-right">Paid</th><th className="px-3 py-2.5 text-right">Not paid out</th></tr></thead>
                  <tbody>{months.map(([p, r]) => (
                    <tr key={p} className="border-t border-border"><td className="px-3 py-2.5 font-medium">{monthLabel(p)}</td><td className="px-3 py-2.5 text-right tabular-nums">{formatINR(r.due)}</td><td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{formatINR(r.paid)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{formatINR(Math.max(0, r.due - r.paid))}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-[12px] text-muted-foreground">&ldquo;Not paid out&rdquo; is salary that was not handed over: still owed, or set against an advance or loan. The ledger balance above is what is really outstanding.</p>
          </DetailSection>
        </div>

        <PinnedRail>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Balance</h3>
            <p className={cn("mt-2 font-display text-2xl font-extrabold tabular-nums", bal > 0 && "text-rose-600")}>{sideBalance(bal, "dr")}</p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">{bal > 0 ? "Debit balance: advances and loans the employee still owes." : bal < 0 ? "Credit balance: salary the company still owes." : "Nothing is owed either way."}</p>
          </div>
          {canManage && (
            <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick actions</h3>
              <div className="mt-3 space-y-2.5">
                {quick.map((q) => (
                  <button key={q.a} type="button" onClick={() => setForm({ action: q.a })} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:bg-muted/40">
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><q.icon className="h-4 w-4" /></span>
                    <span><span className="block text-[13px] font-semibold">{q.t}</span><span className="block text-[11.5px] text-muted-foreground">{q.s}</span></span>
                  </button>
                ))}
                <Link href="/accounts/ledger" className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><BookOpen className="h-4 w-4" /></span>
                  <span><span className="block text-[13px] font-semibold">Daily Ledger</span><span className="block text-[11.5px] text-muted-foreground">Payments also appear here</span></span>
                </Link>
              </div>
            </div>
          )}
          <div className="rounded-2xl border border-border bg-card p-5 text-[12.5px] leading-relaxed text-muted-foreground shadow-card">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider"><UserRound className="h-3.5 w-3.5" />How to read it</p>
            Salary due is a credit; salary, advances and loans paid out are debits; repayments are credits. An advance recovered from salary needs no extra entry: pay the month&apos;s salary less the advance and the balance returns to zero. <BadgeIndianRupee className="inline h-3 w-3" />
          </div>
        </PinnedRail>
      </div>

      <EmployeeEntryForm open={!!form} onClose={() => setForm(null)} staffId={staffId} action={form?.action ?? "pay_salary"} />
      <RoxCenteredForm open={!!voidFor} onClose={() => setVoidFor(null)} icon={Undo2} width="max-w-md" title={`Void ${voidFor?.label ?? ""}?`} subtitle="It stays on the ledger as void. If it moved money, the Cash & Bank row is voided too and the account gets the money back."
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setVoidFor(null)} disabled={busy}>Cancel</Button><Button variant="destructive" onClick={doVoid} loading={busy} disabled={busy || !reason.trim()}>Void entry</Button></div>}>
        <Label>Reason *</Label>
        <Input className="mt-1.5" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered against the wrong employee" />
      </RoxCenteredForm>
    </div>
  );
}
