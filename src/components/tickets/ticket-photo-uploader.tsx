"use client";
/**
 * Ticket wizard → Upload step body.
 *
 * Two sources (built for laptops first):
 *   • Take Photo        — opens the webcam in a centred dialog (getUserMedia);
 *                          falls back to the device camera picker on phones.
 *   • Choose Photos     — drag & drop or browse JPG / PNG / WebP files.
 *   • Sync Mobile       — scan a QR code and use the phone as a wireless camera;
 *                          each photo it takes lands here (api/phone-camera).
 * Each new photo can be framed (drag + zoom) in the Adjust dialog.
 * Every photo is compressed to a JPEG under 1 MB before it's accepted, and the
 * ticket holds at most 3. Nothing is uploaded here: the wizard uploads the
 * pending photos right after the ticket is saved (lib/ticket-photos.ts).
 */
import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Camera, ImagePlus, X, Loader2, Trash2, ImageOff, RefreshCw, Crop, Smartphone, CheckCircle2 } from "lucide-react";
import QRCode from "qrcode";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { PhotoAdjustDialog } from "@/components/tickets/photo-adjust-dialog";
import { Button } from "@/components/ui/button";
import { ModalPortal, Z } from "@/components/ui/modal-portal";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import {
  TICKET_PHOTO_MAX, TICKET_PHOTO_ACCEPT, preparePhoto, releasePending, formatPhotoSize,
  type PendingPhoto, type TicketPhoto,
} from "@/lib/ticket-photos";

export function TicketPhotoUploader({
  pending,
  onPendingChange,
  existing = [],
  removedIds = [],
  onRemoveExisting,
  compact = false,
}: {
  pending: PendingPhoto[];
  onPendingChange: (next: PendingPhoto[]) => void;
  /** Already-saved photos (edit mode). */
  existing?: TicketPhoto[];
  /** Saved photos the user marked for removal (applied on save). */
  removedIds?: string[];
  onRemoveExisting?: (id: string) => void;
  /** Tighter layout for a half-width column (ticket wizard Photos + Confirmation step). */
  compact?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const mobileCamRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [adjustId, setAdjustId] = useState<string | null>(null);
  const adjusting = pending.find((p) => p.id === adjustId) ?? null;

  const keptExisting = existing.filter((p) => !removedIds.includes(p.id));
  const used = keptExisting.length + pending.length;
  const room = Math.max(0, TICKET_PHOTO_MAX - used);
  const full = room === 0;

  const addBlobs = async (items: { blob: Blob; name: string; source: "camera" | "upload" }[], autoAdjust = true) => {
    if (items.length === 0) return;
    if (full) { toast.error(`Only ${TICKET_PHOTO_MAX} photos per ticket`, { description: "Remove one to add another." }); return; }
    const take = items.slice(0, room);
    if (items.length > take.length) {
      toast.info(`Only ${TICKET_PHOTO_MAX} photos per ticket`, { description: `Added the first ${take.length}.` });
    }
    setBusy(true);
    const next = [...pending];
    for (const it of take) {
      try { next.push(await preparePhoto(it.blob, it.name, it.source)); }
      catch (e: any) { toast.error("Photo not added", { description: e?.message ?? "Couldn't read that image." }); }
    }
    setBusy(false);
    onPendingChange(next);
    // A single new photo opens straight into Adjust so the user can frame it.
    const added = next.slice(pending.length);
    if (autoAdjust && added.length === 1) setAdjustId(added[0].id);
  };

  const applyAdjust = async (crop: PendingPhoto["crop"]) => {
    if (!adjusting) return;
    try {
      const redone = await preparePhoto(adjusting.original, adjusting.originalName, adjusting.source, crop);
      releasePending(adjusting);
      onPendingChange(pending.map((p) => (p.id === adjusting.id ? { ...redone, id: adjusting.id } : p)));
      setAdjustId(null);
    } catch (e: any) {
      toast.error("Couldn't adjust photo", { description: e?.message });
    }
  };

  const onFiles = (files: FileList | null, source: "camera" | "upload") => {
    if (!files) return;
    addBlobs(Array.from(files).map((f) => ({ blob: f, name: f.name, source })));
  };

  const openCamera = () => {
    if (full) { toast.error(`Only ${TICKET_PHOTO_MAX} photos per ticket`, { description: "Remove one to add another." }); return; }
    if (typeof navigator !== "undefined" && !!navigator.mediaDevices && "getUserMedia" in navigator.mediaDevices) setCameraOpen(true);
    else mobileCamRef.current?.click();
  };

  const addBlobsRef = useRef(addBlobs);
  addBlobsRef.current = addBlobs;
  const openSync = () => {
    if (full) { toast.error(`Only ${TICKET_PHOTO_MAX} photos per ticket`, { description: "Remove one to add another." }); return; }
    setSyncOpen(true);
  };
  const removePending = (id: string) => {
    const p = pending.find((x) => x.id === id);
    if (p) releasePending(p);
    onPendingChange(pending.filter((x) => x.id !== id));
  };

  const cardBase = cn("group relative flex items-center rounded-2xl border text-left transition disabled:cursor-not-allowed disabled:opacity-55", compact ? "min-w-0 flex-col justify-center gap-2 px-2 py-4 text-center" : "gap-4 p-5");
  const iconBase = cn("grid place-items-center border border-border bg-white text-brand-700 shadow-card transition group-hover:scale-105", compact ? "h-11 w-11 rounded-xl" : "h-14 w-14 rounded-2xl");
  const titleCls = compact ? "font-display text-[15px] font-bold leading-tight" : "font-display text-lg font-bold";
  const descCls = compact ? "text-[12px] leading-snug text-muted-foreground" : "text-sm text-muted-foreground";

  return (
    <div>
      <div className={cn("grid grid-cols-1", compact ? "grid-cols-3 gap-2.5" : "gap-4 sm:grid-cols-3")}>
        <motion.button
          type="button"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          onClick={openCamera}
          disabled={busy || full}
          className={cn(cardBase, "border-border bg-gradient-to-b from-indigo-50/40 to-white hover:border-indigo-200")}
        >
          <span className={iconBase}><Camera className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <p className={titleCls}>Take Photo</p>
            <p className={descCls}>{compact ? "Use webcam" : "Use the webcam to capture the device"}</p>
          </div>
        </motion.button>

        {/* Drop zone — drag photos onto it or click to browse. */}
        <motion.button
          type="button"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          onClick={() => fileRef.current?.click()}
          disabled={busy || full}
          onDragOver={(e) => { e.preventDefault(); if (!full) setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); onFiles(e.dataTransfer.files, "upload"); }}
          className={cn(
            cardBase,
            "border-dashed [&>*]:pointer-events-none",
            dragOver
              ? "border-[#4361EE] bg-[#EEF1FD] ring-4 ring-[#4361EE]/10"
              : "border-[#4361EE]/35 bg-gradient-to-b from-indigo-50/40 to-white hover:border-[#4361EE]/60"
          )}
        >
          <span className={cn(iconBase, dragOver && "scale-105 text-[#4361EE]")}><ImagePlus className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <p className={titleCls}>{dragOver ? "Drop to add" : "Choose Photos"}</p>
            <p className={descCls}>
              {compact ? <>Drop or <span className="font-semibold text-[#4361EE]">browse</span></> : <>Drag &amp; drop here or <span className="font-semibold text-[#4361EE]">browse</span> · JPG, PNG, WebP</>}
            </p>
          </div>
        </motion.button>
        {/* Sync Mobile — the phone becomes a wireless camera. */}
        <motion.button
          type="button"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          onClick={openSync}
          disabled={busy || full}
          className={cn(cardBase, "border-border bg-gradient-to-b from-emerald-50/50 to-white hover:border-emerald-300")}
        >
          <span className={cn(iconBase, "text-emerald-600")}><Smartphone className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <p className={titleCls}>Sync Mobile</p>
            <p className={descCls}>{compact ? "Use your phone" : "Scan a QR code and use your phone as a wireless camera"}</p>
          </div>
        </motion.button>
      </div>
      <input ref={fileRef} type="file" accept={TICKET_PHOTO_ACCEPT} multiple className="hidden"
        onChange={(e) => { onFiles(e.target.files, "upload"); e.target.value = ""; }} />
      <input ref={mobileCamRef} type="file" accept="image/*" capture="environment" className="hidden"
        onChange={(e) => { onFiles(e.target.files, "camera"); e.target.value = ""; }} />

      <div className={compact ? "mt-4" : "mt-5"}>
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-muted-foreground">Device photos</p>
          <p className={cn("text-[11px] font-semibold tabular-nums", full ? "text-[#4361EE]" : "text-muted-foreground")}>
            {used} / {TICKET_PHOTO_MAX} · max 1 MB each
          </p>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-3">
          {keptExisting.map((p) => (
            <PhotoTile key={p.id} url={p.url} name={p.name} size={p.size} badge="Saved"
              onRemove={onRemoveExisting ? () => onRemoveExisting(p.id) : undefined} />
          ))}
          {pending.map((p) => (
            <PhotoTile key={p.id} url={p.previewUrl} name={p.name} size={p.size} badge="New"
              onRemove={() => removePending(p.id)} onAdjust={() => setAdjustId(p.id)} />
          ))}
          {Array.from({ length: room }).map((_, i) => (
            <button
              key={`slot-${i}`}
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className={cn("grid place-items-center rounded-xl border-2 border-dashed border-[#4361EE]/30 bg-white/60 text-[12px] text-muted-foreground transition hover:border-[#4361EE]/50 hover:text-[#4361EE]", compact ? "aspect-square" : "aspect-[4/3]")}
            >
              {busy && i === 0 ? <Loader2 className="h-5 w-5 animate-spin text-[#4361EE]" /> : <span>Empty slot</span>}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Use <span className="font-medium text-foreground">Adjust</span> on a photo to drag and zoom what it shows. Large photos are resized to stay under 1 MB; they're saved with the ticket.
        </p>
      </div>

      <PhotoAdjustDialog photo={adjusting} onClose={() => setAdjustId(null)} onApply={applyAdjust} />
      <SyncMobileDialog
        open={syncOpen && !full}
        onClose={() => setSyncOpen(false)}
        room={room}
        onPhotos={(blobs) => addBlobsRef.current(blobs.map((b, i) => ({ blob: b, name: `phone-${Date.now()}-${i}.jpg`, source: "camera" as const })), false)}
      />
      <WebcamDialog
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(blob) => { setCameraOpen(false); addBlobs([{ blob, name: `camera-${Date.now()}.jpg`, source: "camera" }]); }}
      />
    </div>
  );
}

function PhotoTile({ url, name, size, badge, onRemove, onAdjust }: { url: string; name: string; size: number; badge: string; onRemove?: () => void; onAdjust?: () => void }) {
  const [broken, setBroken] = useState(false);
  return (
    <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
      className="group relative aspect-[4/3] overflow-hidden rounded-xl border border-border bg-zinc-100 shadow-card">
      {url && !broken ? (
        <img src={url} alt={name} onError={() => setBroken(true)} className="h-full w-full object-cover" />
      ) : (
        <div className="grid h-full place-items-center text-muted-foreground"><ImageOff className="h-6 w-6" /></div>
      )}
      <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-[#4361EE] shadow-sm">{badge}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${name}`}
          className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-white/90 text-rose-600 shadow-sm transition hover:bg-rose-50">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/65 to-transparent px-2 pb-1.5 pt-5">
        <p className="min-w-0 truncate text-[10px] text-white/90" title={name}>{name} · {formatPhotoSize(size)}</p>
        {onAdjust && (
          <button type="button" onClick={onAdjust} aria-label={`Adjust ${name}`}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-[#4361EE] shadow-sm transition hover:bg-white">
            <Crop className="h-3 w-3" /> Adjust
          </button>
        )}
      </div>
    </motion.div>
  );
}

/** Centred webcam capture dialog (laptops). */
function WebcamDialog({ open, onClose, onCapture }: { open: boolean; onClose: () => void; onCapture: (b: Blob) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const start = async () => {
    setError(""); setReady(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: "environment" }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => {}); }
      setReady(true);
    } catch (e: any) {
      setError(e?.name === "NotAllowedError" ? "Camera permission was blocked. Allow camera access in the browser and try again." : "No camera found on this computer.");
    }
  };

  useEffect(() => {
    if (!open) { stop(); setShot(null); return; }
    start();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const capture = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
    c.toBlob((b) => { if (b) setShot({ blob: b, url: URL.createObjectURL(b) }); }, "image/jpeg", 0.9);
  };

  const retake = () => { if (shot) URL.revokeObjectURL(shot.url); setShot(null); };

  return (
    <ModalPortal>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className={`fixed inset-0 ${Z.overlay} grid place-items-center bg-foreground/50 p-4 backdrop-blur-[2px]`} onClick={onClose}>
            <motion.div initial={{ scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Take photo"
              className="w-full max-w-2xl overflow-hidden rounded-2xl bg-card shadow-2xl ring-1 ring-border">
              <div className="flex items-center justify-between border-b border-border px-5 py-3">
                <p className="text-sm font-bold">Take Photo</p>
                <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="relative aspect-video bg-black">
                {error ? (
                  <div className="grid h-full place-items-center p-6 text-center text-sm text-white/80">{error}</div>
                ) : (
                  <>
                    {/* The video stays mounted so "Retake" resumes the live stream. */}
                    <video ref={videoRef} playsInline muted className={cn("h-full w-full object-contain", shot && "invisible")} />
                    {shot && <img src={shot.url} alt="Captured" className="absolute inset-0 h-full w-full object-contain" />}
                    {!ready && !shot && <div className="absolute inset-0 grid place-items-center"><Loader2 className="h-6 w-6 animate-spin text-white/80" /></div>}
                  </>
                )}
              </div>
              <div className="flex justify-end gap-2 px-5 py-3">
                <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
                {shot ? (
                  <>
                    <Button variant="outline" size="sm" onClick={retake}><RefreshCw className="h-3.5 w-3.5" /> Retake</Button>
                    <Button size="sm" onClick={() => { onCapture(shot.blob); URL.revokeObjectURL(shot.url); setShot(null); }}>Use Photo</Button>
                  </>
                ) : (
                  <Button size="sm" onClick={capture} disabled={!ready || !!error}><Camera className="h-3.5 w-3.5" /> Capture</Button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </ModalPortal>
  );
}

/** "Sync Mobile": shows a QR code; photos the phone sends are pulled in here live. */
function SyncMobileDialog({ open, onClose, room, onPhotos }: { open: boolean; onClose: () => void; room: number; onPhotos: (blobs: Blob[]) => Promise<void> }) {
  const [qr, setQr] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [received, setReceived] = useState(0);
  const sidRef = useRef("");
  const onPhotosRef = useRef(onPhotos);
  onPhotosRef.current = onPhotos;
  const roomRef = useRef(room);
  roomRef.current = room;
  const token = async () => (await supabase?.auth.getSession())?.data.session?.access_token ?? "";
  useEffect(() => {
    if (!open) return;
    let live = true, timer: ReturnType<typeof setTimeout> | undefined, polling = false;
    setQr(""); setLink(""); setError(""); setReceived(0);
    const poll = async () => {
      if (!live || polling) return;
      polling = true;
      try {
        const t = await token();
        const r = await fetch(`/api/phone-camera?sid=${sidRef.current}`, { headers: { Authorization: `Bearer ${t}` }, cache: "no-store" });
        const j = await r.json().catch(() => ({}));
        if (r.status === 410) { if (live) setError("The session expired. Close this and open Sync Mobile again."); return; }
        const fresh: { name: string; url: string }[] = (j.photos ?? []).slice(0, Math.max(0, roomRef.current));
        if (fresh.length) {
          const blobs: Blob[] = [];
          for (const p of fresh) {
            try { blobs.push(await (await fetch(p.url)).blob()); } catch { /* retry next tick */ continue; }
            await fetch(`/api/phone-camera?sid=${sidRef.current}&name=${encodeURIComponent(p.name)}`, { method: "DELETE", headers: { Authorization: `Bearer ${t}` } });
          }
          if (live && blobs.length) { setReceived((n) => n + blobs.length); await onPhotosRef.current(blobs); }
        }
      } catch { /* network blip: try again */ }
      finally { polling = false; if (live) timer = setTimeout(poll, 2000); }
    };
    (async () => {
      if (!isSupabaseConfigured || !supabase) { setError("Sync Mobile needs a signed-in account (not available in demo mode)."); return; }
      try {
        const t = await token();
        const r = await fetch("/api/phone-camera", { method: "POST", headers: { Authorization: `Bearer ${t}` } });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error ?? "Couldn't start phone sync.");
        if (!live) { fetch(`/api/phone-camera?sid=${j.sid}`, { method: "DELETE", headers: { Authorization: `Bearer ${t}` } }); return; }
        sidRef.current = j.sid;
        setLink(j.url);
        setQr(await QRCode.toDataURL(j.url, { margin: 1, width: 360, color: { dark: "#2B3FA8", light: "#ffffff" } }));
        poll();
      } catch (e: any) { if (live) setError(e?.message ?? "Couldn't start phone sync."); }
    })();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      const sid = sidRef.current; sidRef.current = "";
      if (sid) token().then((t) => fetch(`/api/phone-camera?sid=${sid}`, { method: "DELETE", headers: { Authorization: `Bearer ${t}` } })).catch(() => {});
    };
  }, [open]);
  const localhost = typeof window !== "undefined" && /^(localhost|127\.|0\.0\.0\.0)/.test(new URL(link || "http://x").hostname || "") && !!link;
  return (
    <ModalPortal>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className={`fixed inset-0 ${Z.overlay} grid place-items-center bg-foreground/50 p-4 backdrop-blur-[2px]`} onClick={onClose}>
            <motion.div initial={{ scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Sync Mobile"
              className="w-full max-w-sm overflow-hidden rounded-2xl bg-card shadow-2xl ring-1 ring-border">
              <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-5 py-4 text-white">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><Smartphone className="h-5 w-5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold">Sync Mobile</p>
                  <p className="text-xs text-white/80">Use your phone as the camera</p>
                </div>
                <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg border border-white/60 text-white hover:bg-white/10"><X className="h-4 w-4" /></button>
              </div>
              <div className="grid place-items-center gap-3 bg-[#F7F9FF] px-6 py-6 text-center">
                {error ? (
                  <p className="text-sm font-medium text-rose-600">{error}</p>
                ) : !qr ? (
                  <div className="grid h-[220px] place-items-center"><Loader2 className="h-6 w-6 animate-spin text-[#4361EE]" /></div>
                ) : (
                  <>
                    <img src={qr} alt="QR code to connect your phone" className="h-[220px] w-[220px] rounded-xl border border-border bg-white p-2" />
                    <p className="text-sm text-slate-600">Scan with your phone camera, then tap <b>Take photo</b>. Each photo appears in the ticket right away.</p>
                    {localhost && <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">This address only works on this computer. Open RepairOX using the computer's network address (or set PUBLIC_APP_URL) so the phone can reach it.</p>}
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600">
                      {received > 0 ? <><CheckCircle2 className="h-4 w-4" /> {received} photo{received > 1 ? "s" : ""} received</> : <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for photos…</>}
                    </p>
                  </>
                )}
              </div>
              <div className="flex justify-end border-t border-border bg-[#EEF1FD]/60 px-5 py-3">
                <Button size="sm" onClick={onClose}>Done</Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </ModalPortal>
  );
}
