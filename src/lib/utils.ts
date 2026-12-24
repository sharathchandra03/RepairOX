import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/* Org money display (Settings → Financial → Currency & Format). The
   StoreSettingsProvider calls setMoneyFormat() whenever the setting loads or
   changes, so every formatINR()/formatMoney() call follows it. Default INR, no
   decimals (the long-standing RepairOX display). */
const MONEY_LOCALE: Record<string, string> = { INR: "en-IN", USD: "en-US", AED: "en-AE", GBP: "en-GB", EUR: "en-IE" };
let moneyCurrency = "INR";
let moneyDecimals = 0;
let moneyFormatter: Intl.NumberFormat | null = null;
export function setMoneyFormat(code: string, decimals: number) {
  const d = decimals === 2 ? 2 : 0;
  if (code === moneyCurrency && d === moneyDecimals && moneyFormatter) return;
  moneyCurrency = MONEY_LOCALE[code] ? code : "INR";
  moneyDecimals = d;
  moneyFormatter = null;
}
/** Format an amount in the organisation's currency. */
export function formatMoney(n: number) {
  if (!moneyFormatter) {
    moneyFormatter = new Intl.NumberFormat(MONEY_LOCALE[moneyCurrency], {
      style: "currency",
      currency: moneyCurrency,
      minimumFractionDigits: moneyDecimals,
      maximumFractionDigits: moneyDecimals,
    });
  }
  return moneyFormatter.format(Number.isFinite(n) ? n : 0);
}
/** Kept name for the 100+ existing call sites — follows the org currency setting. */
export function formatINR(n: number) {
  return formatMoney(n);
}
/** Format with an explicit currency + decimals (used by the settings preview). */
export function formatMoneyWith(n: number, code: string, decimals: number) {
  return new Intl.NumberFormat(MONEY_LOCALE[code] ?? "en-IN", {
    style: "currency", currency: MONEY_LOCALE[code] ? code : "INR",
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  }).format(n);
}

export function formatNumber(n: number) {
  return new Intl.NumberFormat("en-IN").format(n);
}

export function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/**
 * Normalize a phone number into the digits-only form expected by wa.me.
 * - Strips spaces, dashes, brackets and a leading "+".
 * - If the result is a bare 10-digit Indian mobile number, prefixes the
 *   country code (91) so WhatsApp can resolve it.
 * Returns an empty string when there aren't enough digits to be a number.
 */
/* Dial code added in front of a bare 10-digit local number (Settings →
   Integrations → WhatsApp). Published by the StoreSettingsProvider. */
let defaultDialCode = "91";
export function setDefaultDialCode(code: string | null | undefined) {
  const d = (code ?? "").replace(/\D/g, "").slice(0, 4);
  defaultDialCode = d || "91";
}
export function normalizeWhatsAppNumber(raw: string | undefined | null): string {
  if (!raw) return "";
  let digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  // Bare 10-digit local number → add the organisation's dial code.
  if (digits.length === 10) digits = `${defaultDialCode}${digits}`;
  return digits;
}

/**
 * Open a WhatsApp chat for the given number in a new tab/window.
 *
 * Uses the official https://wa.me/ deep link, which WhatsApp automatically
 * resolves to the desktop app / WhatsApp Web on computers and to the WhatsApp
 * mobile app on phones — so the user lands in a chat and can send whatever
 * message they like. When no valid number is provided it opens WhatsApp with
 * just the prefilled text so the user can pick a contact manually.
 *
 * @param phone Raw phone number (any format). Optional.
 * @param message Optional prefilled message text.
 */
export function openWhatsApp(phone?: string | null, message?: string) {
  if (typeof window === "undefined") return;
  const number = normalizeWhatsAppNumber(phone);
  const text = message ? `?text=${encodeURIComponent(message)}` : "";
  const url = number ? `https://wa.me/${number}${text}` : `https://wa.me/${text}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

/** Font size (px) that shrinks as the text gets longer so big numbers always fit. `fitAt` = max chars that still fit at `base`. */
export function fitFontSize(text: string | number, base: number, opts?: { fitAt?: number; min?: number }): number {
  const len = String(text).length, fitAt = opts?.fitAt ?? 4, min = opts?.min ?? Math.round(base * 0.55);
  return len <= fitAt ? base : Math.max(min, Math.round(base * (fitAt / len) * 10) / 10);
}
