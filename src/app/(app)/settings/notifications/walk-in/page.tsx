"use client";

/* ──────────────────────────────────────────────────────────────────────────
   Settings → Walk-In → Notification Sound

   Controls the OPTIONAL sound that plays when a new Walk-In follow-up
   notification becomes due. Reuses the existing settings page shell and the
   per-user preference persistence (localStorage + Supabase via
   /api/dashboard-preferences) exposed by useWalkInSound.

     • On / Off master switch
     • Choose a built-in professional sound (Soft Chime / Gentle Bell /
       Light Pop / Soft Alert)
     • Preview any sound before selecting
     • Upload a custom sound → preview → select → replace / remove
   ────────────────────────────────────────────────────────────────────────── */

import { useRef, useState } from "react";
import { Play, Upload, Trash2, Check, Volume2 } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsSwitchRow } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  useWalkInSound, previewWalkInSound, BUILT_IN_WALKIN_SOUNDS, type WalkInSoundId,
} from "@/lib/walk-in-notification-sound";

/** Cap the custom upload so the data URL stays comfortably within storage limits. */
const MAX_UPLOAD_BYTES = 1_000_000; // ~1 MB

export default function WalkInSoundSettingsPage() {
  const {
    prefs, isSaving, setEnabled, setSound, setCustomSound, removeCustomSound, save,
  } = useWalkInSound();

  const [saved, setSaved] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleSave = async () => {
    await save();
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleUpload = (file: File | undefined) => {
    setUploadError(null);
    if (!file) return;
    if (!file.type.startsWith("audio/")) {
      setUploadError("Please choose an audio file.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError("File is too large. Choose an audio clip under 1 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setCustomSound(reader.result, file.name);
    };
    reader.onerror = () => setUploadError("Could not read that file. Try another.");
    reader.readAsDataURL(file);
  };

  const selectRow = (id: WalkInSoundId) => (
    <button
      key={id}
      type="button"
      onClick={() => setSound(id)}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-xl border-[1.5px] px-3 py-2 text-left transition",
        prefs.sound === id ? "border-[#4361EE] bg-[#F5F7FF]" : "border-border bg-background hover:border-[#4361EE]/40",
      )}
    >
      <span className="flex items-center gap-2.5">
        <span
          className={cn(
            "grid h-4 w-4 place-items-center rounded-full ring-1 ring-inset transition",
            prefs.sound === id ? "bg-[#4361EE] ring-[#4361EE] text-white" : "bg-transparent ring-zinc-300",
          )}
        >
          {prefs.sound === id && <Check className="h-2.5 w-2.5" strokeWidth={3.5} />}
        </span>
        <span className="text-[13px] font-medium">
          {BUILT_IN_WALKIN_SOUNDS.find((s) => s.id === id)?.label
            ?? (id === "custom" ? prefs.customName || "Custom sound" : id)}
        </span>
      </span>
      <span
        role="button"
        tabIndex={0}
        onClick={(e) => { e.stopPropagation(); previewWalkInSound(id, prefs.customUrl); }}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); previewWalkInSound(id, prefs.customUrl); } }}
        className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6] transition hover:bg-[#EEF1FD]"
      >
        <Play className="h-3 w-3" /> Preview
      </span>
    </button>
  );

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Walk-In", href: "/settings/walk-in" }, { label: "Notification Sound" }]}
      title="Walk-In Notification Sound"
      description="Your own optional sound for due follow-ups. Others are not affected."
      onSave={handleSave}
      saving={isSaving}
    >
      <SettingsSection
        title="Follow-up sound"
        description="Plays once for each new follow-up notification."
        icon={Volume2}
        tone="teal"
      >
        <SettingsSwitchRow
          title="Play a sound for new follow-ups"
          checked={prefs.enabled}
          onChange={setEnabled}
        />
        <div className={cn("mt-3 transition", !prefs.enabled && "opacity-60")}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {BUILT_IN_WALKIN_SOUNDS.map((s) => selectRow(s.id))}
            {prefs.customUrl && selectRow("custom")}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => handleUpload(e.target.files?.[0])}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="mr-auto text-[12px] text-muted-foreground">
              {prefs.customUrl ? <>Custom: <span className="font-medium text-foreground">{prefs.customName || "Custom sound"}</span></> : "Custom sound (audio under 1 MB)"}
            </span>
            {prefs.customUrl ? (
              <>
                <Button variant="outline" size="sm" className="rounded-lg" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" /> Replace
                </Button>
                <Button variant="outline" size="sm" className="rounded-lg text-rose-600 hover:text-rose-700" onClick={removeCustomSound}>
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" className="rounded-lg" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" /> Upload
              </Button>
            )}
          </div>
          {uploadError && <p className="mt-2 text-[12px] font-medium text-rose-600">{uploadError}</p>}
        </div>
      </SettingsSection>
      {saved && (
        <p className="text-[12px] font-medium text-emerald-600">Sound preferences saved to your account.</p>
      )}

    </SettingsPage>
  );
}
