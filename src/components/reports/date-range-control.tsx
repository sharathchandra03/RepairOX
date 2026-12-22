"use client";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Reports V2 · Top-right date range control
   ──────────────────────────────────────────────────────────────────────────
   Presentation-only relocation of the date preset selector to the header
   (top-right), the way Looker Studio / Stripe Analytics anchor their range
   picker. Reuses the exact same DATE_PRESETS + ReportFilters contract as the
   original filter bar — no new date logic is introduced here.
   ────────────────────────────────────────────────────────────────────────── */

import { useState } from "react";
import { CalendarDays, ChevronDown, Check } from "lucide-react";
import { DateRangePicker as CalendarRangePicker, type DateRange as CalendarRange } from "@/components/dashboard/date-range-picker";
import { Dropdown, MenuLabel } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";
import { DATE_PRESETS } from "@/lib/reports/date-ranges";
import type { ReportFilters, DatePresetId } from "@/lib/reports/types";

function parseYMD(v?: string): Date | null {
  if (!v) return null;
  const [y, m, d] = v.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  date.setHours(0, 0, 0, 0);
  return date;
}
function toYMD(d: Date | null): string {
  if (!d) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function DateRangeControl({
  filters,
  rangeLabel,
  onChange,
}: {
  filters: ReportFilters;
  rangeLabel: string;
  onChange: (next: ReportFilters) => void;
}) {
  const current = DATE_PRESETS.find((p) => p.id === filters.preset);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const isCustom = filters.preset === "custom";
  // Custom already shows its dates, so the preset name and separator are dropped
  // (they made the pill wrap onto two lines). Other presets keep "Name · range".
  const showName = !isCustom && current?.label !== rangeLabel;
  return (
    <>
    <Dropdown
      align="right"
      width="w-72"
      trigger={({ toggle, open }) => (
        <button
          onClick={toggle}
          className={cn(
            "inline-flex items-center gap-2 whitespace-nowrap rounded-xl border bg-card px-3.5 py-2 text-[13px] font-medium shadow-card transition-all",
            open ? "border-[#4361EE] ring-2 ring-[#4361EE]/15" : "border-border hover:border-[#4361EE]/40"
          )}
        >
          <CalendarDays className="h-4 w-4 text-[#4361EE]" />
          {showName && (
            <>
              <span className="hidden sm:inline">{current?.label ?? "Select range"}</span>
              <span className="text-muted-foreground">·</span>
            </>
          )}
          <span className={cn("tabular-nums", isCustom ? "text-foreground" : "text-muted-foreground")}>{rangeLabel}</span>
          <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
      )}
    >
      {(close) => (
        <div>
          <MenuLabel>Date Range</MenuLabel>
          <div className="space-y-0.5">
            {DATE_PRESETS.filter((p) => p.id !== "custom").map((p) => {
              const active = filters.preset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => { onChange({ ...filters, preset: p.id as DatePresetId }); close(); }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors",
                    active ? "bg-[#EEF1FD] text-[#3347D6]" : "text-foreground hover:bg-muted"
                  )}
                >
                  {p.label}
                  {active && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                </button>
              );
            })}
          </div>

          <div className="mt-1 border-t border-border pt-2">
            <button
              onClick={() => { close(); setCalendarOpen(true); }}
              className={cn(
                "flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors",
                filters.preset === "custom" ? "bg-[#EEF1FD] text-[#3347D6]" : "text-foreground hover:bg-muted"
              )}
            >
              Custom Range
              {filters.preset === "custom" && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
            </button>
          </div>
        </div>
      )}
    </Dropdown>
    <CalendarRangePicker
      open={calendarOpen}
      onClose={() => setCalendarOpen(false)}
      initialRange={{ start: parseYMD(filters.customFrom), end: parseYMD(filters.customTo) }}
      onApply={(r: CalendarRange) => onChange({ ...filters, preset: "custom", customFrom: toYMD(r.start), customTo: toYMD(r.end) })}
    />
    </>
  );
}
