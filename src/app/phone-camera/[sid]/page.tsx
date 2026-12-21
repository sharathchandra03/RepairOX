"use client";
/* Phone side of "Sync Mobile" — public, no login. Opened by scanning the QR code
   shown in the ticket wizard. Opens the phone's own camera and sends each photo
   straight to the computer. */
import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Camera, CheckCircle2, Loader2, Smartphone, AlertCircle } from "lucide-react";
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("bad image")); i.src = url; });
    const k = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.85));
  } finally { URL.revokeObjectURL(url); }
}
export default function PhoneCameraPage() {
  const { sid } = useParams<{ sid: string }>();
  const ref = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"checking" | "ready" | "expired">("checking");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`/api/phone-camera/upload/${sid}`, { cache: "no-store" })
      .then((r) => setState(r.ok ? "ready" : "expired"))
      .catch(() => setState("expired"));
  }, [sid]);
  const onPick = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setErr("");
    for (const f of Array.from(files)) {
      try {
        const blob = await shrink(f);
        const r = await fetch(`/api/phone-camera/upload/${sid}`, { method: "POST", body: blob, headers: { "Content-Type": "image/jpeg" } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { setErr(j.error ?? "Couldn't send the photo."); if (r.status === 410) setState("expired"); break; }
        setSent((n) => n + 1);
      } catch { setErr("Couldn't send the photo. Check your connection."); break; }
    }
    setBusy(false);
  };
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col items-center justify-center gap-5 bg-[#F7F9FF] p-6 text-center">
      <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] text-white shadow-lg"><Smartphone className="h-7 w-7" /></div>
      <div>
        <h1 className="font-display text-xl font-bold text-[#2B3FA8]">RepairOX phone camera</h1>
        <p className="mt-1 text-sm text-slate-500">Photos you take here appear on the computer instantly.</p>
      </div>
      {state === "checking" && <Loader2 className="h-6 w-6 animate-spin text-[#4361EE]" />}
      {state === "expired" && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-left text-sm text-amber-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> This link has expired. Scan the QR code on the computer again.
        </div>
      )}
      {state === "ready" && (
        <>
          <button type="button" onClick={() => ref.current?.click()} disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-5 text-base font-bold text-white shadow-lg active:scale-95 disabled:opacity-60">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}
            {busy ? "Sending…" : sent ? "Take another photo" : "Take photo"}
          </button>
          <input ref={ref} type="file" accept="image/*" capture="environment" className="hidden"
            onChange={(e) => { onPick(e.target.files); e.target.value = ""; }} />
          {sent > 0 && (
            <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-600"><CheckCircle2 className="h-4 w-4" /> {sent} photo{sent > 1 ? "s" : ""} sent to the computer</p>
          )}
          {err && <p className="text-sm font-medium text-rose-600">{err}</p>}
          <p className="text-xs text-slate-400">You can close this page when you're done. The ticket allows up to 3 photos.</p>
        </>
      )}
    </main>
  );
}
