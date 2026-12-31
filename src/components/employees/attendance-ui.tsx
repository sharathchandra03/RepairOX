"use client";
/* Small shared pieces of the attendance screens: the status chip, the "today" line, the month grid cell. */
import { STATUS_CODE, STATUS_LABEL, STATUS_TONE, type DayResult } from "@/lib/attendance";
import { formatClock } from "@/lib/time-format";
import { formatHm } from "@/lib/work-session";
import { cn } from "@/lib/utils";

export const TONE_CLASS: Record<"green" | "amber" | "red" | "blue" | "violet" | "gray", string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200", amber: "bg-amber-50 text-amber-700 ring-amber-200", red: "bg-rose-50 text-rose-700 ring-rose-200",
  blue: "bg-sky-50 text-sky-700 ring-sky-200", violet: "bg-violet-50 text-violet-700 ring-violet-200", gray: "bg-zinc-100 text-zinc-600 ring-zinc-200",
};
/** What to show for a day: a label, a smaller second line and a tone. */
export function dayText(r: DayResult, tz: string): { label: string; sub: string; tone: keyof typeof TONE_CLASS } {
  const time = (ms: number | null) => (ms == null ? "" : formatClock(ms, { timeZone: tz }));
  if (r.live) return { label: "Working", sub: r.firstInMs ? `since ${time(r.firstInMs)}${r.late ? ` · late ${r.lateMin}m` : ""}` : "", tone: "green" };
  const base = { label: STATUS_LABEL[r.kind], tone: STATUS_TONE[r.kind] };
  if (r.kind === "present" || r.kind === "half_day" || r.kind === "short") {
    const span = r.firstInMs && r.lastOutMs ? `${time(r.firstInMs)} – ${time(r.lastOutMs)}` : "";
    return { ...base, sub: [formatHm(r.netMs), r.late ? `late ${r.lateMin}m` : ""].filter(Boolean).join(" · ") || span };
  }
  if (r.kind === "holiday") return { ...base, sub: r.holidayName };
  if (r.kind === "leave" || r.kind === "absent") return { ...base, sub: r.note };
  return { ...base, sub: "" };
}
export function StatusChip({ r, tz, compact }: { r: DayResult; tz: string; compact?: boolean }) {
  const t = dayText(r, tz);
  return (
    <span className="inline-flex min-w-0 flex-col items-center gap-0.5">
      <span className={cn("inline-flex h-6 max-w-full items-center whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-semibold ring-1 ring-inset", TONE_CLASS[t.tone])}>{r.live && <span className="mr-1.5 h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />}{t.label}</span>
      {!compact && t.sub && <span className="max-w-full truncate text-[11px] text-muted-foreground" title={t.sub}>{t.sub}</span>}
    </span>
  );
}
/** One day in the month grid: the code (P, A, H, L …), a dot when late, and a ring on a manual mark. */
export function GridCell({ r, onClick, selected, title }: { r: DayResult; onClick?: () => void; selected?: boolean; title?: string }) {
  const code = r.live ? "●" : STATUS_CODE[r.kind];
  const tone = TONE_CLASS[STATUS_TONE[r.kind]];
  const empty = r.kind === "upcoming" || r.kind === "not_joined";
  return (
    <button type="button" onClick={onClick} title={title} disabled={!onClick}
      className={cn("relative grid h-8 w-full min-w-[30px] place-items-center rounded-md text-[11px] font-bold ring-1 ring-inset transition", empty ? "bg-transparent text-muted-foreground/40 ring-transparent" : tone,
        onClick && "cursor-pointer hover:brightness-95", selected && "outline outline-2 outline-offset-1 outline-[#4361EE]")}>
      {code}
      {r.late && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" aria-label="Late" />}
      {r.source === "manual" && <span className="absolute bottom-0.5 left-0.5 h-1 w-1 rounded-full bg-[#4361EE]" aria-label="Marked by hand" />}
    </button>
  );
}

/** Calm cell for the month sheet: small, soft fills, so a wall of days stays readable (absent is a quiet rose, week off almost invisible). */
const SHEET_CLASS: Record<DayResult["kind"], string> = {
  present: "bg-emerald-100 text-emerald-700", half_day: "bg-amber-100 text-amber-700", absent: "bg-rose-50 text-rose-500", leave: "bg-sky-100 text-sky-700",
  holiday: "bg-violet-100 text-violet-700", week_off: "bg-zinc-100 text-zinc-400", short: "bg-rose-100 text-rose-600", not_marked: "bg-white text-amber-500 ring-1 ring-inset ring-amber-300",
  today_pending: "text-muted-foreground", upcoming: "", not_joined: "",
};
export function SheetCell({ r, onClick, title }: { r: DayResult; onClick?: () => void; title?: string }) {
  const code = r.live ? "●" : r.kind === "week_off" ? "–" : r.kind === "absent" ? "A" : STATUS_CODE[r.kind];
  return (
    <button type="button" onClick={onClick} title={title} disabled={!onClick}
      className={cn("relative mx-auto grid h-6 w-6 place-items-center rounded-md text-[10.5px] font-bold transition", SHEET_CLASS[r.kind], r.live && "animate-pulse text-emerald-600", onClick && "cursor-pointer hover:scale-110 hover:shadow-sm")}>
      {code}
      {r.late && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-amber-500 ring-1 ring-white" aria-label="Late" />}
      {r.source === "manual" && <span className="absolute -bottom-0.5 left-1/2 h-0.5 w-2.5 -translate-x-1/2 rounded-full bg-[#4361EE]" aria-label="Marked by hand" />}
    </button>
  );
}
