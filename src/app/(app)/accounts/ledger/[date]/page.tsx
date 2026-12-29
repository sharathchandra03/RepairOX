import { redirect } from "next/navigation";

/** The per-day screen is now part of the Daily Ledger: open the ledger on that one day. */
export default function LedgerDayRedirect({ params }: { params: { date: string } }) {
  redirect(`/accounts/ledger?from=${encodeURIComponent(params.date)}&to=${encodeURIComponent(params.date)}`);
}
