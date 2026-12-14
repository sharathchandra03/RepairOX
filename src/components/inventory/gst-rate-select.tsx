"use client";
/* The one GST % pill for every purchasing / inventory form: the standard slabs from a dropdown,
   plus a "Custom rate" footer that swaps the pill for a small number box so any rate can be typed. */
import { useState } from "react";
import { Check, X } from "lucide-react";
import { Select } from "@/components/ui/input";
import { GST_RATES } from "@/lib/purchase-order";
import { cn } from "@/lib/utils";

export function GstRateSelect({ value, onChange, className, disabled }: {
  value: number;
  onChange: (rate: number) => void;
  className?: string;
  disabled?: boolean;
}) {
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState("");

  function commit() {
    const n = Number(text);
    if (text.trim() !== "" && Number.isFinite(n)) onChange(Math.min(100, Math.max(0, Math.round(n * 100) / 100)));
    setCustom(false);
  }

  if (custom) {
    return (
      <div className={cn("flex h-[34px] items-center rounded-full border border-[#4361EE] bg-card pl-3 pr-1 ring-2 ring-[#4361EE]/15", className)}>
        <input
          autoFocus inputMode="decimal" value={text} placeholder="e.g. 3"
          onChange={(e) => setText(e.target.value.replace(/[^0-9.]/g, ""))}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape") setCustom(false); }}
          className="min-w-0 flex-1 border-0 bg-transparent p-0 text-center text-[13px] tabular-nums outline-none focus:ring-0"
        />
        <span className="px-1 text-[12px] text-muted-foreground">%</span>
        <button type="button" onClick={commit} aria-label="Use this rate" className="grid h-6 w-6 place-items-center rounded-full bg-[#4361EE] text-white hover:bg-[#3450D8]"><Check className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={() => setCustom(false)} aria-label="Cancel" className="grid h-6 w-6 place-items-center text-muted-foreground hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>
      </div>
    );
  }
  return (
    <Select
      className={cn("h-[34px]", className)} disabled={disabled} value={String(value)}
      onChange={(e) => onChange(Number(e.target.value))}
      options={[...new Set([...GST_RATES, value])].sort((a, b) => a - b).map((r) => ({ label: `${r}%`, value: String(r) }))}
      onAddNew={() => { setText(""); setCustom(true); }} addLabel="Custom rate"
    />
  );
}
