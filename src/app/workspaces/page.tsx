"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { Wrench, Target, Truck, Check, Sparkles, type LucideIcon } from "lucide-react";
import { Novatrix } from "@/components/ui/novatrix-background";
import { StoreLogo } from "@/components/ui/store-logo";
import { usePermissions } from "@/lib/permissions-context";
import { greeting, greetingEmoji } from "@/lib/date-labels";
import type { WorkspaceId } from "@/lib/permissions";

/* Welcome screen — plays right after login, then opens Shop Management for
   users who can reach it, otherwise their first permitted module. */

const SHOW_MS = 1750;          // time on screen before the exit transition
const LEAVE_MS = 450;          // exit zoom/fade
const SHOW_MS_REDUCED = 700;
const EASE = [0.22, 1, 0.36, 1] as const;

const MODULE_ICON: Record<WorkspaceId, { icon: LucideIcon; tone: string }> = {
  shop: { icon: Wrench, tone: "text-[#4361EE]" },
  leads: { icon: Target, tone: "text-violet-600" },
  operations: { icon: Truck, tone: "text-emerald-600" },
};

// Fixed (not random) so the layout is stable between renders.
const PARTICLES = [
  { x: "8%", s: 6, d: 0.2, t: 7 }, { x: "17%", s: 4, d: 1.4, t: 9 }, { x: "26%", s: 8, d: 0.7, t: 8 },
  { x: "35%", s: 5, d: 2.1, t: 10 }, { x: "44%", s: 4, d: 0.1, t: 7.5 }, { x: "53%", s: 7, d: 1.1, t: 9.5 },
  { x: "62%", s: 5, d: 1.8, t: 8 }, { x: "71%", s: 8, d: 0.5, t: 10 }, { x: "80%", s: 4, d: 2.4, t: 7 },
  { x: "88%", s: 6, d: 1.0, t: 9 }, { x: "94%", s: 5, d: 0.3, t: 8.5 }, { x: "3%", s: 5, d: 1.6, t: 9 },
];

const TAGLINE = ["Repair", "Track", "Sell", "Deliver"];

export default function WelcomePage() {
  const router = useRouter();
  const reduce = useReducedMotion();
  const { allowedWorkspaces: allowed, role, currentUser, authReady } = usePermissions();
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!authReady) return;
    if (!currentUser) {
      router.replace("/login");
      return;
    }
    if (allowed.length === 0) return;
    // `allowed` is in priority order, so Shop comes first whenever permitted.
    const target = allowed.find((w) => w.id === "shop") ?? allowed[0];
    const href = target.homeHref ?? "/dashboard";
    router.prefetch(href);
    const show = reduce ? SHOW_MS_REDUCED : SHOW_MS;
    const t1 = window.setTimeout(() => setLeaving(true), show);
    const t2 = window.setTimeout(() => router.replace(href), show + (reduce ? 0 : LEAVE_MS));
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); };
  }, [authReady, currentUser, allowed, router, reduce]);

  if (!authReady || !currentUser) {
    return <div className="min-h-screen bg-[hsl(228,30%,95%)]" />;
  }

  const first = currentUser.name.split(" ")[0];
  const letters = "RepairOX".split("");

  return (
    <motion.div
      animate={leaving && !reduce ? { opacity: 0, scale: 1.06, filter: "blur(6px)" } : { opacity: 1, scale: 1, filter: "blur(0px)" }}
      transition={{ duration: LEAVE_MS / 1000, ease: "easeIn" }}
      className="relative grid min-h-screen place-items-center overflow-hidden bg-[hsl(228,30%,95%)]"
    >
      {/* Animated brand background */}
      <div className="pointer-events-none absolute inset-0 isolate opacity-[0.3]">
        <Novatrix color={[0.76, 0.78, 0.98]} speed={0.35} amplitude={0.07} mouseReact={false} className="h-full w-full" />
        <div className="absolute inset-0 bg-[#4361EE] mix-blend-color" />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-grid-faint opacity-30 [mask-image:radial-gradient(ellipse_at_center,black_25%,transparent_75%)]" />

      {/* Soft glow behind the content */}
      <motion.div
        aria-hidden
        initial={reduce ? false : { opacity: 0, scale: 0.6 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.9, ease: EASE }}
        className="pointer-events-none absolute left-1/2 top-1/2 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#4361EE]/20 blur-[90px]"
      />

      {/* Rising particles */}
      {!reduce && PARTICLES.map((p, i) => (
        <motion.span
          key={i}
          aria-hidden
          className="pointer-events-none absolute bottom-[-20px] rounded-full bg-[#4361EE]/35"
          style={{ left: p.x, width: p.s, height: p.s }}
          initial={{ y: 0, opacity: 0 }}
          animate={{ y: "-110vh", opacity: [0, 0.8, 0] }}
          transition={{ delay: p.d, duration: p.t, repeat: Infinity, ease: "linear" }}
        />
      ))}

      <div className="relative flex flex-col items-center px-6 text-center">
        {/* Logo with orbiting module icons */}
        <div className="relative grid h-52 w-52 place-items-center">
          {!reduce && [0, 1].map((i) => (
            <motion.span
              key={i}
              className="absolute h-28 w-28 rounded-full border-2 border-[#4361EE]/40"
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 2.2, opacity: [0, 0.6, 0] }}
              transition={{ delay: 0.2 + i * 0.35, duration: 1.4, ease: "easeOut", repeat: Infinity, repeatDelay: 0.2 }}
            />
          ))}
          {/* orbit ring */}
          <motion.div
            aria-hidden
            initial={reduce ? false : { opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.2, duration: 0.5, ease: EASE }}
            className="absolute inset-0 rounded-full border border-dashed border-[#4361EE]/30"
          />
          <motion.div
            className="absolute inset-0"
            animate={reduce ? undefined : { rotate: 360 }}
            transition={{ duration: 14, ease: "linear", repeat: Infinity }}
          >
            {allowed.map((w, i) => {
              const cfg = MODULE_ICON[w.id];
              const angle = (360 / allowed.length) * i - 90;
              return (
                <span
                  key={w.id}
                  className="absolute left-1/2 top-1/2"
                  style={{ transform: `rotate(${angle}deg) translateX(104px) rotate(${-angle}deg)` }}
                >
                  <motion.span
                    initial={reduce ? false : { scale: 0, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 220, damping: 14, delay: 0.4 + i * 0.1 }}
                    className="-ml-4 -mt-4 block"
                  >
                    <motion.span
                      animate={reduce ? undefined : { rotate: -360 }}
                      transition={{ duration: 14, ease: "linear", repeat: Infinity }}
                      className={`grid h-8 w-8 place-items-center rounded-full bg-white shadow-[0_8px_20px_-6px_rgba(67,97,238,0.5)] ring-1 ring-[#4361EE]/15 ${cfg.tone}`}
                    >
                      <cfg.icon className="h-4 w-4" />
                    </motion.span>
                  </motion.span>
                </span>
              );
            })}
          </motion.div>
          <motion.div
            initial={reduce ? false : { scale: 0.4, opacity: 0, rotate: -20 }}
            animate={{ scale: 1, opacity: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 140, damping: 14, delay: 0.1 }}
            className="relative rounded-full bg-white p-2 shadow-[0_20px_50px_-12px_rgba(67,97,238,0.55)] ring-4 ring-white/70"
          >
            <StoreLogo size={72} />
          </motion.div>
        </div>

        <motion.p
          initial={reduce ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.4, ease: EASE }}
          className="mt-4 text-[13px] font-semibold uppercase tracking-[0.28em] text-brand-700"
        >
          Welcome to
        </motion.p>

        {/* Wordmark with a light sweep */}
        <h1
          className="font-display relative mt-2 flex overflow-hidden px-2 text-6xl font-extrabold tracking-tight md:text-7xl"
          aria-label="RepairOX"
        >
          {letters.map((ch, i) => (
            <motion.span
              key={i}
              aria-hidden
              initial={reduce ? false : { opacity: 0, y: 32, filter: "blur(8px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: 0.3 + i * 0.045, duration: 0.45, ease: EASE }}
              className={i >= 6 ? "brand-gradient-text" : "text-zinc-900"}
            >
              {ch}
            </motion.span>
          ))}
          {!reduce && (
            <motion.span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/80 to-transparent"
              initial={{ left: "-40%" }}
              animate={{ left: "130%" }}
              transition={{ delay: 0.75, duration: 0.6, ease: "easeInOut" }}
            />
          )}
        </h1>

        {/* Tagline */}
        <div className="mt-2 flex items-center gap-2 text-[13px] font-medium text-zinc-500">
          {TAGLINE.map((w, i) => (
            <motion.span
              key={w}
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.7 + i * 0.07, duration: 0.35, ease: EASE }}
              className="flex items-center gap-2"
            >
              {i > 0 && <span className="h-1 w-1 rounded-full bg-[#4361EE]/50" />}
              {w}
            </motion.span>
          ))}
        </div>

        {/* Personal greeting */}
        <motion.p
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.9, duration: 0.45, ease: EASE }}
          className="font-display mt-3 text-[26px] font-bold tracking-tight text-zinc-800 md:text-[30px]"
        >
          <span className="mr-2 inline-block origin-[70%_70%] animate-[wave_1.2s_ease-in-out_1_1.1s]">{greetingEmoji()}</span>
          {greeting()}, <span className="brand-gradient-text font-extrabold">{first}</span>
        </motion.p>
        <motion.span
          initial={reduce ? false : { opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 1.05, type: "spring", stiffness: 240, damping: 18 }}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#4361EE] px-3.5 py-1 text-[11.5px] font-bold uppercase tracking-[0.14em] text-white shadow-[0_10px_24px_-10px_rgba(67,97,238,0.8)]"
        >
          <Sparkles className="h-3 w-3" />
          {role.label}
        </motion.span>

        {/* Your modules, ticked off one by one */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {allowed.map((w, i) => (
            <motion.span
              key={w.id}
              initial={reduce ? false : { opacity: 0, scale: 0.8, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ delay: 1.15 + i * 0.1, type: "spring", stiffness: 260, damping: 18 }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#4361EE]/20 bg-white/80 px-3 py-1 text-[12px] font-semibold text-zinc-700 shadow-sm backdrop-blur"
            >
              <span className="grid h-4 w-4 place-items-center rounded-full bg-emerald-500 text-white">
                <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
              </span>
              {w.navLabel}
            </motion.span>
          ))}
        </div>

        {/* Progress sweep */}
        <div className="mt-5 h-1 w-60 overflow-hidden rounded-full bg-[#4361EE]/15">
          <motion.div
            className="h-full rounded-full brand-gradient"
            initial={{ width: reduce ? "100%" : "0%" }}
            animate={{ width: "100%" }}
            transition={{ duration: reduce ? 0.3 : (SHOW_MS - 150) / 1000, ease: "easeInOut" }}
          />
        </div>
      </div>
    </motion.div>
  );
}
