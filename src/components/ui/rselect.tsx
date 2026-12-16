"use client";

import { AddNewFooter } from "@/components/ui/add-new-footer";
import * as React from "react";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { Dropdown } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";

/* Premium RepairOX-themed select. Replaces native <select> in ticket
   creation forms. Supports optional search, consistent blue interaction
   states, styled menu (hover/selected highlighting), and creatable mode
   (add new items inline via onAddNew callback).
   
   Dropdown has a fixed max-height and is always scrollable so content
   remains visible regardless of list length. */
export function RSelect({
  value,
  onChange,
  options,
  placeholder = "Select…",
  searchPlaceholder,
  searchable = false,
  menuWidth,
  className,
  onAddNew,
  addLabel,
  alwaysShowAddNew = true,
  required = false,
}: {
  value: string;
  onChange: (v: string) => void;
  /** `badge` = optional right-aligned status chip (e.g. Ninja availability); `badgeClass` = its colour classes. */
  options: { label: string; value: string; swatch?: string; badge?: string; badgeClass?: string }[];
  placeholder?: string;
  /** Placeholder for the in-dropdown search box. Defaults to "Search options…"
   *  (relevant to what the box does — filters this select's options). Pass a
   *  more specific hint when the list has a clear subject. */
  searchPlaceholder?: string;
  searchable?: boolean;
  /** Tailwind width class for the menu panel. Defaults to full trigger width. */
  menuWidth?: string;
  className?: string;
  /** When provided, enables creatable mode — shows "+ Add" option at bottom when query doesn't match exactly. */
  onAddNew?: (name: string) => void;
  /** Custom label for the add-new button. Use "{name}" as placeholder for the query text. Defaults to '+ Add "{name}"'. */
  addLabel?: string;
  /** The add-new action is pinned to the footer of the menu whenever `onAddNew` is given (RepairOX
   *  dropdown standard). Pass `false` only for a list that must never grow from here. If the user has
   *  typed, the query is passed to onAddNew. */
  alwaysShowAddNew?: boolean;
  /** Mandatory field: shows the red "still empty" border until a value is picked. */
  required?: boolean;
}) {
  const [q, setQ] = React.useState("");
  const selected = options.find((o) => o.value === value);
  // An option whose value is "" (e.g. "Select category…", "Skip") is an empty state, not a filled one.
  const isFilled = !!selected && selected.value !== "";
  const filtered = searchable && q.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()))
    : options;

  // Determine whether to show the "Add New" action
  const trimmedQ = q.trim();
  const exactMatch = trimmedQ
    ? options.some((o) => o.label.toLowerCase() === trimmedQ.toLowerCase())
    : true;
  // Show add-new when: onAddNew provided AND (user typed something that doesn't match, OR list is empty and user typed)
  const showAddNew = !!onAddNew && searchable && !!trimmedQ && !exactMatch;
  // Also show add-new when list is completely empty (no options at all) and onAddNew is provided
  const showAddNewEmpty = !!onAddNew && options.length === 0 && !trimmedQ;
  // Opt-in: always pin the add-new action at the bottom, regardless of query
  // or whether the list has items (used for "+ Add Person").
  const showAddNewAlways = !!onAddNew && alwaysShowAddNew;

  return (
    <Dropdown
      align="left"
      width={menuWidth || "w-72"}
      className="block w-full"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          data-filled={String(isFilled)}
          data-required={required ? "true" : undefined}
          aria-expanded={open}
          className={cn(
            "flex h-[34px] w-full items-center justify-between gap-2 rounded-xl border bg-card px-3 text-[13px] transition-all duration-150",
            open
              ? "border-[#4361EE] ring-2 ring-[#4361EE]/15"
              : "border-input hover:border-[#4361EE]/40 hover:bg-[#4361EE]/[0.03]",
            className
          )}
        >
          <span className={cn("flex min-w-0 items-center gap-2 truncate text-left", isFilled ? "rox-filled-text" : "rox-placeholder-text")}>
            {selected?.swatch && (
              <span
                className="h-3 w-3 shrink-0 rounded-full ring-1 ring-inset ring-black/15"
                style={{ backgroundColor: selected.swatch }}
              />
            )}
            <span className="truncate">{selected ? selected.label : placeholder}</span>
            {selected?.badge ? <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ring-inset", selected.badgeClass ?? "bg-muted text-muted-foreground ring-border")}>{selected.badge}</span> : null}
          </span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-180")} />
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          {searchable && (
            <div className="relative mb-1.5 shrink-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={searchPlaceholder || "Search options…"}
                className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-2 text-[13px] focus:border-[#4361EE] focus:outline-none focus:ring-2 focus:ring-[#4361EE]/15"
              />
            </div>
          )}
          <div className="max-h-[200px] min-h-[40px] overflow-y-auto overscroll-contain">
            {filtered.map((o) => {
              const isSelected = o.value === value;
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => { onChange(o.value); setQ(""); close(); }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors",
                    isSelected ? "bg-[#EEF1FD] font-medium text-[#4361EE]" : "hover:bg-[#EEF1FD]/60"
                  )}
                >
                  <span className={cn("grid h-4 w-4 shrink-0 place-items-center", isSelected ? "text-[#4361EE]" : "opacity-0")}>
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  </span>
                  {o.swatch && (
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-inset ring-black/15"
                      style={{ backgroundColor: o.swatch }}
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.badge ? <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ring-1 ring-inset", o.badgeClass ?? "bg-muted text-muted-foreground ring-border")}>{o.badge}</span> : null}
                </button>
              );
            })}
            {filtered.length === 0 && !showAddNew && !showAddNewEmpty && (
              <p className="px-2.5 py-3 text-center text-[12px] text-muted-foreground">No options found</p>
            )}
            {filtered.length === 0 && showAddNewEmpty && (
              <p className="px-2.5 py-2 text-center text-[12px] text-muted-foreground">No items yet. Type to add one.</p>
            )}
          </div>
          {(showAddNew || showAddNewEmpty || showAddNewAlways) && (
            <AddNewFooter
              className="-mx-1.5 -mb-1.5 mt-1.5 w-[calc(100%+0.75rem)] rounded-b-xl"
              label={addLabel
                ? (trimmedQ ? addLabel.replace("{name}", trimmedQ) : addLabel.replace(/\s*[“"']?\{name\}[”"']?/, "").trim() || "Add new")
                : trimmedQ ? `Add "${trimmedQ}"` : "Add new"}
              onClick={() => { onAddNew!(trimmedQ || ""); setQ(""); close(); }}
            />
          )}
        </div>
      )}
    </Dropdown>
  );
}
