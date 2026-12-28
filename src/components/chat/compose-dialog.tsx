"use client";
/* RepairOX — /chat "Compose": start a customer conversation (pick channel, customer,
   message) or open a team / colleague chat. */
import { useMemo, useState } from "react";
import { PenSquare, Search, Lock, Users, UserRound, Send, X } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { RSelect } from "@/components/ui/rselect";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { AttachButton, PendingFiles, EmojiButton } from "./chat-parts";
import { useStore } from "@/lib/store";
import {
  CUSTOMER_CHANNELS, CHANNEL_LABEL, CHANNEL_HANDLE_LABEL, type CustomerChannel, type Attachment,
} from "@/lib/conversations";
import { TEAM_KEYS, TEAM_LABEL, TEAM_DESC } from "@/lib/team-chat";
import { CHANNEL_ICON, CHANNEL_COLOR, TEAM_ICON, TEAM_ACCENT } from "./chat-style";
import type { Person, TeamTarget } from "./team-thread";
import type { StoreBranch } from "@/lib/store-context";

type Mode = "customer" | "team";

export function ComposeDialog({
  open, onClose, isLocked, onLockedPick, stores, defaultStoreId, people, onStartCustomer, onOpenTeam, initialChannel,
}: {
  open: boolean;
  onClose: () => void;
  isLocked: (c: CustomerChannel) => boolean;
  onLockedPick: (c: CustomerChannel) => void;
  stores: StoreBranch[];
  defaultStoreId: string | null;
  people: Person[];
  onStartCustomer: (input: { channel: CustomerChannel; customerId: string | null; name: string; handle: string; branchId: string | null; body: string; subject?: string; attachments?: Attachment[] }) => void;
  onOpenTeam: (t: TeamTarget) => void;
  initialChannel?: CustomerChannel;
}) {
  const { customers } = useStore();
  const [mode, setMode] = useState<Mode>("customer");
  const firstOpen = CUSTOMER_CHANNELS.find((c) => !isLocked(c)) ?? "sms";
  const [channel, setChannel] = useState<CustomerChannel>(initialChannel && !isLocked(initialChannel) ? initialChannel : firstOpen);
  const [q, setQ] = useState("");
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [branchId, setBranchId] = useState<string>(defaultStoreId ?? "");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [tried, setTried] = useState(false);
  const [files, setFiles] = useState<Attachment[]>([]);

  const matches = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return [];
    return customers.filter((c) => c.fullName.toLowerCase().includes(n) || (c.mobile ?? "").includes(n) || (c.email ?? "").toLowerCase().includes(n)).slice(0, 6);
  }, [customers, q]);

  const handleFor = (ch: CustomerChannel, c: { mobile?: string; email?: string; fullName: string }) =>
    ch === "email" ? c.email ?? "" : ch === "sms" || ch === "whatsapp" ? c.mobile ?? "" : c.fullName;

  function pickCustomer(c: (typeof customers)[number]) {
    setCustomerId(c.id); setName(c.fullName); setHandle(handleFor(channel, c)); setQ("");
  }
  function changeChannel(ch: CustomerChannel) {
    if (isLocked(ch)) { onLockedPick(ch); return; }
    setChannel(ch);
    const c = customers.find((x) => x.id === customerId);
    if (c) setHandle(handleFor(ch, c));
  }

  const isEmail = channel === "email";
  const errors = {
    name: !name.trim(),
    handle: !handle.trim(),
    subject: isEmail && !subject.trim(),
    body: !body.trim(),
  };
  const invalid = Object.values(errors).some(Boolean);

  function reset() { setQ(""); setCustomerId(null); setName(""); setHandle(""); setSubject(""); setBody(""); setTried(false); setFiles([]); }
  function close() { reset(); onClose(); }
  function submit() {
    setTried(true);
    if (invalid) return;
    onStartCustomer({ channel, customerId, name: name.trim(), handle: handle.trim(), branchId: branchId || null, body, subject: isEmail ? subject : undefined, attachments: files });
    reset();
  }
  const field = (bad: boolean, filled: boolean) =>
    cn("h-10 w-full rounded-xl border bg-white px-3 text-[13px] outline-none transition placeholder:text-muted-foreground/60",
      tried && bad ? "border-red-400" : filled ? "border-emerald-400 shadow-[0_0_0_3px_rgba(16,185,129,0.10)]" : "border-border/80 focus:border-[#4361EE]/60");
  const label = "mb-1 block text-[11px] font-bold uppercase tracking-wide text-[#3347B8]";

  return (
    <RoxCenteredForm
      open={open}
      onClose={close}
      title="Compose"
      subtitle={mode === "customer" ? "Start a conversation with a customer" : "Message a team or a colleague"}
      icon={PenSquare}
      width="max-w-xl"
      footer={mode === "customer" ? (
        <div className="flex items-center justify-end gap-2">
          <button onClick={close} className="h-10 rounded-xl border border-border/80 bg-white px-4 text-[13px] font-semibold transition hover:bg-[#F7F9FF]">Cancel</button>
          <button onClick={submit} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#4361EE] px-5 text-[13px] font-semibold text-white transition hover:bg-[#3B54E8] active:scale-95">
            <Send className="h-4 w-4" /> Send message
          </button>
        </div>
      ) : undefined}
    >
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1">
        {([["customer", "Customer", UserRound], ["team", "Team", Users]] as const).map(([id, text, Icon]) => (
          <button key={id} onClick={() => setMode(id)} className={cn("flex items-center justify-center gap-1.5 rounded-lg py-2 text-[13px] font-semibold transition", mode === id ? "bg-white text-[#3347B8] shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            <Icon className="h-4 w-4" />{text}
          </button>
        ))}
      </div>

      {mode === "customer" ? (
        <div className="space-y-4">
          <div>
            <span className={label}>Channel</span>
            <div className="flex flex-wrap gap-2">
              {CUSTOMER_CHANNELS.map((ch) => {
                const Icon = CHANNEL_ICON[ch];
                const locked = isLocked(ch);
                const on = channel === ch && !locked;
                return (
                  <button key={ch} onClick={() => changeChannel(ch)} aria-pressed={on}
                    className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition active:scale-95",
                      on ? "border-[#4361EE] bg-[#4361EE] text-white" : "border-border/80 bg-white hover:bg-[#F7F9FF]", locked && "text-muted-foreground")}>
                    <Icon className={cn("h-3.5 w-3.5", !on && CHANNEL_COLOR[ch].text)} />{CHANNEL_LABEL[ch]}{locked && <Lock className="h-3 w-3" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className={label}>Customer</span>
            {customerId || (name && !q) ? (
              <div className="flex items-center gap-3 rounded-xl border border-emerald-400 bg-white px-3 py-2 shadow-[0_0_0_3px_rgba(16,185,129,0.10)]">
                <Avatar name={name} size={30} />
                <p className="min-w-0 flex-1 truncate text-[13px] font-semibold">{name}</p>
                <button onClick={() => { setCustomerId(null); setName(""); setHandle(""); }} aria-label="Change customer" className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
              </div>
            ) : (
              <div className="relative">
                <div className={cn("flex items-center gap-2 rounded-xl border bg-white px-3", tried && errors.name ? "border-red-400" : "border-border/80 focus-within:border-[#4361EE]/60")}>
                  <Search className="h-4 w-4 text-muted-foreground" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customer by name, phone or email" className="rox-chat-input h-10 min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60" />
                </div>
                {q.trim() && (
                  <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-10 overflow-hidden rounded-xl border border-border/70 bg-white shadow-lg">
                    {matches.map((c) => (
                      <button key={c.id} onClick={() => pickCustomer(c)} className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-[#F7F9FF]">
                        <Avatar name={c.fullName} size={28} />
                        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{c.fullName}</span><span className="block truncate text-[11px] text-muted-foreground">{c.mobile}{c.email ? ` · ${c.email}` : ""}</span></span>
                      </button>
                    ))}
                    <button onClick={() => { setName(q.trim()); setQ(""); }} className="flex w-full items-center gap-2 border-t border-border/50 px-3 py-2 text-left text-[12px] font-semibold text-[#3347B8] transition hover:bg-[#F7F9FF]">
                      Use &quot;{q.trim()}&quot; as a new contact
                    </button>
                  </div>
                )}
              </div>
            )}
            {tried && errors.name && <p className="mt-1 text-[11px] font-medium text-red-600">Choose a customer.</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className={label}>{CHANNEL_HANDLE_LABEL[channel]}</span>
              <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder={CHANNEL_HANDLE_LABEL[channel]} className={field(errors.handle, !!handle.trim())} />
              {tried && errors.handle && <p className="mt-1 text-[11px] font-medium text-red-600">Required.</p>}
            </div>
            <div>
              <span className={label}>Store</span>
              <RSelect
                value={branchId || "all"}
                onChange={(v) => setBranchId(v === "all" ? "" : v)}
                options={[{ label: "All stores", value: "all" }, ...stores.map((s) => ({ label: s.name, value: s.id }))]}
                searchable
                searchPlaceholder="Search stores…"
                className="!h-10"
              />
            </div>
          </div>

          {isEmail && (
            <div>
              <span className={label}>Subject</span>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject" className={field(errors.subject, !!subject.trim())} />
              {tried && errors.subject && <p className="mt-1 text-[11px] font-medium text-red-600">Add a subject.</p>}
            </div>
          )}

          <div>
            <span className={label}>Message</span>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={4000} placeholder={`Write your ${CHANNEL_LABEL[channel]} message…`}
              className={cn(field(errors.body, !!body.trim()), "h-auto resize-none py-2.5 leading-relaxed")} />
            <PendingFiles files={files} onChange={setFiles} />
            <div className="mt-2 flex items-center gap-2"><AttachButton files={files} onChange={setFiles} /><EmojiButton onPick={(e) => setBody((b) => b + e)} /></div>
            {tried && errors.body && <p className="mt-1 text-[11px] font-medium text-red-600">Write a message.</p>}
          </div>
        </div>
      ) : (
        <TeamPicker people={people} onPick={(t) => { onOpenTeam(t); close(); }} />
      )}
    </RoxCenteredForm>
  );
}

function TeamPicker({ people, onPick }: { people: Person[]; onPick: (t: TeamTarget) => void }) {
  const [q, setQ] = useState("");
  const n = q.trim().toLowerCase();
  const list = n ? people.filter((p) => p.name.toLowerCase().includes(n) || p.roleLabel.toLowerCase().includes(n)) : people;
  return (
    <div className="space-y-4">
      <div>
        <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-[#3347B8]">Team channels</span>
        <div className="grid grid-cols-2 gap-2">
          {TEAM_KEYS.map((k) => {
            const Icon = TEAM_ICON[k];
            return (
              <button key={k} onClick={() => onPick({ kind: "team", team: k })} className="flex items-center gap-3 rounded-xl border border-border/70 bg-white p-2.5 text-left transition hover:-translate-y-px hover:border-[#4361EE]/40 hover:shadow-md">
                <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-[10px]", TEAM_ACCENT[k].tile)}><Icon className="h-5 w-5" /></span>
                <span className="min-w-0"><span className="block text-[13px] font-semibold">{TEAM_LABEL[k]}</span><span className="block truncate text-[11px] text-muted-foreground">{TEAM_DESC[k]}</span></span>
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-[#3347B8]">Colleagues</span>
        <div className="flex items-center gap-2 rounded-xl border border-border/80 bg-white px-3 focus-within:border-[#4361EE]/60">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or role" className="rox-chat-input h-10 min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60" />
        </div>
        <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-border/60 bg-white">
          {list.length === 0 && <p className="px-4 py-6 text-center text-[12px] text-muted-foreground">{people.length === 0 ? "No other active colleagues yet." : "Nobody matches that search."}</p>}
          {list.map((p) => (
            <button key={p.id} onClick={() => onPick({ kind: "direct", personId: p.id })} className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-[#F7F9FF]">
              <Avatar name={p.name} src={p.avatarUrl} size={30} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{p.name}</span><span className="block truncate text-[11px] text-muted-foreground">{p.roleLabel}{p.branch ? ` · ${p.branch}` : ""}</span></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
