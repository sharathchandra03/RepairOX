"use client";
/* Simple link hub used by Inventory Reports and Inventory Settings: a grid of cards that open the real pages. */
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { InvPageHeader } from "@/components/inventory/inv-ui";
import { usePermissions } from "@/lib/permissions-context";

export type HubCard = {
  href: string;
  title: string;
  text: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: readonly string[];
};

export function InvHub({
  icon, title, subtitle, cards,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle: string;
  cards: HubCard[];
}) {
  const { can } = usePermissions();
  const shown = cards.filter((c) => !c.permission || c.permission.some((k) => can(k as never)));
  return (
    <div className="space-y-5">
      <InvPageHeader icon={icon} title={title} subtitle={subtitle} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((c) => {
          const Icon = c.icon;
          return (
            <Link
              key={c.href}
              href={c.href}
              className="group flex items-start gap-3 rounded-xl border-2 border-zinc-200 bg-card p-4 shadow-card transition hover:border-[#4361EE]/30"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><Icon className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-bold">{c.title}</span>
                <span className="mt-0.5 block text-[12.5px] text-muted-foreground">{c.text}</span>
              </span>
              <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-[#4361EE]" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
