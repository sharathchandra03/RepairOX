"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Settings page shell (the ONE look for every Settings page).
   • <SettingsPage>    — breadcrumb + a DetailHero-style header (brand icon tile,
                          title, description, Save) + read-only gating.
   • <SettingsSection> — the section card. Delegates to the shared
                          FormSectionCard (2px tone border, tinted header, solid
                          icon tile) so Settings matches every other form.
   • <SettingsSwitchRow>, <SettingsNote>, <SettingsSwitch> — the small
     building blocks pages kept hand-rolling (on/off rows, info banners).
   Change the Settings look here only; pages never restyle these.
   ────────────────────────────────────────────────────────────────────────── */
import { createContext, useContext } from "react";
import {
  Save, Eye, Info, Settings2, Building2, Package, Tags, Ticket, Target, Footprints, Truck,
  FileText, UserCheck, Wallet, Plug, Bell, ShieldCheck, AlertTriangle,
} from "lucide-react";
import { SettingsBreadcrumb } from "./settings-breadcrumb";
import { Button } from "@/components/ui/button";
import { HeroStars } from "@/components/common/detail-page";
import { FORM_TONES, type FormTone } from "@/components/common/form-section-card";
import { cn } from "@/lib/utils";

type Crumb = { label: string; href?: string };
type IconType = React.ComponentType<{ className?: string }>;

/* Header icon per Settings area, picked from the first breadcrumb so every
   page gets its section's icon without per-page wiring. */
const AREA_ICON: Record<string, IconType> = {
  Store: Building2,
  Financial: Wallet,
  Inventory: Package,
  "Price List": Tags,
  Tickets: Ticket,
  Leads: Target,
  "Walk-In": Footprints,
  Field: Truck,
  Invoice: FileText,
  Customers: UserCheck,
  Integrations: Plug,
  Notifications: Bell,
  System: Settings2,
  "Roles & Permissions": ShieldCheck,
};

/* Read-only context so nested custom controls (not plain inputs) can react to
   the page's edit permission. Plain <input>/<select>/<button> inside the page
   are ALSO disabled natively by the <fieldset disabled> wrapper below. */
const SettingsReadOnlyContext = createContext<boolean>(false);
export function useSettingsReadOnly(): boolean {
  return useContext(SettingsReadOnlyContext);
}

export function SettingsPage({
  breadcrumbs,
  title,
  description,
  onSave,
  saving,
  canEdit = true,
  readOnlyNote,
  lockControls = true,
  actions,
  icon,
  stats,
  children,
}: {
  breadcrumbs: Crumb[];
  title: string;
  description?: string;
  onSave?: () => void;
  saving?: boolean;
  /** When false, the page renders READ-ONLY: Save hidden, a banner explains it,
   *  and every form control inside is disabled (unless lockControls=false). */
  canEdit?: boolean;
  readOnlyNote?: string;
  /** When false the read-only banner still shows but controls are NOT blanket
   *  disabled — for pages that stay browsable (field pickers, tabs) and gate
   *  their own write actions with `canEdit`. Defaults to true. */
  lockControls?: boolean;
  /** Optional buttons shown at the right of the header (e.g. "New Group"). */
  actions?: React.ReactNode;
  /** Header icon. Defaults to the icon of the page's Settings area. */
  icon?: IconType;
  /** Optional compact figures shown inside the header (no separate KPI row). */
  stats?: { label: string; value: React.ReactNode; tone?: string }[];
  children: React.ReactNode;
}) {
  const Icon = icon ?? AREA_ICON[breadcrumbs[0]?.label ?? ""] ?? Settings2;
  return (
    <div>
      <SettingsBreadcrumb items={breadcrumbs} />
      <div className="relative mb-5 overflow-hidden rounded-2xl border border-[#B3BFF6]/70 bg-gradient-to-br from-white via-[#F3F6FF] to-[#E8EDFF] px-5 py-3.5 shadow-[0_18px_50px_-30px_rgba(67,97,238,0.5)]">
        <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#4361EE]/10 blur-3xl" />
        <HeroStars />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#2B3FA8] to-[#4361EE] text-white shadow-[0_8px_18px_-8px_rgba(67,97,238,0.8)]">
              <Icon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="font-display text-[19px] font-bold leading-tight tracking-tight text-foreground">{title}</h1>
              {description && <p className="mt-0.5 max-w-3xl text-[13px] text-muted-foreground">{description}</p>}
            </div>
          </div>
          {(actions && canEdit) || (onSave && canEdit) ? (
            <div className="flex shrink-0 items-center gap-2">
              {actions && canEdit ? actions : null}
              {onSave && canEdit && (
                <Button size="sm" className="rounded-full px-4" onClick={onSave} disabled={saving}>
                  <Save className="h-3.5 w-3.5" /> {saving ? "Saving..." : "Save Changes"}
                </Button>
              )}
            </div>
          ) : null}
        </div>
        {stats && stats.length > 0 && (
          <div className="relative z-10 mt-4 grid grid-cols-2 overflow-hidden rounded-xl border border-[#B3BFF6]/70 bg-white/70 backdrop-blur-[2px] sm:flex sm:divide-x sm:divide-[#B3BFF6]/60">
            {stats.map((st) => (
              <div key={st.label} className="min-w-0 flex-1 px-4 py-2.5">
                <p className="flex items-center gap-1.5 truncate text-[10.5px] font-semibold uppercase tracking-wider text-[#5B6BB5]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4361EE]" />{st.label}
                </p>
                <p className={cn("mt-0.5 font-display text-[18px] font-bold leading-tight tabular-nums text-foreground", st.tone)}>{st.value}</p>
              </div>
            ))}
          </div>
        )}
      </div>
      {!canEdit && (
        <div className="mb-5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12.5px] font-medium text-amber-700">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{readOnlyNote ?? "You have view-only access to this page. Ask an administrator for edit permission to make changes."}</span>
        </div>
      )}
      <SettingsReadOnlyContext.Provider value={!canEdit}>
        <fieldset disabled={!canEdit && lockControls} className={cn("rox-settings-form min-w-0", !canEdit && lockControls && "opacity-70")}>
          <div className="space-y-4">{children}</div>
        </fieldset>
      </SettingsReadOnlyContext.Provider>
    </div>
  );
}

/* ─── Section card ───────────────────────────────────────────────────────
   Compact by design: a slim one-line header (icon · title · description) and
   a tight body, so a settings page reads as a short, easy form instead of a
   stack of tall banners. Colour comes from the shared FORM_TONES. */
export function SettingsSection({
  title,
  description,
  icon,
  tone = "blue",
  action,
  id,
  bodyClassName,
  children,
}: {
  title: string;
  description?: string;
  icon?: IconType;
  tone?: FormTone;
  action?: React.ReactNode;
  id?: string;
  bodyClassName?: string;
  /** Kept for old call sites; sections are always open now. */
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const Icon = icon ?? Settings2;
  const t = FORM_TONES[tone];
  return (
    <section id={id} className={cn("scroll-mt-24 overflow-hidden rounded-2xl border-[1.5px] bg-card shadow-[0_1px_2px_rgba(20,30,80,0.04),0_8px_22px_-18px_rgba(20,30,80,0.28)]", t.box)}>
      <div className={cn("flex items-center justify-between gap-3 border-b bg-gradient-to-r px-4 py-2.5", t.head)}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-white shadow-sm", t.chip)}>
            <Icon className="h-3.5 w-3.5" />
          </span>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <h2 className="font-display text-[13.5px] font-bold tracking-tight text-foreground">{title}</h2>
            {description && <p className="truncate text-[11.5px] font-normal text-muted-foreground">{description}</p>}
          </div>
        </div>
        {action}
      </div>
      <div className={cn("text-[13px]", bodyClassName ?? "p-4")}>{children}</div>
    </section>
  );
}

/** Grid for compact fields: 2 columns by default, 3 or 4 for short values. */
export function SettingsFields({ cols = 2, children, className }: { cols?: 2 | 3 | 4; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn(
      "grid grid-cols-1 gap-x-4 gap-y-3",
      cols === 2 && "sm:grid-cols-2",
      cols === 3 && "sm:grid-cols-2 lg:grid-cols-3",
      cols === 4 && "sm:grid-cols-2 lg:grid-cols-4",
      className,
    )}>{children}</div>
  );
}

/* ─── Small building blocks ──────────────────────────────────────────── */

/** The standard on/off switch (brand blue when on). */
export function SettingsSwitch({ checked, onChange, label, disabled }: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4361EE]/40 disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-[#4361EE]" : "bg-zinc-300",
      )}
    >
      <span className={cn("absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200", checked && "translate-x-5")} />
    </button>
  );
}

/** A bordered row: title + one-line explanation on the left, a switch on the right. */
export function SettingsSwitchRow({ title, description, checked, onChange, disabled, icon: Icon }: {
  title: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  icon?: IconType;
}) {
  return (
    <div className={cn(
      "flex items-center justify-between gap-4 rounded-xl border-[1.5px] px-3.5 py-2.5 transition-colors",
      checked ? "border-[#B3BFF6] bg-[#F5F7FF]" : "border-border bg-card",
    )}>
      <div className="flex min-w-0 items-start gap-3">
        {Icon && (
          <span className={cn("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg", checked ? "bg-[#4361EE] text-white" : "bg-muted text-muted-foreground")}>
            <Icon className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-foreground">{title}</p>
          {description && <p className="mt-0.5 text-[11.5px] text-muted-foreground">{description}</p>}
        </div>
      </div>
      <SettingsSwitch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </div>
  );
}

/** Info / warning banner inside a page. */
export function SettingsNote({ children, tone = "info", className }: {
  children: React.ReactNode;
  tone?: "info" | "warn" | "success";
  className?: string;
}) {
  const Icon = tone === "warn" ? AlertTriangle : Info;
  return (
    <div className={cn(
      "flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed",
      tone === "info" && "border-dashed border-[#B3BFF6] bg-[#EEF1FD]/70 text-[#3347B8]",
      tone === "warn" && "border-amber-200 bg-amber-50 text-amber-800",
      tone === "success" && "border-emerald-200 bg-emerald-50 text-emerald-800",
      className,
    )}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Status pill used on integration pages (Connected / Not set up). */
export function SettingsStatusPill({ ok, okLabel = "Connected", offLabel = "Not set up" }: { ok: boolean; okLabel?: string; offLabel?: string }) {
  return (
    <span className={cn(
      "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold ring-1 ring-inset",
      ok ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-amber-50 text-amber-800 ring-amber-200",
    )}>
      <span className={cn("h-1.5 w-1.5 rounded-full", ok ? "bg-emerald-500" : "bg-amber-500")} />
      {ok ? okLabel : offLabel}
    </span>
  );
}
