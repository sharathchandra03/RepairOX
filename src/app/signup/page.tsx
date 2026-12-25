"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, Building2, Eye, EyeOff, KeyRound, Lock, Mail, MapPin, Phone, ShieldCheck, Sparkles, Store, User, Ticket, Boxes, Users, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Logo } from "@/components/ui/logo";
import { Novatrix } from "@/components/ui/novatrix-background";
import { usePermissions } from "@/lib/permissions-context";
import { SUPPORT_PHONE } from "@/components/company/company-access";

/* Public "Start your free trial" page. Creates a brand-new, EMPTY company
   (its own data, store and roles) and signs the owner in. */

type Config = { enabled: boolean; needsCode: boolean; trialDays: number; trialPlanName: string | null; reason?: string };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function SignupPage() {
  const router = useRouter();
  const { login } = usePermissions();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [step, setStep] = useState<"email" | "details">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [storeName, setStoreName] = useState("");
  const [city, setCity] = useState("");
  const [password, setPassword] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; text: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/signup").then((r) => r.json()).then((j) => setCfg(j as Config)).catch(() => setCfg({ enabled: false, needsCode: true, trialDays: 7, trialPlanName: null }));
  }, []);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setError(null);
    if (!EMAIL_RE.test(email.trim())) { setError({ field: "email", text: "Enter a valid e-mail address." }); return; }
    if (!cfg?.needsCode) { setStep("details"); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/signup/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) { setError({ field: "email", text: j.error ?? "Could not send the code." }); return; }
      setNotice(`We sent a 6-digit code to ${email.trim()}. It expires in ${j.expiresInMinutes ?? 15} minutes.`);
      setStep("details");
    } finally {
      setBusy(false);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const missing: string[] = [];
    if (cfg?.needsCode && code.replace(/\D/g, "").length !== 6) missing.push("code");
    if (companyName.trim().length < 2) missing.push("companyName");
    if (ownerName.trim().length < 2) missing.push("ownerName");
    if (phone.replace(/\D/g, "").length < 10) missing.push("phone");
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) missing.push("password");
    if (missing.length) {
      setError({ field: missing[0], text: missing[0] === "password" ? "Use at least 8 characters with letters and numbers." : "Please fill the highlighted fields." });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/signup/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code, companyName, ownerName, phone, password, storeName, city, website }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) { setError({ field: j.field, text: j.error ?? "Could not create your company." }); return; }
      const result = await login(email, password);
      if (!result.ok) { router.replace("/login"); return; }
      router.replace(result.landingHref);
    } finally {
      setBusy(false);
    }
  }

  const bad = (f: string) => error?.field === f;

  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-b from-[hsl(228,30%,95%)] via-[hsl(228,30%,97%)] to-[hsl(228,30%,95%)]">
      <div className="pointer-events-none absolute inset-0 isolate opacity-[0.3]">
        <Novatrix color={[0.76, 0.78, 0.98]} speed={0.28} amplitude={0.06} mouseReact={false} className="h-full w-full" />
        <div className="absolute inset-0 bg-[#4361EE] mix-blend-color" />
      </div>
      <div className="pointer-events-none absolute inset-0 bg-grid-faint opacity-40 [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />

      {/* floating glow blobs */}
      <motion.div aria-hidden className="pointer-events-none absolute -left-24 top-10 h-72 w-72 rounded-full bg-[#4361EE]/25 blur-3xl" animate={{ x: [0, 40, 0], y: [0, 30, 0] }} transition={{ duration: 12, repeat: Infinity, ease: "easeInOut" }} />
      <motion.div aria-hidden className="pointer-events-none absolute -right-20 bottom-0 h-80 w-80 rounded-full bg-[#2B3FA8]/20 blur-3xl" animate={{ x: [0, -40, 0], y: [0, -30, 0] }} transition={{ duration: 14, repeat: Infinity, ease: "easeInOut" }} />
      <div className="relative mx-auto flex min-h-screen max-w-[1040px] flex-col justify-center px-4 py-10">
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="mb-6 flex items-center justify-between">
          <Logo />
          <Link href="/login" className="text-[13px] font-semibold text-brand-700 hover:underline">Sign in</Link>
        </motion.div>
        <div className="grid items-stretch gap-6 lg:grid-cols-[1fr_520px]">
          <motion.aside
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.6 }}
            className="relative hidden overflow-hidden rounded-3xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] p-8 text-white shadow-[0_30px_70px_-34px_rgba(40,60,160,0.7)] lg:flex lg:flex-col"
          >
            <motion.span aria-hidden className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" animate={{ scale: [1, 1.15, 1] }} transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }} />
            <motion.span aria-hidden className="absolute -bottom-20 -left-10 h-60 w-60 rounded-full bg-white/10" animate={{ scale: [1.1, 1, 1.1] }} transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }} />
            <span className="relative inline-flex w-fit items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-[11.5px] font-semibold uppercase tracking-[0.14em] ring-1 ring-inset ring-white/30">
              <Sparkles className="h-3.5 w-3.5" /> {cfg?.enabled ? `${cfg.trialDays}-day free trial` : "Free trial"}
            </span>
            <h1 className="relative mt-5 text-[34px] font-extrabold leading-[1.1]">
              Run your repair shop<br /><span className="text-white/70">like a pro.</span>
            </h1>
            <p className="relative mt-3 max-w-sm text-[14px] text-white/80">Tickets, inventory, billing, leads and field teams in one place. Set up in minutes.</p>
            <ul className="relative mt-7 space-y-3">
              {[
                { icon: Ticket, t: "Ticket management", d: "Track every repair job end to end" },
                { icon: Boxes, t: "Stock & billing", d: "Parts, invoices and quotations" },
                { icon: Users, t: "Leads & customers", d: "Follow-ups that convert" },
                { icon: Truck, t: "Field team", d: "Pick-up, drop and on-site jobs" },
              ].map((f, i) => (
                <motion.li key={f.t} initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.3 + i * 0.12 }} whileHover={{ x: 4 }} className="flex items-center gap-3 rounded-2xl bg-white/10 px-3.5 py-3 ring-1 ring-inset ring-white/15 backdrop-blur-sm">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><f.icon className="h-4.5 w-4.5" /></span>
                  <span>
                    <span className="block text-[13.5px] font-bold leading-tight">{f.t}</span>
                    <span className="block text-[12px] text-white/75">{f.d}</span>
                  </span>
                </motion.li>
              ))}
            </ul>
            <p className="relative mt-auto flex items-center gap-2 pt-6 text-[12.5px] text-white/80">
              <ShieldCheck className="h-4 w-4" /> No card needed. Your data stays private to your company.
            </p>
          </motion.aside>
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.55, delay: 0.1 }}
          className="self-center overflow-hidden rounded-3xl border border-white/70 bg-card shadow-[0_30px_70px_-34px_rgba(40,60,160,0.55)]"
        >
          <div className="relative flex items-center gap-3 overflow-hidden bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-5 text-white">
            <motion.span className="grid h-10 w-10 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30" animate={{ rotate: [0, 12, -8, 0] }} transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}><Sparkles className="h-5 w-5" /></motion.span>
            <div>
              <p className="text-[17px] font-bold leading-tight">Start your free trial</p>
              <p className="text-[12.5px] text-white/80">
                {cfg?.enabled ? `${cfg.trialDays} days${cfg.trialPlanName ? ` of the ${cfg.trialPlanName} plan` : ""}, no card needed` : "RepairOX for repair shops"}
              </p>
            </div>
            <motion.span aria-hidden className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 skew-x-[-20deg] bg-white/15 blur-md" animate={{ left: ["-35%", "130%"] }} transition={{ duration: 3.2, repeat: Infinity, repeatDelay: 3, ease: "easeInOut" }} />
          </div>
          <div className="bg-[#F7F9FF] px-6 pb-6 pt-6">
            {!cfg ? (
              <p className="py-6 text-center text-[13px] text-muted-foreground">Loading…</p>
            ) : !cfg.enabled ? (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-5 py-2 text-center">
                <div className="relative mx-auto grid h-16 w-16 place-items-center">
                  <motion.span aria-hidden className="absolute inset-0 rounded-full bg-[#4361EE]/25" animate={{ scale: [1, 1.7], opacity: [0.6, 0] }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }} />
                  <motion.span aria-hidden className="absolute inset-0 rounded-full bg-[#4361EE]/20" animate={{ scale: [1, 1.7], opacity: [0.6, 0] }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut", delay: 0.9 }} />
                  <span className="relative grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] text-white shadow-lg"><Phone className="h-6 w-6" /></span>
                </div>
                <div>
                  <p className="text-[16px] font-bold text-zinc-900">We&apos;ll set you up personally</p>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-zinc-600">
                    Self-service signup isn&apos;t open right now. Call us and we&apos;ll set up your company and trial for you.
                  </p>
                </div>
                <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`} className="block">
                  <Button size="xl" className="w-full transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_28px_-14px_rgba(67,97,238,0.7)]"><Phone className="h-4 w-4" /> Call RepairOX · {SUPPORT_PHONE}</Button>
                </a>
              </motion.div>
            ) : step === "email" ? (
              <form onSubmit={sendCode} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="su-email">Work e-mail *</Label>
                  <Input id="su-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourshop.com" iconLeft={<Mail className="h-4 w-4" />} invalid={bad("email")} />
                </div>
                {error && <ErrorNote text={error.text} />}
                <Button type="submit" size="xl" loading={busy} className="w-full">
                  {cfg.needsCode ? "Send verification code" : "Continue"} <ArrowRight className="h-4 w-4" />
                </Button>
                <p className="flex items-start gap-2 text-[12.5px] text-zinc-600">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  Your company gets its own private space. No one else can see your customers, tickets or invoices.
                </p>
              </form>
            ) : (
              <form onSubmit={create} className="space-y-4">
                {notice && !error && (
                  <p className="rounded-xl border border-[#D6DDFB] bg-[#EEF1FD] px-3.5 py-2.5 text-[12.5px] text-[#2B3FA8]">{notice}</p>
                )}
                {cfg.needsCode && (
                  <div className="space-y-1.5">
                    <Label htmlFor="su-code">Verification code *</Label>
                    <Input id="su-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="6-digit code" iconLeft={<KeyRound className="h-4 w-4" />} invalid={bad("code")} />
                  </div>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="su-company">Company / shop name *</Label>
                    <Input id="su-company" value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. Sri Sai Mobile Care" iconLeft={<Building2 className="h-4 w-4" />} invalid={bad("companyName")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="su-name">Your name *</Label>
                    <Input id="su-name" autoComplete="name" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Full name" iconLeft={<User className="h-4 w-4" />} invalid={bad("ownerName")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="su-phone">Mobile *</Label>
                    <Input id="su-phone" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" iconLeft={<Phone className="h-4 w-4" />} invalid={bad("phone")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="su-store">First store name</Label>
                    <Input id="su-store" value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="Same as company" iconLeft={<Store className="h-4 w-4" />} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="su-city">City</Label>
                    <Input id="su-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Bengaluru" iconLeft={<MapPin className="h-4 w-4" />} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="su-pass">Create a password *</Label>
                    <Input
                      id="su-pass"
                      type={show ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="8+ characters, letters and numbers"
                      iconLeft={<Lock className="h-4 w-4" />}
                      invalid={bad("password")}
                      iconRight={
                        <button type="button" onClick={() => setShow(!show)} aria-label="Show or hide password" className="text-muted-foreground hover:text-foreground">
                          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      }
                    />
                  </div>
                </div>
                {/* Honeypot: hidden from people, bots fill it. */}
                <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} className="hidden" aria-hidden="true" name="website" data-no-fill="" />
                {error && <ErrorNote text={error.text} />}
                <Button type="submit" size="xl" loading={busy} className="w-full">
                  Create my company <ArrowRight className="h-4 w-4" />
                </Button>
                <button type="button" onClick={() => { setStep("email"); setError(null); setNotice(null); }} className="w-full text-center text-[12.5px] font-semibold text-brand-700 hover:underline">
                  Use a different e-mail
                </button>
              </form>
            )}
          </div>
        </motion.div>
        </div>

        <p className="mt-5 text-center text-[13px] text-zinc-600">
          Already using RepairOX? <Link href="/login" className="font-bold text-brand-700 hover:underline">Sign in</Link>
        </p>
      </div>
    </div>
  );
}

function ErrorNote({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-medium text-rose-700">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </div>
  );
}
