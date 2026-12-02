"use client";
import { useMemo } from "react";
import { useStore } from "@/lib/store";

/** Customer group ids of one customer (empty when there is no customer or no groups). */
export function useCustomerGroupIds(customerId?: string | null): string[] {
  const { customers } = useStore();
  return useMemo(() => (customerId ? customers.find((c) => c.id === customerId)?.groupIds ?? [] : []), [customers, customerId]);
}
