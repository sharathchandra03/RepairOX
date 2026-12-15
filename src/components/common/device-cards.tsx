"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — shared "multiple devices" UI.

   Every flow that lets a user add more than one device (Ticket wizard, Invoice,
   Lead, Walk-In, Field assignment) uses these so the "Add Device" action, the
   device summary cards and the "which device am I editing" cue look identical.

   - AddDeviceButton    dashed brand CTA that appends another device.
   - DeviceNumberChip   gradient numbered badge. Pass `layoutId` and the chip
                        glides from a device's summary card into the editing
                        banner (and back) when the user switches device.
   - DeviceSummaryCard  collapsed "other device" card.
   - EditingBanner      "Editing Device 2 of 3 · Apple iPhone" strip for the
                        device whose form is open.
   - EditingBadge       small pulsing-dot "Editing" pill (inline use).
   - EditingFlash       one-shot ring that flashes around the form when the
                        active device changes. Place inside a `relative` card.

   Hover effects stay INSIDE the controls (shine, glow, icon turn); nothing
   moves or scales the control. All motion honours prefers-reduced-motion.
   ────────────────────────────────────────────────────────────────────────── */
import { motion, useReducedMotion } from "framer-motion";
import { AlertCircle, CheckCircle2, Pencil, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function AddDeviceButton({
  onClick,
  label = "Add Device",
  count,
  size = "md",
  className,
  disabled,
}: {
  onClick: () => void;
  label?: string;
  /** Current number of devices. A count chip shows once there is more than one. */
  count?: number;
  size?: "sm" | "md";
  className?: string;
  disabled?: boolean;
}) {
  const sm = size === "sm";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={count && count > 0 ? `${label} (currently ${count} device${count > 1 ? "s" : ""})` : label}
      className={cn(
        "group relative inline-flex shrink-0 items-center overflow-hidden whitespace-nowrap rounded-xl font-semibold text-[#3351E0]",
        "border-[1.5px] border-dashed border-[#4361EE]/50 bg-gradient-to-br from-[#EEF1FD] via-white to-[#E8ECFD]",
        "shadow-[0_1px_2px_rgba(67,97,238,0.10)] transition-[border-color,box-shadow,background-color] duration-200",
        "hover:border-solid hover:border-[#4361EE] hover:shadow-[0_6px_18px_-6px_rgba(67,97,238,0.45)]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40 disabled:pointer-events-none disabled:opacity-50",
        sm ? "gap-2 py-1 pl-1.5 pr-3 text-[12px]" : "gap-2.5 py-1.5 pl-2 pr-4 text-[13px]",
        className,
      )}
    >
      {/* Shine sweep — stays inside the button */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/80 to-transparent opacity-0 transition-[transform,opacity] duration-700 group-hover:translate-x-[420%] group-hover:opacity-100 motion-reduce:hidden"
      />
      <span
        className={cn(
          "relative grid shrink-0 place-items-center rounded-lg bg-gradient-to-br from-[#4361EE] to-[#6E86FF] text-white shadow-[0_2px_6px_-1px_rgba(67,97,238,0.55)]",
          sm ? "h-5 w-5" : "h-6 w-6",
        )}
      >
        <Plus className={cn("transition-transform duration-300 group-hover:rotate-90 motion-reduce:transition-none", sm ? "h-3 w-3" : "h-3.5 w-3.5")} strokeWidth={3} />
      </span>
      <span className="relative">{label}</span>
      {count != null && count > 1 && (
        <span className="relative grid h-5 min-w-5 place-items-center rounded-full bg-[#4361EE] px-1.5 text-[10px] font-bold text-white">
          {count}
        </span>
      )}
    </button>
  );
}

/** Gradient numbered badge for a device. With `layoutId` it glides between the
 *  summary card and the editing banner so the user SEES which device opened. */
export function DeviceNumberChip({
  index,
  tone = "brand",
  className,
  layoutId,
}: {
  index: number;
  tone?: "brand" | "warn" | "light";
  className?: string;
  layoutId?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.span
      layoutId={reduce ? undefined : layoutId}
      transition={{ type: "spring", stiffness: 360, damping: 30 }}
      className={cn(
        "grid shrink-0 place-items-center rounded-lg text-[11px] font-bold shadow-sm",
        tone === "light"
          ? "bg-white text-[#3351E0]"
          : cn("bg-gradient-to-br text-white", tone === "brand" ? "from-[#4361EE] to-[#6E86FF]" : "from-[#D99A2B] to-[#F0C14B]"),
        className ?? "h-7 w-7",
      )}
    >
      {index + 1}
    </motion.span>
  );
}

/** Small pulsing-dot "Editing" pill. `onDark` for use on the brand banner. */
export function EditingBadge({ className, onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ring-1 ring-inset",
        onDark ? "bg-white/15 text-white ring-white/30" : "bg-[#EEF1FD] text-[#3351E0] ring-[#4361EE]/30",
        className,
      )}
    >
      <span className="relative flex h-2 w-2">
        <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full motion-reduce:animate-none", onDark ? "bg-white/70" : "bg-[#4361EE]/60")} />
        <span className={cn("relative inline-flex h-2 w-2 rounded-full", onDark ? "bg-white" : "bg-[#4361EE]")} />
      </span>
      Editing
    </span>
  );
}

/** Full-width banner naming the device whose form is open. Re-key it by device
 *  id so it re-enters every time the user switches device. */
export function EditingBanner({
  index,
  total,
  title,
  subtitle,
  layoutId,
  className,
}: {
  index: number;
  total: number;
  title: string;
  subtitle?: string;
  layoutId?: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      role="status"
      aria-live="polite"
      className={cn(
        "relative flex items-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-3 py-2 text-white shadow-[0_8px_20px_-10px_rgba(67,97,238,0.7)]",
        className,
      )}
    >
      <DeviceNumberChip index={index} tone="light" layoutId={layoutId} className="h-8 w-8 text-[13px]" />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/75">
          Editing device {index + 1} of {total}
        </p>
        <p className="truncate text-[14px] font-bold">
          {title}
          {subtitle && <span className="ml-2 text-[12px] font-medium text-white/75">{subtitle}</span>}
        </p>
      </div>
      <EditingBadge onDark />
    </motion.div>
  );
}

/** One-shot ring that flashes around the form when the active device changes.
 *  Render it inside a `relative` container with `key={activeDeviceId}`. */
export function EditingFlash({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <motion.span
      aria-hidden="true"
      initial={{ opacity: 1 }}
      animate={{ opacity: 0 }}
      transition={{ duration: 1.3, ease: "easeOut" }}
      className={cn(
        "pointer-events-none absolute inset-0 z-10 rounded-[inherit] ring-2 ring-inset ring-[#4361EE] shadow-[inset_0_0_28px_rgba(67,97,238,0.22)]",
        className,
      )}
    />
  );
}

/** Collapsed summary of a device that is not the one being edited. */
export function DeviceSummaryCard({
  index,
  title,
  category,
  identifier,
  issue,
  complete,
  onEdit,
  onRemove,
  chipLayoutId,
}: {
  index: number;
  title: string;
  category?: string;
  /** e.g. "IMEI …1234" */
  identifier?: string;
  issue?: string;
  /** Brand and model both captured. */
  complete: boolean;
  onEdit: () => void;
  onRemove?: () => void;
  chipLayoutId?: string;
}) {
  return (
    <motion.div
      role="listitem"
      layout="position"
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={cn(
        "group relative flex items-center gap-3 overflow-hidden rounded-2xl border border-[#D5DCF5] py-2.5 pl-5 pr-3",
        "bg-gradient-to-r from-white via-white to-[#F3F6FF] shadow-[0_1px_3px_rgba(20,30,80,0.06)]",
        "transition-[border-color,box-shadow] duration-200 hover:border-[#4361EE]/50 hover:shadow-[0_6px_18px_-10px_rgba(67,97,238,0.5)]",
      )}
    >
      <span className={cn("absolute inset-y-0 left-0 w-1 bg-gradient-to-b", complete ? "from-[#4361EE] to-[#6E86FF]" : "from-[#D99A2B] to-[#F0C14B]")} />
      <DeviceNumberChip index={index} tone={complete ? "brand" : "warn"} layoutId={chipLayoutId} className="h-8 w-8 text-[13px]" />
      <button
        type="button"
        onClick={onEdit}
        className="min-w-0 flex-1 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40"
        aria-label={`Switch to device ${index + 1}: ${title}`}
      >
        <span className="block truncate text-[14px] font-bold leading-tight text-foreground">{title}</span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          {category && <span className="rounded-md bg-[#EEF1FD] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#4361EE]">{category}</span>}
          {identifier && <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-muted-foreground">{identifier}</span>}
          {issue && <span className="max-w-[260px] truncate text-[11px] text-muted-foreground">{issue}</span>}
          {!category && !identifier && !issue && <span className="text-[11px] text-muted-foreground">Tap to fill in this device</span>}
        </span>
      </button>

      {/* Right cluster: status · Edit · Remove — fixed order so every card lines up */}
      <span
        title={complete ? "Brand and model are filled in" : "Brand and model are still needed"}
        className={cn(
          "hidden shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-semibold ring-1 ring-inset sm:inline-flex",
          complete ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-amber-50 text-amber-700 ring-amber-200",
        )}
      >
        {complete ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
        {complete ? "Ready" : "Incomplete"}
      </span>
      <button
        type="button"
        onClick={onEdit}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#4361EE]/30 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#4361EE] transition-colors hover:bg-[#EEF1FD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40"
        aria-label={`Edit device ${index + 1}`}
      >
        <Pencil className="h-3 w-3" /> Edit
      </button>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-rose-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          aria-label={`Remove device ${index + 1}: ${title}`}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </motion.div>
  );
}
