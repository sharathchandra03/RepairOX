"use client";
/* The extra sections of the item form: price rules (promotion, minimum price,
   customer-group prices, commission), photos and variants. They only edit form
   values; the rules themselves are applied by lib/inventory-pricing.ts on bills. */
import { useMemo, useRef, useState } from "react";
import { CalendarDays, ImagePlus, Layers, Percent, Users, X } from "lucide-react";
import { Input, Label } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { DateRangePicker } from "@/components/dashboard/date-range-picker";
import { ChoiceChips, SwitchTile } from "@/components/inventory/choice-chips";
import { InlineCombo } from "@/components/inventory/inline-combo";
import { deleteInventoryImages, uploadInventoryImage } from "@/lib/inventory-images";
import { toast } from "@/components/ui/toaster";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export type PriceRuleValues = {
  promoPrice: string; promoStart: string; promoEnd: string; minPrice: string;
  commissionType: "none" | "percent" | "fixed"; commissionValue: string;
  groupPrices: Record<string, string>;
  images: string[];
  variantsOn: boolean; variantGroup: string; variantLabel: string; grade: string;
};

const toDate = (s: string) => { if (!s) return null; const [y, m, d] = s.split("-").map(Number); return y && m && d ? new Date(y, m - 1, d) : null; };
const toYmd = (d: Date | null) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "");
const show = (s: string) => { const d = toDate(s); return d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : ""; };
const money = <span className="text-[13px]">₹</span>;

function F({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex items-center gap-1"><Label className="leading-tight">{label}</Label>{hint && <InfoHint content={hint} label={`About ${label}`} />}</div>
      {children}
    </div>
  );
}

/** Promotion, minimum price, commission and group prices. Sits under the price strip. */
export function PriceRules({
  values, set, standard, canEdit, canSeeCommission, noun,
}: {
  values: PriceRuleValues;
  set: (p: Partial<PriceRuleValues>) => void;
  /** The standard price, shown as a hint inside the group price boxes. */
  standard: number;
  canEdit: boolean;
  canSeeCommission: boolean;
  noun: "item" | "service";
}) {
  const { customerGroups } = useStore();
  const [cal, setCal] = useState(false);
  const groups = useMemo(() => customerGroups.filter((g) => g.active).sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name)), [customerGroups]);
  const [groupsOpen, setGroupsOpen] = useState(Object.keys(values.groupPrices).length > 0);
  const commissionOn = values.commissionType !== "none";
  const promo = Number(values.promoPrice || 0);
  const promoOdd = values.promoPrice !== "" && standard > 0 && promo >= standard;

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-12 gap-x-3 gap-y-3.5">
        <F label="Promotional price" hint={`A temporary price for this ${noun}, before GST. It is used on bills only between the dates, and only if it is lower than the normal price.`} className="col-span-6 sm:col-span-3">
          <Input type="number" inputMode="decimal" value={values.promoPrice} onChange={(e) => set({ promoPrice: e.target.value })} placeholder="None" disabled={!canEdit} iconLeft={money} invalid={promoOdd} />
        </F>
        <F label="Promotion dates" hint="First and last day of the promotion, both included. Leave empty to run the promotion until you remove it." className="col-span-12 sm:col-span-5">
          <div className="flex gap-1.5">
            <button type="button" disabled={!canEdit || values.promoPrice === ""} onClick={() => setCal(true)} className="flex h-[34px] min-w-0 flex-1 items-center gap-2 rounded-xl border border-input bg-card px-2.5 text-left text-[13px] hover:border-[#4361EE]/50 disabled:cursor-not-allowed disabled:opacity-60">
              <CalendarDays className="h-3.5 w-3.5 shrink-0 text-[#4361EE]" />
              {values.promoStart || values.promoEnd
                ? <span className="truncate font-medium">{show(values.promoStart) || "Any time"} <span className="text-muted-foreground">to</span> {show(values.promoEnd) || "no end"}</span>
                : <span className="truncate italic text-muted-foreground">{values.promoPrice === "" ? "Enter a promo price first" : "No end date"}</span>}
            </button>
            {(values.promoStart || values.promoEnd) && canEdit && (
              <button type="button" aria-label="Clear promotion dates" onClick={() => set({ promoStart: "", promoEnd: "" })} className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-xl border border-input text-muted-foreground hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>
            )}
          </div>
        </F>
        <F label="Minimum price" hint={`The lowest price per unit a bill may use, after discounts. Bills below it are blocked unless the person has approval rights.`} className="col-span-6 sm:col-span-4">
          <Input type="number" inputMode="decimal" value={values.minPrice} onChange={(e) => set({ minPrice: e.target.value })} placeholder="No minimum" disabled={!canEdit} iconLeft={money} />
        </F>
      </div>
      {promoOdd && <p className="text-[12px] text-amber-700">The promotional price is not lower than the normal price, so it will never be used.</p>}
      <DateRangePicker open={cal} onClose={() => setCal(false)} allowFuture initialRange={{ start: toDate(values.promoStart), end: toDate(values.promoEnd) }} onApply={(r) => { set({ promoStart: toYmd(r.start), promoEnd: toYmd(r.end) }); setCal(false); }} />

      <div className={cn("grid grid-cols-1 gap-3", canSeeCommission && "md:grid-cols-2")}>
        {canSeeCommission && (
          <SwitchTile
            icon={Percent}
            checked={commissionOn}
            disabled={!canEdit}
            onChange={(v) => set({ commissionType: v ? "percent" : "none", ...(v ? {} : { commissionValue: "" }) })}
            title="Commission"
            summary={commissionOn ? (values.commissionType === "percent" ? `${values.commissionValue || 0}% of the line` : `₹${values.commissionValue || 0} per unit`) : "No commission on this " + noun}
            hint="Commission earned when this is sold. It is worked out on the bill amount before GST and saved on the invoice line when the invoice is finalized. Only people who can see cost can see it."
          />
        )}
        <SwitchTile
          icon={Users}
          checked={groupsOpen}
          disabled={!canEdit}
          onChange={(v) => { setGroupsOpen(v); if (!v) set({ groupPrices: {} }); }}
          title="Customer group prices"
          summary={groupsOpen ? `${Object.values(values.groupPrices).filter((x) => x !== "").length} group price${Object.values(values.groupPrices).filter((x) => x !== "").length === 1 ? "" : "s"} set` : "Everyone pays the normal price"}
          hint="Give members of a customer group (for example Wholesale or VIP) their own fixed price. A customer in several groups gets the lowest of their prices. Manage groups in Settings, Customers, Groups."
        />
      </div>

      {commissionOn && canSeeCommission && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted/20 p-3">
          <F label="Commission type" className="min-w-[200px]">
            <ChoiceChips ariaLabel="Commission type" value={values.commissionType} onChange={(v) => set({ commissionType: v })} options={[{ label: "% of line", value: "percent" }, { label: "₹ per unit", value: "fixed" }]} disabled={!canEdit} />
          </F>
          <F label={values.commissionType === "percent" ? "Percent" : "Amount per unit"} className="w-36">
            <Input type="number" inputMode="decimal" value={values.commissionValue} onChange={(e) => set({ commissionValue: e.target.value })} placeholder="0" disabled={!canEdit} iconRight={<span className="text-[12px] text-muted-foreground">{values.commissionType === "percent" ? "%" : "₹"}</span>} />
          </F>
        </div>
      )}

      {groupsOpen && (
        groups.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3.5 py-3 text-[12.5px] text-muted-foreground">No customer groups yet. Create them in Settings, Customers, Groups, then set their prices here.</p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border">
            <div className="grid grid-cols-[1fr_150px] gap-2 bg-[#EEF1FD] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]"><span>Group</span><span>Price (₹)</span></div>
            <div className="divide-y divide-border">
              {groups.map((g) => (
                <div key={g.id} className="grid grid-cols-[1fr_150px] items-center gap-2 px-3 py-1.5">
                  <span className="truncate text-[13px] font-medium" title={g.description}>{g.name}</span>
                  <Input type="number" inputMode="decimal" value={values.groupPrices[g.id] ?? ""} onChange={(e) => { const next = { ...values.groupPrices }; if (e.target.value === "") delete next[g.id]; else next[g.id] = e.target.value; set({ groupPrices: next }); }} placeholder={standard ? String(standard) : "Normal price"} disabled={!canEdit} />
                </div>
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}

/** Up to 5 photos. The first one is the main photo shown in lists. */
export function PhotosEditor({ images, onChange, disabled }: { images: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  // Photos uploaded during this edit. If the user removes one of these before saving, the
  // file is deleted right away; photos that were already saved are only deleted on Save.
  const fresh = useRef<Set<string>>(new Set());
  const MAX = 5;
  async function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    const urls: string[] = [];
    for (const f of Array.from(files).slice(0, MAX - images.length)) {
      const r = await uploadInventoryImage(f);
      if ("url" in r) { urls.push(r.url); fresh.current.add(r.url); } else toast.error(r.error);
    }
    setBusy(false);
    if (urls.length) onChange([...images, ...urls]);
    if (ref.current) ref.current.value = "";
  }
  function remove(u: string) {
    if (fresh.current.has(u)) { fresh.current.delete(u); void deleteInventoryImages([u]); }
    onChange(images.filter((x) => x !== u));
  }
  return (
    <div className="flex flex-wrap gap-2.5">
      {images.map((u, i) => (
        <div key={u.slice(-24) + i} className="group relative h-20 w-20 overflow-hidden rounded-xl border border-border bg-muted/30">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={u} alt={i === 0 ? "Main photo" : `Photo ${i + 1}`} className="h-full w-full object-cover" />
          {i === 0 && <span className="absolute bottom-0 left-0 right-0 bg-black/60 py-px text-center text-[9.5px] font-semibold text-white">Main</span>}
          {!disabled && (
            <div className="absolute right-0.5 top-0.5 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              {i > 0 && <button type="button" title="Make main photo" aria-label="Make main photo" onClick={() => onChange([u, ...images.filter((_, k) => k !== i)])} className="grid h-5 w-5 place-items-center rounded-full bg-white/90 text-[10px] font-bold shadow">★</button>}
              <button type="button" title="Remove photo" aria-label="Remove photo" onClick={() => remove(u)} className="grid h-5 w-5 place-items-center rounded-full bg-white/90 text-rose-600 shadow"><X className="h-3 w-3" /></button>
            </div>
          )}
        </div>
      ))}
      {images.length < MAX && !disabled && (
        <button type="button" disabled={busy} onClick={() => ref.current?.click()} className="grid h-20 w-20 place-items-center rounded-xl border border-dashed border-input text-muted-foreground transition-colors hover:border-[#4361EE] hover:text-[#4361EE] disabled:opacity-60">
          <span className="flex flex-col items-center gap-1 text-[10.5px] font-medium"><ImagePlus className="h-5 w-5" />{busy ? "Uploading…" : "Add photo"}</span>
        </button>
      )}
      <input ref={ref} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void pick(e.target.files)} />
    </div>
  );
}

const DEFAULT_GRADES = ["OEM", "Premium", "OLED", "Incell", "Aftermarket", "Refurbished", "Used / Pulled"];

/** Variant group + label + grade. Uses the same fields as Part Grades & Variants. */
export function VariantsEditor({
  values, set, existingGroups, existingGrades, canEdit,
}: {
  values: PriceRuleValues;
  set: (p: Partial<PriceRuleValues>) => void;
  existingGroups: string[];
  existingGrades: string[];
  canEdit: boolean;
}) {
  const [groups, setGroups] = useState<string[]>([]);
  const [grades, setGrades] = useState<string[]>([]);
  const groupOpts = useMemo(() => [...new Set([...groups, ...existingGroups])].sort((a, b) => a.localeCompare(b)), [groups, existingGroups]);
  const gradeOpts = useMemo(() => [...new Set([...grades, ...DEFAULT_GRADES, ...existingGrades])], [grades, existingGrades]);
  return (
    <div className="space-y-3.5">
      <SwitchTile
        icon={Layers}
        checked={values.variantsOn}
        disabled={!canEdit}
        onChange={(v) => set({ variantsOn: v, ...(v ? {} : { variantGroup: "", variantLabel: "", grade: "" }) })}
        title="Part of a variant group"
        summary={values.variantsOn ? (values.variantGroup ? `Grouped under ${values.variantGroup}` : "Choose or create a group") : "A single, stand-alone part"}
        hint="Use when the same part comes in colours, memory sizes or quality grades. Each variant stays its own SKU with its own price, stock and Unit IDs, and they are listed together in Item Master (Variants tab)."
      />
      {values.variantsOn && (
        <div className="grid grid-cols-12 gap-x-3 gap-y-3.5">
          <F label="Variant group" hint="The base product, for example 'iPhone 16 Pro Max · Display'." className="col-span-12 sm:col-span-5">
            <InlineCombo value={values.variantGroup} onChange={(v) => set({ variantGroup: v })} options={groupOpts} onCreate={(n) => { setGroups((g) => [n, ...g]); set({ variantGroup: n }); }} placeholder="Select or create group" createLabel="Create group" />
          </F>
          <F label="Variant" hint="What makes this SKU different inside the group, for example 'Red · 256GB'." className="col-span-6 sm:col-span-4">
            <Input value={values.variantLabel} onChange={(e) => set({ variantLabel: e.target.value })} placeholder="e.g. Red · 256GB" disabled={!canEdit} />
          </F>
          <F label="Quality grade" className="col-span-6 sm:col-span-3">
            <InlineCombo value={values.grade} onChange={(v) => set({ grade: v })} options={gradeOpts} onCreate={(n) => { setGrades((g) => [n, ...g]); set({ grade: n }); }} placeholder="Grade" createLabel="Add grade" />
          </F>
        </div>
      )}
    </div>
  );
}

