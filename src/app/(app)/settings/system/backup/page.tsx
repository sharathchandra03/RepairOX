"use client";
/* Settings → System → Backup & Export
   Download the organisation's records as one Excel workbook (one sheet per
   record type). Uses the data this user is allowed to see (store scope + RLS),
   so a store manager gets their stores and an owner gets everything. */
import { useMemo, useState } from "react";
import { DatabaseBackup, Download, FileSpreadsheet, ShieldCheck } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsNote } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RequireCapability } from "@/components/common/require-capability";
import { toast } from "@/components/ui/toaster";
import { useStore } from "@/lib/store";
import { useLeads } from "@/lib/leads-context";
import { useQuotations } from "@/lib/quotations-context";
import { useExpenses } from "@/lib/expense-store";
import { downloadXLSXWorkbook } from "@/lib/csv-utils";
import { displayId } from "@/lib/display-id-core";
import { CAP } from "@/lib/capabilities";
import { cn } from "@/lib/utils";

type Row = Record<string, unknown>;

/* Never export secrets or bulky blobs. */
const SKIP = /password|token|secret|signature|photo|image|logo|attachment|base64|dataurl/i;

/** Flatten records into one sheet: union of keys, nested values as JSON, internal ids shown as business numbers. */
function toSheet(name: string, records: Row[]) {
  const keys: string[] = [];
  for (const r of records) for (const k of Object.keys(r)) if (!keys.includes(k) && !SKIP.test(k)) keys.push(k);
  const rows = records.map((r) => keys.map((k) => {
    const v = r[k];
    if (v == null) return "";
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (typeof v === "string") return k === "id" || /Id$/.test(k) ? displayId(v) : v;
    try { const j = JSON.stringify(v); return j.length > 2000 ? `${j.slice(0, 2000)}…` : j; } catch { return ""; }
  }));
  const headers = keys.map((k) => k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));
  return { name, headers, rows };
}

export default function BackupPage() {
  return (
    <RequireCapability anyOf={CAP.settings.backup} title="Backup is restricted"
      description="Your role can't export the company's data. Ask an administrator to grant Backup & Restore in Settings → Roles & Permissions.">
      <BackupInner />
    </RequireCapability>
  );
}

function BackupInner() {
  const store = useStore();
  const { leads } = useLeads();
  const { quotations } = useQuotations();
  const expenses = useExpenses();
  const sets = useMemo(() => [
    { id: "customers", label: "Customers", rows: store.customers as unknown as Row[] },
    { id: "tickets", label: "Tickets", rows: store.tickets as unknown as Row[] },
    { id: "invoices", label: "Invoices", rows: store.invoices as unknown as Row[] },
    { id: "walkins", label: "Walk-ins", rows: store.walkIns as unknown as Row[] },
    { id: "leads", label: "Leads", rows: leads as unknown as Row[] },
    { id: "quotations", label: "Quotations", rows: quotations as unknown as Row[] },
    { id: "inventory", label: "Inventory items", rows: store.inventory as unknown as Row[] },
    { id: "expenses", label: "Expenses", rows: expenses as unknown as Row[] },
    { id: "companies", label: "Companies", rows: store.companies as unknown as Row[] },
  ], [store.customers, store.tickets, store.invoices, store.walkIns, store.inventory, store.companies, leads, quotations, expenses]);

  const [picked, setPicked] = useState<Set<string>>(() => new Set(["customers", "tickets", "invoices", "leads", "inventory"]));
  const [busy, setBusy] = useState(false);
  const all = picked.size === sets.length;
  const total = sets.filter((s) => picked.has(s.id)).reduce((n, s) => n + s.rows.length, 0);

  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const run = async () => {
    const chosen = sets.filter((s) => picked.has(s.id));
    if (!chosen.length) { toast.error("Pick at least one record type"); return; }
    setBusy(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadXLSXWorkbook(`repairox-backup-${stamp}`, chosen.map((s) => toSheet(s.label, s.rows)));
      toast.success("Backup downloaded", { description: `${total.toLocaleString("en-IN")} records in ${chosen.length} sheet${chosen.length === 1 ? "" : "s"}.` });
    } catch {
      toast.error("The backup could not be created. Try fewer record types.");
    } finally { setBusy(false); }
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "System", href: "/settings/system/preferences" }, { label: "Backup & Export" }]}
      title="Backup & Export"
      description="Download a copy of your records as an Excel workbook, one sheet per record type."
    >
      <SettingsSection title="What to include" description={`${picked.size} of ${sets.length} record types · ${total.toLocaleString("en-IN")} records`} icon={DatabaseBackup}
        action={<button type="button" onClick={() => setPicked(all ? new Set() : new Set(sets.map((s) => s.id)))} className="text-[11.5px] font-semibold text-[#4361EE] hover:underline">{all ? "Clear all" : "Select all"}</button>}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {sets.map((s) => {
            const on = picked.has(s.id);
            return (
              <div key={s.id} role="button" tabIndex={0} onClick={() => toggle(s.id)} onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(s.id); } }}
                className={cn("flex cursor-pointer items-center gap-2.5 rounded-xl border-[1.5px] px-3 py-2 transition", on ? "border-[#B3BFF6] bg-[#F5F7FF]" : "border-border bg-card hover:border-[#4361EE]/30")}>
                <Checkbox checked={on} onChange={() => toggle(s.id)} aria-label={`Include ${s.label}`} />
                <FileSpreadsheet className={cn("h-4 w-4 shrink-0", on ? "text-[#4361EE]" : "text-muted-foreground")} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{s.label}</span>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums text-foreground">{s.rows.length.toLocaleString("en-IN")}</span>
              </div>
            );
          })}
        </div>
        <div className="mt-3 flex justify-end">
          <Button className="rounded-full" onClick={() => void run()} loading={busy} disabled={picked.size === 0}>
            <Download className="h-4 w-4" /> Download backup (.xlsx)
          </Button>
        </div>
      </SettingsSection>

      <SettingsNote>
        <span className="inline-flex items-center gap-1.5 font-semibold"><ShieldCheck className="h-3.5 w-3.5" /> Keep this file safe.</span>{" "}
        It holds customer phone numbers and addresses for the records your role can see. Passwords, photos and attachments are never included.
      </SettingsNote>
    </SettingsPage>
  );
}
