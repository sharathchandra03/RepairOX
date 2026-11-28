"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { AnimatedNumber } from "@/components/dashboard/kpi-card";
import { itemHealth, STOCK_HEALTH_LABEL, STOCK_HEALTH_TONE, type InventoryItem, type StockHealth } from "@/lib/inventory-data";

/* ── Compact stat tile — icon + animated value + sublabel ─────────────────
   A denser sibling of KpiCard for dashboards with many metrics. */



/* ── Stock health badge ──────────────────────────────────────────────── */
export function HealthBadge({ health }: { health: StockHealth }) {
  return (
    <Badge tone={STOCK_HEALTH_TONE[health].badge} dot>
      {STOCK_HEALTH_LABEL[health]}
    </Badge>
  );
}


/* ── Filter select — labelled dropdown used across module filter bars ──── */

/* ── Section card — consistent card with header + optional action ──────── */
export function SectionCard({
  title, description, action, icon: Icon, children, className, bodyClassName,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div className={cn("rounded-2xl border border-border bg-card shadow-card", className)}>
      <div className="flex items-start justify-between gap-3 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          {Icon && (
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#EEF1FD] text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60">
              <Icon className="h-4 w-4" />
            </span>
          )}
          <div>
            <h3 className="font-display text-base font-bold tracking-tight">{title}</h3>
            {description && <p className="mt-0.5 text-[12px] text-muted-foreground">{description}</p>}
          </div>
        </div>
        {action}
      </div>
      <div className={cn("px-5 pb-5 sm:px-6 sm:pb-6", bodyClassName)}>{children}</div>
    </div>
  );
}
