/* RepairOX — shared look for the /chat page: team colours, priority chips, channel colours. */
import { MessageCircle, MessageSquare, Mail, Facebook, Headset, Store, Package, Briefcase, Truck, Wallet, Users } from "lucide-react";
import type { TeamKey } from "@/lib/team-chat";
import type { ChannelTab } from "@/lib/conversations";
import type { ChatPriority } from "@/lib/team-chat";

type Icon = React.ComponentType<{ className?: string }>;

export const TEAM_ICON: Record<TeamKey, Icon> = {
  shop: Store, stock: Package, sales: Briefcase, field: Truck, accounts: Wallet,
};
/* Colour coding: every team channel has its own colour; direct chats stay brand indigo.
   (Full class names so Tailwind keeps them.) */
export interface Accent {
  tint: string;      // card gradient
  tile: string;      // icon tile
  own: string;       // my bubble
  other: string;     // others' bubble
  band: string;      // info strip under the header
  send: string;      // send button when active
  focus: string;     // composer focus border
  badge: string;     // unread badge
  bar: string;       // left bar on inbox rows
}
export const DM_ACCENT: Accent = {
  tint: "from-[#4361EE]/10 to-[#4361EE]/5", tile: "bg-[#4361EE]/10 text-[#4361EE]", own: "bg-[#4361EE] text-white",
  other: "bg-white border-border/50 text-foreground", band: "bg-[#EEF1FD] text-[#3347B8] border-[#D5DCFA]",
  send: "bg-[#4361EE]", focus: "focus-within:border-[#4361EE]/60 focus-within:shadow-[0_0_0_3px_rgba(67,97,238,0.10)]",
  badge: "bg-[#4361EE]", bar: "bg-[#4361EE]",
};
export const TEAM_ACCENT: Record<TeamKey, Accent> = {
  shop: {
    tint: "from-sky-500/10 to-sky-600/5", tile: "bg-sky-500/10 text-sky-600", own: "bg-sky-600 text-white",
    other: "bg-sky-50 border-sky-200 text-sky-950", band: "bg-sky-50 text-sky-800 border-sky-200",
    send: "bg-sky-600", focus: "focus-within:border-sky-500/60 focus-within:shadow-[0_0_0_3px_rgba(14,165,233,0.12)]", badge: "bg-sky-600", bar: "bg-sky-500",
  },
  stock: {
    tint: "from-orange-500/10 to-orange-600/5", tile: "bg-orange-500/10 text-orange-600", own: "bg-orange-600 text-white",
    other: "bg-orange-50 border-orange-200 text-orange-950", band: "bg-orange-50 text-orange-800 border-orange-200",
    send: "bg-orange-600", focus: "focus-within:border-orange-500/60 focus-within:shadow-[0_0_0_3px_rgba(249,115,22,0.12)]", badge: "bg-orange-600", bar: "bg-orange-500",
  },
  sales: {
    tint: "from-emerald-500/10 to-emerald-600/5", tile: "bg-emerald-500/10 text-emerald-600", own: "bg-emerald-600 text-white",
    other: "bg-emerald-50 border-emerald-200 text-emerald-950", band: "bg-emerald-50 text-emerald-800 border-emerald-200",
    send: "bg-emerald-600", focus: "focus-within:border-emerald-500/60 focus-within:shadow-[0_0_0_3px_rgba(16,185,129,0.12)]", badge: "bg-emerald-600", bar: "bg-emerald-500",
  },
  field: {
    tint: "from-violet-500/10 to-violet-600/5", tile: "bg-violet-500/10 text-violet-600", own: "bg-violet-600 text-white",
    other: "bg-violet-50 border-violet-200 text-violet-950", band: "bg-violet-50 text-violet-800 border-violet-200",
    send: "bg-violet-600", focus: "focus-within:border-violet-500/60 focus-within:shadow-[0_0_0_3px_rgba(139,92,246,0.12)]", badge: "bg-violet-600", bar: "bg-violet-500",
  },
  accounts: {
    tint: "from-teal-500/10 to-teal-600/5", tile: "bg-teal-500/10 text-teal-600", own: "bg-teal-600 text-white",
    other: "bg-teal-50 border-teal-200 text-teal-950", band: "bg-teal-50 text-teal-800 border-teal-200",
    send: "bg-teal-600", focus: "focus-within:border-teal-500/60 focus-within:shadow-[0_0_0_3px_rgba(20,184,166,0.12)]", badge: "bg-teal-600", bar: "bg-teal-500",
  },
};
export const accentFor = (team: TeamKey | null): Accent => (team ? TEAM_ACCENT[team] : DM_ACCENT);

/* Priority colours: slate / amber / red, always with a text label. */
export const PRIORITY_STYLE: Record<ChatPriority, { chipOn: string; chipOff: string; tag: string; label: string }> = {
  normal:    { chipOn: "bg-[#4361EE] text-white border-[#4361EE] shadow-sm", chipOff: "bg-white text-[#3347B8] border-[#B3BFF6] hover:bg-[#EEF1FD]",          tag: "",                                          label: "" },
  important: { chipOn: "bg-amber-500 text-white border-amber-500 shadow-sm", chipOff: "bg-amber-50 text-amber-700 border-amber-300 hover:bg-amber-100",       tag: "bg-amber-100 text-amber-800 border-amber-300", label: "Important" },
  urgent:    { chipOn: "bg-red-600 text-white border-red-600 shadow-sm", chipOff: "bg-red-50 text-red-700 border-red-300 hover:bg-red-100",             tag: "bg-red-100 text-red-700 border-red-300",       label: "Urgent" },
};


export const CHANNEL_ICON: Record<ChannelTab, Icon> = {
  all: MessageCircle, team: Users, sms: MessageSquare, email: Mail, whatsapp: MessageCircle, facebook: Facebook, live: Headset,
};
/** Icon colour on tabs and avatar badges. Full class names so Tailwind keeps them. */
export const CHANNEL_COLOR: Record<ChannelTab, { text: string; bg: string; solid: string }> = {
  all: { text: "text-[#4361EE]", bg: "bg-[#4361EE]/10", solid: "bg-[#4361EE]" },
  team: { text: "text-[#4361EE]", bg: "bg-[#4361EE]/10", solid: "bg-[#4361EE]" },
  sms: { text: "text-orange-500", bg: "bg-orange-50", solid: "bg-orange-500" },
  email: { text: "text-blue-600", bg: "bg-blue-50", solid: "bg-blue-600" },
  whatsapp: { text: "text-emerald-600", bg: "bg-emerald-50", solid: "bg-emerald-600" },
  facebook: { text: "text-sky-700", bg: "bg-sky-50", solid: "bg-sky-700" },
  live: { text: "text-violet-600", bg: "bg-violet-50", solid: "bg-violet-600" },
};
export type { ChatPriority };
