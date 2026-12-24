"use client";
/* ──────────────────────────────────────────────────────────────────────────
   Settings → Walk-In → Sources & Assignment
   Organisation-wide master data for the Shop → Walk-In module:
     • Sources (GMB / META / REFERENCE / Other …) — add, rename, remove, reset.
       Removing a source only affects NEW walk-ins; historical records keep the
       source string they were saved with.
     • Sales-assignment behaviour — optionally require a sales person for
       Type = Sales walk-ins.
   Stored in organization_settings.walk_in_config, so every employee sees the
   same list.
   ────────────────────────────────────────────────────────────────────────── */
import { useState } from "react";
import { Plus, Trash2, RotateCcw, Pencil, Check, X, Megaphone, UserCheck } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsSwitchRow } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useWalkInSources, useWalkInRequireSalesPerson } from "@/lib/walk-in-data";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

export default function WalkInSettingsPage() {
  // Same keys that gate every other Settings write (RLS on organization_settings is admin-only).
  const canEdit = useCanEdit(CAP.settings.storeInfo);
  const { sources, addSource, removeSource, renameSource, resetSources } = useWalkInSources();
  const { requireSalesPerson, setRequireSalesPerson } = useWalkInRequireSalesPerson();
  const [newSource, setNewSource] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");

  const handleAdd = () => {
    const name = newSource.trim();
    if (!name) return;
    if (sources.some((s) => s.toLowerCase() === name.toLowerCase())) { toast.error("That source already exists"); return; }
    addSource(name);
    setNewSource("");
  };
  const saveRename = () => {
    const to = editingValue.trim();
    if (editing && to && to !== editing) {
      if (sources.some((s) => s !== editing && s.toLowerCase() === to.toLowerCase())) toast.error("That source already exists");
      else renameSource(editing, to);
    }
    setEditing(null);
    setEditingValue("");
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Walk-In", href: "/settings/walk-in" }, { label: "Sources & Assignment" }]}
      title="Walk-In Sources & Assignment"
      description="Sources and assignment rule, shared by every employee."
      canEdit={canEdit}
    >
      <SettingsSection title="Sources & assignment" description="Where walk-ins heard about you. Saves instantly." icon={Megaphone} tone="teal">
        <div className="flex items-end gap-3">
          <div className="flex-1 space-y-1.5">
            <Label>Add a source <InfoHint>Removing or renaming a source only changes new walk-ins. Existing walk-ins keep their source, so past reports stay accurate.</InfoHint></Label>
            <Input
              value={newSource}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewSource(e.target.value)}
              placeholder="e.g. Instagram, Referral Partner"
              onKeyDown={(e: React.KeyboardEvent) => e.key === "Enter" && handleAdd()}
            />
          </div>
          <Button onClick={handleAdd} disabled={!newSource.trim()}>
            <Plus className="h-4 w-4" /> Add
          </Button>
        </div>

        <div className="mt-3">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Sources ({sources.length})</p>
          {sources.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border py-4 text-center text-[13px] text-muted-foreground">
              No sources yet. Add one above.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {sources.map((s) => (
                <li key={s} className="flex items-center gap-3 px-3 py-1.5">
                  {editing === s ? (
                    <Input
                      value={editingValue}
                      autoFocus
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEditingValue(e.target.value)}
                      onKeyDown={(e: React.KeyboardEvent) => { if (e.key === "Enter") saveRename(); if (e.key === "Escape") setEditing(null); }}
                      className="h-8 flex-1"
                    />
                  ) : (
                    <span className="flex-1 text-[13px] font-medium">{s}</span>
                  )}
                  {canEdit && (
                    <div className="flex items-center gap-0.5">
                      {editing === s ? (
                        <>
                          <button type="button" onClick={saveRename} className="grid h-7 w-7 place-items-center rounded-lg text-emerald-600 hover:bg-emerald-50" title="Save"><Check className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => setEditing(null)} className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-muted" title="Cancel"><X className="h-3.5 w-3.5" /></button>
                        </>
                      ) : (
                        <>
                          <button type="button" onClick={() => { setEditing(s); setEditingValue(s); }} className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-[#EEF1FD] hover:text-[#4361EE]" title="Rename"><Pencil className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => removeSource(s)} className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-rose-50 hover:text-rose-500" title="Remove source"><Trash2 className="h-3.5 w-3.5" /></button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEdit && (
            <div className="mt-2 flex justify-end">
              <Button variant="outline" size="sm" onClick={resetSources}>
                <RotateCcw className="h-3.5 w-3.5" /> Reset to default sources
              </Button>
            </div>
          )}
        </div>
      </SettingsSection>

    </SettingsPage>
  );
}
