import { AppShell } from "@/components/layout/app-shell";
import { DashboardSettingsProvider } from "@/lib/dashboard-settings-context";
import { WalkInSoundProvider } from "@/lib/walk-in-notification-sound";
import { WalkInFollowUpWatcher } from "@/components/walk-in/walk-in-followup-watcher";
import { LeadFollowUpWatcher } from "@/components/leads/lead-followup-watcher";
import { CategoryPreloader } from "@/components/category-preloader";
import { NinjaRedirect } from "@/components/ninja/ninja-redirect";
import { CompanyAccessProvider } from "@/components/company/company-access";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <DashboardSettingsProvider>
      <WalkInSoundProvider>
        <NinjaRedirect />
        <CategoryPreloader />
        {/* Global follow-up watcher — fires a toast + bell notification + sound
            when any walk-in follow-up's date/time is crossed, on any page. */}
        <WalkInFollowUpWatcher />
        {/* Global lead follow-up watcher — notifies the follow-up agent / lead
            owner when a scheduled lead follow-up is due or overdue, any page. */}
        <LeadFollowUpWatcher />
        {/* Company trial / suspension state → trial banner + lock screen. */}
        <CompanyAccessProvider>
          <AppShell>{children}</AppShell>
        </CompanyAccessProvider>
      </WalkInSoundProvider>
    </DashboardSettingsProvider>
  );
}
