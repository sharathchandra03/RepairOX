"use client";
/* RepairOX — /chat Analytics: plain counts from the conversations on this page. */
import { useMemo } from "react";
import { Inbox, MailOpen, CheckCircle2, Send, Download, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { CUSTOMER_CHANNELS, CHANNEL_LABEL, convUnread, type CustomerConversation } from "@/lib/conversations";
import type { ChatMessage } from "@/lib/team-chat";
import { CHANNEL_COLOR, CHANNEL_ICON } from "./chat-style";

export function ChatAnalytics({ conversations, teamMessages }: { conversations: CustomerConversation[]; teamMessages: ChatMessage[] }) {
  const s = useMemo(() => {
    const today = new Date().toDateString();
    const open = conversations.filter((c) => c.status === "open").length;
    const unread = conversations.filter((c) => convUnread(c) > 0).length;
    let sentToday = 0, receivedToday = 0;
    for (const c of conversations) for (const m of c.messages) {
      if (new Date(m.at).toDateString() !== today) continue;
      if (m.direction === "out") sentToday++; else receivedToday++;
    }
    const byChannel = CUSTOMER_CHANNELS.map((ch) => ({ ch, n: conversations.filter((c) => c.channel === ch).length }));
    const teamToday = teamMessages.filter((m) => new Date(m.createdAt).toDateString() === today).length;
    return { open, unread, closed: conversations.length - open, sentToday, receivedToday, byChannel, teamToday };
  }, [conversations, teamMessages]);
  const max = Math.max(1, ...s.byChannel.map((b) => b.n));

  const cards = [
    { label: "Open conversations", value: s.open, icon: Inbox, tone: "text-[#4361EE] bg-[#4361EE]/10" },
    { label: "Waiting for a reply", value: s.unread, icon: MailOpen, tone: "text-amber-600 bg-amber-50" },
    { label: "Closed", value: s.closed, icon: CheckCircle2, tone: "text-emerald-600 bg-emerald-50" },
    { label: "Sent today", value: s.sentToday, icon: Send, tone: "text-sky-600 bg-sky-50" },
    { label: "Received today", value: s.receivedToday, icon: Download, tone: "text-violet-600 bg-violet-50" },
    { label: "Team messages today", value: s.teamToday, icon: Users, tone: "text-teal-600 bg-teal-50" },
  ];
  return (
    <div className="h-full overflow-y-auto bg-[#F7F9FF] p-6">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-[16px] font-semibold">Analytics</h2>
        <p className="mt-0.5 text-[12px] text-muted-foreground">Customer conversations and team chat at a glance.</p>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          {cards.map((c) => (
            <div key={c.label} className="rounded-2xl border border-border/70 bg-white p-4 shadow-sm">
              <span className={cn("grid h-9 w-9 place-items-center rounded-xl", c.tone)}><c.icon className="h-[18px] w-[18px]" /></span>
              <p className="mt-3 text-[26px] font-bold leading-none tabular-nums">{c.value}</p>
              <p className="mt-1 text-[12px] text-muted-foreground">{c.label}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-2xl border border-border/70 bg-white p-5 shadow-sm">
          <p className="text-[13px] font-semibold">Conversations by channel</p>
          <div className="mt-3 space-y-3">
            {s.byChannel.map(({ ch, n }) => {
              const Icon = CHANNEL_ICON[ch];
              return (
                <div key={ch} className="flex items-center gap-3">
                  <span className="flex w-28 shrink-0 items-center gap-2 text-[12px] font-medium"><Icon className={cn("h-4 w-4", CHANNEL_COLOR[ch].text)} />{CHANNEL_LABEL[ch]}</span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className={cn("h-full rounded-full transition-all", CHANNEL_COLOR[ch].solid)} style={{ width: `${(n / max) * 100}%` }} />
                  </div>
                  <span className="w-8 text-right text-[12px] font-semibold tabular-nums">{n}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
