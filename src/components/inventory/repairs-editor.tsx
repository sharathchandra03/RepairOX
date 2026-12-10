"use client";
/* Repairs edited inside Add Item. Two kinds of rows:
   • "With this part" — saved together with the part as repair services that list the
     part in attachedParts. Removing a saved one only unlinks it from the part.
   • "Separate repair" — a stand-alone repair not tied to any part (e.g. software
     flashing, diagnosis). It has its own Save button, so it can be created from here
     without saving the part.
   Labour cost is shown only to roles that may see cost. */
import { useState } from "react";
import { Check, Link2, Loader2, Plus, Save, Wrench, X } from "lucide-react";
import { Input, Select } from "@/components/ui/input";
import { newRepairDraft, type RepairDraft } from "@/components/inventory/inventory-item-form";
import { cn } from "@/lib/utils";

const TIME_OPTIONS = [
  { label: "Not set", value: "" }, { label: "15 min", value: "15" }, { label: "30 min", value: "30" },
  { label: "45 min", value: "45" }, { label: "1 hr", value: "60" }, { label: "1.5 hr", value: "90" },
  { label: "2 hr", value: "120" }, { label: "4 hr", value: "240" }, { label: "1 day", value: "1440" },
];
const WARRANTY_OPTIONS = [
  { label: "None", value: "" }, { label: "1 month", value: "1" }, { label: "3 months", value: "3" },
  { label: "6 months", value: "6" }, { label: "1 year", value: "12" },
];

export function RepairsEditor({
  value, onChange, partLabel, canSeeCost, canEditCost, disabled, onSaveSeparate,
}: {
  value: RepairDraft[];
  onChange: (next: RepairDraft[]) => void;
  /** What the part is (e.g. "Display"), used for the quick suggestions. */
  partLabel: string;
  canSeeCost: boolean;
  canEditCost: boolean;
  disabled?: boolean;
  /** Save one separate repair right away. */
  onSaveSeparate?: (r: RepairDraft) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  // Any edit marks the row unsaved again.
  const patch = (key: string, p: Partial<RepairDraft>) => onChange(value.map((r) => (r.key === key ? { ...r, ...p, saved: false } : r)));
  const add = (name = "", separate = false) => onChange([...value, newRepairDraft(name, separate)]);
  const remove = (key: string) => onChange(value.filter((r) => r.key !== key));
  const part = partLabel.trim();
  const taken = new Set(value.map((r) => r.name.trim().toLowerCase()));
  const suggestions = (part ? [`${part} replacement`, `${part} fitting`, `${part} repair`] : ["Replacement", "Fitting", "Repair"])
    .filter((n) => !taken.has(n.toLowerCase()));
  const linked = value.filter((r) => !r.separate);
  const separate = value.filter((r) => r.separate);
  const money = <span className="text-[13px]">₹</span>;

  const table = (rows: RepairDraft[], isSeparate: boolean) => {
    const action = isSeparate ? "104px" : "32px";
    const cols = canSeeCost ? `minmax(0,1fr) 112px 112px 112px 112px ${action}` : `minmax(0,1fr) 120px 120px 120px ${action}`;
    return (
      <div className="overflow-hidden rounded-xl border border-border">
        <div className="hidden gap-2 bg-[#EEF1FD] px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE] sm:grid" style={{ gridTemplateColumns: cols }}>
          <span>Repair</span><span>Charge</span>{canSeeCost && <span>Labour cost</span>}<span>Time</span><span>Warranty</span><span />
        </div>
        <div className="divide-y divide-border">
          {rows.map((r) => (
            <div key={r.key} className="grid grid-cols-2 items-center gap-2 px-3 py-3 sm:grid-cols-[var(--cols)]" style={{ ["--cols" as string]: cols }}>
              <div className="col-span-2 sm:col-span-1">
                <Input value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} placeholder={isSeparate ? "e.g. Software flashing" : part ? `e.g. ${part} replacement` : "e.g. Screen replacement"} disabled={disabled} aria-label="Repair name" />
              </div>
              <Input type="number" inputMode="decimal" value={r.charge} onChange={(e) => patch(r.key, { charge: e.target.value })} placeholder="0" disabled={disabled} accent="blue" iconLeft={money} aria-label="Repair charge" />
              {canSeeCost && (
                <Input type="number" inputMode="decimal" value={r.labourCost} onChange={(e) => patch(r.key, { labourCost: e.target.value })} placeholder="Not set" disabled={disabled || !canEditCost} accent="emerald" iconLeft={money} aria-label="Labour cost" />
              )}
              <Select value={r.minutes} onChange={(e) => patch(r.key, { minutes: e.target.value })} options={TIME_OPTIONS} disabled={disabled} className="h-[34px] px-3 text-[13px]" />
              <Select value={r.warranty} onChange={(e) => patch(r.key, { warranty: e.target.value })} options={WARRANTY_OPTIONS} disabled={disabled} className="h-[34px] px-3 text-[13px]" />
              <div className="flex items-center justify-end gap-1">
                {isSeparate && onSaveSeparate && (
                  r.saved ? (
                    <span className="inline-flex h-8 items-center gap-1 rounded-full bg-emerald-50 px-2.5 text-[12px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200"><Check className="h-3.5 w-3.5" /> Saved</span>
                  ) : (
                    <button
                      type="button"
                      disabled={disabled || busy === r.key || !r.name.trim()}
                      onClick={async () => { setBusy(r.key); try { await onSaveSeparate(r); } finally { setBusy(null); } }}
                      title={r.name.trim() ? "Save this repair now" : "Give the repair a name first"}
                      className="inline-flex h-8 items-center gap-1 rounded-full bg-[#4361EE] px-2.5 text-[12px] font-semibold text-white hover:bg-[#3450D8] disabled:opacity-50"
                    >
                      {busy === r.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
                    </button>
                  )
                )}
                <button type="button" disabled={disabled} onClick={() => remove(r.key)} aria-label="Remove repair" title={isSeparate ? (r.serviceId ? "Hide from this list (the saved repair stays in Item Master)" : "Remove repair") : r.serviceId ? "Unlink this repair from the part" : "Remove repair"} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const groupHead = (icon: React.ReactNode, title: string, note: string, tone: "blue" | "violet") => (
    <div className="flex items-center gap-2">
      <span className={cn("grid h-6 w-6 place-items-center rounded-md", tone === "blue" ? "bg-[#EEF1FD] text-[#4361EE]" : "bg-violet-50 text-violet-600")}>{icon}</span>
      <p className="text-[12.5px] font-bold text-foreground">{title}</p>
      <p className="text-[11.5px] text-muted-foreground">· {note}</p>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {value.length === 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-[#B3BFF6]/80 bg-[#F5F7FF] px-4 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60"><Wrench className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-foreground">No repairs added</p>
            <p className="text-[12px] text-muted-foreground">Add a repair you do with this part, or a separate repair that needs no part.</p>
          </div>
        </div>
      )}
      {linked.length > 0 && (
        <div className="space-y-2">
          {groupHead(<Link2 className="h-3.5 w-3.5" />, "With this part", "saved together with the part", "blue")}
          {table(linked, false)}
        </div>
      )}
      {separate.length > 0 && (
        <div className="space-y-2">
          {groupHead(<Wrench className="h-3.5 w-3.5" />, "Separate repairs", "not tied to any part; press Save on each", "violet")}
          {table(separate, true)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={disabled} onClick={() => add()} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#4361EE] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#3450D8] disabled:opacity-60">
          <Plus className="h-3.5 w-3.5" /> Add repair for this part
        </button>
        {suggestions.map((n) => (
          <button key={n} type="button" disabled={disabled} onClick={() => add(n)} className="inline-flex h-8 items-center gap-1 rounded-full bg-[#EEF1FD] px-3 text-[12px] font-semibold text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60 hover:bg-[#E3E9FC] disabled:opacity-60">
            <Plus className="h-3 w-3" /> {n}
          </button>
        ))}
        <span className="mx-1 hidden h-5 w-px bg-border sm:block" />
        <button type="button" disabled={disabled} onClick={() => add("", true)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-violet-50 px-3.5 text-[12.5px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-200 hover:bg-violet-100 disabled:opacity-60">
          <Plus className="h-3.5 w-3.5" /> Separate repair
        </button>
      </div>
    </div>
  );
}
