"use client";
/* Supplier (vendor): full page. Company + contacts + billing addresses + delivery locations, the balance owed,
   and every purchase order / goods receipt / bill / payment for this supplier. View Ledger opens Payables
   filtered to this supplier. Built to the View Lead blueprint (view-detail-pages standard). */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Building2, ClipboardList, Contact, Eye, FileText, HandCoins, Mail, MapPin, MoreVertical, Pencil, Phone, Plus, Receipt, Trash2, Truck, Wallet, FileCheck2, PackageCheck, BadgeIndianRupee, ReceiptText } from "lucide-react";
import { BackPill } from "@/components/common/back-pill";
import { DetailField, DetailHero, DetailSection, SectionEditButton, SummaryCard } from "@/components/common/detail-page";
import { PinnedRail } from "@/components/common/pinned-rail";
import { AddVendorModal } from "@/components/inventory/add-vendor-modal";
import { AddressFields, F, GstFields, type AddressErrors } from "@/components/inventory/supplier-fields";
import { ToneChip, fmtDate } from "@/components/inventory/doc-ui";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dropdown, MenuItem } from "@/components/ui/dropdown";
import { SegmentedTabs } from "@/components/ui/tabs";
import { Pagination } from "@/components/ui/pagination";
import { DateRangePicker } from "@/components/filters/date-range-picker";
import { STANDARD_DATE_STRIP, isInListDateRange, type ListDatePreset } from "@/lib/date-filter";
import { Input } from "@/components/ui/input";
import { RoxCenteredForm } from "@/components/ui/rox-centered-form";
import { toast } from "@/components/ui/toaster";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { usePayables } from "@/lib/payables-context";
import { usePermissions } from "@/lib/permissions-context";
import { CAP, allow } from "@/lib/capabilities";
import { DOC_META, docValue, type Vendor } from "@/lib/inventory-ops";
import { KIND_LABEL, PAY_STATE_CHIP, billOutstanding, billState, creditNoteDue, netOwed, vendorSummaries } from "@/lib/supplier-payables";
import { addressLines, blankAddress, blankContact, checkGstin, gstTypeNeedsNumber, isEmail, isPincode, type PartyAddress, type PartyContact } from "@/lib/supplier-profile";
import { cn, formatINR } from "@/lib/utils";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const ledgerHref = (name: string, tab?: string, vendorId?: string) => `/accounts/payables?supplier=${encodeURIComponent(name)}${tab ? `&tab=${tab}` : ""}${vendorId ? `&from=${encodeURIComponent(vendorId)}` : ""}`;

const supplierLedgerHref = (name: string, vendorId: string) => `/accounts/payables/supplier/${encodeURIComponent(name)}?from=${encodeURIComponent(`/inventory/vendors/${vendorId}`)}`;
function CardMenu({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  return (
    <Dropdown width="w-40" trigger={({ toggle }) => <button type="button" aria-label="More" onClick={toggle} className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted"><MoreVertical className="h-4 w-4" /></button>}>
      {(close) => <><MenuItem icon={Pencil} onClick={() => { close(); onEdit(); }}>Edit</MenuItem><MenuItem icon={Trash2} danger onClick={() => { close(); onDelete(); }}>Delete</MenuItem></>}
    </Dropdown>
  );
}
const AddLink = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline"><Plus className="h-3 w-3" />{children}</button>
);

export default function SupplierPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = usePermissions();
  const { vendors, docs, ready, saveVendor, removeVendors } = useInventoryOps();
  const { bills, payments, allocations, refunds } = usePayables();
  const canManage = allow(can, CAP.inventory.vendors);
  const canPayables = allow(can, CAP.payables.view);
  const canRecord = allow(can, CAP.payables.record), canPay = allow(can, CAP.payables.pay);
  const canPO = allow(can, CAP.inventory.purchase);
  const vendor = vendors.find((v) => v.id === decodeURIComponent(id));
  const [editOpen, setEditOpen] = useState(false);
  const [recPreset, setRecPreset] = useState<ListDatePreset>("all");
  const [recFrom, setRecFrom] = useState("");
  const [recTo, setRecTo] = useState("");
  const [recPage, setRecPage] = useState(1);
  const [recSize, setRecSize] = useState(10);
  const [contactEdit, setContactEdit] = useState<PartyContact | null>(null);
  const [addrEdit, setAddrEdit] = useState<{ kind: "billing" | "delivery"; value: PartyAddress } | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: "contact" | "billing" | "delivery" | "supplier"; id: string }>(null);

  const mine = useMemo(() => (vendor ? docs.filter((d) => same(d.party, vendor.name)) : []), [docs, vendor]);
  const recFiltered = useMemo(() => mine.filter((d) => isInListDateRange(d.createdAt, recPreset, recFrom, recTo)), [mine, recPreset, recFrom, recTo]);
  const recPages = Math.max(1, Math.ceil(recFiltered.length / recSize));
  const recRows = recFiltered.slice((Math.min(recPage, recPages) - 1) * recSize, Math.min(recPage, recPages) * recSize);
  const myBills = useMemo(() => (vendor ? bills.filter((b) => same(b.vendorName, vendor.name)) : []), [bills, vendor]);
  const myPays = useMemo(() => (vendor ? payments.filter((p) => same(p.vendorName, vendor.name)) : []), [payments, vendor]);
  const summary = useMemo(() => (vendor ? vendorSummaries(bills, payments, allocations, docs, Date.now(), refunds).find((s) => same(s.vendor, vendor.name)) : undefined), [bills, payments, allocations, docs, refunds, vendor]);

  if (!vendor) return <div className="space-y-4"><BackPill href="/inventory/vendors" label="Back to Suppliers" /><p className="py-16 text-center text-muted-foreground">{ready ? "This supplier doesn't exist or you don't have access to it." : "Loading…"}</p></div>;

  const update = async (patch: Partial<Vendor>, ok?: string) => { if (await saveVendor({ ...vendor, ...patch })) { if (ok) toast.success(ok); return true; } return false; };
  const contacts = vendor.contacts ?? [], billing = vendor.billingAddresses ?? [], delivery = vendor.deliveryLocations ?? [];
  const owedNet = summary ? netOwed(summary) : 0;
  const netPayable = Math.max(owedNet, 0);
  // Credit notes only (no cash refunds): unused credit already booked in Accounts, plus credit agreed on purchase returns that Accounts has not recorded yet.
  const creditBooked = summary?.credits ?? 0;
  const creditPending = mine.filter((d) => d.type === "vendor_return" && d.status !== "cancelled").reduce((n, d) => n + creditNoteDue(d, bills), 0);
  const openPOs = mine.filter((d) => d.type === "purchase_order" && (d.status === "sent" || d.status === "partial")).length;
  const pan = vendor.gstNumber && checkGstin(vendor.gstNumber).pan;
  const canDelete = canManage && mine.length === 0 && myBills.length === 0 && myPays.length === 0;
  const hasAddress = !!(vendor.address || vendor.city || vendor.pincode);
  const primaryAddr = { line1: vendor.address, line2: vendor.addressLine2 ?? "", city: vendor.city ?? "", state: vendor.state ?? "", pincode: vendor.pincode ?? "", country: vendor.country ?? "" };
  const jump = (sec: string) => document.getElementById(sec)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const saveContact = async (c: PartyContact) => { if (await update({ contacts: contacts.some((x) => x.id === c.id) ? contacts.map((x) => (x.id === c.id ? c : x)) : [...contacts, c] }, "Contact saved")) setContactEdit(null); };
  const saveAddress = async (kind: "billing" | "delivery", a: PartyAddress) => {
    const list = kind === "billing" ? billing : delivery;
    const next = list.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? a : x)) : [...list, a];
    if (await update(kind === "billing" ? { billingAddresses: next } : { deliveryLocations: next }, kind === "billing" ? "Billing address saved" : "Delivery location saved")) setAddrEdit(null);
  };
  async function doConfirm() {
    if (!confirm) return;
    if (confirm.kind === "contact") await update({ contacts: contacts.filter((c) => c.id !== confirm.id) }, "Contact removed");
    else if (confirm.kind === "billing") await update({ billingAddresses: billing.filter((a) => a.id !== confirm.id) }, "Billing address removed");
    else if (confirm.kind === "delivery") await update({ deliveryLocations: delivery.filter((a) => a.id !== confirm.id) }, "Delivery location removed");
    else if (confirm.kind === "supplier") { const n = await removeVendors([vendor!.id]); if (n) { toast.success("Supplier deleted"); router.push("/inventory/vendors"); } }
    setConfirm(null);
  }

  const addrCard = (a: PartyAddress, kind: "billing" | "delivery") => (
    <div key={a.id} className="rounded-xl border border-border bg-muted/20 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12px] font-semibold text-muted-foreground">{a.label || "Location"}</p>
        {canManage && <CardMenu onEdit={() => setAddrEdit({ kind, value: a })} onDelete={() => setConfirm({ kind, id: a.id })} />}
      </div>
      <div className="mt-1 space-y-0.5 text-[13px] leading-snug text-foreground">{addressLines(a).map((l, i) => <p key={i}>{l}</p>)}</div>
      {(a.gstin || a.gstType) && <p className="mt-2 text-[12px] text-muted-foreground">{a.gstin && <>GSTIN: <span className="font-medium text-foreground">{a.gstin}</span><br /></>}Type: {a.gstType || "Regular"}</p>}
    </div>
  );

  return (
    <div className="space-y-6">
      <BackPill href="/inventory/vendors" label="Back to Suppliers" />
      <DetailHero>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[#4361EE] text-white shadow-[0_8px_20px_-8px_rgba(67,97,238,0.6)]"><Truck className="h-6 w-6" /></span>
            <div className="min-w-0">
              <h1 className="font-display text-xl font-extrabold leading-tight text-foreground sm:text-2xl">{vendor.name}</h1>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{vendor.id}{vendor.gstNumber ? ` · GST ${vendor.gstNumber}` : ""}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[11px] font-semibold text-[#3347B8] ring-1 ring-inset ring-[#4361EE]/20">Supplier</span>
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", vendor.active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-zinc-100 text-zinc-600 ring-zinc-200")}>{vendor.active ? "Active" : "Inactive"}</span>
                {vendor.gstType && <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground ring-1 ring-inset ring-border">GST: {vendor.gstType}</span>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {canPayables && <Button variant="outline" className="gap-2" onClick={() => router.push(supplierLedgerHref(vendor.name, vendor.id))}><Eye className="h-4 w-4" />View Ledger</Button>}
            {canManage && <Button className="gap-2" onClick={() => setEditOpen(true)}><Pencil className="h-4 w-4" />Edit Company Details</Button>}
            {canDelete && <Button variant="outline" className="gap-2 text-rose-600" onClick={() => setConfirm({ kind: "supplier", id: vendor.id })}><Trash2 className="h-4 w-4" />Delete</Button>}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCard label="Net payable" value={canPayables ? formatINR(netPayable) : "—"} tone={netPayable > 0 ? "text-foreground" : undefined} />
          <SummaryCard label="Overdue" value={canPayables ? formatINR(summary?.overdue ?? 0) : "—"} tone={(summary?.overdue ?? 0) > 0 ? "text-[#B42318]" : undefined} />
          <SummaryCard label="Received, not invoiced" value={canPayables ? formatINR(summary?.unbilled ?? 0) : "—"} />
          <SummaryCard label="Advances & credits" value={canPayables ? formatINR((summary?.advances ?? 0) + (summary?.credits ?? 0)) : "—"} tone="text-emerald-700" />
          <SummaryCard label="Open POs" value={openPOs} />
          <SummaryCard label="Lead time" value={vendor.leadTimeDays != null ? `${vendor.leadTimeDays} days` : "—"} />
        </div>
      </DetailHero>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <DetailSection id="company" icon={Building2} title="Primary Company Details" accent="blue" action={canManage ? <SectionEditButton onClick={() => setEditOpen(true)} label="Edit Company Details" /> : undefined}>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-muted-foreground">Tags</span>
              {(vendor.tags ?? []).length ? (vendor.tags ?? []).map((t) => <span key={t} className="rounded-full bg-[#EEF1FD] px-2.5 py-0.5 text-[12px] font-semibold text-[#3347B8]">{t}</span>) : <span className="text-[12px] text-muted-foreground">No tags</span>}
            </div>
            <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              <DetailField label="Company name" value={vendor.name} />
              <DetailField label="Reference" value={vendor.referenceCode || "—"} />
              <DetailField label="Company email" value={vendor.email || "—"} />
              <DetailField label="Mobile number" value={vendor.phone || "—"} />
              <DetailField label="GST number" value={vendor.gstNumber || "—"} />
              <DetailField label="GST type" value={vendor.gstType || "—"} />
              <DetailField label="PAN (from GST number)" value={pan || "—"} />
              <DetailField label="Payment terms" value={vendor.paymentTerms || "—"} />
              <DetailField label="Lead time" value={vendor.leadTimeDays != null ? `${vendor.leadTimeDays} days` : "—"} />
              <DetailField label="Added on" value={vendor.createdAt ? fmtDate(vendor.createdAt) : "—"} />
            </div>
            {vendor.notes && <p className="mt-4 rounded-xl border border-border bg-muted/20 p-3 text-[13px] text-foreground"><span className="mb-1 block text-[11px] font-medium text-muted-foreground">Notes</span>{vendor.notes}</p>}
          </DetailSection>

          <DetailSection id="contacts" icon={Contact} title="Contact Details" accent="green" delay={0.04} action={canManage ? <AddLink onClick={() => setContactEdit(blankContact())}>Add additional contact details</AddLink> : undefined}>
            {vendor.contactPerson || vendor.contactEmail || contacts.length ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(vendor.contactPerson || vendor.contactEmail) && (
                  <div className="rounded-xl border border-border bg-muted/20 p-4">
                    <div className="flex items-start justify-between"><p className="text-[13px] font-semibold">{vendor.contactPerson || "Primary contact"}</p><span className="rounded-full bg-[#EEF1FD] px-2 py-0.5 text-[10.5px] font-semibold text-[#3347B8]">Primary</span></div>
                    {vendor.contactEmail && <p className="mt-2 flex items-center gap-2 text-[13px]"><Mail className="h-3.5 w-3.5 text-muted-foreground" /><a className="truncate hover:underline" href={`mailto:${vendor.contactEmail}`}>{vendor.contactEmail}</a></p>}
                    {vendor.phone && <p className="mt-1 flex items-center gap-2 text-[13px]"><Phone className="h-3.5 w-3.5 text-muted-foreground" /><a className="hover:underline" href={`tel:${vendor.phone}`}>{vendor.phone}</a></p>}
                  </div>
                )}
                {contacts.map((c) => (
                  <div key={c.id} className="rounded-xl border border-border bg-muted/20 p-4">
                    <div className="flex items-start justify-between gap-2"><div><p className="text-[13px] font-semibold">{c.name}</p>{c.designation && <p className="text-[12px] text-muted-foreground">{c.designation}</p>}</div>
                      {canManage && <CardMenu onEdit={() => setContactEdit(c)} onDelete={() => setConfirm({ kind: "contact", id: c.id })} />}</div>
                    {c.email && <p className="mt-2 flex items-center gap-2 text-[13px]"><Mail className="h-3.5 w-3.5 text-muted-foreground" /><a className="truncate hover:underline" href={`mailto:${c.email}`}>{c.email}</a></p>}
                    {c.phone && <p className="mt-1 flex items-center gap-2 text-[13px]"><Phone className="h-3.5 w-3.5 text-muted-foreground" /><a className="hover:underline" href={`tel:${c.phone}`}>{c.phone}</a></p>}
                  </div>
                ))}
              </div>
            ) : <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">No contacts yet.</p>}
          </DetailSection>

          <DetailSection id="billing" icon={MapPin} title="Billing Addresses" accent="indigo" delay={0.06} action={canManage ? <AddLink onClick={() => setAddrEdit({ kind: "billing", value: blankAddress(`Location ${billing.length + 2}`) })}>Add billing address</AddLink> : undefined}>
            {hasAddress || billing.length ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {hasAddress && (
                  <div className="rounded-xl border border-border bg-muted/20 p-4">
                    <div className="flex items-start justify-between"><p className="text-[12px] font-semibold text-muted-foreground">Location 1 · Registered</p><span className="rounded-full bg-[#EEF1FD] px-2 py-0.5 text-[10.5px] font-semibold text-[#3347B8]">Primary</span></div>
                    <div className="mt-1 space-y-0.5 text-[13px] leading-snug">{addressLines(primaryAddr).map((l, i) => <p key={i}>{l}</p>)}</div>
                    <p className="mt-2 text-[12px] text-muted-foreground">{vendor.gstNumber && <>GSTIN: <span className="font-medium text-foreground">{vendor.gstNumber}</span><br /></>}Type: {vendor.gstType || "Regular"}</p>
                  </div>
                )}
                {billing.map((a) => addrCard(a, "billing"))}
              </div>
            ) : <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">No billing address yet.</p>}
          </DetailSection>

          <DetailSection id="delivery" icon={Truck} title="Delivery Locations" accent="violet" delay={0.08} action={canManage ? <AddLink onClick={() => setAddrEdit({ kind: "delivery", value: blankAddress(`Location ${delivery.length + 1}`) })}>Add delivery location</AddLink> : undefined}>
            {delivery.length ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{delivery.map((a) => addrCard(a, "delivery"))}</div>
              : <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">No delivery locations yet. Add the places this supplier ships from.</p>}
          </DetailSection>

          {canPayables && (
            <DetailSection id="balance" icon={Wallet} title="Balance" accent="emerald" delay={0.1} action={<Link href={supplierLedgerHref(vendor.name, vendor.id)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline"><Eye className="h-3 w-3" />View Ledger</Link>}>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-rose-200 bg-gradient-to-br from-rose-50 to-white p-5">
                  <div className="flex items-center gap-2.5"><span className="grid h-9 w-9 place-items-center rounded-xl bg-rose-100 text-rose-600"><Wallet className="h-[18px] w-[18px]" /></span><p className="text-[12.5px] font-semibold text-rose-700">Net payables</p></div>
                  <p className="mt-3 text-[1.75rem] font-extrabold leading-none tabular-nums text-rose-700">{formatINR(netPayable)}</p>
                  <p className="mt-2 text-[12px] leading-snug text-muted-foreground">What you owe this supplier: invoices owed + received not yet invoiced, less advances and credit notes.</p>
                </div>
                <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-5">
                  <div className="flex items-center gap-2.5"><span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-100 text-emerald-600"><ReceiptText className="h-[18px] w-[18px]" /></span><p className="text-[12.5px] font-semibold text-emerald-700">Credit note value</p></div>
                  <p className="mt-3 text-[1.75rem] font-extrabold leading-none tabular-nums text-emerald-700">{formatINR(creditBooked)}</p>
                  <p className="mt-2 text-[12px] leading-snug text-muted-foreground">Unused credit notes from purchase returns. Already taken off Net payables and applied to your next supplier invoice.</p>
                  {creditPending > 0 && <p className="mt-2.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11.5px] font-medium text-amber-800">{formatINR(creditPending)} more agreed on purchase returns, not recorded in Accounts yet. <Link className="underline" href="/inventory/vendor-returns">Open returns</Link></p>}
                </div>
              </div>
              {summary && (
                <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {([
                    { label: "Supplier invoices owed", value: summary.outstanding, hint: "Billed, not yet paid", Icon: FileCheck2, box: "border-rose-200 bg-rose-50/60", chip: "bg-rose-100 text-rose-600", text: "text-rose-700" },
                    { label: "Received, not invoiced", value: summary.unbilled, hint: "GRNs and direct purchases", Icon: PackageCheck, box: "border-amber-200 bg-amber-50/60", chip: "bg-amber-100 text-amber-600", text: "text-amber-700" },
                    { label: "Less: advances paid", value: summary.advances, hint: "Paid, not yet applied", Icon: BadgeIndianRupee, box: "border-sky-200 bg-sky-50/60", chip: "bg-sky-100 text-sky-600", text: "text-sky-700" },
                    { label: "Less: credit notes", value: summary.credits, hint: "From purchase returns", Icon: ReceiptText, box: "border-emerald-200 bg-emerald-50/60", chip: "bg-emerald-100 text-emerald-600", text: "text-emerald-700" },
                  ] as const).map((t) => (
                    <div key={t.label} className={`flex min-h-[104px] flex-col rounded-2xl border p-4 ${t.box}`}>
                      <div className="flex items-center gap-2"><span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${t.chip}`}><t.Icon className="h-3.5 w-3.5" /></span><p className="text-[12px] font-semibold text-foreground/80">{t.label}</p></div>
                      <p className={`mt-2.5 text-[1.2rem] font-extrabold leading-none tabular-nums ${t.text}`}>{formatINR(t.value)}</p>
                      <p className="mt-auto pt-2 text-[11px] text-muted-foreground">{t.hint}</p>
                    </div>
                  ))}
                </div>
              )}
            </DetailSection>
          )}

          <DetailSection id="records" icon={ClipboardList} title="Purchase Orders, Goods Received & Returns" accent="amber" delay={0.12} action={canPO ? <Link href={`/inventory/purchase-orders/new?vendor=${encodeURIComponent(vendor.name)}`}><Button size="sm" className="gap-1.5 rounded-full"><Plus className="h-3.5 w-3.5" />New purchase order</Button></Link> : undefined}>
            {mine.length ? (
              <div className="space-y-3">
                <SegmentedTabs size="sm" options={STANDARD_DATE_STRIP} value={recPreset} onChange={(v) => { setRecPreset(v as ListDatePreset); setRecPage(1); }} />
                <DateRangePicker open={recPreset === "custom"} from={recFrom} to={recTo} onFromChange={(v) => { setRecFrom(v); setRecPage(1); }} onToChange={(v) => { setRecTo(v); setRecPage(1); }} />
                <div className="overflow-hidden rounded-xl border border-border">
                  <table className="w-full table-fixed text-[13px]">
                    <colgroup><col style={{ width: "20%" }} /><col style={{ width: "26%" }} /><col style={{ width: "18%" }} /><col style={{ width: "16%" }} /><col style={{ width: "20%" }} /></colgroup>
                    <thead className="bg-[#EEF1FD] text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]"><tr><th className="px-4 py-3 text-left">Document</th><th className="px-4 py-3 text-center">Type</th><th className="px-4 py-3 text-center">Date</th><th className="px-4 py-3 text-center">Value</th><th className="px-4 py-3 text-center">Status</th></tr></thead>
                    <tbody>{recRows.map((d) => { const st = DOC_META[d.type].statuses[d.status]; return (
                      <tr key={d.id} className="h-[52px] border-t border-border align-middle">
                        <td className="px-4 py-2 text-left"><Link href={`/inventory/docs/${d.id}`} className="font-bold text-[#4361EE] hover:underline">{d.id}</Link></td>
                        <td className="px-4 py-2 text-center text-muted-foreground">{DOC_META[d.type].label}</td>
                        <td className="px-4 py-2 text-center text-muted-foreground">{fmtDate(d.createdAt)}</td>
                        <td className="px-4 py-2 text-center font-semibold tabular-nums">{DOC_META[d.type].hasCost && allow(can, CAP.sensitive.viewCost) ? formatINR(docValue(d)) : "—"}</td>
                        <td className="px-4 py-2"><div className="mx-auto w-full max-w-[150px]"><ToneChip tone={st?.tone ?? "neutral"} label={st?.label ?? d.status} /></div></td></tr>); })}
                      {!recRows.length && <tr className="border-t border-border"><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No documents in this date range.</td></tr>}
                    </tbody></table>
                </div>
                <Pagination page={Math.min(recPage, recPages)} totalPages={recPages} onPageChange={setRecPage} totalItems={recFiltered.length} pageSize={recSize} onPageSizeChange={(n) => { setRecSize(n); setRecPage(1); }} itemLabel="document" />
              </div>
            ) : <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">No purchase orders or goods received for this supplier yet.</p>}
          </DetailSection>

          {canPayables && (
            <DetailSection id="bills" icon={Receipt} title="Supplier Invoices & Payments" accent="teal" delay={0.14} action={<Link href={ledgerHref(vendor.name, undefined, vendor.id)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4361EE] hover:underline"><Eye className="h-3 w-3" />Open in Payables</Link>}>
              {myBills.length || myPays.length ? (
                <div className="space-y-4">
                  {myBills.length > 0 && (
                    <div className="overflow-hidden rounded-xl border border-border">
                      <table className="w-full text-[13px]"><thead className="bg-[#EEF1FD] text-left text-[10px] font-semibold uppercase tracking-wider text-[#4361EE]"><tr><th className="px-3 py-2">No.</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Due</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2 text-center">Status</th></tr></thead>
                        <tbody>{myBills.slice(0, 10).map((b) => { const chip = b.kind === "invoice" ? PAY_STATE_CHIP[billState(b, allocations)] : { label: b.status === "void" ? "Void" : b.kind === "proforma" ? (b.status === "invoiced" ? "Invoiced" : "Awaiting invoice") : "Credit", tone: (b.status === "void" ? "neutral" : "info") as "neutral" | "info" }; return (
                          <tr key={b.id} className="border-t border-border"><td className="px-3 py-2"><Link href={`/accounts/payables/${b.id}`} className="font-bold text-[#4361EE] hover:underline">{b.id}</Link></td><td className="px-3 py-2 text-muted-foreground">{KIND_LABEL[b.kind]}</td><td className="px-3 py-2 text-muted-foreground">{b.dueDate ? fmtDate(b.dueDate) : "—"}</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">{b.kind === "credit_note" ? "−" : ""}{formatINR(b.total)}</td><td className="px-3 py-2 text-right font-bold tabular-nums">{b.kind === "invoice" ? formatINR(billOutstanding(b, allocations)) : "—"}</td><td className="w-36 px-3 py-2"><ToneChip tone={chip.tone} label={chip.label} /></td></tr>); })}</tbody></table>
                    </div>
                  )}
                  {myPays.length > 0 && <p className="text-[12.5px] text-muted-foreground">{myPays.filter((p) => p.status === "posted").length} payment{myPays.filter((p) => p.status === "posted").length === 1 ? "" : "s"} recorded, {formatINR(myPays.filter((p) => p.status === "posted").reduce((n, p) => n + p.amount, 0))} paid in total. <Link className="font-semibold text-[#4361EE] hover:underline" href={ledgerHref(vendor.name, "payments", vendor.id)}>See payments</Link></p>}
                </div>
              ) : <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">No supplier invoices or payments yet.</p>}
            </DetailSection>
          )}
        </div>

        <PinnedRail>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick actions</h3>
            <div className="mt-3 space-y-2">
              {canPayables && <Link href={supplierLedgerHref(vendor.name, vendor.id)} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40"><span className="grid h-8 w-8 place-items-center rounded-lg bg-[#EEF1FD] text-[#4361EE]"><Eye className="h-4 w-4" /></span><span><span className="block text-[13px] font-semibold">View ledger</span><span className="block text-[11.5px] text-muted-foreground">What we bought, paid and still owe</span></span></Link>}
              {canPO && <Link href={`/inventory/purchase-orders/new?vendor=${encodeURIComponent(vendor.name)}`} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40"><span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-50 text-amber-700"><ClipboardList className="h-4 w-4" /></span><span><span className="block text-[13px] font-semibold">New purchase order</span><span className="block text-[11.5px] text-muted-foreground">Starts with this supplier selected</span></span></Link>}
              {canRecord && <Link href={`/accounts/payables?new=invoice&vendor=${encodeURIComponent(vendor.name)}`} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40"><span className="grid h-8 w-8 place-items-center rounded-lg bg-teal-50 text-teal-700"><FileText className="h-4 w-4" /></span><span><span className="block text-[13px] font-semibold">Record supplier bill</span><span className="block text-[11.5px] text-muted-foreground">When this supplier's invoice arrives</span></span></Link>}
              {canPay && <Link href={`/accounts/payables?pay=1&vendor=${encodeURIComponent(vendor.name)}`} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 transition hover:bg-muted/40"><span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><HandCoins className="h-4 w-4" /></span><span><span className="block text-[13px] font-semibold">Record payment</span><span className="block text-[11.5px] text-muted-foreground">Pay or advance to this supplier</span></span></Link>}
              {canManage && <button type="button" onClick={() => update({ active: !vendor.active }, vendor.active ? "Marked inactive" : "Marked active")} className="flex w-full items-center gap-3 rounded-xl border border-border px-4 py-3 text-left transition hover:bg-muted/40"><span className="grid h-8 w-8 place-items-center rounded-lg bg-zinc-100 text-zinc-600"><Building2 className="h-4 w-4" /></span><span><span className="block text-[13px] font-semibold">{vendor.active ? "Mark inactive" : "Mark active"}</span><span className="block text-[11.5px] text-muted-foreground">{vendor.active ? "Hide from new purchase orders" : "Allow on new purchase orders"}</span></span></button>}
            </div>
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">On this page</h3>
            <div className="mt-2 flex flex-col">
              {[["company", "Primary company details"], ["contacts", "Contact details"], ["billing", "Billing addresses"], ["delivery", "Delivery locations"], ...(canPayables ? [["balance", "Balance"]] : []), ["records", "Purchase orders & goods received"], ...(canPayables ? [["bills", "Invoices & payments"]] : [])].map(([k, l]) => (
                <button key={k} type="button" onClick={() => jump(k)} className="rounded-lg px-2 py-1.5 text-left text-[13px] font-medium text-foreground transition hover:bg-[#EEF1FD] hover:text-[#4361EE]">{l}</button>
              ))}
            </div>
          </div>
        </PinnedRail>
      </div>

      <AddVendorModal open={editOpen} vendor={vendor} onClose={() => setEditOpen(false)} />
      <ContactDialog value={contactEdit} onClose={() => setContactEdit(null)} onSave={saveContact} isNew={!!contactEdit && !contacts.some((c) => c.id === contactEdit.id)} />
      <AddressDialog value={addrEdit} onClose={() => setAddrEdit(null)} onSave={saveAddress} isNew={!!addrEdit && !(addrEdit.kind === "billing" ? billing : delivery).some((a) => a.id === addrEdit.value.id)} />
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} onConfirm={doConfirm} title={confirm?.kind === "supplier" ? `Delete ${vendor.name}?` : "Remove this entry?"}
        description={confirm?.kind === "supplier" ? "This supplier has no purchase documents, bills or payments, so it can be deleted." : "This can't be undone."} confirmLabel={confirm?.kind === "supplier" ? "Delete supplier" : "Remove"} />
    </div>
  );
}

function ContactDialog({ value, onClose, onSave, isNew }: { value: PartyContact | null; onClose: () => void; onSave: (c: PartyContact) => void; isNew: boolean }) {
  const [c, setC] = useState<PartyContact>(blankContact());
  const [seen, setSeen] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  if (value && seen !== value.id) { setSeen(value.id); setC(value); setTried(false); }
  if (!value && seen) setSeen(null);
  const err = { name: !c.name.trim() ? "Enter a name" : "", email: c.email.trim() && !isEmail(c.email) ? "This email doesn't look right" : "", any: !c.email.trim() && !c.phone.trim() ? "Add an email or a phone number" : "" };
  const bad = !!(err.name || err.email || err.any);
  return (
    <RoxCenteredForm open={!!value} onClose={onClose} width="max-w-lg" icon={Contact} title={isNew ? "Add contact" : "Edit contact"} subtitle="Additional contact at this supplier"
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => { setTried(true); if (!bad) onSave({ ...c, name: c.name.trim(), email: c.email.trim(), phone: c.phone.trim(), designation: c.designation.trim() }); }}>Save</Button></div>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <F label="Name" required error={tried ? err.name : ""}><Input invalid={tried && !!err.name} value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></F>
        <F label="Designation"><Input value={c.designation} onChange={(e) => setC({ ...c, designation: e.target.value })} /></F>
        <F label="Email" error={tried ? err.email : ""}><Input type="email" invalid={tried && !!err.email} value={c.email} onChange={(e) => setC({ ...c, email: e.target.value })} /></F>
        <F label="Phone no."><Input type="tel" value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} /></F>
        {tried && err.any && <p className="text-[12px] font-medium text-rose-600 sm:col-span-2">{err.any}</p>}
      </div>
    </RoxCenteredForm>
  );
}

function AddressDialog({ value, onClose, onSave, isNew }: { value: { kind: "billing" | "delivery"; value: PartyAddress } | null; onClose: () => void; onSave: (kind: "billing" | "delivery", a: PartyAddress) => void; isNew: boolean }) {
  const [a, setA] = useState<PartyAddress>(blankAddress());
  const [seen, setSeen] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  if (value && seen !== value.value.id) { setSeen(value.value.id); setA(value.value); setTried(false); }
  if (!value && seen) setSeen(null);
  const india = (a.country || "India") === "India";
  const errors: AddressErrors & { gstin?: string } = {};
  if (!a.line1.trim()) errors.line1 = "Enter the address";
  if (india ? !isPincode(a.pincode) : !a.pincode.trim()) errors.pincode = "Enter a valid pincode";
  if (!a.city.trim()) errors.city = "Enter the city";
  if (!a.state.trim()) errors.state = "Select the state";
  if (a.gstin.trim() && gstTypeNeedsNumber(a.gstType)) { const g = checkGstin(a.gstin); if (!g.ok) errors.gstin = g.reason; }
  const kind = value?.kind ?? "billing";
  return (
    <RoxCenteredForm open={!!value} onClose={onClose} width="max-w-2xl" icon={MapPin} title={`${isNew ? "Add" : "Edit"} ${kind === "billing" ? "billing address" : "delivery location"}`} subtitle={a.label || undefined}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => { setTried(true); if (!Object.keys(errors).length && value) onSave(value.kind, { ...a, label: a.label.trim() || "Location", line1: a.line1.trim(), gstin: a.gstin.trim().toUpperCase() }); }}>Save</Button></div>}>
      <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
        <F label="Location name" className="sm:col-span-2"><Input placeholder="e.g. Mumbai warehouse" value={a.label} onChange={(e) => setA({ ...a, label: e.target.value })} /></F>
        <AddressFields value={a} errors={tried ? errors : {}} onChange={(p) => setA({ ...a, ...p })} />
        <GstFields gstin={a.gstin} gstType={a.gstType} error={tried ? errors.gstin : undefined} onChange={(p) => setA({ ...a, ...(p.gstNumber !== undefined ? { gstin: p.gstNumber } : {}), ...(p.gstType !== undefined ? { gstType: p.gstType } : {}) })} onVerified={({ state }) => setA((x) => ({ ...x, state, country: "India" }))} />
      </div>
    </RoxCenteredForm>
  );
}
