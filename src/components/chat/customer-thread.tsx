"use client";
/* RepairOX — /chat: one customer conversation (SMS, Email, WhatsApp, Facebook, Live chat).
   Reply or internal note, attachments, emoji, quick replies, assign, mark unread,
   close/reopen, customer details panel, full email preview. */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Reply, Send, CheckCircle2, RotateCcw, Store, UserRound, Info, Zap, MoreVertical, MailOpen, UserCheck, PanelRight, ExternalLink,
  StickyNote, Phone, Mail, Receipt, Wrench, Wallet, Bot, Plus,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { cn, formatMoney } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { usePermissions } from "@/lib/permissions-context";
import {
  CHANNEL_LABEL, type Attachment, type ConvMessage, type CustomerConversation,
} from "@/lib/conversations";
import { dayLabel } from "@/lib/team-chat";
import type { ConversationsApi } from "@/hooks/use-conversations";
import { CHANNEL_ICON, CHANNEL_COLOR } from "./chat-style";
import { AttachButton, PendingFiles, MessageFiles, EmojiButton } from "./chat-parts";

const QUICK_REPLIES = [
  "Hi {name}, thanks for reaching out. We will get back to you shortly.",
  "Hi {name}, your device is ready for pickup. Please bring your ticket number.",
  "Hi {name}, could you share your ticket or invoice number so we can check?",
  "Hi {name}, your invoice is attached. Let us know if you need a GST copy.",
  "Hi {name}, our technician will visit as scheduled. We will update you on arrival.",
];
const SIM_REPLIES = ["Thanks, got it.", "Can you share the ETA?", "Please call me when it is ready.", "What is the final price?"];

export function ChannelBadge({ channel, size = 16 }: { channel: CustomerConversation["channel"]; size?: number }) {
  const Icon = CHANNEL_ICON[channel];
  const c = CHANNEL_COLOR[channel];
  return (
    <span className={cn("grid place-items-center rounded-full ring-2 ring-white", c.bg, c.text)} style={{ width: size, height: size }}>
      <Icon className="h-[62%] w-[62%]" />
    </span>
  );
}

export function CustomerThread({
  conv, api, storeName, staff, canReply = true,
}: {
  conv: CustomerConversation;
  api: ConversationsApi;
  storeName?: string;
  staff: { id: string; name: string }[];
  canReply?: boolean;
}) {
  const { customers } = useStore();
  const { isDemoMode } = usePermissions();
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState("");
  const [subject, setSubject] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [quick, setQuick] = useState(false);
  const [menu, setMenu] = useState(false);
  const [details, setDetails] = useState(true);
  const [preview, setPreview] = useState<ConvMessage | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isEmail = conv.channel === "email";
  const note = mode === "note";
  const last = conv.messages[conv.messages.length - 1];
  const closed = conv.status === "closed";
  const c = CHANNEL_COLOR[conv.channel];

  const customer = useMemo(() => {
    const digits = conv.handle.replace(/\D/g, "");
    return customers.find((x) => x.id === conv.customerId)
      ?? customers.find((x) => (digits.length >= 8 && x.mobile.replace(/\D/g, "").endsWith(digits.slice(-8))) || (!!x.email && x.email.toLowerCase() === conv.handle.toLowerCase()));
  }, [customers, conv.customerId, conv.handle]);

  useEffect(() => { api.markRead(conv.id); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [conv.id, last?.id]);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [conv.id, last?.id]);
  useEffect(() => {
    setText(""); setQuick(false); setFiles([]); setMode("reply"); setMenu(false);
    const lastSubject = [...conv.messages].reverse().find((m) => m.subject)?.subject;
    setSubject(lastSubject ? (/^re:/i.test(lastSubject) ? lastSubject : `Re: ${lastSubject}`) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.id]);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const ready = (!!text.trim() || (!note && files.length > 0)) && (note || !isEmail || !!subject.trim());
  function submit() {
    if (!ready) return;
    api.reply(conv.id, text, !note && isEmail ? subject : undefined, note ? undefined : files, note ? "note" : "message");
    setText(""); setQuick(false); setFiles([]);
    inputRef.current?.focus();
  }
  const first = conv.name.split(" ")[0];
  const addEmoji = (e: string) => { setText((t) => t + e); inputRef.current?.focus(); };

  const closeBtn = (
    <button
      onClick={() => api.setStatus(conv.id, closed ? "open" : "closed")}
      className={cn("inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold transition active:scale-95",
        closed ? "border border-white bg-white text-[#2B3FA8] hover:bg-[#EEF1FD]" : "border border-white/40 bg-white/15 text-white hover:bg-white/25")}
    >
      {closed ? <><RotateCcw className="h-4 w-4" /> Reopen</> : <><CheckCircle2 className="h-4 w-4" /> Close</>}
    </button>
  );

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-3 bg-gradient-to-r from-[#3B54E8] to-[#6F87FF] text-white shadow-[0_4px_14px_-8px_rgba(59,84,232,0.6)]">
          <div className="relative">
            <Avatar name={conv.name} size={40} />
            <span className="absolute -bottom-0.5 -right-0.5"><ChannelBadge channel={conv.channel} size={18} /></span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 truncate text-[15px] font-bold text-white">
              <span className="truncate">{conv.name}</span>
              <span className={cn("shrink-0 rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-wide", c.bg, c.text)}>{CHANNEL_LABEL[conv.channel]}</span>
              {closed && <span className="shrink-0 rounded bg-slate-100 px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-slate-500">Closed</span>}
            </p>
            <p className="flex items-center gap-3 truncate text-[12px] text-white/80">
              <span className="truncate">{conv.handle}</span>
              {storeName && <span className="inline-flex shrink-0 items-center gap-1"><Store className="h-3 w-3" />{storeName}</span>}
              {conv.assigneeName && <span className="inline-flex shrink-0 items-center gap-1"><UserCheck className="h-3 w-3" />{conv.assigneeName}</span>}
            </p>
          </div>
          {canReply && closeBtn}
          <button onClick={() => setDetails((v) => !v)} aria-pressed={details} title="Customer details" aria-label="Customer details"
            className={cn("hidden h-9 w-9 place-items-center rounded-xl border transition xl:grid", details ? "border-white bg-white text-[#2B3FA8]" : "border-white/30 bg-white/10 text-white hover:bg-white/20")}>
            <PanelRight className="h-4 w-4" />
          </button>
          {canReply && (
            <div className="relative">
              <button onClick={() => setMenu((v) => !v)} aria-label="More actions" className="grid h-9 w-9 place-items-center rounded-xl border border-white/30 bg-white/10 text-white transition hover:bg-white/20"><MoreVertical className="h-4 w-4" /></button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div className="absolute right-0 top-[calc(100%+6px)] z-20 w-56 overflow-hidden rounded-xl border border-border/70 bg-white py-1 shadow-lg">
                    <button onClick={() => { api.markUnread(conv.id); setMenu(false); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition hover:bg-[#F7F9FF]"><MailOpen className="h-4 w-4 text-muted-foreground" />Mark as unread</button>
                    {isDemoMode && (
                      <button onClick={() => { api.simulateInbound(conv.id, SIM_REPLIES[Math.floor(Math.random() * SIM_REPLIES.length)]); setMenu(false); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition hover:bg-[#F7F9FF]"><Bot className="h-4 w-4 text-muted-foreground" />Simulate customer reply</button>
                    )}
                    <p className="border-t border-border/50 px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Assign to</p>
                    <div className="max-h-48 overflow-y-auto">
                      <button onClick={() => { api.assign(conv.id, null, null); setMenu(false); }} className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] transition hover:bg-[#F7F9FF]", !conv.assigneeId && "font-semibold text-[#3347B8]")}>Unassigned</button>
                      {staff.map((p) => (
                        <button key={p.id} onClick={() => { api.assign(conv.id, p.id, p.name); setMenu(false); }} className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] transition hover:bg-[#F7F9FF]", conv.assigneeId === p.id && "font-semibold text-[#3347B8]")}>
                          <Avatar name={p.name} size={20} />{p.name}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Thread */}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto bg-gradient-to-b from-[#EEF1FD] to-[#F7F9FF] px-6 py-5">
          <div className="mx-auto max-w-3xl space-y-3">
            {conv.messages.map((m, i) => {
              const prev = conv.messages[i - 1];
              const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString();
              return (
                <div key={m.id}>
                  {newDay && (
                    <div className="flex justify-center py-2">
                      <span className="rounded-full bg-white px-3 py-0.5 text-[10px] font-semibold text-muted-foreground ring-1 ring-border/60">{dayLabel(m.at)}</span>
                    </div>
                  )}
                  {m.kind === "note" ? <NoteCard m={m} />
                    : isEmail ? <EmailCard m={m} customer={conv.name} onPreview={() => setPreview(m)} />
                    : <ChatBubble m={m} customer={conv.name} />}
                </div>
              );
            })}
          </div>
        </div>

        {/* Composer */}
        <div className="border-t-2 border-[#D5DCFA] bg-[#EEF1FD]/60 px-4 pb-3 pt-2.5">
          {canReply ? (
            <div className="mx-auto max-w-3xl">
              <div className="mb-2 flex gap-1 rounded-xl bg-[#DCE3FC] p-1 sm:w-fit">
                {([["reply", "Reply", Reply], ["note", "Internal note", StickyNote]] as const).map(([id, label, Icon]) => (
                  <button key={id} onClick={() => setMode(id)} aria-pressed={mode === id}
                    className={cn("flex items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-semibold transition", mode === id ? (id === "note" ? "bg-amber-100 text-amber-800 shadow-sm" : "bg-white text-[#3347B8] shadow-sm") : "text-[#3347B8] hover:bg-white/60")}>
                    <Icon className="h-3.5 w-3.5" />{label}
                  </button>
                ))}
              </div>
              {quick && !note && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {QUICK_REPLIES.map((q) => (
                    <button key={q} onClick={() => { setText(q.replace("{name}", first)); setQuick(false); inputRef.current?.focus(); }} className="rounded-full border border-[#D5DCFA] bg-[#EEF1FD] px-3 py-1 text-left text-[11px] font-medium text-[#3347B8] transition hover:bg-[#E3E8FC]">
                      {q.replace("{name}", first)}
                    </button>
                  ))}
                </div>
              )}
              <div className={cn("overflow-hidden rounded-2xl border-2 bg-white shadow-sm transition",
                note ? "border-amber-300 bg-amber-50/60 focus-within:border-amber-500" : "border-[#B3BFF6] focus-within:border-[#4361EE] focus-within:shadow-[0_0_0_3px_rgba(67,97,238,0.10)]")}>
                {isEmail && !note && (
                  <div className="flex items-center gap-2 border-b border-border/50 px-3 py-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Subject</span>
                    <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject" className="rox-chat-input min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60" />
                  </div>
                )}
                {!note && <PendingFiles files={files} onChange={setFiles} />}
                <div className="px-3 pb-1 pt-2.5">
                  <textarea
                    ref={inputRef}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
                    rows={1}
                    maxLength={4000}
                    placeholder={note ? "Write an internal note. The customer will not see it…" : `Reply to ${conv.name} on ${CHANNEL_LABEL[conv.channel]}…`}
                    className="rox-chat-input max-h-36 min-h-[24px] w-full resize-none border-0 bg-transparent py-1 text-[13px] leading-snug outline-none placeholder:text-muted-foreground/60"
                  />
                </div>
                <div className="flex items-center gap-2 px-3 pb-2.5">
                  {!note && <AttachButton files={files} onChange={setFiles} />}
                  {!note && <EmojiButton onPick={addEmoji} />}
                  {!note && (
                    <button type="button" onClick={() => setQuick((v) => !v)} aria-pressed={quick} title="Quick replies" aria-label="Quick replies"
                      className={cn("inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-semibold transition", quick ? "border-[#4361EE]/40 bg-[#EEF1FD] text-[#4361EE]" : "border-border/70 text-muted-foreground hover:bg-[#F7F9FF]")}>
                      <Zap className="h-4 w-4" /> Quick replies
                    </button>
                  )}
                  <button type="button" onClick={submit} disabled={!ready}
                    className={cn("ml-auto inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-[13px] font-semibold transition",
                      ready ? (note ? "bg-amber-500 text-white hover:bg-amber-600 active:scale-95" : "bg-[#4361EE] text-white shadow-sm hover:bg-[#3B54E8] active:scale-95")   : "bg-[#DCE3FC] text-[#4361EE]/60")}>
                    {note ? <><StickyNote className="h-4 w-4" /> Add note</> : <><Send className="h-4 w-4" /> Reply</>}
                  </button>
                </div>
              </div>
              {!note && (
                <p className="mt-1.5 flex items-center justify-center gap-1.5 text-[10px] text-muted-foreground/80">
                  <Info className="h-3 w-3" /> Replies are saved to this thread and reach the customer once a delivery provider is connected for {CHANNEL_LABEL[conv.channel]}.
                </p>
              )}
            </div>
          ) : (
            <p className="py-2 text-center text-[12px] text-muted-foreground">You have view-only access to this conversation.</p>
          )}
        </div>
      </div>

      {/* Customer details */}
      {details && (
        <aside className="hidden w-[272px] shrink-0 overflow-y-auto border-l border-border/60 bg-card xl:block">
          <div className="flex flex-col items-center border-b border-border/50 px-4 py-5 text-center">
            <Avatar name={conv.name} size={56} />
            <p className="mt-2 text-[14px] font-semibold">{customer?.fullName ?? conv.name}</p>
            <p className="text-[11px] text-muted-foreground">{customer ? "Customer" : "Not in Customer Master"}</p>
          </div>
          <div className="space-y-3 px-4 py-4 text-[12px]">
            <p className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-muted-foreground" />{customer?.mobile || (conv.channel === "sms" || conv.channel === "whatsapp" ? conv.handle : "No phone saved")}</p>
            <p className="flex items-center gap-2 break-all"><Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />{customer?.email || (isEmail ? conv.handle : "No email saved")}</p>
            <p className="flex items-center gap-2"><Store className="h-3.5 w-3.5 text-muted-foreground" />{storeName ?? "All stores"}</p>
          </div>
          {customer && (
            <div className="grid grid-cols-3 gap-2 border-t border-border/50 px-4 py-4 text-center">
              {[[Wrench, "Tickets", customer.totalTickets], [Receipt, "Invoices", customer.totalInvoices]].map(([I, l, v]) => {
                const Icon = I as typeof Wrench;
                return <div key={String(l)} className="rounded-xl bg-[#F7F9FF] py-2"><Icon className="mx-auto h-4 w-4 text-[#4361EE]" /><p className="mt-1 text-[15px] font-bold tabular-nums">{String(v)}</p><p className="text-[10px] text-muted-foreground">{String(l)}</p></div>;
              })}
              <div className="rounded-xl bg-[#F7F9FF] py-2"><Wallet className="mx-auto h-4 w-4 text-[#4361EE]" /><p className="mt-1 truncate px-1 text-[12px] font-bold tabular-nums">{formatMoney(customer.lifetimeValue)}</p><p className="text-[10px] text-muted-foreground">Lifetime</p></div>
            </div>
          )}
          <div className="space-y-2 border-t border-border/50 px-4 py-4">
            {customer && (
              <Link href={`/customers/${customer.id}`} className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-white text-[12px] font-semibold transition hover:bg-[#F7F9FF]"><UserRound className="h-4 w-4" /> View customer</Link>
            )}
            <Link href="/tickets/new" className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#4361EE] text-[12px] font-semibold text-white transition hover:bg-[#3B54E8]"><Plus className="h-4 w-4" /> New ticket</Link>
          </div>
        </aside>
      )}

      {/* Full email preview */}
      <RoxCenteredForm open={!!preview} onClose={() => setPreview(null)} title="Email preview" subtitle="How the customer sees this email" icon={Mail} width="max-w-2xl">
        {preview && (
          <div className="overflow-hidden rounded-xl border border-border/70 bg-white">
            <div className="bg-[#2B7DE9] px-6 py-3 text-center text-[14px] font-bold text-white">{preview.subject ?? "Message"}</div>
            <div className="space-y-3 px-8 py-6 text-[13px] leading-relaxed">
              <p className="text-[12px] text-muted-foreground">From {preview.direction === "out" ? (preview.agentName ?? "Agent") : conv.name} · {new Date(preview.at).toLocaleString("en-US", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>
              <p className="font-semibold">Hi {preview.direction === "out" ? first : "team"},</p>
              <p className="whitespace-pre-wrap">{preview.body}</p>
              <MessageFiles files={preview.attachments} />
              <p className="border-t border-border/50 pt-3 text-[12px] text-muted-foreground">Thank you for your business.</p>
            </div>
          </div>
        )}
      </RoxCenteredForm>
    </div>
  );
}

function stamp(iso: string) {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString() ? "Today" : d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
  return `${day} at ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

function ChatBubble({ m, customer }: { m: ConvMessage; customer: string }) {
  const out = m.direction === "out";
  return (
    <div className={cn("flex gap-2", out && "flex-row-reverse")}>
      {!out && <Avatar name={customer} size={28} />}
      <div className={cn("max-w-[70%]", out && "text-right")}>
        <div className={cn(
          "block whitespace-pre-wrap break-words rounded-[14px] border px-3.5 py-2 text-left text-[13px] leading-relaxed",
          out ? "rounded-br-[4px] border-transparent bg-[#4361EE] text-white" : "rounded-bl-[4px] border-border/50 bg-white text-foreground",
        )}>
          {m.body}
          <MessageFiles files={m.attachments} dark={out} />
        </div>
        <p className="mt-0.5 text-[10px] text-muted-foreground/70">{out && m.agentName ? `${m.agentName} · ` : ""}{stamp(m.at)}</p>
      </div>
    </div>
  );
}

function NoteCard({ m }: { m: ConvMessage }) {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-700"><StickyNote className="h-3.5 w-3.5" />Internal note · {m.agentName ?? "Agent"}<span className="ml-auto font-medium normal-case tracking-normal text-amber-700/80">{stamp(m.at)}</span></p>
      <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-amber-900">{m.body}</p>
    </div>
  );
}

function EmailCard({ m, customer, onPreview }: { m: ConvMessage; customer: string; onPreview: () => void }) {
  const out = m.direction === "out";
  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-white shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-border/50 px-4 py-2.5">
        <Avatar name={out ? (m.agentName ?? "Agent") : customer} size={26} />
        <span className="text-[13px] font-semibold">{out ? (m.agentName ?? "Agent") : customer}</span>
        <span className={cn("rounded border px-1.5 py-px text-[10px] font-medium", out ? "border-border/70 bg-slate-50 text-slate-600" : "border-blue-200 bg-blue-50 text-blue-700")}>
          {out ? "Outbound" : "Inbound"}
        </span>
        <span className="ml-auto text-[11px] text-muted-foreground">{stamp(m.at)}</span>
      </div>
      <div className="px-4 py-3">
        {m.subject && <p className="mb-1.5 text-[13px] font-semibold">{m.subject}</p>}
        <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground/90">{m.body}</p>
        <MessageFiles files={m.attachments} />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-emerald-100 bg-emerald-50/70 px-4 py-2">
        <p className="text-[11px] text-emerald-800">Formatted email. Open the full preview to see it as your customer received it.</p>
        <button onClick={onPreview} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border/70 bg-white px-3 text-[12px] font-semibold transition hover:bg-[#F7F9FF]">Open full preview <ExternalLink className="h-3.5 w-3.5" /></button>
      </div>
    </div>
  );
}
