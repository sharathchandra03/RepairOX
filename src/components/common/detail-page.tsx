"use client";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Detail / View page shared primitives (the "premium" view system).

   ONE source of truth for the look of every single-record VIEW page (View Lead,
   View Ticket, View Invoice, and every future "View <entity>"). It encodes the
   view-detail-pages standard so the three pages stay uniform instead of each
   hand-rolling its own section/field markup:

     • <DetailSection> — the section card: a visible outer border + soft 3D
       shadow, a left colour-ACCENT strip + tinted icon chip (semantic per
       section), a divided header with an optional action (e.g. a
       <SectionEditButton>), scroll-reveal entrance (<Reveal>), and a hover lift.
     • <DetailField>  — a label/value pair. Default = its own thin-bordered box
       (reads as a distinct cell). `flat` = a lighter row (no box) for DENSE
       sections with many fields, where a box-per-field looks cluttered.
     • <SummaryCard>  — a header KPI card (bordered + subtle shadow).
     • <SectionEditButton> — the canonical blue "Edit" header affordance that
       opens a QuickEditDrawer (lightweight section edit; full edit stays in the
       wizard / header Edit action).
     • <DetailHero>   — the premium page HEADER shell: the blue-tinted gradient
       surface + soft brand glow + strong 3D shadow (the View Lead hero). Wrap
       the page's identity + pills + actions + summary KPI row in it.
     • ACCENT        — the restrained semantic palette (strip + chip only; never
       floods the card body).

   Motion respects prefers-reduced-motion (via <Reveal>). Colour is carried ONLY
   by the accent strip + icon chip + status pills — the card surface stays
   white/neutral so the page reads professional.
   ────────────────────────────────────────────────────────────────────────── */

import type { ReactNode } from "react";
import { Pencil, type LucideIcon } from "lucide-react";
import { Reveal } from "@/components/common/reveal";
import { cn } from "@/lib/utils";

/* ─── Section colour-accent system ──────────────────────────────────────────
   Each major section gets a left accent strip + a tinted icon chip in a
   semantic colour so it has its own identity. Colour lives ONLY on the accent
   strip + chip — never flooded across the card body. */
export type Accent =
  | "blue" | "green" | "indigo" | "violet" | "amber" | "emerald"
  | "sky" | "rose" | "teal" | "neutral";

/* Optional "colourful" surface (opt-in via `tinted`): a soft wash of the accent colour
   over the card plus a solid gradient icon tile. Used by the Platform console. */
export const ACCENT_TINT: Record<Accent, { card: string; border: string; tile: string; title: string }> = {
  blue:    { card: "from-[#EEF1FD] via-white to-white",  border: "border-[#B3BFF6]",  tile: "from-[#2B3FA8] to-[#4361EE]", title: "text-[#2B3FA8]" },
  green:   { card: "from-green-50 via-white to-white",   border: "border-green-200",   tile: "from-green-600 to-green-400",   title: "text-green-700" },
  indigo:  { card: "from-indigo-50 via-white to-white",  border: "border-indigo-200",  tile: "from-indigo-600 to-indigo-400", title: "text-indigo-700" },
  violet:  { card: "from-violet-50 via-white to-white",  border: "border-violet-200",  tile: "from-violet-600 to-violet-400", title: "text-violet-700" },
  amber:   { card: "from-amber-50 via-white to-white",   border: "border-amber-200",   tile: "from-amber-500 to-orange-400",  title: "text-amber-700" },
  emerald: { card: "from-emerald-50 via-white to-white", border: "border-emerald-200", tile: "from-emerald-600 to-emerald-400", title: "text-emerald-700" },
  sky:     { card: "from-sky-50 via-white to-white",     border: "border-sky-200",     tile: "from-sky-600 to-sky-400",       title: "text-sky-700" },
  rose:    { card: "from-rose-50 via-white to-white",    border: "border-rose-200",    tile: "from-rose-600 to-rose-400",     title: "text-rose-700" },
  teal:    { card: "from-teal-50 via-white to-white",    border: "border-teal-200",    tile: "from-teal-600 to-teal-400",     title: "text-teal-700" },
  neutral: { card: "from-zinc-50 via-white to-white",    border: "border-zinc-200",    tile: "from-zinc-500 to-zinc-400",     title: "text-zinc-700" },
};
export const ACCENT: Record<Accent, { bar: string; chip: string }> = {
  blue:    { bar: "bg-[#4361EE]",   chip: "bg-[#EEF1FD] text-[#4361EE]" },
  green:   { bar: "bg-green-500",   chip: "bg-green-50 text-green-600" },
  indigo:  { bar: "bg-indigo-500",  chip: "bg-indigo-50 text-indigo-600" },
  violet:  { bar: "bg-violet-500",  chip: "bg-violet-50 text-violet-600" },
  amber:   { bar: "bg-amber-500",   chip: "bg-amber-50 text-amber-600" },
  emerald: { bar: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-600" },
  sky:     { bar: "bg-sky-500",     chip: "bg-sky-50 text-sky-600" },
  rose:    { bar: "bg-rose-500",    chip: "bg-rose-50 text-rose-600" },
  teal:    { bar: "bg-teal-500",    chip: "bg-teal-50 text-teal-600" },
  neutral: { bar: "bg-zinc-300",    chip: "bg-zinc-100 text-zinc-500" },
};

/* The section card. `delay` staggers the reveal; `id` enables deep-link
   anchors (scroll-mt-28 clears the sticky topbar). */
export function DetailSection({
  icon: Icon, title, action, children, id, accent = "blue", delay = 0, className, fill = false, tinted = false,
}: {
  /** Colourful variant: accent wash, coloured border, gradient icon tile. */
  tinted?: boolean;
  icon: LucideIcon;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  id?: string;
  accent?: Accent;
  delay?: number;
  className?: string;
  /** When true the section fills its parent's height (h-full) and lays its body
   *  out as a flex column — use it inside an equal-height grid row so two
   *  sections match length and the body can flex/scroll internally. */
  fill?: boolean;
}) {
  const a = ACCENT[accent];
  const t = ACCENT_TINT[accent];
  return (
    <Reveal delay={delay} className={cn(fill && "h-full")}>
      <section
        id={id}
        className={cn(
          "group relative scroll-mt-28 overflow-hidden rounded-2xl border-[1.5px] border-border bg-card p-5 sm:p-6",
          // Soft 3D shadow + a lift on hover (the premium feel).
          "shadow-[0_1px_2px_rgba(20,30,80,0.04),0_10px_30px_-18px_rgba(20,30,80,0.22)]",
          "transition-shadow hover:shadow-[0_2px_4px_rgba(20,30,80,0.05),0_18px_44px_-22px_rgba(20,30,80,0.3)]",
          tinted && cn("bg-gradient-to-br", t.card, t.border),
          fill && "flex h-full flex-col",
          className,
        )}
      >
        {/* Left accent strip — the section's colour identity. */}
        <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", a.bar)} />
        <div className={cn("flex items-center justify-between gap-2.5 border-b border-border/70 pb-4", fill ? "mb-4" : "mb-5")}>
          <div className="flex items-center gap-2.5">
            <span className={cn("grid h-8 w-8 place-items-center rounded-lg", tinted ? cn("bg-gradient-to-br text-white shadow-sm", t.tile) : a.chip)}><Icon className="h-4 w-4" /></span>
            <h2 className={cn("text-sm font-bold uppercase tracking-wider", tinted ? t.title : "text-foreground")}>{title}</h2>
          </div>
          {action}
        </div>
        {fill ? <div className="flex min-h-0 flex-1 flex-col">{children}</div> : children}
      </section>
    </Reveal>
  );
}

/* The canonical blue "Edit" header affordance. Opens a QuickEditDrawer in the
   consuming page; the FULL create/edit still routes to the wizard. */
export function SectionEditButton({ onClick, label = "Edit" }: { onClick: () => void; label?: string }) {
  return (
    <button onClick={onClick} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] transition hover:underline">
      <Pencil className="h-3 w-3" /> {label}
    </button>
  );
}

/* A label/value pair.
   • default → its own thin-bordered cell (distinct boxes — great for sparse
     sections like Customer / Device).
   • flat    → a lighter row with only a bottom hairline (great for DENSE
     sections with many fields, e.g. Lead Information / Billing, where a box
     per field looks cluttered).
   `0` / `₹0` are VALID data and are never dimmed. */
export function DetailField({
  label, value, highlight, flat,
}: {
  label: string;
  value: ReactNode;
  highlight?: boolean;
  flat?: boolean;
}) {
  const empty = value === "" || value == null || value === "—";
  return (
    <div className={cn(flat ? "border-b border-border/60 pb-2.5" : "rounded-xl border border-border bg-card/60 px-3.5 py-2.5")}>
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className={cn("mt-0.5 text-sm font-medium", highlight ? "font-bold text-foreground" : "text-foreground", empty && "text-zinc-300")}>
        {empty ? "—" : value}
      </p>
    </div>
  );
}

/* A compact header KPI card: thin black border, white-to-tint surface, small blue
   accent tick beside the label, soft lift on hover. One look for every view/form hero. */
export function SummaryCard({ label, value, tone, accent }: { label: string; value: ReactNode; tone?: string; accent?: Accent }) {
  const t = accent ? ACCENT_TINT[accent] : null;
  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-xl border p-3 shadow-[0_1px_2px_rgba(20,30,80,0.05),0_8px_18px_-14px_rgba(67,97,238,0.5)] transition duration-200 hover:-translate-y-px hover:shadow-[0_1px_2px_rgba(20,30,80,0.06),0_12px_22px_-14px_rgba(67,97,238,0.6)]",
        t ? cn("bg-gradient-to-br", t.card, t.border) : "border-zinc-800 bg-white/55 backdrop-blur-[1px] hover:border-black",
      )}
    >
      <p className={cn("flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider", t ? t.title : "text-[#5B6BB5]")}>
        <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", t ? cn("bg-gradient-to-br", t.tile) : "bg-[#4361EE]/70")} />
        {label}
      </p>
      <p className={cn("mt-1 text-sm font-bold tabular-nums text-foreground", tone)}>{value}</p>
    </div>
  );
}
/* Starfield for DetailHero: deterministic (seeded) so server and client render the same dots.
   Dots are scattered over a 2000 x 400 tile that loops vertically (see .rox-stars in globals.css). */
function starShadows(n: number, seed: number, rgb: string, alpha: number) {
  let t = seed;
  const rnd = () => { t = (t + 0x6d2b79f5) | 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  return Array.from({ length: n }, () => `${Math.floor(rnd() * 2000)}px ${Math.floor(rnd() * 400)}px rgba(${rgb},${alpha})`).join(",");
}
const STARS_SMALL = starShadows(160, 11, "67,97,238", 0.4);
const STARS_MEDIUM = starShadows(50, 23, "91,115,240", 0.32);
const STARS_BIG = starShadows(24, 37, "124,92,240", 0.26);

/* The starfield layer. Drop it as the FIRST child of any `relative overflow-hidden` hero/header surface and
   keep the real content in a `relative z-10` wrapper. DetailHero already includes it. */
export function HeroStars() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <div className="rox-stars h-[2px] w-[2px]" style={{ ["--stars" as string]: STARS_SMALL, ["--star-dur" as string]: "10s" }} />
      <div className="rox-stars h-[3px] w-[3px]" style={{ ["--stars" as string]: STARS_MEDIUM, ["--star-dur" as string]: "20s" }} />
      <div className="rox-stars h-[4px] w-[4px]" style={{ ["--stars" as string]: STARS_BIG, ["--star-dur" as string]: "30s" }} />
    </div>
  );
}

/* The premium page HEADER shell — the View Lead hero, now shared so every view
   page (Lead / Ticket / Invoice / future) gets the SAME anchor:
     • a blue-tinted gradient surface (from-white via-#F3F6FF to-#E8EDFF),
     • a soft brand glow in the top-right corner,
     • a strong 3D shadow + a hairline brand border.
   Children (identity + pills + actions + the summary KPI row) are rendered in a
   `relative` wrapper so they layer above the glow. Wrapped in <Reveal> so the
   hero fades/lifts in on load (reduced-motion safe). Compose the inner layout
   however the entity needs — this only owns the premium shell. */
export function DetailHero({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Reveal>
      <div className={cn("relative overflow-hidden rounded-2xl border border-[#B3BFF6]/70 bg-gradient-to-br from-white via-[#F3F6FF] to-[#E8EDFF] p-5 shadow-[0_18px_50px_-30px_rgba(67,97,238,0.5)] sm:p-6", className)}>
        <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#4361EE]/10 blur-3xl" />
        <HeroStars />
        <div className="relative z-10">{children}</div>
      </div>
    </Reveal>
  );
}
