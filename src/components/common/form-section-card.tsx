"use client";
/* The ONE bordered, tinted section card for create/edit FORMS (Direct Purchase, Purchase
   Order, Add Item, and every future form). A visible 2px border in the section's colour,
   a softly tinted header and a solid coloured icon tile. No side stripe (it clips the
   rounded corner). View/detail pages use DetailSection instead. */
import { cn } from "@/lib/utils";

export type FormTone = "blue" | "violet" | "teal" | "amber" | "indigo" | "emerald" | "sky" | "rose" | "green";

/* Literal class strings so Tailwind can see them. */
export const FORM_TONES: Record<FormTone, { box: string; head: string; chip: string }> = {
  blue:    { box: "border-[#B3BFF6]",  head: "from-[#DCE3FC] to-[#EEF1FD]/40 border-[#C9D3F8]", chip: "from-[#5B73F0] to-[#4361EE]" },
  violet:  { box: "border-violet-300", head: "from-violet-100 to-violet-50/40 border-violet-200", chip: "from-violet-500 to-violet-600" },
  teal:    { box: "border-teal-300",   head: "from-teal-100 to-teal-50/40 border-teal-200",       chip: "from-teal-500 to-teal-600" },
  amber:   { box: "border-amber-300",  head: "from-amber-100 to-amber-50/40 border-amber-200",    chip: "from-amber-500 to-amber-600" },
  indigo:  { box: "border-indigo-300", head: "from-indigo-100 to-indigo-50/40 border-indigo-200", chip: "from-indigo-500 to-indigo-600" },
  emerald: { box: "border-emerald-300", head: "from-emerald-100 to-emerald-50/40 border-emerald-200", chip: "from-emerald-500 to-emerald-600" },
  sky:     { box: "border-sky-300",    head: "from-sky-100 to-sky-50/40 border-sky-200",          chip: "from-sky-500 to-sky-600" },
  rose:    { box: "border-rose-300",   head: "from-rose-100 to-rose-50/40 border-rose-200",       chip: "from-rose-500 to-rose-600" },
  green:   { box: "border-green-300",  head: "from-green-100 to-green-50/40 border-green-200",    chip: "from-green-500 to-green-600" },
};

export function FormSectionCard({
  title, icon: Icon, tone = "blue", action, children, className, bodyClassName, id, uppercase = true, hint, subtitle,
}: {
  title: string;
  /** Optional one-line description under the title. */
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: FormTone;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  id?: string;
  /** Uppercase small title (document forms) or normal-case display title (Add Item). */
  uppercase?: boolean;
  /** Optional InfoHint node placed after the title. */
  hint?: React.ReactNode;
}) {
  const t = FORM_TONES[tone];
  return (
    <section id={id} className={cn("scroll-mt-24 relative flex min-w-0 flex-col overflow-hidden rounded-2xl border-2 bg-card shadow-[0_1px_2px_rgba(20,30,80,0.05),0_12px_28px_-18px_rgba(20,30,80,0.3)]", t.box, className)}>
      <div className={cn("flex items-center justify-between gap-2.5 rounded-t-[14px] border-b bg-gradient-to-r px-5 py-3", t.head)}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow-sm", t.chip)}><Icon className="h-4 w-4" /></span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <h2 className={cn("truncate text-foreground", uppercase ? "text-[12.5px] font-bold uppercase tracking-wider" : "font-display text-[14px] font-bold tracking-tight")}>{title}</h2>
              {hint}
            </div>
            {subtitle && <p className="mt-0.5 text-[11.5px] font-normal leading-snug text-muted-foreground">{subtitle}</p>}
          </div>
        </div>
        {action}
      </div>
      <div className={cn("flex-1 text-[13px]", bodyClassName ?? "p-5")}>{children}</div>
    </section>
  );
}
