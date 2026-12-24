"use client";

import { useEffect, useState } from "react";
import { Building2, Check, Copy, Eye, EyeOff, KeyRound, RefreshCw } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Input, Label, Select } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { usePermissions } from "@/lib/permissions-context";
import { isValidPhone, requireFields } from "@/lib/form-validation";
import type { PlatformPlan } from "@/lib/platform-ui";

/* Platform console → New Company. Creates a brand-new, EMPTY company with its
   own first store, its own copy of the built-in roles and an owner login. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TRIAL_OPTIONS = [
  { label: "7-day free trial", value: "7" },
  { label: "14-day free trial", value: "14" },
  { label: "30-day free trial", value: "30" },
  { label: "No trial — active now", value: "0" },
];
const MONTH_OPTIONS = [
  { label: "No end date", value: "" },
  { label: "1 month", value: "1" },
  { label: "3 months", value: "3" },
  { label: "6 months", value: "6" },
  { label: "12 months", value: "12" },
];

type Created = { email: string; temporaryPassword: string | null; companyName: string };

/** Readable password: 6 letters + 4 digits, no look-alike characters (0/O, 1/l/I). */
function generatePassword(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const pick = (set: string, n: number) => {
    const buf = new Uint32Array(n);
    crypto.getRandomValues(buf);
    return Array.from(buf, (x) => set[x % set.length]).join("");
  };
  return pick(letters, 6) + pick(digits, 4);
}

export function CreateCompanyForm({
  open, onClose, plans, defaultTrialDays, defaultPlan, onCreated,
}: {
  open: boolean;
  onClose: () => void;
  plans: PlatformPlan[];
  defaultTrialDays: number;
  defaultPlan: string;
  onCreated: () => void;
}) {
  const { apiFetch } = usePermissions();
  const [companyName, setCompanyName] = useState("");
  const [storeName, setStoreName] = useState("");
  const [city, setCity] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [plan, setPlan] = useState(defaultPlan);
  const [trial, setTrial] = useState(String(defaultTrialDays));
  const [months, setMonths] = useState("");
  const [password, setPassword] = useState("");
  const [generated, setGenerated] = useState(true);
  const [showPw, setShowPw] = useState(true);
  const [pwCopied, setPwCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCompanyName(""); setStoreName(""); setCity(""); setOwnerName(""); setOwnerEmail(""); setOwnerPhone("");
    setPlan(defaultPlan); setTrial(String(defaultTrialDays)); setMonths("");
    // A password is generated automatically; the admin can regenerate or type their own.
    setPassword(generatePassword()); setGenerated(true); setShowPw(true); setPwCopied(false);
    setTried(false); setCreated(null); setCopied(false);
  }, [open, defaultPlan, defaultTrialDays]);

  const paidPlans = plans.filter((p) => p.id !== "free");
  const planOptions = (trial === "0" ? plans : paidPlans).map((p) => ({
    label: `${p.name} · ${p.max_stores ?? "∞"} stores · ${p.max_users ?? "∞"} users`, value: p.id,
  }));

  const missingName = !companyName.trim();
  const missingOwner = !ownerName.trim();
  const badEmail = !EMAIL_RE.test(ownerEmail.trim());
  const badPhone = !!ownerPhone.trim() && !isValidPhone(ownerPhone);
  const badPassword = !!password && (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password));

  async function submit() {
    if (busy) return;
    setTried(true);
    if (!requireFields([
      ["Company name", missingName],
      ["Owner name", missingOwner],
      ["Owner e-mail", badEmail],
    ])) return;
    if (badPhone) { toast.error("Enter a 10-digit mobile number, or leave it empty."); return; }
    if (!password) { toast.error("Please fill the mandatory fields", { description: "Owner password" }); return; }
    if (badPassword) { toast.error("Password needs 8+ characters with letters and numbers."); return; }
    if (trial !== "0" && plan === "free") { toast.error("A trial needs a paid plan."); return; }
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        companyName, storeName, city, ownerName, ownerEmail, ownerPhone, plan,
        trialDays: Number(trial), password,
        // A generated password is a temporary one: the owner is asked to change it.
        temporary: generated,
      };
      if (trial === "0" && months) {
        const d = new Date();
        d.setMonth(d.getMonth() + Number(months));
        body.periodEnd = d.toISOString();
      }
      const res = await apiFetch("/api/platform/companies", { method: "POST", body: JSON.stringify(body) });
      if (!res.ok || !res.json?.ok) {
        toast.error("Company not created", { description: res.json?.error ?? "Please try again." });
        return;
      }
      setCreated({ email: res.json.login.email, temporaryPassword: res.json.login.temporaryPassword ?? (generated ? password : null), companyName: companyName.trim() });
      toast.success("Company created", { description: `${companyName.trim()} is ready. Share the login with the owner.` });
      onCreated();
    } finally {
      setBusy(false);
    }
  }

  async function copyLogin() {
    if (!created) return;
    const text = `RepairOX login for ${created.companyName}\nE-mail: ${created.email}${created.temporaryPassword ? `\nTemporary password: ${created.temporaryPassword}` : ""}\nSign in at ${window.location.origin}/login`;
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { toast.error("Could not copy — select the text instead."); }
  }

  if (created) {
    return (
      <RoxCenteredForm
        open={open}
        onClose={onClose}
        title="Company created"
        subtitle={created.companyName}
        icon={Check}
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <div className="space-y-4">
          <p className="text-[13.5px] text-zinc-700">
            The company is empty and ready. Its owner signs in with these details and then adds stores, staff and roles.
          </p>
          <div className="space-y-2 rounded-xl border border-border bg-white p-4 font-mono text-[13px]">
            <p><span className="text-muted-foreground">E-mail </span>{created.email}</p>
            {created.temporaryPassword ? (
              <p><span className="text-muted-foreground">Temporary password </span>{created.temporaryPassword}</p>
            ) : (
              <p className="font-sans text-muted-foreground">Password: the one you set.</p>
            )}
          </div>
          {created.temporaryPassword && (
            <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12.5px] text-amber-800">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
              This password is shown only once. Ask the owner to change it in My Account after signing in.
            </p>
          )}
          <Button variant="outline" onClick={copyLogin} className="w-full">
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "Copied" : "Copy login details"}
          </Button>
        </div>
      </RoxCenteredForm>
    );
  }

  return (
    <RoxCenteredForm
      open={open}
      onClose={onClose}
      title="New company"
      subtitle="A fresh, empty RepairOX company with its own data, stores and roles"
      icon={Building2}
      width="max-w-2xl"
      closeOnBackdrop={false}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} loading={busy}>Create company</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="pc-name">Company name *</Label>
          <Input id="pc-name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="e.g. Sri Sai Mobile Care" invalid={tried && missingName} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pc-store" className="inline-flex items-center gap-1.5">
            First store name
            <InfoHint content="The company starts with this one store. The owner can add more stores within the plan's limit." />
          </Label>
          <Input id="pc-store" value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="Main Store" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pc-city">City</Label>
          <Input id="pc-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Bengaluru" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pc-owner">Owner name *</Label>
          <Input id="pc-owner" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Full name" invalid={tried && missingOwner} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pc-phone">Owner mobile</Label>
          <Input id="pc-phone" value={ownerPhone} onChange={(e) => setOwnerPhone(e.target.value)} placeholder="10-digit mobile" inputMode="tel" invalid={tried && badPhone} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="pc-email" className="inline-flex items-center gap-1.5">
            Owner e-mail (login) *
            <InfoHint content="This becomes the owner's login. One e-mail can belong to only one company." />
          </Label>
          <Input id="pc-email" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="owner@company.com" invalid={tried && badEmail} />
        </div>
        <div className="space-y-1.5">
          <Label>Access</Label>
          <Select value={trial} onChange={(e) => { setTrial(e.target.value); if (e.target.value !== "0" && plan === "free") setPlan(defaultPlan); }} options={TRIAL_OPTIONS} />
        </div>
        <div className="space-y-1.5">
          <Label>Plan</Label>
          <Select value={plan} onChange={(e) => setPlan(e.target.value)} options={planOptions} />
        </div>
        {trial === "0" && (
          <div className="space-y-1.5">
            <Label className="inline-flex items-center gap-1.5">
              Paid for
              <InfoHint content="After this period the company is locked until it renews. Choose No end date for open-ended access." />
            </Label>
            <Select value={months} onChange={(e) => setMonths(e.target.value)} options={MONTH_OPTIONS} />
          </div>
        )}
        <div className={trial === "0" ? "space-y-1.5" : "space-y-1.5 sm:col-span-2"}>
          <Label htmlFor="pc-pass" className="inline-flex items-center gap-1.5">
            Owner password *
            <InfoHint content="Generated automatically. Regenerate, or type your own. A generated password is temporary: the owner is asked to change it after the first sign-in." />
          </Label>
          <div className="flex items-stretch gap-2">
            <Input
              id="pc-pass"
              type={showPw ? "text" : "password"}
              autoComplete="new-password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setGenerated(false); setPwCopied(false); }}
              placeholder="8+ characters, letters and numbers"
              className="font-mono"
              invalid={tried && (badPassword || !password)}
              iconLeft={<KeyRound className="h-4 w-4" />}
              iconRight={
                <button type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Hide password" : "Show password"} title={showPw ? "Hide" : "Show"} className="text-muted-foreground hover:text-foreground">
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              }
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-auto w-11 shrink-0 self-stretch"
              onClick={async () => { try { await navigator.clipboard.writeText(password); setPwCopied(true); } catch { toast.error("Could not copy"); } }}
              disabled={!password}
              aria-label="Copy password"
              title="Copy password"
            >
              {pwCopied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
            </Button>
            <Button
              type="button"
              variant="soft"
              className="h-auto shrink-0 self-stretch"
              onClick={() => { setPassword(generatePassword()); setGenerated(true); setShowPw(true); setPwCopied(false); }}
            >
              <RefreshCw className="h-4 w-4" /> Generate
            </Button>
          </div>
        </div>
      </div>
    </RoxCenteredForm>
  );
}
