"use client";

import type { ComponentType, ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Mail, MessageCircle, Printer, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { StockArrivalBadge } from "./stock-arrival-celebration";

/**
 * Shared "finish" screen for every multi-step / create flow in Inventory
 * (Purchase Return, Purchase Order, Direct Purchase, and any future one).
 * Products fly in and land in the badge (StockArrivalBadge), then a summary
 * a summary card, three big next-step tiles (view · all records · create another) and a share bar (print · WhatsApp · email).
 * Standard: .kiro/steering/inventory-finish-screen.md
 */
export type FinishTone = "blue" | "violet" | "indigo" | "emerald" | "sky" | "amber" | "rose";
const STAT: Record<FinishTone, string> = {
  blue: "border-[#4361EE]/20 bg-[#EEF1FD] text-[#4361EE]", violet: "border-violet-200 bg-violet-50 text-violet-700", indigo: "border-indigo-200 bg-indigo-50 text-indigo-700",
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-700", sky: "border-sky-200 bg-sky-50 text-sky-700", amber: "border-amber-200 bg-amber-50 text-amber-700", rose: "border-rose-200 bg-rose-50 text-rose-700",
};

export type FinishStat = { label: string; value: ReactNode; tone: FinishTone };
export type FinishAction = {
  label: string; sub: string; Icon: ComponentType<{ className?: string }>; onClick: () => void;
  /** The "View record" tile (solid blue, widest). */
  primary?: boolean;
  /** Which big tile it fills. Actions with no role (e.g. "Print labels") go to the share bar. */
  role?: "list" | "new";
  tone?: "violet" | "emerald" | "sky";
};
/** Print / WhatsApp / Email for the document that was just created. */
export type FinishShare = {
  /** Print route of the document (opens in a new tab). */
  printUrl: string;
  /** Subject line for e-mail. */
  subject: string;
  /** Message body for WhatsApp / e-mail (a link to the printable copy is appended). */
  message: string;
  /** Supplier / party contact, when known. WhatsApp opens the chat with this number; e-mail fills the To field. */
  phone?: string;
  email?: string;
};

const BIG = {
  list: { Icon: ArrowRight, card: "border-violet-200 bg-gradient-to-br from-white to-violet-50 hover:border-violet-400", chip: "bg-violet-100 text-violet-700", glow: "bg-violet-300/30" },
  new: { Icon: ArrowRight, card: "border-emerald-200 bg-gradient-to-br from-white to-emerald-50 hover:border-emerald-400", chip: "bg-emerald-100 text-emerald-700", glow: "bg-emerald-300/30" },
};

export function InventoryFinishScreen({ title, subtitle, statusLabel, stats, value, actions, share }: {
  title: string; subtitle: string; statusLabel?: string; stats: FinishStat[];
  value?: { label: string; amount: string; sub?: string; icon: ReactNode };
  actions: FinishAction[];
  share?: FinishShare;
}) {
  const reduce = useReducedMotion();
  const view = actions.find((a) => a.primary);
  const list = actions.find((a) => a.role === "list");
  const create = actions.find((a) => a.role === "new");
  const extra = actions.filter((a) => !a.primary && !a.role);
  const rise = (i: number) => reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.4, delay: 0.15 + i * 0.08, ease: [0.22, 1, 0.36, 1] as const } };

  const link = share && typeof window !== "undefined" ? `${window.location.origin}${share.printUrl}` : "";
  const text = share ? `${share.message}\n${link}` : "";
  const digits = share?.phone?.replace(/\D/g, "").slice(-10) ?? "";
  const openWhatsApp = () => window.open(`https://wa.me/${digits ? `91${digits}` : ""}?text=${encodeURIComponent(text)}`, "_blank");
  const openEmail = () => { window.location.href = `mailto:${share?.email ?? ""}?subject=${encodeURIComponent(share?.subject ?? "")}&body=${encodeURIComponent(text)}`; };

  return (
    <div className="relative mx-auto flex min-h-[calc(100vh-112px)] max-w-5xl flex-col justify-center gap-5 py-2">
      <span aria-hidden className="pointer-events-none absolute left-1/2 top-0 -z-10 h-72 w-[34rem] -translate-x-1/2 rounded-full bg-gradient-to-b from-[#4361EE]/12 via-emerald-300/10 to-transparent blur-3xl" />
      {/* Hero */}
      <div className="shrink-0 text-center">
        <span className="mx-auto grid h-[72px] w-[72px] place-items-center"><span className="block origin-center scale-90"><StockArrivalBadge /></span></span>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
          <h1 className="font-display text-[2rem] font-extrabold leading-tight tracking-tight">{title}</h1>
          {statusLabel && <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3.5 py-1 text-[12px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />{statusLabel}</span>}
        </div>
        <p className="mx-auto mt-1 max-w-xl text-[13.5px] text-muted-foreground">{subtitle}</p>
      </div>

      {/* Summary */}
      <motion.div {...rise(0)} className="relative overflow-hidden rounded-3xl border border-border bg-card shadow-[0_2px_4px_rgba(67,97,238,0.05),0_24px_50px_-28px_rgba(67,97,238,0.45)]">
        <div className="h-1 bg-gradient-to-r from-[#4361EE] via-violet-500 to-emerald-500" />
        <div className={cn("grid gap-3 p-4", value ? (stats.length >= 3 ? "sm:grid-cols-[1fr_1.7fr_0.55fr_1.35fr]" : "sm:grid-cols-4") : stats.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
          {stats.map((s) => (
            <div key={s.label} className={cn("min-w-0 rounded-2xl border px-4 py-3.5 text-left", STAT[s.tone])}>
              <p className="text-[10.5px] font-bold uppercase tracking-wider">{s.label}</p>
              <p className="mt-1 truncate text-[19px] font-extrabold tabular-nums text-foreground" title={typeof s.value === "string" ? s.value : undefined}>{s.value}</p>
            </div>
          ))}
          {value && (
            <div className="relative flex items-center justify-between gap-3 overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-white px-4 py-3.5 text-left">
              <span aria-hidden className="pointer-events-none absolute -right-6 -top-10 h-28 w-28 rounded-full bg-emerald-300/25 blur-2xl" />
              <div className="relative min-w-0"><p className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-700">{value.label}</p><p className="mt-1 text-[26px] font-extrabold leading-none tabular-nums text-emerald-700">{value.amount}</p>{value.sub && <p className="mt-1 text-[11px] text-emerald-700/80">{value.sub}</p>}</div>
              <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-emerald-100 text-emerald-700 ring-1 ring-inset ring-emerald-200">{value.icon}</span>
            </div>
          )}
        </div>
      </motion.div>

      {/* Next steps: three big tiles */}
      <div className="shrink-0">
        <p className="mb-2.5 shrink-0 text-center text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">What would you like to do next?</p>
        <div className="grid gap-4 md:grid-cols-[1.35fr_1fr_1fr]">
          {view && (
            <motion.button {...rise(1)} type="button" onClick={view.onClick}
              className="group relative flex h-[116px] flex-col justify-between overflow-hidden rounded-3xl border-2 border-[#4361EE] bg-gradient-to-br from-[#4361EE] via-[#4B63E6] to-[#2B3FA8] p-4 text-left text-white shadow-[0_18px_36px_-18px_rgba(67,97,238,0.9)] transition hover:-translate-y-1 hover:shadow-[0_22px_40px_-16px_rgba(67,97,238,1)]">
              <span aria-hidden className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-white/15 blur-2xl" />
              <span className="relative grid h-10 w-10 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><view.Icon className="h-6 w-6" /></span>
              <span className="relative flex items-end justify-between gap-2">
                <span><span className="block text-[16px] font-extrabold leading-tight">{view.label}</span><span className="mt-0.5 block text-[12.5px] text-white/80">{view.sub}</span></span>
                <ArrowRight className="h-5 w-5 shrink-0 transition group-hover:translate-x-1" />
              </span>
            </motion.button>
          )}
          {([[list, "list", 2], [create, "new", 3]] as const).map(([a, r, i]) => a && (
            <motion.button key={a.label} {...rise(i)} type="button" onClick={a.onClick}
              className={cn("group relative flex h-[116px] flex-col justify-between overflow-hidden rounded-3xl border-2 p-4 text-left shadow-sm transition hover:-translate-y-1 hover:shadow-md", BIG[r].card)}>
              <span aria-hidden className={cn("pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full blur-2xl", BIG[r].glow)} />
              <span className={cn("relative grid h-10 w-10 place-items-center rounded-xl", BIG[r].chip)}>{r === "new" ? <Plus className="h-7 w-7 transition group-hover:rotate-90" /> : <a.Icon className="h-6 w-6" />}</span>
              <span className="relative flex items-end justify-between gap-2">
                <span><span className="block text-[15px] font-extrabold leading-tight text-foreground">{a.label}</span><span className="mt-0.5 block text-[12px] text-muted-foreground">{a.sub}</span></span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-1" />
              </span>
            </motion.button>
          ))}
        </div>
      </div>

      {/* Share bar */}
      {(share || extra.length > 0) && (
        <motion.div {...rise(4)} className="rounded-3xl border border-border bg-card p-4 shadow-card shrink-0">
          <p className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Print &amp; share</p>
          <div className={cn("grid gap-3 sm:grid-cols-2", (share ? 3 : 0) + extra.length >= 4 ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
            {share && <>
              <ShareBtn Icon={Printer} label="Print" sub="A4 copy / save as PDF" tone="sky" onClick={() => window.open(share.printUrl, "_blank")} />
              <ShareBtn Icon={MessageCircle} label="WhatsApp" sub={digits ? `Send to ${digits}` : "Pick a contact"} tone="whatsapp" onClick={openWhatsApp} />
              <ShareBtn Icon={Mail} label="Email" sub={share.email || "Open your mail app"} tone="amber" onClick={openEmail} />
            </>}
            {extra.map((a) => <ShareBtn key={a.label} Icon={a.Icon} label={a.label} sub={a.sub} tone="emerald" onClick={a.onClick} />)}
          </div>
        </motion.div>
      )}
    </div>
  );
}

const SHARE_TONE = {
  sky: { btn: "border-sky-200 hover:border-sky-400 hover:bg-sky-50", chip: "bg-sky-100 text-sky-700" },
  whatsapp: { btn: "border-[#25D366]/40 hover:border-[#25D366] hover:bg-[#25D366]/10", chip: "bg-[#25D366] text-white" },
  amber: { btn: "border-amber-200 hover:border-amber-400 hover:bg-amber-50", chip: "bg-amber-100 text-amber-700" },
  emerald: { btn: "border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50", chip: "bg-emerald-100 text-emerald-700" },
} as const;
function ShareBtn({ Icon, label, sub, tone, onClick }: { Icon: ComponentType<{ className?: string }>; label: string; sub: string; tone: keyof typeof SHARE_TONE; onClick: () => void }) {
  const t = SHARE_TONE[tone];
  return (
    <button type="button" onClick={onClick} className={cn("flex min-w-0 items-center gap-3 rounded-2xl border-[1.5px] bg-card px-4 py-3 text-left transition hover:-translate-y-0.5 hover:shadow-sm", t.btn)}>
      <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", t.chip)}><Icon className="h-5 w-5" /></span>
      <span className="min-w-0"><span className="block text-[13.5px] font-bold">{label}</span><span className="block truncate text-[11.5px] text-muted-foreground">{sub}</span></span>
    </button>
  );
}
