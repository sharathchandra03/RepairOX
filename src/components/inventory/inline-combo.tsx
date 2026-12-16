"use client";

import * as React from "react";
import { ChevronDown, Check, Search } from "lucide-react";
import { AddNewFooter } from "@/components/ui/add-new-footer";
import { Dropdown } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";

/* Select with inline creation — pick an existing option or create a new one
   without leaving the page (used for Category & Unit of Measurement). */
export function InlineCombo({
  value,
  onChange,
  options,
  onCreate,
  placeholder = "Select…",
  createLabel = "Create",
  invalid,
  required,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  onCreate: (name: string) => void;
  placeholder?: string;
  createLabel?: string;
  /** Highlight the trigger with a rose border (failed required validation). */
  invalid?: boolean;
  /** Mandatory field: shows the red "still empty" border until a value is picked. */
  required?: boolean;
}) {
  const [q, setQ] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const filtered = options.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase()));
  const exactExists = options.some((o) => o.toLowerCase() === q.trim().toLowerCase());

  return (
    <Dropdown
      width="w-64"
      className="block w-full"
      align="left"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          data-filled={String(!!value)}
          data-required={required ? "true" : undefined}
          className={cn(
            "flex h-[34px] w-full items-center justify-between gap-2 rounded-xl border bg-card px-3 text-[13px] transition",
            open ? "border-[#4361EE] ring-2 ring-[#4361EE]/15" : "border-input hover:border-[#4361EE]/40",
            invalid && !open && "border-rose-400 hover:border-rose-400"
          )}
        >
          <span className={cn("truncate", value ? "rox-filled-text" : "rox-placeholder-text")}>{value || placeholder}</span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
      )}
    >
      {(close) => (
        <div>
          <div className="relative mb-1.5">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={inputRef}
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search or type a new name…"
              onKeyDown={(e) => { if (e.key === "Enter" && q.trim() && !exactExists) { e.preventDefault(); onCreate(q.trim()); onChange(q.trim()); setQ(""); close(); } }}
              className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-2 text-[13px] focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-200/50"
            />
          </div>
          <div className="max-h-56 overflow-y-auto">
            {filtered.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => { onChange(o); setQ(""); close(); }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-muted"
              >
                <span className={cn("grid h-4 w-4 place-items-center", value === o ? "text-[#4361EE]" : "opacity-0")}>
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                </span>
                <span className="truncate">{o}</span>
              </button>
            ))}
            {filtered.length === 0 && q.trim() === "" && (
              <p className="px-2.5 py-3 text-center text-[12px] text-muted-foreground">No options yet</p>
            )}
          </div>
          {/* Footer: always visible, never scrolls away with a long list. */}
          <AddNewFooter
            className="-mx-1.5 -mb-1.5 mt-1.5 w-[calc(100%+0.75rem)] rounded-b-xl"
            label={q.trim() && !exactExists ? `${createLabel} “${q.trim()}”` : createLabel}
            hint={q.trim() && !exactExists ? "Enter ↵" : "type its name above"}
            onClick={() => {
              if (q.trim() && !exactExists) { onCreate(q.trim()); onChange(q.trim()); setQ(""); close(); }
              else inputRef.current?.focus();
            }}
          />
        </div>
      )}
    </Dropdown>
  );
}
