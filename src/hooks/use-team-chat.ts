"use client";
/* RepairOX — useTeamChat(): internal staff chat (department channels + direct).
   Supabase mode: reads chat_messages / chat_reads (RLS limits both to the caller),
   sends via chat_send(), marks read via chat_mark_read(), realtime on new rows.
   Local/demo mode: a per-browser thread in localStorage (no other users to talk to). */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { demoKey } from "@/lib/demo-mode";
import { toast } from "@/components/ui/toaster";
import { notify } from "@/lib/notifications";
import {
  type ChatMessage, type ChatKind, type ChatPriority, type TeamKey, TEAM_LABEL, buildThreads, rowToChatMessage, threadKeyOf,
} from "@/lib/team-chat";

const LS_MSG = "repairox-team-chat";
const LS_READ = "repairox-team-chat-reads";
const FETCH_LIMIT = 500;

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(16).slice(2)}`);
function readLS<T>(key: string, fb: T): T {
  if (typeof window === "undefined") return fb;
  try { const raw = localStorage.getItem(demoKey(key)); return raw ? (JSON.parse(raw) as T) : fb; } catch { return fb; }
}
function writeLS(key: string, v: unknown) {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(demoKey(key), JSON.stringify(v)); } catch { /* quota */ }
}

export function useTeamChat() {
  const { currentUser } = usePermissions();
  const meId = currentUser?.id ?? "";
  const meName = currentUser?.name ?? "You";
  const useDb = isSupabaseConfigured && !!supabase;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [lastRead, setLastRead] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const lastReadRef = useRef(lastRead);
  lastReadRef.current = lastRead;
  // Thread the user is looking at right now (no bell alert for it).
  const activeThreadRef = useRef<string | null>(null);
  const setActiveThread = useCallback((key: string | null) => { activeThreadRef.current = key; }, []);

  const refresh = useCallback(async () => {
    if (!meId) { setLoading(false); return; }
    if (!useDb) {
      const all = readLS<ChatMessage[]>(LS_MSG, []);
      setMessages(all);
      setLastRead(readLS<Record<string, string>>(`${LS_READ}:${meId}`, {}));
      setLoading(false);
      return;
    }
    const db = supabase!;
    const [msgs, reads] = await Promise.all([
      db.from("chat_messages").select("*").order("created_at", { ascending: false }).limit(FETCH_LIMIT),
      db.from("chat_reads").select("thread_key,last_read_at").eq("staff_id", meId),
    ]);
    if (!msgs.error) setMessages(((msgs.data as any[]) ?? []).map(rowToChatMessage).reverse());
    if (!reads.error) {
      const map: Record<string, string> = {};
      for (const r of (reads.data as any[]) ?? []) map[r.thread_key] = r.last_read_at;
      setLastRead(map);
    }
    setLoading(false);
  }, [meId, useDb]);

  useEffect(() => { setLoading(true); void refresh(); }, [refresh]);

  // Realtime: RLS filters the stream, so a new row is already one we may read.
  useEffect(() => {
    if (!useDb || !meId) return;
    const db = supabase!;
    const ch = db.channel(`team-chat-${meId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, (p) => {
        const m = rowToChatMessage(p.new);
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        // Bell alert: every direct message, and team messages marked important / urgent.
        if (m.senderId === meId) return;
        if (m.kind === "team" && m.priority === "normal") return;
        const key = threadKeyOf(m, meId);
        if (activeThreadRef.current === key && document.visibilityState === "visible") return;
        const flag = m.priority === "urgent" ? "Urgent · " : m.priority === "important" ? "Important · " : "";
        notify({
          kind: "chat_message",
          title: m.kind === "team" ? `${flag}${TEAM_LABEL[m.teamKey!]}: ${m.senderName}` : `${flag}${m.senderName}`,
          body: m.body.slice(0, 140),
          href: `chat:${key}`,
          recipientId: meId,
          dedupeKey: `chat:${m.id}`,
        });
      })
      .subscribe();
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); void db.removeChannel(ch); };
  }, [useDb, meId, refresh]);

  // Local mode: pick up other tabs.
  useEffect(() => {
    if (useDb) return;
    const onStorage = (e: StorageEvent) => { if (e.key && e.key.includes(LS_MSG)) void refresh(); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [useDb, refresh]);

  const threads = useMemo(() => buildThreads(messages, meId, lastRead), [messages, meId, lastRead]);
  const unreadTotal = useMemo(() => threads.reduce((n, t) => n + t.unread, 0), [threads]);
  const unreadByKey = useMemo(() => Object.fromEntries(threads.map((t) => [t.key, t.unread])) as Record<string, number>, [threads]);

  const send = useCallback(async (kind: ChatKind, target: string, body: string, priority: ChatPriority = "normal"): Promise<boolean> => {
    const text = body.trim();
    if (!meId || !text) return false;
    setSending(true);
    try {
      if (useDb) {
        const { data, error } = await supabase!.rpc("chat_send", { p_kind: kind, p_target: target, p_body: text, p_priority: priority });
        if (error) {
          toast.error("Message not sent", { description: "Please try again." });
          return false;
        }
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          const m = rowToChatMessage(row);
          setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
          setLastRead((prev) => ({ ...prev, [threadKeyOf(m, meId)]: m.createdAt }));
        }
        return true;
      }
      const m: ChatMessage = {
        id: uid(), kind, teamKey: kind === "team" ? (target as TeamKey) : null,
        senderId: meId, senderName: meName,
        recipientId: kind === "direct" ? target : null,
        body: text, priority, createdAt: new Date().toISOString(),
      };
      const next = [...readLS<ChatMessage[]>(LS_MSG, []), m];
      writeLS(LS_MSG, next);
      setMessages(next);
      return true;
    } finally {
      setSending(false);
    }
  }, [meId, meName, useDb]);

  const markRead = useCallback((threadKey: string) => {
    if (!meId) return;
    const latest = messages.filter((m) => threadKeyOf(m, meId) === threadKey).reduce((a, m) => (m.createdAt > a ? m.createdAt : a), "");
    if (!latest || (lastReadRef.current[threadKey] && lastReadRef.current[threadKey] >= latest)) return;
    setLastRead((prev) => {
      const next = { ...prev, [threadKey]: latest };
      if (!useDb) writeLS(`${LS_READ}:${meId}`, next);
      return next;
    });
    if (useDb) void supabase!.rpc("chat_mark_read", { p_thread: threadKey });
  }, [meId, messages, useDb]);

  return { meId, messages, threads, unreadTotal, unreadByKey, loading, sending, send, markRead, refresh, setActiveThread };
}

export type TeamChatApi = ReturnType<typeof useTeamChat>;
