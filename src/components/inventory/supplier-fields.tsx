"use client";
/* Building blocks shared by the Add / Edit Supplier form and the supplier page's address + contact dialogs:
   labelled field, section rule, GST number + type + verify row, and the address block. */
import { useState } from "react";
import { CheckCircle2, Lightbulb, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { checkGstin, COUNTRIES, GST_TYPES, gstTypeNeedsNumber, INDIAN_STATES, isPincode, normGstin } from "@/lib/supplier-profile";
import { cn } from "@/lib/utils";

export function F({ label, required, error, className, children }: { label: string; required?: boolean; error?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <Label>{label}{required && <span className="rox-req ml-0.5 text-rose-500">*</span>}</Label>
      <div className="mt-1.5">{children}</div>
      {error && <p className="mt-1 text-[11.5px] font-medium text-rose-600">{error}</p>}
    </div>
  );
}
/** Heading with a rule running to the right, like "Contact Person Details ———". */
export function SectionRule({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 sm:col-span-2">
      <span className="h-4 w-1 shrink-0 rounded-full bg-[#4361EE]" />
      <h3 className="shrink-0 text-[12px] font-bold uppercase tracking-wider text-[#3347B8]">{title}</h3>
      <span className="h-px flex-1 bg-gradient-to-r from-[#B3BFF6] to-transparent" />
      {right}
    </div>
  );
}
const stateOptions = [{ label: "Select state", value: "" }, ...INDIAN_STATES.map((s) => ({ label: s.name, value: s.name }))];
const countryOptions = COUNTRIES.map((c) => ({ label: c, value: c }));

export type AddressValue = { line1: string; line2: string; pincode: string; city: string; state: string; country: string };
export type AddressErrors = Partial<Record<keyof AddressValue, string>>;
/** Address line 1 · 2, pincode, city, state, country. Errors are shown by the caller after a save attempt. */
export function AddressFields({ value, onChange, errors = {} }: { value: AddressValue; onChange: (p: Partial<AddressValue>) => void; errors?: AddressErrors }) {
  const india = (value.country || "India") === "India";
  return (
    <>
      <F label="Address line 1" required error={errors.line1}><Input invalid={!!errors.line1} value={value.line1} onChange={(e) => onChange({ line1: e.target.value })} /></F>
      <F label="Address line 2"><Input value={value.line2} onChange={(e) => onChange({ line2: e.target.value })} /></F>
      <F label="Pincode" required error={errors.pincode}><Input invalid={!!errors.pincode} inputMode="numeric" maxLength={india ? 6 : 12} value={value.pincode} onChange={(e) => onChange({ pincode: india ? e.target.value.replace(/\D/g, "") : e.target.value })} /></F>
      <F label="City" required error={errors.city}><Input invalid={!!errors.city} value={value.city} onChange={(e) => onChange({ city: e.target.value })} /></F>
      <F label="State" required error={errors.state}>
        {india
          ? <Select value={value.state} onChange={(e) => onChange({ state: e.target.value })} options={stateOptions} className="h-[38px]" />
          : <Input invalid={!!errors.state} value={value.state} onChange={(e) => onChange({ state: e.target.value })} />}
      </F>
      <F label="Country" required error={errors.country}><Select value={value.country || "India"} onChange={(e) => onChange({ country: e.target.value, state: e.target.value === "India" ? "" : value.state })} options={countryOptions} className="h-[38px]" /></F>
    </>
  );
}

/** GST number + Verify button + GST type, with the result of the check shown underneath.
    Verifying checks the format and check character offline and fills the state from the number. It does not look the company up. */
export function GstFields({ gstin, gstType, onChange, onVerified, error }: {
  gstin: string; gstType: string; error?: string;
  onChange: (p: { gstNumber?: string; gstType?: string }) => void;
  /** Called with the state and PAN the number encodes, once it passes the check. */
  onVerified?: (info: { state: string; pan: string }) => void;
}) {
  const [result, setResult] = useState<ReturnType<typeof checkGstin> | null>(null);
  const needs = gstTypeNeedsNumber(gstType);
  const verify = () => { const r = checkGstin(gstin); setResult(r); if (r.ok && r.state && r.pan) onVerified?.({ state: r.state, pan: r.pan }); };
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-[1fr_auto_1fr] sm:items-start">
        <F label="GST number" error={error}>
          <Input invalid={!!error} disabled={!needs} maxLength={15} className="uppercase" value={gstin} placeholder={needs ? "e.g. 27AACCF7457K1Z7" : "Not needed for this GST type"}
            onChange={(e) => { setResult(null); onChange({ gstNumber: normGstin(e.target.value) }); }} />
        </F>
        <div className="sm:pt-[26px]"><Button type="button" variant="outline" className="h-[38px]" disabled={!needs || gstin.length === 0} onClick={verify}>Verify GST</Button></div>
        <F label="GST type"><Select value={gstType || "Regular"} onChange={(e) => { setResult(null); onChange({ gstType: e.target.value, ...(gstTypeNeedsNumber(e.target.value) ? {} : { gstNumber: "" }) }); }} options={GST_TYPES.map((t) => ({ label: t, value: t }))} className="h-[38px]" /></F>
      </div>
      {result ? (
        <p className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px] font-medium sm:col-span-2", result.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700")}>
          {result.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
          {result.ok ? `Valid GST number · registered in ${result.state} · PAN ${result.pan}. State filled in below.` : result.reason}
        </p>
      ) : (
        <p className="flex items-center gap-2 rounded-xl bg-[#EEF1FD] px-3 py-2 text-[12.5px] font-medium text-[#3347B8] sm:col-span-2"><Lightbulb className="h-4 w-4 shrink-0" />Verify the GST number to check it and fill in the state automatically.</p>
      )}
    </>
  );
}
