/* Company access state — shared by server routes and the browser (no server
   imports). Mirrors the DB function public.org_access_state() (migration 0160):

     ok         the company works normally
     expired    its trial or paid period lapsed (platform setting
                trial_end_behaviour = 'lock'); data is kept, read-only
     suspended  a RepairOX platform admin suspended the company
     missing    the signed-in user has no company                        */

export type CompanyAccessState = "ok" | "expired" | "suspended" | "missing";

/** Error code every server route returns when a company's access has ended. */
export const COMPANY_ACCESS_ENDED = "company_access_ended";

export function companyAccessMessage(state: CompanyAccessState): string {
  switch (state) {
    case "expired":
      return "Your free trial has ended. Your data is safe. Upgrade to keep using RepairOX.";
    case "suspended":
      return "This company account is suspended. Your data is safe. Contact RepairOX support to restore access.";
    case "missing":
      return "Your login is not linked to a company.";
    default:
      return "";
  }
}

/** Whole days left until `iso`, never negative. null when there is no date. */
export function daysUntil(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso) - now;
  if (Number.isNaN(ms)) return null;
  return ms <= 0 ? 0 : Math.ceil(ms / 86_400_000);
}

/** True when a DB / API error means the company's access has ended. */
export function isCompanyAccessError(message: string | null | undefined): boolean {
  return !!message && message.includes(COMPANY_ACCESS_ENDED);
}
