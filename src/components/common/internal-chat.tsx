"use client";
/* RepairOX — Team Chat panel (topbar).
   Two sections:
     • Messages    — inbox of every conversation you are in, unread first by recency.
     • New message — pick a department channel or a person, then write.
   A conversation is either a department channel (Shop, Stock, Sales, Field,
   Accounts) or a direct chat with one colleague. Data: hooks/use-team-chat.ts. */
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  MessageCircle, X, Send, ArrowLeft, Search, Store, Package, Briefcase, Truck, Wallet, Users, Inbox, PenSquare, UserRound, Flag, Lock, Hash,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/lib/permissions-context";
import { ROLES } from "@/lib/permissions";
import type { TeamChatApi } from "@/hooks/use-team-chat";
import {
  TEAM_KEYS, TEAM_LABEL, TEAM_DESC, teamOfRole, teamThreadKey, dmThreadKey, formatChatTime, dayLabel,
  PRIORITIES, PRIORITY_LABEL, OPEN_CHAT_EVENT,
  type TeamKey, type ChatThread, type ChatMessage, type ChatPriority,
} from "@/lib/team-chat";

const TEAM_ICON: Record<TeamKey, React.ComponentType<{ className?: string }>> = {
  shop: Store, stock: Package, sales: Briefcase, field: Truck, accounts: Wallet,
};
/* Colour coding: every team channel has its own colour; direct chats stay brand indigo.
   (Full class names so Tailwind keeps them.) */
interface Accent {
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
const DM_ACCENT: Accent = {
  tint: "from-[#4361EE]/10 to-[#4361EE]/5", tile: "bg-[#4361EE]/10 text-[#4361EE]", own: "bg-[#4361EE] text-white",
  other: "bg-white border-border/50 text-foreground", band: "bg-[#EEF1FD] text-[#3347B8] border-[#D5DCFA]",
  send: "bg-[#4361EE]", focus: "focus-within:border-[#4361EE]/60 focus-within:shadow-[0_0_0_3px_rgba(67,97,238,0.10)]",
  badge: "bg-[#4361EE]", bar: "bg-[#4361EE]",
};
const TEAM_ACCENT: Record<TeamKey, Accent> = {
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
const accentFor = (team: TeamKey | null): Accent => (team ? TEAM_ACCENT[team] : DM_ACCENT);

/* Priority colours: slate / amber / red, always with a text label. */
const PRIORITY_STYLE: Record<ChatPriority, { chipOn: string; chipOff: string; tag: string; label: string }> = {
  normal:    { chipOn: "bg-slate-700 text-white border-slate-700",     chipOff: "text-slate-600 border-border hover:bg-slate-50",          tag: "",                                          label: "" },
  important: { chipOn: "bg-amber-500 text-white border-amber-500",     chipOff: "text-amber-700 border-amber-200 hover:bg-amber-50",       tag: "bg-amber-100 text-amber-800 border-amber-300", label: "Important" },
  urgent:    { chipOn: "bg-red-600 text-white border-red-600",         chipOff: "text-red-700 border-red-200 hover:bg-red-50",             tag: "bg-red-100 text-red-700 border-red-300",       label: "Urgent" },
};

interface Person { id: string; name: string; roleLabel: string; team: TeamKey | null; avatarUrl?: string; branch?: string }
type Target = { kind: "team"; team: TeamKey } | { kind: "direct"; personId: string };
type Tab = "inbox" | "compose";

const roleLabelOf = (roleId: string) => ROLES.find((r) => r.id === roleId)?.label ?? "Staff";

export function InternalChat({ open, onOpenChange, chat }: { open: boolean; onOpenChange: (open: boolean) => void; chat: TeamChatApi }) {
  const { team: staff, currentUser } = usePermissions();
  const [tab, setTab] = useState<Tab>("inbox");
  const [target, setTarget] = useState<Target | null>(null);

  const people = useMemo<Person[]>(
    () => staff
      .filter((m) => m.status === "active" && m.loginEnabled && m.id !== currentUser?.id)
      .map((m) => ({ id: m.id, name: m.name, roleLabel: roleLabelOf(m.roleId), team: teamOfRole(m.roleId), avatarUrl: m.avatarUrl, branch: m.branch }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [staff, currentUser?.id],
  );
  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const teamMembers = useMemo(() => {
    const out = {} as Record<TeamKey, Person[]>;
    for (const k of TEAM_KEYS) out[k] = people.filter((p) => p.team === k);
    return out;
  }, [people]);

  // Bell notification links ("chat:<thread>") jump straight to that conversation.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const key = String((e as CustomEvent).detail?.threadKey ?? "");
      if (key.startsWith("team:")) { const t = key.slice(5) as TeamKey; if (TEAM_KEYS.includes(t)) setTarget({ kind: "team", team: t }); }
      else if (key.startsWith("dm:")) setTarget({ kind: "direct", personId: key.slice(3) });
    };
    window.addEventListener(OPEN_CHAT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, onOpen);
  }, []);

  // Closing the panel returns to the inbox next time.
  useEffect(() => { if (!open) { setTarget(null); setTab("inbox"); } }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          transition={{ type: "spring", stiffness: 300, damping: 28 }}
          className="fixed top-[72px] right-4 sm:right-6 z-50 flex h-[720px] w-[540px] max-h-[calc(100vh-6rem)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border/60 bg-card shadow-[0_25px_60px_-12px_rgba(0,0,0,0.15),0_0_0_1px_rgba(20,30,80,0.04)]"
        >
          {target ? (
            <ThreadView
              chat={chat}
              target={target}
              personById={personById}
              teamMembers={teamMembers}
              onBack={() => setTarget(null)}
              onClose={() => onOpenChange(false)}
            />
          ) : (
            <>
              <PanelHeader onClose={() => onOpenChange(false)} />
              <TabBar tab={tab} setTab={setTab} unread={chat.unreadTotal} />
              {tab === "inbox" ? (
                <InboxSection
                  chat={chat}
                  personById={personById}
                  teamMembers={teamMembers}
                  onOpen={setTarget}
                  onCompose={() => setTab("compose")}
                />
              ) : (
                <ComposeSection chat={chat} people={people} teamMembers={teamMembers} onPick={setTarget} />
              )}
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ── Header + tabs ───────────────────────────────────────────────────────── */
function PanelHeader({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex items-center gap-3.5 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-4 text-white">
      <div className="grid h-10 w-10 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30">
        <MessageCircle className="h-[18px] w-[18px]" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Team Chat</h2>
        <p className="mt-0.5 text-[12px] text-white/80">Message any team or colleague in your company.</p>
      </div>
      <button onClick={onClose} aria-label="Close chat" className="grid h-8 w-8 place-items-center rounded-lg ring-1 ring-inset ring-white/40 transition hover:bg-white/15">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function TabBar({ tab, setTab, unread }: { tab: Tab; setTab: (t: Tab) => void; unread: number }) {
  const items: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "inbox", label: "Messages", icon: <Inbox className="h-4 w-4" /> },
    { id: "compose", label: "New message", icon: <PenSquare className="h-4 w-4" /> },
  ];
  return (
    <div className="flex gap-2 border-b border-border/60 bg-[#F7F9FF] px-4 py-2.5">
      {items.map((it) => (
        <button
          key={it.id}
          onClick={() => setTab(it.id)}
          className={cn(
            "flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold transition",
            tab === it.id ? "bg-[#4361EE] text-white shadow-sm" : "text-muted-foreground hover:bg-white hover:text-foreground",
          )}
        >
          {it.icon}
          {it.label}
          {it.id === "inbox" && unread > 0 && (
            <span className={cn("flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold", tab === "inbox" ? "bg-white text-[#4361EE]" : "bg-rose-500 text-white")}>
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/* ── Section 1: Messages (inbox) ─────────────────────────────────────────── */
function InboxSection({
  chat, personById, teamMembers, onOpen, onCompose,
}: {
  chat: TeamChatApi;
  personById: Map<string, Person>;
  teamMembers: Record<TeamKey, Person[]>;
  onOpen: (t: Target) => void;
  onCompose: () => void;
}) {
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return chat.threads.filter((t) => {
      if (!needle) return true;
      const name = t.kind === "team" ? TEAM_LABEL[t.teamKey!] : personById.get(t.personId ?? "")?.name ?? "";
      return name.toLowerCase().includes(needle) || t.last.body.toLowerCase().includes(needle);
    });
  }, [chat.threads, q, personById]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pt-3">
        <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-background px-3 py-2 focus-within:border-[#4361EE]/40">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search conversations"
            className="min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {chat.loading ? (
          <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">Loading messages…</p>
        ) : rows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-[#4361EE]/10 text-[#4361EE]"><MessageCircle className="h-6 w-6" /></div>
            <p className="mt-3 text-[14px] font-semibold">{q ? "No conversations match" : "No messages yet"}</p>
            <p className="mt-1 text-[12px] text-muted-foreground">{q ? "Try a different name or word." : "Start a conversation with a team or a colleague."}</p>
            {!q && (
              <button onClick={onCompose} className="mt-4 rounded-xl bg-[#4361EE] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#3B54E8]">
                New message
              </button>
            )}
          </div>
        ) : (
          rows.map((t) => (
            <ThreadRow
              key={t.key}
              t={t}
              person={t.personId ? personById.get(t.personId) : undefined}
              memberCount={t.teamKey ? teamMembers[t.teamKey].length : 0}
              meId={chat.meId}
              onClick={() => onOpen(t.kind === "team" ? { kind: "team", team: t.teamKey! } : { kind: "direct", personId: t.personId! })}
            />
          ))
        )}
      </div>
    </div>
  );
}

function ThreadRow({ t, person, memberCount, meId, onClick }: { t: ChatThread; person?: Person; memberCount: number; meId: string; onClick: () => void }) {
  const isTeam = t.kind === "team";
  const Icon = isTeam ? TEAM_ICON[t.teamKey!] : null;
  const ac = accentFor(t.teamKey);
  const name = isTeam ? TEAM_LABEL[t.teamKey!] : person?.name ?? "Former teammate";
  const mine = t.last.senderId === meId;
  const who = mine ? "You: " : isTeam ? `${t.last.senderName.split(" ")[0]}: ` : "";
  const flagged = t.unread > 0 && t.unreadPriority !== "normal";
  return (
    <button onClick={onClick} className="relative flex w-full items-center gap-3 rounded-xl py-2.5 pl-4 pr-3 text-left transition hover:bg-[#F7F9FF]">
      <span className={cn("absolute bottom-2.5 left-1 top-2.5 w-1 rounded-full", ac.bar)} />
      {Icon ? (
        <div className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", ac.tile)}><Icon className="h-5 w-5" /></div>
      ) : (
        <Avatar name={name} src={person?.avatarUrl} size={40} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className={cn("flex min-w-0 items-center gap-1.5 truncate text-[13px]", t.unread > 0 ? "font-bold" : "font-semibold")}>
            <span className="truncate">{name}</span>
            <span className={cn("shrink-0 rounded px-1.5 py-px text-[9px] font-bold uppercase tracking-wide", isTeam ? ac.tile : "bg-slate-100 text-slate-500")}>
              {isTeam ? `Team · ${memberCount}` : "Direct"}
            </span>
          </p>
          <span className={cn("shrink-0 text-[11px]", t.unread > 0 ? "font-semibold text-foreground" : "text-muted-foreground")}>{formatChatTime(t.last.createdAt)}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className={cn("truncate text-[12px]", t.unread > 0 ? "text-foreground" : "text-muted-foreground")}>{who}{t.last.body}</p>
          <span className="flex shrink-0 items-center gap-1.5">
            {flagged && (
              <span className={cn("inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px text-[9px] font-bold uppercase", PRIORITY_STYLE[t.unreadPriority].tag)}>
                <Flag className="h-2.5 w-2.5" />{PRIORITY_STYLE[t.unreadPriority].label}
              </span>
            )}
            {t.unread > 0 && <span className={cn("flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white", ac.badge)}>{t.unread}</span>}
          </span>
        </div>
      </div>
    </button>
  );
}

/* ── Section 2: New message (pick who) ───────────────────────────────────── */
function ComposeSection({
  chat, people, teamMembers, onPick,
}: {
  chat: TeamChatApi;
  people: Person[];
  teamMembers: Record<TeamKey, Person[]>;
  onPick: (t: Target) => void;
}) {
  const [mode, setMode] = useState<"teams" | "people">("teams");
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? people.filter((p) => p.name.toLowerCase().includes(n) || p.roleLabel.toLowerCase().includes(n)) : people;
  }, [people, q]);
  const groups = useMemo(() => {
    const g: { key: string; label: string; items: Person[] }[] = TEAM_KEYS.map((k) => ({ key: k, label: TEAM_LABEL[k], items: filtered.filter((p) => p.team === k) }));
    g.push({ key: "other", label: "Management & others", items: filtered.filter((p) => !p.team) });
    return g.filter((x) => x.items.length > 0);
  }, [filtered]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-4 pt-3">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Send to</p>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1">
          {([["teams", "A team", Users], ["people", "A person", UserRound]] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setMode(id)}
              className={cn("flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-semibold transition", mode === id ? "bg-white text-[#3347B8] shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              <Icon className="h-3.5 w-3.5" />{label}
            </button>
          ))}
        </div>
      </div>

      {mode === "teams" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="grid grid-cols-2 gap-3">
            {TEAM_KEYS.map((k, i) => {
              const Icon = TEAM_ICON[k];
              const members = teamMembers[k];
              const unread = chat.unreadByKey[teamThreadKey(k)] ?? 0;
              return (
                <button
                  key={k}
                  onClick={() => onPick({ kind: "team", team: k })}
                  className={cn(
                    "group flex min-h-[132px] flex-col rounded-2xl border border-border/70 bg-gradient-to-br p-3.5 text-left transition-all duration-200",
                    "hover:-translate-y-[2px] hover:border-[#4361EE]/40 hover:shadow-[0_8px_24px_-6px_rgba(67,97,238,0.18)] active:scale-[0.98]",
                    TEAM_ACCENT[k].tint,
                    i === 4 && "col-span-2 min-h-[110px]",
                  )}
                >
                  <div className="flex items-start justify-between">
                    <div className={cn("grid h-9 w-9 place-items-center rounded-[10px]", TEAM_ACCENT[k].tile)}><Icon className="h-5 w-5" /></div>
                    {unread > 0 && <span className={cn("flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white", TEAM_ACCENT[k].badge)}>{unread}</span>}
                  </div>
                  <div className="mt-2.5 flex-1">
                    <p className="text-[13px] font-semibold">{TEAM_LABEL[k]}</p>
                    <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{TEAM_DESC[k]}</p>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between">
                    <div className="flex items-center -space-x-1.5">
                      {members.slice(0, 3).map((m) => <Avatar key={m.id} name={m.name} src={m.avatarUrl} size={20} className="ring-[1.5px] ring-card" />)}
                      {members.length > 3 && <div className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[8px] font-semibold text-muted-foreground ring-[1.5px] ring-card">+{members.length - 3}</div>}
                    </div>
                    <span className="text-[10px] font-medium text-muted-foreground">{members.length} {members.length === 1 ? "member" : "members"}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="px-4 pt-3">
            <div className="flex items-center gap-2 rounded-xl border border-border/70 bg-background px-3 py-2 focus-within:border-[#4361EE]/40">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or role" className="min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60" />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {groups.length === 0 && <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{people.length === 0 ? "No other active colleagues yet." : "Nobody matches that search."}</p>}
            {groups.map((g) => (
              <div key={g.key} className="mb-1">
                <p className="px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-[#3347B8]">{g.label}</p>
                {g.items.map((p) => {
                  const unread = chat.unreadByKey[dmThreadKey(p.id)] ?? 0;
                  return (
                    <button key={p.id} onClick={() => onPick({ kind: "direct", personId: p.id })} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-[#F7F9FF]">
                      <Avatar name={p.name} src={p.avatarUrl} size={34} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold">{p.name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">{p.roleLabel}{p.branch ? ` · ${p.branch}` : ""}</p>
                      </div>
                      {unread > 0 && <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#4361EE] px-1 text-[10px] font-bold text-white">{unread}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ── Conversation view ───────────────────────────────────────────────────── */
function ThreadView({
  chat, target, personById, teamMembers, onBack, onClose,
}: {
  chat: TeamChatApi;
  target: Target;
  personById: Map<string, Person>;
  teamMembers: Record<TeamKey, Person[]>;
  onBack: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [priority, setPriority] = useState<ChatPriority>("normal");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isTeam = target.kind === "team";
  const teamKey = isTeam ? target.team : null;
  const ac = accentFor(teamKey);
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

  // Tell the hook which thread is on screen (no bell alert for it) and keep it read.
  useEffect(() => { chat.setActiveThread(key); return () => chat.setActiveThread(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key]);
  useEffect(() => { chat.markRead(key); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key, lastId]);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [lastId, key]);
  // New conversation → clean composer.
  useEffect(() => { setText(""); setPriority("normal"); }, [key]);
  // Grow the box with the text (up to ~5 lines).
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
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-4 py-3.5 text-white">
        <button onClick={onBack} aria-label="Back to messages" className="grid h-8 w-8 place-items-center rounded-lg bg-[#2B3553] ring-1 ring-white/15 transition hover:bg-[#1B2238]">
          <ArrowLeft className="rox-back-arrow h-4 w-4" />
        </button>
        {Icon ? (
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><Icon className="h-[18px] w-[18px]" /></div>
        ) : (
          <Avatar name={title} src={person?.avatarUrl} size={36} />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">{title}</p>
          <p className="truncate text-[11px] text-white/80">{sub}</p>
        </div>
        <button onClick={onClose} aria-label="Close chat" className="grid h-8 w-8 place-items-center rounded-lg ring-1 ring-inset ring-white/40 transition hover:bg-white/15">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Colour strip: team colour for a channel, brand indigo for a private chat. */}
      <div className={cn("flex items-center gap-1.5 border-b px-4 py-1.5 text-[11px] font-semibold", ac.band)}>
        {isTeam ? <Hash className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
        {isTeam ? `${title} team channel · everyone in the team sees these messages` : `Private chat · only you and ${title} can see this`}
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto bg-[#F7F9FF] px-4 py-4">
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

      {/* ─── Typing bar ─── */}
      <div className="border-t border-border/60 bg-card px-3 pb-3 pt-2.5">
        {canSend ? (
          <div
            className={cn(
              "rounded-2xl border bg-white transition",
              urgent ? "border-red-300 shadow-[0_0_0_3px_rgba(220,38,38,0.08)]" : cn("border-border/80", ac.focus),
            )}
          >
            {/* Priority */}
            <div className="flex items-center gap-1.5 border-b border-border/50 px-3 py-2">
              <span className="mr-0.5 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                <Flag className="h-3 w-3" /> Priority
              </span>
              {PRIORITIES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  aria-pressed={priority === p}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition active:scale-95",
                    priority === p ? PRIORITY_STYLE[p].chipOn : PRIORITY_STYLE[p].chipOff,
                  )}
                >
                  {PRIORITY_LABEL[p]}
                </button>
              ))}
              {text.length > 1500 && <span className="ml-auto text-[10px] tabular-nums text-muted-foreground">{text.length}/2000</span>}
            </div>
            {/* Text + send */}
            <div className="flex items-end gap-2 px-3 py-2.5">
              <textarea
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
                rows={1}
                maxLength={2000}
                autoFocus
                placeholder={urgent ? `Urgent message to ${title}…` : `Message ${title}…`}
                className="rox-chat-input max-h-28 min-h-[24px] min-w-0 flex-1 resize-none border-0 bg-transparent py-1 text-[13px] leading-snug outline-none placeholder:text-muted-foreground/60"
              />
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!ready}
                aria-label="Send message"
                className={cn(
                  "grid h-9 w-9 shrink-0 place-items-center rounded-xl transition",
                  ready ? cn("text-white shadow-sm hover:scale-105 active:scale-95", urgent ? "bg-red-600" : ac.send) : "bg-muted text-muted-foreground/50",
                )}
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
        <div className={cn("max-w-[75%]", mine && "text-right")}>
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
