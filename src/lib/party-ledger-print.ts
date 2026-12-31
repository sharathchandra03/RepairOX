/* Print + spreadsheet output for a party ledger (customer, supplier or employee). Pure. A4 landscape, ledger-book style. */
import { ledgerMoney, sideBalance, type PartyLedger } from "@/lib/party-ledger";
import { periodLabel, shortDate } from "@/lib/ledger-book";

const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
export type PartyPrintMeta = { company: string; address: string; contact: string; title: string; partyName: string; partyLines: string[]; storeLabel?: string; printedBy: string; period: { from: string; to: string } | null };

export const PARTY_HEADERS = ["Date", "Particulars", "Narration", "Voucher type", "Voucher no.", "Mode", "Debit (Dr)", "Credit (Cr)", "Balance", "Dr/Cr"];
export function partySheetRows(l: PartyLedger): (string | number)[][] {
  const dc = (n: number) => (n >= 0 ? (l.side === "dr" ? "Dr" : "Cr") : (l.side === "dr" ? "Cr" : "Dr"));
  const out: (string | number)[][] = [["", "Opening balance b/f", "", "", "", "", "", "", Math.abs(l.opening), dc(l.opening)]];
  for (const r of l.lines) out.push([r.date, r.particulars, r.narration ?? "", r.voucher, r.no, r.mode ?? "", r.debit || "", r.credit || "", Math.abs(r.balance), dc(r.balance)]);
  out.push(["", "Total for the period", "", "", "", "", l.debit, l.credit, "", ""]);
  out.push(["", "Closing balance c/f", "", "", "", "", "", "", Math.abs(l.closing), dc(l.closing)]);
  return out;
}

export function partyPrintHtml(l: PartyLedger, m: PartyPrintMeta): string {
  const num = (v: number) => (v ? ledgerMoney(v) : "");
  const body = l.lines.map((r) => `<tr class="row">
    <td class="nw">${esc(shortDate(r.date))}</td>
    <td><b>${esc(r.particulars)}</b>${r.narration ? `<div class="sub">${esc(r.narration)}</div>` : ""}</td>
    <td class="nw">${esc(r.voucher)}</td><td class="nw">${esc(r.no)}</td><td class="nw">${esc(r.mode ?? "")}</td>
    <td class="n">${num(r.debit)}</td><td class="n">${num(r.credit)}</td><td class="n nw">${esc(sideBalance(r.balance, l.side))}</td></tr>`).join("");
  const period = m.period && (m.period.from || m.period.to) ? periodLabel(m.period.from || m.period.to, m.period.to || m.period.from) : "All dates";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(m.title)} · ${esc(m.partyName)}</title><style>
  @page { size: A4 landscape; margin: 12mm 10mm 14mm; }
  * { box-sizing: border-box; } body { font: 11px/1.35 "Helvetica Neue", Arial, sans-serif; color: #111; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 8px; }
  h1 { font-size: 17px; margin: 0 0 2px; } .co { font-size: 14px; font-weight: 700; } .muted { color: #555; }
  .meta { text-align: right; } .meta b { font-size: 13px; }
  .sum { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #111; margin-bottom: 8px; }
  .sum div { padding: 5px 8px; border-right: 1px solid #111; } .sum div:last-child { border-right: 0; }
  .sum span { display: block; font-size: 9px; text-transform: uppercase; letter-spacing: .05em; color: #555; } .sum b { font-size: 13px; }
  table { width: 100%; border-collapse: collapse; } thead { display: table-header-group; }
  th { background: #e9ecf5; border: 1px solid #111; padding: 5px 6px; font-size: 9.5px; text-transform: uppercase; letter-spacing: .04em; text-align: left; }
  th.n, td.n { text-align: right; } td { border-left: 1px solid #111; border-right: 1px solid #111; padding: 4px 6px; vertical-align: top; }
  tr { page-break-inside: avoid; } .nw { white-space: nowrap; } .sub { color: #555; font-size: 10px; }
  tr.row td { border-bottom: 1px solid #ddd; } td.r { text-align: right; }
  tr.open td, tr.grand td, tr.close td { border: 1px solid #111; font-weight: 700; padding: 5px 6px; } tr.grand td { background: #e9ecf5; }
  .sign { display: flex; justify-content: space-between; margin-top: 38px; } .sign div { width: 22%; border-top: 1px solid #111; padding-top: 4px; text-align: center; font-size: 10px; }
  .foot { margin-top: 10px; color: #555; font-size: 9.5px; display: flex; justify-content: space-between; }
  </style></head><body>
  <header><div><div class="co">${esc(m.company)}</div>${m.address ? `<div class="muted">${esc(m.address)}</div>` : ""}${m.contact ? `<div class="muted">${esc(m.contact)}</div>` : ""}</div>
  <div class="meta"><h1>${esc(m.title)}</h1><div><b>${esc(m.partyName)}</b></div>${m.partyLines.map((x) => `<div class="muted">${esc(x)}</div>`).join("")}<div class="muted">${esc(period)}${m.storeLabel ? ` · ${esc(m.storeLabel)}` : ""}</div></div></header>
  <div class="sum"><div><span>Opening balance</span><b>${esc(sideBalance(l.opening, l.side))}</b></div><div><span>Total debit</span><b>${ledgerMoney(l.debit)}</b></div><div><span>Total credit</span><b>${ledgerMoney(l.credit)}</b></div><div><span>Closing balance</span><b>${esc(sideBalance(l.closing, l.side))}</b></div></div>
  <table><thead><tr><th>Date</th><th>Particulars</th><th>Voucher</th><th>Vch no.</th><th>Mode</th><th class="n">Debit (₹)</th><th class="n">Credit (₹)</th><th class="n">Balance</th></tr></thead><tbody>
  <tr class="open"><td colspan="7">Opening balance b/f</td><td class="n nw">${esc(sideBalance(l.opening, l.side))}</td></tr>
  ${body || `<tr><td colspan="8" style="text-align:center;padding:18px;border-bottom:1px solid #111">No entries in this period</td></tr>`}
  <tr class="grand"><td colspan="5" class="r">Total for the period</td><td class="n">${ledgerMoney(l.debit)}</td><td class="n">${ledgerMoney(l.credit)}</td><td></td></tr>
  <tr class="close"><td colspan="7">Closing balance c/f</td><td class="n nw">${esc(sideBalance(l.closing, l.side))}</td></tr></tbody></table>
  <div class="sign"><div>Prepared by</div><div>Verified by</div><div>Authorised signatory</div></div>
  <div class="foot"><span>Debit / credit as in the books · Dr = debit balance, Cr = credit balance</span><span>Printed ${esc(new Date().toLocaleString("en-IN"))}${m.printedBy ? ` by ${esc(m.printedBy)}` : ""} · ${l.lines.length} entries</span></div>
  </body></html>`;
}
