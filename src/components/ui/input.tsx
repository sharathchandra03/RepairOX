"use client";
import { AddNewFooter } from "@/components/ui/add-new-footer";
import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useAnimatedPlaceholder } from "@/hooks/use-animated-placeholder";

/** Optional semantic border accent for a field (idle + hover + focus border).
 *  Used e.g. to colour-distinguish Cost vs Selling inputs. */
export type FieldAccent = "emerald" | "blue" | "rose";

const ACCENT_INPUT: Record<FieldAccent, string> = {
  emerald: "border-emerald-400/70 hover:border-emerald-500 focus:border-emerald-500 focus:ring-emerald-500/15",
  blue: "border-[#4361EE]/60 hover:border-[#4361EE] focus:border-[#4361EE] focus:ring-[#4361EE]/15",
  rose: "border-rose-400/70 hover:border-rose-500 focus:border-rose-500 focus:ring-rose-500/15",
};

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  iconLeft?: React.ReactNode;
  iconRight?: React.ReactNode;
  /** Highlight the field with a rose border (failed required validation). */
  invalid?: boolean;
  /** Semantic colour accent for the border (overrides the default). */
  accent?: FieldAccent;
  /** ANIMATED PLACEHOLDER — a constant prefix (e.g. "Search by ") with the
   *  trailing word typewriter-cycling through `animatedWords`. Overrides the
   *  static `placeholder` while the field is empty + blurred; freezes (prefix +
   *  first word) once focused or filled. Honours prefers-reduced-motion. */
  animatedPrefix?: string;
  animatedWords?: string[];
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, iconLeft, iconRight, invalid, accent, type, animatedPrefix, animatedWords, placeholder, value, defaultValue, onFocus, onBlur, ...props }, ref) => {
    const internalRef = React.useRef<HTMLInputElement>(null);
    const combinedRef = (node: HTMLInputElement | null) => {
      (internalRef as React.MutableRefObject<HTMLInputElement | null>).current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = node;
    };

    // Animate the placeholder only when a prefix + words are supplied. It pauses
    // while the input is focused or already carries a value, so it never
    // distracts mid-search.
    const animate = !!animatedPrefix && !!animatedWords && animatedWords.length > 0;
    const [focused, setFocused] = React.useState(false);
    const hasValue = value != null ? String(value).length > 0 : undefined;
    const animated = useAnimatedPlaceholder({
      prefix: animatedPrefix ?? "",
      words: animatedWords ?? [],
      paused: !animate || focused || (hasValue ?? false),
    });

    return (
      <div className={cn("group relative flex items-center")}>
        {iconLeft && (
          <span className="pointer-events-none absolute left-2.5 inline-flex h-4 w-4 items-center justify-center text-muted-foreground">
            {iconLeft}
          </span>
        )}
        <input
          ref={combinedRef}
          type={type}
          value={value}
          defaultValue={defaultValue}
          placeholder={animate ? animated : placeholder}
          data-filled={value !== undefined && !animate && type !== "search" ? String(value !== null && String(value) !== "") : undefined}
          aria-invalid={invalid || undefined}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          className={cn(
            "flex h-[34px] w-full rounded-xl border border-input bg-card px-3 py-1.5 text-[13px] placeholder:text-muted-foreground transition-all duration-150",
            "hover:border-[#4361EE]/40",
            "focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15 focus:outline-none",
            // Semantic accent border (idle + hover + focus) when requested.
            accent && !invalid && cn("focus:ring-2 focus:outline-none", ACCENT_INPUT[accent]),
            invalid &&
              "border-rose-400 hover:border-rose-400 focus:border-rose-500 focus:ring-rose-500/15",
            // Strip the native number stepper arrows from numeric inputs.
            type === "number" && "no-spinner",
            iconLeft && "pl-9",
            iconRight && "pr-9",
            className
          )}
          {...props}
        />
        {iconRight && (
          <span
            className="absolute right-2.5 inline-flex h-4 w-4 items-center justify-center text-muted-foreground cursor-pointer"
            onClick={() => internalRef.current?.focus()}
          >
            {iconRight}
          </span>
        )}
      </div>
    );
  }
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      data-filled={props.value !== undefined ? String(props.value !== null && String(props.value) !== "") : undefined}
      className={cn(
        "min-h-[80px] w-full rounded-xl border border-input bg-card px-3 py-2 text-[13px] placeholder:text-muted-foreground transition-all duration-150 resize-none",
        "hover:border-[#4361EE]/40",
        "focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15 focus:outline-none",
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";

export const Label = React.forwardRef<HTMLLabelElement, React.LabelHTMLAttributes<HTMLLabelElement>>(
  ({ className, children, ...props }, ref) => {
    // "Name *" → "Name" + a red required star. The star (class rox-req) also tells
    // the field under this label to show the red "still empty" border.
    const star = (txt: string) => <>{txt.replace(/\s*\*\s*$/, "")} <span className="rox-req text-rose-500">*</span></>;
    const content = React.Children.map(children, (c) =>
      typeof c === "string" && /\S\s*\*\s*$/.test(c) ? star(c) : c,
    );
    return (
      <label ref={ref} className={cn("rox-field-label text-xs font-semibold tracking-wide", className)} {...props}>{content}</label>
    );
  }
);
Label.displayName = "Label";

const ACCENT_SELECT: Record<FieldAccent, { idle: string; open: string }> = {
  emerald: { idle: "border-emerald-400/70 hover:border-emerald-500", open: "border-emerald-500 ring-2 ring-emerald-500/15" },
  blue: { idle: "border-[#4361EE]/60 hover:border-[#4361EE]", open: "border-[#4361EE] ring-2 ring-[#4361EE]/15" },
  rose: { idle: "border-rose-400/70 hover:border-rose-500", open: "border-rose-500 ring-2 ring-rose-500/15" },
};

interface SelectProps {
  value?: string;
  defaultValue?: string;
  onChange?: (e: { target: { value: string } }) => void;
  options: { label: string; value: string }[];
  className?: string;
  placeholder?: string;
  /** Mandatory field: shows a red * after the placeholder. */
  required?: boolean;
  id?: string;
  disabled?: boolean;
  /** Semantic colour accent for the border (overrides the default). */
  accent?: FieldAccent;
  /** Pins a "+ Add …" action to the footer of the menu (always visible, even on a long list).
   *  Pass it for every dropdown whose list can grow (RepairOX dropdown standard). */
  onAddNew?: () => void;
  /** Footer label, e.g. "Add supplier". Defaults to "Add new". */
  addLabel?: string;
}
export function Select({ value, defaultValue, onChange, options, className, placeholder, disabled, accent, onAddNew, addLabel, required }: SelectProps) {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [internalValue, setInternalValue] = React.useState(defaultValue || "");
  const currentValue = value !== undefined ? value : internalValue;
  const ref = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const selected = options.find((o) => o.value === currentValue);
  // An option whose value is "" (e.g. "Select category…", "Skip") is an empty state, not a filled one.
  const isFilled = !!selected && selected.value !== "";

  // The dropdown panel is rendered in a portal with FIXED positioning so it's
  // never clipped by a scrolling/overflow-hidden ancestor (e.g. inside a modal
  // or drawer body). It also flips upward when there isn't enough room below.
  const [pos, setPos] = React.useState<{ left: number; width: number; top?: number; bottom?: number }>({ left: 0, width: 0 });

  React.useEffect(() => { setMounted(true); }, []);

  const updatePosition = React.useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom;
    const openUp = spaceBelow < 260 && r.top > spaceBelow;
    setPos({
      left: r.left,
      width: r.width,
      top: openUp ? undefined : r.bottom + 4,
      bottom: openUp ? window.innerHeight - r.top + 4 : undefined,
    });
  }, []);

  // Recompute position when opening, and keep it aligned on scroll/resize.
  React.useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [open, updatePosition]);

  // NOTE: outside-click closing is handled by the portal backdrop below.
  // We must NOT add a document "mousedown" listener that closes when the click
  // target is outside the trigger wrapper `ref` — the dropdown panel is
  // portalled to <body>, so such a listener treats a click on an option as
  // "outside" and closes the panel on mousedown, BEFORE the option's onClick
  // can fire. That was the bug where filters never got selected. Close instead
  // on Escape (keyboard) and via the backdrop (pointer).
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen(!open)}
        data-filled={String(isFilled)}
        data-required={required ? "true" : undefined}
        aria-expanded={open}
        className={cn(
          "flex h-11 w-full items-center justify-between gap-2 rounded-xl border bg-card px-3.5 text-sm transition-all duration-150",
          accent
            ? (open ? ACCENT_SELECT[accent].open : ACCENT_SELECT[accent].idle)
            : (open ? "border-[#4361EE] ring-2 ring-[#4361EE]/15" : "border-input hover:border-[#4361EE]/40"),
          disabled && "cursor-not-allowed opacity-50 hover:border-input",
          className
        )}
      >
        <span className={cn("truncate text-left", isFilled ? "rox-filled-text" : "rox-placeholder-text")}>
          {selected ? selected.label : (placeholder || "Select…")}{required && !isFilled && <span className="rox-req ml-0.5 not-italic text-rose-500">*</span>}
        </span>
        <span className={cn("text-muted-foreground transition-transform duration-200", open && "rotate-180")}>▾</span>
      </button>
      {mounted && open && createPortal(
        <>
          {/* Invisible click-catcher so clicking OUTSIDE the panel closes it.
              Uses onClick (not onMouseDown) so it can never preempt an option's
              own click handler. */}
          <div className="fixed inset-0 z-[10040]" onClick={() => setOpen(false)} />
          <div
            style={{ left: pos.left, width: Math.max(pos.width, 160), top: pos.top, bottom: pos.bottom }}
            className="fixed z-[10041] flex max-h-72 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-[0_20px_50px_-12px_rgba(20,30,80,0.35)]"
          >
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
            {options.map((o) => {
              const isSelected = o.value === currentValue;
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => { setInternalValue(o.value); onChange?.({ target: { value: o.value } }); setOpen(false); }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors",
                    isSelected ? "bg-[#EEF1FD] font-medium text-[#4361EE]" : "hover:bg-[#EEF1FD]/60"
                  )}
                >
                  <span className={cn("text-[#4361EE]", isSelected ? "opacity-100" : "opacity-0")}>✓</span>
                  <span className="truncate">{o.label}</span>
                </button>
              );
            })}
            </div>
            {onAddNew && <AddNewFooter label={addLabel || "Add new"} onClick={() => { setOpen(false); onAddNew(); }} />}
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

/** Numeric input that avoids leading-zero issues.
 *  Shows empty while editing; commits number on blur. */
export function NumericInput({
  value,
  onChange,
  min,
  className,
  iconLeft,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  iconLeft?: React.ReactNode;
}) {
  const [raw, setRaw] = React.useState<string>(value === 0 ? "" : String(value));
  const [focused, setFocused] = React.useState(false);

  // Sync external value changes when not focused
  React.useEffect(() => {
    if (!focused) setRaw(value === 0 ? "" : String(value));
  }, [value, focused]);

  return (
    <div className="group relative flex items-center">
      {iconLeft && (
        <span className="pointer-events-none absolute left-2.5 inline-flex h-4 w-4 items-center justify-center text-muted-foreground">
          {iconLeft}
        </span>
      )}
      <input
        data-filled={String(value !== 0)}
        {...props}
        type="text"
        inputMode="numeric"
        value={focused ? raw : (value === 0 ? "0" : String(value))}
        onFocus={(e) => {
          setFocused(true);
          setRaw(value === 0 ? "" : String(value));
          e.target.select();
        }}
        onChange={(e) => {
          const v = e.target.value.replace(/[^0-9.]/g, "");
          setRaw(v);
          const n = parseFloat(v);
          onChange(isNaN(n) ? 0 : (min !== undefined ? Math.max(min, n) : n));
        }}
        onBlur={() => {
          setFocused(false);
          if (raw === "" || raw === ".") onChange(min ?? 0);
        }}
        className={cn(
          "flex h-11 w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm placeholder:text-muted-foreground transition",
          "focus:border-brand-400 focus:ring-2 focus:ring-brand-200/40 focus:outline-none",
          iconLeft && "pl-9",
          className
        )}
      />
    </div>
  );
}
