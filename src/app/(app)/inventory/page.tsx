"use client";

/* Inventory → Stock Summary: the inventory command centre.
   Every figure is derived (lib/inventory-insights.ts) from the Item Master, billed invoices,
   movements and all inventory workflow documents. Nothing is stored or hard-coded.
   Cost figures render only for users with CAP.sensitive.viewCost. */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  AlertOctagon, AlertTriangle, ArrowRight, Boxes, CheckCircle2, Clock, HeartPulse, IndianRupee, Info, LayoutDashboard, Layers,
  PackageCheck, ShoppingCart, Sparkles, Truck, Upload, Wallet, Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/tabs";
import { Can } from "@/components/common/can";
import { CAP, allow } from "@/lib/capabilities";
import { usePermissions } from "@/lib/permissions-context";
import { useStore } from "@/lib/store";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { cn, formatNumber } from "@/lib/utils";
import { ItemCell, StockStatusPill, useInventoryScope } from "@/components/inventory/inv-ui";
import { ExportMenu } from "@/components/inventory/export-menu";
import { availableStock, stockStatus } from "@/lib/inventory-analytics";
import { buildInventoryInsights, type Tone } from "@/lib/inventory-insights";
import { STANDARD_DATE_STRIP, type ListDatePreset } from "@/lib/date-filter";
import { DateRangePicker } from "@/components/filters/date-range-picker";
import { earliestMovement, lossesInRange, movementSeriesRange, moversInRange, periodRange, soldInRange } from "@/lib/inventory-period";
import { compactINR, exportStock } from "@/lib/inventory-export";

const PALETTE = ["#4361EE", "#10B981", "#06B6D4", "#F59E0B", "#A78BFA", "#94A3B8", "#F43F5E"];
const TONE_STYLE: Record<Tone, { bar: string; chip: string; Icon: typeof Info }> = {
  danger: { bar: "bg-rose-500", chip: "bg-rose-50 text-rose-600", Icon: AlertOctagon },
  warning: { bar: "bg-amber-500", chip: "bg-amber-50 text-amber-600", Icon: AlertTriangle },
  info: { bar: "bg-[#4361EE]", chip: "bg-[#EEF1FD] text-[#4361EE]", Icon: Info },
  success: { bar: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-600", Icon: CheckCircle2 },
};

export default function StockSummaryPage() {
  const router = useRouter();
  const { invoices, stockMovements } = useStore();
  const { can } = usePermissions();
  const canLoss = allow(can, CAP.lossDamage.view);
  const { docs, serials, vendors } = useInventoryOps();
  const { stockItems, canViewCost } = useInventoryScope();
  const [period, setPeriod] = useState<ListDatePreset>("thismonth");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  const d = useMemo(
    () => buildInventoryInsights({ items: stockItems, invoices, docs, serials, vendors, canCost: canViewCost }),
    [stockItems, invoices, docs, serials, vendors, canViewCost],
  );
  const range = useMemo(() => periodRange(period, customFrom, customTo, earliestMovement(stockMovements)), [period, customFrom, customTo, stockMovements]);
  const series = useMemo(() => movementSeriesRange(stockMovements, range), [stockMovements, range]);
  const lossData = useMemo(() => lossesInRange(docs, stockItems, d.valueOf, range), [docs, stockItems, d.valueOf, range]);
  const moverData = useMemo(() => moversInRange(stockItems, soldInRange(invoices as never, range), d.valueOf), [stockItems, invoices, d.valueOf, range]);
  const seriesHasData = series.some((x) => x.Inward + x.Outward + x.Return + x.Adjustment > 0);
  const locTotal = d.byLocation.reduce((n, r) => n + r.value, 0);
  const catMax = Math.max(...d.byCategory.map((r) => r.value), 1);
  const valueLabel = d.useCost ? "at cost" : "at selling price";
  const scoreTone = d.score >= 75 ? "emerald" : d.score >= 50 ? "amber" : "rose";
  const idlePct = d.stockValue > 0 ? Math.round((d.idleValue / d.stockValue) * 100) : 0;
  const abcTotal = d.abc.A.v + d.abc.B.v + d.abc.C.v || 1;
  const p = d.pipeline;

  return (
    <div className="space-y-10 pb-4">
      {/* Hero: identity, actions and the headline numbers */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] p-6 text-white shadow-[0_24px_50px_-28px_rgba(43,63,168,0.7)] sm:p-8">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-[#06B6D4]/20 blur-3xl" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/20 ring-1 ring-inset ring-white/30"><LayoutDashboard className="h-6 w-6" /></span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/70">Inventory</p>
              <h1 className="font-display text-[1.75rem] font-extrabold leading-tight tracking-tight">Stock Summary</h1>
              <p className="text-[13px] text-white/80">Inventory command centre{d.useCost ? "" : " · values at selling price"}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Can permission={CAP.inventory.purchase}>
              <Link href="/inventory/direct-purchase/new" className="rox-cta-pulse inline-flex h-10 items-center gap-2 rounded-full bg-white px-5 text-[13px] font-semibold text-[#3347B8] transition hover:bg-[#EEF1FD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"><ShoppingCart className="h-4 w-4" />Direct Purchase</Link>
            </Can>
            <Can permission={CAP.inventory.create}>
              <Link href="/inventory/import-export"><Button variant="outline" className="gap-2"><Upload className="h-4 w-4" />Import</Button></Link>
            </Can>
            <ExportMenu onExport={(f) => exportStock(stockItems, canViewCost, f)} />
          </div>
        </div>
        <div className="relative mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <HeroStat className="col-span-2 lg:col-span-1" label="Stock value" value={compactINR(d.stockValue)}
            hint={d.useCost ? `At cost · ${compactINR(d.sellValue)} if sold at selling price` : "At selling price"} big />
          <HeroStat label="Items" href="/inventory/item-master" value={formatNumber(d.itemCatalog.mainItems)} hint={`${formatNumber(d.itemCatalog.skus)} SKUs`} />
          <HeroStat label="Units on hand" value={formatNumber(d.units)} hint="Across all stores" />
          <HeroStat label="On order" href="/inventory/purchase-orders" value={`${formatNumber(d.onOrderUnits + d.unitsInTransit)} units`}
            hint={`${d.openPOs} open PO${d.openPOs === 1 ? "" : "s"}${canViewCost && d.onOrderValue ? ` worth ${compactINR(d.onOrderValue)}` : ""}, ${p.transfersMoving} transfer${p.transfersMoving === 1 ? "" : "s"} moving`} />
        </div>
      </section>

      {/* Signals that need a decision */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {canViewCost ? (
          <SignalCard label="Vendor dues" value={compactINR(d.payables.outstanding)} icon={Wallet} tone="amber" href="/inventory/vendors"
            hint={d.payables.outstanding > 0
              ? `Owed to ${d.payables.vendors} vendor${d.payables.vendors === 1 ? "" : "s"} on ${d.payables.bills} bill${d.payables.bills === 1 ? "" : "s"}${d.payables.overdue > 0 ? `, ${compactINR(d.payables.overdue)} past due` : ", none past due"}`
              : "Nothing owed to vendors"}
            hintTone={d.payables.overdue > 0 ? "danger" : d.payables.outstanding > 0 ? "muted" : "success"} />
        ) : (
          <SignalCard label="Inventory health" value={stockItems.length ? `${d.score}%` : "—"} icon={HeartPulse} tone={scoreTone}
            hint={stockItems.length ? `${d.healthy} of ${stockItems.length} SKUs are in stock, not overstocked and selling` : "No items yet"}
            hintTone={d.score >= 75 ? "success" : d.score < 50 ? "danger" : "muted"} />
        )}
        <SignalCard label="Idle capital" value={d.hasDemand ? compactINR(d.idleValue) : "—"} icon={Clock} tone="sky" href="/inventory/forecast"
          hint={d.hasDemand ? `${idlePct}% of stock value is in ${d.idle.length} SKUs with no sale in 90 days` : "Needs billed invoices"}
          hintTone={idlePct >= 20 ? "danger" : "muted"} />
        <SignalCard label="Stock-out risk" value={d.hasDemand ? String(d.atRisk.length) : "—"} icon={AlertOctagon} tone="rose" href="/inventory/forecast"
          hint={d.hasDemand ? (d.atRisk.length ? `${d.atRisk.length} SKUs will run out before a reorder arrives (${d.outWithDemand} already out)` : "Every selling SKU has enough cover") : "Needs billed invoices"}
          hintTone={d.atRisk.length ? "danger" : "success"} />
        <SignalCard label="Open work" value={String(p.openPOs + p.grnDrafts + p.countsPending)} icon={Layers} tone="violet" href="/inventory/purchase-orders"
          hint={`${p.openPOs} open PO${p.openPOs === 1 ? "" : "s"}, ${p.grnDrafts} GRN to post, ${p.countsPending} count${p.countsPending === 1 ? "" : "s"} to approve`}
          hintTone={p.latePOs > 0 ? "danger" : "muted"} />
      </div>

      {/* Needs attention */}
      <Section title="Needs your attention" subtitle="Auto-detected from your inventory">
        <Card title="Smart insights" icon={Sparkles}>
          {d.insights.length === 0 ? (
            <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 px-5 py-4 text-[13px] font-medium text-emerald-700"><CheckCircle2 className="h-5 w-5" />Everything looks healthy. Nothing needs action right now.</div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {d.insights.slice(0, 6).map((i) => {
                const t = TONE_STYLE[i.tone];
                return (
                  <Link key={i.id} href={i.href} className="group flex gap-4 rounded-2xl bg-muted/40 p-5 transition hover:bg-[#EEF1FD]/70 hover:shadow-card">
                    <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", t.chip)}><t.Icon className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-semibold leading-snug">{i.title}</p>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">{i.detail}</p>
                      <span className="mt-2.5 inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4361EE]">{i.cta}<ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" /></span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>

        <Card title="Reorder now" icon={PackageCheck} action={<Link href="/inventory/forecast" className="text-[12.5px] font-semibold text-[#4361EE] hover:underline">Open forecast</Link>} bodyClassName="overflow-x-auto">
          {d.reorder.length === 0 ? <EmptyHint text="Every item has enough cover. Nothing to reorder." /> : (
            <table className="w-full min-w-[780px] table-fixed text-[13px]">
              <thead>
                <tr className="bg-[#EEF1FD] text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                  <th className="w-[32%] rounded-l-xl px-4 py-3"><div className="w-[270px] max-w-full text-center">Item</div></th><th className="w-[16%] px-4 py-3">Location</th>
                  <th className="w-[10%] px-4 py-3 text-center">Available</th><th className="w-[12%] px-4 py-3 text-right">Days of cover</th>
                  <th className="w-[12%] px-4 py-3 text-center">Order qty</th><th className="w-[18%] rounded-r-xl px-4 py-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody>
                {d.reorder.slice(0, 8).map(({ plan, qty }) => {
                  const it = plan.row.item;
                  return (
                    <tr key={it.id} onClick={() => router.push("/inventory/low-stock")} className="cursor-pointer border-t border-border/60 transition hover:bg-muted/40">
                      <td className="px-4 py-4"><div className="w-[270px] max-w-full"><ItemCell name={it.name} code={it.id} sub={it.category} /></div></td>
                      <td className="truncate px-4 py-4 text-muted-foreground">{it.store || "—"}</td>
                      <td className="px-4 py-4 text-center font-semibold tabular-nums">{availableStock(it)}</td>
                      <td className="px-4 py-4 text-right tabular-nums text-muted-foreground">{plan.cover === null ? "—" : `${Math.round(plan.cover)} d`}</td>
                      <td className="px-4 py-4 text-center font-bold tabular-nums">{qty}</td>
                      <td className="px-4 py-4"><StockStatusPill status={stockStatus(it)} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </Section>

      {/* Catalogue and where the money sits */}
      <Section title="Stock & value" subtitle="What you hold and where it sits">
        <Card tight title="Items & SKUs" icon={Boxes} action={<Link href="/inventory/item-master?tab=variants" className="text-[12.5px] font-semibold text-[#4361EE] hover:underline">Manage variants</Link>}>
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-4">
              <div className="grid grid-cols-2 gap-3">
                <MiniStat label="Main items" value={formatNumber(d.itemCatalog.mainItems)} />
                <MiniStat label="Total SKUs" value={formatNumber(d.itemCatalog.skus)} />
                <MiniStat label="Items with variants" value={formatNumber(d.itemCatalog.families)} />
                <MiniStat label="SKUs not grouped" value={formatNumber(d.itemCatalog.ungrouped)} bad={d.itemCatalog.ungrouped > 0 && d.itemCatalog.families > 0} />
              </div>
              <p className="mt-5 text-[12.5px] leading-relaxed text-muted-foreground">A <b>main item</b> is one part (for example an iPhone 15 display). Each grade or quality of it (OEM, OLED, Incell…) is its own <b>SKU</b> with its own stock and price. SKUs that share a variant group count as one main item.</p>
            </div>
            <div className="lg:col-span-8">
              {d.itemCatalog.top.length === 0 ? (
                <EmptyHint text="No items have variants yet. Group SKUs that are the same part in different grades under Manage variants." />
              ) : (
                <table className="w-full table-fixed text-[13px]">
                  <thead><tr className="bg-[#EEF1FD] text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]">
                    <th className="rounded-l-xl px-4 py-3">Main item</th><th className="w-[70px] px-4 py-3">SKUs</th><th className="w-[28%] px-4 py-3">Grades</th><th className="w-[70px] px-4 py-3">Units</th><th className="w-[96px] rounded-r-xl px-4 py-3">Value</th>
                  </tr></thead>
                  <tbody>
                    {d.itemCatalog.top.map((f) => (
                      <tr key={f.name} className="border-t border-border/60">
                        <td className="truncate px-4 py-3.5 font-medium" title={f.name}>{f.name}{f.out > 0 && <span className="ml-1.5 text-[10.5px] font-semibold text-rose-600">{f.out} out</span>}</td>
                        <td className="px-4 py-3.5 font-bold tabular-nums">{f.skus}</td>
                        <td className="truncate px-4 py-3.5 text-muted-foreground" title={f.grades.join(", ")}>{f.grades.join(", ") || "—"}</td>
                        <td className="px-4 py-3.5 tabular-nums">{f.units}</td>
                        <td className="px-4 py-3.5 font-semibold tabular-nums">{compactINR(f.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card title="Value by location" className="h-[420px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1">
            {locTotal === 0 ? <EmptyHint text="Add items with stock to see how value spreads across stores." /> : (
              <div className="flex flex-col items-center gap-6">
                <div className="relative h-[180px] w-[180px] shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart><Pie data={d.byLocation} dataKey="value" innerRadius={60} outerRadius={86} paddingAngle={2} stroke="none">
                      {d.byLocation.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                    </Pie><Tooltip formatter={(v) => compactINR(Number(v))} /></PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 grid place-items-center text-center"><div>
                    <p className="font-display text-xl font-extrabold leading-none">{compactINR(locTotal)}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{valueLabel}</p>
                  </div></div>
                </div>
                <ul className="w-full min-w-0 space-y-3">
                  {d.byLocation.map((r, i) => (
                    <li key={r.name} className="flex items-center gap-2.5 text-[13px]">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
                      <span className="min-w-0 flex-1 truncate font-medium" title={r.name}>{r.name}</span>
                      <span className="tabular-nums text-muted-foreground">{Math.round((r.value / locTotal) * 100)}%</span>
                      <span className="w-16 text-right font-semibold tabular-nums">{compactINR(r.value)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          <Card title="Value by category" className="h-[420px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1">
            {d.byCategory.length === 0 ? <EmptyHint text="Categories appear once items are added." /> : (
              <ul className="space-y-5">
                {d.byCategory.map((r, i) => (
                  <li key={r.name}>
                    <div className="mb-2 flex items-center justify-between gap-2 text-[13px]">
                      <span className="truncate font-medium" title={r.name}>{r.name}</span>
                      <span className="shrink-0 tabular-nums"><b>{compactINR(r.value)}</b><span className="ml-1.5 text-muted-foreground">{r.skus} SKU{r.skus === 1 ? "" : "s"}</span></span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full transition-all" style={{ width: `${Math.max((r.value / catMax) * 100, 2)}%`, background: PALETTE[i % PALETTE.length] }} /></div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </Section>

      {/* Activity: the only part of the page that follows the period strip */}
      <Section
        title="Activity"
        subtitle={`${range.label} · stock movement, losses and sales`}
        action={
          <SegmentedTabs size="sm" value={period} onChange={(v) => setPeriod(v as ListDatePreset)} options={STANDARD_DATE_STRIP.map((o) => ({ label: o.label, value: o.value }))} />
        }
      >
        <DateRangePicker open={period === "custom"} from={customFrom} to={customTo} onFromChange={setCustomFrom} onToChange={setCustomTo} />
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Card title="Stock movement" className="h-[420px] xl:col-span-2" bodyClassName="overflow-y-auto rox-grid-scroll pr-1" action={<span className="text-[12px] text-muted-foreground">{series.some((x) => /\s\d\d$/.test(x.label)) ? "By month" : "By day"} · units</span>}>
            {!seriesHasData ? <EmptyHint text="No stock moved in this period." /> : (
              <div className="h-full min-h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#E5E7EB" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={series.length > 14 ? Math.ceil(series.length / 10) - 1 : 0} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip cursor={{ fill: "rgba(67,97,238,0.06)" }} />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="Inward" name="In" stackId="a" fill="#4361EE" />
                    <Bar dataKey="Outward" name="Out" stackId="a" fill="#10B981" />
                    <Bar dataKey="Return" name="Return" stackId="a" fill="#06B6D4" />
                    <Bar dataKey="Adjustment" name="Adjust" stackId="a" fill="#F59E0B" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <Card title="Loss & damage" className="h-[420px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1" action={<span className="text-[12px] text-muted-foreground">Approved write-offs</span>}>
            {!canLoss ? <EmptyHint text="Loss & Damage is not switched on for your role." /> : lossData.losses.length === 0 ? <EmptyHint text="No write-offs in this period. 🎉" /> : (
              <div>
                <div className="mb-6 rounded-2xl bg-rose-50/70 px-5 py-4">
                  <p className="text-[28px] font-extrabold leading-none tabular-nums text-rose-600">{lossData.lossUnits}<span className="ml-1.5 text-[13px] font-semibold text-rose-500">units written off</span></p>
                  {lossData.lossValue > 0 && <p className="mt-1.5 text-[12.5px] text-muted-foreground"><b className="text-foreground">{compactINR(lossData.lossValue)}</b> {valueLabel}</p>}
                </div>
                <ul className="space-y-4">
                  {lossData.losses.slice(0, 5).map((r) => (
                    <li key={r.reason}>
                      <div className="mb-1.5 flex items-center justify-between text-[13px]"><span className="truncate font-medium">{r.reason}</span><span className="tabular-nums text-muted-foreground">{r.units} units{lossData.lossValue > 0 ? ` · ${compactINR(r.value)}` : ""}</span></div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-rose-400" style={{ width: `${Math.max((r.units / (lossData.lossUnits || 1)) * 100, 4)}%` }} /></div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        </div>

        <Card title="Movers" action={<span className="text-[12px] text-muted-foreground">Units billed in this period</span>}>
          {!d.hasDemand ? <EmptyHint text="Fast and slow movers need billed invoices." /> : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <MoverList tone="fast" title="Fast movers" count={moverData.fastCount} hint="Most units billed" empty="Nothing sold in this period."
                rows={moverData.fast.map((r) => ({ id: r.item.id, name: r.item.name, sub: `${r.item.currentStock} on hand`, metric: String(r.sold), metricLabel: r.sold === 1 ? "unit sold" : "units sold", pct: (r.sold / (moverData.fast[0]?.sold || 1)) * 100 }))} />
              <MoverList tone="slow" title="Not selling" count={moverData.slowCount} hint="In stock, no sale in this period" empty="Every item in stock sold something."
                rows={moverData.slow.map((r) => ({ id: r.item.id, name: r.item.name, sub: `${r.item.currentStock} on hand`, metric: compactINR(Math.max(r.item.currentStock, 0) * d.valueOf(r.item)), metricLabel: valueLabel }))} />
            </div>
          )}
        </Card>
      </Section>

      {/* Analysis */}
      <Section title="Analysis" subtitle="What is selling, what is not, and what to protect">
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card title="ABC analysis" className="h-[460px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1" action={<span className="text-[12px] text-muted-foreground">By stock value</span>}>
            {stockItems.length === 0 || d.stockValue === 0 ? <EmptyHint text="Needs items with stock value." /> : (
              <div>
                <div className="flex h-3.5 overflow-hidden rounded-full">
                  <div className="bg-[#4361EE]" style={{ width: `${(d.abc.A.v / abcTotal) * 100}%` }} />
                  <div className="bg-[#06B6D4]" style={{ width: `${(d.abc.B.v / abcTotal) * 100}%` }} />
                  <div className="bg-slate-300" style={{ width: `${(d.abc.C.v / abcTotal) * 100}%` }} />
                </div>
                <div className="mt-5 grid grid-cols-3 gap-3 text-center">
                  {([["A", "bg-[#4361EE]", "Vital few"], ["B", "bg-[#06B6D4]", "Middle"], ["C", "bg-slate-300", "Long tail"]] as const).map(([k, c, hint]) => (
                    <div key={k} className="rounded-2xl bg-muted/40 p-3.5">
                      <span className={cn("mx-auto grid h-7 w-7 place-items-center rounded-lg text-[12px] font-bold text-white", c, k === "C" && "text-slate-700")}>{k}</span>
                      <p className="mt-2 text-[18px] font-extrabold tabular-nums">{d.abc[k].n}</p>
                      <p className="text-[11px] text-muted-foreground">{Math.round((d.abc[k].n / stockItems.length) * 100)}% of items</p>
                      <p className="text-[11px] font-semibold">{Math.round((d.abc[k].v / abcTotal) * 100)}% of value</p>
                      <p className="text-[10.5px] text-muted-foreground">{hint}</p>
                    </div>
                  ))}
                </div>
                <p className="mb-3 mt-6 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Top A items, protect these</p>
                <ul className="space-y-3">
                  {d.topA.map((r) => (
                    <li key={r.it.id} className="flex items-center justify-between gap-3 text-[13px]">
                      <span className="truncate" title={r.it.name}>{r.it.name}</span><span className="shrink-0 font-semibold tabular-nums">{compactINR(r.v)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          <Card title="Days of cover" className="h-[460px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1" action={<span className="text-[12px] text-muted-foreground">SKUs by how long stock lasts</span>}>
            {!d.hasDemand ? <EmptyHint text="Cover is calculated from billed invoices. It appears once parts are sold." /> : (
              <div className="h-full min-h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={d.coverBuckets} margin={{ top: 8, right: 4, left: -22, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#E5E7EB" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 10 }} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip cursor={{ fill: "rgba(67,97,238,0.06)" }} formatter={(v) => [`${v} SKUs`, "Items"]} />
                    <Bar dataKey="count" radius={[6, 6, 0, 0]} onClick={() => router.push("/inventory/forecast")} className="cursor-pointer">
                      {d.coverBuckets.map((b) => <Cell key={b.key} fill={b.color} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        </div>
      </Section>

      {/* Operations, losses, margin */}
      <Section title="Operations" subtitle="Open work and pricing health">
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card title="Operations pipeline" className="h-[460px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1" action={<span className="text-[12px] text-muted-foreground">Open work across inventory</span>}>
            <div className="grid grid-cols-2 gap-3.5">
              <Tile href="/inventory/purchase-orders" label="Open POs" value={p.openPOs} sub={p.latePOs ? `${p.latePOs} overdue` : "On schedule"} bad={p.latePOs > 0} />
              <Tile href="/inventory/receive-stock" label="GRN to post" value={p.grnDrafts} sub="Drafts" bad={p.grnDrafts > 0} />
              <Tile href="/inventory/stock-movement" label="Transfers" value={p.transfersRequested + p.transfersMoving} sub={`${p.transfersRequested} to send · ${p.transfersMoving} moving`} />
              <Tile href="/inventory/vendor-returns" label="Vendor returns" value={p.returnsOpen} sub="Awaiting credit" />
              <Tile href="/inventory/stock-count" label="Stock counts" value={p.countsPending + p.countsRunning} sub={`${p.countsPending} need approval`} bad={p.countsPending > 0} />
              <Tile href="/inventory/warranty-parts" label="Warranty claims" value={p.claimsOpen} sub="Open with vendor" />
              <Tile href="/inventory/old-parts" label="Old parts" value={p.oldPending} sub="Pending return" />
              <Tile href="/inventory/serials" label="At vendor (RMA)" value={p.serialsRma} sub="Serial units" />
            </div>
          </Card>

          {d.margin ? (
            <Card title="Price & margin" className="h-[460px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1" action={<Link href="/inventory/price-control" className="text-[12.5px] font-semibold text-[#4361EE] hover:underline">Price list</Link>}>
              <div className="grid grid-cols-3 gap-3 text-center">
                <MiniStat label="Potential margin" value={compactINR(d.margin.potential)} />
                <MiniStat label="Avg margin" value={`${d.margin.avgPct.toFixed(0)}%`} />
                <MiniStat label="Thin / below cost" value={`${d.margin.thin} / ${d.margin.negative}`} bad={d.margin.negative > 0} />
              </div>
              <p className="mb-3 mt-6 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Lowest margins</p>
              <ul className="space-y-3.5">
                {d.margin.lowest.map((r) => (
                  <li key={r.item.id} className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="truncate" title={r.item.name}>{r.item.name}</span>
                    <span className={cn("shrink-0 font-bold tabular-nums", r.pct < 0 ? "text-rose-600" : r.pct < 15 ? "text-amber-600" : "text-emerald-600")}>{r.pct.toFixed(0)}%</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <Card title="Top vendors by open orders" className="h-[460px]" bodyClassName="overflow-y-auto rox-grid-scroll pr-1">
              {d.vendorSpend.length === 0 ? <EmptyHint text="Open purchase orders by vendor appear here." /> : (
                <ul className="space-y-4">{d.vendorSpend.map((v) => (
                  <li key={v.name} className="flex items-center justify-between gap-2 text-[13px]"><span className="truncate font-medium">{v.name}</span><span className="shrink-0 text-muted-foreground">{v.pos} PO{v.pos === 1 ? "" : "s"}</span></li>
                ))}</ul>
              )}
            </Card>
          )}
        </div>
      </Section>

      <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground"><Info className="h-3.5 w-3.5" />Health = share of SKUs that are in stock, not above max level and not idle for 90 days. Cover uses 30-day sales and each vendor&apos;s lead time (7 days if unset).</p>
    </div>
  );
}

function Section({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-5">
      <div className="flex items-end justify-between gap-3 border-b border-border/60 pb-3">
        <h2 className="font-display text-[1.15rem] font-extrabold tracking-tight">{title}</h2>
        {subtitle && <p className="text-[12.5px] text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="space-y-6">{children}</div>
    </section>
  );
}
function Card({ title, icon: Icon, action, children, bodyClassName, tight, className }: { className?: string; tight?: boolean; title: string; icon?: typeof Info; action?: ReactNode; children: ReactNode; bodyClassName?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col p-6 sm:p-7", tight && "sm:!pt-4 !pt-4", cardCls, className)}>
      <div className={cn("flex items-center justify-between gap-3", tight ? "mb-3" : "mb-6")}>
        <h3 className="flex items-center gap-2.5 font-display text-[15.5px] font-bold tracking-tight">
          {Icon && <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><Icon className="h-4 w-4" /></span>}
          {title}
        </h3>
        {action}
      </div>
      <div className={cn("min-h-0 flex-1", bodyClassName)}>{children}</div>
    </div>
  );
}

const cardCls = "rounded-3xl bg-card border border-[#B3BFF6] shadow-[0_0_0_3px_rgba(67,97,238,0.06),0_12px_30px_-14px_rgba(67,97,238,0.4)]";

const SIGNAL_TONE = {
  amber: "bg-amber-50 text-amber-600", sky: "bg-sky-50 text-sky-600", rose: "bg-rose-50 text-rose-600",
  violet: "bg-violet-50 text-violet-600", emerald: "bg-emerald-50 text-emerald-600",
} as const;
function SignalCard({ label, value, hint, icon: Icon, tone, href, hintTone }: {
  label: string; value: string; hint: string; icon: typeof Info; tone: keyof typeof SIGNAL_TONE; href?: string; hintTone?: "muted" | "danger" | "success";
}) {
  const body = (
    <div className={cn("flex h-full flex-col rounded-3xl bg-card p-6 border border-[#B3BFF6] shadow-[0_0_0_3px_rgba(67,97,238,0.06),0_12px_30px_-14px_rgba(67,97,238,0.4)] transition", href && "hover:-translate-y-0.5 hover:border-[#4361EE]/60 hover:shadow-[0_0_0_4px_rgba(67,97,238,0.10),0_16px_34px_-14px_rgba(67,97,238,0.5)]")}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12.5px] font-semibold text-muted-foreground">{label}</p>
        <span className={cn("grid h-10 w-10 place-items-center rounded-xl", SIGNAL_TONE[tone])}><Icon className="h-5 w-5" /></span>
      </div>
      <p className="font-display mt-4 text-[2rem] font-extrabold leading-none tracking-tight tabular-nums">{value}</p>
      <p className={cn("mt-3 text-[12.5px] font-medium leading-snug", hintTone === "danger" ? "text-rose-600" : hintTone === "success" ? "text-emerald-600" : "text-muted-foreground")}>{hint}</p>
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}
function HeroStat({ label, value, hint, href, big, className }: { label: string; value: string; hint?: string; href?: string; big?: boolean; className?: string }) {
  const body = (
    <div className={cn("h-full rounded-2xl bg-white/10 p-5 ring-1 ring-inset ring-white/15 backdrop-blur-sm transition", href && "hover:bg-white/15", className)}>
      <p className="text-[12px] font-semibold uppercase tracking-wider text-white/70">{label}</p>
      <p className={cn("font-display mt-2 font-extrabold leading-none tracking-tight tabular-nums", big ? "text-[2.4rem]" : "text-[1.8rem]")}>{value}</p>
      {hint && <p className="mt-2.5 text-[12px] leading-snug text-white/75">{hint}</p>}
    </div>
  );
  return href ? <Link href={href} className={cn("block", className)}>{body}</Link> : body;
}

function MoverList({ title, count, hint, rows, empty, tone }: {
  title: string; count: number; hint: string; empty: string; tone: "fast" | "slow";
  rows: { id: string; name: string; sub: string; metric: string; metricLabel: string; pct?: number }[];
}) {
  const fast = tone === "fast";
  return (
    <div className={cn("flex min-h-[340px] flex-col rounded-2xl p-5", fast ? "bg-violet-50/50" : "bg-sky-50/50")}>
      <div className="mb-5 flex items-center gap-3">
        <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", fast ? "bg-violet-100 text-violet-600" : "bg-sky-100 text-sky-600")}>{fast ? <Zap className="h-5 w-5" /> : <Clock className="h-5 w-5" />}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold leading-tight">{title}</p>
          <p className="text-[12px] text-muted-foreground">{hint}</p>
        </div>
        <span className={cn("rounded-full px-3 py-1 text-[12px] font-bold tabular-nums", fast ? "bg-violet-100 text-violet-700" : "bg-sky-100 text-sky-700")}>{count}</span>
      </div>
      {rows.length === 0 ? (
        <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-border bg-card/60 px-4 text-center text-[13px] text-muted-foreground">{empty}</div>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r, i) => (
            <li key={r.id} className="rounded-xl bg-card px-4 py-3 shadow-[0_1px_2px_rgba(20,30,80,0.05)]">
              <div className="flex items-center gap-3.5">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-muted text-[12px] font-bold tabular-nums text-muted-foreground">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold" title={r.name}>{r.name}</p>
                  <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{r.sub}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={cn("text-[15px] font-extrabold tabular-nums", fast ? "text-violet-700" : "text-sky-700")}>{r.metric}</p>
                  <p className="text-[10.5px] text-muted-foreground">{r.metricLabel}</p>
                </div>
              </div>
              {r.pct !== undefined && <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-violet-100"><div className="h-full rounded-full bg-violet-500" style={{ width: `${Math.max(r.pct, 6)}%` }} /></div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
function Tile({ href, label, value, sub, bad }: { href: string; label: string; value: number; sub: string; bad?: boolean }) {
  return (
    <Link href={href} className="rounded-2xl bg-muted/40 p-4 transition hover:bg-[#EEF1FD]/70 hover:shadow-card">
      <p className="text-[11.5px] font-medium text-muted-foreground">{label}</p>
      <p className="font-display mt-1 text-[24px] font-extrabold leading-tight tabular-nums">{value}</p>
      <p className={cn("mt-0.5 truncate text-[11.5px]", bad ? "font-semibold text-rose-600" : "text-muted-foreground")}>{sub}</p>
    </Link>
  );
}
function MiniStat({ label, value, bad }: { label: string; value: ReactNode; bad?: boolean }) {
  return (
    <div className="rounded-2xl bg-muted/40 p-4">
      <p className={cn("text-[20px] font-extrabold tabular-nums", bad && "text-rose-600")}>{value}</p>
      <p className="mt-0.5 text-[11.5px] text-muted-foreground">{label}</p>
    </div>
  );
}
function EmptyHint({ text }: { text: string }) {
  return <div className="grid h-full min-h-[140px] place-items-center px-4 text-center text-[13px] text-muted-foreground">{text}</div>;
}
