"use client";
/* RepairOX — useConversations(): customer conversations for the /chat page.
   Phase 1 stores conversations in this browser only (localStorage, per demo
   scope). There is no delivery provider or shared database table yet, so a
   reply is SAVED to the thread but not sent to the customer; the UI says so.
   Demo mode starts with a few sample conversations. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "@/components/ui/toaster";
import { demoKey } from "@/lib/demo-mode";
import { usePermissions } from "@/lib/permissions-context";
import type { Attachment, ConvMessage, ConvStatus, CustomerChannel, CustomerConversation } from "@/lib/conversations";
import { convUpdatedAt } from "@/lib/conversations";

const LS_KEY = "repairox-customer-conversations";
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `v-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

function seed(): CustomerConversation[] {
  const mk = (
    channel: CustomerChannel, name: string, handle: string, status: CustomerConversation["status"],
    msgs: [("in" | "out"), string, number, string?][], read: boolean,
  ): CustomerConversation => {
    const messages: ConvMessage[] = msgs.map(([direction, body, min, subject]) => ({
      id: uid(), direction, body, subject, at: ago(min), agentName: direction === "out" ? "Support" : undefined,
    }));
    return { id: uid(), channel, customerId: null, name, handle, branchId: null, status, createdAt: messages[0].at, lastReadAt: read ? ago(0) : ago(100000), messages };
  };
  return [
    mk("whatsapp", "Rahul Verma", "+91 98765 43210", "open", [["in", "Hi, my iPhone 13 screen was replaced yesterday. Is the warranty card on WhatsApp?", 12], ["in", "Also can you share the invoice again?", 11]], false),
    mk("sms", "Anita Desai", "+91 99887 76655", "open", [["out", "Your device is ready for pickup. Store closes at 8 PM.", 95], ["in", "Thanks, I will come by 6.", 70]], false),
    mk("email", "Damodar Khosla", "damodar@example.com", "open", [["out", "Your invoice is attached. Thank you for choosing us.", 300, "Payment Invoice #INV-32831"], ["in", "Received, thanks. Can I get a GST copy?", 240, "Re: Payment Invoice #INV-32831"]], true),
    mk("facebook", "Meera Iyer", "Meera Iyer", "open", [["in", "Do you repair MacBook keyboards? What is the price?", 1500]], true),
    mk("live", "Website visitor", "Visitor #2841", "closed", [["in", "Is there a pickup service for laptops?", 2900], ["out", "Yes, we offer free pickup within 10 km. Want me to book one?", 2890], ["in", "Not now, thanks.", 2880]], true),
  ];
}

export function useConversations() {
  const { currentUser, isDemoMode } = usePermissions();
  const agentName = currentUser?.name ?? "Agent";
  const [items, setItems] = useState<CustomerConversation[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(demoKey(LS_KEY));
      if (raw) setItems(JSON.parse(raw) as CustomerConversation[]);
      else if (isDemoMode) setItems(seed());
    } catch { /* corrupt storage: start empty */ }
    setLoaded(true);
  }, [isDemoMode]);

  const persist = useCallback((next: CustomerConversation[]) => {
    try { localStorage.setItem(demoKey(LS_KEY), JSON.stringify(next)); } catch { toast.error("Browser storage is full", { description: "Remove large attachments or old conversations." }); }
  }, []);
  const update = useCallback((fn: (prev: CustomerConversation[]) => CustomerConversation[]) => {
    setItems((prev) => { const next = fn(prev); persist(next); return next; });
  }, [persist]);

  // Another tab changed the list.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !e.key.includes(LS_KEY) || !e.newValue) return;
      try { setItems(JSON.parse(e.newValue) as CustomerConversation[]); } catch { /* ignore */ }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const conversations = useMemo(() => [...items].sort((a, b) => (convUpdatedAt(a) < convUpdatedAt(b) ? 1 : -1)), [items]);

  /** Start a conversation with a first outbound message. Returns its id. */
  const start = useCallback((input: {
    channel: CustomerChannel; customerId: string | null; name: string; handle: string; branchId: string | null; body: string; subject?: string; attachments?: Attachment[];
  }): string => {
    const now = new Date().toISOString();
    const id = uid();
    const conv: CustomerConversation = {
      id, channel: input.channel, customerId: input.customerId, name: input.name, handle: input.handle, branchId: input.branchId,
      status: "open", createdAt: now, lastReadAt: now,
      assigneeId: currentUser?.id ?? null, assigneeName: currentUser?.name ?? null,
      messages: [{ id: uid(), direction: "out", body: input.body.trim(), subject: input.subject?.trim() || undefined, attachments: input.attachments?.length ? input.attachments : undefined, at: now, agentName }],
    };
    update((prev) => [conv, ...prev]);
    return id;
  }, [agentName, currentUser?.id, currentUser?.name, update]);

  const reply = useCallback((id: string, body: string, subject?: string, attachments?: Attachment[], kind: "message" | "note" = "message") => {
    const text = body.trim();
    if (!text && !attachments?.length) return;
    const now = new Date().toISOString();
    update((prev) => prev.map((c) => c.id === id
      ? { ...c, status: (kind === "note" ? c.status : "open") as ConvStatus, lastReadAt: now, messages: [...c.messages, { id: uid(), direction: "out", kind, body: text, subject: subject?.trim() || undefined, attachments: attachments?.length ? attachments : undefined, at: now, agentName }] }
      : c));
  }, [agentName, update]);

  const setStatus = useCallback((id: string, status: ConvStatus) => {
    update((prev) => prev.map((c) => (c.id === id ? { ...c, status } : c)));
  }, [update]);

  const markRead = useCallback((id: string) => {
    setItems((prev) => {
      const c = prev.find((x) => x.id === id);
      const latest = c?.messages[c.messages.length - 1]?.at;
      if (!c || !latest || c.lastReadAt >= latest) return prev;
      const next = prev.map((x) => (x.id === id ? { ...x, lastReadAt: latest } : x));
      persist(next);
      return next;
    });
  }, [persist]);

  const assign = useCallback((id: string, staffId: string | null, staffName: string | null) => {
    update((prev) => prev.map((c) => (c.id === id ? { ...c, assigneeId: staffId, assigneeName: staffName } : c)));
  }, [update]);

  /** Mark unread again: every inbound message counts as unread. */
  const markUnread = useCallback((id: string) => {
    update((prev) => prev.map((c) => {
      if (c.id !== id) return c;
      const inbound = c.messages.filter((m) => m.direction === "in" && m.kind !== "note");
      const lastIn = inbound[inbound.length - 1];
      if (!lastIn) return c;
      return { ...c, lastReadAt: new Date(new Date(lastIn.at).getTime() - 1).toISOString() };
    }));
  }, [update]);

  /** Demo / local testing only: act as the customer answering. */
  const simulateInbound = useCallback((id: string, body: string) => {
    const now = new Date().toISOString();
    update((prev) => prev.map((c) => (c.id === id
      ? { ...c, status: "open" as ConvStatus, messages: [...c.messages, { id: uid(), direction: "in" as const, body, at: now }] }
      : c)));
  }, [update]);

  return { conversations, loaded, start, reply, setStatus, markRead, assign, markUnread, simulateInbound };
}
export type ConversationsApi = ReturnType<typeof useConversations>;
