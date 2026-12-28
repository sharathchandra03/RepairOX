"use client";
/* RepairOX — topbar "Contact Support" menu.
   External channels (chat, phone, docs, updates, call booking) come from
   NEXT_PUBLIC_SUPPORT_* env vars (see lib/support-config.ts) and are hidden when
   not configured. Report Bug and Share An Idea are in-app and always shown. */
import { useState } from "react";
import {
  Headphones, ChevronDown, MessageCircle, Phone, Bug, Lightbulb, BookOpen, Megaphone, CalendarClock, type LucideIcon,
} from "lucide-react";
import { Dropdown } from "@/components/ui/dropdown";
import { SupportRequestDialog, type SupportKind } from "@/components/layout/support-request-dialog";
import { SUPPORT, isSupportOnline, whatsappLink } from "@/lib/support-config";
import { usePermissions } from "@/lib/permissions-context";
import { cn } from "@/lib/utils";

function Row({ icon: Icon, label, sub, badge, href, onClick }: {
  icon: LucideIcon; label: string; sub?: React.ReactNode; badge?: string; href?: string; onClick?: () => void;
}) {
  const cls = "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-[#EEF1FD]";
  const body = (
    <>
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#4361EE]/80" />
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        {sub && <span className="block text-[11px] font-normal text-muted-foreground">{sub}</span>}
      </span>
      {badge && <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">{badge}</span>}
    </>
  );
  return href ? (
    <a href={href} target={href.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer" onClick={onClick} className={cls}>{body}</a>
  ) : (
    <button type="button" onClick={onClick} className={cls}>{body}</button>
  );
}

export function SupportMenu() {
  const [kind, setKind] = useState<SupportKind | null>(null);
  const { currentUser } = usePermissions();
  const online = isSupportOnline();
  const who = currentUser?.name ? ` (${currentUser.name})` : "";
  const hoursNote = (
    <span className="inline-flex items-center gap-1">
      <span className={cn("h-1.5 w-1.5 rounded-full", online ? "bg-emerald-500" : "bg-zinc-400")} />
      {online ? "Online now" : `Offline · ${SUPPORT.hours.label}`}
    </span>
  );
  const chatHref = SUPPORT.whatsapp
    ? whatsappLink(`Hi RepairOX support, I need help${who}.`)
    : SUPPORT.email ? `mailto:${SUPPORT.email}?subject=${encodeURIComponent("RepairOX support")}` : "";

  return (
    <>
      <Dropdown
        align="right"
        width="w-72"
        trigger={({ open, toggle }) => (
          <button
            onClick={toggle}
            className={cn(
              "hidden md:inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold text-white transition",
              open ? "border-white/70 bg-white/[0.3]" : "border-white/40 bg-white/[0.2] hover:bg-white/[0.28] hover:border-white/60"
            )}
          >
            <Headphones className="h-3.5 w-3.5" />
            Contact Support
            <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
          </button>
        )}
      >
        {(close) => (
          <div className="p-1">
            {chatHref && <Row icon={MessageCircle} label="Live Chat" sub={hoursNote} href={chatHref} onClick={close} />}
            {SUPPORT.phone && <Row icon={Phone} label="Call Us" sub={hoursNote} href={`tel:${SUPPORT.phone.replace(/[^\d+]/g, "")}`} onClick={close} />}
            <Row icon={Bug} label="Report Bug" onClick={() => { setKind("bug"); close(); }} />
            <Row icon={Lightbulb} label="Share An Idea" onClick={() => { setKind("idea"); close(); }} />
            {SUPPORT.knowledgeBaseUrl && <Row icon={BookOpen} label="Knowledge Base" href={SUPPORT.knowledgeBaseUrl} onClick={close} />}
            {SUPPORT.updatesUrl && <Row icon={Megaphone} label="Product Updates" badge="New" href={SUPPORT.updatesUrl} onClick={close} />}
            {SUPPORT.bookCallUrl && (
              <Row icon={CalendarClock} label="Book a call with account manager" badge="New"
                sub={SUPPORT.accountManager || undefined} href={SUPPORT.bookCallUrl} onClick={close} />
            )}
          </div>
        )}
      </Dropdown>
      <SupportRequestDialog kind={kind} onClose={() => setKind(null)} />
    </>
  );
}
