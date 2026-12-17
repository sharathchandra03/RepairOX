"use client";

/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Quick Lead Capture flow (create + edit).

   A compact, three-stage guided flow optimised for Sales — much faster than
   the Excel sheet, and shorter than Create Ticket / Create Invoice:

     Stage 1  Quick Capture      — register the lead in seconds
     Stage 2  Qualification      — device / issue / estimate (all optional)
     Stage 3  Contact & Result   — follow-up + outcome (context-sensitive)

   Categorical fields use DB-backed configurable dropdowns (from Settings);
   descriptive fields stay free-text / numeric. The same component powers both
   "Add Lead" and "Edit Lead" — one structured form, no duplicate systems.
   ────────────────────────────────────────────────────────────────────────── */

import { AddDeviceButton, DeviceNumberChip, EditingBadge, EditingFlash } from "@/components/common/device-cards";
import { BACK_TONE_CLASS } from "@/components/common/back-pill";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { createPortal } from "react-dom";
import {
  X, Check, ChevronRight, ChevronLeft, UserPlus, Search, Plus,
  ClipboardList, CalendarClock, AlertCircle, ChevronDown, MapPin, Store, UserCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { DateTimeField } from "@/components/ui/date-time-picker";
import { useLeads } from "@/lib/leads-context";
import { useSession } from "@/lib/use-session";
import { usePermissions } from "@/lib/permissions-context";
import { useStore } from "@/lib/store";
import { useStoreContext } from "@/lib/store-context";
import { useLeadStoreMode } from "@/lib/lead-store-mode";
import { CAP, allow } from "@/lib/capabilities";
import {
  emptyLeadDraft, validateLead, needsFollowUp, monthFromDate,
  isNotContactedStatus, isNoResponseStatus, suggestPartCategory, emptyLeadDevice, statusRequiresFollowUp, followUpNounForStatus,
  findActiveOwnedLead,
  type Lead, type LeadDraft, type LeadFieldKey, type LeadDevice,
} from "@/lib/leads-data";
import { isNotQualified, isQualifiedValue } from "@/lib/lead-workflow";
import { AgentPicker, DeviceCatalogPicker, type DeviceSelection } from "@/components/leads/lead-form-fields";
import { CustomerPicker } from "@/components/common/customer-picker";
import { CustomerIdentityLookup } from "@/components/common/customer-identity-lookup";
import { toast } from "@/components/ui/toaster";
import { RepeatEnquiryNotice, type RepeatState } from "@/components/leads/search/repeat-enquiry-notice";
import { findOrCreateCustomer } from "@/lib/customer-service";
import type { Customer } from "@/lib/customer-data";
import { normalizeCustomerPhone, normalizeCustomerEmail } from "@/lib/customer-data";
import { IssueSelector } from "@/components/common/issue-selector";
import { LocationPicker } from "@/components/leads/location-picker";
import { leadNatureGlyph } from "@/components/leads/lead-pills";
import { cn } from "@/lib/utils";

/* ─── Configurable select (searchable, options from Settings) ─────────── */

function ConfigurableSelect({
  field, value, onChange, placeholder, extra = [], invalid, options, labelFor,
  glyphFor, allowCustom = false,
}: {
  /** Lead-options field; omit when passing an explicit `options` list. */
  field?: LeadFieldKey;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** Extra values merged in (e.g. live staff for agent fields, or the lead's
   *  own saved-but-archived value so it still shows). */
  extra?: string[];
  invalid?: boolean;
  /** Explicit option values (bypasses lead options) — e.g. a DB store list. */
  options?: string[];
  /** Map an option value to a display label (e.g. store id → store name). */
  labelFor?: (value: string) => string;
  /** Optional leading emoji glyph for a value (e.g. Lead Nature 🔥/🌤️/❄️),
   *  shown in the trigger and the option rows. Presentation only — the stored
   *  value stays the plain configurable label. */
  glyphFor?: (value: string) => string;
  /** When true the control becomes a typeable combobox: the agent can type a
   *  free value (saved as-is) AND pick from existing options. Used by Region so
   *  a lead outside the configured list can still be captured + filtered. */
  allowCustom?: boolean;
}) {
  const { optionsFor } = useLeads();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number }>({ left: 0, width: 0 });
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  const label = (v: string) => (labelFor ? labelFor(v) : v);

  const values = useMemo(() => {
    const base = options ?? (field ? optionsFor(field).map((o) => o.value) : []);
    const merged = Array.from(new Set([...extra, ...base].filter(Boolean)));
    // Keep the currently-selected value visible even if archived.
    if (value && !merged.includes(value)) merged.unshift(value);
    return merged;
  }, [options, optionsFor, field, extra, value]);

  // In combobox mode the typed input IS the query; otherwise it's the in-panel
  // search box. A free-typed value that doesn't match any existing option is
  // offered as a "Use …" row so the agent can save a region outside the list.
  const q = (allowCustom ? value : query).trim();
  const filtered = q
    ? values.filter((v) => label(v).toLowerCase().includes(q.toLowerCase()))
    : values;
  const showCustomRow =
    allowCustom && !!q && !values.some((v) => label(v).toLowerCase() === q.toLowerCase());

  // Position the portal panel from the trigger's rect; flip up when there's not
  // enough room below so long lists never get clipped by the modal edge.
  const place = () => {
    const el = (allowCustom ? wrapRef.current : triggerRef.current);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - r.bottom;
    const openUp = spaceBelow < 280 && r.top > spaceBelow;
    setPos(openUp
      ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 4 }
      : { left: r.left, width: r.width, top: r.bottom + 4 });
  };

  const toggle = () => {
    if (!open) { place(); scrollTriggerIntoView(triggerRef.current); }
    setOpen((o) => !o);
  };
  const close = () => { setOpen(false); setQuery(""); };

  // Keep the panel glued to the trigger while the modal body scrolls/resizes.
  useEffect(() => {
    if (!open) return;
    const onReflow = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return;
      place();
    };
    window.addEventListener("scroll", onReflow, true);
    window.addEventListener("resize", onReflow);
    return () => {
      window.removeEventListener("scroll", onReflow, true);
      window.removeEventListener("resize", onReflow);
    };
  }, [open]);

  return (
    <>
      {allowCustom ? (
        /* Typeable combobox — type a free value (saved as-is) or pick an
           existing option from the suggestions below. */
        <div
          ref={wrapRef}
          data-filled={String(!!value)}
          className={cn(
            "flex h-[38px] w-full items-center gap-2 rounded-xl border bg-card px-3 text-[13px] transition-all",
            open ? "border-[#4361EE] ring-2 ring-[#4361EE]/15" : invalid ? "border-rose-300" : "border-input hover:border-[#4361EE]/40",
          )}
        >
          <input
            ref={inputRef}
            type="text"
            value={value}
            onChange={(e) => { onChange(e.target.value); if (!open) { place(); setOpen(true); } }}
            onFocus={() => { place(); setOpen(true); }}
            placeholder={placeholder || "Type or pick…"}
            className="min-w-0 flex-1 bg-transparent outline-none !shadow-none focus-visible:!shadow-none placeholder:text-muted-foreground"
          />
          <span className="flex shrink-0 items-center gap-1">
            {value && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear selection"
                onClick={(e) => { e.stopPropagation(); onChange(""); close(); inputRef.current?.focus(); }}
                className="grid h-5 w-5 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-rose-50 hover:text-rose-500"
              >
                <X className="h-3.5 w-3.5" />
              </span>
            )}
            <button
              type="button"
              tabIndex={-1}
              aria-label="Toggle options"
              onClick={() => { if (!open) { place(); setOpen(true); inputRef.current?.focus(); } else close(); }}
            >
              <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", open && "rotate-180")} />
            </button>
          </span>
        </div>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={toggle}
          data-filled={String(!!value)}
          className={cn(
            "flex h-[38px] w-full items-center justify-between gap-2 rounded-xl border bg-card px-3 text-[13px] transition-all",
            open ? "border-[#4361EE] ring-2 ring-[#4361EE]/15" : invalid ? "border-rose-300" : "border-input hover:border-[#4361EE]/40",
          )}
        >
          <span className={cn("flex min-w-0 items-center gap-1.5 text-left", value ? "rox-filled-text" : "rox-placeholder-text")}>
            {value && glyphFor && <span className="shrink-0 leading-none">{glyphFor(value)}</span>}
            <span className="truncate">{value ? label(value) : (placeholder || "Select…")}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {value && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Clear selection"
                onClick={(e) => { e.stopPropagation(); onChange(""); close(); }}
                className="grid h-5 w-5 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-rose-50 hover:text-rose-500"
              >
                <X className="h-3.5 w-3.5" />
              </span>
            )}
            <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", open && "rotate-180")} />
          </span>
        </button>
      )}
      {mounted && open && createPortal(
        <>
          <div className="fixed inset-0 z-[10040]" onClick={close} />
          <div
            ref={panelRef}
            data-lead-popover-open="true"
            style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}
            className="fixed z-[10041] overflow-hidden rounded-xl border border-border bg-card shadow-[0_20px_50px_-12px_rgba(20,30,80,0.35)]"
          >
            {!allowCustom && values.length > 6 && (
              <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
                <Search className="h-3.5 w-3.5 text-muted-foreground" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search options…"
                  className="w-full bg-transparent text-[13px] outline-none !shadow-none focus-visible:!shadow-none placeholder:text-muted-foreground"
                />
              </div>
            )}
            <div className="max-h-56 overflow-y-auto p-1">
              {!allowCustom && value && (
                <button type="button" onClick={() => { onChange(""); close(); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-muted-foreground hover:bg-muted">
                  <X className="h-3 w-3" /> Clear
                </button>
              )}
              {/* Free-typed value that isn't an existing option — offer to keep it. */}
              {showCustomRow && (
                <button
                  type="button"
                  onClick={() => close()}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#4361EE] hover:bg-[#EEF1FD]/60"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="truncate">Use “{q}”</span>
                </button>
              )}
              {filtered.length === 0 && !showCustomRow && (
                <p className="px-2.5 py-3 text-center text-[12px] text-muted-foreground">
                  {allowCustom ? "Type a region, or add options in Settings." : options ? "No matches." : "No options. Add them in Settings."}
                </p>
              )}
              {filtered.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => { onChange(v); close(); }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors",
                    v === value ? "bg-[#EEF1FD] font-medium text-[#4361EE]" : "hover:bg-[#EEF1FD]/60",
                  )}
                >
                  <Check className={cn("h-3.5 w-3.5 text-[#4361EE]", v === value ? "opacity-100" : "opacity-0")} />
                  {glyphFor && <span className="shrink-0 leading-none">{glyphFor(v)}</span>}
                  <span className="truncate">{label(v)}</span>
                </button>
              ))}
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

/* ─── Lead qualification pill (segmented Qualified / Not Qualified) ───────
   A compact rounded pill selector that replaces the old "Lead Category"
   dropdown. It resolves the ACTUAL configured `qualification` option values
   (so the saved value still satisfies the `isQualifiedValue` / `isNotQualified`
   gate), falling back to the canonical "Qualified Lead" / "Not Qualified Lead"
   labels when the org hasn't configured them. Default is Qualified. */
function QualificationPill({
  value, onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const { optionsFor } = useLeads();
  // Map the pill's two buckets to the org's configured option values so the
  // stored value stays a real configurable label (never a hard-coded string
  // that Settings can't rename). Fall back to the canonical labels.
  const opts = optionsFor("qualification").map((o) => o.value).filter(Boolean);
  const qualifiedValue = opts.find((v) => isQualifiedValue(v)) || "Qualified Lead";
  const notQualifiedValue = opts.find((v) => isNotQualified(v)) || "Not Qualified Lead";

  // Default (empty) reads as Qualified so a brand-new lead is Qualified.
  const selectedNotQualified = isNotQualified(value);
  const active: "q" | "nq" = selectedNotQualified ? "nq" : "q";

  const Seg = ({ id, label, val }: { id: "q" | "nq"; label: string; val: string }) => (
    <button
      type="button"
      onClick={() => onChange(val)}
      aria-pressed={active === id}
      className={cn(
        "whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-semibold leading-none transition",
        active === id
          ? id === "nq"
            ? "bg-rose-500 text-white shadow-sm"
            : "bg-[#4361EE] text-white shadow-sm"
          : "text-zinc-600 hover:text-zinc-900",
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="inline-flex items-center gap-0.5 rounded-full border border-input bg-muted/50 p-0.5">
      <Seg id="q" label="Qualified" val={qualifiedValue} />
      <Seg id="nq" label="Not Qualified" val={notQualifiedValue} />
    </div>
  );
}

/** Gently scroll the modal body so the just-focused control is comfortably in
 *  view (used when a dropdown near the bottom is opened). */
function scrollTriggerIntoView(el: HTMLElement | null) {
  if (!el) return;
  requestAnimationFrame(() => {
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

/* ─── Field primitives ────────────────────────────────────────────────── */

function Field({ label, required, error, children, className }: { label: string; required?: boolean; error?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="flex items-center gap-1 text-[12px] font-medium text-zinc-700">
        {label}
        {required && <span className="rox-req text-rose-500">*</span>}
      </label>
      {children}
      {error && <p className="flex items-center gap-1 text-[11px] font-medium text-rose-600"><AlertCircle className="h-3 w-3" /> {error}</p>}
    </div>
  );
}

const inputCls = (invalid?: boolean) =>
  cn(
    // RepairOX Design System v2 canonical field border: `border-input` idle
    // (a touch darker than --border — colour, not thickness), brand-blue focus.
    "h-[38px] w-full rounded-xl border bg-card px-3 text-[13px] outline-none transition-all placeholder:text-muted-foreground",
    invalid ? "border-rose-300 focus:border-rose-400 focus:ring-2 focus:ring-rose-200/40" : "border-input hover:border-[#4361EE]/40 focus:border-[#4361EE] focus:ring-2 focus:ring-[#4361EE]/15",
  );

/* ─── One device card (repeatable in Step 3) ──────────────────────────────
   A self-contained unit capturing ONE device: model + repair/part category +
   issue + estimate/discount. Identical controls to the old single-device form,
   so the sales agent learns nothing new — adding a card just repeats it. */
function DeviceCard({
  index, total, device, expanded, onToggle, onChange, onRemove, invalidEstimate, invalidDiscount,
}: {
  index: number;
  total: number;
  device: LeadDevice;
  /** Whether this card is expanded (full form) or collapsed (summary). */
  expanded: boolean;
  /** Toggle expand/collapse (only meaningful when total > 1). */
  onToggle: () => void;
  onChange: (patch: Partial<LeadDevice>) => void;
  onRemove: () => void;
  invalidEstimate?: boolean;
  invalidDiscount?: boolean;
}) {
  const { optionsFor, fieldTitle: ft } = useLeads();
  const selection: DeviceSelection = {
    categoryId: device.categoryId, brandId: device.brandId, modelId: device.modelId, label: device.label,
  };
  // When collapsed we show a one-line summary of what's captured.
  const issues = (device.issue || "").split(",").map((s) => s.trim()).filter(Boolean);
  const summaryBits = [device.subCategory, device.category].filter(Boolean).join(" · ");
  const money = (n: number | null) => (n == null ? null : `₹${Number(n).toLocaleString("en-IN")}`);
  // A card is collapsible only in multi-device mode.
  const collapsible = total > 1;

  return (
    <div className={cn("relative overflow-hidden rounded-xl border bg-muted/20 transition-colors", expanded ? "border-[#4361EE]/30" : "border-border")}>
      {/* One-shot ring when this device is opened for editing */}
      {collapsible && expanded && <EditingFlash />}
      {/* Header — click to expand/collapse when there are multiple devices. */}
      <div
        className={cn(
          "flex items-center justify-between gap-2 px-4 py-3",
          collapsible && "cursor-pointer select-none",
          collapsible && !expanded && "hover:bg-muted/40",
          collapsible && expanded && "bg-gradient-to-r from-[#EEF1FD] to-transparent",
        )}
        onClick={collapsible ? onToggle : undefined}
        role={collapsible ? "button" : undefined}
        aria-expanded={collapsible ? expanded : undefined}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <DeviceNumberChip index={index} className="h-6 w-6 text-[10px]" />
          {collapsible && !expanded ? (
            /* Collapsed summary: device name + repair/part + issues + estimate */
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-[13px] font-semibold text-zinc-800">{device.label || "New device"}</span>
              <span className="truncate text-[11.5px] text-muted-foreground">
                {summaryBits || "Not set"}
                {issues.length > 0 && <> · {issues.length} issue{issues.length > 1 ? "s" : ""}</>}
              </span>
            </span>
          ) : (
            <>
              <span className={cn("text-[11px] font-semibold uppercase tracking-wider", total > 1 ? "text-[#3351E0]" : "text-muted-foreground")}>
                {total > 1 ? `Device ${index + 1}` : "Device"}
              </span>
              {total > 1 && <EditingBadge />}
            </>
          )}
        </span>

        <span className="flex shrink-0 items-center gap-1">
          {collapsible && !expanded && money(device.estimate) && (
            <span className="mr-1 text-[12.5px] font-semibold text-zinc-700 tnum">{money(device.estimate)}</span>
          )}
          {total > 1 && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onRemove(); }}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 transition hover:bg-rose-50"
            >
              <X className="h-3.5 w-3.5" /> Remove
            </button>
          )}
          {collapsible && (
            <span className="grid h-6 w-6 place-items-center text-muted-foreground">
              <ChevronDown className={cn("h-4 w-4 transition-transform duration-200", expanded && "rotate-180")} />
            </span>
          )}
        </span>
      </div>

      {/* Body — smooth height + fade expand/collapse. */}
      <AnimatePresence initial={false}>
        {(expanded || !collapsible) && (
          <motion.div
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            style={{ overflow: "hidden" }}
          >
            <div className="space-y-4 px-4 pb-4">
              <Field label={ft("device")}>
                <DeviceCatalogPicker
                  value={selection}
                  onChange={(next) => onChange({ categoryId: next.categoryId, brandId: next.brandId, modelId: next.modelId, label: next.label })}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={ft("subCategory")}>
                  <ConfigurableSelect
                    field="subCategory"
                    value={device.subCategory ?? ""}
                    onChange={(v) => {
                      // Auto-suggest the matching Part Category by keyword from the
                      // org's own options; the user may still change it afterwards.
                      const partOptions = optionsFor("category").map((o) => o.value);
                      const suggested = suggestPartCategory(v, partOptions);
                      onChange({ subCategory: v, ...(suggested ? { category: suggested } : {}) });
                    }}
                    placeholder="Display / Glass / Battery / …"
                  />
                </Field>
                <Field label={ft("category")}>
                  <ConfigurableSelect field="category" value={device.category ?? ""} onChange={(v) => onChange({ category: v })} placeholder="Screen / Battery / …" />
                </Field>
              </div>
              <Field label="Issue">
                <IssueSelector
                  value={device.issue ?? ""}
                  onChange={(v) => onChange({ issue: v })}
                  placeholder="Search or add issues…"
                  pillClassName="py-0.5"
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Estimate (pipeline value)" error={invalidEstimate ? "Enter a valid amount." : undefined}>
                  <div className={cn(
                    "flex h-[42px] overflow-hidden rounded-full border bg-gradient-to-r from-emerald-50 to-white shadow-[0_1px_2px_rgba(16,185,129,0.12)] transition focus-within:ring-2",
                    invalidEstimate ? "border-rose-400 focus-within:ring-rose-200" : "border-emerald-300 focus-within:border-emerald-500 focus-within:ring-emerald-200/70",
                  )}>
                    <span className="grid w-12 shrink-0 place-items-center bg-gradient-to-br from-emerald-500 to-emerald-600 text-[17px] font-extrabold leading-none text-white">₹</span>
                    <input className="min-w-0 flex-1 bg-transparent px-3.5 text-[15px] font-bold tabular-nums text-emerald-900 outline-none placeholder:text-emerald-700/40" value={device.estimate ?? ""} onChange={(e) => onChange({ estimate: e.target.value === "" ? null : Number(e.target.value.replace(/[^0-9.]/g, "")) })} placeholder="0" inputMode="decimal" />
                  </div>
                </Field>
                <Field label="Discount" error={invalidDiscount ? "Enter a valid amount." : undefined}>
                  <div className={cn(
                    "flex h-[42px] overflow-hidden rounded-full border bg-gradient-to-r from-amber-50 to-white shadow-[0_1px_2px_rgba(245,158,11,0.14)] transition focus-within:ring-2",
                    invalidDiscount ? "border-rose-400 focus-within:ring-rose-200" : "border-amber-300 focus-within:border-amber-500 focus-within:ring-amber-200/70",
                  )}>
                    <button type="button"
                      onClick={() => onChange({ discountType: device.discountType === "percent" ? "amount" : "percent" })}
                      className="grid w-12 shrink-0 place-items-center bg-gradient-to-br from-amber-400 to-orange-500 text-[17px] font-extrabold leading-none text-white transition hover:brightness-105 active:scale-95"
                      title="Click to switch between ₹ amount and % discount">
                      {device.discountType === "percent" ? "%" : "₹"}
                    </button>
                    <input className="min-w-0 flex-1 bg-transparent px-3.5 text-[15px] font-bold tabular-nums text-amber-900 outline-none placeholder:text-amber-700/40" value={device.discount ?? ""} onChange={(e) => onChange({ discount: e.target.value === "" ? null : Number(e.target.value.replace(/[^0-9.]/g, "")) })} placeholder="0" inputMode="decimal" />
                  </div>
                </Field>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─── Stage config ────────────────────────────────────────────────────── */

const STAGES = [
  { id: 1, label: "Customer",      hint: "Who + how to reach" },
  { id: 2, label: "Lead Details",  hint: "Source, mode, agent" },
  { id: 3, label: "Device & Issue", hint: "Device, estimate" },
  { id: 4, label: "Status & Assignment", hint: "Status, priority, store" },
];

/* Subtle horizontal slide + fade for step transitions. `custom` is the
   direction (+1 forward / -1 back): the entering step comes from the side we're
   moving toward, the exiting step leaves the opposite way. No bounce/spring. */
const STEP_TRANSITION = { duration: 0.22, ease: [0.4, 0, 0.2, 1] as const };

/* ─── Main flow ───────────────────────────────────────────────────────── */

/** Identity-only prefill for a NEW lead (search "Create Lead" / "New Lead for
 *  this customer"). `customerId` links the Customer Master record; the lead's
 *  Sales Agent / owner is NEVER taken from it (Customer Identity ≠ Sales
 *  Attribution). */
export interface LeadPrefill { customerId?: string; phone?: string; email?: string; name?: string }

export function LeadCaptureFlow({
  open, onClose, editLead, onSaved, prefill,
}: {
  open: boolean;
  onClose: () => void;
  /** When provided, the flow edits this lead instead of creating a new one. */
  editLead?: Lead | null;
  onSaved?: (lead: Lead) => void;
  prefill?: LeadPrefill | null;
}) {
  if (!open) return null;
  return <FlowInner onClose={onClose} editLead={editLead} onSaved={onSaved} prefill={prefill} />;
}


function FlowInner({ onClose, editLead, onSaved, prefill }: { onClose: () => void; editLead?: Lead | null; onSaved?: (lead: Lead) => void; prefill?: LeadPrefill | null }) {
  const { leads, addLead, updateLead, currentUserIsSalesAgent, isEligibleSalesAgent, salesAgentsReady, salesAgentsFor, canChangeLeadOwner, canReassignAgents, scheduleFollowUp, openFollowUpsByLead, optionsFor, fieldTitle: ft, isFieldHidden } = useLeads();
  const { id: currentUserId, name: currentUserName } = useSession();
  const { can, currentUser } = usePermissions();
  const { customers, addCustomer } = useStore();
  const { activeStoreId, getStore } = useStoreContext();
  // Lead Management Store Mode governs how the lead's store is chosen:
  //   • SINGLE — forced to the org's Default Lead Store; the picker is hidden.
  //   • MULTI  — the user selects from their authorized stores.
  const leadMode = useLeadStoreMode();
  const isEdit = !!editLead;
  const canSaveLead = isEdit ? allow(can, CAP.lead.edit) : allow(can, CAP.lead.create);
  // Who may pick the OWNER: first assignment needs CAP.lead.assign; changing an
  // existing owner needs CAP.lead.reassign. Without it the owner is locked
  // (a Sales Agent creating a lead owns it). The DB guard enforces the same.
  const canPickOwner = isEdit && editLead
    ? canChangeLeadOwner(editLead)
    : allow(can, CAP.lead.assign);
  const canPickFollowUpAgent = allow(can, CAP.lead.followup);
  // Lead Reassignment access: without it the owner (on an existing lead) and the
  // follow-up agent stay VISIBLE but locked, with a "No access" marker.
  const ownerLockedByAccess = isEdit && !!editLead?.assignedTo && !canReassignAgents;
  const followUpLockedByAccess = !canReassignAgents;

  const [stage, setStage] = useState(1);
  const [dir, setDir] = useState(1);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  // Review is NOT a step in the flow — it is a view-only overlay opened from a
  // highlighted pill at the top. It never participates in Next/Previous.
  const [reviewOpen, setReviewOpen] = useState(false);

  /* Location unit field — its placeholder cycles one word per second so the
     user sees each accepted format (Building name → House no → Street name). */
  const UNIT_PLACEHOLDERS = ["Building name", "House no", "Street name"];
  const [unitPlaceholderIdx, setUnitPlaceholderIdx] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setUnitPlaceholderIdx((i) => (i + 1) % UNIT_PLACEHOLDERS.length), 1000);
    return () => clearInterval(t);
  }, []);

  /* Follow-Up due instant (date + EXACT time) as an ISO string. This precise
     instant is what drives the datetime-accurate follow-up notification: on
     save we call scheduleFollowUp({ dueAt }) with it. Seeded on edit from the
     lead's open follow-up (its scheduled_at), else from the flat followUpDate. */
  const [followUpDueAt, setFollowUpDueAt] = useState<string>(() => {
    if (editLead) {
      const open = openFollowUpsByLead.get(editLead.id);
      if (open?.dueAt) return open.dueAt;
      if (editLead.followUpDate) { const d = new Date(`${editLead.followUpDate}T09:00:00`); if (!isNaN(d.getTime())) return d.toISOString(); }
    }
    return "";
  });

  /* ── Single coherent draft state (survives all step changes) ── */
  const [draft, setDraft] = useState<LeadDraft>(() => {
    if (editLead) {
      const { id, leadNo, date, time, month, createdAt, updatedAt, ...rest } = editLead;
      return rest;
    }
    // New lead: the logged-in user becomes the default OWNER only when they are
    // an eligible Sales Agent for this store (IVR / phone capture — no need to
    // search for yourself). Owners/managers who aren't Sales Agents pick one.
    // The lead's STORE comes from the Lead Store Mode:
    //   • SINGLE — the configured Default Lead Store (never the active store);
    //   • MULTI  — the active store, else the creator's home store.
    // leadStoreForNewLead already encodes this (the DB guard enforces the same).
    const storeId = leadMode.leadStoreForNewLead || activeStoreId || currentUser?.branchId || "";
    const selfIsAgent = !!currentUserId && currentUserIsSalesAgent(storeId || null);
    return {
      ...emptyLeadDraft(selfIsAgent ? currentUserName || "" : ""),
      assignedTo: selfIsAgent ? currentUserId || "" : "",
      assignedToName: selfIsAgent ? currentUserName || "" : "",
      branchId: storeId,
      // Raw identity prefill (a customer link is applied by an effect below once
      // the Customer Master is available). Owner is deliberately untouched.
      ...(prefill?.name ? { name: prefill.name } : {}),
      ...(prefill?.phone ? { number: prefill.phone } : {}),
      ...(prefill?.email ? { email: prefill.email } : {}),
    };
  });

  // Lead Store Mode may resolve AFTER the form opens (org settings load async).
  // For a NEW lead in SINGLE mode, keep the draft's store locked to the
  // configured Default Lead Store — the agent never picks it, and it must be
  // correct before Save (the owner is validated against it). Never touches an
  // existing lead's historical store on edit.
  useEffect(() => {
    if (isEdit || !leadMode.ready || !leadMode.isSingle) return;
    const forced = leadMode.leadStoreForNewLead;
    if (forced && draft.branchId !== forced) {
      setDraft((d) => ({ ...d, branchId: forced }));
    }
  }, [isEdit, leadMode.ready, leadMode.isSingle, leadMode.leadStoreForNewLead, draft.branchId]);

  // The Sales Agent directory may finish loading after the form opens — apply
  // the self-default once, only if nobody has been picked yet.
  const selfDefaultApplied = useRef(false);
  useEffect(() => {
    if (isEdit || selfDefaultApplied.current || !salesAgentsReady) return;
    selfDefaultApplied.current = true;
    if (!draft.assignedTo && currentUserId && currentUserIsSalesAgent(draft.branchId || null)) {
      setDraft((d) => ({ ...d, assignedTo: currentUserId, assignedToName: currentUserName || "", agent: currentUserName || "" }));
    }
  }, [isEdit, salesAgentsReady, currentUserId, currentUserName, currentUserIsSalesAgent, draft.assignedTo, draft.branchId]);

  const set = <K extends keyof LeadDraft>(key: K, val: LeadDraft[K]) => setDraft((d) => ({ ...d, [key]: val }));
  const hasPin = draft.locationLat != null && draft.locationLng != null;

  /* ── Default Lead Stage from LIVE options (new leads only) ──
     We no longer hard-code "New Lead" as the default status (so deleting that
     option in Settings actually sticks). Instead a brand-new lead gets the
     org's FIRST active "status" option — matching the configured list. If the
     list is empty, the stage simply stays blank. Applied once, only when
     nothing has been picked yet. */
  const statusDefaultApplied = useRef(false);
  useEffect(() => {
    if (isEdit || statusDefaultApplied.current) return;
    const opts = optionsFor("status").map((o) => o.value).filter(Boolean);
    if (opts.length === 0) return;
    statusDefaultApplied.current = true;
    if (!draft.status) set("status", opts[0]);
  }, [isEdit, optionsFor, draft.status]);

  /* ── Default qualification = Qualified (new leads only) ──
     The qualification pill lives in Device & Issue and defaults to Qualified.
     Seed the draft with the org's configured "qualified" value (fallback
     "Qualified Lead") once, only when nothing has been chosen — so a brand-new
     lead carries a real value and the downstream workflow is open by default.
     Edit never reseeds an existing lead's historical qualification. */
  const qualDefaultApplied = useRef(false);
  useEffect(() => {
    if (isEdit || qualDefaultApplied.current) return;
    qualDefaultApplied.current = true;
    if (!(draft.qualification ?? "").trim()) {
      const opts = optionsFor("qualification").map((o) => o.value).filter(Boolean);
      const qualifiedValue = opts.find((v) => isQualifiedValue(v)) || "Qualified Lead";
      set("qualification", qualifiedValue);
    }
  }, [isEdit, optionsFor, draft.qualification]);

  /* ── Contact / qualification GATE (progressive data capture) ──
     • Not-Contacted  → downstream qualification/workflow sections are locked
       (the lead is still at initial capture).
     • Not-Qualified  → a MANDATORY reason is required, and downstream sections
       are locked/closed (the lead never entered the operational workflow).
     The Not-Qualified reason is stored in `finalRemarks` (an existing canonical
     field) so it survives to Lead Detail / the Comment column, and is never
     masked to N/A. Declared before `validation` so the follow-up gate can read
     it. */
  const notQualified = isNotQualified(draft.qualification ?? "");
  const notContacted = isNotContactedStatus(draft.contactStatus ?? "");
  // Downstream (qualification-dependent) form sections are disabled until the
  // lead is contacted AND not explicitly disqualified.
  // No Response = customer not reached: same lock as Not Contacted, but a
  // CALL BACK date & time becomes mandatory (the one section that stays open).
  const noResponse = isNoResponseStatus(draft.contactStatus ?? "");
  const downstreamLocked = notContacted || notQualified || noResponse;
  // A Not-Qualified lead MUST carry a reason before it can be saved.
  const needsQualificationReason = notQualified;
  const qualificationReasonMissing = needsQualificationReason && !(draft.finalRemarks ?? "").trim();

  // The owner is REQUIRED whenever one can actually be chosen: the user can pick
  // an owner and the store has Sales Agents, or the user is a Sales Agent
  // themselves. Otherwise the lead may be saved unassigned (a manager assigns
  // it later) — never blocked, and never given to a non-Sales-Agent.
  const storeAgentCount = salesAgentsFor(draft.branchId || null).length;
  const ownerRequired = !salesAgentsReady
    || (canPickOwner ? storeAgentCount > 0 : !!currentUserId && currentUserIsSalesAgent(draft.branchId || null));
  const baseValidation = useMemo(() => validateLead(draft, { requireOwner: ownerRequired }), [draft, ownerRequired]);
  // Owner / follow-up agent must be ELIGIBLE Sales Agents for the lead's store
  // (only checked when they're being set now — historical values are kept).
  const validation = useMemo(() => {
    const errors = { ...baseValidation.errors };
    const store = draft.branchId || null;
    const ownerChanged = !isEdit || (draft.assignedTo || "") !== (editLead?.assignedTo || "");
    if (salesAgentsReady && draft.assignedTo && ownerChanged && !isEligibleSalesAgent(draft.assignedTo, store)) {
      errors.assignedTo = "The owner must be an active Sales Agent who can work this store.";
    }
    const fuChanged = !isEdit || (draft.followUpAgentId || "") !== (editLead?.followUpAgentId || "");
    if (salesAgentsReady && draft.followUpAgentId && fuChanged && !isEligibleSalesAgent(draft.followUpAgentId, store)) {
      errors.followUpAgentId = "The follow-up agent must be an active Sales Agent who can work this store.";
    }
    // ── Lead Store Mode gate (new leads only; never blocks an existing lead) ──
    if (!isEdit && leadMode.ready) {
      if (leadMode.isSingle && leadMode.singleStoreMisconfigured) {
        errors.branchId = "No Default Lead Store is configured. An administrator must set one in Lead Settings before leads can be created.";
      } else if (leadMode.isSingle && leadMode.singleStoreInactive) {
        errors.branchId = "The configured Lead Store is inactive. An administrator must select an active store in Lead Settings.";
      } else if (leadMode.isMulti && !draft.branchId) {
        errors.branchId = "Select the store this lead belongs to.";
      }
    }
    // ── Comments is MANDATORY (the single notes box, in Device & Issue) ──
    //    Skipped while the downstream is locked (Not-Contacted / Not-Qualified),
    //    where the Comments field itself is disabled and a Not-Qualified lead
    //    already carries its mandatory reason in Final Remarks.
    if (!downstreamLocked && !(draft.comments ?? "").trim()) {
      errors.comments = "Comments are required.";
    }
    // ── Call Back / Follow-Up stage REQUIRES a follow-up date & time ──
    //    When the Lead Stage is a call-back / follow-up stage, a scheduled
    //    follow-up instant must be set. (Not gated for a Not-Qualified /
    //    Not-Contacted lead whose downstream workflow is closed.)
    if (!downstreamLocked && statusRequiresFollowUp(draft.status ?? "") && !followUpDueAt) {
      const noun = followUpNounForStatus(draft.status ?? "");
      errors.followUpDate = `A ${noun.toLowerCase()} date & time is required for a ${noun} stage.`;
    }
    if (noResponse && !notQualified && !followUpDueAt) {
      errors.followUpDate = "A call back date & time is required when the customer did not respond.";
    }
    return { ok: Object.keys(errors).length === 0, errors };
  }, [noResponse, notQualified, baseValidation, draft.assignedTo, draft.followUpAgentId, draft.branchId, draft.comments, draft.status, followUpDueAt, downstreamLocked, isEdit, editLead?.assignedTo, editLead?.followUpAgentId, salesAgentsReady, isEligibleSalesAgent, leadMode.ready, leadMode.isSingle, leadMode.isMulti, leadMode.singleStoreMisconfigured, leadMode.singleStoreInactive]);
  const showFollowUp = needsFollowUp({ result: draft.result ?? "", status: draft.status ?? "" }) || !!draft.followUpDate || noResponse;
  // The follow-up section wording follows the chosen stage: a Call Back stage
  // reads "Call Back", everything else reads "Follow-Up".
  const followUpNoun = noResponse ? "Call Back" : followUpNounForStatus(draft.status ?? "");

  /* ── Non-linear navigation ──
     Any step is reachable directly (click the stepper) or via Prev/Next. No
     step is a gate — required-field validation is enforced only at SAVE, so a
     salesperson can fill the form in whatever order the customer talks. */
  const goToStage = (next: number) => {
    setReviewOpen(false); // leaving review-view returns to the editable step
    const clamped = Math.max(1, Math.min(STAGES.length, next));
    if (clamped === stage) return;
    setDir(clamped >= stage ? 1 : -1);
    setStage(clamped);
  };
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTo({ top: 0 }); }, [stage]);

  /* ── Left/Right arrow-key step navigation ──
     ONLY when the user is NOT actively editing a field. We ignore the keys when
     focus is in an input/textarea/select/contenteditable, or any dropdown/date
     popover is open — so arrows keep their normal text/cursor/list meaning and
     navigation can never mutate a value. */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || el?.isContentEditable) return;
      // A portalled dropdown/date popover open anywhere → let it handle arrows.
      if (document.querySelector('[data-lead-popover-open="true"]')) return;
      // Only when the focus is within the form container (not elsewhere on page).
      if (el && !el.closest('[data-lead-form="true"]') && el !== document.body) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); goToStage(stage - 1); }
      else { e.preventDefault(); goToStage(stage + 1); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [stage]);

  /* ── Multi-device capture (draft.devices ⇄ per-device cards) ──
     The lead may reference several devices. We always edit a non-empty
     `devices[]` list; device[0] is kept MIRRORED to the flat
     device/category/subCategory/issue/estimate/discount fields so every
     existing single-device read-site (Lead Table, View Lead, Quotation,
     conversion, reporting) keeps working unchanged. The whole list is
     persisted so devices 2..n are not lost. */

  // The editable device list: seed from draft.devices, else synthesize ONE
  // entry from the flat fields (new leads + legacy single-device leads).
  const devices: LeadDevice[] = useMemo(() => {
    if (draft.devices && draft.devices.length > 0) return draft.devices;
    return [{
      id: "dev-1",
      label: draft.device ?? "",
      categoryId: draft.deviceCategoryId ?? "",
      brandId: draft.deviceBrandId ?? "",
      modelId: draft.deviceModelId ?? "",
      issue: draft.issue ?? "",
      category: draft.category ?? "",
      subCategory: draft.subCategory ?? "",
      estimate: draft.estimate ?? null,
      discount: draft.discount ?? null,
      discountType: draft.discountType ?? "amount",
    }];
  }, [draft.devices, draft.device, draft.deviceCategoryId, draft.deviceBrandId, draft.deviceModelId, draft.issue, draft.category, draft.subCategory, draft.estimate, draft.discount, draft.discountType]);

  // Combined pipeline total across every device (shown as context under the
  // device list). Falls back to the single flat estimate.
  const devicesEstimateTotal = useMemo(() => {
    const withEst = devices.filter((d) => d.estimate != null);
    if (withEst.length === 0) return null;
    return withEst.reduce((s, d) => s + Number(d.estimate || 0), 0);
  }, [devices]);

  /* Commit a new device list to the draft, keeping device[0] mirrored to the
     flat fields so nothing downstream breaks. */
  const commitDevices = (next: LeadDevice[]) => {
    const list = next.length > 0 ? next : [emptyLeadDevice("dev-1")];
    const first = list[0];
    setDraft((d) => ({
      ...d,
      devices: list,
      // Mirror device #1 onto the canonical flat fields.
      device: first.label,
      deviceCategoryId: first.categoryId,
      deviceBrandId: first.brandId,
      deviceModelId: first.modelId,
      issue: first.issue,
      category: first.category,
      subCategory: first.subCategory,
      estimate: first.estimate,
      discount: first.discount,
      discountType: first.discountType,
    }));
  };

  const updateDevice = (idx: number, patch: Partial<LeadDevice>) =>
    commitDevices(devices.map((d, i) => (i === idx ? { ...d, ...patch } : d)));

  // Which device card is currently EXPANDED (by id). In single-device mode the
  // one card is always open; adding a device auto-expands the NEW one and
  // collapses the others so the agent focuses on what they're filling now.
  const [expandedDeviceId, setExpandedDeviceId] = useState<string>(() => devices[0]?.id ?? "dev-1");
  const addDevice = () => {
    const fresh = emptyLeadDevice();
    commitDevices([...devices, fresh]);
    setExpandedDeviceId(fresh.id); // open the new card, collapse the rest
  };
  const removeDevice = (idx: number) => {
    const removedId = devices[idx]?.id;
    const next = devices.filter((_, i) => i !== idx);
    commitDevices(next);
    // If the removed card was open, fall back to expanding the last one.
    if (removedId && removedId === expandedDeviceId) {
      setExpandedDeviceId(next[next.length - 1]?.id ?? "");
    }
  };

  /* ── Customer identity bridge (Customer Master, no duplicates) ──
     Linking a customer to a lead sets ONLY the customer identity (customerId +
     cached name/phone/email/address). It NEVER touches the lead's Sales Agent:
     an existing customer's historical agent is irrelevant to who owns THIS
     lead (RepairOX Customer Identity Standard §6/§85). The owner stays whatever
     the AgentPicker / self-default decided. */
  const linkCustomer = (c: Customer) => {
    setDraft((d) => ({
      ...d,
      customerId: c.id,
      // Explicitly choosing "Use Existing Customer" ADOPTS that customer's
      // identity — so the canonical name/phone/email/address overwrite whatever
      // was typed (the typed name may have been a different spelling / wrong
      // person). Only sales attribution is left untouched (the lead owner).
      name: c.fullName || d.name || "",
      number: c.mobile || d.number || "",
      alternateNumber: c.altMobile || d.alternateNumber || "",
      email: c.email || d.email || "",
      location: c.address || d.location || "",
    }));
  };
  const onCustomerPicked = (cid: string) => {
    if (!cid) { set("customerId", ""); return; }
    const c = customers.find((x) => x.id === cid);
    if (!c) { set("customerId", cid); return; }
    linkCustomer(c);
  };

  // "Create New Lead for This Customer": adopt the Customer Master identity ONCE
  // (the master may still be loading when the form opens). Identity only — the
  // new lead does NOT inherit any previous lead's Sales Agent.
  const prefillApplied = useRef(false);
  useEffect(() => {
    if (isEdit || prefillApplied.current || !prefill?.customerId) return;
    const c = customers.find((x) => x.id === prefill.customerId);
    if (!c) return;
    prefillApplied.current = true;
    linkCustomer(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, prefill?.customerId, customers]);

  /* Repeat-enquiry awareness (Phase 8). `repeat.significant` = an open lead for
     this customer looks like the same device + issue → a reason is required to
     proceed with a separate enquiry. Awareness only; never blocks genuine
     repeat business and never alters the existing lead. */
  const [repeat, setRepeat] = useState<RepeatState>({ significant: false, hasOpen: false, leadNos: [] });
  const [separateReason, setSeparateReason] = useState("");

  /* ── Inline "Save as Customer" from the Lead Form (spec §8/§80/§81) ──
     No second form: the lead's OWN Step-1 fields ARE the customer record. One
     pill at the top of the Customer step turns the typed identity + location
     into a canonical Customer Master record, then links it straight back onto
     the draft (keeping the current Sales Agent untouched — identity only).

     Tracked by MOBILE: findOrCreateCustomer dedups on the normalized phone, so
     an existing customer with this number is LINKED (never duplicated). The
     Personal / Business type is chosen inline via `newCustomerType`. */
  const canCreateCustomer = allow(can, CAP.customer.create);
  const [newCustomerType, setNewCustomerType] = useState<"personal" | "business">("personal");
  const [savingCustomer, setSavingCustomer] = useState(false);

  /* ── Repeat-call ownership hint (spec: active-ownership window) ──
     When this (new) lead's typed identity already belongs to a still-active
     lead — created within the 40-day window and NOT yet turned into a ticket —
     surface the OWNING agent + lead no so the capturing agent knows the
     opportunity is already someone's. Once a ticket exists, or the window has
     lapsed, nothing is shown (a repeat call is then a fresh opportunity).

     Only for NEW leads (not when editing), and the lead being edited is
     excluded from its own match. IDENTITY HINT ONLY — it never changes the new
     lead's owner. Visibility follows the same RLS-scoped `leads` the rest of
     the app uses. */
  const editLeadId = editLead ? editLead.id : undefined;
  const activeOwnedLead = useMemo(() => {
    if (isEdit) return null;
    const phone = draft.number ?? "";
    const email = draft.email ?? "";
    const customerId = draft.customerId || "";
    if (!customerId && normalizeCustomerPhone(phone).length < 10 && !email.trim()) return null;
    return findActiveOwnedLead(leads, { customerId, phone, email }, { exceptLeadId: editLeadId });
  }, [isEdit, leads, draft.number, draft.email, draft.customerId, editLeadId]);

  /** Split the single "Name" field into first / last on the FIRST space.
   *  "Rahul Sharma" → { first: "Rahul", last: "Sharma" }; "Rahul" →
   *  { first: "Rahul", last: "" }. */
  const splitName = (full: string): { first: string; last: string } => {
    const parts = (full || "").trim().split(/\s+/);
    const first = parts.shift() || "";
    return { first, last: parts.join(" ") };
  };

  // A customer is saved from the lead's own identity once the required fields
  // (Name + valid Number) are present and the user may create — no separate
  // button: this runs automatically as part of creating the lead (below).
  const canSaveAsCustomer =
    !draft.customerId &&
    canCreateCustomer &&
    !validation.errors.name &&
    !validation.errors.number;

  /* ── Resolve the customer for a NEW lead from the Step-1 identity ──
     Called during lead creation (handleSave) so the customer is persisted when
     the lead is created — never as a separate manual step. Returns the resolved
     customer id (existing or newly created), or "" when nothing could be saved.

     - Already linked → keep that customerId (no-op).
     - findOrCreateCustomer dedups on the normalized phone, so an existing
       customer with this number is LINKED (never duplicated).
     - Only sales attribution is left untouched (identity only). */
  const ensureCustomerForLead = async (): Promise<string> => {
    if (draft.customerId) return draft.customerId;           // already linked
    if (!canSaveAsCustomer) return "";                        // missing identity / no permission
    setSavingCustomer(true);
    try {
      const { first, last } = splitName(draft.name ?? "");
      // Combine the lead's location unit + address line into one address.
      const address = [draft.locationUnit, draft.location].map((s) => (s || "").trim()).filter(Boolean).join(", ");
      const result = findOrCreateCustomer(
        {
          firstName: first,
          lastName: last,
          mobile: draft.number ?? "",
          altMobile: draft.alternateNumber || undefined,
          email: draft.email || undefined,
          type: newCustomerType,
          address: address || undefined,
          city: draft.region || undefined,
          // Provenance: captured from the Lead Form (Sales origin).
          captureSource: "lead",
          source: "sales",
          // Origin Store = the lead's store (Lead Store Mode), not the creator's home store.
          originBranchId: draft.branchId || undefined,
        },
        customers,
      );
      // Dedup by mobile/email: if the number already belongs to a customer,
      // link that canonical record instead of creating a duplicate.
      if (!result.created) {
        linkCustomer(result.customer);
        return result.customer.id;
      }
      const saved = await addCustomer(result.customer);
      if (!saved) return "";          // addCustomer surfaces its own DB error toast
      linkCustomer(saved);
      return saved.id;
    } finally {
      setSavingCustomer(false);
    }
  };

  /* ── Contact-field edit that stays DYNAMIC ──
     Editing Name / Number / Email after a customer was linked means the user is
     now describing a (potentially) DIFFERENT person. If the edited phone/email
     no longer matches the linked customer, auto-UNLINK (clear customerId) so the
     inline lookup re-searches live from what's actually typed — the "Customer
     Found" card can never show a stale, no-longer-matching customer. */
  const setContactField = (key: "name" | "number" | "email", val: string) => {
    setDraft((d) => {
      const next = { ...d, [key]: val };
      if (!d.customerId) return next;
      const linked = customers.find((x) => x.id === d.customerId);
      if (!linked) return next;
      const typedPhone = normalizeCustomerPhone(next.number ?? "");
      const linkedPhone = normalizeCustomerPhone(linked.mobile);
      const linkedAlt = normalizeCustomerPhone(linked.altMobile || "");
      const typedEmail = normalizeCustomerEmail(next.email ?? "");
      const linkedEmail = normalizeCustomerEmail(linked.email);
      // Still the same person if the typed phone (10+ digits) still matches, or
      // (no complete phone yet) the email still matches.
      const phoneMatches = typedPhone.length >= 10 && (typedPhone === linkedPhone || (!!linkedAlt && typedPhone === linkedAlt));
      const emailMatches = !!typedEmail && typedEmail === linkedEmail;
      const stillSame = phoneMatches || (typedPhone.length < 10 && emailMatches);
      if (!stillSame) next.customerId = "";
      return next;
    });
  };

  /* ── Save (create or edit) — the ONLY place validation gates ── */
  const handleSave = async () => {
    setTouched(true);
    // NOT-QUALIFIED gate: a reason is mandatory before saving. Jump to Device &
    // Issue (step 3) where the qualification pill + reason field now live.
    if (qualificationReasonMissing) {
      toast.error("Please fill the mandatory fields", { description: "Why is this lead not qualified?" });
      goToStage(3);
      return;
    }
    if (!validation.ok) {
      toast.error("Please fill the mandatory fields", { description: Object.values(validation.errors).filter(Boolean).join(" ") });
      // Jump to the step holding the first problem (the stepper stays free-form).
      const e = validation.errors;
      goToStage(
        e.name || e.number || e.email ? 1
        : e.source || e.assignedTo ? 2
        : e.estimate || e.discount || e.comments ? 3
        : 4,
      );
      return;
    }
    if (!canSaveLead || saving) return;              // permission + double-submit guard
    // Significant duplicate (same customer, same device + issue, still open):
    // a short reason is required to create a SEPARATE enquiry. Informed choice,
    // not a block — the existing lead is never merged or altered.
    if (!isEdit && repeat.significant && !separateReason.trim()) {
      toast.error("Add a reason for the separate enquiry", { description: "An open lead for this customer looks like the same device and issue." });
      goToStage(1);
      return;
    }
    setSaving(true);
    try {
      // Close ONLY when the save fully landed — a rejected owner / follow-up
      // agent change keeps the form open with the user's input intact.
      let savedLead: Lead | null = null;
      if (isEdit && editLead) {
        const ok = await updateLead(editLead.id, draft as Partial<Lead>);
        if (!ok) return;
        savedLead = { ...editLead, ...(draft as Partial<Lead>) } as Lead;
      } else {
        // Persist the customer AS PART OF creating the lead — when no customer
        // is linked yet, the lead's own Step-1 identity becomes (or links to) a
        // canonical Customer Master record, which the new lead then references.
        // Identity only — the Sales Agent / attribution is never touched.
        const customerId = await ensureCustomerForLead();
        const base = customerId ? { ...draft, customerId } : draft;
        // Record the informed "separate enquiry" decision on the new lead's own
        // comment — the existing lead(s) are not modified.
        const withReason = !isEdit && repeat.hasOpen && separateReason.trim()
          ? { ...base, comments: [base.comments, `Separate enquiry (existing open lead ${repeat.leadNos.join(", ")}): ${separateReason.trim()}`].filter(Boolean).join("\n") }
          : base;
        savedLead = await addLead(withReason);
        if (!savedLead) return;
      }

      // Precise follow-up scheduling: when a date+time is set, create/refresh a
      // lead_followup_history record with that EXACT dueAt so the datetime-
      // accurate notification (LeadFollowUpWatcher) fires at that instant. Skip
      // if an open follow-up already carries the same instant (no duplicate).
      if (followUpDueAt) {
        const existingOpen = openFollowUpsByLead.get(savedLead.id);
        const sameInstant = existingOpen && new Date(existingOpen.dueAt).getTime() === new Date(followUpDueAt).getTime();
        if (!sameInstant) {
          await scheduleFollowUp(savedLead.id, {
            dueAt: followUpDueAt,
            followUpUserId: draft.followUpAgentId || undefined,
            followUpUserName: draft.followUpAgent || undefined,
            comments: draft.followUpComments || undefined,
          });
        }
      }

      onSaved?.(savedLead);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  /* ── Derived display bits for Review ── */
  const money = (n: number | null | undefined) => (n == null || n === undefined ? "—" : `₹${Number(n).toLocaleString("en-IN")}`);
  const derivedMonth = monthFromDate(editLead?.date || new Date().toISOString().slice(0, 10));

  const content = (
    <>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="fixed inset-0 z-[9998] bg-foreground/50 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 10 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      >
        <div
          data-lead-form="true"
          className="rox-form-panel relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden ring-1 ring-black/10 shadow-[0_32px_80px_-20px_rgba(20,30,80,0.35)]"
          role="dialog" aria-modal="true"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#2B3FA8] to-[#4361EE] px-6 py-5 text-white shadow-[0_4px_14px_-6px_rgba(43,63,168,0.6)]">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/30 shadow-sm"><UserPlus className="h-5 w-5" /></span>
              <div>
                <h2 className="font-display text-lg font-bold tracking-tight">{isEdit ? `Edit ${editLead?.leadNo}` : "New Lead"}</h2>
                <p className="mt-0.5 text-[12px] font-medium text-white/80">{isEdit ? "Update lead details — Lead ID, date & time stay fixed." : "Capture in any order — jump between steps freely."}</p>
              </div>
            </div>
            <button onClick={onClose} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/30 bg-white/10 text-white transition hover:bg-white/25" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>

          {/* Clickable stepper (free navigation) */}
          <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-5 py-3 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            {STAGES.map((s, i) => {
              const done = !reviewOpen && stage > s.id;
              const activeStep = !reviewOpen && stage === s.id;
              return (
                <button key={s.id} type="button" onClick={() => goToStage(s.id)} className="flex flex-1 items-center gap-2 text-left" title={s.hint}>
                  <span className={cn(
                    "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold transition",
                    done ? "bg-emerald-500 text-white" : activeStep ? "bg-[#4361EE] text-white" : "bg-muted text-muted-foreground",
                  )}>{done ? <Check className="h-3.5 w-3.5" /> : s.id}</span>
                  <span className="hidden min-w-0 md:block">
                    <span className={cn("block truncate text-[12px] font-semibold", activeStep ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
                  </span>
                  {i < STAGES.length - 1 && <span className="mx-1 hidden h-px flex-1 bg-border md:block" />}
                </button>
              );
            })}
          </div>

          {/* Body */}
          <div
            ref={bodyRef}
            onFocus={(e) => { const t = e.target as HTMLElement; if (t.matches("input, textarea, select")) scrollTriggerIntoView(t); }}
            /* `min-h-0` + `overflow-y-auto` let a TALL step scroll inside the
               panel's max-height, while a SHORT step (e.g. Step 1) shrink-wraps
               its content — so there's no empty gap below the last field. */
            className="relative min-h-0 overflow-y-auto overflow-x-hidden p-5"
          >
            <motion.div key={reviewOpen ? "review" : stage} initial={{ opacity: 0, x: dir >= 0 ? 20 : -20 }} animate={{ opacity: 1, x: 0 }} transition={STEP_TRANSITION}>

              {/* ── STEP 1 · Customer ── */}
              {!reviewOpen && stage === 1 && (
                <div className="space-y-4">
                  {/* Header row — no separate "Save as Customer" button: the
                      customer is persisted automatically when the lead is
                      created (the lead's own Step-1 identity becomes, or links
                      to, a canonical Customer Master record). The Personal /
                      Business selector stays so the saved customer's type is
                      chosen here. */}
                  <div className="flex min-h-[28px] items-center justify-between gap-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Customer</p>
                    {!draft.customerId && canCreateCustomer && (
                      <div className="flex items-center gap-1.5">
                        {/* Personal / Business toggle (segmented). */}
                        <div className="inline-flex items-center rounded-full border border-input bg-muted p-0.5 text-[11px] font-semibold">
                          {(["personal", "business"] as const).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => setNewCustomerType(t)}
                              className={cn(
                                "rounded-full px-2.5 py-1 capitalize transition-colors",
                                newCustomerType === t ? "bg-[#4361EE] text-white" : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  {/* Customer lookup + Name share one row at equal (half) width. */}
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Find existing customer">
                      <CustomerPicker
                        customers={customers}
                        value={draft.customerId || ""}
                        onChange={onCustomerPicked}
                        placeholder="Search name / phone / email…"
                      />
                    </Field>
                    <Field label="Name" required error={touched ? validation.errors.name : undefined}>
                      <input data-filled={String(!!(draft.name ?? "").trim())} className={inputCls(touched && !!validation.errors.name)} value={draft.name ?? ""} onChange={(e) => setContactField("name", e.target.value)} placeholder="Full name" />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Number" required error={touched ? validation.errors.number : undefined}>
                      <input data-filled={String(!!(draft.number ?? "").trim())} className={inputCls(touched && !!validation.errors.number)} value={draft.number ?? ""} onChange={(e) => setContactField("number", e.target.value)} placeholder="98765 43210" inputMode="tel" />
                    </Field>
                    <Field label="Alternate Number">
                      <input className={inputCls()} value={draft.alternateNumber ?? ""} onChange={(e) => set("alternateNumber", e.target.value)} placeholder="Secondary / office no." inputMode="tel" />
                    </Field>
                  </div>
                  {/* Inline Customer Master identity lookup — a SMALL inline
                      indication as the salesperson types the phone/email: it
                      says whether the number is an existing or a new customer,
                      with a tiny "Use" button to adopt an existing match. A new
                      customer is saved automatically with the lead (no separate
                      sheet), so no Create-New affordance is passed here.
                      IDENTITY ONLY — never surfaces/assigns a historical agent. */}
                  <CustomerIdentityLookup
                    compact
                    phone={draft.number ?? ""}
                    email={draft.email ?? ""}
                    linkedCustomerId={draft.customerId || ""}
                    onUseExisting={linkCustomer}
                    onClearLink={() => set("customerId", "")}
                  />
                  {/* Repeat-call ownership hint — small amber line telling the
                      agent this customer already has a live lead owned by
                      another agent (within the 40-day window, no ticket yet).
                      Attribution hint only; it never changes the new owner. */}
                  {activeOwnedLead && (
                    <div className="flex items-center gap-1.5 text-[11.5px] text-amber-700">
                      <UserCheck className="h-3.5 w-3.5 shrink-0" />
                      <span className="min-w-0 truncate">
                        Already owned by <span className="font-semibold">{activeOwnedLead.agentName}</span> · {activeOwnedLead.leadNo}
                        <span className="text-amber-600/80"> · {activeOwnedLead.ageDays === 0 ? "today" : `${activeOwnedLead.ageDays}d ago`}</span>
                      </span>
                    </div>
                  )}
                  {!isEdit && (
                    <RepeatEnquiryNotice
                      phone={draft.number ?? ""}
                      email={draft.email ?? ""}
                      customerId={draft.customerId || ""}
                      device={draft.device ?? ""}
                      issue={draft.issue ?? ""}
                      reason={separateReason}
                      onReasonChange={setSeparateReason}
                      onState={setRepeat}
                    />
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Email" error={touched ? validation.errors.email : undefined}>
                      <input className={inputCls(touched && !!validation.errors.email)} value={draft.email ?? ""} onChange={(e) => setContactField("email", e.target.value)} placeholder="name@email.com" inputMode="email" />
                    </Field>
                    <Field label={ft("region")}>
                      <ConfigurableSelect field="region" value={draft.region ?? ""} onChange={(v) => set("region", v)} placeholder="Type or pick a city / area" allowCustom />
                    </Field>
                  </div>
                  <Field label="Location">
                    <div className="flex items-center gap-2">
                      <input
                        className={cn(inputCls(), "w-36 shrink-0 grow-0")}
                        value={draft.locationUnit ?? ""}
                        onChange={(e) => set("locationUnit", e.target.value)}
                        placeholder={UNIT_PLACEHOLDERS[unitPlaceholderIdx]}
                        aria-label="Building name / House no / Street name"
                      />
                      <input className={cn(inputCls(), "min-w-0 flex-1")} value={draft.location ?? ""} onChange={(e) => set("location", e.target.value)} placeholder="Address / landmark" />
                      <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={() => setMapOpen(true)}>
                        <MapPin className="h-4 w-4" /> {hasPin || draft.locationMapsUrl ? "Edit map" : "Map"}
                      </Button>
                    </div>
                    {!!draft.locationMapsUrl && (
                      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-2.5 py-1.5">
                        <a
                          href={draft.locationMapsUrl || undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-[#4361EE] hover:underline"
                        >
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span className="truncate">{draft.locationMapsUrl}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => setDraft((d) => ({ ...d, locationLat: null, locationLng: null, locationMapsUrl: "" }))}
                          className="shrink-0 text-[11px] font-medium text-muted-foreground hover:text-rose-600"
                        >
                          Remove link
                        </button>
                      </div>
                    )}
                  </Field>
                </div>
              )}

              {/* ── STEP 2 · Lead Details ── */}
              {!reviewOpen && stage === 2 && (
                <div className="space-y-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Lead Details</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={ft("source")} required error={touched ? validation.errors.source : undefined}>
                      <ConfigurableSelect field="source" value={draft.source ?? ""} onChange={(v) => set("source", v)} placeholder="How did they reach us?" invalid={touched && !!validation.errors.source} />
                    </Field>
                    {!isFieldHidden("modeOfContact") && (
                      <Field label={ft("modeOfContact")}>
                        <ConfigurableSelect field="modeOfContact" value={draft.modeOfContact ?? ""} onChange={(v) => set("modeOfContact", v)} placeholder="Call / WhatsApp / Email / …" />
                      </Field>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Agent (owner)" required error={touched ? validation.errors.assignedTo : undefined}>
                      <AgentPicker
                        valueId={draft.assignedTo || ""}
                        storeId={draft.branchId || undefined}
                        onChange={(uid, nm) => setDraft((d) => ({ ...d, assignedTo: uid, assignedToName: nm, agent: nm }))}
                        placeholder={canPickOwner ? "Select the Sales Agent" : "Only an assigner can pick the owner"}
                        invalid={touched && !!validation.errors.assignedTo}
                        disabled={!canPickOwner}
                        locked={ownerLockedByAccess}
                        fallbackName={editLead?.assignedToName}
                        allowClear={canPickOwner}
                      />
                      {!canPickOwner && !isEdit && !!draft.assignedTo && draft.assignedTo === currentUserId && (
                        <p className="mt-1 text-[10.5px] text-muted-foreground">You own the leads you create.</p>
                      )}
                      {!ownerRequired && !draft.assignedTo && (
                        <p className="mt-1 text-[10.5px] text-muted-foreground">
                          {canPickOwner
                            ? "No Sales Agent is available for this store yet — the lead will be saved unassigned."
                            : "The lead will be saved unassigned — a manager will assign its Sales Agent."}
                        </p>
                      )}
                    </Field>
                    {!isFieldHidden("contactStatus") && (
                      <Field label={ft("contactStatus")}>
                        <ConfigurableSelect field="contactStatus" value={draft.contactStatus ?? ""} onChange={(v) => set("contactStatus", v)} placeholder="Contacted / Not Contacted" />
                      </Field>
                    )}
                  </div>
                </div>
              )}

              {/* ── STEP 3 · Device & Issue ── */}
              {!reviewOpen && stage === 3 && (
                <div className="space-y-4">
                  {/* Header + qualification pill. The pill sits top-right (the
                      "Lead Category" control moved here) and stays OUTSIDE the
                      disabled fieldset so it's always togglable — Not Qualified
                      would otherwise disable itself. Default = Qualified. */}
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Device &amp; Issue</p>
                    {!isFieldHidden("qualification") && (
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-zinc-700">Lead Qualification</span>
                        <QualificationPill value={draft.qualification ?? ""} onChange={(v) => set("qualification", v)} />
                      </div>
                    )}
                  </div>

                  {/* NOT-QUALIFIED → mandatory reason. Selecting Not Qualified
                      requires a reason before the lead can be saved; the reason
                      is preserved in Final Remarks (readable in Lead Detail +
                      the Comment column) — never a throwaway UI-only value.
                      Kept OUTSIDE the disabled fieldset so it stays editable. */}
                  {notQualified && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3">
                      <Field label="Why is this lead not qualified?" required error={touched && qualificationReasonMissing ? "A reason is required to mark a lead Not Qualified." : undefined}>
                        <Textarea
                          value={draft.finalRemarks ?? ""}
                          onChange={(e) => set("finalRemarks", e.target.value)}
                          placeholder="e.g. Customer is not looking for a repair…"
                          className={cn("min-h-[64px] text-[13px]", touched && qualificationReasonMissing && "border-rose-400")}
                          autoFocus
                        />
                      </Field>
                      <p className="mt-1.5 text-[11px] text-amber-700">
                        Downstream sales fields (device, value, status, follow-up) stay closed for a Not-Qualified lead. Mark the lead Qualified to reopen the workflow.
                      </p>
                    </div>
                  )}

                  <fieldset disabled={downstreamLocked} className={cn("space-y-4", downstreamLocked && "opacity-60")}>
                  {downstreamLocked && !notQualified && (
                    <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 px-3 py-2.5 text-[12px] text-amber-800">
                      {noResponse
                        ? "Customer did not respond — device & issue stay closed. Schedule a call back in the Follow-Up step."
                        : "Complete contact to continue lead qualification. Set Contact Status to Contacted first."}
                    </div>
                  )}
                  {/* One card per device the customer mentioned. A single card
                      shows by default (same as before); "Add another device"
                      repeats the exact same fields — no new concept to learn. */}
                  <div className="space-y-3">
                    {devices.map((dev, i) => (
                      <DeviceCard
                        key={dev.id || i}
                        index={i}
                        total={devices.length}
                        device={dev}
                        expanded={devices.length === 1 || expandedDeviceId === dev.id}
                        onToggle={() => setExpandedDeviceId((cur) => (cur === dev.id ? "" : dev.id))}
                        onChange={(patch) => updateDevice(i, patch)}
                        onRemove={() => removeDevice(i)}
                        invalidEstimate={touched && dev.estimate != null && (isNaN(Number(dev.estimate)) || Number(dev.estimate) < 0)}
                        invalidDiscount={touched && dev.discount != null && (isNaN(Number(dev.discount)) || Number(dev.discount) < 0)}
                      />
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <AddDeviceButton onClick={addDevice} label="Add another device" count={devices.length} />
                    {devices.length > 1 && devicesEstimateTotal != null && (
                      <span className="text-[12px] text-muted-foreground">
                        {devices.length} devices · Total estimate{" "}
                        <span className="font-semibold text-zinc-800 tnum">{money(devicesEstimateTotal)}</span>
                      </span>
                    )}
                  </div>

                  {/* Comments — MANDATORY. The single notes box for the lead
                      lives here with Device & Issue (there is no second box on
                      the Status step). Highlighted rose when missing on save. */}
                  <Field label="Comments" required error={touched ? validation.errors.comments : undefined}>
                    <Textarea
                      value={draft.comments ?? ""}
                      onChange={(e) => set("comments", e.target.value)}
                      placeholder="Notes about this lead…"
                      className={cn("min-h-[70px] text-[13px]", touched && !!validation.errors.comments && "border-rose-400 focus:border-rose-400 focus:ring-rose-200/40")}
                    />
                  </Field>
                  </fieldset>
                </div>
              )}

              {/* ── STEP 4 · Status & Assignment ── */}
              {!reviewOpen && stage === 4 && (
                <div className="space-y-4">
                  {/* The Review pill lives at the TOP of this last step — a
                      view-only summary toggle, never a flow step. It sits
                      OUTSIDE the disabled fieldset so it's always clickable. */}
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Status &amp; Assignment</p>
                    <button
                      type="button"
                      onClick={() => setReviewOpen(true)}
                      title="Review all details before saving"
                      className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#EEF1FD] px-3 py-1.5 text-[12px] font-semibold text-[#4361EE] ring-1 ring-inset ring-[#B3BFF6]/60 transition hover:bg-[#E2E8FF]"
                    >
                      <ClipboardList className="h-3.5 w-3.5" />
                      Review
                    </button>
                  </div>
                  <fieldset disabled={downstreamLocked} className={cn("space-y-4", downstreamLocked && "opacity-60")}>
                  {downstreamLocked && (
                    <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 px-3 py-2.5 text-[12px] text-amber-800">
                      {notQualified
                        ? "This lead is Not Qualified — status, follow-up and workflow are closed. Requalify to reopen them."
                        : noResponse
                          ? "Customer did not respond — status and workflow stay closed. Set a call back below; once you reach them, mark Contact Status as Contacted."
                          : "Complete contact to unlock status, follow-up and workflow. Set Contact Status to Contacted first."}
                    </div>
                  )}
                  {(!isFieldHidden("leadNature") || !isFieldHidden("priority")) && (
                    <div className="grid grid-cols-2 gap-3">
                      {!isFieldHidden("leadNature") && (
                        <Field label={ft("leadNature")}><ConfigurableSelect field="leadNature" value={draft.leadNature ?? ""} onChange={(v) => set("leadNature", v)} placeholder="Hot / Warm / Cold" glyphFor={leadNatureGlyph} /></Field>
                      )}
                      {!isFieldHidden("priority") && (
                        <Field label={ft("priority")}><ConfigurableSelect field="priority" value={draft.priority ?? ""} onChange={(v) => set("priority", v)} placeholder="Normal / High / Urgent" /></Field>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    {!isFieldHidden("status") && (
                      <Field label={ft("status")}><ConfigurableSelect field="status" value={draft.status ?? ""} onChange={(v) => set("status", v)} placeholder="Lifecycle stage" /></Field>
                    )}
                    {/* ── Store · Lead Store Mode aware ──
                        SINGLE mode: a NON-editable context indicator (the store
                        is set in Lead Settings; the agent never picks it).
                        MULTI mode: a selector limited to the user's authorized
                        stores. On EDIT, the store stays shown read-only so the
                        historical lead store is never silently changed. */}
                    {leadMode.isSingle || isEdit ? (
                      <Field label={isEdit ? "Store" : "Lead Store"}>
                        <div className="flex h-[38px] items-center gap-1.5 rounded-xl border border-border bg-muted/40 px-3 text-[13px] font-medium text-foreground">
                          <Store className="h-3.5 w-3.5 text-[#4361EE]" />
                          <span className="truncate">
                            {getStore(draft.branchId)?.name
                              || leadMode.defaultStore?.name
                              || (leadMode.singleStoreMisconfigured ? "No Lead Store set" : "—")}
                          </span>
                        </div>
                      </Field>
                    ) : (
                      <Field label="Store" required error={touched ? validation.errors.branchId : undefined}>
                        <ConfigurableSelect
                          options={leadMode.selectableStores.map((s) => s.id)}
                          labelFor={(id) => getStore(id)?.name || id}
                          value={draft.branchId ?? ""}
                          onChange={(v) => set("branchId", v)}
                          placeholder="Select a store…"
                        />
                      </Field>
                    )}
                  </div>
                  </fieldset>
                  {/* Call Back / Follow-Up card sits OUTSIDE the locked fieldset so a
                      No Response lead can still (and must) schedule its call back. */}
                  <fieldset disabled={notQualified || (downstreamLocked && !noResponse)} className={cn("space-y-4", (notQualified || (downstreamLocked && !noResponse)) && "opacity-60")}>
                  <div className={cn("rounded-2xl border p-4 transition", showFollowUp ? "border-[#B3BFF6] bg-[#EEF1FD]/50" : "border-dashed border-border bg-muted/30")}>
                    <div className="mb-3 flex items-center gap-2">
                      <CalendarClock className={cn("h-4 w-4", showFollowUp ? "text-[#4361EE]" : "text-muted-foreground")} />
                      <p className={cn("text-[12px] font-semibold", showFollowUp ? "text-[#4361EE]" : "text-muted-foreground")}>{followUpNoun}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={`${followUpNoun} Date & Time`} required={noResponse || statusRequiresFollowUp(draft.status ?? "")} error={touched ? validation.errors.followUpDate : undefined}>
                        <DateTimeField
                          value={followUpDueAt}
                          onChange={(iso) => { setFollowUpDueAt(iso); set("followUpDate", iso ? iso.slice(0, 10) : ""); }}
                          title={`${followUpNoun} Date & Time`}
                          placeholder="Pick date & time"
                          invalid={touched && !!validation.errors.followUpDate}
                        />
                      </Field>
                      <Field label={`${followUpNoun} Agent`} error={touched ? validation.errors.followUpAgentId : undefined}>
                        <AgentPicker
                          valueId={draft.followUpAgentId || ""}
                          storeId={draft.branchId || undefined}
                          onChange={(uid, nm) => setDraft((d) => ({ ...d, followUpAgentId: uid, followUpAgent: nm }))}
                          placeholder="Sales Agent (may differ from owner)"
                          invalid={touched && !!validation.errors.followUpAgentId}
                          disabled={!canPickFollowUpAgent}
                          locked={followUpLockedByAccess}
                          fallbackName={editLead?.followUpAgent}
                        />
                      </Field>
                    </div>
                    <Field label={`${followUpNoun} Comments`} className="mt-3">
                      <Textarea value={draft.followUpComments ?? ""} onChange={(e) => set("followUpComments", e.target.value)} placeholder="What to do next…" className="min-h-[60px] text-[13px]" />
                    </Field>
                  </div>
                  </fieldset>
                </div>
              )}

              {/* ── REVIEW (view-only) ── reflects the form state; no inputs.
                  Opened from the highlighted Review pill, never a flow step. */}
              {reviewOpen && (
                <div className="space-y-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Review</p>
                  {!validation.ok && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-800">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>Some required fields need attention: {Object.values(validation.errors).filter(Boolean).join(" ")} <button type="button" className="font-semibold underline" onClick={() => goToStage(1)}>Fix</button></span>
                    </div>
                  )}
                  <ReviewGroup title="Customer" onEdit={() => goToStage(1)} rows={[
                    ["Name", draft.name], ["Number", draft.number], ["Alternate Number", draft.alternateNumber],
                    ["Email", draft.email], ["Region", draft.region],
                    ["Location", [draft.locationUnit, draft.location].filter(Boolean).join(", ")],
                    ["Map link", draft.locationMapsUrl || ""],
                    ["Customer Master", draft.customerId ? "Linked" : "New / unlinked"],
                  ]} />
                  <ReviewGroup title="Lead Details" onEdit={() => goToStage(2)} rows={[
                    ["Source", draft.source], ["Mode of Contact", draft.modeOfContact],
                    ["Agent (owner)", draft.assignedToName],
                    ["Contact Status", draft.contactStatus],
                  ]} />
                  {devices.length > 1 ? (
                    <div className="rounded-xl border border-border bg-card p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Device &amp; Issue · {devices.length} devices</span>
                        <button type="button" onClick={() => goToStage(3)} className="text-[11px] font-medium text-[#4361EE] hover:underline">Edit</button>
                      </div>
                      <div className="mb-2 flex items-center gap-2 text-[12px]">
                        <span className="text-muted-foreground">Lead Category:</span>
                        <span className="font-semibold text-zinc-800">{isNotQualified(draft.qualification ?? "") ? "Not Qualified" : "Qualified"}</span>
                      </div>
                      <div className="space-y-2.5">
                        {devices.map((dev, i) => (
                          <div key={dev.id || i} className="rounded-lg border border-border bg-muted/20 p-2.5">
                            <div className="mb-1 flex items-center gap-2">
                              <span className="grid h-5 w-5 place-items-center rounded bg-indigo-100 text-[9px] font-bold text-indigo-700">{i + 1}</span>
                              <span className="truncate text-[13px] font-semibold text-zinc-800">{dev.label || "Device"}</span>
                              {dev.estimate != null && <span className="ml-auto text-[12px] font-semibold text-zinc-700 tnum">{money(dev.estimate)}</span>}
                            </div>
                            <p className="text-[12px] text-zinc-500">
                              {[dev.subCategory, dev.category].filter(Boolean).join(" · ") || "—"}
                              {dev.issue ? ` — ${dev.issue}` : ""}
                            </p>
                          </div>
                        ))}
                      </div>
                      {devicesEstimateTotal != null && (
                        <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2 text-[12px]">
                          <span className="text-muted-foreground">Total estimate</span>
                          <span className="font-bold text-zinc-900 tnum">{money(devicesEstimateTotal)}</span>
                        </div>
                      )}
                      {!!draft.comments && (
                        <div className="mt-2.5 border-t border-border pt-2 text-[12px]">
                          <span className="text-muted-foreground">Comments: </span>
                          <span className="text-zinc-700">{draft.comments}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <ReviewGroup title="Device & Issue" onEdit={() => goToStage(3)} rows={[
                      ["Lead Category", isNotQualified(draft.qualification ?? "") ? "Not Qualified" : "Qualified"],
                      ...(isNotQualified(draft.qualification ?? "") ? [["Not-qualified reason", draft.finalRemarks] as [string, string | null | undefined]] : []),
                      ["Device", draft.device],
                      ["Repair Category", draft.subCategory], ["Part Category", draft.category],
                      ["Issue", draft.issue],
                      ["Estimate", money(draft.estimate)],
                      ["Discount", draft.discount == null ? "—" : draft.discountType === "percent" ? `${draft.discount}%` : money(draft.discount)],
                      ["Comments", draft.comments],
                    ]} />
                  )}
                  <ReviewGroup title="Status & Assignment" onEdit={() => goToStage(4)} rows={[
                    ["Lead Nature", draft.leadNature], ["Lead Priority", draft.priority],
                    ["Lead Status", draft.status], ["Store", getStore(draft.branchId)?.name || ""],
                    [`${followUpNoun} Date & Time`, followUpDueAt ? new Date(followUpDueAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : ""], [`${followUpNoun} Agent`, draft.followUpAgent],
                    [`${followUpNoun} Comments`, draft.followUpComments],
                  ]} />
                  <div className="rounded-xl border border-dashed border-border bg-muted/20 p-3 text-[11px] text-muted-foreground">
                    <span className="font-semibold text-zinc-600">System-generated:</span> Lead ID, Date &amp; Time on create · Month ({isEdit ? editLead?.month : derivedMonth}) is derived from the date — never typed.
                  </div>
                </div>
              )}
            </motion.div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-2 border-t border-border p-4">
            <div>
              {!reviewOpen && stage > 1 && (
                <Button variant="ghost" size="sm" className="gap-1" onClick={() => goToStage(stage - 1)}><ChevronLeft className="h-4 w-4" /> Previous</Button>
              )}
              {reviewOpen && (
                <Button variant="ghost" size="sm" className={`gap-1 ${BACK_TONE_CLASS}`} onClick={() => setReviewOpen(false)}><ChevronLeft className="h-4 w-4" /> Back to form</Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
              {!reviewOpen && stage < STAGES.length ? (
                <>
                  {!isEdit && (
                    <Button variant="soft" size="sm" loading={saving} disabled={saving} onClick={handleSave}>Save now</Button>
                  )}
                  <Button size="sm" className="gap-1" onClick={() => goToStage(stage + 1)}>Next <ChevronRight className="h-4 w-4" /></Button>
                </>
              ) : (
                <Button size="sm" className="gap-1.5" loading={saving} disabled={saving || !canSaveLead || qualificationReasonMissing} onClick={handleSave}>
                  <Check className="h-4 w-4" /> {isEdit ? "Save changes" : "Create lead"}
                </Button>
              )}
            </div>
          </div>
        </div>
      </motion.div>

      <LocationPicker
        open={mapOpen}
        onClose={() => setMapOpen(false)}
        initial={hasPin ? { lat: draft.locationLat!, lng: draft.locationLng!, address: draft.location } : null}
        onPick={(loc) => setDraft((d) => ({
          ...d,
          locationLat: loc.lat,
          locationLng: loc.lng,
          locationMapsUrl: loc.mapsUrl,
          // Always use the newly picked address when the user explicitly confirms
          // a pin (first time or re-pin). Fall back to the existing text only if
          // the picker returned no address (e.g. reverse-geocode failed).
          location: loc.address?.trim() ? loc.address : d.location ?? "",
          // Classify the pin into the configured city REGION (so reporting /
          // filters bucket it as "Bangalore", not the full street address). Only
          // fill when the agent hasn't already set a region explicitly — never
          // overwrite a typed region.
          region: (d.region ?? "").trim() ? d.region : (loc.region || d.region || ""),
        }))}
      />

    </>
  );

  if (typeof document === "undefined") return null;
  return createPortal(<AnimatePresence>{content}</AnimatePresence>, document.body);
}

/* ─── Review group (read-only reflection of the draft; edit jumps to step) ── */
function ReviewGroup({ title, rows, onEdit }: { title: string; rows: [string, string | null | undefined][]; onEdit: () => void }) {
  const filled = rows.filter(([, v]) => v != null && String(v).trim() !== "" && v !== "—");
  return (
    <div className="rounded-xl border border-border bg-card p-3.5">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{title}</h4>
        <button type="button" onClick={onEdit} className="text-[11px] font-medium text-[#4361EE] hover:underline">Edit</button>
      </div>
      {filled.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">Nothing entered.</p>
      ) : (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
          {filled.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{k}</dt>
              <dd className="truncate text-[13px] text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
