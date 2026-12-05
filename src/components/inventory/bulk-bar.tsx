"use client";
/* Bulk-action bar for inventory tables: "N selected" · Delete (with a confirm dialog) · Clear.
   Pair with <InvTable selectable selected onSelectedChange> (header select-all + per-row checkboxes). */
import { useState } from "react";
import { Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function BulkBar({ count, deletable, noun, onClear, onDelete, note }: {
  /** Rows ticked in the table. */
  count: number;
  /** How many of those can really be deleted (the rest are kept and explained in the dialog). */
  deletable: number;
  /** Plural noun for the dialog, e.g. "draft purchases". */
  noun: string;
  onClear: () => void;
  onDelete: () => Promise<void>;
  /** Extra sentence for the dialog (e.g. why some rows are kept). */
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (count === 0) return null;
  const kept = count - deletable;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#4361EE]/25 bg-[#EEF1FD] px-4 py-2.5" role="region" aria-label="Bulk actions">
        <span className="rounded-full bg-[#4361EE] px-3 py-1 text-[12px] font-semibold text-white">{count} selected</span>
        <Button variant="destructive" size="sm" className="gap-2" disabled={deletable === 0 || busy} onClick={() => setOpen(true)}
          title={deletable === 0 ? "None of the selected rows can be deleted" : undefined}><Trash2 className="h-4 w-4" />Delete{deletable !== count && deletable > 0 ? ` (${deletable})` : ""}</Button>
        {kept > 0 && <span className="text-[12px] text-muted-foreground">{kept} can&apos;t be deleted{note ? `: ${note}` : ""}</span>}
        <button type="button" onClick={onClear} className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#4361EE] hover:underline"><X className="h-3.5 w-3.5" />Clear</button>
      </div>
      <ConfirmDialog
        open={open}
        title={`Delete ${deletable} ${noun}?`}
        description={`${deletable} ${noun} will be deleted for good.${kept > 0 ? ` ${kept} other selected row${kept === 1 ? " is" : "s are"} kept${note ? ` (${note})` : ""}.` : ""}`}
        confirmLabel="Delete"
        onClose={() => setOpen(false)}
        onConfirm={async () => { setOpen(false); setBusy(true); try { await onDelete(); } finally { setBusy(false); } }}
      />
    </>
  );
}
