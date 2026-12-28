/* RepairOX — Customer conversations (pure helpers, no React).
   Channels, plan gating, and unread/preview helpers for the /chat page.
   Team chat (staff to staff) lives in lib/team-chat.ts; this file covers
   conversations with CUSTOMERS over SMS, Email, WhatsApp, Facebook, Live chat. */
import type { FeatureKey } from "@/lib/plans";

export type CustomerChannel = "sms" | "email" | "whatsapp" | "facebook" | "live";
export type ChannelTab = "all" | "team" | CustomerChannel;
export const CUSTOMER_CHANNELS: CustomerChannel[] = ["sms", "email", "whatsapp", "facebook", "live"];
export const CHANNEL_TABS: ChannelTab[] = ["all", "team", ...CUSTOMER_CHANNELS];

export const CHANNEL_LABEL: Record<ChannelTab, string> = {
  all: "All", team: "Team", sms: "SMS", email: "Email", whatsapp: "WhatsApp", facebook: "Facebook", live: "Live chat",
};
/** What the customer is addressed by on each channel. */
export const CHANNEL_HANDLE_LABEL: Record<CustomerChannel, string> = {
  sms: "Mobile number", email: "Email address", whatsapp: "WhatsApp number", facebook: "Facebook profile", live: "Visitor name",
};

/** Plan check for customer channels. Off while every feature is open to all accounts;
 *  set to true to enforce CHANNEL_FEATURE per company (account-based access). */
export const ENFORCE_CHANNEL_PLAN = false;

/** Paid channels. Every customer channel needs the plan feature below; split the
 *  mapping per channel later to sell them separately. Team chat is always free.
 *  The key must be listed in plans.features (migration 0166). */
export const CHANNEL_FEATURE: Record<CustomerChannel, FeatureKey> = {
  sms: "messaging_channels",
  email: "messaging_channels",
  whatsapp: "messaging_channels",
  facebook: "messaging_channels",
  live: "messaging_channels",
};

export type ConvStatus = "open" | "closed";
export interface Attachment { name: string; type: string; size: number; dataUrl: string }
export const MAX_ATTACHMENT_BYTES = 1_000_000;
export const MAX_ATTACHMENTS = 5;
export interface ConvMessage {
  id: string;
  direction: "in" | "out";
  /** "note" = internal note, never sent to the customer. */
  kind?: "message" | "note";
  attachments?: Attachment[];
  body: string;
  /** Email only. */
  subject?: string;
  at: string;
  /** Staff name for outbound messages. */
  agentName?: string;
}
export interface CustomerConversation {
  id: string;
  channel: CustomerChannel;
  customerId: string | null;
  name: string;
  /** Phone, email address or profile name the channel reaches. */
  handle: string;
  branchId: string | null;
  status: ConvStatus;
  createdAt: string;
  /** Inbound messages newer than this are unread. */
  lastReadAt: string;
  /** Staff member handling this conversation. */
  assigneeId?: string | null;
  assigneeName?: string | null;
  messages: ConvMessage[];
}

/** Last real message (internal notes are skipped). */
export function lastMessage(c: CustomerConversation): ConvMessage | undefined {
  for (let i = c.messages.length - 1; i >= 0; i--) if (c.messages[i].kind !== "note") return c.messages[i];
  return undefined;
}
export function convUnread(c: CustomerConversation): number {
  return c.messages.reduce((n, m) => (m.direction === "in" && m.kind !== "note" && m.at > c.lastReadAt ? n + 1 : n), 0);
}
export function convPreview(c: CustomerConversation): string {
  const m = lastMessage(c);
  if (!m) return "No messages yet";
  const text = (m.subject ? `${m.subject} · ` : "") + (m.body || (m.attachments?.length ? `📎 ${m.attachments[0].name}` : ""));
  return text.replace(/\s+/g, " ").trim();
}
/** Short title for a conversation's last-activity ordering. */
export const convUpdatedAt = (c: CustomerConversation) => lastMessage(c)?.at ?? c.createdAt;

/** "Just now", "5 min ago", then the usual chat time. */
export function relativeTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const diff = now.getTime() - d.getTime();
  if (isNaN(diff)) return "";
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
}
