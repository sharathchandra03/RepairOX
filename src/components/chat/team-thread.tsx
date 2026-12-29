"use client";
/* RepairOX — /chat: one staff conversation (department channel or direct chat).
   Same data and rules as the old topbar panel: hooks/use-team-chat.ts, priority
   flags, private DMs. Ported to the full-page layout. */
import { useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, Send, Flag, Lock, Hash } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import type { TeamChatApi } from "@/hooks/use-team-chat";
import {
  TEAM_LABEL, TEAM_DESC, teamThreadKey, dmThreadKey, dayLabel, PRIORITIES, PRIORITY_LABEL,
  type TeamKey, type ChatMessage, type ChatPriority,
} from "@/lib/team-chat";
import { TEAM_ICON, accentFor, PRIORITY_STYLE, type Accent } from "./chat-style";

export interface Person { id: string; name: string; roleLabel: string; team: TeamKey | null; avatarUrl?: string; branch?: string }
export type TeamTarget = { kind: "team"; team: TeamKey } | { kind: "direct"; personId: string };

export function TeamThread({
  chat, target, personById, teamMembers,
}: {
  chat: TeamChatApi;
  target: TeamTarget;
  personById: Map<string, Person>;
  teamMembers: Record<TeamKey, Person[]>;
}) {
  const [text, setText] = useState("");
  const [priority, setPriority] = useState<ChatPriority>("normal");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isTeam = target.kind === "team";
  const ac = accentFor(isTeam ? target.team : null);
  const key = isTeam ? teamThreadKey(target.team) : dmThreadKey(target.personId);
  const person = !isTeam ? personById.get(target.personId) : undefined;
  const title = isTeam ? TEAM_LABEL[target.team] : person?.name ?? "Former teammate";
  const sub = isTeam
    ? `${teamMembers[target.team].length} members · ${TEAM_DESC[target.team]}`
    : person ? `${person.roleLabel}${person.branch ? ` · ${person.branch}` : ""}` : "No longer active";
  const Icon = isTeam ? TEAM_ICON[target.team] : null;

  // Exactly the two people involved (a direct chat never mixes in anyone else).
  const msgs = useMemo(() => chat.messages.filter((m) => {
    if (isTeam) return m.kind === "team" && m.teamKey === target.team;
    const pid = target.personId;
    return m.kind === "direct" && ((m.senderId === chat.meId && m.recipientId === pid) || (m.senderId === pid && m.recipientId === chat.meId));
  }), [chat.messages, chat.meId, isTeam, target]);
  const lastId = msgs[msgs.length - 1]?.id;

  // The hook skips bell alerts for the thread on screen and keeps it marked read.
  useEffect(() => { chat.setActiveThread(key); return () => chat.setActiveThread(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key]);
  useEffect(() => { chat.markRead(key); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key, lastId]);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [lastId, key]);
  useEffect(() => { setText(""); setPriority("normal"); }, [key]);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [text]);

  async function submit() {
    const body = text.trim();
    if (!body || chat.sending) return;
    const ok = await chat.send(target.kind, isTeam ? target.team : target.personId, body, priority);
    if (ok) { setText(""); setPriority("normal"); inputRef.current?.focus(); }
  }
  const canSend = isTeam || !!person;
  const ready = !!text.trim() && !chat.sending;
  const urgent = priority === "urgent";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 px-5 py-3 bg-gradient-to-r from-[#3B54E8] to-[#6F87FF] text-white shadow-[0_4px_14px_-8px_rgba(59,84,232,0.6)]">
        {Icon ? (
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/30"><Icon className="h-5 w-5" /></div>
        ) : (
          <Avatar name={title} src={person?.avatarUrl} size={40} />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-white">{title}</p>
          <p className="truncate text-[12px] text-white/80">{sub}</p>
        </div>
      </div>
      <div className={cn("flex items-center gap-1.5 border-b px-5 py-1.5 text-[11px] font-semibold", ac.band)}>
        {isTeam ? <Hash className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
        {isTeam ? `${title} team channel · everyone in the team sees these messages` : `Private chat · only you and ${title} can see this`}
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto bg-gradient-to-b from-[#EEF1FD] to-[#F7F9FF] px-6 py-5">
        {msgs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <div className={cn("grid h-14 w-14 place-items-center rounded-2xl", ac.tile)}><MessageCircle className="h-6 w-6" /></div>
            <p className="mt-3 text-[14px] font-semibold">{isTeam ? `Message the ${title} team` : `Message ${title}`}</p>
            <p className="mt-1 text-[12px] text-muted-foreground">{isTeam ? "Everyone in this team can read and reply." : "Start the conversation below."}</p>
          </div>
        ) : (
          msgs.map((m, i) => <Bubble key={m.id} m={m} prev={msgs[i - 1]} mine={m.senderId === chat.meId} showName={isTeam} ac={ac} />)
        )}
      </div>
      <div className="border-t-2 border-[#D5DCFA] bg-[#EEF1FD]/60 px-4 pb-3 pt-2.5">
        {canSend ? (
          <div className={cn("overflow-hidden rounded-2xl border-2 bg-white shadow-sm transition", urgent ? "border-red-300 shadow-[0_0_0_3px_rgba(220,38,38,0.08)]" : cn("border-[#B3BFF6]", ac.focus))}>
            <div className="flex items-center gap-1.5 border-b border-[#D5DCFA] bg-gradient-to-r from-[#EEF1FD] to-white px-3 py-2">
              <span className="mr-0.5 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#3347B8]">
                <Flag className="h-3 w-3" /> Priority
              </span>
              {PRIORITIES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  aria-pressed={priority === p}
                  className={cn("rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition active:scale-95", priority === p ? PRIORITY_STYLE[p].chipOn : PRIORITY_STYLE[p].chipOff)}
                >
                  {PRIORITY_LABEL[p]}
                </button>
              ))}
              {text.length > 1500 && <span className="ml-auto text-[10px] tabular-nums text-muted-foreground">{text.length}/2000</span>}
            </div>
            <div className="flex items-end gap-2 px-3 py-2.5">
              <textarea
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
                rows={1}
                maxLength={2000}
                placeholder={urgent ? `Urgent message to ${title}…` : `Message ${title}…`}
                className="rox-chat-input max-h-28 min-h-[24px] min-w-0 flex-1 resize-none border-0 bg-transparent py-1 text-[13px] leading-snug outline-none placeholder:text-muted-foreground/60"
              />
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!ready}
                aria-label="Send message"
                className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl transition", ready ? cn("text-white shadow-sm hover:scale-105 active:scale-95", urgent ? "bg-red-600" : ac.send) : "bg-[#DCE3FC] text-[#4361EE]/60")}
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : (
          <p className="py-2 text-center text-[12px] text-muted-foreground">This person is no longer active, so you can&apos;t send them messages.</p>
        )}
        <p className="mt-1.5 text-center text-[10px] text-muted-foreground/70">Enter to send · Shift+Enter for a new line</p>
      </div>
    </div>
  );
}

function Bubble({ m, prev, mine, showName, ac }: { m: ChatMessage; prev?: ChatMessage; mine: boolean; showName: boolean; ac: Accent }) {
  const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
  const sameSender = !!prev && !newDay && prev.senderId === m.senderId;
  const flagged = m.priority !== "normal";
  return (
    <>
      {newDay && (
        <div className="flex justify-center py-2">
          <span className="rounded-full bg-white px-3 py-0.5 text-[10px] font-semibold text-muted-foreground ring-1 ring-border/60">{dayLabel(m.createdAt)}</span>
        </div>
      )}
      <div className={cn("flex gap-2", mine && "flex-row-reverse", sameSender ? "pt-0" : "pt-2")}>
        {!mine && showName && (sameSender ? <div className="w-[28px] shrink-0" /> : <Avatar name={m.senderName} size={28} />)}
        <div className={cn("max-w-[70%]", mine && "text-right")}>
          {!mine && showName && !sameSender && <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80">{m.senderName}</p>}
          {flagged && (
            <span className={cn("mb-1 inline-flex items-center gap-1 rounded-full border px-2 py-px text-[10px] font-bold uppercase tracking-wide", PRIORITY_STYLE[m.priority].tag)}>
              <Flag className="h-2.5 w-2.5" />{PRIORITY_STYLE[m.priority].label}
            </span>
          )}
          <div
            className={cn(
              "block whitespace-pre-wrap break-words rounded-[14px] border px-3.5 py-2 text-left text-[13px] leading-relaxed",
              mine ? cn("rounded-br-[4px] border-transparent", ac.own) : cn("rounded-bl-[4px]", ac.other),
              m.priority === "urgent" && "ring-2 ring-red-400/70",
              m.priority === "important" && "ring-2 ring-amber-300/80",
            )}
          >
            {m.body}
          </div>
          <p className="mt-0.5 text-[10px] text-muted-foreground/70">{new Date(m.createdAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</p>
        </div>
      </div>
    </>
  );
}
