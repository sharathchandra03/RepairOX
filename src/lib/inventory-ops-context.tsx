"use client";

/* ──────────────────────────────────────────────────────────────────────────
   Inventory operations context (dual-mode: Supabase / localStorage).
   Holds vendors, workflow documents and serial units. Stock side effects are NOT
   here — see use-inventory-actions.ts. Supabase mode is the source of truth
   (realtime refresh); demo / local mode persists to localStorage.
   ────────────────────────────────────────────────────────────────────────── */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { toast } from "@/components/ui/toaster";
import {
  docToRow, nextDocId as computeNextDocId, nextVendorId, rowToDoc, rowToSerial, rowToVendor, serialToRow, vendorToRow,
  itemSupplierToRow, nextUnitCodes, rowToItemSupplier, unitPrefix,
  type DocType, type InvDoc, type ItemSupplier, type Serial, type Vendor,
} from "@/lib/inventory-ops";

type Ctx = {
  ready: boolean;
  vendors: Vendor[];
  docs: InvDoc[];
  serials: Serial[];
  docsOfType: (t: DocType) => InvDoc[];
  getDoc: (id: string) => InvDoc | undefined;
  nextDocId: (t: DocType, prefix?: string) => string;
  newVendorId: () => string;
  saveVendor: (v: Vendor) => Promise<boolean>;
  /** Delete suppliers (needs the supplier permission; history documents keep the supplier name). Returns how many were deleted. */
  removeVendors: (ids: string[]) => Promise<number>;
  saveDoc: (d: InvDoc) => Promise<boolean>;
  /** Put a document the server just returned (workflow RPC) into local state, then re-read units and documents. */
  applyDoc: (d: InvDoc) => void;
  /** Re-read documents, units and vendors from the server (no-op in local mode). */
  refresh: () => Promise<void>;
  removeDoc: (id: string) => Promise<void>;
  saveSerials: (list: Serial[]) => Promise<boolean>;
  removeSerial: (id: string) => Promise<void>;
  /** Suppliers of every SKU (purchasing roles only; others get []). */
  itemSuppliers: ItemSupplier[];
  suppliersFor: (itemId: string) => ItemSupplier[];
  /** Replace the full supplier list of one SKU (adds, edits and removals). */
  saveItemSuppliers: (itemId: string, list: ItemSupplier[]) => Promise<boolean>;
  /** A purchase arrived from this vendor: add/update the supplier link and its last cost. */
  noteSupplierPurchase: (itemId: string, vendorName: string, unitCost?: number) => Promise<void>;
  /** Give each received piece its own Unit ID (and optional serial / IMEI). */
  issueUnits: (
    item: { id: string; itemCode?: string },
    count: number,
    opts?: { vendor?: string; receivedDoc?: string; condition?: string; location?: string; serials?: string[] },
  ) => Promise<Serial[] | null>;
};

const InvOpsCtx = createContext<Ctx | null>(null);
const LS_KEY = "repairox-inventory-ops";

function loadLocal(): { vendors: Vendor[]; docs: InvDoc[]; serials: Serial[]; itemSuppliers: ItemSupplier[] } {
  if (typeof window === "undefined") return { vendors: [], docs: [], serials: [], itemSuppliers: [] };
  try {
    const p = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
    if (p && typeof p === "object") return { vendors: p.vendors ?? [], docs: p.docs ?? [], serials: p.serials ?? [], itemSuppliers: p.itemSuppliers ?? [] };
  } catch { /* ignore */ }
  return { vendors: [], docs: [], serials: [], itemSuppliers: [] };
}

export function InventoryOpsProvider({ children }: { children: ReactNode }) {
  const { currentUser, isDemoMode } = usePermissions();
  const useDb = isSupabaseConfigured && !!supabase && !isDemoMode && !!currentUser;
  const [ready, setReady] = useState(false);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [docs, setDocs] = useState<InvDoc[]>([]);
  const [serials, setSerials] = useState<Serial[]>([]);
  const [itemSuppliers, setItemSuppliers] = useState<ItemSupplier[]>([]);
  const serialsRef = useRef(serials); serialsRef.current = serials;
  const suppliersRef = useRef(itemSuppliers); suppliersRef.current = itemSuppliers;
  const docsRef = useRef(docs); docsRef.current = docs;
  const vendorsRef = useRef(vendors); vendorsRef.current = vendors;

  /* ── load ── */
  const refetch = useCallback(async () => {
    if (!useDb || !supabase) return;
    // Each read is independent: a role without purchasing keys simply gets [] for vendors/PO docs.
    const [v, d, s, sup] = await Promise.all([
      supabase.from("inventory_vendors").select("*").order("name"),
      supabase.from("inventory_docs").select("*").order("created_at", { ascending: false }),
      supabase.from("inventory_serials").select("*").order("created_at", { ascending: false }),
      supabase.from("inventory_item_suppliers").select("*").order("vendor_name"),
    ]);
    if (!v.error) setVendors((v.data ?? []).map(rowToVendor));
    if (!d.error) setDocs((d.data ?? []).map(rowToDoc));
    if (!s.error) setSerials((s.data ?? []).map(rowToSerial));
    if (!sup.error) setItemSuppliers((sup.data ?? []).map(rowToItemSupplier));
  }, [useDb]);

  useEffect(() => {
    if (!currentUser) return;
    if (!useDb) {
      const l = loadLocal();
      setVendors(l.vendors); setDocs(l.docs); setSerials(l.serials); setItemSuppliers(l.itemSuppliers); setReady(true);
      return;
    }
    let cancelled = false;
    refetch().finally(() => !cancelled && setReady(true));
    const ch = supabase!.channel("inventory-ops")
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "inventory_docs" } as never, () => refetch())
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "inventory_vendors" } as never, () => refetch())
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "inventory_serials" } as never, () => refetch())
      .on("postgres_changes" as never, { event: "*", schema: "public", table: "inventory_item_suppliers" } as never, () => refetch())
      .subscribe();
    return () => { cancelled = true; supabase!.removeChannel(ch); };
  }, [currentUser, useDb, refetch]);

  // local persistence
  useEffect(() => {
    if (!ready || useDb) return;
    try { localStorage.setItem(LS_KEY, JSON.stringify({ vendors, docs, serials, itemSuppliers })); } catch { /* ignore */ }
  }, [ready, useDb, vendors, docs, serials, itemSuppliers]);

  const fail = (what: string, msg: string) => { toast.error(`${what} failed: ${msg}`); return false; };

  const saveVendor = useCallback(async (v: Vendor) => {
    if (useDb && supabase) {
      const { error } = await supabase.from("inventory_vendors").upsert(vendorToRow(v));
      if (error) return fail("Saving vendor", error.message);
    }
    setVendors((p) => (p.some((x) => x.id === v.id) ? p.map((x) => (x.id === v.id ? { ...v, createdAt: x.createdAt ?? v.createdAt } : x)) : [...p, { ...v, createdAt: v.createdAt ?? new Date().toISOString() }].sort((a, b) => a.name.localeCompare(b.name))));
    return true;
  }, [useDb]);

  const saveDoc = useCallback(async (d: InvDoc) => {
    const now = new Date().toISOString();
    const doc = { ...d, updatedAt: now, createdAt: d.createdAt || now };
    if (useDb && supabase) {
      const { error } = await supabase.from("inventory_docs").upsert(docToRow(doc));
      if (error) return fail("Saving document", error.message);
    }
    setDocs((p) => (p.some((x) => x.id === doc.id) ? p.map((x) => (x.id === doc.id ? doc : x)) : [doc, ...p]));
    return true;
  }, [useDb]);

  const removeVendors = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return 0;
    if (useDb && supabase) {
      const { error } = await supabase.from("inventory_vendors").delete().in("id", ids);
      if (error) { fail("Deleting suppliers", error.message); return 0; }
    }
    setVendors((p) => p.filter((x) => !ids.includes(x.id)));
    return ids.length;
  }, [useDb]);
  const applyDoc = useCallback((d: InvDoc) => {
    setDocs((p) => (p.some((x) => x.id === d.id) ? p.map((x) => (x.id === d.id ? d : x)) : [d, ...p]));
  }, []);
  const removeDoc = useCallback(async (id: string) => {
    if (useDb && supabase) {
      const { error } = await supabase.from("inventory_docs").delete().eq("id", id);
      if (error) { fail("Deleting document", error.message); return; }
    }
    setDocs((p) => p.filter((x) => x.id !== id));
  }, [useDb]);

  const saveSerials = useCallback(async (list: Serial[]) => {
    if (list.length === 0) return true;
    if (useDb && supabase) {
      const { error } = await supabase.from("inventory_serials").upsert(list.map(serialToRow));
      if (error) return fail("Saving serials", error.code === "23505" ? "a serial number already exists" : error.message);
    }
    setSerials((p) => {
      const map = new Map(p.map((s) => [s.id, s]));
      list.forEach((s) => map.set(s.id, s));
      return [...map.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
    return true;
  }, [useDb]);

  const removeSerial = useCallback(async (id: string) => {
    if (useDb && supabase) {
      const { error } = await supabase.from("inventory_serials").delete().eq("id", id);
      if (error) { fail("Deleting serial", error.message); return; }
    }
    setSerials((p) => p.filter((x) => x.id !== id));
  }, [useDb]);

  const saveItemSuppliers = useCallback(async (itemId: string, list: ItemSupplier[]) => {
    const clean = list.filter((x) => x.vendorName.trim());
    // One preferred supplier at most (the DB also enforces it).
    let seen = false;
    const rows = clean.map((x) => { const p = x.isPreferred && !seen; if (p) seen = true; return { ...x, itemId, isPreferred: p }; });
    const keep = new Set(rows.map((r) => r.id));
    const removed = suppliersRef.current.filter((x) => x.itemId === itemId && !keep.has(x.id));
    if (useDb && supabase) {
      if (removed.length) {
        const { error } = await supabase.from("inventory_item_suppliers").delete().in("id", removed.map((r) => r.id));
        if (error) return fail("Saving suppliers", error.message);
      }
      // Clear the old preferred flag first so the one-preferred index never trips mid-write.
      if (rows.length) {
        const { error: e1 } = await supabase.from("inventory_item_suppliers").update({ is_preferred: false }).eq("item_id", itemId);
        if (e1) return fail("Saving suppliers", e1.message);
        const { error } = await supabase.from("inventory_item_suppliers").upsert(rows.map(itemSupplierToRow));
        if (error) return fail("Saving suppliers", error.code === "23505" ? "the same supplier is listed twice" : error.message);
      }
    }
    setItemSuppliers((p) => [...p.filter((x) => x.itemId !== itemId), ...rows]);
    return true;
  }, [useDb]);
  const noteSupplierPurchase = useCallback(async (itemId: string, vendorName: string, unitCost?: number) => {
    const name = vendorName.trim();
    if (!name) return;
    const list = suppliersRef.current.filter((x) => x.itemId === itemId);
    const hit = list.find((x) => x.vendorName.toLowerCase() === name.toLowerCase());
    const vendor = vendorsRef.current.find((v) => v.name.toLowerCase() === name.toLowerCase());
    const next: ItemSupplier = hit
      ? { ...hit, unitCost: unitCost ?? hit.unitCost, lastPurchasedAt: new Date().toISOString() }
      : { id: crypto.randomUUID(), itemId, vendorId: vendor?.id ?? "", vendorName: name, supplierSku: "", unitCost, leadTimeDays: vendor?.leadTimeDays, isPreferred: list.length === 0, lastPurchasedAt: new Date().toISOString(), notes: "" };
    if (useDb && supabase) {
      const { error } = await supabase.from("inventory_item_suppliers").upsert(itemSupplierToRow(next));
      if (error) return; // purchasing history is a convenience; never block a receipt on it
    }
    setItemSuppliers((p) => (p.some((x) => x.id === next.id) ? p.map((x) => (x.id === next.id ? next : x)) : [...p, next]));
  }, [useDb]);
  const issueUnits = useCallback<Ctx["issueUnits"]>(async (item, count, opts) => {
    const n = Math.floor(count);
    if (n < 1) return [];
    let codes: string[];
    if (useDb && supabase) {
      const { data, error } = await supabase.rpc("issue_unit_codes", { p_item_id: item.id, p_count: n });
      if (error || !Array.isArray(data)) { fail("Creating unit IDs", error?.message ?? "no codes returned"); return null; }
      codes = data as string[];
    } else {
      codes = nextUnitCodes(unitPrefix(item), serialsRef.current.map((s) => s.unitCode ?? ""), n);
    }
    const now = new Date().toISOString();
    const list: Serial[] = codes.map((unitCode, i) => ({
      id: crypto.randomUUID(), itemId: item.id, unitCode, serial: opts?.serials?.[i]?.trim() ?? "", status: "in_stock", ticketId: "",
      vendor: opts?.vendor ?? "", receivedDoc: opts?.receivedDoc ?? "", notes: "", createdAt: now, condition: opts?.condition ?? "", location: opts?.location ?? "",
    }));
    return (await saveSerials(list)) ? list : null;
  }, [useDb, saveSerials]);
  const value = useMemo<Ctx>(() => ({
    ready, vendors, docs, serials, itemSuppliers,
    suppliersFor: (id) => itemSuppliers.filter((x) => x.itemId === id),
    saveItemSuppliers, noteSupplierPurchase, issueUnits,
    docsOfType: (t) => docs.filter((d) => d.type === t),
    getDoc: (id) => docs.find((d) => d.id === id),
    nextDocId: (t, prefix) => computeNextDocId(t, docsRef.current, prefix),
    newVendorId: () => nextVendorId(vendorsRef.current),
    saveVendor, removeVendors, saveDoc, removeDoc, saveSerials, removeSerial, applyDoc, refresh: refetch,
  }), [ready, applyDoc, removeVendors, refetch, vendors, docs, serials, itemSuppliers, saveVendor, saveDoc, removeDoc, saveSerials, removeSerial, saveItemSuppliers, noteSupplierPurchase, issueUnits]);

  return <InvOpsCtx.Provider value={value}>{children}</InvOpsCtx.Provider>;
}

export function useInventoryOps(): Ctx {
  const c = useContext(InvOpsCtx);
  if (!c) throw new Error("useInventoryOps must be used inside InventoryOpsProvider");
  return c;
}
