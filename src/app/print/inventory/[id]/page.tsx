"use client";
/* Print preview for a purchasing document (PO / GRN / Direct Purchase): /print/inventory/<doc id>. */
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, FileText, Printer } from "lucide-react";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { useStoreSettings } from "@/lib/store-settings";
import { InventoryDocA4, inventoryDocTitle } from "@/components/inventory/inventory-doc-print";
import { PurchaseReturnNoteA4 } from "@/components/inventory/vendor-return/return-note";

export default function InventoryDocPrintPage() {
  const params = useParams();
  const router = useRouter();
  const id = decodeURIComponent((params.id as string) || "");
  const { getDoc, vendors, ready } = useInventoryOps();
  const { settings, hydrated } = useStoreSettings();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const doc = getDoc(id);
  const supported = !!doc && (doc.type === "purchase_order" || doc.type === "grn" || doc.type === "vendor_return");

  useEffect(() => {
    if (!mounted || !supported || new URLSearchParams(window.location.search).get("auto") !== "1") return;
    const t = setTimeout(() => window.print(), 600);
    return () => clearTimeout(t);
  }, [mounted, supported]);

  if (!mounted || !hydrated || !ready) {
    return <div className="grid min-h-screen place-items-center" style={{ background: "#f3f4f6" }}><div className="h-8 w-8 animate-spin rounded-full border-2 border-[#4361EE] border-r-transparent" /></div>;
  }
  if (!doc || !supported) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4" style={{ background: "#f3f4f6" }}>
        <FileText style={{ width: 32, height: 32, color: "#9ca3af" }} />
        <h2 style={{ fontSize: 18, fontWeight: 700 }}>Document not found</h2>
        <p style={{ fontSize: 14, color: "#6b7280" }}>“{id}” does not exist or you don&apos;t have access to it.</p>
        <button onClick={() => router.back()} style={{ display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 8, background: "#2B3553", padding: "8px 16px", fontSize: 14, fontWeight: 500, color: "#fff", border: "none", cursor: "pointer" }}>
          <ArrowLeft className="rox-back-arrow" style={{ width: 16, height: 16 }} /> Go Back
        </button>
      </div>
    );
  }
  const vendor = vendors.find((v) => v.name === doc.party);
  return (
    <div className="print-page-wrapper print-screen-shell">
      <div className="print-hide" style={{ position: "sticky", top: 0, zIndex: 50, background: "#fff", borderBottom: "1px solid #e5e7eb" }}>
        <div style={{ maxWidth: 1280, margin: "0 auto", padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button
              onClick={() => (window.history.length > 1 ? router.back() : window.close())}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 8, border: "1px solid #2B3553", background: "#2B3553", padding: "6px 14px", fontSize: 12, fontWeight: 600, color: "#fff", cursor: "pointer" }}
            >
              <ArrowLeft className="rox-back-arrow" style={{ width: 14, height: 14 }} /> Back
            </button>
            <div>
              <p style={{ fontSize: 14, fontWeight: 600, color: "#1f2937" }}>Print Preview — {doc.type === "vendor_return" ? "Purchase Return Note" : inventoryDocTitle(doc)}</p>
              <p style={{ fontSize: 11, color: "#6b7280" }}>#{doc.id}</p>
            </div>
          </div>
          <button onClick={() => window.print()} style={{ display: "inline-flex", alignItems: "center", gap: 6, borderRadius: 8, background: "#2B3553", padding: "8px 16px", fontSize: 14, fontWeight: 500, color: "#fff", border: "none", cursor: "pointer" }}>
            <Printer style={{ width: 16, height: 16 }} /> Print / Save PDF
          </button>
        </div>
      </div>
      <div className="print-scroll-region">
        <div className="print-area">
          {doc.type === "vendor_return" ? <PurchaseReturnNoteA4 doc={doc} settings={settings} vendor={vendor} /> : <InventoryDocA4 doc={doc} settings={settings} vendor={vendor} />}
        </div>
      </div>
    </div>
  );
}
