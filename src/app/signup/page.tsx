"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, Building2, Eye, EyeOff, KeyRound, Lock, Mail, MapPin, Phone, ShieldCheck, Sparkles, Store, User } from "lucide-react";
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

      <div className="relative mx-auto flex min-h-screen max-w-[560px] flex-col justify-center px-4 py-10">
        <div className="mb-6 flex items-center justify-between">
          <Logo />
          <Link href="/login" className="text-[13px] font-semibold text-brand-700 hover:underline">Sign in</Link>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="overflow-hidden rounded-3xl border border-border bg-card shadow-[0_24px_60px_-34px_rgba(40,60,160,0.45)]"
        >
          <div className="flex items-center gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-5 text-white">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/20 ring-1 ring-inset ring-white/30"><Sparkles className="h-5 w-5" /></span>
            <div>
              <p className="text-[17px] font-bold leading-tight">Start your free trial</p>
              <p className="text-[12.5px] text-white/80">
                {cfg?.enabled ? `${cfg.trialDays} days${cfg.trialPlanName ? ` of the ${cfg.trialPlanName} plan` : ""}, no card needed` : "RepairOX for repair shops"}
              </p>
            </div>
          </div>

          <div className="bg-[#F7F9FF] px-6 pb-6 pt-6">
            {!cfg ? (
              <p className="py-6 text-center text-[13px] text-muted-foreground">Loading…</p>
            ) : !cfg.enabled ? (
              <div className="space-y-4 py-2">
                <p className="text-[14px] text-zinc-700">
                  Self-service signup isn&apos;t open right now. Call us and we&apos;ll set up your company and trial for you.
                </p>
                <a href={`tel:${SUPPORT_PHONE.replace(/\s/g, "")}`}>
                  <Button className="w-full"><Phone className="h-4 w-4" /> Call RepairOX · {SUPPORT_PHONE}</Button>
                </a>
              </div>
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
