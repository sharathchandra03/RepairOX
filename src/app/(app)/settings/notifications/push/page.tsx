"use client";
/* Settings → Notifications → Desktop Notifications (personal)
   Pop-up notifications from the browser for new bell alerts, so staff notice a
   new lead, pickup or follow-up while working in another tab or app. */
import { useEffect, useState } from "react";
import { MonitorSmartphone, BellRing, EyeOff, Send } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsSwitchRow, SettingsNote, SettingsStatusPill } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { useSession } from "@/lib/use-session";
import {
  bindNotificationPrefsUser, desktopPermission, setNotificationPrefs, showDesktopNotification, useNotificationPrefs,
} from "@/lib/notification-prefs";

export default function DesktopNotificationSettingsPage() {
  const { id: userId } = useSession();
  useEffect(() => { bindNotificationPrefsUser(userId); }, [userId]);
  const prefs = useNotificationPrefs();
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");
  useEffect(() => { setPerm(desktopPermission()); }, []);

  const enable = async (next: boolean) => {
    if (!next) { setNotificationPrefs({ desktop: false }); return; }
    if (perm === "unsupported") { toast.error("This browser does not support desktop notifications."); return; }
    let p = perm;
    if (p !== "granted") p = await Notification.requestPermission();
    setPerm(p);
    if (p !== "granted") {
      toast.error("Notifications are blocked", { description: "Allow notifications for this site in the browser's address bar, then try again." });
      return;
    }
    setNotificationPrefs({ desktop: true });
    toast.success("Desktop notifications on");
  };

  const test = () => {
    if (!showDesktopNotification("RepairOX test notification", "New alerts will pop up like this.")) {
      toast.error("Could not show a notification", { description: "Check that notifications are allowed for this site." });
    }
  };

  const allowed = perm === "granted";
  return (
    <SettingsPage
      breadcrumbs={[{ label: "Notifications", href: "/settings/notifications/alerts" }, { label: "Desktop Notifications" }]}
      title="Desktop Notifications"
      description="A pop-up on this computer for new bell alerts."
    >
      <SettingsSection
        title="Pop-up notifications"
        description="Only alert types on in Alerts pop up. RepairOX must be open in a tab."
        icon={MonitorSmartphone}
        action={<SettingsStatusPill ok={allowed} okLabel="Allowed in this browser" offLabel={perm === "denied" ? "Blocked in this browser" : perm === "unsupported" ? "Not supported" : "Not allowed yet"} />}
      >
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <SettingsSwitchRow icon={BellRing} title="Show desktop notifications" description="New alerts pop up even when RepairOX is minimised."
            checked={prefs.desktop && allowed} onChange={(v) => void enable(v)} disabled={perm === "unsupported"} />
          <SettingsSwitchRow icon={EyeOff} title="Only when I'm in another tab" description="Skip the pop-up while you are looking at RepairOX; the bell still updates."
            checked={prefs.desktopOnlyWhenHidden} onChange={(v) => setNotificationPrefs({ desktopOnlyWhenHidden: v })} disabled={!prefs.desktop} />
        </div>
        <div className="mt-3">
          <Button variant="outline" size="sm" className="rounded-full" onClick={test} disabled={!allowed}>
            <Send className="h-3.5 w-3.5" /> Send a test notification
          </Button>
        </div>
      </SettingsSection>
      {perm === "denied" && (
        <SettingsNote tone="warn">
          This browser is blocking notifications for RepairOX. Click the lock icon next to the address, set Notifications to Allow, then reload.
        </SettingsNote>
      )}
    </SettingsPage>
  );
}
