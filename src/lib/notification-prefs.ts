"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — personal notification preferences
   (Settings → Notifications → Alerts / Desktop Notifications).
   Per USER, never per org: each person decides which alerts reach their bell
   and whether the browser shows desktop pop-ups. Stored in localStorage (keyed
   by the user id, instant) and mirrored to the user's own row in
   `dashboard_preferences` (section "notification_prefs") so it follows them to
   another browser. The topbar bell reads it to filter the feed and to fire
   desktop notifications.
   ────────────────────────────────────────────────────────────────────────── */
import { useSyncExternalStore } from "react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import type { AppNotification, NotificationKind } from "@/lib/notifications";

export type NotificationCategory = "followups" | "leads" | "field" | "deals" | "messages" | "security" | "other";

export const NOTIFICATION_CATEGORIES: { id: NotificationCategory; label: string; description: string }[] = [
  { id: "followups", label: "Follow-ups", description: "Lead and walk-in follow-ups that are due or overdue." },
  { id: "leads", label: "Leads", description: "Leads assigned or routed to you, and handoff requests." },
  { id: "field", label: "Field & pickups", description: "Pickup, drop and on-site trips, devices received and ready." },
  { id: "deals", label: "Deals & discounts", description: "Discount approval requests and their answers." },
  { id: "messages", label: "Messages", description: "Lead messages and Team Chat messages from teammates." },
  { id: "security", label: "Security", description: "An employee signed in on a new device." },
  { id: "other", label: "Everything else", description: "Any other system notice." },
];

export function notificationCategory(kind: NotificationKind): NotificationCategory {
  if (kind.endsWith("_followup_due") || kind.endsWith("_followup_overdue")) return "followups";
  if (kind.startsWith("deal_")) return "deals";
  if (kind === "lead_message" || kind === "chat_message") return "messages";
  if (kind === "employee_login") return "security";
  if (kind.startsWith("lead_") || kind === "store_handoff") return "leads";
  if (kind.startsWith("field_") || kind.startsWith("pickup_") || kind.startsWith("drop_") || kind === "device_received" || kind === "repair_done" || kind === "ready_for_drop") return "field";
  return "other";
}

export type NotificationPrefs = {
  /** Categories hidden from the bell (and never shown as desktop pop-ups). */
  muted: NotificationCategory[];
  /** Show a desktop (browser) notification for new alerts. */
  desktop: boolean;
  /** Only pop up when RepairOX is not the tab you are looking at. */
  desktopOnlyWhenHidden: boolean;
};

const DEFAULT_PREFS: NotificationPrefs = { muted: [], desktop: false, desktopOnlyWhenHidden: true };
const SECTION = "notification_prefs";
const LOCAL_PREFIX = "repairox-notification-prefs::";

let userKey = "";
let prefs: NotificationPrefs = DEFAULT_PREFS;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function coerce(raw: unknown): NotificationPrefs {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ids = NOTIFICATION_CATEGORIES.map((c) => c.id);
  return {
    muted: Array.isArray(o.muted) ? (o.muted as unknown[]).filter((x): x is NotificationCategory => ids.includes(x as NotificationCategory)) : [],
    desktop: o.desktop === true,
    desktopOnlyWhenHidden: o.desktopOnlyWhenHidden !== false,
  };
}

async function token(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Point the store at the signed-in user (call when the user id changes). */
export function bindNotificationPrefsUser(userId: string | null | undefined) {
  const key = userId?.trim() || "";
  if (key === userKey) return;
  userKey = key;
  prefs = DEFAULT_PREFS;
  if (typeof window !== "undefined" && key) {
    try { const raw = localStorage.getItem(LOCAL_PREFIX + key); if (raw) prefs = coerce(JSON.parse(raw)); } catch { /* ignore */ }
  }
  emit();
  if (!key) return;
  void (async () => {
    try {
      const t = await token();
      if (!t || key !== userKey) return;
      const res = await fetch(`/api/dashboard-preferences?section=${SECTION}`, { headers: { Authorization: `Bearer ${t}` } });
      if (!res.ok) return;
      const json = await res.json();
      const stored = json?.preferences?.cardOrder?.[0];
      if (key !== userKey || typeof stored !== "string") return;
      prefs = coerce(JSON.parse(stored));
      try { localStorage.setItem(LOCAL_PREFIX + key, JSON.stringify(prefs)); } catch { /* ignore */ }
      emit();
    } catch { /* offline — keep local */ }
  })();
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Update the current user's preferences (saved locally at once, to the server shortly after). */
export function setNotificationPrefs(patch: Partial<NotificationPrefs>) {
  prefs = { ...prefs, ...patch };
  emit();
  if (!userKey) return;
  try { localStorage.setItem(LOCAL_PREFIX + userKey, JSON.stringify(prefs)); } catch { /* ignore */ }
  if (saveTimer) clearTimeout(saveTimer);
  const snapshot = prefs;
  saveTimer = setTimeout(() => {
    void (async () => {
      try {
        const t = await token();
        if (!t) return;
        await fetch("/api/dashboard-preferences", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
          body: JSON.stringify({ section: SECTION, cardOrder: [JSON.stringify(snapshot)] }),
        });
      } catch { /* kept locally */ }
    })();
  }, 400);
}

export function useNotificationPrefs(): NotificationPrefs {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => prefs,
    () => DEFAULT_PREFS,
  );
}

export function isNotificationMuted(n: AppNotification, p: NotificationPrefs): boolean {
  return p.muted.includes(notificationCategory(n.kind));
}

/** Browser support + current permission for desktop notifications. */
export function desktopPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

/** Show one desktop notification. Returns false when not allowed. */
export function showDesktopNotification(title: string, body?: string, onClick?: () => void): boolean {
  if (desktopPermission() !== "granted") return false;
  try {
    const n = new Notification(title, { body, icon: "/favicon.png", tag: `rox-${title}-${body ?? ""}`.slice(0, 120) });
    if (onClick) n.onclick = () => { window.focus(); onClick(); n.close(); };
    return true;
  } catch {
    return false;
  }
}
