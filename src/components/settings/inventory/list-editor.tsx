"use client";
/* One editable list of names (item types, units, qualities, colours, loss / damage reasons).
   Add with Enter or the Add button, remove with the x. Duplicates are ignored (case-insensitive). */
import { useState } from "react";
import { AlertCircle, Plus, RotateCcw, X } from "lucide-react";
import { INVENTORY_LIST_META, addToList, type InventoryListKey } from "@/lib/inventory-config";
import { cn } from "@/lib/utils";

const looksPlural = (s: string) => /[a-z]s$/i.test(s.trim()) && !/(ss|us|is|glass)$/i.test(s.trim());

export function InventoryListEditor({
  listKey, items, onChange, defaults, icon: Icon, tone,
}: {
  listKey: InventoryListKey;
  items: string[];
  onChange: (next: string[]) => void;
  defaults: string[];
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
}) {
  const meta = INVENTORY_LIST_META[listKey];
  const [draft, setDraft] = useState("");
  const dup = !!draft.trim() && items.some((o) => o.toLowerCase() === draft.trim().toLowerCase());
  const add = () => {
    if (!draft.trim() || dup) return;
    onChange(addToList(items, draft));
    setDraft("");
  };
  const changed = items.length !== defaults.length || items.some((v, i) => v !== defaults[i]);
  return (
    <section className="flex flex-col rounded-2xl border border-border bg-card p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
      <div className="flex items-start gap-3">
        <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", tone)}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-bold">{meta.title}</h3>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">{items.length}</span>
          </div>
          <p className="mt-0.5 text-[12px] text-muted-foreground">{meta.hint}</p>
        </div>
        {changed && (
          <button type="button" onClick={() => onChange(defaults)} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground" title="Restore the standard list">
            <RotateCcw className="h-3 w-3" /> Reset
          </button>
        )}
      </div>
      <div className="mt-4 flex max-h-[168px] min-h-[44px] flex-wrap content-start gap-2 overflow-y-auto rounded-xl bg-muted/30 p-3">
        {items.length === 0 && <p className="text-[12.5px] text-muted-foreground">Nothing here yet. Add the first {meta.singular} below.</p>}
        {items.map((v) => (
          <span key={v} className="group inline-flex items-center gap-1 rounded-full border border-border bg-card py-1 pl-3 pr-1.5 text-[12.5px] font-medium">
            {v}
            <button type="button" onClick={() => onChange(items.filter((x) => x !== v))} className="grid h-5 w-5 place-items-center rounded-full text-muted-foreground transition hover:bg-rose-100 hover:text-rose-600" aria-label={`Remove ${v}`} title={`Remove ${v}`}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input
          data-required="true"
          data-filled={String(draft.trim() !== "")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder={`Add a ${meta.singular}, e.g. ${meta.example}`}
          className="h-[34px] min-w-0 flex-1 rounded-xl border border-input bg-card px-3 text-[13px] focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
        />
        <button type="button" onClick={add} disabled={!draft.trim() || dup} className="inline-flex h-[34px] items-center gap-1.5 rounded-xl bg-[#4361EE] px-3.5 text-[13px] font-semibold text-white transition hover:bg-[#3550d8] disabled:opacity-50">
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </div>
      {dup && <p className="mt-1.5 flex items-center gap-1 text-[11.5px] text-rose-600"><AlertCircle className="h-3 w-3" /> Already in the list.</p>}
      {!dup && listKey === "categories" && looksPlural(draft) && <p className="mt-1.5 flex items-center gap-1 text-[11.5px] text-amber-700"><AlertCircle className="h-3 w-3" /> Use the singular name, for example {meta.example}.</p>}
    </section>
  );
}
