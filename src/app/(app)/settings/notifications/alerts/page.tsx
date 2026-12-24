"use client";
/* Settings → Notifications → Alerts (personal)
   Choose which kinds of alerts reach YOUR topbar bell. Muting only hides them
   for you; nothing changes for anyone else and nothing is deleted. */
import { BellRing, CalendarClock, Target, Truck, BadgePercent, MessagesSquare, ShieldAlert, Bell } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsSwitchRow } from "@/components/settings/settings-page";
import { useSession } from "@/lib/use-session";
import { useEffect } from "react";
import {
  NOTIFICATION_CATEGORIES, bindNotificationPrefsUser, setNotificationPrefs, useNotificationPrefs, type NotificationCategory,
} from "@/lib/notification-prefs";

const ICON: Record<NotificationCategory, React.ComponentType<{ className?: string }>> = {
  followups: CalendarClock, leads: Target, field: Truck, deals: BadgePercent, messages: MessagesSquare, security: ShieldAlert, other: Bell,
};

export default function AlertSettingsPage() {
  const { id: userId } = useSession();
  useEffect(() => { bindNotificationPrefsUser(userId); }, [userId]);
  const prefs = useNotificationPrefs();
  const on = NOTIFICATION_CATEGORIES.length - prefs.muted.length;

  const toggle = (id: NotificationCategory, next: boolean) => {
    setNotificationPrefs({ muted: next ? prefs.muted.filter((m) => m !== id) : [...prefs.muted, id] });
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Notifications", href: "/settings/notifications/alerts" }, { label: "Alerts" }]}
      title="Alerts"
      description="Choose what shows in your bell. Muted alerts also skip desktop pop-ups; saved as you switch."
    >
      <SettingsSection title="Show in my bell" description={`${on} of ${NOTIFICATION_CATEGORIES.length} alert types on`} icon={BellRing}
        action={prefs.muted.length ? (
          <button type="button" onClick={() => setNotificationPrefs({ muted: [] })} className="text-[11.5px] font-semibold text-[#4361EE] hover:underline">Turn all on</button>
        ) : undefined}>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {NOTIFICATION_CATEGORIES.map((c) => (
            <SettingsSwitchRow key={c.id} icon={ICON[c.id]} title={c.label} description={c.description}
              checked={!prefs.muted.includes(c.id)} onChange={(v) => toggle(c.id, v)} />
          ))}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
