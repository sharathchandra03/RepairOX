"use client";
/* A4 print layout for purchasing documents: Purchase Order, Goods Received Note (GRN) and
   Direct Purchase. One component so a PO and a GRN look the same and can be shared with the
   vendor. Money maths comes from lib/purchase-order.ts, the same as the editors. */
import { computePoTotals, type PoCharge } from "@/lib/purchase-order";
import { buildStoreInfo } from "@/lib/print-utils";
import { docIsPlainDirect } from "@/lib/direct-purchase";
import type { InvDoc, Vendor } from "@/lib/inventory-ops";
import type { StoreSettings } from "@/lib/store-settings";

const C = { navy: "#0F1B3D", blue: "#1F52D8", band: "#EAF0FF", border: "#CBD5E1", slate: "#475569", light: "#64748B" };
const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateOf = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function inventoryDocTitle(doc: InvDoc): string {
  if (doc.type === "purchase_order") return "Purchase Order";
  if (docIsPlainDirect(doc)) return "Purchase Bill (Direct Purchase)";
  if (doc.type === "grn") return "Goods Received Note";
  return "Inventory Document";
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "3px 0", fontSize: 10.5 }}>
      <span style={{ color: C.light, fontWeight: 600, textTransform: "uppercase", fontSize: 9, letterSpacing: 0.4 }}>{label}</span>
      <span style={{ color: C.navy, fontWeight: 600, textAlign: "right" }}>{value || "—"}</span>
    </div>
  );
}

export function InventoryDocA4({ doc, settings, vendor }: { doc: InvDoc; settings: StoreSettings; vendor?: Vendor }) {
  const store = buildStoreInfo(settings);
  const d = doc.data;
  const isPo = doc.type === "purchase_order";
  const intra = d.taxMode !== "IGST";
  let charges: PoCharge[] = [];
  try { charges = JSON.parse(str(d.extraCharges) || "[]"); } catch { charges = []; }
  const totals = computePoTotals(doc.lines, {
    discount: { type: d.discountType === "percent" ? "percent" : "amount", value: Number(d.discountValue ?? 0) },
    charges, roundOff: d.roundOff === true, intraState: intra,
  });
  const title = inventoryDocTitle(doc);
  const showReceived = doc.type === "grn";
  const th: React.CSSProperties = { padding: "6px 6px", fontSize: 8.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "#fff", background: C.blue, textAlign: "left" };
  const td: React.CSSProperties = { padding: "6px 6px", fontSize: 10.5, borderBottom: `1px solid ${C.border}`, verticalAlign: "top" };
  const notes = str(d.notes);
  const terms = str(d.terms);

  return (
    <div className="a4-page font-sans" style={{ width: "210mm", minHeight: "297mm", background: "#fff", color: C.navy, padding: "12mm", boxSizing: "border-box", boxShadow: "0 2px 12px rgba(0,0,0,0.12)" }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: `2px solid ${C.blue}`, paddingBottom: 10 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          {store.logo ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={store.logo} alt="" style={{ height: 48, maxWidth: 120, objectFit: "contain" }} /> : null}
          <div>
            <p style={{ fontSize: 16, fontWeight: 800 }}>{store.storeName || "Your store"}</p>
            {store.fullAddress && <p style={{ fontSize: 10, color: C.slate, maxWidth: 300 }}>{store.fullAddress}</p>}
            <p style={{ fontSize: 10, color: C.slate }}>{[store.phone || store.mobile, store.email].filter(Boolean).join(" · ")}</p>
            {store.registrationNumber && <p style={{ fontSize: 10, color: C.slate }}>GSTIN: <b>{store.registrationNumber}</b></p>}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <p style={{ fontSize: 9, fontWeight: 700, letterSpacing: 1, color: C.light, textTransform: "uppercase" }}>{title}</p>
          <p style={{ fontSize: 20, fontWeight: 800, color: C.blue, fontFamily: "ui-monospace, monospace" }}>{doc.id}</p>
          <p style={{ fontSize: 10, color: C.slate }}>Date: <b>{dateOf(doc.createdAt)}</b></p>
        </div>
      </div>

      {/* Parties + details */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 12 }}>
        <div style={{ border: `1px solid ${C.border}`, borderRadius: 6 }}>
          <div style={{ background: C.band, padding: "4px 10px", fontSize: 9, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", color: C.blue }}>Supplier</div>
          <div style={{ padding: "8px 10px", fontSize: 10.5, lineHeight: 1.45 }}>
            <p style={{ fontWeight: 800, fontSize: 12 }}>{doc.party || "—"}</p>
            {vendor?.contactPerson && <p>{vendor.contactPerson}</p>}
            {vendor?.address && <p style={{ color: C.slate }}>{vendor.address}</p>}
            {vendor?.phone && <p style={{ color: C.slate }}>Phone: {vendor.phone}</p>}
            {vendor?.email && <p style={{ color: C.slate }}>{vendor.email}</p>}
            {vendor?.gstNumber && <p>GSTIN: <b>{vendor.gstNumber}</b></p>}
          </div>
        </div>
        <div style={{ border: `1px solid ${C.border}`, borderRadius: 6 }}>
          <div style={{ background: C.band, padding: "4px 10px", fontSize: 9, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", color: C.blue }}>Document details</div>
          <div style={{ padding: "6px 10px" }}>
            {isPo ? (
              <>
                <Meta label="Expected delivery" value={dateOf(str(d.deliveryAt))} />
                <Meta label="Deliver to" value={str(d.deliveryLocation)} />
                <Meta label="Supplier ref." value={doc.ref} />
                <Meta label="Payment terms" value={str(d.paymentTerms)} />
              </>
            ) : (
              <>
                <Meta label="Receiving date" value={dateOf(str(d.receivedAt) || doc.createdAt)} />
                <Meta label="Supplier bill / challan" value={str(d.billNo)} />
                <Meta label="Received by" value={str(d.receivedBy) || doc.createdBy} />
                <Meta label="Received at" value={str(d.deliveryLocation)} />
                {doc.ref && <Meta label="Against PO" value={doc.ref} />}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Items */}
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 14 }}>
        <thead>
          <tr>
            <th style={{ ...th, width: 22 }}>#</th>
            <th style={th}>Item</th>
            <th style={{ ...th, width: 54 }}>HSN</th>
            <th style={{ ...th, width: 40, textAlign: "right" }}>{showReceived ? "Recd" : "Qty"}</th>
            <th style={{ ...th, width: 36 }}>Unit</th>
            <th style={{ ...th, width: 62, textAlign: "right" }}>Rate</th>
            <th style={{ ...th, width: 38, textAlign: "right" }}>GST</th>
            <th style={{ ...th, width: 72, textAlign: "right" }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={l.itemId + i} style={{ pageBreakInside: "avoid" }}>
              <td style={td}>{i + 1}</td>
              <td style={td}><b>{l.name}</b><br /><span style={{ color: C.light, fontSize: 9, fontFamily: "ui-monospace, monospace" }}>{l.itemId}</span>{l.description ? <><br /><span style={{ color: C.slate, fontSize: 9.5 }}>{l.description}</span></> : null}</td>
              <td style={td}>{l.hsn || "—"}</td>
              <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{l.qty}</td>
              <td style={td}>{l.uom || "Pc"}</td>
              <td style={{ ...td, textAlign: "right" }}>{inr(l.unitCost ?? 0)}</td>
              <td style={{ ...td, textAlign: "right" }}>{l.taxPct ?? 0}%</td>
              <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{inr(totals.lines[i]?.total ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals */}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 20, marginTop: 12, pageBreakInside: "avoid" }}>
        <div style={{ flex: 1, fontSize: 10, color: C.slate }}>
          {(notes || terms) && (
            <>
              {notes && <><p style={{ fontWeight: 800, color: C.navy, fontSize: 9.5, textTransform: "uppercase" }}>Notes</p><p style={{ whiteSpace: "pre-wrap", marginBottom: 6 }}>{notes}</p></>}
              {terms && <><p style={{ fontWeight: 800, color: C.navy, fontSize: 9.5, textTransform: "uppercase" }}>Terms &amp; conditions</p><p style={{ whiteSpace: "pre-wrap" }}>{terms}</p></>}
            </>
          )}
        </div>
        <div style={{ width: 240, fontSize: 10.5 }}>
          <Meta label="Subtotal" value={inr(totals.subtotal)} />
          {totals.discount > 0 && <Meta label="Discount" value={"− " + inr(totals.discount)} />}
          <Meta label="Taxable value" value={inr(totals.taxable)} />
          {intra ? (
            <>
              <Meta label="CGST" value={inr(totals.tax / 2)} />
              <Meta label="SGST" value={inr(totals.tax / 2)} />
            </>
          ) : <Meta label="IGST" value={inr(totals.tax)} />}
          {totals.charges > 0 && <Meta label="Shipping / charges" value={inr(totals.charges)} />}
          {totals.roundOff !== 0 && <Meta label="Round off" value={inr(totals.roundOff)} />}
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, padding: "7px 10px", background: C.blue, color: "#fff", borderRadius: 4, fontWeight: 800, fontSize: 13 }}>
            <span>Total</span><span>{inr(totals.grandTotal)}</span>
          </div>
        </div>
      </div>

      {/* Signatures */}
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 56, fontSize: 10, color: C.slate, pageBreakInside: "avoid" }}>
        <div style={{ borderTop: `1px solid ${C.slate}`, paddingTop: 4, width: 170, textAlign: "center" }}>{isPo ? "Supplier acknowledgement" : "Received by"}</div>
        <div style={{ borderTop: `1px solid ${C.slate}`, paddingTop: 4, width: 170, textAlign: "center" }}>Authorised signatory</div>
      </div>
    </div>
  );
}
