"use client";
import { HeroStars } from "@/components/common/detail-page";
import { useStoreSettings } from "@/lib/store-settings";
import { BackLink } from "@/components/common/back-pill";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Save, Plus, Package, Wrench, Tag, CheckCircle2, Hash, Printer } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { SegmentedTabs } from "@/components/ui/tabs";
import { InfoHint } from "@/components/ui/info-hint";
import { NoPermission } from "@/components/common/no-permission";
import { ItemUnitsPanel } from "@/components/inventory/item-units-panel";
import { PrintLabelsDialog } from "@/components/inventory/print-labels-dialog";
import { useInventoryActions } from "@/lib/use-inventory-actions";
import { useInventoryOps } from "@/lib/inventory-ops-context";
import { deleteInventoryImages } from "@/lib/inventory-images";
import { CAP, allow } from "@/lib/capabilities";
import { usePermissions } from "@/lib/permissions-context";
import { useStore } from "@/lib/store";
import { cn, formatINR } from "@/lib/utils";
import {
  InventoryItemFields,
  emptyInventoryForm,
  inventoryFormFromItem,
  validateInventoryForm,
  invalidInventoryFields,
  focusFirstInvalidField,
  buildInventoryItem,
  inventoryUpdateFromForm,
  itemSectionNav,
  mainSupplierName,
  repairDraftsFor,
  type RepairDraft,
  type InventoryFormValues,
  type InventoryFieldKey,
} from "@/components/inventory/inventory-item-form";

export default function AddItemPage() {
  const { can } = usePermissions();
  const { addInventoryItem, updateInventoryItem, inventory } = useStore();
  const { settings: storeSettings } = useStoreSettings();
  const itemDefaults = storeSettings.inventoryConfig.defaults;
  const ops = useInventoryOps();
  const { adjust: postStock } = useInventoryActions();
  const params = useSearchParams();
  const router = useRouter();
  const [labelOpen, setLabelOpen] = useState(false);
  // After "Save & Add New" the form is blank again, so the item just saved stays one click away for its labels.
  const [justSaved, setJustSaved] = useState<{ id: string; name: string; units: number } | null>(null);
  const [justLabelOpen, setJustLabelOpen] = useState(false);
  const autoLabels = useRef(false);
  const editId = params.get("edit");
  const editItem = editId ? inventory.find((i) => i.id === editId) : null;
  const isEdit = !!editItem;
  // ?copy=<sku> pre-fills a NEW item from an existing one (SKU/codes/stock cleared).
  const copyId = params.get("copy");
  const copyItem = !editId && copyId ? inventory.find((i) => i.id === copyId) : null;

  const [values, setValues] = useState<InventoryFormValues>(() => emptyInventoryForm(itemDefaults));
  const [toast, setToast] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [tab, setTab] = useState<"main" | "units">(params.get("tab") === "units" ? "units" : "main");
  const [active, setActive] = useState("sec-info");
  const [invalid, setInvalid] = useState<Set<InventoryFieldKey>>(() => new Set());
  // Following a link such as ?edit=SKU&tab=units from this same page (after a save) must switch the tab.
  useEffect(() => { setTab(params.get("tab") === "units" ? "units" : "main"); }, [params]);

  // Populate form values when editing an existing item (opening fields are not
  // re-editable on edit — see inventoryFormFromItem). Wait for the supplier
  // register so the supplier rows are not lost on the first save.
  useEffect(() => {
    if (hydrated || !ops.ready) return;
    if (editItem) {
      setValues({ ...inventoryFormFromItem(editItem, ops.suppliersFor(editItem.id)), repairs: repairDraftsFor(editItem.id, inventory) });
      setHydrated(true);
    } else if (copyItem) {
      setValues({
        ...inventoryFormFromItem(copyItem, ops.suppliersFor(copyItem.id).map((s) => ({ ...s, id: crypto.randomUUID(), itemId: "", lastPurchasedAt: undefined }))),
        sku: "", itemCode: "", serviceCode: "", barcode: "", name: `${copyItem.name} (copy)`, currentStock: "", buyingQty: "", openingUnitCost: "",
      });
      setHydrated(true);
    }
  }, [editItem, copyItem, hydrated, ops, inventory]);

  const set = (patch: Partial<InventoryFormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    if (invalid.size) {
      setInvalid((prev) => {
        if (!Object.keys(patch).some((k) => prev.has(k as InventoryFieldKey))) return prev;
        const next = new Set(prev);
        Object.keys(patch).forEach((k) => next.delete(k as InventoryFieldKey));
        return next;
      });
    }
  };
  const isService = values.kind === "service";

  function flashToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }

  // Creating a NEW item needs create/manage_inventory; EDITING an existing item
  // needs edit_item/manage_inventory.
  const canCreateItem = can("create") || can("create_item") || can("manage_inventory");
  const canEditItem = can("edit") || can("edit_item") || can("manage_inventory");
  const canUse = isEdit ? canEditItem : canCreateItem;
  const canSuppliers = allow(can, CAP.inventory.vendors);
  const canAdjust = allow(can, CAP.inventory.adjust);
  const canViewCost = allow(can, CAP.sensitive.viewCost);
  /* Repairs offered with a part are saved as their own repair-service items that
     list the part in attachedParts. New rows are created, saved rows updated, and a
     saved row taken off the part is only unlinked (never deleted). Returns how many
     repairs failed to save. */
  /** Save one repair row as a repair-service item. partId = link it to this part; null = a
   *  separate repair that is not tied to any part. Returns the service id, or null on failure. */
  async function saveRepairRow(r: RepairDraft, partId: string | null): Promise<string | null> {
    const existing = r.serviceId ? inventory.find((i) => i.id === r.serviceId) : undefined;
    const base: InventoryFormValues = existing
      ? inventoryFormFromItem(existing)
      : { ...emptyInventoryForm(itemDefaults), kind: "service", category: partId ? values.category : "Service", brandModel: partId ? values.brandModel : "", tax: values.tax, nameAuto: false };
    const v: InventoryFormValues = {
      ...base,
      name: r.name.trim(),
      serviceCharge: r.charge,
      // A user who can't see cost never sends one (their blank would clear it).
      standardLabourCost: canViewCost ? r.labourCost : base.standardLabourCost,
      jobDays: "", jobHours: "", jobMins: r.minutes,
      warrantyMonths: r.warranty,
      attachedParts: partId ? [...new Set([...(base.attachedParts ?? []), partId])] : (base.attachedParts ?? []),
    };
    let id: string | null = null;
    if (existing) {
      const { patch, cost } = inventoryUpdateFromForm(v);
      await updateInventoryItem(existing.id, patch, canViewCost ? { cost } : undefined);
      id = existing.id;
    } else {
      const { item, cost } = buildInventoryItem(v);
      const saved = await addInventoryItem(item, { cost: canViewCost ? cost : undefined });
      id = saved ? saved.id : null;
    }
    // Remember the service so saving again updates it instead of adding a copy.
    if (id) setValues((cur) => ({ ...cur, repairs: cur.repairs.map((x) => (x.key === r.key ? { ...x, serviceId: id!, saved: true } : x)) }));
    return id;
  }
  /** "Save repair" on a separate repair row: saves just that repair, without the part. */
  async function saveSeparateRepair(r: RepairDraft): Promise<boolean> {
    if (!r.name.trim()) { flashToast("Give the repair a name first"); return false; }
    if ((r.charge !== "" && Number(r.charge) < 0) || (r.labourCost !== "" && Number(r.labourCost) < 0)) { flashToast("Repair charges can't be negative"); return false; }
    const id = await saveRepairRow(r, null);
    flashToast(id ? `Repair "${r.name.trim()}" saved` : "The repair could not be saved");
    return !!id;
  }
  /* Repairs saved with the part. Linked rows are created/updated against the part; a
     linked repair taken off the part is only unlinked (never deleted). Separate rows
     already saved and unchanged are skipped. Returns how many failed. */
  async function saveRepairs(partId: string, rows: RepairDraft[]): Promise<number> {
    let failed = 0;
    const keep = rows.filter((r) => r.name.trim());
    const keptIds = new Set(keep.filter((r) => !r.separate).map((r) => r.serviceId).filter(Boolean));
    for (const svc of inventory) {
      if ((svc.kind ?? (svc.type === "Service" ? "service" : "part")) !== "service" || !(svc.attachedParts ?? []).includes(partId) || keptIds.has(svc.id)) continue;
      await updateInventoryItem(svc.id, { attachedParts: (svc.attachedParts ?? []).filter((x) => x !== partId) });
    }
    for (const r of keep) {
      if (r.separate && r.saved) continue;
      if (!(await saveRepairRow(r, r.separate ? null : partId))) failed++;
    }
    return failed;
  }

  async function save(addNew: boolean) {
    if (saving) return;
    const bad = invalidInventoryFields(values, { requireSupplier: canSuppliers });
    if (bad.size > 0) {
      setInvalid(bad);
      focusFirstInvalidField(bad);
      flashToast("Please fill the required fields highlighted in red.");
      return;
    }
    const err = validateInventoryForm(values);
    if (err) { flashToast(err); return; }
    setSaving(true);
    try {
      if (isEdit && editId) {
        const { patch, cost } = inventoryUpdateFromForm(values);
        await updateInventoryItem(editId, patch, { cost });
        // Photos taken off the item are removed from storage once the change is saved.
        const dropped = (editItem?.images ?? []).filter((u) => !values.images.includes(u));
        if (dropped.length) void deleteInventoryImages(dropped);
        if (canSuppliers && values.kind === "part") await ops.saveItemSuppliers(editId, values.suppliers);
        const repairFails = values.kind === "part" ? await saveRepairs(editId, values.repairs) : 0;
        flashToast(repairFails ? `Item updated, but ${repairFails} repair${repairFails === 1 ? "" : "s"} could not be saved` : "Item updated successfully");
        return;
      }
      // Create: opening stock flows ONLY through `opening = {qty, unitCost}` →
      // ledger layer (this is the sole opening-stock entry surface). No synthetic
      // cost, no raw currentStock write.
      const { item, cost, opening } = buildInventoryItem(values);
      const saved = await addInventoryItem(item, { cost, opening });
      if (!saved) { flashToast("The item could not be saved. Check that the SKU is not already in use."); return; }
      if (canSuppliers && values.kind === "part" && values.suppliers.length > 0) await ops.saveItemSuppliers(saved.id, values.suppliers);
      // "Quantity buying now" is a purchase, separate from the opening balance: it is posted as a costed
      // receipt (its own cost layer), and creates Unit IDs when the part tracks each piece.
      const buyQty = values.kind === "part" && values.trackStock ? Math.floor(Number(values.buyingQty || 0)) : 0;
      let buyFailed = false;
      if (buyQty > 0) {
        const buyCost = Number(values.openingUnitCost !== "" ? values.openingUnitCost : values.costPrice || 0);
        const ok = await postStock({ itemId: saved.id, delta: buyQty, label: `Purchase · ${mainSupplierName(values) || "Add item"}`, type: "Inward", unitCost: buyCost, doc: `BUY-${saved.id}`, vendor: mainSupplierName(values) });
        buyFailed = !ok;
      }
      const repairFails = values.kind === "part" ? await saveRepairs(saved.id, values.repairs) : 0;
      const repairsSaved = values.repairs.filter((r) => r.name.trim() && !r.separate).length - repairFails;
      let msg = addNew ? "Item saved. Ready for the next one" : repairsSaved > 0 ? `Item saved with ${repairsSaved} repair${repairsSaved === 1 ? "" : "s"}` : "Item saved successfully";
      if (repairFails) msg = `Item saved, but ${repairFails} repair${repairFails === 1 ? "" : "s"} could not be saved`;
      // Unit IDs for the pieces bought now are created by the stock posting above (one per piece).
      const buyUnits = item.trackUnits && buyQty > 0 && !buyFailed ? buyQty : 0;
      let openUnits = 0;
      if (item.trackUnits && opening) {
        if (saved.currentStock >= opening.qty) {
          const made = await ops.issueUnits(saved, opening.qty, { vendor: mainSupplierName(values), receivedDoc: "Opening stock", condition: values.condition, location: values.physicalLocation });
          openUnits = made ? made.length : 0;
          msg = made ? `Item saved with ${made.length} unit ID${made.length === 1 ? "" : "s"}` : "Item saved, but its unit IDs could not be created. Open the Units tab to create them.";
        } else {
          msg = "Item saved, but opening stock was not posted, so no unit IDs were created.";
        }
      }
      if (buyFailed) msg = "Item saved, but the quantity you are buying could not be added to stock. Receive it from Direct Purchase.";
      const unitTotal = openUnits + buyUnits;
      if (unitTotal > 0 && !buyFailed) msg = `Item saved with ${unitTotal} unit ID${unitTotal === 1 ? "" : "s"}. Labels are ready to print`;
      flashToast(msg);
      // Show the new unit IDs right away so the 20 pieces are visible, ready to label.
      if (!addNew && unitTotal > 0) {
        router.push(`/inventory/add-item?edit=${encodeURIComponent(saved.id)}&tab=units&labels=1`);
        return;
      }
      if (addNew) {
        if (unitTotal > 0) setJustSaved({ id: saved.id, name: saved.name, units: unitTotal });
        setValues(emptyInventoryForm(itemDefaults));
        setInvalid(new Set());
        setFormKey((k) => k + 1);
        if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } finally {
      setSaving(false);
    }
  }

  const nav = useMemo(() => itemSectionNav(values.kind, { suppliers: canSuppliers, repairs: true }), [values.kind, canSuppliers]);
  // Highlight the section being read (scroll-spy). The scroller is the app-shell
  // overflow column (found by its overflow style, not its height, so it is found
  // even before the form has rendered tall). Active = the last section whose top
  // has passed a line just under the sticky header; when the page is scrolled to
  // the very bottom the short last sections can never reach that line, so the
  // last section visible on screen wins instead. A click on the jump list pins
  // its target until the smooth scroll settles.
  const clickLock = useRef<{ id: string; until: number } | null>(null);
  useEffect(() => {
    if (tab !== "main") return;
    const first = document.getElementById(nav[0]?.id ?? "");
    if (!first) return;
    let scroller: HTMLElement | Window = window;
    for (let el = first.parentElement; el; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === "auto" || oy === "scroll") { scroller = el; break; }
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const lock = clickLock.current;
      if (lock && Date.now() < lock.until) { setActive(lock.id); return; }
      clickLock.current = null;
      const isWin = scroller instanceof Window;
      const top = isWin ? 0 : (scroller as HTMLElement).getBoundingClientRect().top;
      const viewH = isWin ? window.innerHeight : (scroller as HTMLElement).clientHeight;
      const scrollTop = isWin ? window.scrollY : (scroller as HTMLElement).scrollTop;
      const scrollH = isWin ? document.documentElement.scrollHeight : (scroller as HTMLElement).scrollHeight;
      const line = top + 150;
      const atBottom = scrollTop + viewH >= scrollH - 8;
      let cur = nav[0].id;
      for (const n of nav) {
        const el = document.getElementById(n.id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.top <= line) cur = n.id;
        else if (atBottom && r.top < top + viewH - 40) cur = n.id;
      }
      setActive(cur);
    };
    const onScroll = () => {
      // Any scroll after the smooth-scroll window ends releases the click pin.
      if (!raf) raf = requestAnimationFrame(update);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    update();
    return () => { scroller.removeEventListener("scroll", onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [nav, tab, formKey, hydrated]);

  // Right rail pins just under the app's sticky header (topbar + any preview/demo
  // banner), measured live so it never hides beneath it, and fills the rest of
  // the viewport height. Only the form column scrolls.
  const [railTop, setRailTop] = useState(72);
  useEffect(() => {
    const head = document.querySelector(".rox-topbar")?.parentElement as HTMLElement | null;
    if (!head) return;
    const measure = () => setRailTop(Math.round(head.getBoundingClientRect().height) + 8);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(head);
    return () => ro.disconnect();
  }, []);
  const railStyle = { "--rail-top": `${railTop}px`, "--rail-h": `calc(100vh - ${railTop + 16}px)` } as React.CSSProperties;

  // Arrived from a save that created unit IDs (?labels=1): open the label printer once the new units are loaded.
  const newUnitCount = editItem ? ops.serials.filter((u) => u.itemId === editItem.id && u.status === "in_stock").length : 0;
  useEffect(() => {
    if (params.get("labels") !== "1" || autoLabels.current || !editItem || newUnitCount === 0) return;
    autoLabels.current = true;
    setLabelOpen(true);
    router.replace(`/inventory/add-item?edit=${encodeURIComponent(editItem.id)}&tab=units`);
  }, [params, editItem, newUnitCount, router]);
  if (!canUse) {
    return (
      <NoPermission
        title={isEdit ? "You can't edit this item" : "You don't have permission to create items"}
        subtitle="Ask an administrator to grant the matching Inventory permission in Settings → Roles & Permissions."
      />
    );
  }

  const sp = Number((isService ? values.serviceCharge : values.sellingPrice) || 0);
  const gross = sp + sp * (Number(values.tax || 0) / 100);
  const unitCount = editItem ? ops.serials.filter((s) => s.itemId === editItem.id).length : 0;
  const showUnitsTab = isEdit && !isService;

  const showRail = !(tab === "units" && editItem);

  return (
    <>
    <div className={cn("grid grid-cols-1 gap-5", showRail && "lg:grid-cols-[minmax(0,1fr)_280px]")}>
    <div className="min-w-0 space-y-4">
      {justSaved && !isEdit && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700"><CheckCircle2 className="h-5 w-5" /></span>
          <p className="min-w-0 flex-1 text-[13px]"><b className="font-semibold">{justSaved.name}</b> saved with {justSaved.units} unit ID{justSaved.units === 1 ? "" : "s"}. <span className="text-emerald-800/80">Print the labels now, or later from Item Master.</span></p>
          <Button size="sm" className="h-9 gap-1.5 rounded-full px-4 text-[13px] font-semibold" onClick={() => setJustLabelOpen(true)}><Printer className="h-3.5 w-3.5" /> Print labels</Button>
          <button type="button" onClick={() => setJustSaved(null)} className="grid h-7 w-7 place-items-center rounded-full text-emerald-700 hover:bg-emerald-100" aria-label="Dismiss">×</button>
        </div>
      )}
      <PageHeader
        eyebrow="Inventory Management"
        title={isEdit ? "Edit Item" : "Add Item"}
        subtitle={isEdit ? `Editing ${editItem?.name || editId}` : "Describe the part, set its price and stock, and add the repairs you do with it."}
        actions={
          <div className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap">
            <BackLink href="/inventory/item-master" label="Item Master" />
            {!isEdit && (
              <Button variant="secondary" size="sm" className="h-9 gap-1.5 rounded-full px-4 text-[13px] font-semibold" disabled={saving} onClick={() => save(true)}>
                <Plus className="h-3.5 w-3.5" /> Save &amp; Add New
              </Button>
            )}
            {!isService && (
              <Button variant="outline" size="sm" className="h-9 gap-1.5 rounded-full px-4 text-[13px] font-semibold" disabled={!editItem} title={editItem ? "Print labels for this SKU or its units" : "Save the item first. Labels carry the item ID."} onClick={() => setLabelOpen(true)}>
                <Printer className="h-3.5 w-3.5" /> Print labels
              </Button>
            )}
            {tab === "main" && (
              <Button size="sm" className="h-9 gap-1.5 rounded-full px-4 text-[13px] font-semibold" disabled={saving} onClick={() => save(false)}>
                <Save className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Save"}
              </Button>
            )}
          </div>
        }
      />

      {(showUnitsTab || isEdit) && (
        <div className="flex flex-wrap items-center gap-3">
          {showUnitsTab && (
            <SegmentedTabs
              size="sm"
              value={tab}
              onChange={(v) => setTab(v as "main" | "units")}
              options={[{ label: "Main info", value: "main" }, { label: `Units (${unitCount})`, value: "units" }]}
            />
          )}
          {isEdit && (
            <span className="inline-flex items-center gap-2">
              <span className="text-[12px] font-medium text-muted-foreground">Item Type</span>
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-input bg-muted/40 px-3 text-[13px] font-medium">
                {isService ? <Wrench className="h-3.5 w-3.5" /> : <Package className="h-3.5 w-3.5" />}
                {isService ? "Repair Service / Labour" : "Part / Product"}
              </span>
              <InfoHint content="Item Type is permanent and can't be changed after creation." />
            </span>
          )}
        </div>
      )}
      {tab === "units" && editItem ? (
        <ItemUnitsPanel item={editItem} canEdit={canAdjust} />
      ) : (
        <>
          {/* ── Form column — the shared canonical field set (scrolls) ── */}
          <div className="min-w-0">
            <InventoryItemFields key={`${formKey}-${hydrated}`} values={values} onChange={set} canEdit={canUse} lockItemType={isEdit} hideLockedItemType invalidFields={invalid} showRepairs={values.kind === "part"} onSaveSeparateRepair={saveSeparateRepair} />
          </div>

        </>
      )}
    </div>

      {/* ── Right rail: pinned under the header from the top of the page; only the form scrolls ── */}
      {showRail && (
          <aside style={railStyle} className="flex flex-col gap-3 lg:sticky lg:self-start lg:[top:var(--rail-top)] lg:[height:var(--rail-h)]">
            <div className="relative hidden overflow-hidden rounded-2xl border border-[#B3BFF6]/70 bg-gradient-to-br from-white via-[#F3F6FF] to-[#E8EDFF] p-4 shadow-[0_18px_50px_-30px_rgba(67,97,238,0.5)] lg:block">
              <HeroStars />
              <div className="relative z-10 flex items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#4361EE] text-white shadow-md shadow-[#4361EE]/30">
                  {isService ? <Wrench className="h-5 w-5" /> : <Package className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-display text-[14px] font-extrabold">{values.name || "New item"}</p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">{isService ? values.serviceCode || "Code on save" : values.sku || "SKU not set yet"}</p>
                </div>
              </div>
              <div className="relative z-10 mt-3 flex flex-wrap gap-1.5">
                <Badge tone={isService ? "violet" : "info"}>{isService ? "Service" : "Part"}</Badge>
                {values.category && <Badge tone="brand"><Tag className="h-3 w-3" />{values.category}</Badge>}
                {!isService && values.trackUnits && <Badge tone="success"><Hash className="h-3 w-3" />Unit IDs</Badge>}
              </div>
              <div className="relative z-10 mt-3.5 flex items-baseline justify-between rounded-xl bg-white/70 px-3 py-2.5 ring-1 ring-inset ring-[#4361EE]/10">
                <span className="text-[11.5px] font-medium text-muted-foreground">Price incl. GST</span>
                <span className="tnum font-display text-[18px] font-extrabold text-[#4361EE]">{sp ? formatINR(gross) : "—"}</span>
              </div>
            </div>

            <nav aria-label="Form sections" className="hidden min-h-0 flex-1 flex-col rounded-2xl border border-border bg-card p-1.5 shadow-card lg:flex">
              <p className="px-3 pb-1.5 pt-2 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Jump to section</p>
              <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
                {nav.map((n, i) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => { clickLock.current = { id: n.id, until: Date.now() + 900 }; setActive(n.id); document.getElementById(n.id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}
                    className={cn("group relative flex max-h-14 min-h-9 w-full flex-1 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition-colors", active === n.id ? "bg-[#EEF1FD] text-[#4361EE]" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}
                  >
                    {active === n.id && <span className="absolute left-0 top-2 bottom-2 w-1 rounded-full bg-[#4361EE]" />}
                    <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold", active === n.id ? "bg-[#4361EE] text-white" : "bg-muted text-muted-foreground")}>{i + 1}</span>
                    {n.label}
                  </button>
                ))}
              </div>
            </nav>

            <div className="rounded-2xl border border-border bg-card p-3.5 shadow-card">
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Quick settings</p>
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[13px] font-medium">
                <Checkbox checked={values.showOnPos} onChange={(v) => set({ showOnPos: v })} aria-label="Display on point of sale" /> Display on POS
              </label>
              {isService && (
                <label className="mt-2 flex cursor-pointer items-center gap-2 text-[13px] font-medium">
                  <Checkbox checked={values.showOnWidget} onChange={(v) => set({ showOnWidget: v })} aria-label="Display on booking widget" /> Display on widget
                </label>
              )}
            </div>
          </aside>
      )}
    </div>

      {justSaved && (() => { const it = inventory.find((i) => i.id === justSaved.id); return it ? <PrintLabelsDialog open={justLabelOpen} onClose={() => setJustLabelOpen(false)} item={it} units={ops.serials.filter((u) => u.itemId === it.id)} /> : null; })()}
      {editItem && !isService && <PrintLabelsDialog open={labelOpen} onClose={() => setLabelOpen(false)} item={editItem} units={ops.serials.filter((u) => u.itemId === editItem.id)} />}

      {/* Success toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            className="fixed bottom-6 left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-2.5 rounded-full border border-emerald-200 bg-white px-4 py-2.5 shadow-[0_12px_40px_-12px_rgba(16,185,129,0.45)]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="text-[13px] font-semibold text-foreground">{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
