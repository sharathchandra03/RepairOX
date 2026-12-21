"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Lead ID Token.
   The Lead ID (L-003) is the ONE constant that links a customer to the shop.
   A Sales Agent / Field Manager shares this token (as an image) with the
   customer; the customer quotes the Lead ID at the store, and the store pushes
   that lead to a Ticket. A field trip shares the Lead ID it came from (its own
   FJ- id only when it was created without a lead).
   The card is drawn with INLINE styles only so html2canvas captures it exactly
   as shown (no Tailwind colour functions to trip over).
   ────────────────────────────────────────────────────────────────────────── */
import { forwardRef, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import QRCode from "qrcode";
import html2canvas from "html2canvas";
import { Check, Copy, Download, Share2, Ticket as TicketIcon, X } from "lucide-react";
import { useStoreSettings } from "@/lib/store-settings";
import { toast } from "@/components/ui/toaster";
export interface LeadTokenData {
  /** Business id shown on the token: L-003 (or FJ-003 for a trip with no lead). */
  id: string;
  customer: string;
  device?: string;
  issue?: string;
  /** Sales Agent (or Field Manager) who shares the token. */
  agent?: string;
  /** Creation / scheduled date, already formatted for display. */
  date?: string;
  /** "Lead" or "Field Trip" label under the ID. */
  kind?: "Lead" | "Field Trip";
}
const fmtDate = (d?: string) => {
  if (!d) return "";
  const dt = new Date(d.length <= 10 ? `${d}T00:00:00` : d);
  return isNaN(+dt) ? "" : dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
/** Token for a lead: the lead number is the identifier. */
export function tokenFromLead(l: { leadNo: string; name: string; device?: string; issue?: string; assignedToName?: string; agent?: string; date?: string }): LeadTokenData {
  return { id: l.leadNo, customer: l.name, device: l.device, issue: l.issue, agent: l.assignedToName || l.agent, date: fmtDate(l.date), kind: "Lead" };
}
/** Token for a field trip: shares the Lead ID it came from; its own FJ id only when it has no lead. */
export function tokenFromFieldJob(j: { jobNo: string; leadNo?: string; customer: string; device?: string; issue?: string; salesPersonName?: string; fieldManagerName?: string; pickupDate?: string }): LeadTokenData {
  return { id: j.leadNo || j.jobNo, customer: j.customer, device: j.device, issue: j.issue, agent: j.salesPersonName || j.fieldManagerName, date: fmtDate(j.pickupDate), kind: j.leadNo ? "Lead" : "Field Trip" };
}
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const MONO = "'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace";
function Row({ label, value }: { label: string; value: string }) {
  /* No overflow/ellipsis: html2canvas clips such text. Long values simply wrap onto more lines. */
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, padding: "11px 0", borderBottom: "1px dashed #D5DBF5" }}>
      <span style={{ width: 92, flexShrink: 0, fontSize: 10.5, fontWeight: 700, letterSpacing: 1.2, textTransform: "uppercase", color: "#7C88C4", lineHeight: "20px" }}>{label}</span>
      <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 600, color: "#1B2559", textAlign: "right", lineHeight: "20px", wordBreak: "break-word" }}>{value}</span>
    </div>
  );
}
export const LeadTokenCard = forwardRef<HTMLDivElement, { data: LeadTokenData; storeName: string; storePhone?: string; qr: string; logo?: string }>(
  function LeadTokenCard({ data, storeName, storePhone, qr, logo }, ref) {
    const rows: [string, string][] = [
      ["Name", data.customer], ["Device", data.device || ""], ["Issue", data.issue || ""],
      ["Sales agent", data.agent || ""], ["Date", data.date || ""],
    ].filter(([, v]) => !!v) as [string, string][];
    return (
      <div ref={ref} style={{ width: 380, fontFamily: FONT, background: "#EEF1FD", padding: 18, boxSizing: "border-box" }}>
        <div style={{ position: "relative", background: "#FFFFFF", borderRadius: 24, overflow: "hidden", boxShadow: "0 18px 40px -18px rgba(43,63,168,0.55)" }}>
          {/* Header band */}
          <div style={{ background: "linear-gradient(135deg, #2B3FA8 0%, #4361EE 100%)", padding: "20px 22px 54px", color: "#fff" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                {logo ? (
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: "#fff", border: "1px solid rgba(255,255,255,0.6)", flexShrink: 0, padding: 4, boxSizing: "border-box" }}>
                    <div style={{ width: "100%", height: "100%", backgroundImage: `url(${logo})`, backgroundSize: "contain", backgroundRepeat: "no-repeat", backgroundPosition: "center" }} />
                  </div>
                ) : (
                  <div style={{ width: 44, height: 44, borderRadius: 12, background: "rgba(255,255,255,0.2)", border: "1px solid rgba(255,255,255,0.35)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none"><path d="M5 13l3 3 4-6 3 4 4-7" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 800, lineHeight: "20px", maxWidth: 190, wordBreak: "break-word" }}>{storeName}</div>
                  <div style={{ fontSize: 11, opacity: 0.85, letterSpacing: 0.4, lineHeight: "16px" }}>Service token</div>
                </div>
              </div>
              <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 2, lineHeight: "14px", padding: "6px 12px", borderRadius: 999, flexShrink: 0, background: "rgba(255,255,255,0.18)", border: "1px solid rgba(255,255,255,0.35)" }}>TOKEN</div>
            </div>
          </div>
          {/* Lead ID plate, overlapping the header */}
          <div style={{ margin: "-34px 22px 0", position: "relative", background: "#fff", borderRadius: 18, padding: "16px 18px 14px", textAlign: "center", boxShadow: "0 10px 26px -14px rgba(43,63,168,0.5)", border: "1px solid #DCE2FA" }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 2.2, color: "#7C88C4", textTransform: "uppercase", lineHeight: "16px" }}>{data.kind === "Field Trip" ? "Field Trip ID" : "Your Lead ID"}</div>
            <div style={{ fontFamily: MONO, fontSize: 44, fontWeight: 800, letterSpacing: 3, color: "#2B3FA8", lineHeight: "54px", marginTop: 2 }}>{data.id}</div>
          </div>
          {/* Details */}
          <div style={{ padding: "12px 22px 6px" }}>
            {rows.map(([l, v]) => <Row key={l} label={l} value={v} />)}
          </div>
          {/* Tear line with notches */}
          <div style={{ position: "relative", height: 22, marginTop: 6 }}>
            <div style={{ position: "absolute", left: 18, right: 18, top: 10, borderTop: "2px dashed #C9D1F3" }} />
            <div style={{ position: "absolute", left: -11, top: 0, width: 22, height: 22, borderRadius: 11, background: "#EEF1FD" }} />
            <div style={{ position: "absolute", right: -11, top: 0, width: 22, height: 22, borderRadius: 11, background: "#EEF1FD" }} />
          </div>
          {/* Stub: QR + instruction */}
          <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "10px 22px 22px" }}>
            {qr ? <img src={qr} alt="" width={86} height={86} style={{ borderRadius: 10, border: "1px solid #DCE2FA", padding: 4, background: "#fff", flexShrink: 0 }} /> : <div style={{ width: 86, height: 86 }} />}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: "#1B2559", lineHeight: "18px" }}>Show this ID at the store</div>
              <div style={{ fontSize: 11.5, color: "#5B6590", lineHeight: "17px", marginTop: 4 }}>Quote <b style={{ color: "#2B3FA8" }}>{data.id}</b> to the store team. No phone number needed.</div>
              {storePhone ? <div style={{ fontSize: 11, color: "#7C88C4", marginTop: 6, fontWeight: 600, lineHeight: "16px" }}>{storePhone}</div> : null}
            </div>
          </div>
        </div>
      </div>
    );
  },
);
/** Preview + Download / Copy / Share for a Lead ID token. */
export function LeadTokenDialog({ data, onClose }: { data: LeadTokenData | null; onClose: () => void }) {
  const { settings } = useStoreSettings();
  const cardRef = useRef<HTMLDivElement>(null);
  const [qr, setQr] = useState("");
  const [logo, setLogo] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!data) return;
    let live = true;
    QRCode.toDataURL(data.id, { margin: 0, width: 240, color: { dark: "#2B3FA8", light: "#FFFFFF" } })
      .then((u) => { if (live) setQr(u); }).catch(() => { if (live) setQr(""); });
    return () => { live = false; };
  }, [data]);
  /* Whatever image is uploaded as the store logo: load it as a data URL so the exported PNG always includes it. */
  useEffect(() => {
    const src = settings.logo;
    if (!data || !src) { setLogo(""); return; }
    if (src.startsWith("data:")) { setLogo(src); return; }
    let live = true;
    fetch(src, { mode: "cors" }).then((r) => r.blob()).then((b) => new Promise<string>((res, rej) => {
      const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(b);
    })).then((u) => { if (live) setLogo(u); }).catch(() => { if (live) setLogo(""); });
    return () => { live = false; };
  }, [data, settings.logo]);
  useEffect(() => {
    if (!data) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [data, onClose]);
  if (!data || !mounted) return null;
  const fileName = `${data.id}-token.png`;
  const render = async (): Promise<Blob | null> => {
    if (!cardRef.current) return null;
    const canvas = await html2canvas(cardRef.current, { scale: 3, backgroundColor: null, useCORS: true });
    return new Promise((res) => canvas.toBlob((b) => res(b), "image/png"));
  };
  const run = async (fn: (blob: Blob) => Promise<void>) => {
    setBusy(true);
    try {
      const blob = await render();
      if (!blob) throw new Error("render");
      await fn(blob);
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") toast.error("Couldn't create the token image", { description: "Please try again." });
    } finally { setBusy(false); }
  };
  const download = () => run(async (blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = fileName; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  const copy = () => run(async (blob) => {
    if (!navigator.clipboard || typeof ClipboardItem === "undefined") { toast.error("Copy isn't supported in this browser", { description: "Use Download instead." }); return; }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    setCopied(true); setTimeout(() => setCopied(false), 1800);
  });
  const share = () => run(async (blob) => {
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: `${data.id} token`, text: `Your Lead ID is ${data.id}. Quote it at the store.` });
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = fileName; a.click();
      toast.info("Sharing isn't available here", { description: "The token image was downloaded instead." });
    }
  });
  return createPortal(
    <div className="fixed inset-0 z-[9998] grid place-items-center bg-foreground/40 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <motion.div initial={{ scale: 0.96, opacity: 0, y: 10 }} animate={{ scale: 1, opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 300, damping: 26 }}
        onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Lead ID token"
        className="flex max-h-[94vh] w-full max-w-[440px] flex-col overflow-hidden rounded-2xl bg-[#F7F9FF] shadow-2xl">
        <div className="flex items-center justify-between bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-5 text-white">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><TicketIcon className="h-[18px] w-[18px]" /></span>
            <div>
              <p className="text-[15px] font-bold leading-tight">Share Lead ID token</p>
              <p className="text-[12px] text-white/80">{data.id} · send it to the customer</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg border border-white/50 text-white transition hover:bg-white/15"><X className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-5">
          <div className="mx-auto w-fit"><LeadTokenCard ref={cardRef} data={data} storeName={settings.storeName} storePhone={settings.phone} qr={qr} logo={logo} /></div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#B3BFF6]/50 bg-[#EEF1FD]/60 px-6 py-4">
          <button type="button" disabled={busy} onClick={copy} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#4361EE]/30 bg-white px-3.5 text-[13px] font-semibold text-[#3347B8] transition hover:bg-[#EEF1FD] disabled:opacity-60">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? "Copied" : "Copy image"}
          </button>
          <button type="button" disabled={busy} onClick={download} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#4361EE]/30 bg-white px-3.5 text-[13px] font-semibold text-[#3347B8] transition hover:bg-[#EEF1FD] disabled:opacity-60">
            <Download className="h-4 w-4" />Download
          </button>
          <button type="button" disabled={busy} onClick={share} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-4 text-[13px] font-bold text-white shadow-md transition hover:brightness-110 disabled:opacity-60">
            <Share2 className="h-4 w-4" />{busy ? "Preparing…" : "Share"}
          </button>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
