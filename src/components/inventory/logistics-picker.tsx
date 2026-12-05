"use client";
/* "How will the goods reach us?" — a dropdown of delivery methods (defaults + any the user adds) and the few
   fields the chosen method needs. Shared by the Direct Purchase and PO editors. */
import { useEffect, useMemo, useState } from "react";
import { Truck } from "lucide-react";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Label } from "@/components/ui/input";
import { InlineCombo } from "@/components/inventory/inline-combo";
import { LOGISTICS_MODES, logisticsFields, type Logistics } from "@/lib/logistics";
import { cn } from "@/lib/utils";

const KEY = "repairox-logistics-custom-modes";
function loadCustom(): string[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}

export function LogisticsPicker({ value, onChange, label = "How will the goods arrive?" }: { value: Logistics; onChange: (v: Logistics) => void; label?: string }) {
  const [custom, setCustom] = useState<string[]>([]);
  useEffect(() => setCustom(loadCustom()), []);
  const options = useMemo(() => {
    const base = LOGISTICS_MODES.map((m) => m.label);
    const extra = [...custom, ...(value.mode && !base.includes(value.mode) && !custom.includes(value.mode) ? [value.mode] : [])];
    return [...base, ...extra];
  }, [custom, value.mode]);
  const fields = logisticsFields(value.mode);
  function create(name: string) {
    const n = name.trim();
    if (!n) return;
    const next = options.some((o) => o.toLowerCase() === n.toLowerCase()) ? custom : [...custom, n];
    setCustom(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
    onChange({ ...value, mode: n });
  }
  return (
    <div className="space-y-3 border-t border-border/70 pt-4">
      <div className="flex items-center gap-1.5"><Truck className="h-3.5 w-3.5 text-[#4361EE]" /><Label>{label}</Label>
        <InfoHint>Pick who moves the goods, or add your own method from the list. Add a courier or LR number so the delivery can be traced. Optional.</InfoHint></div>
      <InlineCombo value={value.mode} onChange={(v) => onChange({ ...value, mode: v })} options={options} onCreate={create} placeholder="Select delivery method" createLabel="Add method" />
      {fields.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fields.map((f) => (
            <div key={f.key} className={cn("space-y-1.5", f.key === "note" && "sm:col-span-2")}>
              <Label>{f.label}</Label>
              <Input value={value[f.key]} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })} placeholder={f.placeholder} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
