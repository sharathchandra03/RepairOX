"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import {
  Smartphone, BatteryCharging, Cpu, Package, Headphones, Wrench, Camera, Laptop, Tablet, Watch, Plug, HardDrive, Mouse, Keyboard, CheckCircle2,
} from "lucide-react";

/**
 * Inventory finish animation (counterpart to the money-fall on Ticket / Invoice):
 * product icons fly in from every edge of the screen and land in the box, which
 * then pops with a ring and shows the tick. Plays once; skipped for reduced-motion.
 */
const ICONS = [Smartphone, BatteryCharging, Cpu, Package, Headphones, Wrench, Camera, Laptop, Tablet, Watch, Plug, HardDrive, Mouse, Keyboard];
const TONES = ["text-[#4361EE] bg-[#EEF1FD]", "text-emerald-600 bg-emerald-50", "text-violet-600 bg-violet-50", "text-amber-600 bg-amber-50", "text-rose-600 bg-rose-50", "text-sky-600 bg-sky-50"];
const COUNT = 28;

export function StockArrivalBadge() {
  const ref = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  const [target, setTarget] = useState<{ x: number; y: number } | null>(null);
  const [landed, setLanded] = useState(false);
  const [vp, setVp] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setTarget({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    setVp({ w: window.innerWidth, h: window.innerHeight });
    const t = window.setTimeout(() => setLanded(true), reduce ? 0 : 1900);
    return () => window.clearTimeout(t);
  }, [reduce]);

  const items = useMemo(() => {
    if (!vp.w) return [];
    return Array.from({ length: COUNT }, (_, i) => {
      // spread start points evenly around the whole screen perimeter
      const p = ((i + Math.random() * 0.6) / COUNT) * 4;
      const side = Math.floor(p) % 4;
      const f = p - Math.floor(p);
      const pad = 60;
      const x = side === 0 ? f * vp.w : side === 2 ? (1 - f) * vp.w : side === 1 ? vp.w + pad : -pad;
      const y = side === 1 ? f * vp.h : side === 3 ? (1 - f) * vp.h : side === 0 ? -pad : vp.h + pad;
      return { i, x, y, Icon: ICONS[i % ICONS.length], tone: TONES[i % TONES.length], delay: Math.random() * 0.9, rot: (Math.random() - 0.5) * 540, size: 36 + Math.round(Math.random() * 14) };
    });
  }, [vp]);

  return (
    <>
      <span ref={ref} className="relative mx-auto grid h-20 w-20 place-items-center">
        {landed && !reduce && <>
          <motion.span className="absolute inset-0 rounded-full border-2 border-emerald-400" initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 2.2, opacity: 0 }} transition={{ duration: 0.9, ease: "easeOut" }} />
          <motion.span className="absolute inset-0 rounded-full border-2 border-[#4361EE]" initial={{ scale: 1, opacity: 0.6 }} animate={{ scale: 1.7, opacity: 0 }} transition={{ duration: 0.8, delay: 0.12, ease: "easeOut" }} />
        </>}
        <motion.span
          className="relative grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-[#EEF1FD] to-emerald-50 text-[#4361EE] border-2 border-emerald-400/70 shadow-[0_8px_22px_-10px_rgba(16,185,129,0.6)] ring-4 ring-white"
          initial={reduce ? false : { scale: 1 }}
          animate={reduce ? undefined : { scale: [1, 1.08, 0.96, 1.18, 1] }}
          transition={{ duration: 1.9, times: [0, 0.35, 0.6, 0.92, 1], ease: "easeOut" }}
        >
          <Package className={landed || reduce ? "h-0 w-0 opacity-0" : "h-9 w-9"} />
          <motion.span className="absolute inset-0 grid place-items-center text-emerald-600" initial={reduce ? false : { scale: 0, opacity: 0 }} animate={landed || reduce ? { scale: 1, opacity: 1 } : {}} transition={{ type: "spring", stiffness: 380, damping: 16 }}>
            <CheckCircle2 className="h-10 w-10" />
          </motion.span>
        </motion.span>
      </span>
      {!reduce && target && typeof document !== "undefined" && createPortal(
        <div aria-hidden className="pointer-events-none fixed inset-0 z-[9990] overflow-hidden">
          {items.map(({ i, x, y, Icon, tone, delay, rot, size }) => (
            <motion.span key={i} className={`absolute left-0 top-0 grid place-items-center rounded-xl shadow-md ring-1 ring-black/5 ${tone}`}
              style={{ width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }}
              initial={{ x, y, scale: 1, rotate: rot, opacity: 0 }}
              animate={{ x: target.x, y: target.y, scale: [1, 1.1, 0.25], rotate: 0, opacity: [0, 1, 1, 0] }}
              transition={{ duration: 1.1, delay, ease: [0.55, 0, 0.35, 1], times: [0, 0.15, 0.85, 1] }}>
              <Icon style={{ width: size * 0.55, height: size * 0.55 }} />
            </motion.span>
          ))}
        </div>, document.body)}
    </>
  );
}
