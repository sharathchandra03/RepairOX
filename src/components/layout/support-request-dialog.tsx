"use client";
/* RepairOX — Report Bug / Share An Idea dialog (topbar → Contact Support).
   Posts to /api/support, which stores it against the company and the signed-in
   staff member. The current page and browser are attached automatically. */
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Bug, Lightbulb, CheckCircle2 } from "lucide-react";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

export type SupportKind = "bug" | "idea";

const SEVERITIES = [
  { id: "low", label: "Minor", hint: "Cosmetic or small annoyance" },
  { id: "medium", label: "Normal", hint: "Something does not work right" },
  { id: "high", label: "Blocking", hint: "I cannot do my work" },
] as const;

export function SupportRequestDialog({ kind, onClose }: { kind: SupportKind | null; onClose: () => void }) {
  const pathname = usePathname();
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [severity, setSeverity] = useState<"low" | "medium" | "high">("medium");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (kind) { setTitle(""); setDetails(""); setSeverity("medium"); setError(""); setSent(false); }
  }, [kind]);

  const isBug = kind === "bug";
  const titleOk = title.trim().length >= 3;
  const detailsOk = details.trim().length >= 5;

  async function submit() {
    if (!kind || busy) return;
    if (!titleOk || !detailsOk) { setError("Please fill in both fields."); return; }
    setBusy(true); setError("");
    try {
      const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
      const token = data.session?.access_token;
      const res = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
        body: JSON.stringify({ kind, title, details, severity, pageUrl: `${pathname ?? ""}` }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error || "Could not send. Try again.");
      setSent(true);
    } catch (e: any) {
      setError(e?.message ?? "Could not send. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RoxCenteredForm
      open={kind !== null}
      onClose={onClose}
      title={isBug ? "Report a Bug" : "Share an Idea"}
      subtitle={isBug ? "Tell us what went wrong. We attach the page you are on." : "What would make RepairOX better for your shop?"}
      icon={isBug ? Bug : Lightbulb}
      footer={
        sent ? (
          <Button onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Sending…" : isBug ? "Send Report" : "Send Idea"}</Button>
          </>
        )
      }
    >
      {sent ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <CheckCircle2 className="h-10 w-10 text-emerald-500" />
          <p className="text-[15px] font-semibold">Thank you, we got it.</p>
          <p className="max-w-xs text-[12px] text-muted-foreground">
            {isBug ? "Our team will look into it and follow up on your registered email if we need more detail." : "Every idea is reviewed by the product team."}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <Label>{isBug ? "What happened?" : "Idea title"} <span className="text-rose-500">*</span></Label>
            <Input value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)}
              placeholder={isBug ? "e.g. Invoice total shows wrong after discount" : "e.g. Add barcode printing for ticket labels"} />
          </div>
          {isBug && (
            <div>
              <Label>How badly does it affect you?</Label>
              <div className="mt-1 grid grid-cols-3 gap-2">
                {SEVERITIES.map((s) => (
                  <button key={s.id} type="button" onClick={() => setSeverity(s.id)}
                    className={cn("rounded-xl border px-2 py-2 text-left transition",
                      severity === s.id ? "border-[#4361EE] bg-[#EEF1FD] ring-2 ring-[#4361EE]/15" : "border-input hover:border-[#4361EE]/40")}>
                    <span className="block text-[12px] font-semibold">{s.label}</span>
                    <span className="block text-[10.5px] leading-tight text-muted-foreground">{s.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <Label>{isBug ? "Steps to reproduce" : "Describe the idea"} <span className="text-rose-500">*</span></Label>
            <Textarea rows={5} value={details} maxLength={4000} onChange={(e) => setDetails(e.target.value)}
              placeholder={isBug ? "1. Open …\n2. Click …\n3. See …" : "How would it work, and how would it help you?"} />
          </div>
          <p className="text-[11px] text-muted-foreground">Page: <span className="font-mono">{pathname}</span></p>
          {error && <p className="text-[12px] font-medium text-rose-600">{error}</p>}
        </div>
      )}
    </RoxCenteredForm>
  );
}
