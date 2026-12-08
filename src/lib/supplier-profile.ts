/* Supplier profile helpers: GST registration types, Indian states, GSTIN checks, and the shapes of the extra
   contacts / billing addresses / delivery locations a supplier can carry. Pure, no React. */
export const GST_TYPES = [
  "Regular", "Unregistered", "Composition", "Consumer", "Government Entity", "Unknown", "Casual taxable person", "e-Commerce Operators / Platforms",
] as const;
export type GstType = (typeof GST_TYPES)[number];
/** Types that legitimately carry a GSTIN. */
export const gstTypeNeedsNumber = (t?: string) => !!t && !["Unregistered", "Consumer", "Unknown"].includes(t);

/** GST state codes (the first two digits of a GSTIN). */
export const INDIAN_STATES: { code: string; name: string }[] = [
  ["01", "Jammu and Kashmir"], ["02", "Himachal Pradesh"], ["03", "Punjab"], ["04", "Chandigarh"], ["05", "Uttarakhand"], ["06", "Haryana"],
  ["07", "Delhi"], ["08", "Rajasthan"], ["09", "Uttar Pradesh"], ["10", "Bihar"], ["11", "Sikkim"], ["12", "Arunachal Pradesh"],
  ["13", "Nagaland"], ["14", "Manipur"], ["15", "Mizoram"], ["16", "Tripura"], ["17", "Meghalaya"], ["18", "Assam"],
  ["19", "West Bengal"], ["20", "Jharkhand"], ["21", "Odisha"], ["22", "Chhattisgarh"], ["23", "Madhya Pradesh"], ["24", "Gujarat"],
  ["26", "Dadra and Nagar Haveli and Daman and Diu"], ["27", "Maharashtra"], ["29", "Karnataka"], ["30", "Goa"], ["31", "Lakshadweep"],
  ["32", "Kerala"], ["33", "Tamil Nadu"], ["34", "Puducherry"], ["35", "Andaman and Nicobar Islands"], ["36", "Telangana"],
  ["37", "Andhra Pradesh"], ["38", "Ladakh"],
].map(([code, name]) => ({ code, name }));
export const COUNTRIES = ["India", "United States", "United Kingdom", "United Arab Emirates", "Singapore", "China", "Hong Kong", "Japan", "Germany", "Other"];

const GSTIN_RE = /^(\d{2})([A-Z]{5}\d{4}[A-Z])([1-9A-Z])Z([0-9A-Z])$/;
const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Official GSTIN checksum (mod-36 weighted) over the first 14 characters. */
function gstChecksum(g: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GST_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36];
}
export const normGstin = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");
export type GstinCheck = { ok: boolean; reason?: string; state?: string; pan?: string };
export function checkGstin(raw: string): GstinCheck {
  const g = normGstin(raw);
  if (g.length !== 15) return { ok: false, reason: "A GST number has 15 characters" };
  const m = GSTIN_RE.exec(g);
  if (!m) return { ok: false, reason: "This is not in the GST number format" };
  const state = INDIAN_STATES.find((s) => s.code === m[1]);
  if (!state) return { ok: false, reason: "The first two digits are not a valid state code" };
  if (gstChecksum(g) !== g[14]) return { ok: false, reason: "The check character does not match, so there is a typo" };
  return { ok: true, state: state.name, pan: m[2] };
}
/** Pincode: 6 digits, not starting with 0. */
export const isPincode = (s: string) => /^[1-9]\d{5}$/.test(s.trim());
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

export type PartyAddress = {
  id: string; label: string; line1: string; line2: string; pincode: string; city: string; state: string; country: string;
  gstin: string; gstType: string;
};
export type PartyContact = { id: string; name: string; designation: string; email: string; phone: string };
export const newPartyId = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
export const blankAddress = (label = ""): PartyAddress => ({ id: newPartyId("ADR"), label, line1: "", line2: "", pincode: "", city: "", state: "", country: "India", gstin: "", gstType: "Regular" });
export const blankContact = (): PartyContact => ({ id: newPartyId("CON"), name: "", designation: "", email: "", phone: "" });
export const addressLines = (a: Pick<PartyAddress, "line1" | "line2" | "city" | "state" | "pincode" | "country">): string[] =>
  [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(", "), [a.country, a.pincode].filter(Boolean).join(" - ")].filter(Boolean);
