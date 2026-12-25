/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Supabase browser client.

   Uses the public anon key. Safe to import in client components. All
   privileged writes (creating logins, resetting passwords, editing roles)
   go through server API routes that use the service-role key instead — this
   client only signs users in/out and performs RLS-protected reads.
   ────────────────────────────────────────────────────────────────────────── */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** True when the public env vars are present. When false, the app falls back
 *  to its built-in local (localStorage) behaviour so nothing breaks. */
export const isSupabaseConfigured = Boolean(url && anonKey);

/* "Remember me on this device": remembered sessions live in localStorage and
   survive closing the browser. Otherwise the session lives in sessionStorage
   and ends when the browser/tab session closes. Default is remembered, so
   existing sign-ins keep working. */
const REMEMBER_KEY = "rox-remember-me";
export const REMEMBER_EMAIL_KEY = "rox-remember-email";
export function getRememberMe(): boolean {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(REMEMBER_KEY) !== "0";
}
export function setRememberMe(on: boolean) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(REMEMBER_KEY, on ? "1" : "0");
}
const authStorage = {
  getItem: (k: string) => (typeof window === "undefined" ? null : window.localStorage.getItem(k) ?? window.sessionStorage.getItem(k)),
  setItem: (k: string, v: string) => {
    if (typeof window === "undefined") return;
    if (getRememberMe()) { window.localStorage.setItem(k, v); window.sessionStorage.removeItem(k); }
    else { window.sessionStorage.setItem(k, v); window.localStorage.removeItem(k); }
  },
  removeItem: (k: string) => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(k);
    window.sessionStorage.removeItem(k);
  },
};
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: {
        persistSession: true,
        storage: authStorage,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;
