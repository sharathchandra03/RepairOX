import { toast } from "@/components/ui/toaster";

/** Digits only, for phone-validity checks. */
export const phoneDigits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

/** A phone is valid when it carries at least 10 digits. */
export const isValidPhone = (v: string | null | undefined) => phoneDigits(v).length >= 10;

/**
 * Shared "mandatory fields" gate for create / edit submit handlers.
 * Pass [label, isMissing] pairs. Returns true when the save may proceed;
 * otherwise shows the standard error toast listing the missing fields and
 * returns false.
 */
export function requireFields(checks: Array<[label: string, missing: boolean]>): boolean {
  const missing = checks.filter(([, m]) => m).map(([l]) => l);
  if (missing.length === 0) return true;
  toast.error("Please fill the mandatory fields", { description: missing.join(", ") });
  return false;
}
