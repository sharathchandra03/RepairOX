"use client";
import * as React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { ScrollHint, useInScrollHint } from "@/components/common/scroll-hint";

interface TabsProps {
  options: { label: React.ReactNode; value: string }[];
  value: string;
  onChange: (v: string) => void;
  className?: string;
  size?: "sm" | "md" | "lg";
  /** Stretch to the full width and share it equally between the options (few options, lots of room). */
  fill?: boolean;
  /** Turn off the built-in overflow arrows (rare: a strip that must never scroll). */
  noScroll?: boolean;
  /** Accent theme. "amber" is used by the Follow-ups workspace (#F59E0C). */
  accent?: "blue" | "amber";
}
export function SegmentedTabs({ options, value, onChange, className, size = "md", accent = "blue", fill = false, noScroll = false }: TabsProps) {
  const amber = accent === "amber";
  const nested = useInScrollHint();
  /* Every strip is overflow-safe by default: when it is wider than its space it
     scrolls inside its own pill frame, with the solid end cap + round arrow from
     ScrollHint. Skipped when the caller already wrapped it in ScrollHint, for
     `fill` strips (few options sharing the width) and with `noScroll`. */
  if (!nested && !fill && !noScroll) {
    // Classes aimed at the options ([&>button]:…) and text size stay on the tab list;
    // layout/width classes go on the frame.
    const parts = (className ?? "").split(/\s+/).filter(Boolean);
    const inner = parts.filter((c) => c.includes("[&>button]") || /^text-/.test(c)).join(" ");
    const outer = parts.filter((c) => !(c.includes("[&>button]") || /^text-/.test(c))).join(" ");
    return (
      <ScrollHint framed className={cn("inline-flex align-middle", amber && "border-[#F59E0C]/70", outer)}>
        <SegmentedTabs options={options} value={value} onChange={onChange} size={size} accent={accent} className={cn("border-0 bg-transparent p-0", inner)} noScroll />
      </ScrollHint>
    );
  }
  // unique per strip: identical option sets on one page must not share the sliding pill
  const uid = React.useId();
  return (
    <div
      role="tablist"
      className={cn(
        "relative items-center rounded-full border bg-muted p-1",
        fill ? "flex w-full" : "inline-flex",
        amber ? "border-[#F59E0C]/70" : "border-[#4361EE]/60",
        size === "sm" ? "text-[11px]" : size === "lg" ? "text-[15px]" : "text-sm",
        className
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "group/tab relative z-10 inline-flex items-center justify-center rounded-full font-semibold transition-colors duration-200 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40",
              size === "sm" ? "px-2.5 py-1" : size === "lg" ? "px-5 py-2.5 font-semibold" : "px-4 py-1.5",
              fill && "min-w-0 flex-1",
              active ? "text-white" : (amber ? "text-foreground hover:text-[#B45309]" : "text-foreground hover:text-[#4361EE]")
            )}
          >
            {!active && (
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute inset-0 scale-75 rounded-full opacity-0 transition-all duration-200 ease-out group-hover/tab:scale-100 group-hover/tab:opacity-100 group-focus-visible/tab:scale-100 group-focus-visible/tab:opacity-100 motion-reduce:transition-none",
                  amber
                    ? "bg-[#F59E0C]/15 ring-1 ring-inset ring-[#F59E0C]/40"
                    : "bg-[#4361EE]/10 ring-1 ring-inset ring-[#4361EE]/35 shadow-[0_4px_14px_-6px_rgba(67,97,238,0.45)]",
                )}
              />
            )}
            {active && (
              <motion.span
                layoutId={`pill-${uid}`}
                className={cn(
                  "absolute inset-0 rounded-full",
                  amber
                    ? "bg-[#F59E0C] shadow-[0_6px_20px_-8px_rgba(245,158,12,0.55)]"
                    : "bg-[#4361EE] shadow-[0_6px_20px_-8px_rgba(67,97,238,0.50)]",
                )}
                transition={{ type: "spring", stiffness: 380, damping: 30 }}
              />
            )}
            <span className="relative flex items-center">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
