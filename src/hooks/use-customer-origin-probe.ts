"use client";
/* Debounced call to the `customer_origin_probe` RPC (migration 0132).
   Customers are RLS-scoped by store, so a single-store user's local customer
   list cannot contain a person another store created. The probe answers only:
   "is this identity already a customer somewhere in the org?" plus the origin
   store id when the caller may see that store. Never name/phone/history.
   Only runs when `enabled` (i.e. the local master had no match) and Supabase
   is configured; demo/local mode has no hidden rows, so it stays idle. */
import { useEffect, useRef, useState } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/permissions-context";
import { normalizeCustomerPhone } from "@/lib/customer-data";

export interface CustomerOriginProbe {
  found: boolean;
  /** Present only when the caller may see that customer's record. */
  customerId: string | null;
  /** Present only when the caller is authorised for the origin store. */
  originBranchId: string | null;
}

export function useCustomerOriginProbe(
  phone: string,
  email: string | undefined,
  enabled: boolean,
): CustomerOriginProbe | null {
  const { isDemoMode } = usePermissions();
  const [result, setResult] = useState<CustomerOriginProbe | null>(null);
  const seq = useRef(0);
  const digits = normalizeCustomerPhone(phone || "");
  const mail = (email || "").trim();
  const canProbe = enabled && isSupabaseConfigured && !!supabase && !isDemoMode && (digits.length >= 10 || !!mail);
  useEffect(() => {
    const my = ++seq.current;
    if (!canProbe || !supabase) { setResult(null); return; }
    const t = setTimeout(async () => {
      const { data, error } = await supabase!.rpc("customer_origin_probe", { p_phone: phone || null, p_email: mail || null });
      if (my !== seq.current) return; // stale response
      if (error || !Array.isArray(data) || !data[0]?.found) { setResult(null); return; }
      setResult({
        found: true,
        customerId: data[0].customer_id ?? null,
        originBranchId: data[0].origin_branch_id ?? null,
      });
    }, 350);
    return () => clearTimeout(t);
  }, [canProbe, phone, mail]);
  return canProbe ? result : null;
}
