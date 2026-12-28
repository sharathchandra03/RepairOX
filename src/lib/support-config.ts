/* RepairOX — vendor support channels shown in the topbar "Contact Support" menu.
   Every external channel is optional: set the NEXT_PUBLIC_SUPPORT_* env var to
   turn it on. A channel without a value is hidden (no dead buttons). Report Bug
   and Share An Idea are in-app and always available. */

export const SUPPORT = {
  /** WhatsApp number in international format, digits only (e.g. 919876543210). */
  whatsapp: (process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? "").replace(/\D/g, ""),
  /** Phone number shown/dialled for "Call Us". */
  phone: (process.env.NEXT_PUBLIC_SUPPORT_PHONE ?? "").trim(),
  email: (process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? "").trim(),
  knowledgeBaseUrl: (process.env.NEXT_PUBLIC_SUPPORT_KB_URL ?? "").trim(),
  updatesUrl: (process.env.NEXT_PUBLIC_SUPPORT_UPDATES_URL ?? "").trim(),
  /** Booking link (Calendly / Cal.com / Google Calendar) for the account manager call. */
  bookCallUrl: (process.env.NEXT_PUBLIC_SUPPORT_BOOK_CALL_URL ?? "").trim(),
  accountManager: (process.env.NEXT_PUBLIC_SUPPORT_ACCOUNT_MANAGER ?? "").trim(),
  /** Support hours (India time). Mon-Sat, 10:00 to 19:00. */
  hours: { days: [1, 2, 3, 4, 5, 6], startHour: 10, endHour: 19, label: "Mon-Sat, 10 AM-7 PM IST" },
} as const;

/** True while live support is staffed (evaluated in IST regardless of the user's timezone). */
export function isSupportOnline(now: Date = new Date()): boolean {
  const ist = new Date(now.getTime() + (now.getTimezoneOffset() + 330) * 60_000);
  const { days, startHour, endHour } = SUPPORT.hours;
  return (days as readonly number[]).includes(ist.getDay()) && ist.getHours() >= startHour && ist.getHours() < endHour;
}

export function whatsappLink(text: string): string {
  return `https://wa.me/${SUPPORT.whatsapp}?text=${encodeURIComponent(text)}`;
}
