"use client";
/* Settings → System → Date & Time
   The organisation's time zone (used for "today", day boundaries in reports,
   attendance, Ninja pay and follow-up times) and the clock format every screen
   uses (formatClock / formatHHmm). Moved here from Store Information. */
import { useEffect, useMemo, useState } from "react";
import { Globe2, LocateFixed } from "lucide-react";
import { SettingsPage, SettingsSection } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/ui/tabs";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

const ZONES: { value: string; label: string }[] = [
  { value: "Asia/Kolkata", label: "India (IST, UTC+5:30)" },
  { value: "Asia/Dubai", label: "UAE / Oman (GST, UTC+4)" },
  { value: "Asia/Riyadh", label: "Saudi Arabia / Kuwait / Qatar (UTC+3)" },
  { value: "Asia/Kathmandu", label: "Nepal (UTC+5:45)" },
  { value: "Asia/Dhaka", label: "Bangladesh (UTC+6)" },
  { value: "Asia/Colombo", label: "Sri Lanka (UTC+5:30)" },
  { value: "Asia/Singapore", label: "Singapore / Malaysia (UTC+8)" },
  { value: "Europe/London", label: "United Kingdom (GMT / BST)" },
  { value: "Europe/Berlin", label: "Central Europe (CET / CEST)" },
  { value: "America/New_York", label: "US Eastern (ET)" },
  { value: "America/Chicago", label: "US Central (CT)" },
  { value: "America/Los_Angeles", label: "US Pacific (PT)" },
  { value: "Australia/Sydney", label: "Australia Eastern (AET)" },
];

function clock(d: Date, tz: string, fmt: "12h" | "24h") {
  try {
    return new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: fmt === "24h" ? "2-digit" : "numeric", minute: "2-digit", hour12: fmt === "12h" }).format(d).toUpperCase();
  } catch { return "—"; }
}
function dateIn(d: Date, tz: string) {
  try { return new Intl.DateTimeFormat("en-IN", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d); } catch { return "—"; }
}

export default function DateTimeSettingsPage() {
  const canEdit = useCanEdit([...CAP.settings.storeInfo, ...CAP.settings.system]);
  const { settings, updateSettings } = useStoreSettings();
  const [tz, setTz] = useState(settings.timeZone);
  const [fmt, setFmt] = useState<"12h" | "24h">(settings.timeFormat);
  const [now, setNow] = useState(() => new Date());
  const [saving, setSaving] = useState(false);
  useEffect(() => { setTz(settings.timeZone); setFmt(settings.timeFormat); }, [settings.timeZone, settings.timeFormat]);
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(i); }, []);

  const options = useMemo(() => (ZONES.some((z) => z.value === tz) ? ZONES : [...ZONES, { value: tz, label: tz }]), [tz]);
  const browserTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";

  const useBrowser = () => {
    if (!browserTz) return;
    setTz(browserTz);
    toast.info(`Time zone set to ${browserTz}`, { description: "Press Save Changes to keep it." });
  };

  const save = () => {
    setSaving(true);
    updateSettings({ timeZone: tz, timeFormat: fmt });
    toast.success("Date & time settings saved");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "System", href: "/settings/system/preferences" }, { label: "Date & Time" }]}
      title="Date & Time"
      description="Time zone and clock format for every employee."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection title="Time zone & clock" description="Used for day boundaries, reports and prints." icon={Globe2} tone="sky">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] max-w-md flex-1 space-y-1.5">
            <Label>Time zone <InfoHint>Pick where your stores are. Staff in other places still see store time. Changing it does not move saved records; it only changes how dates and day boundaries are shown from now on.</InfoHint></Label>
            <Select value={tz} onChange={(e) => setTz(e.target.value)} options={options} />
          </div>
          {browserTz && browserTz !== tz && (
            <Button variant="outline" className="rounded-full" onClick={useBrowser}><LocateFixed className="h-4 w-4" /> Use this computer&apos;s ({browserTz})</Button>
          )}
          <div className="space-y-1.5">
            <Label>Clock format</Label>
            <SegmentedTabs size="sm" value={fmt} onChange={(v) => setFmt(v as "12h" | "24h")}
              options={[{ label: "12-hour", value: "12h" }, { label: "24-hour", value: "24h" }]} />
          </div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border-[1.5px] border-border bg-gradient-to-br from-white to-[#EFF7FF] px-3.5 py-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-sky-700">Store time now</p>
            <p className="font-display text-xl font-bold tabular-nums">{clock(now, tz, fmt)} <span className="text-[12px] font-normal text-muted-foreground">{dateIn(now, tz)}</span></p>
          </div>
          <div className="rounded-xl border-[1.5px] border-border bg-card px-3.5 py-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Example on a ticket</p>
            <p className="text-[13px] font-semibold">Due {dateIn(now, tz).split(",").slice(1).join(",").trim()}, {clock(new Date(now.getTime() + 2 * 3600_000), tz, fmt)}</p>
          </div>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
