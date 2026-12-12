"use client";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

/* The pinned "+ Add ..." footer of every growing dropdown (RepairOX dropdown standard).
   One compact line, blue tint, so people see at a glance that a new value can be added from here.
   Used by Select, RSelect and InlineCombo. Do not restyle per page. */
export function AddNewFooter({ label, hint, onClick, className }: { label: string; hint?: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-9 w-full shrink-0 items-center gap-2 whitespace-nowrap border-t border-[#4361EE]/20 bg-[#EEF1FD] px-3 text-left text-[12.5px] font-semibold text-[#4361EE] transition-colors hover:bg-[#E0E6FC]",
        className,
      )}
    >
      <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md bg-[#4361EE] text-white"><Plus className="h-3 w-3" strokeWidth={3} /></span>
      <span className="min-w-0 truncate">{label}</span>
      {hint && <span className="ml-auto shrink-0 pl-2 text-[11px] font-normal text-[#4361EE]/70">{hint}</span>}
    </button>
  );
}
