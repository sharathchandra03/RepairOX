"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Accounts & Finance → Cash & Bank.
   Where the money is: Cash in hand, each bank / UPI account, and anything not yet linked to an account.
   Left: Total balance + the accounts. Right: the selected account's transactions with a running balance.
   Connected to: customer payments on invoices, expenses, customer refunds (auto-posted), supplier payments and
   refunds (Payables), and manual Transfer / Add-Reduce money. See lib/cash-bank.ts for the balance rules.
   ────────────────────────────────────────────────────────────────────────── */
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeftRight, Download, Landmark, Pencil, Plus, Power, Scale, Wallet } from "lucide-react";
import { Select } from "@/components/ui/input";
import { NoPermission } from "@/components/common/no-permission";
import { TableSearch } from "@/components/common/table-utility-bar";
import { AccountForm, AdjustForm, MoveAllForm, TransferForm, VoidForm } from "@/components/cash-bank/forms";
import { ToneChip } from "@/components/inventory/doc-ui";
import { InvTable, type InvColumn } from "@/components/inventory/inv-table";
import { useInvDateFilter } from "@/components/inventory/inv-date-strip";
import { InvPageHeader } from "@/components/inventory/inv-ui";
import { Button } from "@/components/ui/button";
import { downloadXLSX } from "@/lib/csv-utils";
import { useCashBank } from "@/lib/cash-bank-context";
import { useStoreContext } from "@/lib/store-context";
import { UNLINKED_ID, accountSubtitle, isManualKind, txnTotals } from "@/lib/cash-bank";
import type { FinanceAccount } from "@/lib/supplier-payables";
import { cn, formatINR } from "@/lib/utils";

type Row = ReturnType<ReturnType<typeof useCashBank>["transactionsOf"]>[number];

const TYPE_TONE = (t: Row): "success" | "danger" | "info" | "violet" | "warning" => {
  const k = t.entry?.kind;
  if (k === "transfer_in" || k === "transfer_out") return "info";
  if (k === "adjust_add" || k === "adjust_reduce") return "violet";
  if (k === "refund") return "warning";
  return t.received > 0 ? "success" : "danger";
};

export default function CashBankPage() {
  const cb = useCashBank();
  const { accounts, cashAccounts, bankAccounts, balanceOf, unlinked, total, transactionsOf, setAccountActive, ready, canView, canManage, canEditAccounts } = cb;
  const [selected, setSelected] = useState<string>("");
  const [query, setQuery] = useState("");
  const [storeFilter, setStoreFilter] = useState("");
  const { stores, getStore } = useStoreContext();
  const liveStores = useMemo(() => stores.filter((s) => s.isActive), [stores]);
  const storeName = (id: string) => (id ? getStore(id)?.name ?? "" : "");
  const storeOptions = useMemo(() => [{ label: "All stores", value: "" }, ...liveStores.map((s) => ({ label: s.name, value: s.id }))], [liveStores]);
  const dateF = useInvDateFilter();
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [editing, setEditing] = useState<FinanceAccount | null>(null);
  const [voidFor, setVoidFor] = useState<Row | null>(null);
  // "+ Add account" from inside a dropdown: remember who asked so the new account is selected there.
  const onCreated = useRef<((id: string) => void) | null>(null);
  const openAddAccount = (cb_: (id: string) => void) => { onCreated.current = cb_; setEditing(null); setAccountOpen(true); };

  const selId = selected && (selected === UNLINKED_ID ? unlinked.count > 0 : accounts.some((a) => a.id === selected)) ? selected : (cashAccounts[0]?.id ?? "");
  const account = selId === UNLINKED_ID ? null : accounts.find((a) => a.id === selId) ?? null;
  const all = useMemo(() => transactionsOf(selId), [transactionsOf, selId]);
  const q = query.trim().toLowerCase();
  const showStore = liveStores.length > 1 || all.some((t) => t.storeId);
  const rows = useMemo(() => all.filter((t) => dateF.matches(`${t.date}T12:00:00`) && (!storeFilter || t.storeId === storeFilter) && (!q || [t.type, t.txnNo, t.party, t.mode, t.remarks, t.category, storeName(t.storeId)].join(" ").toLowerCase().includes(q))), [all, dateF, q, storeFilter, getStore]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = txnTotals(rows);
  const selBalance = selId === UNLINKED_ID ? unlinked.balance : balanceOf(selId);
  const inactive = bankAccounts.filter((a) => !a.active);
  const activeBanks = bankAccounts.filter((a) => a.active);
  const activeCash = cashAccounts.filter((a) => a.active);

  const link = (t: Row) => {
    const e = t.entry;
    if (e?.refType === "invoice" && e.refId) return <Link href={`/invoice/${e.refId}`} onClick={(ev) => ev.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{t.txnNo}</Link>;
    if (e?.refType === "employee" && e.refId) return <Link href={`/employees/ledger/${e.refId}`} onClick={(ev) => ev.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{t.txnNo}</Link>;
    if (e?.refType === "expense") return <Link href={e.refId ? `/expenses/${e.refId}` : "/expenses"} onClick={(ev) => ev.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{t.txnNo}</Link>;
    if (t.source !== "entry") return <Link href="/accounts/payables?tab=payments" onClick={(ev) => ev.stopPropagation()} className="font-bold text-[#4361EE] hover:underline">{t.txnNo}</Link>;
    return <span className="font-semibold">{t.txnNo}</span>;
  };
  const money = (v: number, tone: "in" | "out") => v ? <span className={cn("font-bold tabular-nums", tone === "in" ? "text-emerald-700" : "text-rose-600")}>{formatINR(v)}</span> : <span className="text-muted-foreground">—</span>;
  const void_ = (t: Row, cls: string) => (t.status === "void" ? cls : "");
  const pill = (label: string, cls: string) => <span title={label} className={cn("inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset", cls)}><span className="truncate">{label}</span></span>;
  const cols: InvColumn<Row>[] = [
    { key: "d", pct: 10, header: "Date", align: "center", render: (t) => { const d = new Date(`${t.date}T12:00:00`); return <span className={cn("block whitespace-nowrap leading-tight text-muted-foreground", void_(t, "line-through"))}>{d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}<span className="block text-[11.5px]">{d.getFullYear()}</span></span>; } },
    { key: "t", pct: 15, header: "Type · Txn no.", align: "center", render: (t) => (
      <div className="flex flex-col items-center gap-1">
        <div className="w-full max-w-[128px]"><ToneChip tone={t.status === "void" ? "neutral" : TYPE_TONE(t)} label={t.type} /></div>
        <span className={cn("whitespace-nowrap text-[12.5px]", void_(t, "line-through opacity-60"))}>{link(t)}</span>
        {canManage && t.status === "posted" && t.entry && isManualKind(t.entry.kind) && <button className="text-[11.5px] font-semibold text-rose-600 hover:underline" onClick={(e) => { e.stopPropagation(); setVoidFor(t); }}>Void</button>}
      </div>) },
    { key: "p", pct: 19, header: "Party", align: "center", render: (t) => (
      <div className={cn("min-w-0", t.status === "void" && "opacity-60")}>
        <p className={cn("truncate font-medium", void_(t, "line-through"))} title={t.party}>{t.party || "—"}</p>
        {(t.remarks || t.voidReason) && <p className="truncate text-[11.5px] text-amber-700" title={t.status === "void" ? `Void: ${t.voidReason}` : t.remarks}>{t.status === "void" ? `Void: ${t.voidReason}` : t.remarks}</p>}
        {t.mode && <p className="truncate text-[11.5px] text-muted-foreground">{t.mode}</p>}
      </div>) },
    { key: "s", pct: 15, header: showStore ? "Store · Category" : "Category", align: "center", render: (t) => (
      <div className="flex min-w-0 flex-col items-center gap-1">
        {showStore && (storeName(t.storeId) ? pill(storeName(t.storeId), "bg-[#EEF1FD] text-[#3347B8] ring-[#4361EE]/20") : <span className="text-muted-foreground">—</span>)}
        {t.category ? pill(t.category, "bg-violet-50 text-violet-700 ring-violet-200") : !showStore && <span className="text-muted-foreground">—</span>}
      </div>) },
    { key: "pd", pct: 13, header: "Paid", align: "center", render: (t) => <span className={cn("whitespace-nowrap", void_(t, "line-through opacity-50"))}>{money(t.paid, "out")}</span> },
    { key: "rc", pct: 13, header: "Received", align: "center", render: (t) => <span className={cn("whitespace-nowrap", void_(t, "line-through opacity-50"))}>{money(t.received, "in")}</span> },
    { key: "b", pct: 15, header: "Balance", align: "center", render: (t) => <span className={cn("whitespace-nowrap font-bold tabular-nums", t.balance < 0 && "text-rose-600")}>{formatINR(t.balance)}</span> },
  ];
  async function exportXlsx() {
    const name = account?.name ?? "Unlinked transactions";
    await downloadXLSX(`Cash-Bank-${name.replace(/[^\w]+/g, "-")}`, ["Date", "Type", "Txn no.", "Party", "Store", "Category", "Mode", "Paid", "Received", "Balance", "Remarks", "Status"],
      rows.map((t) => [t.date, t.type, t.txnNo, t.party, storeName(t.storeId), t.category, t.mode, t.paid || "", t.received || "", t.balance, t.remarks, t.status === "void" ? `Void: ${t.voidReason}` : "Posted"]), name);
  }

  if (!canView) return <NoPermission title="Cash & Bank" subtitle="Ask an administrator for the View Financial Reports permission." />;

  const accountRow = (a: FinanceAccount) => {
    const on = a.id === selId;
    const bal = balanceOf(a.id);
    return (
      <button key={a.id} type="button" onClick={() => setSelected(a.id)} aria-current={on || undefined}
        className={cn("flex w-full items-center gap-3 px-4 py-3 text-left transition-colors", on ? "bg-[#EEF1FD] ring-1 ring-inset ring-[#4361EE]/30" : "hover:bg-muted/50", !a.active && "opacity-60")}>
        <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", a.isCashInHand || a.kind === "cash" ? "bg-emerald-50 text-emerald-600" : "bg-[#EEF1FD] text-[#4361EE]")}>
          {a.isCashInHand || a.kind === "cash" ? <Wallet className="h-4 w-4" /> : <Landmark className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold">{a.name}</span>
          <span className="block truncate text-[11.5px] text-muted-foreground">{accountSubtitle(a)}</span>
        </span>
        <span title={formatINR(bal)} className={cn("shrink-0 whitespace-nowrap text-[13.5px] font-bold tabular-nums", bal < 0 && "text-rose-600")}>{formatINR(bal)}</span>
      </button>
    );
  };
  const sectionLabel = (children: React.ReactNode, action?: React.ReactNode) => (
    <div key={String(children)} className="flex items-center justify-between border-y border-zinc-200 bg-muted/40 px-4 py-2">
      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{children}</span>{action}
    </div>
  );

  return (
    <div className="rox-lock-root space-y-4">
      <InvPageHeader icon={Landmark} title="Cash & Bank" subtitle="Where your money is: cash in hand, bank accounts and everything not yet linked to one"
        hint="Every payment you receive, expense you pay, refund and supplier payment lands in an account here. Use Transfer to move money between accounts and Add / Reduce to correct a balance."
        actions={canManage ? <>
          <Button variant="outline" className="gap-2" onClick={() => setAdjustOpen(true)}><Scale className="h-4 w-4" />Add / reduce money</Button>
          <Button variant="outline" className="gap-2" onClick={() => setTransferOpen(true)}><ArrowLeftRight className="h-4 w-4" />Transfer money</Button>
          {canEditAccounts && <Button className="gap-2" onClick={() => { onCreated.current = null; setEditing(null); setAccountOpen(true); }}><Plus className="h-4 w-4" />Add new account</Button>}
        </> : undefined} />

      <div className="rox-lock-fill gap-4 lg:!flex-row">
        {/* ── Accounts ── */}
        <aside className="flex min-h-0 w-full flex-col overflow-hidden border-2 border-zinc-300 bg-card shadow-card lg:w-[330px] lg:shrink-0">
          <div className="flex h-[84px] shrink-0 flex-col justify-center border-b-2 border-zinc-300 bg-[#EEF1FD] px-4">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Total balance</span>
            <span title={formatINR(total)} className={cn("font-display mt-1 whitespace-nowrap text-[1.55rem] font-extrabold leading-none tabular-nums", total < 0 && "text-rose-600")}>{formatINR(total)}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rox-grid-scroll">
            {sectionLabel("Cash")}
            <div className="divide-y divide-zinc-200">{activeCash.map(accountRow)}</div>
            {sectionLabel("Bank accounts", canEditAccounts ? <button type="button" onClick={() => { onCreated.current = null; setEditing(null); setAccountOpen(true); }} className="text-[12px] font-bold text-[#4361EE] hover:underline">+ Add new bank</button> : undefined)}
            {activeBanks.length === 0 && unlinked.count === 0 && (
              <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                No bank accounts yet.{canEditAccounts && <> <button type="button" className="font-semibold text-[#4361EE] hover:underline" onClick={() => { onCreated.current = null; setEditing(null); setAccountOpen(true); }}>Add your first one</button> so payments say where the money went.</>}
              </div>
            )}
            <div className="divide-y divide-zinc-200">
              {activeBanks.map(accountRow)}
              {unlinked.count > 0 && (
                <button type="button" onClick={() => setSelected(UNLINKED_ID)} aria-current={selId === UNLINKED_ID || undefined}
                  className={cn("flex w-full items-center gap-3 px-4 py-3 text-left transition-colors", selId === UNLINKED_ID ? "bg-amber-50 ring-1 ring-inset ring-amber-300" : "hover:bg-amber-50/60")}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700"><AlertCircle className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold">Unlinked transactions</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">{unlinked.count} not in any account</span>
                  </span>
                  <span title={formatINR(unlinked.balance)} className="shrink-0 whitespace-nowrap text-[13.5px] font-bold tabular-nums">{formatINR(unlinked.balance)}</span>
                </button>
              )}
            </div>
            {inactive.length > 0 && (<>{sectionLabel("Inactive")}<div className="divide-y divide-zinc-200">{inactive.map(accountRow)}</div></>)}
          </div>
        </aside>

        {/* ── Transactions ── */}
        <section className="rox-lock-fill min-w-0 lg:flex-1">
          <div className="mb-3 flex h-[84px] shrink-0 items-center gap-4 border-2 border-zinc-300 bg-[#EEF1FD] px-4">
            <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", selId === UNLINKED_ID ? "bg-amber-100 text-amber-700" : account?.isCashInHand || account?.kind === "cash" ? "bg-emerald-100 text-emerald-700" : "bg-white text-[#4361EE]")}>
              {selId === UNLINKED_ID ? <AlertCircle className="h-5 w-5" /> : account?.isCashInHand || account?.kind === "cash" ? <Wallet className="h-5 w-5" /> : <Landmark className="h-5 w-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-display truncate text-[1.15rem] font-extrabold leading-tight" title={account?.name ?? "Unlinked transactions"}>{account?.name ?? "Unlinked transactions"}</h2>
              <p className="truncate text-[12.5px] text-muted-foreground">
                {account ? accountSubtitle(account) : "Money with no account chosen. Move it to an account to count it there."}
                {account?.upiId && ` · ${account.upiId}`}{account?.ifsc && ` · ${account.ifsc}`}
              </p>
            </div>
            <div className="shrink-0 text-right" title="Balance">
              <p title={formatINR(selBalance)} className={cn("font-display whitespace-nowrap text-[1.55rem] font-extrabold leading-none tabular-nums", selBalance < 0 && "text-rose-600")}>{formatINR(selBalance)}</p>
            </div>
            {canEditAccounts && account && (
              <div className="flex shrink-0 items-center gap-2 self-stretch border-l-2 border-zinc-300 pl-4">
                <Button size="sm" variant="outline" className="gap-1.5 bg-card" onClick={() => { setEditing(account); setAccountOpen(true); }}><Pencil className="h-3.5 w-3.5" />Edit</Button>
                {!account.isCashInHand && <Button size="sm" variant="outline" className="gap-1.5 bg-card" onClick={() => setAccountActive(account, !account.active)}><Power className="h-3.5 w-3.5" />{account.active ? "Deactivate" : "Activate"}</Button>}
              </div>
            )}
          </div>
          {/* One row that never wraps: the date strip takes the free space (and scrolls inside its own frame), the rest keeps a fixed size. */}
          <div className="mb-3 flex shrink-0 flex-nowrap items-center gap-2">
            <div className="min-w-0 flex-1">{dateF.strip}</div>
            {liveStores.length > 1 && <Select className="h-[34px] w-36 shrink-0" value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)} options={storeOptions} placeholder="All stores" />}
            <TableSearch value={query} onChange={setQuery} className="w-48 shrink-0" placeholder="Search…" animatedPrefix="Search by " animatedWords={["party", "txn no.", "category", "store"]} />
            {canManage && all.some((t) => t.status === "posted") && (
              <Button size="sm" variant="outline" className="h-9 w-9 shrink-0 p-0" title="Transfer all transactions to another account" aria-label="Transfer all transactions" onClick={() => setMoveOpen(true)}><ArrowLeftRight className="h-4 w-4" /></Button>
            )}
            <Button size="sm" variant="outline" className="h-9 w-9 shrink-0 p-0" title="Export to Excel" aria-label="Export to Excel" onClick={exportXlsx} disabled={rows.length === 0}><Download className="h-4 w-4" /></Button>
          </div>
          <div className="mb-3 grid shrink-0 grid-cols-3 divide-x-2 divide-zinc-300 border-2 border-zinc-300 bg-card text-center">
            <div className="py-2"><p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Received</p><p className="whitespace-nowrap px-2 font-bold tabular-nums text-emerald-700">{formatINR(totals.received)}</p></div>
            <div className="py-2"><p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Paid</p><p className="whitespace-nowrap px-2 font-bold tabular-nums text-rose-600">{formatINR(totals.paid)}</p></div>
            <div className="py-2"><p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Net in this view</p><p className={cn("whitespace-nowrap px-2 font-bold tabular-nums", totals.received - totals.paid < 0 && "text-rose-600")}>{formatINR(totals.received - totals.paid)}</p></div>
          </div>
          <InvTable fill minWidth={840} columns={cols} rows={rows} rowKey={(t) => t.key} itemLabel="transaction" resetKey={`${selId}${query}${dateF.key}${storeFilter}`}
            emptyTitle={ready ? "No transactions here" : "Loading…"}
            emptyHint={selId === UNLINKED_ID ? "Nothing is waiting to be linked." : "Payments, expenses, transfers and supplier payments for this account appear here."} />
        </section>
      </div>

      <AdjustForm open={adjustOpen} onClose={() => setAdjustOpen(false)} accountId={selId} onAddAccount={openAddAccount} />
      <TransferForm open={transferOpen} onClose={() => setTransferOpen(false)} fromId={selId} onAddAccount={openAddAccount} />
      <MoveAllForm open={moveOpen} onClose={() => setMoveOpen(false)} fromId={selId} onDone={(to) => setSelected(to)} />
      <VoidForm open={!!voidFor} onClose={() => setVoidFor(null)} entryId={voidFor?.entry?.id ?? ""} label={voidFor?.txnNo ?? ""} />
      <AccountForm open={accountOpen} onClose={() => setAccountOpen(false)} account={editing} onSaved={(a) => { if (onCreated.current) { onCreated.current(a.id); onCreated.current = null; } else setSelected(a.id); }} />
      {dateF.picker}
    </div>
  );
}
