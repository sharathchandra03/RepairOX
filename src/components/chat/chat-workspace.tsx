"use client";
/* RepairOX — /chat: the full-page inbox.
   Left rail: Inbox | Analytics. Top: channel tabs (All, Team, SMS, Email, WhatsApp,
   Facebook, Live chat) + store filter. Left list: every conversation (customers and
   staff) with Open / Close / Unread filters. Right: the selected thread.
   Customer channels are a paid feature (plans.ts "messaging_channels"); locked
   channels show a lock and an upgrade panel. Team chat is free. */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { Search, PenSquare, Lock, MessageCircle, BarChart3, Store, Sparkles, Check } from "lucide-react";
import { RSelect } from "@/components/ui/rselect";
import { Avatar } from "@/components/ui/avatar";
import { BackPill } from "@/components/common/back-pill";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/lib/permissions-context";
import { ROLES } from "@/lib/permissions";
import { useStoreContext } from "@/lib/store-context";
import { useBilling } from "@/lib/use-billing";
import { FEATURE_LABELS } from "@/lib/plans";
import { useConversations } from "@/hooks/use-conversations";
import { useTeamChatContext } from "./team-chat-context";
import {
  TEAM_KEYS, TEAM_LABEL, teamOfRole, teamThreadKey, dmThreadKey,
  type TeamKey, type ChatThread,
} from "@/lib/team-chat";
import {
  CHANNEL_TABS, CHANNEL_LABEL, CHANNEL_FEATURE, ENFORCE_CHANNEL_PLAN, CUSTOMER_CHANNELS, convPreview, convUnread, convUpdatedAt, relativeTime,
  type ChannelTab, type CustomerChannel, type CustomerConversation,
} from "@/lib/conversations";
import { CHANNEL_ICON, CHANNEL_COLOR, TEAM_ICON, accentFor } from "./chat-style";
import { TeamThread, type Person, type TeamTarget } from "./team-thread";
import { CustomerThread, ChannelBadge } from "./customer-thread";
import { ComposeDialog } from "./compose-dialog";
import { ChatAnalytics } from "./chat-analytics";

type Filter = "all" | "open" | "closed" | "unread";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" }, { id: "open", label: "Open" }, { id: "closed", label: "Close" }, { id: "unread", label: "Unread" },
];

interface Row {
  key: string;            // "conv:<id>" | "team:<key>" | "dm:<staffId>"
  source: "customer" | "team";
  channel: ChannelTab;    // customer channel, or "team"
  title: string;
  preview: string;
  at: string;
  unread: number;
  storeName?: string;
  closed: boolean;
  conv?: CustomerConversation;
  thread?: ChatThread;
  person?: Person;
  team?: TeamKey;
}

const roleLabelOf = (roleId: string) => ROLES.find((r) => r.id === roleId)?.label ?? "Staff";

export function ChatWorkspace() {
  const router = useRouter();
  const params = useSearchParams();
  const { team: staff, currentUser } = usePermissions();
  const { stores, activeStoreId } = useStoreContext();
  const { hasFeature } = useBilling();
  const chat = useTeamChatContext();
  const convApi = useConversations();

  const [view, setView] = useState<"inbox" | "analytics">("inbox");
  const [tab, setTab] = useState<ChannelTab>("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [storeId, setStoreId] = useState<string>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);

  const isLocked = useCallback((c: CustomerChannel) => ENFORCE_CHANNEL_PLAN && !hasFeature(CHANNEL_FEATURE[c]), [hasFeature]);

  // People and team membership (same rules as the old panel).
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
  const staffList = useMemo(() => [
    ...(currentUser ? [{ id: currentUser.id, name: `${currentUser.name} (you)` }] : []),
    ...people.map((p) => ({ id: p.id, name: p.name })),
  ], [currentUser, people]);
  const storeName = useMemo(() => new Map(stores.map((s) => [s.id, s.name])), [stores]);

  // Deep link from the bell: /chat?thread=team:shop or dm:<id> or conv:<id>.
  const threadParam = params.get("thread");
  useEffect(() => {
    if (!threadParam) return;
    setView("inbox"); setTab("all"); setFilter("all"); setQ("");
    setSelected(threadParam);
  }, [threadParam]);

  const openTeam = useCallback((t: TeamTarget) => {
    setView("inbox"); setTab("team"); setFilter("all");
    setSelected(t.kind === "team" ? teamThreadKey(t.team) : dmThreadKey(t.personId));
  }, []);

  // Build rows.
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const c of convApi.conversations) {
      if (isLocked(c.channel)) continue;
      out.push({
        key: `conv:${c.id}`, source: "customer", channel: c.channel, title: c.name, preview: convPreview(c), at: convUpdatedAt(c),
        unread: convUnread(c), storeName: c.branchId ? storeName.get(c.branchId) : undefined, closed: c.status === "closed", conv: c,
      });
    }
    const seen = new Set<string>();
    const addThread = (t: ChatThread) => {
      seen.add(t.key);
      const isTeam = t.kind === "team";
      const person = t.personId ? personById.get(t.personId) : undefined;
      const mine = t.last.senderId === chat.meId;
      out.push({
        key: t.key, source: "team", channel: "team", title: isTeam ? TEAM_LABEL[t.teamKey!] : person?.name ?? "Former teammate",
        preview: `${mine ? "You: " : isTeam ? `${t.last.senderName.split(" ")[0]}: ` : ""}${t.last.body}`.replace(/\s+/g, " "),
        at: t.last.createdAt, unread: t.unread, closed: false, thread: t, person, team: t.teamKey ?? undefined,
      });
    };
    chat.threads.forEach(addThread);
    // A team/DM chosen from Compose before any message exists.
    if (selected && !seen.has(selected) && (selected.startsWith("team:") || selected.startsWith("dm:"))) {
      const isTeam = selected.startsWith("team:");
      const id = selected.slice(isTeam ? 5 : 3);
      const person = isTeam ? undefined : personById.get(id);
      if (isTeam ? TEAM_KEYS.includes(id as TeamKey) : !!person) {
        out.push({
          key: selected, source: "team", channel: "team", title: isTeam ? TEAM_LABEL[id as TeamKey] : person!.name, preview: "No messages yet",
          at: new Date().toISOString(), unread: 0, closed: false, person, team: isTeam ? (id as TeamKey) : undefined,
        });
      }
    }
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [convApi.conversations, chat.threads, chat.meId, isLocked, personById, selected, storeName]);

  const tabLocked = tab !== "all" && tab !== "team" && isLocked(tab);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (tab !== "all" && r.channel !== tab) return false;
      if (filter === "open" && r.closed) return false;
      if (filter === "closed" && !r.closed) return false;
      if (filter === "unread" && r.unread === 0) return false;
      if (storeId !== "all" && r.conv && r.conv.branchId && r.conv.branchId !== storeId) return false;
      if (needle && !r.title.toLowerCase().includes(needle) && !r.preview.toLowerCase().includes(needle) && !(r.conv?.handle ?? "").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [rows, tab, filter, q, storeId]);

  // Unread per tab (for the tab badges). Locked channels show no count.
  const tabUnread = useMemo(() => {
    const m: Record<string, number> = { all: 0 };
    for (const r of rows) { m[r.channel] = (m[r.channel] ?? 0) + r.unread; m.all += r.unread; }
    return m;
  }, [rows]);

  const active = selected ? visible.find((r) => r.key === selected) ?? rows.find((r) => r.key === selected && r.source === "team") : undefined;
  // Desktop shows the first row when nothing is chosen; mobile waits for a tap.
  const shown = active ?? (selected ? undefined : visible[0]);
  const mobileThread = !!selected && !!active;

  const select = (k: string) => { setSelected(k); if (threadParam) router.replace("/chat"); };

  function startCustomer(input: Parameters<typeof convApi.start>[0]) {
    const id = convApi.start(input);
    setComposeOpen(false); setView("inbox"); setTab(input.channel); setFilter("all"); setQ("");
    setSelected(`conv:${id}`);
  }

  const lockedPanel = tabLocked ? <LockedChannel channel={tab as CustomerChannel} /> : null;

  return (
    <div className="rox-lock-root">
      <div className="rox-lock-grow flex min-h-[560px] overflow-hidden rounded-none border-t-2 border-[#4361EE]/30 bg-card">
        {/* Left rail */}
        <nav className="hidden w-[76px] shrink-0 flex-col items-center gap-1 border-r-2 border-[#101A66] bg-gradient-to-b from-[#1B2680] via-[#2B3FA8] to-[#3347B8] py-3 md:flex" aria-label="Chat sections">
          {([["inbox", "Inbox", MessageCircle, tabUnread.all], ["analytics", "Analytics", BarChart3, 0]] as const).map(([id, label, Icon, n]) => (
            <button key={id} onClick={() => setView(id)} aria-current={view === id}
              className={cn("relative flex w-[64px] flex-col items-center gap-1 rounded-xl py-2.5 text-[11px] font-semibold transition",
                view === id ? "bg-white text-[#2B3FA8] shadow-lg ring-2 ring-white/40" : "text-white/85 hover:bg-white/15 hover:text-white")}>
                            <Icon className="h-[22px] w-[22px]" strokeWidth={1.75} />
              {label}
              {n > 0 && <span className="absolute right-1.5 top-1.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">{n > 99 ? "99+" : n}</span>}
            </button>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile section switch */}
          <div className="flex gap-1 border-b border-border/60 bg-[#F7F9FF] p-1.5 md:hidden">
            {(["inbox", "analytics"] as const).map((id) => (
              <button key={id} onClick={() => setView(id)} className={cn("flex-1 rounded-lg py-1.5 text-[12px] font-semibold capitalize", view === id ? "bg-white text-[#3347B8] shadow-sm" : "text-muted-foreground")}>{id}</button>
            ))}
          </div>

          {view === "analytics" ? (
            <ChatAnalytics conversations={convApi.conversations.filter((c) => !isLocked(c.channel))} teamMessages={chat.messages} />
          ) : (
            <>
              {/* Channel tabs + store filter */}
              <div className="flex flex-wrap items-center gap-2 rox-chat-bar px-4 py-2.5 bg-gradient-to-r from-[#1B2680] to-[#2B3FA8] text-white shadow-[0_4px_14px_-8px_rgba(27,38,128,0.7)]">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="tablist">
                  {CHANNEL_TABS.map((t) => {
                    const Icon = CHANNEL_ICON[t];
                    const locked = t !== "all" && t !== "team" && isLocked(t);
                    const on = tab === t;
                    const n = locked ? 0 : tabUnread[t] ?? 0;
                    return (
                      <button key={t} role="tab" aria-selected={on} onClick={() => { setTab(t); setSelected(null); }}
                        className={cn("inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold transition active:scale-95",
                          on ? "border-white bg-white text-[#2B3FA8] shadow-sm" : "border-white/25 bg-white/10 text-white hover:bg-white/20")}>
                        <Icon className={cn("h-4 w-4", on ? CHANNEL_COLOR[t].text : "text-white")} />
                        {CHANNEL_LABEL[t]}
                        {locked && <Lock className={cn("h-3 w-3", on ? "text-muted-foreground" : "text-white/80")} />}
                        {n > 0 && <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{n}</span>}
                      </button>
                    );
                  })}
                </div>
                <div className="w-[220px]">
                  <RSelect
                    value={storeId}
                    onChange={setStoreId}
                    options={[{ label: "All Stores", value: "all" }, ...stores.map((s) => ({ label: s.name, value: s.id }))]}
                    searchable
                    searchPlaceholder="Search stores…"
                    menuWidth="w-[220px]"
                    className="!h-9 !border-white/70 !bg-white !shadow-none"
                  />
                </div>
              </div>

              <div className="flex min-h-0 flex-1">
                {/* Conversation list */}
                <aside className={cn("w-full shrink-0 flex-col border-r-2 border-[#D5DCFA] md:flex md:w-[340px] bg-white", mobileThread ? "hidden" : "flex")}>
                  <div className="space-y-2.5 bg-gradient-to-b from-[#EEF1FD] to-[#F7F9FF] p-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[#B3BFF6] bg-white px-3 focus-within:border-[#4361EE]">
                        <Search className="h-4 w-4 text-muted-foreground" />
                        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations" className="rox-chat-input min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60" />
                      </div>
                      <button onClick={() => setComposeOpen(true)} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#4361EE] px-3.5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-[#3B54E8] active:scale-95">
                        <PenSquare className="h-4 w-4" /> Compose
                      </button>
                    </div>
                    <div className="flex gap-1.5">
                      {FILTERS.map((f) => (
                        <button key={f.id} onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
                          className={cn("rounded-lg border px-3 py-1 text-[12px] font-semibold transition", filter === f.id ? "border-[#4361EE] bg-[#4361EE] text-white shadow-sm" : "border-[#B3BFF6] bg-white text-[#3347B8] hover:bg-[#EEF1FD]")}>
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto border-t border-border/50">
                    {tabLocked ? (
                      <div className="px-6 py-10 text-center text-[12px] text-muted-foreground">{CHANNEL_LABEL[tab]} is not included in your plan.</div>
                    ) : convApi.loaded && !chat.loading && visible.length === 0 ? (
                      <EmptyList filtered={!!q || filter !== "all" || tab !== "all"} onCompose={() => setComposeOpen(true)} />
                    ) : (
                      visible.map((r) => <ConversationRow key={r.key} r={r} on={shown?.key === r.key} meId={chat.meId} onClick={() => select(r.key)} />)
                    )}
                  </div>
                </aside>

                {/* Thread pane */}
                <section className={cn("min-w-0 flex-1 flex-col", mobileThread ? "flex" : "hidden md:flex")}>
                  {mobileThread && (
                    <div className="border-b border-border/60 bg-card px-3 py-2 md:hidden"><BackPill label="Conversations" onClick={() => setSelected(null)} /></div>
                  )}
                  <div className="min-h-0 flex-1">
                    {lockedPanel ?? (shown ? (
                      shown.conv ? (
                        <CustomerThread key={shown.key} conv={shown.conv} api={convApi} storeName={shown.storeName} staff={staffList} />
                      ) : (
                        <TeamThread
                          key={shown.key}
                          chat={chat}
                          target={shown.team ? { kind: "team", team: shown.team } : { kind: "direct", personId: shown.key.slice(3) }}
                          personById={personById}
                          teamMembers={teamMembers}
                        />
                      )
                    ) : (
                      <NoSelection onCompose={() => setComposeOpen(true)} />
                    ))}
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      </div>

      <ComposeDialog
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        isLocked={isLocked}
        onLockedPick={(c) => { setComposeOpen(false); setView("inbox"); setTab(c); setSelected(null); }}
        stores={stores}
        defaultStoreId={storeId !== "all" ? storeId : activeStoreId}
        people={people}
        onStartCustomer={startCustomer}
        onOpenTeam={(t) => { setComposeOpen(false); openTeam(t); }}
        initialChannel={tab !== "all" && tab !== "team" ? tab : undefined}
      />
    </div>
  );
}

function ConversationRow({ r, on, meId, onClick }: { r: Row; on: boolean; meId: string; onClick: () => void }) {
  const isTeam = r.source === "team";
  const TeamIcon = isTeam && r.team ? TEAM_ICON[r.team] : null;
  const ac = accentFor(r.team ?? null);
  return (
    <button onClick={onClick} aria-current={on} className={cn("relative flex w-full items-start gap-3 border-b border-border/40 px-3.5 py-3 text-left transition", on ? "bg-[#EEF1FD]" : "hover:bg-[#F7F9FF]")}>
      {on && <span className="absolute inset-y-0 left-0 w-1 bg-[#4361EE]" />}
      <div className="relative shrink-0">
        {TeamIcon ? <div className={cn("grid h-10 w-10 place-items-center rounded-full", ac.tile)}><TeamIcon className="h-5 w-5" /></div> : <Avatar name={r.title} src={r.person?.avatarUrl} size={40} />}
        {!isTeam && <span className="absolute -bottom-0.5 -right-0.5"><ChannelBadge channel={r.channel as CustomerChannel} size={17} /></span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className={cn("truncate text-[13px]", r.unread > 0 ? "font-bold" : "font-semibold")}>{r.title}</p>
          <span className={cn("shrink-0 text-[11px]", r.unread > 0 ? "font-semibold text-[#3347B8]" : "text-muted-foreground")}>{relativeTime(r.at)}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className={cn("truncate text-[12px]", r.unread > 0 ? "text-foreground" : "text-muted-foreground")}>{r.preview}</p>
          {r.unread > 0 && <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[#4361EE] px-1 text-[10px] font-bold text-white">{r.unread}</span>}
        </div>
        <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-muted-foreground/90">
          {isTeam ? <>{r.thread?.kind === "team" ? "Team channel" : "Direct message"}</> : <><Store className="h-3 w-3 shrink-0" />{r.storeName ?? "All stores"}{r.closed && <span className="ml-1 rounded bg-slate-100 px-1 text-[9px] font-bold uppercase text-slate-500">Closed</span>}</>}
        </p>
      </div>
    </button>
  );
}

function EmptyList({ filtered, onCompose }: { filtered: boolean; onCompose: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 py-10 text-center">
      <div className="grid h-14 w-14 place-items-center rounded-2xl bg-[#4361EE]/10 text-[#4361EE]"><MessageCircle className="h-6 w-6" /></div>
      <p className="mt-3 text-[14px] font-semibold">{filtered ? "No conversations match" : "No conversations yet"}</p>
      <p className="mt-1 text-[12px] text-muted-foreground">{filtered ? "Try another channel, filter or search." : "Start one with a customer or a teammate."}</p>
      {!filtered && <button onClick={onCompose} className="mt-4 rounded-xl bg-[#4361EE] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#3B54E8]">Compose</button>}
    </div>
  );
}

function NoSelection({ onCompose }: { onCompose: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center bg-[#F7F9FF] px-8 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-2xl bg-white text-[#4361EE] shadow-sm ring-1 ring-[#D5DCFA]"><MessageCircle className="h-7 w-7" /></div>
      <p className="mt-4 text-[15px] font-semibold">Select a conversation</p>
      <p className="mt-1 max-w-xs text-[12px] text-muted-foreground">Pick one from the list, or start a new message to a customer or teammate.</p>
      <button onClick={onCompose} className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#4361EE] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-[#3B54E8]"><PenSquare className="h-4 w-4" /> Compose</button>
    </div>
  );
}

const CHANNEL_PITCH: Record<CustomerChannel, string[]> = {
  sms: ["Send ticket-ready and payment reminders", "Two-way replies in one inbox", "Per-store sender"],
  email: ["Invoices and quotes with replies in one thread", "Formatted email previews", "Per-store sender address"],
  whatsapp: ["Chat with customers on the app they already use", "Share invoices and warranty cards", "Templates for ticket updates"],
  facebook: ["Answer page messages without leaving RepairOX", "Turn enquiries into leads", "Assign to your sales team"],
  live: ["Chat with visitors on your website", "Hand over to a store in one click", "Visitor history in the customer record"],
};

function LockedChannel({ channel }: { channel: CustomerChannel }) {
  const Icon = CHANNEL_ICON[channel];
  const c = CHANNEL_COLOR[channel];
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-[#F7F9FF] p-6">
      <div className="w-full max-w-md rounded-2xl border-2 border-[#B3BFF6] bg-white p-7 text-center shadow-sm">
        <div className="relative mx-auto h-14 w-14">
          <span className={cn("grid h-14 w-14 place-items-center rounded-2xl", c.bg, c.text)}><Icon className="h-7 w-7" /></span>
          <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-[#2B3FA8] text-white ring-2 ring-white"><Lock className="h-3 w-3" /></span>
        </div>
        <h2 className="mt-4 font-display text-lg font-bold">{CHANNEL_LABEL[channel]} is a paid feature</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{FEATURE_LABELS[CHANNEL_FEATURE[channel]]} is not part of your current plan.</p>
        <ul className="mx-auto mt-4 max-w-xs space-y-2 text-left">
          {CHANNEL_PITCH[channel].map((p) => (
            <li key={p} className="flex items-start gap-2 text-[13px]"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />{p}</li>
          ))}
        </ul>
        <Link href="/settings/store/billing" className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-[#4361EE] px-5 text-[13px] font-semibold text-white transition hover:bg-[#3B54E8]">
          <Sparkles className="h-4 w-4" /> View plans
        </Link>
        <p className="mt-3 text-[11px] text-muted-foreground">Team chat stays free on every plan.</p>
      </div>
    </div>
  );
}
