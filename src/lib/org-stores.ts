"use client";
/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — every ACTIVE store of the organisation (id + name), for picking a
   routing TARGET (e.g. "assign this lead to a store"). Unlike
   useStoreContext().stores — which is limited to the stores the user may
   OPERATE in — a Sales Agent must be able to hand a lead to any store. Reading
   the list of store names is allowed org-wide (branches_read); the store's
   DATA stays protected by RLS. Falls back to the context stores.
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useState } from "react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useStoreContext } from "@/lib/store-context";

export interface OrgStore { id: string; name: string }

export function useOrgStores(): OrgStore[] {
  const { stores } = useStoreContext();
  const [all, setAll] = useState<OrgStore[] | null>(null);
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;
    let alive = true;
    (async () => {
      const { data, error } = await supabase.from("branches").select("id, name, is_active").order("name");
      if (!alive || error || !data) return;
      setAll(data.filter((b: any) => b.is_active !== false).map((b: any) => ({ id: b.id, name: b.name })));
    })();
    return () => { alive = false; };
  }, []);
  return all && all.length ? all : stores.filter((s) => s.isActive !== false).map((s) => ({ id: s.id, name: s.name }));
}
