"use client";

import { motion, useInView, useMotionValue, useSpring, useTransform } from "framer-motion";
import { useEffect, useRef, type ComponentType } from "react";
import { ArrowUpRight, ArrowDownRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function AnimatedNumber({ value, format }: { value: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const inView = useInView(ref, { once: true, margin: "-40px" });
  const mv = useMotionValue(0);
  const spring = useSpring(mv, { stiffness: 80, damping: 20, mass: 0.6 });
  const out = useTransform(spring, (n) => (format ? format(Math.round(n)) : Math.round(n).toLocaleString("en-IN")));

  useEffect(() => { if (inView) mv.set(value); }, [inView, value, mv]);
  return <motion.span ref={ref}>{out}</motion.span>;
}

/**
 * Fluid value font size that adapts to BOTH the card's own width (container
 * query units) and the displayed string length, so a figure like "₹92,90,500"
 * is always fully visible whether the card is narrow (6-up on desktop) or wide
 * (single column on mobile) — and never clips.
 *
 * Returns a CSS `clamp(min, preferred, max)` where:
 *   • the preferred size scales with container width (cqw), and
 *   • the max is capped lower for longer strings so dense currency shrinks
 *     enough to fit even in the narrowest card.
 *
 * The values are intentionally a touch smaller than the previous fixed 30px so
 * KPI numbers read comfortably across the whole grid.
 */
function valueFontSize(len: number): string {
  // Per-length ceiling (px). Longer strings get a smaller cap.
  let maxPx: number;
  if (len <= 6) maxPx = 27;
  else if (len <= 8) maxPx = 24;
  else if (len <= 10) maxPx = 21;
  else if (len <= 12) maxPx = 19;
  else if (len <= 15) maxPx = 17;
  else maxPx = 15;
  // Floor keeps it legible on the very narrowest cards.
  const minPx = Math.max(13, maxPx - 8);
  // ~11cqw ≈ scales from ~20px at 180px cards up to the cap on wide cards.
  return `clamp(${minPx}px, 11cqw, ${maxPx}px)`;
}

/* ── Per-tone visual system ───────────────────────────────────────────────
   Each KPI tone maps to a coherent accent set: the delta chip, the progress
   fill gradient, the left accent rail, the top wash, and the sparkline stroke.
   Every colour is drawn from the existing RepairOX palette (blue #4361EE plus
   the emerald / amber / overdue tokens already used by the cards) so the visual
   system stays on-brand — only the presentation gets richer.                */
const TONES: Record<
  string,
  { chip: string; barFrom: string; barTo: string; rail: string; wash: string }
> = {
  rose:    { chip: "text-[#4361EE] bg-[#EEF1FD] ring-[#B3BFF6]/50", barFrom: "#4361EE", barTo: "#6366F1", rail: "#4361EE", wash: "from-[#4361EE]/[0.07]" },
  blue:    { chip: "text-[#4361EE] bg-[#EEF1FD] ring-[#B3BFF6]/50", barFrom: "#4361EE", barTo: "#6366F1", rail: "#4361EE", wash: "from-[#4361EE]/[0.07]" },
  emerald: { chip: "text-emerald-700 bg-emerald-50 ring-emerald-200/50", barFrom: "#10B981", barTo: "#34D399", rail: "#10B981", wash: "from-emerald-500/[0.07]" },
  amber:   { chip: "text-amber-700 bg-amber-50 ring-amber-200/50", barFrom: "#F59E0B", barTo: "#FBBF24", rail: "#F59E0B", wash: "from-amber-500/[0.07]" },
  sky:     { chip: "text-sky-700 bg-sky-50 ring-sky-200/50", barFrom: "#0EA5E9", barTo: "#38BDF8", rail: "#0EA5E9", wash: "from-sky-500/[0.07]" },
  violet:  { chip: "text-violet-700 bg-violet-50 ring-violet-200/50", barFrom: "#8B5CF6", barTo: "#A78BFA", rail: "#8B5CF6", wash: "from-violet-500/[0.07]" },
  overdue: { chip: "text-[#C4506B] bg-[#FBEDF0] ring-[#E7B8C4]/60", barFrom: "#D96A82", barTo: "#E58AA0", rail: "#D96A82", wash: "from-[#D96A82]/[0.08]" },
};

/* Colour-filled variant (Owner Dashboard): a rich three-stop gradient per tone, white text, a glass icon tile,
   a faint watermark icon + soft glow, and a quiet wave along the bottom. Presentation only. */
const FILL: Record<string, { grad: string; glow: string }> = {
  blue:    { grad: "linear-gradient(135deg,#2B3FA8 0%,#4361EE 55%,#7C8CFF 100%)", glow: "#9FB0FF" },
  emerald: { grad: "linear-gradient(135deg,#047857 0%,#10B981 55%,#4ADE9F 100%)", glow: "#86EFC0" },
  overdue: { grad: "linear-gradient(135deg,#B12D50 0%,#E0587A 55%,#F79DB3 100%)", glow: "#FFC2D0" },
  rose:    { grad: "linear-gradient(135deg,#B12D50 0%,#E0587A 55%,#F79DB3 100%)", glow: "#FFC2D0" },
  sky:     { grad: "linear-gradient(135deg,#0369A1 0%,#0EA5E9 55%,#5CC8FF 100%)", glow: "#A5E1FF" },
  violet:  { grad: "linear-gradient(135deg,#5B21B6 0%,#8B5CF6 55%,#B79CFF 100%)", glow: "#D3C2FF" },
  amber:   { grad: "linear-gradient(135deg,#C2410C 0%,#F59E0B 55%,#FCD34D 100%)", glow: "#FFE49A" },
};
export function KpiCard({
  title, value, format, hint, delta, tone = "rose", progress, onCardClick, icon: Icon, barThickness = "default", sharp = false, variant = "default",
}: {
  /** "fill" = full colour-gradient card (Owner Dashboard). Default keeps the light card every other page uses. */
  variant?: "default" | "fill";
  title: string;
  value: number;
  format?: (n: number) => string;
  hint?: string;
  delta?: { value: string; up?: boolean };
  tone?: "rose" | "amber" | "emerald" | "sky" | "violet" | "blue" | "overdue";
  /** 0–100 progress value. Omit to hide the bar. */
  progress?: { value: number; label?: string; targetValue?: string };
  /** If provided, the card becomes clickable (e.g. to edit target) */
  onCardClick?: () => void;
  /** Progress bar thickness. "default" = h-1.5 (all cards); "2x" = exactly twice
   *  the default vertical thickness, used only by the Revenue Monthly Target bar. */
  barThickness?: "default" | "2x";
  /** Optional leading icon rendered next to the title. Reuse an existing app icon
   *  (e.g. the lucide `Ticket` icon used across the Tickets module). Omit to keep
   *  the card icon-free, exactly as the other KPI cards render today. */
  icon?: ComponentType<{ className?: string }>;
  /** Sharper, more structured corner treatment for dense management consoles
   *  (Owner Dashboard). Steps the default rounded-2xl down to rounded-lg — still
   *  RepairOX (never fully square), just tighter. Other pages keep the softer
   *  default by omitting this prop. */
  sharp?: boolean;
}) {
  const t = TONES[tone] ?? TONES.rose;
  const pct = Math.max(0, Math.min(100, progress?.value ?? 0));

  // Length of the value AS DISPLAYED (after formatting, e.g. "₹92,90,500"),
  // used to step the font size down so long currency figures stay fully
  // readable and never clip inside the fixed-width KPI card.
  const displayLength = (format ? format(Math.round(value)) : Math.round(value).toLocaleString("en-IN")).length;

  if (variant === "fill") {
    const f = FILL[tone] ?? FILL.blue;
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        onClick={onCardClick}
        className={cn(
          "group relative flex h-full flex-col overflow-hidden p-4 text-white shadow-[0_8px_20px_-10px_rgba(20,30,80,0.55)] ring-1 ring-inset ring-white/20 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_16px_30px_-12px_rgba(20,30,80,0.6)] motion-reduce:transition-none motion-reduce:hover:translate-y-0",
          sharp ? "rounded-xl" : "rounded-2xl",
          onCardClick && "cursor-pointer",
        )}
        style={{ background: f.grad, containerType: "inline-size" }}
      >
        {/* soft glow + faint watermark icon in the corner */}
        <span aria-hidden className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full opacity-35 blur-2xl" style={{ background: f.glow }} />
        {Icon && <Icon aria-hidden className="pointer-events-none absolute -bottom-3 -right-2 h-20 w-20 rotate-[-12deg] text-white opacity-[0.12] transition-transform duration-500 group-hover:rotate-[-6deg] group-hover:scale-110 motion-reduce:transition-none" />}
        {/* quiet wave along the bottom */}
        <svg aria-hidden viewBox="0 0 200 40" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-8 w-full opacity-[0.14]">
          <path d="M0 26 C 30 6, 60 38, 100 20 S 170 8, 200 22 L200 40 L0 40 Z" fill="white" />
        </svg>
        {/* light sweep on hover */}
        <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent opacity-0 transition-all duration-700 group-hover:left-[130%] group-hover:opacity-100 motion-reduce:hidden" />
        <div className="relative flex items-center gap-2">
          {Icon && (
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/20 ring-1 ring-inset ring-white/35 backdrop-blur-sm">
              <Icon className="h-3.5 w-3.5" />
            </span>
          )}
          <p className="min-w-0 truncate text-[11px] font-bold uppercase tracking-wider text-white/90">{title}</p>
        </div>
        <p className="relative mt-3 whitespace-nowrap font-display font-extrabold leading-none tracking-tight tnum drop-shadow-[0_1px_1px_rgba(0,0,0,0.18)]" style={{ fontSize: valueFontSize(displayLength) }}>
          <AnimatedNumber value={value} format={format} />
        </p>
        <div className="relative mt-auto pt-3">
          {progress ? (
            <>
              <div className="mb-1 flex items-center justify-between text-[10.5px] font-semibold text-white/85">
                <span>{progress.label}</span><span className="tabular-nums">{pct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/25">
                <motion.div initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.8, ease: "easeOut" }} className="h-full rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.7)]" />
              </div>
            </>
          ) : hint ? (
            <span className="inline-flex max-w-full items-center truncate rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-semibold text-white ring-1 ring-inset ring-white/30">{hint}</span>
          ) : <span className="block h-[22px]" />}
        </div>
      </motion.div>
    );
  }
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      onClick={onCardClick}
      className={cn(
        "group relative flex h-full flex-col overflow-hidden border border-[#B3BFF6]/50 bg-card p-5 pl-[22px] shadow-[0_1px_3px_rgba(0,0,0,0.04),0_4px_12px_-4px_rgba(0,0,0,0.06)] transition-all duration-300 will-change-transform hover:-translate-y-1 hover:border-[#4361EE]/40 hover:shadow-[0_6px_20px_-6px_rgba(67,97,238,0.30),0_12px_32px_-10px_rgba(67,97,238,0.20)]",
        // Sharper (rounded-lg) for the Owner management console; softer
        // (rounded-2xl) default everywhere else. Never fully square — keeps the
        // RepairOX identity while reading more structured/professional.
        sharp ? "rounded-lg" : "rounded-2xl",
        onCardClick && "cursor-pointer"
      )}
      // Establish a size container so the value can scale to the card's OWN
      // width (cqw), keeping large currency fully visible whether the card is
      // ~180px (6-up) or ~340px (single column on mobile).
      style={{ containerType: "inline-size" }}
    >
      {/* Left accent rail — instantly distinguishes each metric at a glance. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-[3px] rounded-r-full opacity-80 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: `linear-gradient(to bottom, ${t.barFrom}, ${t.barTo})` }}
      />
      {/* Soft top wash — tone-tinted, fades to transparent. Keeps the card light. */}
      <div aria-hidden className={cn("pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b to-transparent", t.wash)} />

      <div className="relative flex items-center justify-between">
        <p className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-600">{title}</p>
        {delta && (
          <span className={cn("inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset shadow-sm", t.chip)}>
            {delta.up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {delta.value}
          </span>
        )}
      </div>

      {/* min-h-8 matches the icon box height so the value row is the same height
          on every card whether or not it has a leading icon — this keeps the
          hint pill and everything below it vertically aligned across all KPIs. */}
      <div className="relative mt-3 flex min-h-8 items-center gap-2.5">
        {Icon && (
          <span
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset"
            style={{ background: `${t.barFrom}14`, borderColor: `${t.barFrom}33`, color: t.barFrom }}
          >
            <Icon className="h-4 w-4" />
          </span>
        )}
        {/* Value auto-fits to the card's OWN width AND its content length so
            large currency (e.g. ₹92,90,500) never clips: the font size is a
            fluid clamp driven by container width (cqw), capped smaller for
            longer strings. min-w-0 lets it shrink inside the flex row; nowrap
            keeps it on one line. */}
        <p
          className="min-w-0 flex-1 font-display font-extrabold leading-none tracking-tight tnum text-foreground whitespace-nowrap"
          style={{ fontSize: valueFontSize(displayLength) }}
        >
          <AnimatedNumber value={value} format={format} />
        </p>
      </div>

      {hint && (
        <p className="relative mt-[11px] inline-flex items-center rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11px] font-medium text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/50">
          {hint}
        </p>
      )}

      {/* Progress indicator — gradient fill, tone-tinted track, glowing end-cap.
          `mt-auto` pins the whole progress block to the bottom of the card so it
          aligns across every KPI (matching the taller Tickets card), while the
          min top gap preserves the original spacing on the tallest card. */}
      {progress && (
        <div className={cn("relative mt-auto", barThickness === "2x" ? "pt-[6px]" : "pt-3")}>
          {progress.label && (
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-medium text-slate-500">{progress.label}</span>
              {progress.targetValue ? (
                <span className="text-[10px] font-bold tabular-nums text-slate-700">{progress.targetValue}</span>
              ) : (
                <span className="text-[10px] font-bold tabular-nums text-slate-700">{pct}%</span>
              )}
            </div>
          )}
          <div
            className={cn("relative w-full overflow-hidden rounded-full", barThickness === "2x" ? "h-3" : "h-2")}
            style={{ background: `${t.barFrom}1A` }}
          >
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.8, ease: "easeOut" }}
              className="relative h-full rounded-full"
              style={{ background: `linear-gradient(to right, ${t.barFrom}, ${t.barTo})` }}
            >
              {/* Soft glowing end-cap so the fill level is easy to read. */}
              {pct > 4 && (
                <span
                  aria-hidden
                  className="absolute right-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 translate-x-1/2 rounded-full bg-white shadow-[0_0_0_2px_rgba(255,255,255,0.6)]"
                  style={{ boxShadow: `0 0 6px 1px ${t.barTo}` }}
                />
              )}
            </motion.div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
