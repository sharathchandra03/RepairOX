"use client";
/* Small, space-saving option controls for the inventory forms.
   ChoiceChips  — a row of compact pills where ONE option is selected (condition,
                  warranty, billing basis, job-time presets). Replaces a full-width
                  dropdown for short lists, so the field takes the width of its text.
   SwitchRow    — a compact on/off row with a one-line explanation. */
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/ui/info-hint";

export function ChoiceChips<T extends string>({
  options, value, onChange, disabled, className, ariaLabel,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn("flex flex-wrap gap-1.5", className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/50",
              on ? "bg-[#4361EE] text-white ring-[#4361EE]" : "bg-card text-foreground ring-input hover:ring-[#4361EE]/50",
              disabled && "cursor-not-allowed opacity-60",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function SwitchRow({
  checked, onChange, title, description, disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5">
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-foreground">{title}</p>
        {description && <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40",
          checked ? "bg-[#4361EE]" : "bg-zinc-300",
          disabled && "cursor-not-allowed opacity-60",
        )}
      >
        <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </button>
    </div>
  );
}

/** A compact switch card: icon, short title, one-line summary, the long explanation
 *  behind an (i). Two sit side by side so a settings block stays short. */
export function SwitchTile({
  checked, onChange, title, summary, hint, icon: Icon, disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  summary: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors", checked ? "border-[#4361EE]/40 bg-[#EEF1FD]/50" : "border-border bg-muted/30")}>
      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1 ring-inset", checked ? "bg-[#4361EE] text-white ring-[#4361EE]" : "bg-card text-muted-foreground ring-border")}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <p className="truncate text-[13px] font-semibold text-foreground">{title}</p>
          {hint && <InfoHint content={hint} label={`About ${title}`} />}
        </div>
        <p className="truncate text-[12px] text-muted-foreground" title={summary}>{summary}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40", checked ? "bg-[#4361EE]" : "bg-zinc-300", disabled && "cursor-not-allowed opacity-60")}
      >
        <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </button>
    </div>
  );
}

/** Compact switch for a card header: label + (i) hint + switch on one line. Use instead of a full-width SwitchTile when the toggle is a single on/off. */
export function HeaderSwitch({
  checked, onChange, label, hint, disabled,
}: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className="whitespace-nowrap text-[12.5px] font-semibold text-foreground">{label}</span>
      {hint && <InfoHint content={hint} label={`About ${label}`} />}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40", checked ? "bg-[#4361EE]" : "bg-zinc-300", disabled && "cursor-not-allowed opacity-60")}
      >
        <span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </button>
    </div>
  );
}
