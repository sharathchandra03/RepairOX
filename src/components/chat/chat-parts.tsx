"use client";
/* RepairOX — /chat shared bits: file attach, emoji picker, attachment chips/previews. */
import { useRef, useState } from "react";
import { Paperclip, Smile, X, FileText, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/toaster";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, type Attachment } from "@/lib/conversations";

const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

function readFile(f: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve({ name: f.name, type: f.type || "application/octet-stream", size: f.size, dataUrl: String(r.result) });
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
}

/** Paperclip button + hidden input. Files over 1 MB or beyond 5 per message are refused with a message. */
export function AttachButton({ files, onChange, disabled }: { files: Attachment[]; onChange: (f: Attachment[]) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  async function pick(list: FileList | null) {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (next.length >= MAX_ATTACHMENTS) { toast.error(`Up to ${MAX_ATTACHMENTS} files per message`); break; }
      if (f.size > MAX_ATTACHMENT_BYTES) { toast.error(`${f.name} is larger than 1 MB`); continue; }
      try { next.push(await readFile(f)); } catch { toast.error(`Could not read ${f.name}`); }
    }
    onChange(next);
    if (ref.current) ref.current.value = "";
  }
  return (
    <>
      <input ref={ref} type="file" multiple hidden onChange={(e) => void pick(e.target.files)} />
      <button type="button" disabled={disabled} onClick={() => ref.current?.click()} title="Attach files" aria-label="Attach files"
        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/70 px-3 text-[12px] font-semibold text-muted-foreground transition hover:bg-[#F7F9FF] hover:text-foreground disabled:opacity-50">
        <Paperclip className="h-4 w-4" /> Attach
      </button>
    </>
  );
}

/** Files waiting to be sent, each removable. */
export function PendingFiles({ files, onChange }: { files: Attachment[]; onChange: (f: Attachment[]) => void }) {
  if (!files.length) return null;
  return (
    <div className="flex flex-wrap gap-2 border-b border-border/50 px-3 py-2">
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="inline-flex max-w-[220px] items-center gap-2 rounded-lg border border-border/70 bg-[#F7F9FF] py-1 pl-2 pr-1 text-[12px]">
          {f.type.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f.dataUrl} alt="" className="h-6 w-6 rounded object-cover" />
          ) : <FileText className="h-4 w-4 text-muted-foreground" />}
          <span className="truncate font-medium">{f.name}</span>
          <span className="shrink-0 text-[10px] text-muted-foreground">{kb(f.size)}</span>
          <button onClick={() => onChange(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted"><X className="h-3 w-3" /></button>
        </span>
      ))}
    </div>
  );
}

/** Attachments inside a sent / received message. */
export function MessageFiles({ files, dark }: { files?: Attachment[]; dark?: boolean }) {
  if (!files?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {files.map((f, i) => f.type.startsWith("image/") ? (
        <a key={i} href={f.dataUrl} download={f.name} title={f.name} className="block overflow-hidden rounded-lg ring-1 ring-black/10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={f.dataUrl} alt={f.name} className="max-h-40 max-w-[220px] object-cover" />
        </a>
      ) : (
        <a key={i} href={f.dataUrl} download={f.name} className={cn("inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium", dark ? "border-white/30 bg-white/15 text-white" : "border-border/70 bg-white text-foreground hover:bg-[#F7F9FF]")}>
          <FileText className="h-4 w-4" /><span className="max-w-[160px] truncate">{f.name}</span><Download className="h-3.5 w-3.5 opacity-70" />
        </a>
      ))}
    </div>
  );
}

const EMOJI = ["😀", "😊", "😂", "🙂", "😉", "😍", "🙏", "👍", "👋", "🎉", "✅", "⚠️", "📱", "💻", "🔧", "🛠️", "🔋", "📦", "🚚", "💳", "🧾", "⏰", "📍", "❤️"];
export function EmojiButton({ onPick }: { onPick: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-pressed={open} title="Emoji" aria-label="Emoji"
        className={cn("grid h-9 w-9 place-items-center rounded-xl border transition", open ? "border-[#4361EE]/40 bg-[#EEF1FD] text-[#4361EE]" : "border-border/70 text-muted-foreground hover:bg-[#F7F9FF]")}>
        <Smile className="h-4 w-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute bottom-[calc(100%+6px)] right-0 z-20 grid w-[232px] grid-cols-8 gap-0.5 rounded-xl border border-border/70 bg-white p-2 shadow-lg">
            {EMOJI.map((e) => (
              <button key={e} onClick={() => { onPick(e); setOpen(false); }} className="grid h-7 w-7 place-items-center rounded-md text-[16px] transition hover:bg-[#EEF1FD]">{e}</button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
