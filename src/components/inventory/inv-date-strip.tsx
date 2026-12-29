"use client";
/* The standard date strip (All · Today · Yesterday · This Month · Last Month · This Year · Custom)
   for Inventory list pages. `useInvDateFilter()` holds the state; render `strip` beside the other
   filters and `picker` once (it opens the shared calendar when Custom is chosen); `matches(iso)`
   is the row predicate (shared engine: lib/date-filter.ts). */
import { useCallback, useState } from "react";
import { SegmentedTabs } from "@/components/ui/tabs";
import { ScrollHint } from "@/components/common/scroll-hint";
import { DateRangePicker } from "@/components/filters/date-range-picker";
import { STANDARD_DATE_STRIP, isInListDateRange, type ListDatePreset } from "@/lib/date-filter";

export function useInvDateFilter(initial: ListDatePreset = "all") {
  const [preset, setPreset] = useState<ListDatePreset>(initial);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const matches = useCallback((iso: string) => isInListDateRange(iso, preset, from, to), [preset, from, to]);
  const strip = (
    <ScrollHint framed className="min-w-0 flex-initial">
      <SegmentedTabs size="sm" value={preset} onChange={(v) => setPreset(v as ListDatePreset)} options={STANDARD_DATE_STRIP} className="border-0 bg-transparent p-0" />
    </ScrollHint>
  );
  const picker = (
    <DateRangePicker
      open={preset === "custom"}
      from={from}
      to={to}
      onFromChange={(v) => { setFrom(v); setPreset("custom"); }}
      onToChange={(v) => { setTo(v); setPreset("custom"); }}
    />
  );
  /** Jump to a custom range (used by deep links such as ?from=&to=). */
  const setRange = useCallback((f: string, t: string) => { setFrom(f); setTo(t); setPreset("custom"); }, []);
  return { preset, from, to, matches, strip, picker, setRange, key: `${preset}|${from}|${to}` };
}
