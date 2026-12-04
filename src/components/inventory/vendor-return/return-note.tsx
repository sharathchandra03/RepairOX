"use client";
/* A4 Purchase Return Note (print / Save as PDF). Same look as the PO / GRN print (inventory-doc-print.tsx). */
import { buildStoreInfo } from "@/lib/print-utils";
import type { InvDoc, Vendor } from "@/lib/inventory-ops";
import type { StoreSettings } from "@/lib/store-settings";
import { dispatchMethodLabel, linePurchaseRef, reasonLabel, resolutionLabel, returnTotals } from "@/lib/vendor-return";

const C = { navy: "#0F1B3D", blue: "#1F52D8", band: "#EAF0FF", border: "#CBD5E1", slate: "#475569", light: "#64748B" };
const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateOf = (iso?: string) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"; };
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function PurchaseReturnNoteA4({ doc, settings, vendor }: { doc: InvDoc; settings: StoreSettings; vendor?: Vendor }) {
  const store = buildStoreInfo(settings);
  const d = doc.data;
  const t = returnTotals(doc.lines);
  const dispatch = (d.dispatch ?? {}) as Record<string, string>;
  const refs = [...new Set(doc.lines.map(linePurchaseRef).filter(Boolean))];
  const reason = [d.primaryReason ? reasonLabel(str(d.primaryReason)) : "", str(d.secondaryReason)].filter(Boolean).join(" · ");
  const th: React.CSSProperties = { padding: "6px", fontSize: 8.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "#fff", background: C.blue, textAlign: "left" };
  const td: React.CSSProperties = { padding: "6px", fontSize: 10, borderBottom: `1px solid ${C.border}`, verticalAlign: "top" };
  const box: React.CSSProperties = { border: `1px solid ${C.border}`, borderRadius: 6 };
  const head: React.CSSProperties = { background: C.band, padding: "4px 10px", fontSize: 9, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", color: C.blue };
  return (
    <div className="a4-page font-sans" style={{ width: "210mm", minHeight: "297mm", background: "#fff", color: C.navy, padding: "12mm", boxSizing: "border-box", boxShadow: "0 2px 12px rgba(0,0,0,0.12)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderBottom: `2px solid ${C.blue}`, paddingBottom: 10 }}>
        <div style={{ display: "flex", gap: 10 }}>
          {store.logo ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={store.logo} alt="" style={{ height: 48, maxWidth: 120, objectFit: "contain" }} /> : null}
          <div>
            <p style={{ fontSize: 16, fontWeight: 800 }}>{store.storeName || "Your store"}</p>
            {store.fullAddress && <p style={{ fontSize: 10, color: C.slate, maxWidth: 300 }}>{store.fullAddress}</p>}
            <p style={{ fontSize: 10, color: C.slate }}>{[store.phone || store.mobile, store.email].filter(Boolean).join(" · ")}</p>
            {store.registrationNumber && <p style={{ fontSize: 10, color: C.slate }}>GSTIN: <b>{store.registrationNumber}</b></p>}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <p style={{ fontSize: 9, fontWeight: 700, letterSpacing: 1, color: C.light, textTransform: "uppercase" }}>Purchase Return Note</p>
          <p style={{ fontSize: 20, fontWeight: 800, color: C.blue, fontFamily: "ui-monospace, monospace" }}>{doc.id}</p>
          <p style={{ fontSize: 10, color: C.slate }}>Date: <b>{dateOf(doc.createdAt)}</b></p>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 12 }}>
        <div style={box}><div style={head}>Return to (vendor)</div>
          <div style={{ padding: "8px 10px", fontSize: 10.5, lineHeight: 1.45 }}>
            <p style={{ fontWeight: 800, fontSize: 12 }}>{doc.party || "—"}</p>
            {vendor?.contactPerson && <p>{vendor.contactPerson}{vendor.phone ? ` · ${vendor.phone}` : ""}</p>}
            {(dispatch.address || str(d.deliveryAddress) || vendor?.address) && <p style={{ color: C.slate }}>{str(d.deliveryAddress) || vendor?.address}</p>}
            {vendor?.gstNumber && <p>GSTIN: <b>{vendor.gstNumber}</b></p>}
          </div></div>
        <div style={box}><div style={head}>Return details</div>
          <div style={{ padding: "8px 10px", fontSize: 10.5, lineHeight: 1.55 }}>
            <p><b>Reason:</b> {reason || "—"}</p>
            <p><b>Requested:</b> {d.resolution ? resolutionLabel(str(d.resolution)) : "—"}</p>
            <p><b>Original purchase:</b> {refs.join(", ") || "—"}</p>
            <p><b>Vendor RMA no.:</b> {dispatch.rmaNumber || str(d.rmaNumber) || "—"}</p>
          </div></div>
      </div>

      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 14 }}>
        <thead><tr><th style={th}>#</th><th style={th}>Item</th><th style={th}>SKU</th><th style={th}>Item ID</th><th style={th}>Purchase ref</th><th style={{ ...th, textAlign: "right" }}>Qty</th><th style={th}>Reason</th><th style={{ ...th, textAlign: "right" }}>Cost</th></tr></thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={l.key ?? i}>
              <td style={td}>{i + 1}</td><td style={{ ...td, fontWeight: 600 }}>{l.name}</td><td style={td}>{l.itemId}</td>
              <td style={td}>{l.unit?.unitCode ?? "—"}{l.unit?.serial ? <><br />S/N {l.unit.serial}</> : null}</td>
              <td style={td}>{linePurchaseRef(l) || "—"}</td><td style={{ ...td, textAlign: "right" }}>{l.unit ? 1 : l.qty}</td>
              <td style={td}>{l.reason || "—"}</td><td style={{ ...td, textAlign: "right" }}>{l.unitCost != null ? inr(l.unitCost) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 14, marginTop: 12 }}>
        <div style={{ ...box, flex: 1 }}><div style={head}>Dispatch</div>
          <div style={{ padding: "8px 10px", fontSize: 10.5, lineHeight: 1.55 }}>
            <p><b>Method:</b> {dispatchMethodLabel(dispatch.method || str(d.dispatchMethod))}</p>
            {(dispatch.courierName || str(d.courierName)) && <p><b>Courier:</b> {dispatch.courierName || str(d.courierName)} {dispatch.trackingNumber || str(d.trackingNumber) ? `· ${dispatch.trackingNumber || str(d.trackingNumber)}` : ""}</p>}
            {str(d.remarks) && <p><b>Remarks:</b> {str(d.remarks)}</p>}
          </div></div>
        <div style={{ ...box, width: 220 }}><div style={head}>Estimated value</div>
          <div style={{ padding: "8px 10px", fontSize: 10.5, lineHeight: 1.7 }}>
            <p style={{ display: "flex", justifyContent: "space-between" }}><span>Purchase value</span><b>{inr(t.value)}</b></p>
            <p style={{ display: "flex", justifyContent: "space-between" }}><span>GST</span><b>{inr(t.tax)}</b></p>
            <p style={{ display: "flex", justifyContent: "space-between", borderTop: `1px solid ${C.border}`, paddingTop: 3 }}><span><b>Total</b></span><b>{inr(t.total)}</b></p>
          </div></div>
      </div>
      <p style={{ fontSize: 9, color: C.light, marginTop: 6 }}>Estimated from the original purchase cost. Final credit / refund is subject to vendor acceptance.</p>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24, marginTop: 40 }}>
        <div style={{ borderTop: `1px solid ${C.navy}`, paddingTop: 4, fontSize: 10 }}>Authorized signature — {store.storeName}</div>
        <div style={{ borderTop: `1px solid ${C.navy}`, paddingTop: 4, fontSize: 10 }}>Vendor acknowledgement (name, date, stamp)</div>
      </div>
    </div>
  );
}
