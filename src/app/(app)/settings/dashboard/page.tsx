"use client";
/* Settings → System → Dashboard
   Personal preference: lets YOU rearrange and resize your own dashboard widgets.
   Saved to your account; it does not change anyone else's dashboard. */
import { useState } from "react";
import { Move, Maximize2 } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsSwitchRow } from "@/components/settings/settings-page";
import { useDashboardSettings } from "@/lib/dashboard-settings-context";
import { toast } from "@/components/ui/toaster";

export default function DashboardSettingsPage() {
  const { resizeEnabled, setResizeEnabled, reorderEnabled, setReorderEnabled, saveSettings, isSaving } = useDashboardSettings();
  const [saved, setSaved] = useState(false);

  const handleSave = async () => {
    await saveSettings();
    setSaved(true);
    toast.success("Dashboard settings saved");
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "System", href: "/settings/system/preferences" }, { label: "Dashboard" }]}
      title="Dashboard"
      description="Your own preference: rearrange and resize the widgets on your dashboard. Other employees are not affected."
      onSave={handleSave}
      saving={isSaving || saved}
    >
      <SettingsSection title="Layout editing" description="Turn on, arrange your dashboard, then turn off and save to lock it." icon={Move}>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <SettingsSwitchRow icon={Move} title="Rearrange widgets" description="Drag widgets to a new position." checked={reorderEnabled} onChange={setReorderEnabled} />
          <SettingsSwitchRow icon={Maximize2} title="Resize cards" description="Drag a card's edge to resize it." checked={resizeEnabled} onChange={setResizeEnabled} />
        </div>
        <p className="mt-3 text-[11.5px] text-muted-foreground">Works on desktop screens 1024px and wider. Saved to your account only.</p>
      </SettingsSection>
    </SettingsPage>
  );
}
