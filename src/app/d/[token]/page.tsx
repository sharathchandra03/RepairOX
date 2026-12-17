"use client";
/* Public customer document page — no login.
   Opened from the link staff share on WhatsApp / email (/d/<token>). Data comes
   ONLY from GET /api/share/<token> (one scrubbed document + print settings) and
   is rendered with the SAME print templates staff use, so the customer sees
   exactly the printout. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Download, FileText, Loader2, MessageCircle, Phone, Printer } from "lucide-react";
import { rowToInvoice, rowToTicket } from "@/lib/store";
import { dbRowToSettings } from "@/lib/store-settings";
import { rowToQuotation, buildQuotationMessage, warrantyLabel, formatIssueList, DEFAULT_QUOTATION_POLICY, getQuotationPdfFilename } from "@/lib/quotation-data";
import {
  buildInvoicePrintData, buildTicketPrintData, buildQuotationPrintData, buildStoreInfo,
  type PrintDocumentData,
} from "@/lib/print-utils";
import { generatePdfFromData, getInvoicePdfFilename, getTicketPdfFilename } from "@/lib/pdf-generator";
import { A4Template } from "@/components/print/a4-template";
import { ThermalTemplate } from "@/components/print/thermal-template";

type Store = { name: string | null; phone: string | null };
type Payload =
  | { ok: true; type: "invoice" | "ticket" | "quotation"; format: "a4" | "thermal"; row: Record<string, any>; ticketNo: string | null; settings: Record<string, unknown>; store: Store }
  | { ok: false; error: string; store?: Store };

const NOUN = { invoice: "Invoice", ticket: "Service Ticket", quotation: "Quotation" } as const;
const PAGE_W = 794;

function digits(p: string | null | undefined) {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length === 10 ? `91${d}` : d;
}

export default function SharedDocumentPage() {
  const { token } = useParams<{ token: string }>();
  const [res, setRes] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/share/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { if (live) setRes(j); })
      .catch(() => { if (live) setRes({ ok: false, error: "We couldn't load this document. Check your internet connection and try again." }); });
    return () => { live = false; };
  }, [token]);

  const doc = useMemo(() => {
    if (!res || !res.ok) return null;
    const settings = dbRowToSettings(res.settings);
    if (res.type === "invoice") {
      const inv = rowToInvoice(res.row);
      const proforma = inv.documentType === "proforma";
      return {
        data: buildInvoicePrintData(settings, inv, res.ticketNo ?? inv.ticketId),
        ref: inv.id, title: proforma ? "Proforma Invoice" : "Invoice",
        filename: getInvoicePdfFilename(inv.id, inv.invoiceType, inv.serviceCategory),
      };
    }
    if (res.type === "ticket") {
      const t = rowToTicket(res.row);
      const data = buildTicketPrintData(settings, t);
      return { data, ref: t.ticketNo || t.id, title: data.printTitle || NOUN.ticket, filename: getTicketPdfFilename(t.id) };
    }
    const q = rowToQuotation(res.row);
    const message = buildQuotationMessage(q, buildStoreInfo(settings), DEFAULT_QUOTATION_POLICY);
    const data = buildQuotationPrintData(settings, {
      quotationNo: q.quotationNo || q.id, source: q.source, leadNo: q.leadNo, createdAt: q.createdAt, validUntil: q.validUntil,
      status: q.status, customerName: q.customerName, phone: q.phone, email: q.email, location: q.location,
      salesAgentName: q.salesAgentName, device: q.device, issue: formatIssueList(q.issue), warrantyLabel: warrantyLabel(q.warranty),
      items: q.items.map((it) => ({ name: it.name, description: it.description, qty: it.qty, unitPrice: it.unitPrice, total: it.total })),
      subtotal: q.subtotal, discount: q.discount, amount: q.amount, note: q.note,
    }, message.paragraphs);
    return { data, ref: q.quotationNo || q.id, title: NOUN.quotation, filename: getQuotationPdfFilename(q) };
  }, [res]);

  const store = (res && "store" in res ? res.store : undefined) ?? { name: null, phone: null };

  useEffect(() => {
    if (doc) document.title = `${doc.title} ${doc.ref}${store.name ? ` · ${store.name}` : ""}`;
  }, [doc, store.name]);

  const download = async () => {
    if (!doc || busy) return;
    setBusy(true);
    try {
      const blob = await generatePdfFromData(doc.data);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = doc.filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally { setBusy(false); }
  };

  if (!res) {
    return (
      <Shell>
        <div className="grid flex-1 place-items-center py-24"><Loader2 className="h-8 w-8 animate-spin text-[#4361EE]" /></div>
      </Shell>
    );
  }

  if (!res.ok || !doc) {
    const msg = !res.ok ? res.error : "This document is no longer available.";
    return (
      <Shell>
        <div className="mx-auto mt-16 w-full max-w-md rounded-2xl border border-border bg-white p-8 text-center shadow-card">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#EEF1FD] text-[#4361EE]"><FileText className="h-7 w-7" /></span>
          <h1 className="mt-4 text-lg font-bold text-foreground">{msg}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Please contact {store.name || "the store"}{store.phone ? <> at <a className="font-semibold text-[#4361EE]" href={`tel:${store.phone}`}>{store.phone}</a></> : null} for a new link.
          </p>
          {store.phone && <StoreButtons phone={store.phone} />}
        </div>
      </Shell>
    );
  }

  const isThermal = res.format === "thermal";
  return (
    <Shell>
      <header className="print-hide sticky top-0 z-20 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] text-white shadow-[0_6px_20px_-10px_rgba(30,40,120,0.6)]">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold leading-tight">{store.name || "Your document"}</p>
            <p className="truncate text-[12px] text-white/80">{doc.title} · {doc.ref}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={download} disabled={busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-[13px] font-bold text-[#2B3FA8] shadow-sm transition hover:bg-[#EEF1FD] disabled:opacity-60">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} PDF
            </button>
            <button type="button" onClick={() => window.print()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/15 px-3.5 text-[13px] font-semibold text-white ring-1 ring-inset ring-white/40 transition hover:bg-white/25">
              <Printer className="h-4 w-4" /> Print
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-3 py-4 sm:px-4 sm:py-6">
        <div className="print-area d-doc" style={{ display: "block", padding: 0 }}>
          {isThermal ? (
            <div className="mx-auto w-fit overflow-hidden rounded-xl bg-white shadow-[0_10px_30px_-12px_rgba(20,30,80,0.45)] ring-1 ring-black/10">
              <ThermalTemplate data={doc.data} />
            </div>
          ) : (
            <FitA4 data={doc.data} />
          )}
        </div>
        {store.phone && (
          <div className="print-hide mx-auto mt-5 max-w-md text-center">
            <p className="text-[12.5px] text-muted-foreground">Questions about this {doc.title.toLowerCase()}? Contact {store.name || "the store"}.</p>
            <StoreButtons phone={store.phone} />
          </div>
        )}
      </main>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="d-shell flex h-[100dvh] flex-col overflow-y-auto bg-[#EEF1F8]">
      <style>{`@media print{.d-shell{height:auto!important;overflow:visible!important;background:#fff!important}.d-doc .d-frame{width:auto!important;height:auto!important;box-shadow:none!important;border:0!important}.d-doc .d-page{transform:none!important}}`}</style>
      {children}
    </div>
  );
}

function StoreButtons({ phone }: { phone: string }) {
  return (
    <div className="mt-3 flex justify-center gap-2">
      <a href={`tel:${phone}`} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#4361EE] px-4 text-[13px] font-semibold text-white transition hover:bg-[#3450D8]"><Phone className="h-4 w-4" /> Call</a>
      <a href={`https://wa.me/${digits(phone)}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-[13px] font-semibold text-white transition hover:bg-emerald-700"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
    </div>
  );
}

/** The A4 page scaled to the screen width (no sideways scrolling on phones). */
function FitA4({ data }: { data: PrintDocumentData }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(PAGE_W);
  const [h, setH] = useState(1123);
  useEffect(() => {
    const box = boxRef.current, page = pageRef.current;
    if (!box || !page) return;
    const ro = new ResizeObserver(() => { setW(box.clientWidth); setH(page.scrollHeight); });
    ro.observe(box); ro.observe(page);
    setW(box.clientWidth); setH(page.scrollHeight);
    return () => ro.disconnect();
  }, []);
  const scale = Math.min(1, w / PAGE_W);
  return (
    <div ref={boxRef} className="w-full">
      <div className="d-frame mx-auto overflow-hidden bg-white shadow-[0_10px_30px_-12px_rgba(20,30,80,0.45)] ring-1 ring-black/10" style={{ width: PAGE_W * scale, height: h * scale }}>
        <div ref={pageRef} className="d-page" style={{ width: PAGE_W, transform: `scale(${scale})`, transformOrigin: "top left" }}>
          <A4Template data={data} />
        </div>
      </div>
    </div>
  );
}
