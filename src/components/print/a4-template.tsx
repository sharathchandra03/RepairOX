"use client";

import type { PrintDocumentData, PrintDeviceInfo, PrintLineItem, PrintQuotationInfo, PrintCreditNoteInfo } from "@/lib/print-utils";
import { formatPrintCurrency, formatPrintDate, formatPrintTime, formatPrintDateTime } from "@/lib/print-utils";
import { formatWarranty } from "@/lib/mock-data";

/* ─── RepairOX Brand Palette ─────────────────────────────────────────── */
const BRAND = {
  blue: "#1F52D8", // primary RepairOX blue/indigo
  blueDark: "#1743B5",
  navy: "#0F1B3D", // dark navy text
  ink: "#1E293B",
  slate: "#475569",
  slateLight: "#64748B",
  band: "#EAF0FF", // light blue section background
  bandSoft: "#F4F7FF",
  border: "#D7DEEA", // thin borders
  borderSoft: "#E7ECF5",
  white: "#FFFFFF",
  green: "#15803D",
  rose: "#BE123C",
};

/* Keep a block from being split across printed pages. */
const NO_BREAK: React.CSSProperties = {
  breakInside: "avoid",
  pageBreakInside: "avoid",
};

/* ─── A4 Print Template (router) ─────────────────────────────────────── */

export function A4Template({ data }: { data: PrintDocumentData }) {
  if (data.ticket) {
    return <TicketServiceReport data={data} />;
  }
  if (data.quotation) {
    return <QuotationA4 data={data} />;
  }
  if (data.creditNote) {
    return <CreditNoteA4 data={data} />;
  }
  return <InvoiceA4 data={data} />;
}

/* ═══════════════════════════════════════════════════════════════════════
   TICKET — Professional Blue Service Report (single-page-first, A4)
   ═══════════════════════════════════════════════════════════════════════ */

/** Pure-CSS barcode (Code128-style visual). No external lib, deterministic bars. */
function Barcode({ value }: { value: string }) {
  // Deterministic bar widths derived from the value's char codes.
  const seed = value || "0";
  const bars: { w: number; on: boolean }[] = [];
  for (let i = 0; i < seed.length * 4 + 12; i++) {
    const code = seed.charCodeAt(i % seed.length) || 48;
    const w = ((code + i * 7) % 3) + 1; // 1–3px
    bars.push({ w, on: (code + i) % 2 === 0 });
  }
  return (
    <div style={{ display: "flex", alignItems: "flex-end", height: 40, gap: 0 }}>
      {bars.map((b, i) => (
        <div
          key={i}
          style={{
            width: b.w,
            height: "100%",
            backgroundColor: b.on ? BRAND.navy : "transparent",
          }}
        />
      ))}
    </div>
  );
}

/** Small labelled cell used across the info grids. */
function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <span style={{ fontSize: 8, fontWeight: 700, letterSpacing: 0.4, textTransform: "uppercase", color: BRAND.slateLight }}>
        {label}
      </span>
      <span style={{ fontSize: 10.5, fontWeight: 600, color: BRAND.navy, fontFamily: mono ? "ui-monospace, monospace" : undefined, wordBreak: "break-word" }}>
        {value || "—"}
      </span>
    </div>
  );
}

/** Section header bar (icon dot + title) with light-blue band. */
function SectionHead({ title }: { title: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, backgroundColor: BRAND.band, borderBottom: `1px solid ${BRAND.border}`, padding: "5px 10px" }}>
      <span style={{ width: 6, height: 6, borderRadius: 99, backgroundColor: BRAND.blue, display: "inline-block" }} />
      <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", color: BRAND.blue }}>{title}</span>
    </div>
  );
}

function TicketServiceReport({ data }: { data: PrintDocumentData }) {
  const { store, customer, ticket, printTitle } = data;
  const t = ticket!;

  // Diagnostic-report mode: suppress Terms & Warranty, show a highlighted
  // "QC FAILED" banner + a highlighted "Device Condition" box with the typed
  // comment. Presentation only — the underlying ticket data is unchanged.
  const diagnostic = data.diagnostic;

  const isBusiness = t.customerType === "business";
  const createdDate = formatPrintDate(t.createdAt);
  const createdTime = formatPrintTime(t.createdAt);

  // Devices: reuse existing per-device print info; fall back to flat single device.
  const devices: PrintDeviceInfo[] =
    t.devices && t.devices.length > 0
      ? t.devices
      : [
          {
            id: "d0",
            brand: t.device || "",
            model: t.model || "",
            serial: t.serial || "",
            serialLabel: t.serialLabel || "IMEI / Serial",
            issue: t.issue || "",
            service: t.service || "",
            technician: t.technician || "",
            priority: t.priority || "",
            status: t.status || "",
            warranty: t.warranty || "",
            deviceColour: t.devices?.[0]?.deviceColour || "",
            parts: t.parts || [],
            estimate: t.amount || 0,
            accessories: "",
            notes: "",
            failedQC: [],
          },
        ];

  // Build the itemized table rows grouped strictly by device so the print
  // reads DEVICE → details → failed QC → its parts → device subtotal, then a
  // final grand total. Every part stays under its own device (from the
  // device_id → parts relationship in the data) — parts are NEVER merged into a
  // single generic list. Rows are a small discriminated union so each kind
  // renders with the right layout while sharing the same 8-column table.
  type BaseRow = {
    idx?: number;
    name: string;
    tag?: string;
    descLines: { label?: string; value: string; strong?: boolean }[];
    qty: number;
    price: number;
    discount: number;
    tax: number;
    total: number;
  };
  type Row =
    | ({ kind: "device" } & BaseRow)
    | ({ kind: "part" } & BaseRow)
    | { kind: "qc"; items: string[] }
    | { kind: "subtotal"; label: string; total: number }
    | { kind: "grand"; label: string; total: number };

  const gstOn = !!(t.sgst && t.sgst > 0) || !!(t.cgst && t.cgst > 0) || !!(t.gstRate && t.gstRate > 0);
  const multiDevice = devices.length > 1;

  const rows: Row[] = [];
  let rowNo = 0;
  let lineSubtotalSum = 0;
  let discountSum = 0;

  devices.forEach((dev, dIdx) => {
    const deviceLabel = [dev.brand, dev.model].filter(Boolean).join(" ") || dev.brand || dev.model || "Device";
    const partsSum = (dev.parts || []).reduce((s, p) => s + p.total, 0);
    const deviceLine = Math.max(dev.estimate - partsSum, 0);

    // Main device row — carries the COMPLETE device information inside the
    // Description cell (no separate Device Details section exists).
    const descLines: BaseRow["descLines"] = [];
    if (dev.brand) descLines.push({ label: "Brand", value: dev.brand });
    if (dev.model) descLines.push({ label: "Model", value: dev.model });
    if (dev.serial) descLines.push({ label: dev.serialLabel || "IMEI / Serial", value: dev.serial });
    if (dev.deviceColour) descLines.push({ label: "Colour", value: dev.deviceColour });
    if (dev.issue) descLines.push({ label: "Issue", value: dev.issue });
    if (dev.service && dev.service !== dev.issue) descLines.push({ label: "Service", value: dev.service });
    if (dev.technician) descLines.push({ label: "Technician", value: dev.technician });
    if (dev.priority) descLines.push({ label: "Priority", value: String(dev.priority).replace(/_/g, " ") });
    if (dev.status) descLines.push({ label: "Status", value: String(dev.status).replace(/_/g, " ") });
    if (dev.warranty) descLines.push({ label: "Warranty", value: formatWarranty(undefined, undefined, dev.warranty) });
    if (t.dueDate) descLines.push({ label: "Due Date", value: formatPrintDateTime(t.dueDate) });
    if (dev.accessories) descLines.push({ label: "Accessories", value: dev.accessories });
    if (dev.notes) descLines.push({ label: "Notes", value: dev.notes });

    rowNo += 1;
    rows.push({
      kind: "device",
      idx: rowNo,
      // Prefix multi-device rows with "Device N —" so each block is instantly
      // attributable to a device; single-device tickets keep the clean label.
      name: multiDevice ? `Device ${dIdx + 1} — ${deviceLabel}` : deviceLabel,
      tag: dev.issue ? "DIAGNOSIS" : dev.service || undefined,
      descLines,
      qty: 1,
      price: deviceLine,
      discount: 0,
      tax: 0,
      total: deviceLine,
    });
    lineSubtotalSum += deviceLine;

    // Failed QC for THIS device — only checks marked FAIL. Omitted entirely
    // when the device has none, so passed/skipped/pending never print.
    if (dev.failedQC && dev.failedQC.length > 0) {
      rows.push({ kind: "qc", items: dev.failedQC });
    }

    // Parts rows for this device (device_id → parts relationship). Skipped
    // when the device has no assigned parts (no empty parts section).
    (dev.parts || []).forEach((p: PrintLineItem) => {
      rowNo += 1;
      rows.push({
        kind: "part",
        idx: rowNo,
        name: p.name,
        descLines: p.description ? [{ value: p.description }] : [],
        qty: p.qty,
        price: p.price,
        discount: p.discount || 0,
        total: p.total,
        tax: 0,
      });
      lineSubtotalSum += p.total;
      discountSum += p.discount || 0;
    });

    // Per-device subtotal = device service line + its parts.
    rows.push({
      kind: "subtotal",
      label: multiDevice ? `Device ${dIdx + 1} Subtotal` : "Device Subtotal",
      total: deviceLine + partsSum,
    });
  });

  // Final in-table Grand Total row — only for multi-device tickets, where the
  // per-device subtotals need summing. Single-device tickets already show the
  // full total in the Price Breakdown box below, so an extra in-table grand
  // total would be redundant there.
  if (multiDevice) {
    rows.push({ kind: "grand", label: "Grand Total", total: lineSubtotalSum });
  }

  // Summary values — all from real saved ticket data. No dummy fill.
  const subtotal = lineSubtotalSum || t.amount || 0;
  const discountTotal = discountSum;
  const sgst = t.sgst || 0;
  const cgst = t.cgst || 0;
  const grandTotal = t.amount || subtotal;
  const totalPaid = 0; // tickets do not store partial payments; real value is 0 until invoiced
  const due = Math.max(grandTotal - totalPaid, 0);

  // GST column header text
  const gstHeader = gstOn ? `CGST ${t.cgstRate ?? 0}%` : "TAX";
  const priceHeader = `PRICE`;

  return (
    <div
      className="a4-page"
      style={{
        width: "210mm",
        minHeight: "297mm",
        margin: "0 auto",
        backgroundColor: BRAND.white,
        color: BRAND.navy,
        fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        fontSize: 11,
        lineHeight: 1.4,
        boxShadow: "0 1px 4px rgba(0,0,0,0.12)",
        position: "relative",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* content wrapper with padding, footer sits flush at bottom */}
      <div className="ticket-print-body" style={{ padding: "9mm 12mm 2mm", flex: 1 }}>
        {/* ══ HEADER ══ */}
        <header data-pdf-atomic style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, paddingBottom: 10, borderBottom: `2px solid ${BRAND.blue}` }}>
          {/* LEFT: store branding */}
          <div style={{ display: "flex", gap: 13, alignItems: "flex-start", maxWidth: "58%" }}>
            {store.logo ? (
              <img src={store.logo} alt="Logo" style={{ height: 56, width: 56, objectFit: "contain" }} />
            ) : null}
            <div>
              <div style={{ fontSize: 15, fontWeight: 800, color: BRAND.blue, lineHeight: 1.1 }}>{store.storeName}</div>
              {store.alternateName ? (
                <div style={{ fontSize: 9, color: BRAND.slateLight, fontWeight: 600 }}>{store.alternateName}</div>
              ) : null}
              <div style={{ marginTop: 5, fontSize: 9.5, color: BRAND.slate, display: "flex", flexDirection: "column", gap: 1.5 }}>
                {store.fullAddress ? <span>{store.fullAddress}</span> : null}
                {store.phone ? <span>{store.phone}{store.mobile && store.mobile !== store.phone ? ` · ${store.mobile}` : ""}</span> : null}
                {store.email ? <span>{store.email}</span> : null}
                {store.website ? <span style={{ color: BRAND.blue, fontWeight: 600 }}>{store.website}</span> : null}
              </div>
              {(store.registrationNumber || store.hsnCode) ? (
                <div style={{ marginTop: 5, fontSize: 9, fontWeight: 700, color: BRAND.navy, display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {store.registrationNumber ? <span>GSTIN: {store.registrationNumber}</span> : null}
                  {store.hsnCode ? <span>HSN CODE: {store.hsnCode}</span> : null}
                </div>
              ) : null}
            </div>
          </div>

          {/* RIGHT: document identity — "Service Report" for tickets,
              "Repair Estimate" for estimate records (driven by printTitle). */}
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 0.5, color: BRAND.navy, textTransform: "uppercase" }}>{printTitle}</div>
            {/* Date · Time · Retail/Business — pulled up right under the title */}
            <div style={{ marginTop: 4, display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, fontSize: 9, color: BRAND.slate }}>
              <span>{createdDate} · {createdTime}</span>
              <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 4, fontSize: 8.5, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", backgroundColor: isBusiness ? "#FEF3C7" : BRAND.band, color: isBusiness ? "#92400E" : BRAND.blue, border: `1px solid ${isBusiness ? "#FCD34D" : BRAND.border}` }}>
                {isBusiness ? "Business / GST" : "Retail"}
              </span>
            </div>
            <div style={{ marginTop: 6, backgroundColor: BRAND.blue, color: BRAND.white, borderRadius: 8, padding: "6px 14px", display: "inline-block", textAlign: "left", minWidth: 150 }}>
              <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", opacity: 0.85 }}>Ticket Number</div>
              <div style={{ fontSize: 15, fontWeight: 800, lineHeight: 1.1 }}>{t.ticketId}</div>
            </div>
            <div style={{ marginTop: 6, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
              <Barcode value={t.ticketId} />
              <div style={{ fontSize: 9, fontWeight: 600, color: BRAND.navy, letterSpacing: 1 }}>{t.ticketId}</div>
            </div>
          </div>
        </header>

        {/* ══ DIAGNOSTIC: HIGHLIGHTED "QC FAILED" BANNER ══
             Rendered only in diagnostic mode. Reuses the rose/red QC-failed
             colour language already used by the per-device QC band so the
             document stays within the shared palette. */}
        {diagnostic ? (
          <div
            data-pdf-atomic
            style={{
              marginTop: 9,
              backgroundColor: "#FEF2F2",
              border: `1.5px solid ${BRAND.rose}`,
              borderRadius: 8,
              padding: "9px 14px",
              display: "flex",
              alignItems: "center",
              gap: 10,
              ...NO_BREAK,
            }}
          >
            <span
              style={{
                display: "inline-block",
                padding: "3px 10px",
                borderRadius: 5,
                backgroundColor: BRAND.rose,
                color: BRAND.white,
                fontSize: 11,
                fontWeight: 800,
                letterSpacing: 1,
                textTransform: "uppercase",
              }}
            >
              QC Failed
            </span>
            <span style={{ fontSize: 10, fontWeight: 700, color: "#991B1B", letterSpacing: 0.3 }}>
              This device did not pass quality-control inspection. See the device condition noted below.
            </span>
          </div>
        ) : null}

        {/* ══ CUSTOMER + TICKET INFO ══ */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.35fr", gap: 10, marginTop: 9 }}>
          {/* CUSTOMER DETAILS */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden" }}>
            <SectionHead title="Customer Details" />
            <div style={{ padding: "7px 10px", display: "flex", flexDirection: "column", gap: 5 }}>
              <Field label="Name" value={customer.name} />
              {customer.company ? <Field label="Company" value={customer.company} /> : null}
              {customer.phone ? <Field label="Phone" value={customer.phone} /> : null}
              {customer.email ? <Field label="Email" value={customer.email} /> : null}
              {customer.address ? <Field label="Address" value={customer.address} /> : null}
              {isBusiness && t.gstNumber ? <Field label="GST Number" value={t.gstNumber} mono /> : null}
            </div>
          </div>

          {/* TICKET INFORMATION */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden" }}>
            <SectionHead title="Ticket Information" />
            <div style={{ padding: "7px 10px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 14px" }}>
              <Field label="Ticket Number" value={t.ticketId} />
              <Field label="Due On" value={t.dueDate ? formatPrintDateTime(t.dueDate) : "—"} />
              <Field label="Created" value={`${createdDate} (${createdTime})`} />
              <Field label="Status" value={String(t.status || "").replace(/_/g, " ") || "—"} />
              <Field label="Technician" value={t.technician || "Unassigned"} />
              <Field label="Priority" value={t.priority || "Normal"} />
            </div>
          </div>
        </div>

        {/* ══ DEVICE / SERVICE TABLE ══
             table-layout: fixed + colgroup percentages guarantee identical
             column widths in the browser preview AND the printed/PDF output,
             preventing text columns from collapsing and wrapping word-by-word. */}
        <div style={{ marginTop: 9, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: 10 }}>
            <colgroup>
              <col style={{ width: "4%" }} />
              <col style={{ width: "17%" }} />
              <col style={{ width: "35%" }} />
              <col style={{ width: "6%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "7%" }} />
              <col style={{ width: "11%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: BRAND.blue, color: BRAND.white }}>
                <th style={thStyle("center")}>#</th>
                <th style={thStyle("left")}>Item / Service</th>
                <th style={thStyle("left")}>Description</th>
                <th style={thStyle("center")}>Qty</th>
                <th style={thStyle("right")}>{priceHeader}</th>
                <th style={thStyle("right")}>Disc.</th>
                <th style={thStyle("right")}>{gstHeader}</th>
                <th style={thStyle("right")}>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                // Failed-QC sub-row: a single band listing only the checks that
                // FAILED for the device above it. Spans the remaining columns so
                // it reads as a grouped sub-item, not a priced line.
                if (r.kind === "qc") {
                  return (
                    <tr key={i} data-pdf-atomic style={{ backgroundColor: "#FEF2F2", verticalAlign: "top", ...NO_BREAK }}>
                      <td style={tdStyle("center")} />
                      <td style={{ ...tdStyle("left"), whiteSpace: "nowrap" }}>
                        <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: 0.3, textTransform: "uppercase", color: "#B91C1C" }}>QC — Failed</div>
                      </td>
                      <td style={tdStyle("left")} colSpan={6}>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 14px" }}>
                          {r.items.map((it, qi) => (
                            <span key={qi} style={{ fontSize: 9.3, color: "#991B1B", lineHeight: 1.35 }}>
                              <span style={{ fontWeight: 800 }}>• </span>{it}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                }

                // Per-device subtotal and final grand total rows. Both span the
                // left columns and show a single figure in the Total column,
                // keeping the 8-column grid intact.
                if (r.kind === "subtotal" || r.kind === "grand") {
                  const isGrand = r.kind === "grand";
                  return (
                    <tr key={i} data-pdf-atomic style={{ backgroundColor: isGrand ? BRAND.band : BRAND.bandSoft, ...NO_BREAK }}>
                      <td style={tdStyle("center")} />
                      <td
                        style={{ ...tdStyle("right"), fontWeight: 800, color: BRAND.navy, fontSize: isGrand ? 10.5 : 10, textTransform: "uppercase", letterSpacing: 0.3 }}
                        colSpan={6}
                      >
                        {r.label}
                      </td>
                      <td style={{ ...tdStyle("right"), fontWeight: 800, color: isGrand ? BRAND.blue : BRAND.navy, fontSize: isGrand ? 11 : 10 }}>
                        {formatPrintCurrency(r.total)}
                      </td>
                    </tr>
                  );
                }

                // Device header row + part rows share the same priced layout.
                const isDevice = r.kind === "device";
                return (
                  <tr key={i} data-pdf-atomic style={{ backgroundColor: isDevice ? BRAND.white : BRAND.bandSoft, verticalAlign: "top", ...NO_BREAK }}>
                    <td style={tdStyle("center")}>{r.idx}</td>
                    <td style={tdStyle("left")}>
                      <div style={{ fontWeight: 700, color: BRAND.navy }}>{r.name}</div>
                      {r.tag ? <div style={{ fontSize: 9, fontWeight: 700, color: BRAND.blue, marginTop: 2 }}>{r.tag}</div> : null}
                    </td>
                    <td style={tdStyle("left")}>
                      {r.descLines.length > 0 ? (
                        <div
                          style={
                            r.descLines.length > 3
                              ? { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1.5px 14px" }
                              : { display: "flex", flexDirection: "column", gap: 1.5 }
                          }
                        >
                          {r.descLines.map((d, di) => (
                            <div key={di} style={{ fontSize: 9.3, color: BRAND.ink, lineHeight: 1.35 }}>
                              {d.label ? <span style={{ fontWeight: 700, color: BRAND.navy }}>{d.label}: </span> : null}
                              <span>{d.value}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span style={{ color: BRAND.slateLight }}>—</span>
                      )}
                    </td>
                    <td style={tdStyle("center")}>{r.qty}</td>
                    <td style={tdStyle("right")}>{formatPrintCurrency(r.price)}</td>
                    <td style={tdStyle("right")}>{r.discount > 0 ? formatPrintCurrency(r.discount) : formatPrintCurrency(0)}</td>
                    <td style={tdStyle("right")}>{formatPrintCurrency(r.tax)}</td>
                    <td style={{ ...tdStyle("right"), fontWeight: 800, color: BRAND.navy }}>{formatPrintCurrency(r.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* ══ DIAGNOSTIC: HIGHLIGHTED "DEVICE CONDITION" BOX ══
             The typed QC/condition notes — the justification of the diagnostic
             report. Highlighted (rose) so it reads as the key finding. */}
        {diagnostic ? (
          <div data-pdf-atomic style={{ marginTop: 9, border: `1.5px solid ${BRAND.rose}`, borderRadius: 8, overflow: "hidden", ...NO_BREAK }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, backgroundColor: "#FEE2E2", borderBottom: `1px solid ${BRAND.rose}`, padding: "5px 10px" }}>
              <span style={{ width: 6, height: 6, borderRadius: 99, backgroundColor: BRAND.rose, display: "inline-block" }} />
              <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", color: BRAND.rose }}>Device Condition</span>
            </div>
            <div style={{ padding: "8px 12px", backgroundColor: "#FFF7F7" }}>
              <div style={{ fontSize: 10, color: BRAND.ink, lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {diagnostic.comment?.trim() ? diagnostic.comment : "—"}
              </div>
            </div>
          </div>
        ) : null}

        {/* ══ DIAGNOSTIC: TERMS & CONDITIONS (in place of price details) ══
             A diagnostic report carries NO price/amount details. In place of the
             Service Summary + Price Breakdown block, it renders a diagnostic-only
             Terms & Conditions box carrying the text typed/defaulted on the entry
             page. */}
        {diagnostic ? (
          diagnostic.terms?.trim() ? (
            <div data-pdf-atomic style={{ marginTop: 9, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", ...NO_BREAK }}>
              <SectionHead title="Terms & Conditions" />
              <div style={{ padding: "5px 12px" }}>
                <TwoColList text={diagnostic.terms} />
              </div>
            </div>
          ) : null
        ) : (
        /* ══ SUPPORTING INFO + SUMMARY (side-by-side) ══
             All device info lives in the Item/Service table above; the space to
             the LEFT of the Price Breakdown is used for a compact recap so it is
             not wasted. */
        <div data-pdf-atomic style={{ display: "grid", gridTemplateColumns: "1.25fr 1fr", gap: 10, marginTop: 9, alignItems: "stretch", ...NO_BREAK }}>
          {/* LEFT: compact supporting info — stretches to match Price Breakdown height */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <SectionHead title="Service Summary" />
            <div style={{ padding: "7px 12px", display: "flex", flexDirection: "column", gap: 5, flex: 1 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px" }}>
                <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                  <span style={{ fontWeight: 700, color: BRAND.navy }}>Devices: </span>{devices.length}
                </span>
                <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                  <span style={{ fontWeight: 700, color: BRAND.navy }}>Line Items: </span>{rows.filter((r) => r.kind === "device" || r.kind === "part").length}
                </span>
                {t.priority ? (
                  <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                    <span style={{ fontWeight: 700, color: BRAND.navy }}>Priority: </span>
                    {String(t.priority).replace(/_/g, " ")}
                  </span>
                ) : null}
                {t.status ? (
                  <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                    <span style={{ fontWeight: 700, color: BRAND.navy }}>Status: </span>
                    {String(t.status).replace(/_/g, " ")}
                  </span>
                ) : null}
              </div>
              {/* Per-device one-line recap (Brand Model — Status · Warranty) */}
              <div style={{ display: "flex", flexDirection: "column", gap: 2.5, borderTop: `1px solid ${BRAND.borderSoft}`, paddingTop: 5 }}>
                {devices.map((dev, di) => {
                  const name = [dev.brand, dev.model].filter(Boolean).join(" ") || "Device";
                  const bits = [
                    dev.serial ? `${dev.serialLabel || "IMEI"} ${dev.serial}` : "",
                    dev.status ? String(dev.status).replace(/_/g, " ") : "",
                    dev.warranty ? formatWarranty(undefined, undefined, dev.warranty) : "",
                  ].filter(Boolean);
                  return (
                    <div key={dev.id || di} style={{ fontSize: 9, color: BRAND.slate, lineHeight: 1.35 }}>
                      <span style={{ fontWeight: 700, color: BRAND.navy }}>{name}</span>
                      {bits.length ? <span> — {bits.join(" · ")}</span> : null}
                    </div>
                  );
                })}
              </div>
              {/* Aggregated accessories/notes when present */}
              {(() => {
                const accessories = devices.map((d) => d.accessories).filter(Boolean).join("; ");
                const notes = devices.map((d) => d.notes).filter(Boolean).join("; ");
                return (
                  <>
                    {accessories ? (
                      <div style={{ fontSize: 9, color: BRAND.slate, borderTop: `1px solid ${BRAND.borderSoft}`, paddingTop: 5 }}>
                        <span style={{ fontWeight: 700, color: BRAND.navy }}>Accessories: </span>{accessories}
                      </div>
                    ) : null}
                    {notes ? (
                      <div style={{ fontSize: 9, color: BRAND.slate, borderTop: accessories ? "none" : `1px solid ${BRAND.borderSoft}`, paddingTop: accessories ? 0 : 5 }}>
                        <span style={{ fontWeight: 700, color: BRAND.navy }}>Notes: </span>{notes}
                      </div>
                    ) : null}
                  </>
                );
              })()}
            </div>
          </div>

          {/* RIGHT: Price Breakdown — same top & bottom edges as Service Summary */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <div style={{ padding: "9px 12px", display: "flex", flexDirection: "column", gap: 5, flex: 1 }}>
              <SummaryRow label="Sub Total" value={formatPrintCurrency(subtotal)} />
              <SummaryRow label="Discount" value={formatPrintCurrency(discountTotal)} />
              {gstOn ? (
                <>
                  <SummaryRow label={`SGST @${t.sgstRate ?? 0}%`} value={formatPrintCurrency(sgst)} />
                  <SummaryRow label={`CGST @${t.cgstRate ?? 0}%`} value={formatPrintCurrency(cgst)} />
                </>
              ) : null}
              <div style={{ borderTop: `1px dashed ${BRAND.border}`, margin: "2px 0" }} />
              <SummaryRow label="Total" value={formatPrintCurrency(grandTotal)} strong accent />
              <SummaryRow label="Total Paid" value={formatPrintCurrency(totalPaid)} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", backgroundColor: BRAND.band, borderTop: `1px solid ${BRAND.border}`, padding: "8px 12px" }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: BRAND.navy }}>Due</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: BRAND.blue }}>{formatPrintCurrency(due)}</span>
            </div>
          </div>
        </div>
        )}

        {/* ══ TERMS & CONDITIONS ══ (omitted in diagnostic mode — the diagnostic
             report renders its OWN Terms box above, in place of the price block) */}
        {!diagnostic && data.termsAndConditions ? (
          <div data-pdf-atomic style={{ marginTop: 8, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", ...NO_BREAK }}>
            <SectionHead title="Terms & Conditions" />
            <div style={{ padding: "5px 12px" }}>
              <TwoColList text={data.termsAndConditions} />
            </div>
          </div>
        ) : null}

        {/* ══ WARRANTY INFORMATION ══ */}
        {!diagnostic && data.warrantyText ? (
          <div data-pdf-atomic style={{ marginTop: 7, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", ...NO_BREAK }}>
            <SectionHead title="Warranty Information" />
            <div style={{ padding: "5px 12px" }}>
              <WarrantyBlock text={data.warrantyText} />
            </div>
          </div>
        ) : null}

        {/* ══ SIGNATURES ══ */}
        <div data-pdf-atomic data-pdf-keep-with-next style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 40, marginTop: 8, marginBottom: 5, breakBefore: "avoid", pageBreakBefore: "avoid", ...NO_BREAK }}>
          <div>
            <div style={{ borderBottom: `1px solid ${BRAND.slate}`, height: 20 }} />
            <div style={{ fontSize: 9, color: BRAND.slate, marginTop: 3 }}>Customer Confirmation</div>
          </div>
          <div>
            <div style={{ borderBottom: `1px solid ${BRAND.slate}`, height: 20 }} />
            <div style={{ fontSize: 9, color: BRAND.slate, marginTop: 3 }}>
              Authorized Signatory{t.technician ? ` (${t.technician})` : ` (On Behalf of ${store.storeName})`}
            </div>
          </div>
        </div>
      </div>

      {/* ══ FOOTER (flush to bottom) — kept with the signatures on the final page ══ */}
      <footer data-pdf-atomic style={{ backgroundColor: BRAND.blue, color: BRAND.white, textAlign: "center", padding: "5px 12px", fontSize: 10.5, fontWeight: 700, letterSpacing: 0.4, breakBefore: "avoid", pageBreakBefore: "avoid", ...NO_BREAK }}>
        {data.printFooter || "Thank you for choosing RepairOX!"}
      </footer>
    </div>
  );
}

/* ─── Ticket sub-helpers ─────────────────────────────────────────────── */

function thStyle(align: "left" | "center" | "right"): React.CSSProperties {
  return {
    textAlign: align,
    padding: "6px 5px",
    fontSize: 8,
    fontWeight: 800,
    letterSpacing: 0.2,
    textTransform: "uppercase",
    borderRight: "1px solid rgba(255,255,255,0.18)",
    whiteSpace: "nowrap",
    overflow: "hidden",
  };
}

function tdStyle(align: "left" | "center" | "right"): React.CSSProperties {
  return {
    textAlign: align,
    padding: "5px 7px",
    fontSize: 9.5,
    lineHeight: 1.3,
    color: BRAND.ink,
    borderTop: `1px solid ${BRAND.borderSoft}`,
    borderRight: `1px solid ${BRAND.borderSoft}`,
    // Numeric columns (right/center aligned) must never wrap mid-number.
    whiteSpace: align === "left" ? "normal" : "nowrap",
    overflowWrap: align === "left" ? "break-word" : "normal",
    wordBreak: "normal",
  };
}

function SummaryRow({ label, value, strong, accent }: { label: string; value: string; strong?: boolean; accent?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <span style={{ fontSize: strong ? 11 : 10, fontWeight: strong ? 800 : 500, color: accent ? BRAND.blue : BRAND.slate }}>{label}</span>
      <span style={{ fontSize: strong ? 11.5 : 10, fontWeight: strong ? 800 : 600, color: accent ? BRAND.blue : BRAND.navy }}>{value}</span>
    </div>
  );
}

/** Splits a numbered/multiline terms block into two balanced, compact columns. */
function TwoColList({ text }: { text: string }) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const mid = Math.ceil(lines.length / 2);
  const cols = [lines.slice(0, mid), lines.slice(mid)];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 20px" }}>
      {cols.map((col, ci) => (
        <div key={ci} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {col.map((line, li) => (
            <div key={li} style={{ fontSize: 8.8, color: BRAND.slate, lineHeight: 1.35 }}>{line}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Warranty block — parses the configured warranty text into labelled groups
 * (e.g. "WARRANTY COVERAGE", "CLAIM PROCEDURE", "WARRANTY IS VOID IF") and lays
 * the first groups side-by-side across two columns to save vertical space.
 * Preserves all original text; only reorganizes it horizontally.
 */
function WarrantyBlock({ text }: { text: string }) {
  type Group = { heading?: string; items: string[] };
  const groups: Group[] = [];
  let current: Group | null = null;

  text.split("\n").forEach((raw) => {
    const line = raw.trim();
    if (!line) return;
    // A heading is a non-bullet line ending with ":" (e.g. "CLAIM PROCEDURE:")
    const isHeading = /:$/.test(line) && !/^[-*•]/.test(line);
    if (isHeading) {
      current = { heading: line.replace(/:$/, ""), items: [] };
      groups.push(current);
    } else {
      const item = line.replace(/^[-*•]\s*/, "");
      if (!current) {
        current = { items: [] };
        groups.push(current);
      }
      current.items.push(item);
    }
  });

  // If parsing produced no headings, fall back to a simple 2-column list.
  const hasHeadings = groups.some((g) => g.heading);
  if (!hasHeadings) {
    return <TwoColList text={text} />;
  }

  const GroupView = ({ g }: { g: Group }) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {g.heading ? (
        <div style={{ fontSize: 8.5, fontWeight: 800, letterSpacing: 0.3, textTransform: "uppercase", color: BRAND.blue }}>{g.heading}</div>
      ) : null}
      {g.items.map((it, i) => (
        <div key={i} style={{ fontSize: 8.8, color: BRAND.slate, lineHeight: 1.35, display: "flex", gap: 4 }}>
          <span style={{ color: BRAND.blue, flexShrink: 0 }}>•</span>
          <span style={{ wordBreak: "break-word" }}>{it}</span>
        </div>
      ))}
    </div>
  );

  // Lay all groups across a horizontal grid so the third group
  // (e.g. "WARRANTY IS VOID IF") uses the unused right-side space instead of
  // stacking vertically. Columns adapt to the number of groups (max 3).
  const cols = Math.min(groups.length, 3) || 1;

  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: "6px 18px", alignItems: "start" }}>
      {groups.map((g, i) => (
        <GroupView key={i} g={g} />
      ))}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   INVOICE — SAME RepairOX blue A4 template as the Ticket Service Report,
   populated with Invoice data + calculations. "Ticket template + Invoice data."
   ═══════════════════════════════════════════════════════════════════════ */

const INVOICE_STATUS_STYLE: Record<string, { label: string; bg: string; color: string; border: string }> = {
  paid: { label: "Paid", bg: "#DCFCE7", color: "#166534", border: "#86EFAC" },
  overdue: { label: "Overdue", bg: "#FEF2F2", color: "#991B1B", border: "#FCA5A5" },
  partial: { label: "Partial", bg: "#FFFBEB", color: "#92400E", border: "#FCD34D" },
  due: { label: "Due", bg: "#FFFBEB", color: "#92400E", border: "#FCD34D" },
};

function InvoiceA4({ data }: { data: PrintDocumentData }) {
  const { store, customer, invoice, printTitle } = data;
  const inv = invoice!;

  const isBusiness = inv.invoiceType === "business";
  const createdDate = formatPrintDate(inv.createdAt);
  const createdTime = formatPrintTime(inv.createdAt);
  // When money has actually been returned, the STATUS pill becomes a RED
  // "Partially/Fully Refunded" pill — everywhere the status is printed (header
  // pill + the "Status" field). DERIVED from refund records; the invoice's
  // financial status/totals are never rewritten (the red refund annotation band
  // below still prints too).
  const refunded = inv.refundStatus === "partially_refunded" || inv.refundStatus === "fully_refunded";
  const refundStatusInfo = {
    label: inv.refundStatus === "fully_refunded" ? "Fully Refunded" : "Partially Refunded",
    bg: "#FEF2F2", color: "#B42318", border: "#FDA29B",
  };
  const statusInfo = refunded ? refundStatusInfo : (INVOICE_STATUS_STYLE[inv.status] || INVOICE_STATUS_STYLE.due);
  // A Proforma is a NON-financial commercial document — its print MUST NOT show
  // any financial status label (Paid/Sent/Overdue/Draft) that would imply it is
  // a payable/paid invoice (spec §17). We suppress every status pill/field and
  // the payment/balance rows for proformas.
  const isProformaDoc = (inv.documentType ?? "invoice") === "proforma";

  // GST is shown only when tax is actually applied.
  const sgst = inv.sgst || 0;
  const cgst = inv.cgst || 0;
  const gstOn = sgst > 0 || cgst > 0 || (inv.tax || 0) > 0;

  /* ── Build itemized rows (mirrors the ticket table structure) ──
     Multi-device invoices → one row per device (details in Description) plus a
     row per part. Flat invoices → one row per line item. */
  type Row = {
    idx: number;
    name: string;
    tag?: string;
    descLines: { label?: string; value: string }[];
    qty: number;
    price: number;
    discount: number;
    tax: number;
    total: number;
  };
  const rows: Row[] = [];
  let rowNo = 0;

  if (inv.devices && inv.devices.length > 0) {
    inv.devices.forEach((dev) => {
      const deviceLabel = [dev.brand, dev.model].filter(Boolean).join(" ") || "Device";
      const partsSum = (dev.parts || []).reduce((s, p) => s + p.total, 0);
      const deviceLine = Math.max((dev.subtotal || 0) - partsSum, 0);

      const descLines: Row["descLines"] = [];
      if (dev.brand) descLines.push({ label: "Brand", value: dev.brand });
      if (dev.model) descLines.push({ label: "Model", value: dev.model });
      if (dev.serial) descLines.push({ label: dev.serialLabel || "IMEI / Serial", value: dev.serial });
      if (dev.deviceColour) descLines.push({ label: "Colour", value: dev.deviceColour });
      if (dev.issue) descLines.push({ label: "Issue", value: dev.issue });
      if (dev.jobType) descLines.push({ label: "Job", value: dev.jobType });
      // Technician is internal attribution — captured on the invoice record /
      // View Invoice, but intentionally NOT printed on the customer document.
      if (dev.priority && dev.priority !== "normal") descLines.push({ label: "Priority", value: String(dev.priority).replace(/_/g, " ") });
      if (dev.warrantyValue || dev.warranty) descLines.push({ label: "Warranty", value: formatWarranty(dev.warrantyValue, dev.warrantyUnit, dev.warranty) });
      if (dev.notes) descLines.push({ label: "Notes", value: dev.notes });

      rowNo += 1;
      rows.push({ idx: rowNo, name: deviceLabel, tag: dev.jobType ? String(dev.jobType).toUpperCase() : undefined, descLines, qty: 1, price: deviceLine, discount: 0, tax: 0, total: deviceLine });

      (dev.parts || []).forEach((p: PrintLineItem) => {
        rowNo += 1;
        rows.push({ idx: rowNo, name: p.name, descLines: p.description ? [{ value: p.description }] : [], qty: p.qty, price: p.price, discount: p.discount || 0, tax: 0, total: p.total });
      });
    });
  } else {
    inv.items.forEach((item) => {
      rowNo += 1;
      rows.push({ idx: rowNo, name: item.name, descLines: item.description ? [{ value: item.description }] : [], qty: item.qty, price: item.price, discount: item.discount || 0, tax: 0, total: item.total });
    });
  }

  const gstHeader = gstOn ? `CGST ${inv.cgstRate ?? 0}%` : "TAX";
  const priceHeader = `PRICE`;

  const invoiceTypeLabel =
    inv.serviceCategory === "accessories" ? "Accessories Invoice" : isBusiness ? "Tax Invoice" : "Retail Invoice";

  return (
    <div
      className="a4-page"
      style={{
        width: "210mm",
        minHeight: "297mm",
        margin: "0 auto",
        backgroundColor: BRAND.white,
        color: BRAND.navy,
        fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        fontSize: 11,
        lineHeight: 1.4,
        boxShadow: "0 1px 4px rgba(0,0,0,0.12)",
        position: "relative",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div className="ticket-print-body" style={{ padding: "9mm 12mm 2mm", flex: 1 }}>
        {/* ══ HEADER ══ */}
        <header data-pdf-atomic style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, paddingBottom: 10, borderBottom: `2px solid ${BRAND.blue}` }}>
          {/* LEFT: store branding */}
          <div style={{ display: "flex", gap: 13, alignItems: "flex-start", maxWidth: "58%" }}>
            {store.logo ? (
              <img src={store.logo} alt="Logo" style={{ height: 56, width: 56, objectFit: "contain" }} />
            ) : null}
            <div>
              <div style={{ fontSize: 15, fontWeight: 800, color: BRAND.blue, lineHeight: 1.1 }}>{store.storeName}</div>
              {store.alternateName ? (
                <div style={{ fontSize: 9, color: BRAND.slateLight, fontWeight: 600 }}>{store.alternateName}</div>
              ) : null}
              <div style={{ marginTop: 5, fontSize: 9.5, color: BRAND.slate, display: "flex", flexDirection: "column", gap: 1.5 }}>
                {store.fullAddress ? <span>{store.fullAddress}</span> : null}
                {store.phone ? <span>{store.phone}{store.mobile && store.mobile !== store.phone ? ` · ${store.mobile}` : ""}</span> : null}
                {store.email ? <span>{store.email}</span> : null}
                {store.website ? <span style={{ color: BRAND.blue, fontWeight: 600 }}>{store.website}</span> : null}
              </div>
              {(store.registrationNumber || store.hsnCode) ? (
                <div style={{ marginTop: 5, fontSize: 9, fontWeight: 700, color: BRAND.navy, display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {store.registrationNumber ? <span>GSTIN: {store.registrationNumber}</span> : null}
                  {store.hsnCode ? <span>HSN CODE: {store.hsnCode}</span> : null}
                </div>
              ) : null}
            </div>
          </div>

          {/* RIGHT: invoice identity — pills sit side-by-side on the date row
              to use horizontal space and keep the header compact. */}
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 0.5, color: BRAND.navy, textTransform: "uppercase" }}>{printTitle}</div>
            {/* Date/time  +  [Retail/Business] [Status] — one horizontal row */}
            <div style={{ marginTop: 4, display: "flex", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: "4px 8px", fontSize: 9, color: BRAND.slate }}>
              <span>{createdDate} · {createdTime}</span>
              <span style={{ display: "inline-flex", gap: 6 }}>
                <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 4, fontSize: 8.5, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", backgroundColor: isBusiness ? "#FEF3C7" : BRAND.band, color: isBusiness ? "#92400E" : BRAND.blue, border: `1px solid ${isBusiness ? "#FCD34D" : BRAND.border}` }}>
                  {isBusiness ? "Business / GST" : "Retail"}
                </span>
                {/* Proforma prints show NO financial status pill. */}
                {!isProformaDoc && (
                  <span style={{ display: "inline-block", padding: "2px 10px", borderRadius: 4, fontSize: 8.5, fontWeight: 800, letterSpacing: 0.6, textTransform: "uppercase", backgroundColor: statusInfo.bg, color: statusInfo.color, border: `1px solid ${statusInfo.border}` }}>
                    {statusInfo.label}
                  </span>
                )}
              </span>
            </div>
            <div style={{ marginTop: 6, backgroundColor: BRAND.blue, color: BRAND.white, borderRadius: 8, padding: "6px 14px", display: "inline-block", textAlign: "left", minWidth: 150 }}>
              <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", opacity: 0.85 }}>Invoice Number</div>
              <div style={{ fontSize: 15, fontWeight: 800, lineHeight: 1.1 }}>{inv.invoiceId}</div>
            </div>
            <div style={{ marginTop: 6, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
              <Barcode value={inv.invoiceId} />
              <div style={{ fontSize: 9, fontWeight: 600, color: BRAND.navy, letterSpacing: 1 }}>{inv.invoiceId}</div>
            </div>
          </div>
        </header>

        {/* ══ NON-DESTRUCTIVE REFUND ANNOTATION (totals never rewritten) ══ */}
        {inv.refundAnnotation ? (
          <div data-pdf-atomic style={{ marginTop: 8, border: `1px solid ${BRAND.rose}`, borderRadius: 6, backgroundColor: "#FEF2F4", padding: "6px 12px", display: "flex", alignItems: "center", gap: 8, ...NO_BREAK }}>
            <span style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: BRAND.rose, display: "inline-block" }} />
            <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 0.4, color: BRAND.rose, textTransform: "uppercase" }}>{inv.refundAnnotation}</span>
          </div>
        ) : null}

        {/* ══ CUSTOMER + INVOICE INFO ══ */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.35fr", gap: 10, marginTop: 7 }}>
          {/* CUSTOMER DETAILS */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden" }}>
            <SectionHead title="Customer Details" />
            <div style={{ padding: "7px 10px", display: "flex", flexDirection: "column", gap: 5 }}>
              <Field label="Name" value={customer.name} />
              {customer.company ? <Field label="Company" value={customer.company} /> : null}
              {customer.phone ? <Field label="Phone" value={customer.phone} /> : null}
              {customer.email ? <Field label="Email" value={customer.email} /> : null}
              {customer.address ? <Field label="Address" value={customer.address} /> : null}
              {isBusiness && inv.gstNumber ? <Field label="GST Number" value={inv.gstNumber} mono /> : null}
            </div>
          </div>

          {/* INVOICE INFORMATION */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden" }}>
            <SectionHead title="Invoice Information" />
            <div style={{ padding: "7px 10px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 14px" }}>
              <Field label={isProformaDoc ? "Proforma Number" : "Invoice Number"} value={inv.invoiceId} />
              <Field label={isProformaDoc ? "Proforma Date" : "Invoice Date"} value={`${createdDate} (${createdTime})`} />
              {/* Proforma is non-financial: no Due Date, no Status, no Payment Mode. */}
              {!isProformaDoc && <Field label="Due Date" value={inv.dueDate ? formatPrintDate(inv.dueDate) : "—"} />}
              <Field label="Type" value={invoiceTypeLabel} />
              <Field label="Category" value={inv.serviceCategory || "service"} />
              {!isProformaDoc && <Field label="Status" value={statusInfo.label} />}
              {!isProformaDoc && inv.paymentMode ? <Field label="Payment Mode" value={inv.paymentMode.replace(/_/g, " ")} /> : null}
              {inv.employee ? <Field label="Salesperson" value={inv.employee} /> : null}
              {inv.ticketId ? <Field label="Ticket Number" value={inv.linkedTicketNo || inv.ticketId} /> : null}
            </div>
          </div>
        </div>

        {/* ══ ITEM / SERVICE TABLE ══ */}
        <div style={{ marginTop: 7, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: 10 }}>
            <colgroup>
              <col style={{ width: "4%" }} />
              <col style={{ width: "17%" }} />
              <col style={{ width: "35%" }} />
              <col style={{ width: "6%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "8%" }} />
              <col style={{ width: "7%" }} />
              <col style={{ width: "11%" }} />
            </colgroup>
            <thead>
              <tr style={{ backgroundColor: BRAND.blue, color: BRAND.white }}>
                <th style={thStyle("center")}>#</th>
                <th style={thStyle("left")}>Item / Service</th>
                <th style={thStyle("left")}>Description</th>
                <th style={thStyle("center")}>Qty</th>
                <th style={thStyle("right")}>{priceHeader}</th>
                <th style={thStyle("right")}>Disc.</th>
                <th style={thStyle("right")}>{gstHeader}</th>
                <th style={thStyle("right")}>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} data-pdf-atomic style={{ backgroundColor: i % 2 === 1 ? BRAND.bandSoft : BRAND.white, verticalAlign: "top", ...NO_BREAK }}>
                  <td style={tdStyle("center")}>{r.idx}</td>
                  <td style={tdStyle("left")}>
                    <div style={{ fontWeight: 700, color: BRAND.navy }}>{r.name}</div>
                    {r.tag ? <div style={{ fontSize: 9, fontWeight: 700, color: BRAND.blue, marginTop: 2 }}>{r.tag}</div> : null}
                  </td>
                  <td style={tdStyle("left")}>
                    {r.descLines.length > 0 ? (
                      <div
                        style={
                          r.descLines.length > 3
                            ? { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1.5px 14px" }
                            : { display: "flex", flexDirection: "column", gap: 1.5 }
                        }
                      >
                        {r.descLines.map((d, di) => (
                          <div key={di} style={{ fontSize: 9.3, color: BRAND.ink, lineHeight: 1.35 }}>
                            {d.label ? <span style={{ fontWeight: 700, color: BRAND.navy }}>{d.label}: </span> : null}
                            <span>{d.value}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span style={{ color: BRAND.slateLight }}>—</span>
                    )}
                  </td>
                  <td style={tdStyle("center")}>{r.qty}</td>
                  <td style={tdStyle("right")}>{formatPrintCurrency(r.price)}</td>
                  <td style={tdStyle("right")}>{r.discount > 0 ? formatPrintCurrency(r.discount) : formatPrintCurrency(0)}</td>
                  <td style={tdStyle("right")}>{formatPrintCurrency(r.tax)}</td>
                  <td style={{ ...tdStyle("right"), fontWeight: 800, color: BRAND.navy }}>{formatPrintCurrency(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ══ PAYMENT DETAILS + PRICE BREAKDOWN (side-by-side) ══ */}
        <div data-pdf-atomic style={{ display: "grid", gridTemplateColumns: "1.25fr 1fr", gap: 10, marginTop: 7, alignItems: "stretch", ...NO_BREAK }}>
          {/* LEFT: payment / supporting info */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <SectionHead title={isProformaDoc ? "Document Details" : "Payment Details"} />
            <div style={{ padding: "7px 12px", display: "flex", flexDirection: "column", gap: 5, flex: 1 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px" }}>
                <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                  <span style={{ fontWeight: 700, color: BRAND.navy }}>Line Items: </span>{rows.length}
                </span>
                {inv.paymentMode ? (
                  <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                    <span style={{ fontWeight: 700, color: BRAND.navy }}>Mode: </span>{inv.paymentMode.replace(/_/g, " ")}
                  </span>
                ) : null}
                {!isProformaDoc && (
                  <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                    <span style={{ fontWeight: 700, color: BRAND.navy }}>Status: </span>{statusInfo.label}
                  </span>
                )}
                {inv.ticketId ? (
                  <span style={{ fontSize: 9.5, color: BRAND.slate }}>
                    <span style={{ fontWeight: 700, color: BRAND.navy }}>Ticket: </span>{inv.linkedTicketNo || inv.ticketId}
                  </span>
                ) : null}
              </div>
              {/* Per-device recap when multi-device */}
              {inv.devices && inv.devices.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 2.5, borderTop: `1px solid ${BRAND.borderSoft}`, paddingTop: 5 }}>
                  {inv.devices.map((dev, di) => {
                    const name = [dev.brand, dev.model].filter(Boolean).join(" ") || "Device";
                    const bits = [
                      dev.serial ? `${dev.serialLabel || "IMEI"} ${dev.serial}` : "",
                      dev.warrantyValue || dev.warranty ? formatWarranty(dev.warrantyValue, dev.warrantyUnit, dev.warranty) : "",
                    ].filter(Boolean);
                    return (
                      <div key={dev.id || di} style={{ fontSize: 9, color: BRAND.slate, lineHeight: 1.35 }}>
                        <span style={{ fontWeight: 700, color: BRAND.navy }}>{name}</span>
                        {bits.length ? <span> — {bits.join(" · ")}</span> : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>

          {/* RIGHT: Price Breakdown */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <div style={{ padding: "9px 12px", display: "flex", flexDirection: "column", gap: 5, flex: 1 }}>
              <SummaryRow label="Sub Total" value={formatPrintCurrency(inv.subtotal)} />
              <SummaryRow label="Discount" value={inv.discount > 0 ? `-${formatPrintCurrency(inv.discount)}` : formatPrintCurrency(0)} />
              {gstOn ? (
                sgst > 0 || cgst > 0 ? (
                  <>
                    <SummaryRow label={`SGST @${inv.sgstRate ?? 0}%`} value={formatPrintCurrency(sgst)} />
                    <SummaryRow label={`CGST @${inv.cgstRate ?? 0}%`} value={formatPrintCurrency(cgst)} />
                  </>
                ) : (
                  <SummaryRow label="Tax (GST)" value={formatPrintCurrency(inv.tax)} />
                )
              ) : null}
              <div style={{ borderTop: `1px dashed ${BRAND.border}`, margin: "2px 0" }} />
              <SummaryRow label={isProformaDoc ? "Grand Total" : "Total"} value={formatPrintCurrency(inv.total)} strong accent />
              {/* Proforma is non-financial — no paid amount, no balance due. */}
              {!isProformaDoc && <SummaryRow label="Total Paid" value={formatPrintCurrency(inv.paidAmount)} />}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", backgroundColor: BRAND.band, borderTop: `1px solid ${BRAND.border}`, padding: "8px 12px" }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: BRAND.navy }}>{isProformaDoc ? "Grand Total" : "Balance Due"}</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: BRAND.blue }}>{formatPrintCurrency(isProformaDoc ? inv.total : inv.balance)}</span>
            </div>
          </div>
        </div>

        {/* ══ NOTES (typed on the invoice form, printed exactly as entered) ══ */}
        {inv.notes?.trim() ? (
          <div data-pdf-atomic style={{ marginTop: 7, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", ...NO_BREAK }}>
            <SectionHead title="Notes" />
            <div style={{ padding: "5px 12px", fontSize: 9.5, color: BRAND.slate, lineHeight: 1.45, whiteSpace: "pre-line" }}>{inv.notes}</div>
          </div>
        ) : null}
        {/* ══ TERMS & CONDITIONS ══
            Sourced from Settings → Invoice → Terms & Notes (per-invoice terms,
            seeded from invoice defaults). buildInvoicePrintData already resolves
            invoice.terms || invoiceTerms into data.termsAndConditions — never
            Store Information. */}
        {data.termsAndConditions ? (
          <div data-pdf-atomic style={{ marginTop: 7, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", ...NO_BREAK }}>
            <SectionHead title="Terms & Conditions" />
            <div style={{ padding: "5px 12px" }}>
              <TwoColList text={data.termsAndConditions} />
            </div>
          </div>
        ) : null}

        {/* ══ WARRANTY INFORMATION ══ */}
        {data.warrantyText ? (
          <div data-pdf-atomic style={{ marginTop: 7, border: `1px solid ${BRAND.border}`, borderRadius: 8, overflow: "hidden", ...NO_BREAK }}>
            <SectionHead title="Warranty Information" />
            <div style={{ padding: "5px 12px" }}>
              <WarrantyBlock text={data.warrantyText} />
            </div>
          </div>
        ) : null}

        {/* ══ SIGNATURES ══ */}
        <div data-pdf-atomic data-pdf-keep-with-next style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 40, marginTop: 8, marginBottom: 5, breakBefore: "avoid", pageBreakBefore: "avoid", ...NO_BREAK }}>
          <div>
            <div style={{ borderBottom: `1px solid ${BRAND.slate}`, height: 20 }} />
            <div style={{ fontSize: 9, color: BRAND.slate, marginTop: 3 }}>Customer Confirmation</div>
          </div>
          <div>
            <div style={{ borderBottom: `1px solid ${BRAND.slate}`, height: 20 }} />
            <div style={{ fontSize: 9, color: BRAND.slate, marginTop: 3 }}>
              Authorized Signatory{inv.employee ? ` (${inv.employee})` : ` (On Behalf of ${store.storeName})`}
            </div>
          </div>
        </div>
      </div>

      {inv.slogan?.trim() ? (
        <div style={{ textAlign: "center", fontSize: 10, fontStyle: "italic", fontWeight: 600, color: BRAND.navy, padding: "4px 12px" }}>{inv.slogan}</div>
      ) : null}
      {/* ══ FOOTER (flush to bottom) ══ */}
      <footer data-pdf-atomic style={{ backgroundColor: BRAND.blue, color: BRAND.white, textAlign: "center", padding: "5px 12px", fontSize: 10.5, fontWeight: 700, letterSpacing: 0.4, breakBefore: "avoid", pageBreakBefore: "avoid", ...NO_BREAK }}>
        {inv.footer || data.printFooter || "Thank you for choosing RepairOX!"}
      </footer>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   QUOTATION — same RepairOX blue A4 document family as the Invoice, but a
   purpose-built customer-facing OFFER. No tax breakdown, no paid/balance, no
   payment status (a quotation is NOT an invoice). It leads with the quoted
   items + offer total, then the branded customer-facing message (fixed +
   dynamic + conditional sentences from the token engine), and a signature.
   ═══════════════════════════════════════════════════════════════════════ */

/** Spacious labelled cell for the quotation — larger, roomier version of
 *  `Field`, used across the quotation's customer + info panels. */
function QField({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <span style={{ fontSize: 8.5, fontWeight: 700, letterSpacing: 0.7, textTransform: "uppercase", color: BRAND.slateLight }}>
        {label}
      </span>
      <span style={{ fontSize: 11, fontWeight: 600, color: BRAND.navy, lineHeight: 1.3, wordBreak: "break-word" }}>
        {value || "—"}
      </span>
    </div>
  );
}

/** Roomy section header for the quotation — more padding + larger label than
 *  the compact ticket/invoice `SectionHead`. */
function QSectionHead({ title }: { title: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, backgroundColor: BRAND.band, borderBottom: `1px solid ${BRAND.border}`, padding: "7px 14px" }}>
      <span style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: BRAND.blue, display: "inline-block" }} />
      <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 0.8, textTransform: "uppercase", color: BRAND.blue }}>{title}</span>
    </div>
  );
}

function QuotationA4({ data }: { data: PrintDocumentData }) {
  const { store, customer, printTitle } = data;
  const q = data.quotation as PrintQuotationInfo;

  const createdDate = formatPrintDate(q.createdAt);
  const createdTime = formatPrintTime(q.createdAt);
  const isLeadBased = (q.source || "").toLowerCase() === "lead";
  // Trimmed reference so the number pill renders only for a real value (never a
  // blank / whitespace-only one).
  const quotationNo = (q.quotationId || "").trim();

  // Build the item rows from the real quoted lines. A quotation line is an
  // item/service PROPOSED to the customer — no tax column, so the layout is a
  // simple #/Item/Description/Qty/Price/Total grid.
  const rows = (q.items || []).map((it, i) => ({ idx: i + 1, ...it }));
  const showItemsTable = rows.length > 0;

  // Roomy table cell styles — bigger type and generous padding so the single
  // quoted line never looks cramped on a mostly-empty page.
  const qTh = (align: "left" | "center" | "right"): React.CSSProperties => ({
    textAlign: align,
    padding: "8px 14px",
    fontSize: 9.5,
    fontWeight: 800,
    letterSpacing: 0.5,
    textTransform: "uppercase",
    color: BRAND.white,
  });
  const qTd = (align: "left" | "center" | "right"): React.CSSProperties => ({
    textAlign: align,
    padding: "9px 14px",
    fontSize: 11,
    lineHeight: 1.35,
    color: BRAND.ink,
    borderTop: `1px solid ${BRAND.borderSoft}`,
    whiteSpace: align === "left" ? "normal" : "nowrap",
    overflowWrap: align === "left" ? "break-word" : "normal",
  });

  return (
    <div
      className="a4-page"
      style={{
        width: "210mm",
        minHeight: "297mm",
        margin: "0 auto",
        backgroundColor: BRAND.white,
        color: BRAND.navy,
        fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        fontSize: 11,
        lineHeight: 1.5,
        boxShadow: "0 1px 4px rgba(0,0,0,0.12)",
        position: "relative",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div className="ticket-print-body" style={{ padding: "10mm 16mm 4mm", flex: 1 }}>
        {/* ══ HEADER — store branding (left) + document identity (right) ══ */}
        <header data-pdf-atomic style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 24, paddingBottom: 12, borderBottom: `2px solid ${BRAND.blue}` }}>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", maxWidth: "56%" }}>
            {store.logo ? <img src={store.logo} alt="Logo" style={{ height: 60, width: 60, objectFit: "contain" }} /> : null}
            <div>
              <div style={{ fontSize: 18, fontWeight: 800, color: BRAND.blue, lineHeight: 1.15 }}>{store.storeName}</div>
              {store.alternateName ? <div style={{ fontSize: 10, color: BRAND.slateLight, fontWeight: 600, marginTop: 1 }}>{store.alternateName}</div> : null}
              <div style={{ marginTop: 9, fontSize: 10, color: BRAND.slate, display: "flex", flexDirection: "column", gap: 3 }}>
                {store.fullAddress ? <span>{store.fullAddress}</span> : null}
                {store.phone ? <span>{store.phone}{store.mobile && store.mobile !== store.phone ? ` · ${store.mobile}` : ""}</span> : null}
                {store.email ? <span>{store.email}</span> : null}
                {store.website ? <span style={{ color: BRAND.blue, fontWeight: 600 }}>{store.website}</span> : null}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0 }}>
            <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: 1, color: BRAND.navy, textTransform: "uppercase", lineHeight: 1 }}>{printTitle}</div>
            {/* Quotation number — a clean, prominent reference line directly
                under the title (no clunky box). Always shown for a real
                quotation; falls back is handled upstream (quotationNo || id). */}
            {quotationNo ? (
              <div style={{ marginTop: 6, fontSize: 16, fontWeight: 800, color: BRAND.blue, letterSpacing: 0.4, lineHeight: 1 }}>
                #{quotationNo}
              </div>
            ) : null}
            <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: "4px 10px", fontSize: 9.5, color: BRAND.slate }}>
              <span>{createdDate} · {createdTime}</span>
              <span style={{ display: "inline-block", padding: "2px 9px", borderRadius: 5, fontSize: 8.5, fontWeight: 800, letterSpacing: 0.6, textTransform: "uppercase", backgroundColor: BRAND.band, color: BRAND.blue, border: `1px solid ${BRAND.border}` }}>
                {isLeadBased ? "Lead-based" : "Quotation"}
              </span>
            </div>
          </div>
        </header>

        {/* ══ CUSTOMER + QUOTATION INFO ══ */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.3fr", gap: 14, marginTop: 14 }}>
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden" }}>
            <QSectionHead title="Billed To" />
            <div style={{ padding: "11px 14px", display: "flex", flexDirection: "column", gap: 9 }}>
              <QField label="Name" value={customer.name} />
              {customer.phone ? <QField label="Phone" value={customer.phone} /> : null}
              {customer.email ? <QField label="Email" value={customer.email} /> : null}
              {customer.address ? <QField label="Location" value={customer.address} /> : null}
            </div>
          </div>

          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden" }}>
            <QSectionHead title="Quotation Information" />
            <div style={{ padding: "11px 14px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px 18px" }}>
              <QField label="Date" value={`${createdDate} · ${createdTime}`} />
              {q.validUntil ? <QField label="Valid Until" value={formatPrintDate(q.validUntil)} /> : null}
              {q.device ? <QField label="Device" value={q.device} /> : null}
              {q.issue ? <QField label="Service" value={q.issue} /> : null}
              {q.salesAgentName ? <QField label="Sales Agent" value={q.salesAgentName} /> : null}
              {isLeadBased && q.leadNo ? <QField label="Lead Reference" value={q.leadNo} /> : null}
            </div>
          </div>
        </div>

        {/* ══ QUOTED ITEMS TABLE (no tax column — this is an offer) ══ */}
        {showItemsTable ? (
          <div style={{ marginTop: 14, border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
              <colgroup>
                <col style={{ width: "6%" }} />
                <col style={{ width: "38%" }} />
                <col style={{ width: "26%" }} />
                <col style={{ width: "8%" }} />
                <col style={{ width: "11%" }} />
                <col style={{ width: "11%" }} />
              </colgroup>
              <thead>
                <tr style={{ backgroundColor: BRAND.blue }}>
                  <th style={qTh("center")}>#</th>
                  <th style={qTh("left")}>Item / Service</th>
                  <th style={qTh("left")}>Description</th>
                  <th style={qTh("center")}>Qty</th>
                  <th style={qTh("right")}>Price</th>
                  <th style={qTh("right")}>Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} data-pdf-atomic style={{ backgroundColor: i % 2 === 1 ? BRAND.bandSoft : BRAND.white, verticalAlign: "top", ...NO_BREAK }}>
                    <td style={qTd("center")}>{r.idx}</td>
                    <td style={qTd("left")}><div style={{ fontWeight: 700, color: BRAND.navy, fontSize: 11.5 }}>{r.name}</div></td>
                    <td style={qTd("left")}>{r.description ? <span>{r.description}</span> : <span style={{ color: BRAND.slateLight }}>—</span>}</td>
                    <td style={qTd("center")}>{r.qty}</td>
                    <td style={qTd("right")}>{formatPrintCurrency(r.price)}</td>
                    <td style={{ ...qTd("right"), fontWeight: 800, color: BRAND.navy }}>{formatPrintCurrency(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* ══ MESSAGE + OFFER TOTAL (side-by-side) ══ */}
        <div data-pdf-atomic style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr", gap: 14, marginTop: 14, alignItems: "stretch", ...NO_BREAK }}>
          {/* LEFT: the branded customer-facing message */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <QSectionHead title="Your Quotation" />
            <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
              {q.message.map((p, i) => (
                <p key={i} style={{ fontSize: 10.5, color: BRAND.ink, lineHeight: 1.5, margin: 0 }}>{p}</p>
              ))}
              {q.note ? (
                <p style={{ fontSize: 9.5, color: BRAND.slate, lineHeight: 1.45, margin: 0, borderTop: `1px solid ${BRAND.borderSoft}`, paddingTop: 9 }}>{q.note}</p>
              ) : null}
            </div>
          </div>

          {/* RIGHT: the offer summary */}
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <QSectionHead title="Offer Summary" />
            <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 9, flex: 1 }}>
              <QSummaryRow label="Sub Total" value={formatPrintCurrency(q.subtotal)} />
              {q.discount > 0 ? <QSummaryRow label="Discount" value={`-${formatPrintCurrency(q.discount)}`} /> : null}
              {q.warranty ? <QSummaryRow label="Warranty" value={q.warranty} /> : null}
              <div style={{ borderTop: `1px dashed ${BRAND.border}`, margin: "3px 0" }} />
              <QSummaryRow label="Quotation Total" value={formatPrintCurrency(q.amount)} strong accent />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", backgroundColor: BRAND.blue, padding: "12px 14px" }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: BRAND.white, letterSpacing: 0.4 }}>Estimated Total</span>
              <span style={{ fontSize: 18, fontWeight: 800, color: BRAND.white }}>{formatPrintCurrency(q.amount)}</span>
            </div>
          </div>
        </div>

        {/* ══ SIGN-OFF (Best regards, Agent / Company / Office / Contact) ══ */}
        <div data-pdf-atomic data-pdf-keep-with-next style={{ marginTop: 16, paddingTop: 12, borderTop: `1px solid ${BRAND.borderSoft}`, ...NO_BREAK }}>
          <div style={{ fontSize: 10.5, color: BRAND.ink }}>Best regards,</div>
          <div style={{ marginTop: 4, display: "flex", flexDirection: "column", gap: 1 }}>
            {q.salesAgentName ? <div style={{ fontSize: 12.5, fontWeight: 800, color: BRAND.navy }}>{q.salesAgentName}</div> : null}
            {store.storeName ? <div style={{ fontSize: 10.5, fontWeight: 700, color: BRAND.blue }}>{store.storeName}</div> : null}
            {store.fullAddress ? <div style={{ fontSize: 9.5, color: BRAND.slate }}>{store.fullAddress}</div> : null}
            {(store.phone || store.mobile) ? <div style={{ fontSize: 9.5, color: BRAND.slate }}>{store.phone || store.mobile}</div> : null}
          </div>
        </div>
      </div>

      {/* ══ FOOTER (flush to bottom) ══ */}
      <footer data-pdf-atomic style={{ backgroundColor: BRAND.blue, color: BRAND.white, textAlign: "center", padding: "11px 16px", fontSize: 11, fontWeight: 700, letterSpacing: 0.5, breakBefore: "avoid", pageBreakBefore: "avoid", ...NO_BREAK }}>
        {data.printFooter || "Thank you for choosing " + (store.storeName || "us") + "!"}
      </footer>
    </div>
  );
}

/** Roomy summary row for the quotation offer panel. */
function QSummaryRow({ label, value, strong, accent }: { label: string; value: string; strong?: boolean; accent?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
      <span style={{ fontSize: strong ? 12 : 11, fontWeight: strong ? 800 : 500, color: accent ? BRAND.blue : BRAND.slate }}>{label}</span>
      <span style={{ fontSize: strong ? 13 : 11, fontWeight: strong ? 800 : 600, color: accent ? BRAND.blue : BRAND.navy, textAlign: "right" }}>{value}</span>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   CREDIT NOTE — customer-facing refund document (shares the invoice A4 family).
   Shows refunded lines/qty/net/tax, method, reason + the ORIGINAL invoice ref.
   NEVER shows cost price / labour / profit (customer-facing).
   ═══════════════════════════════════════════════════════════════════════ */
function CreditNoteA4({ data }: { data: PrintDocumentData }) {
  const { store, customer, printTitle } = data;
  const cn = data.creditNote as PrintCreditNoteInfo;
  const rows = (cn.items || []).map((it, i) => ({ idx: i + 1, ...it }));
  const cnNo = (cn.creditNoteId || "").trim();

  const th = (align: "left" | "center" | "right"): React.CSSProperties => ({
    textAlign: align, padding: "8px 14px", fontSize: 9.5, fontWeight: 800,
    letterSpacing: 0.5, textTransform: "uppercase", color: BRAND.white,
  });
  const td = (align: "left" | "center" | "right"): React.CSSProperties => ({
    textAlign: align, padding: "9px 14px", fontSize: 11, lineHeight: 1.35,
    color: BRAND.ink, borderTop: `1px solid ${BRAND.borderSoft}`,
    whiteSpace: align === "left" ? "normal" : "nowrap",
  });

  return (
    <div
      className="a4-page"
      style={{
        width: "210mm", minHeight: "297mm", margin: "0 auto", backgroundColor: BRAND.white,
        color: BRAND.navy, fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        fontSize: 11, lineHeight: 1.5, boxShadow: "0 1px 4px rgba(0,0,0,0.12)",
        position: "relative", display: "flex", flexDirection: "column",
      }}
    >
      <div className="ticket-print-body" style={{ padding: "10mm 16mm 4mm", flex: 1 }}>
        {/* ══ HEADER ══ */}
        <header data-pdf-atomic style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 24, paddingBottom: 12, borderBottom: `2px solid ${BRAND.blue}` }}>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", maxWidth: "56%" }}>
            {store.logo ? <img src={store.logo} alt="Logo" style={{ height: 60, width: 60, objectFit: "contain" }} /> : null}
            <div>
              <div style={{ fontSize: 18, fontWeight: 800, color: BRAND.blue, lineHeight: 1.15 }}>{store.storeName}</div>
              {store.alternateName ? <div style={{ fontSize: 10, color: BRAND.slateLight, fontWeight: 600, marginTop: 1 }}>{store.alternateName}</div> : null}
              <div style={{ marginTop: 9, fontSize: 10, color: BRAND.slate, display: "flex", flexDirection: "column", gap: 3 }}>
                {store.fullAddress ? <span>{store.fullAddress}</span> : null}
                {store.phone ? <span>{store.phone}{store.mobile && store.mobile !== store.phone ? ` · ${store.mobile}` : ""}</span> : null}
                {store.email ? <span>{store.email}</span> : null}
              </div>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0 }}>
            <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: 1, color: BRAND.navy, textTransform: "uppercase", lineHeight: 1 }}>{printTitle}</div>
            {cnNo ? <div style={{ marginTop: 6, fontSize: 16, fontWeight: 800, color: BRAND.rose, letterSpacing: 0.4, lineHeight: 1 }}>#{cnNo}</div> : null}
            <div style={{ marginTop: 8, fontSize: 9.5, color: BRAND.slate }}>{formatPrintDate(cn.refundDate)} · {formatPrintTime(cn.refundDate)}</div>
            <div style={{ marginTop: 6, display: "inline-block", padding: "2px 9px", borderRadius: 5, fontSize: 8.5, fontWeight: 800, letterSpacing: 0.6, textTransform: "uppercase", backgroundColor: BRAND.band, color: BRAND.blue, border: `1px solid ${BRAND.border}` }}>
              {cn.status}
            </div>
          </div>
        </header>

        {/* ══ CUSTOMER + REFUND INFO ══ */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.3fr", gap: 14, marginTop: 14 }}>
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden" }}>
            <QSectionHead title="Refund To" />
            <div style={{ padding: "11px 14px", display: "flex", flexDirection: "column", gap: 9 }}>
              <QField label="Name" value={cn.customerName || customer.name} />
              {customer.phone ? <QField label="Phone" value={customer.phone} /> : null}
              {customer.email ? <QField label="Email" value={customer.email} /> : null}
            </div>
          </div>
          <div style={{ border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden" }}>
            <QSectionHead title="Refund Information" />
            <div style={{ padding: "11px 14px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px 18px" }}>
              <QField label="Original Invoice" value={cn.originalInvoiceRef} />
              <QField label="Scope" value={cn.scope} />
              <QField label="Reason" value={cn.reason} />
              <QField label="Method" value={cn.method} />
              {cn.reference ? <QField label="Reference" value={cn.reference} /> : null}
            </div>
          </div>
        </div>

        {/* ══ REFUNDED ITEMS (NO cost / labour / profit) ══ */}
        {rows.length > 0 ? (
          <div style={{ marginTop: 14, border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
              <colgroup>
                <col style={{ width: "6%" }} />
                <col style={{ width: "52%" }} />
                <col style={{ width: "10%" }} />
                <col style={{ width: "16%" }} />
                <col style={{ width: "16%" }} />
              </colgroup>
              <thead>
                <tr style={{ backgroundColor: BRAND.blue }}>
                  <th style={th("center")}>#</th>
                  <th style={th("left")}>Refunded Item</th>
                  <th style={th("center")}>Qty</th>
                  <th style={th("right")}>Net</th>
                  <th style={th("right")}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} data-pdf-atomic style={{ backgroundColor: i % 2 === 1 ? BRAND.bandSoft : BRAND.white, verticalAlign: "top", ...NO_BREAK }}>
                    <td style={td("center")}>{r.idx}</td>
                    <td style={td("left")}><div style={{ fontWeight: 700, color: BRAND.navy, fontSize: 11.5 }}>{r.name}</div></td>
                    <td style={td("center")}>{r.qty}</td>
                    <td style={td("right")}>{formatPrintCurrency(r.price)}</td>
                    <td style={{ ...td("right"), fontWeight: 800, color: BRAND.navy }}>{formatPrintCurrency(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* ══ REFUND TOTAL ══ */}
        <div data-pdf-atomic style={{ display: "flex", justifyContent: "flex-end", marginTop: 14, ...NO_BREAK }}>
          <div style={{ width: "46%", border: `1px solid ${BRAND.border}`, borderRadius: 12, overflow: "hidden", display: "flex", flexDirection: "column" }}>
            <QSectionHead title="Refund Summary" />
            <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 9 }}>
              <QSummaryRow label="Refund (Net)" value={formatPrintCurrency(cn.refundNet)} />
              <QSummaryRow label="Refund (Tax)" value={formatPrintCurrency(cn.refundTax)} />
              <div style={{ borderTop: `1px dashed ${BRAND.border}`, margin: "3px 0" }} />
              <QSummaryRow label="Total Refunded" value={formatPrintCurrency(cn.refundAmount)} strong accent />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", backgroundColor: BRAND.rose, padding: "12px 14px" }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: BRAND.white, letterSpacing: 0.4 }}>Amount Refunded</span>
              <span style={{ fontSize: 18, fontWeight: 800, color: BRAND.white }}>{formatPrintCurrency(cn.refundAmount)}</span>
            </div>
          </div>
        </div>

        {cn.customerNote ? (
          <div data-pdf-atomic style={{ marginTop: 14, border: `1px solid ${BRAND.borderSoft}`, borderRadius: 12, padding: "11px 14px", ...NO_BREAK }}>
            <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: 0.4, textTransform: "uppercase", color: BRAND.slateLight, marginBottom: 4 }}>Note</div>
            <p style={{ fontSize: 10.5, color: BRAND.ink, lineHeight: 1.5, margin: 0 }}>{cn.customerNote}</p>
          </div>
        ) : null}
      </div>

      <footer data-pdf-atomic style={{ backgroundColor: BRAND.blue, color: BRAND.white, textAlign: "center", padding: "11px 16px", fontSize: 11, fontWeight: 700, letterSpacing: 0.5, breakBefore: "avoid", pageBreakBefore: "avoid", ...NO_BREAK }}>
        {data.printFooter || "Thank you for choosing " + (store.storeName || "us") + "!"}
      </footer>
    </div>
  );
}
