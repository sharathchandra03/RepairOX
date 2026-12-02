/** Small shared date/label helpers (en-IN). */

/** "2026-03-05" → "Thu, 5 Mar". */
export const dayLabel = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
};

/** Shift a "YYYY-MM" month key by `d` months. */
export const shiftYm = (ym: string, d: number) => {
  const [y, m] = ym.split("-").map(Number);
  const x = new Date(y, m - 1 + d, 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
};

/** Time-of-day bucket (device-local clock):
 *  12:00 am – 12:00 pm → morning · 12:01 pm – 5:00 pm → afternoon · after 5:00 pm → evening. */
function dayPart(d = new Date()): "morning" | "afternoon" | "evening" {
  const m = d.getHours() * 60 + d.getMinutes();
  if (m <= 12 * 60) return "morning";
  if (m <= 17 * 60) return "afternoon";
  return "evening";
}

/** Time-of-day greeting. */
export function greeting() {
  const p = dayPart();
  return p === "morning" ? "Good morning" : p === "afternoon" ? "Good afternoon" : "Good evening";
}

export function greetingEmoji() {
  const p = dayPart();
  return p === "morning" ? "☀️" : p === "afternoon" ? "🌤️" : "🌙";
}

/** "5 Mar 2026, 3:30 pm" (returns the input unchanged if unparsable). */
export function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

/** "5 Mar 2026". */
export function fmtDateShort(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { dateStyle: "medium" });
}

/** "12m ago" / "3h ago" / "2d ago" from an ISO created-at. */
export function getElapsedLabel(createdAt: string): string {
  const mins = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60_000);
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
}

/** "just now" / "5m ago" / "3h ago" / "2d ago" from an epoch-ms timestamp. */
export function timeAgo(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
