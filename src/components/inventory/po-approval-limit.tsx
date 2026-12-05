"use client";
/* Purchase order approval rule: orders above this total must be approved by someone else before they are sent.
   Empty = no approval step. Saved to the organisation settings; the database enforces it (migration 0141). */
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { formatINR } from "@/lib/utils";

export function PoApprovalLimitButton() {
  const { settings, updateSettings } = useStoreSettings();
  const saved = settings.poApprovalLimit;
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  useEffect(() => { if (open) setValue(saved ? String(saved) : ""); }, [open, saved]);
  const n = value.trim() === "" ? null : Number(value);
  const invalid = n !== null && !(n > 0);
  return (
    <>
      <Button variant="outline" className="gap-2" onClick={() => setOpen(true)}><ShieldCheck className="h-4 w-4" />{saved ? `Approval above ${formatINR(saved)}` : "Approval rule"}</Button>
      <RoxCenteredForm open={open} onClose={() => setOpen(false)} icon={ShieldCheck} width="max-w-md" title="Purchase order approval" subtitle="Large orders need a second pair of eyes before they go to the supplier."
        footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={invalid} onClick={() => { updateSettings({ poApprovalLimit: n }); toast.success(n ? `Orders above ${formatINR(n)} now need approval` : "Approval step turned off"); setOpen(false); }}>Save</Button></div>}>
        <div className="flex items-center gap-1.5"><Label>Approval needed above (₹)</Label><InfoHint>Leave empty to let anyone with purchase access send any order. An approver (inventory approval permission) other than the person who created the order must approve it. Owners can approve their own.</InfoHint></div>
        <Input className="mt-1.5" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="No limit" />
        {invalid && <p className="mt-1 text-[12px] font-medium text-rose-600">Enter an amount above zero, or leave it empty.</p>}
      </RoxCenteredForm>
    </>
  );
}
