"use client";

import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, X, Check, Sparkles } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";

const STEP_LABELS = [
  "Process",
  "Customer",
  "Category",
  "Device & Job",
  "Parts & Quote",
  "QC Form",
  "Photos & Confirm",
];
const TOTAL_STEPS = STEP_LABELS.length;

export function WizardShell({
  step,
  title,
  subtitle,
  children,
  onBack,
  onClose,
  onStepClick,
  closeHref,
  isEdit,
  footer,
}: {
  step: number; // 1-based
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  onBack?: () => void;
  onClose?: () => void;
  /** Jump directly to a step (1-based). When provided, the step indicator becomes clickable. */
  onStepClick?: (step: number) => void;
  closeHref?: string;
  isEdit?: boolean;
  footer?: React.ReactNode;
}) {
  const pct = Math.round(((step - 1) / TOTAL_STEPS) * 100);

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#E6EBFA] dark:bg-[hsl(226,22%,8%)]">

      {/* Top bar */}
      <div className="relative mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:px-6">
        <motion.button
          onClick={onBack}
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          className="grid h-10 w-10 place-items-center rounded-2xl border border-black bg-[linear-gradient(180deg,#4361EE_0%,#3B54E8_100%)] text-white shadow-[0_8px_24px_-10px_rgba(67,97,238,0.55)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40"
          aria-label="Back"
        >
          <ArrowLeft className="rox-back-arrow h-4 w-4" />
        </motion.button>

        {/* Step pill + progress */}
        <div className="relative flex flex-1 items-center justify-center">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="relative flex items-center gap-3 overflow-hidden rounded-full bg-[#4361EE] px-4 py-1.5 shadow-lg shadow-[#4361EE]/25"
          >
            {/* Soft sheen sweeps across the pill on each step change, then fades */}
            <motion.span
              key={`sheen-${step}`}
              aria-hidden="true"
              initial={{ x: "-150%", opacity: 0 }}
              animate={{ x: "150%", opacity: [0, 1, 1, 0] }}
              transition={{ duration: 0.9, ease: "easeInOut", times: [0, 0.15, 0.85, 1] }}
              className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent"
            />
            <motion.span
              animate={{ scale: [1, 1.15, 1], rotate: [0, 8, -8, 0] }}
              transition={{ duration: 2.4, ease: "easeInOut", repeat: Infinity }}
            >
              <Sparkles className="h-3.5 w-3.5 text-white/80" />
            </motion.span>
            <span className="text-xs uppercase tracking-wider text-white/70">Step</span>
            <span className="font-display tnum flex items-center text-base font-bold leading-none text-white">
              {/* Rolling step number: old slides up/out, new slides up/in */}
              <span className="relative inline-flex h-[1.1em] w-[1.6em] items-center justify-center overflow-hidden">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={step}
                    initial={{ y: "100%", opacity: 0 }}
                    animate={{ y: "0%", opacity: 1 }}
                    exit={{ y: "-100%", opacity: 0 }}
                    transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute inset-0 flex items-center justify-center leading-none"
                  >
                    {String(step).padStart(2, "0")}
                  </motion.span>
                </AnimatePresence>
              </span>
              <span className="mx-1 text-white/50">/</span>
              <span className="text-white/90 leading-none">{TOTAL_STEPS}</span>
            </span>
          </motion.div>
        </div>

        {onClose ? (
          <button
            onClick={onClose}
            className="grid h-10 w-10 place-items-center rounded-2xl border border-black bg-[linear-gradient(180deg,#4361EE_0%,#3B54E8_100%)] text-white shadow-[0_8px_24px_-10px_rgba(67,97,238,0.55)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <Link
            href={closeHref || "/tickets"}
            className="grid h-10 w-10 place-items-center rounded-2xl border border-black bg-[linear-gradient(180deg,#4361EE_0%,#3B54E8_100%)] text-white shadow-[0_8px_24px_-10px_rgba(67,97,238,0.55)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </Link>
        )}
      </div>

      {/* Step indicator strip */}
      <div className="relative mx-auto flex max-w-6xl items-center gap-2 px-4 sm:px-6 mb-2">
        <Progress value={pct} className="hidden sm:block" />
        {/* Mobile progress bar */}
        <div className="block w-full sm:hidden">
          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <motion.div
              className="h-full rounded-full brand-gradient"
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.4, ease: "easeOut" }}
            />
          </div>
        </div>
      </div>

      {/* Stepper labels (desktop) */}
      <div className="relative mx-auto hidden max-w-6xl px-6 md:block">
        <ol className="grid grid-cols-7 gap-1.5 text-[10px]">
            {STEP_LABELS.map((label, i) => {
              const idx = i + 1;
              const done = idx < step;
              const active = idx === step;
              const clickable = !!onStepClick;
              return (
                <li key={label} className="flex flex-col items-center gap-1">
                  <motion.button
                    type="button"
                    onClick={clickable ? () => onStepClick!(idx) : undefined}
                    disabled={!clickable}
                    initial={false}
                    animate={active ? { scale: [1, 1.15, 1] } : {}}
                    whileHover={clickable ? { scale: 1.12 } : undefined}
                    whileTap={clickable ? { scale: 0.94 } : undefined}
                    transition={{ duration: 0.3 }}
                    aria-label={`Go to step ${idx}: ${label}`}
                    aria-current={active ? "step" : undefined}
                    className={cn(
                      "grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold transition ring-1 ring-black/40",
                      done ? "bg-emerald-500 text-white"
                        : active ? "brand-gradient text-white shadow-glow"
                        : "bg-white text-zinc-800",
                      clickable ? "cursor-pointer" : "cursor-default"
                    )}
                  >
                    {done ? <Check className="h-3 w-3" /> : idx}
                  </motion.button>
                  {clickable ? (
                    <button
                      type="button"
                      onClick={() => onStepClick!(idx)}
                      className={cn("truncate text-center font-medium transition hover:text-foreground", active ? "text-foreground" : "text-zinc-700")}
                    >
                      {label}
                    </button>
                  ) : (
                    <span className={cn("truncate text-center font-medium", active ? "text-foreground" : "text-zinc-700")}>
                      {label}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

      {/* Title. The one-screen QC step (6) pulls its title up tighter so the
          whole inspection block sits higher and fits the viewport better. */}
      <div className={cn(
        "relative mx-auto max-w-6xl px-4 text-center sm:px-6",
        (step === 6 || step === 4) ? "mt-2 sm:mt-3" : "mt-6 sm:mt-8"
      )}>
        <motion.h1
          key={title}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="font-display text-xl font-extrabold tracking-tight sm:text-2xl md:text-3xl brand-gradient-text"
        >
          {title}
        </motion.h1>
        {subtitle && step !== 4 && (
          <motion.p
            key={subtitle}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.1 }}
            className="mt-1.5 text-sm text-muted-foreground"
          >
            {subtitle}
          </motion.p>
        )}
      </div>

      {/* Step content. The QC step (6) is a purpose-built ONE-SCREEN layout
          that fits without scrolling; it manages its own bottom spacing, so we
          drop the large default bottom padding there (in edit mode that padding
          + the fixed footer would otherwise push the checklist off-screen). */}
      <div className={cn(
        "relative mx-auto max-w-6xl px-4 sm:px-6",
        (step === 6 || step === 4) ? "mt-3" : "mt-6",
        step === 6 ? "pb-4" : step === 4 ? (isEdit ? "pb-20" : "pb-4") : isEdit ? "pb-24" : "pb-16"
      )}>
        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Footer slot for edit mode */}
      {isEdit && footer && (
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-card/95 backdrop-blur-md shadow-[0_-2px_8px_-2px_rgba(0,0,0,0.06)]">
          {footer}
        </div>
      )}
    </div>
  );
}
