/* Expense line maths. One place, so the form, the table, the view page and the ledger all agree.
   `amount` on an expense is always the GRAND TOTAL (taxable value + GST). */

export interface ExpenseLine {
  id: string;
  /** Link to the expense item master, when the line came from it. */
  itemId?: string;
  name: string;
  qty: number;
  /** Price per unit, before GST. */
  rate: number;
  /** GST % applied to this line. Ignored (treated as 0) when the expense is not "with GST". */
  gstRate: number;
}

export interface ExpenseTotals {
  subtotal: number;
  tax: number;
  total: number;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function lineTaxable(l: Pick<ExpenseLine, "qty" | "rate">): number {
  return r2((Number(l.qty) || 0) * (Number(l.rate) || 0));
}

export function lineTax(l: ExpenseLine, withGst: boolean): number {
  return withGst ? r2(lineTaxable(l) * ((Number(l.gstRate) || 0) / 100)) : 0;
}

export function lineTotal(l: ExpenseLine, withGst: boolean): number {
  return r2(lineTaxable(l) + lineTax(l, withGst));
}

export function expenseTotals(lines: ExpenseLine[], withGst: boolean): ExpenseTotals {
  const subtotal = r2(lines.reduce((n, l) => n + lineTaxable(l), 0));
  const tax = r2(lines.reduce((n, l) => n + lineTax(l, withGst), 0));
  return { subtotal, tax, total: r2(subtotal + tax) };
}

/** Short text for the ledger / table "what was this for": first item names, then "+N more". */
export function summariseLines(lines: ExpenseLine[], fallback = ""): string {
  const names = lines.map((l) => l.name.trim()).filter(Boolean);
  if (names.length === 0) return fallback;
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2} more`;
}

export function newLineId(): string {
  return `ln-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
