/* RepairOX — Team Chat model (pure helpers, no React).
   Departments, role → department, thread keys, row mapping, unread counting.
   Keep `teamOfRole` in sync with `chat_team_of_role()` in migration 0163. */

export type TeamKey = "shop" | "stock" | "sales" | "field" | "accounts";

export const TEAM_KEYS: TeamKey[] = ["shop", "stock", "sales", "field", "accounts"];

export const TEAM_LABEL: Record<TeamKey, string> = {
  shop: "Shop",
  stock: "Stock",
  sales: "Sales Team",
  field: "Field Team",
  accounts: "Accounts",
};

export const TEAM_DESC: Record<TeamKey, string> = {
  shop: "Front desk & technicians",
  stock: "Inventory & purchase orders",
  sales: "Leads & customer deals",
  field: "On-site technicians & routes",
  accounts: "Billing & payments",
};

const ROLE_TEAM: Record<string, TeamKey> = {
  reception: "shop",
  technician: "shop",
  senior_technician: "shop",
  shop_owner_branch_manager: "shop",
  inventory_manager: "stock",
  sales_executive: "sales",
  sales_agent: "sales",
  field_manager: "field",
  ninja: "field",
  cashier_accounts: "accounts",
};

/** Roles that can read every team channel (company owners). */
const OWNER_ROLES = new Set(["master_shop_owner", "platform_owner", "shop_owner_branch_manager", "developer_admin"]);

export function teamOfRole(roleId: string | undefined | null): TeamKey | null {
  return (roleId && ROLE_TEAM[roleId]) || null;
}

export function canReadAllTeams(roleId: string | undefined | null): boolean {
  return !!roleId && OWNER_ROLES.has(roleId);
}

export type ChatKind = "team" | "direct";

export type ChatPriority = "normal" | "important" | "urgent";
export const PRIORITIES: ChatPriority[] = ["normal", "important", "urgent"];
export const PRIORITY_LABEL: Record<ChatPriority, string> = { normal: "Normal", important: "Important", urgent: "Urgent" };
const PRIORITY_RANK: Record<ChatPriority, number> = { normal: 0, important: 1, urgent: 2 };
export const higherPriority = (a: ChatPriority, b: ChatPriority): ChatPriority => (PRIORITY_RANK[a] >= PRIORITY_RANK[b] ? a : b);

/** Window event that opens the chat panel on a thread (used by bell notifications). */
export const OPEN_CHAT_EVENT = "rox:open-chat";
export function openChatThread(threadKey: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail: { threadKey } }));
}

export interface ChatMessage {
  id: string;
  kind: ChatKind;
  teamKey: TeamKey | null;
  senderId: string | null;
  senderName: string;
  recipientId: string | null;
  body: string;
  priority: ChatPriority;
  createdAt: string;
}

export function rowToChatMessage(r: any): ChatMessage {
  return {
    id: String(r.id),
    kind: r.kind === "team" ? "team" : "direct",
    teamKey: (r.team_key as TeamKey) ?? null,
    senderId: r.sender_id ?? null,
    senderName: r.sender_name ?? "Someone",
    recipientId: r.recipient_id ?? null,
    body: String(r.body ?? ""),
    priority: r.priority === "urgent" || r.priority === "important" ? r.priority : "normal",
    createdAt: String(r.created_at),
  };
}

/** Thread a message belongs to, from `meId`'s point of view. */
export function threadKeyOf(m: ChatMessage, meId: string): string {
  if (m.kind === "team") return `team:${m.teamKey}`;
  const other = m.senderId === meId ? m.recipientId : m.senderId;
  return `dm:${other ?? "unknown"}`;
}

export const teamThreadKey = (t: TeamKey) => `team:${t}`;
export const dmThreadKey = (staffId: string) => `dm:${staffId}`;

export interface ChatThread {
  key: string;
  kind: ChatKind;
  teamKey: TeamKey | null;
  /** Staff id of the other person (direct threads). */
  personId: string | null;
  last: ChatMessage;
  unread: number;
  /** Highest priority among the unread messages ("normal" when none). */
  unreadPriority: ChatPriority;
}

/** Group messages into threads (newest first) with unread counts. */
export function buildThreads(
  messages: ChatMessage[],
  meId: string,
  lastRead: Record<string, string>,
): ChatThread[] {
  const map = new Map<string, ChatThread>();
  for (const m of messages) {
    const key = threadKeyOf(m, meId);
    const read = lastRead[key];
    const isUnread = m.senderId !== meId && (!read || m.createdAt > read);
    const t = map.get(key);
    if (!t) {
      map.set(key, {
        key,
        kind: m.kind,
        teamKey: m.teamKey,
        personId: m.kind === "direct" ? (m.senderId === meId ? m.recipientId : m.senderId) : null,
        last: m,
        unread: isUnread ? 1 : 0,
        unreadPriority: isUnread ? m.priority : "normal",
      });
    } else {
      if (m.createdAt > t.last.createdAt) t.last = m;
      if (isUnread) { t.unread += 1; t.unreadPriority = higherPriority(t.unreadPriority, m.priority); }
    }
  }
  return [...map.values()].sort((a, b) => (a.last.createdAt < b.last.createdAt ? 1 : -1));
}

export function formatChatTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
}

export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) return "Today";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });
}
