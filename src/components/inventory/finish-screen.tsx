"use client";

import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { StockArrivalBadge } from "./stock-arrival-celebration";

/**
 * Shared "finish" screen for every multi-step / create flow in Inventory
 * (Purchase Return, Purchase Order, Direct Purchase, and any future one).
 * Products fly in and land in the badge (StockArrivalBadge), then a summary
 * and a row of colourful next-step actions are shown.
 * Standard: .kiro/steering/inventory-finish-screen.md
 */
export type FinishTone = "blue" | "violet" | "indigo" | "emerald" | "sky" | "amber" | "rose";
const STAT: Record<FinishTone, string> = {
  blue: "border-[#4361EE]/20 bg-[#EEF1FD] text-[#4361EE]", violet: "border-violet-200 bg-violet-50 text-violet-700", indigo: "border-indigo-200 bg-indigo-50 text-indigo-700",
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-700", sky: "border-sky-200 bg-sky-50 text-sky-700", amber: "border-amber-200 bg-amber-50 text-amber-700", rose: "border-rose-200 bg-rose-50 text-rose-700",
};
const ACT: Record<Exclude<FinishTone, "blue" | "indigo" | "amber" | "rose">, { tone: string; chip: string }> = {
  violet: { tone: "border-violet-200 hover:border-violet-400 hover:bg-violet-50/50", chip: "bg-violet-100 text-violet-700" },
  emerald: { tone: "border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50/50", chip: "bg-emerald-100 text-emerald-700" },
  sky: { tone: "border-sky-200 hover:border-sky-400 hover:bg-sky-50/50", chip: "bg-sky-100 text-sky-700" },
};

export type FinishStat = { label: string; value: ReactNode; tone: FinishTone };
export type FinishAction = { label: string; sub: string; Icon: ComponentType<{ className?: string }>; onClick: () => void; primary?: boolean; tone?: "violet" | "emerald" | "sky" };

export function InventoryFinishScreen({ title, subtitle, statusLabel, stats, value, actions }: {
  title: string; subtitle: string; statusLabel?: string; stats: FinishStat[];
  value?: { label: string; amount: string; sub?: string; icon: ReactNode };
  actions: FinishAction[];
}) {
  return (
    <div className="mx-auto max-w-3xl space-y-6 py-10">
      <div className="text-center">
        <StockArrivalBadge />
        <h1 className="mt-5 font-display text-3xl font-extrabold tracking-tight">{title}</h1>
        <p className="mx-auto mt-1.5 max-w-lg text-[13px] text-muted-foreground">{subtitle}</p>
        {statusLabel && <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-[12px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />{statusLabel}</span>}
      </div>
      <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-card">
        <span className="absolute inset-y-0 left-0 w-1 bg-[#4361EE]" />
        <div className={cn("grid gap-3", stats.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
          {stats.map((s) => (
            <div key={s.label} className={cn("min-w-0 rounded-xl border p-3.5 text-left", STAT[s.tone])}>
              <p className="text-[10.5px] font-semibold uppercase tracking-wider">{s.label}</p>
              <p className="mt-1 truncate text-[17px] font-extrabold tabular-nums text-foreground">{s.value}</p>
            </div>
          ))}
        </div>
        {value && (
          <div className="mt-3 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-left">
            <div><p className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-700">{value.label}</p><p className="mt-1 text-[26px] font-extrabold tabular-nums text-emerald-700">{value.amount}</p>{value.sub && <p className="text-[11px] text-emerald-700/80">{value.sub}</p>}</div>
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-100 text-emerald-700">{value.icon}</span>
          </div>
        )}
      </div>
      <div className={cn("grid gap-3 sm:grid-cols-2", actions.length >= 5 ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
        {actions.map((a) => {
          const t = ACT[a.tone ?? "violet"];
          return (
            <button key={a.label} type="button" onClick={a.onClick}
              className={cn("flex flex-col items-start gap-2.5 rounded-2xl border-[1.5px] p-4 text-left transition hover:-translate-y-0.5", a.primary ? "border-[#4361EE] bg-[#4361EE] text-white shadow-md hover:bg-[#3450D8]" : cn("bg-card", t.tone))}>
              <span className={cn("grid h-10 w-10 place-items-center rounded-xl", a.primary ? "bg-white/20 text-white" : t.chip)}><a.Icon className="h-5 w-5" /></span>
              <span><span className="block text-[13.5px] font-bold">{a.label}</span><span className={cn("block text-[12px]", a.primary ? "text-white/80" : "text-muted-foreground")}>{a.sub}</span></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
