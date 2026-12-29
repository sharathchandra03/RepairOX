"use client";
/* RepairOX — Repair Price Calculator (topbar Calculator icon).
   Quick quote helper for unusual repairs: cost + mark-up + labour + tax gives a
   consistent selling price. Pure calculator, it never writes to a ticket or
   invoice. Tax classes are the GST rates configured in Settings → Financial →
   Tax & GST. The team pricing guideline is kept on this device. */
import { useEffect, useMemo, useState } from "react";
import { Calculator, ArrowUpDown, Pencil } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { useStoreSettings } from "@/lib/store-settings";
import { formatMoney, cn } from "@/lib/utils";

const GUIDE_KEY = "repairox-price-calculator-guideline";

type Mode = "percent" | "fixed";
const MODE_OPTIONS = [
  { label: "(%)", value: "percent" },
  { label: "Fixed", value: "fixed" },
];
const LABOUR_OPTIONS = [
  { label: "Fixed", value: "fixed" },
  { label: "(%)", value: "percent" },
];
const TAX_MODE_OPTIONS = [
  { label: "Exclusive", value: "exclusive" },
  { label: "Inclusive", value: "inclusive" },
];

const num = (s: string) => {
  const n = parseFloat(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

export function RepairPriceCalculator({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings } = useStoreSettings();
  const [cost, setCost] = useState("");
  const [markup, setMarkup] = useState("");
  const [markupMode, setMarkupMode] = useState<Mode>("percent");
  const [labour, setLabour] = useState("");
  const [labourMode, setLabourMode] = useState<Mode>("fixed");
  const [tax1, setTax1] = useState("");
  const [tax2, setTax2] = useState("");
  const [taxMode, setTaxMode] = useState<"exclusive" | "inclusive">("exclusive");
  const [calculated, setCalculated] = useState(false);
  const [showNoTax, setShowNoTax] = useState(false);

  const [guide, setGuide] = useState("");
  const [editingGuide, setEditingGuide] = useState(false);
  const [guideDraft, setGuideDraft] = useState("");
  useEffect(() => {
    try { setGuide(localStorage.getItem(GUIDE_KEY) ?? ""); } catch { /* storage blocked */ }
  }, []);
  const saveGuide = () => {
    const v = guideDraft.trim();
    setGuide(v);
    try { v ? localStorage.setItem(GUIDE_KEY, v) : localStorage.removeItem(GUIDE_KEY); } catch { /* storage blocked */ }
    setEditingGuide(false);
  };

  const taxOptions = useMemo(
    () => [{ label: "No tax", value: "" }, ...settings.invoiceGstRates.filter((r) => r > 0).map((r) => ({ label: `${r}%`, value: String(r) }))],
    [settings.invoiceGstRates],
  );

  const result = useMemo(() => {
    const c = num(cost);
    const m = num(markup);
    const l = num(labour);
    const markupAmt = markupMode === "percent" ? (c * m) / 100 : m;
    const labourAmt = labourMode === "percent" ? (c * l) / 100 : l;
    const base = c + markupAmt + labourAmt;
    const rate = num(tax1) + num(tax2);
    if (taxMode === "inclusive") {
      const exTax = base / (1 + rate / 100);
      return { withTax: round2(base), withoutTax: round2(exTax), tax: round2(base - exTax) };
    }
    const tax = (base * rate) / 100;
    return { withTax: round2(base + tax), withoutTax: round2(base), tax: round2(tax) };
  }, [cost, markup, markupMode, labour, labourMode, tax1, tax2, taxMode]);

  // Any edit invalidates the shown total until Calculate is pressed again.
  useEffect(() => { setCalculated(false); }, [cost, markup, markupMode, labour, labourMode, tax1, tax2, taxMode]);

  const reset = () => {
    setCost(""); setMarkup(""); setLabour(""); setTax1(""); setTax2("");
    setMarkupMode("percent"); setLabourMode("fixed"); setTaxMode("exclusive");
    setCalculated(false); setShowNoTax(false);
  };

  const shown = calculated ? result : { withTax: 0, withoutTax: 0, tax: 0 };

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title="Repair Price Calculator"
      subtitle="Quote unusual repairs with consistent margins"
      icon={Calculator}
      width="max-w-xl"
    >
      <div className="space-y-4">
        <p className="text-[13px] text-muted-foreground">
          Use this when quoting an unusual phone or computer, so profit margins and pricing stay consistent. Fill in the form to get an estimated repair cost.
        </p>

        {/* Team pricing guideline */}
        <div className="rounded-xl border-2 border-zinc-200 bg-card p-4">
          {editingGuide ? (
            <div className="space-y-2">
              <Label>Pricing guideline for your team</Label>
              <Textarea rows={4} value={guideDraft} onChange={(e) => setGuideDraft(e.target.value)}
                placeholder="e.g. Add 40% mark-up on parts and ₹300 labour for board-level repairs" />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditingGuide(false)}>Cancel</Button>
                <Button size="sm" onClick={saveGuide}>Save</Button>
              </div>
            </div>
          ) : (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-foreground">Pricing guideline for your team</p>
                {guide ? (
                  <p className="mt-1 whitespace-pre-line text-[12.5px] text-muted-foreground">{guide}</p>
                ) : (
                  <p className="mt-1 text-[12.5px] text-muted-foreground">No guideline added yet.</p>
                )}
              </div>
              <Button size="sm" variant="outline" className="shrink-0"
                onClick={() => { setGuideDraft(guide); setEditingGuide(true); }}>
                <Pencil className="h-3.5 w-3.5" /> {guide ? "Edit" : "Add Instructions"}
              </Button>
            </div>
          )}
        </div>

        {/* Inputs */}
        <div className="space-y-4 rounded-xl border-2 border-zinc-200 bg-card p-4">
          <div className="space-y-1.5">
            <Label>Cost <InfoHint>What the part or job costs you, before any mark-up or tax.</InfoHint></Label>
            <Input type="number" min="0" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Mark Up <InfoHint>Added on top of the cost. Percent is a share of the cost; Fixed is an amount.</InfoHint></Label>
              <div className="flex gap-2">
                <Input type="number" min="0" inputMode="decimal" value={markup} onChange={(e) => setMarkup(e.target.value)} placeholder="Enter markup" />
                <Select className="w-[96px] shrink-0" value={markupMode} options={MODE_OPTIONS} onChange={(e) => setMarkupMode(e.target.value as Mode)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Labour Rate / Fixed <InfoHint>Your labour charge. Percent is a share of the cost; Fixed is an amount.</InfoHint></Label>
              <div className="flex gap-2">
                <Input type="number" min="0" inputMode="decimal" value={labour} onChange={(e) => setLabour(e.target.value)} placeholder="Enter labour rate" />
                <Select className="w-[96px] shrink-0" value={labourMode} options={LABOUR_OPTIONS} onChange={(e) => setLabourMode(e.target.value as Mode)} />
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Tax Class <InfoHint>GST rates come from Settings → Financial → Tax &amp; GST.</InfoHint></Label>
              <Select value={tax1} options={taxOptions} placeholder="Tax Class" onChange={(e) => setTax1(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Tax Class 2 <InfoHint>Optional second tax. It is added to the first rate.</InfoHint></Label>
              <Select value={tax2} options={taxOptions} placeholder="Tax Class 2" onChange={(e) => setTax2(e.target.value)} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Tax <InfoHint>Exclusive adds tax on top. Inclusive treats the price after mark-up and labour as already including tax.</InfoHint></Label>
              <Select value={taxMode} options={TAX_MODE_OPTIONS} onChange={(e) => setTaxMode(e.target.value as "exclusive" | "inclusive")} />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={reset}>Reset</Button>
            <Button onClick={() => setCalculated(true)}>Calculate</Button>
          </div>
        </div>

        {/* Result */}
        <div className="rounded-xl border-2 border-[#4361EE]/30 bg-[#EEF1FD] px-4 py-3">
          <div className="flex items-baseline justify-between">
            <p className="text-lg font-semibold text-foreground">
              Total <span className="text-[12px] font-medium text-muted-foreground">(W/ Tax)</span>
            </p>
            <p className="text-2xl font-bold text-[#2B3FA8]">{formatMoney(shown.withTax)}</p>
          </div>
        </div>
        <button type="button" onClick={() => setShowNoTax((v) => !v)}
          className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#4361EE] hover:underline">
          <ArrowUpDown className="h-4 w-4" /> Total without Tax
        </button>
        {showNoTax && (
          <div className={cn("grid grid-cols-2 gap-x-6 gap-y-1 rounded-xl border border-border bg-card px-4 py-3 text-[13px]")}>
            <span className="text-muted-foreground">Price before tax</span>
            <span className="text-right font-semibold">{formatMoney(shown.withoutTax)}</span>
            <span className="text-muted-foreground">Tax</span>
            <span className="text-right font-semibold">{formatMoney(shown.tax)}</span>
          </div>
        )}
      </div>
    </RoxCenteredForm>
  );
}
