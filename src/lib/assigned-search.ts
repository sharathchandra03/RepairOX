"use client";
/* Tiny shared store: the header search box (topbar) drives the Assigned page's
   query. On /assigned the universal search becomes a dedicated Assigned search. */
import { useSyncExternalStore } from "react";

let value = "";
const subs = new Set<() => void>();
export function setAssignedQuery(v: string) { value = v; subs.forEach((f) => f()); }
export function useAssignedQuery(): [string, (v: string) => void] {
  const v = useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => value, () => "");
  return [v, setAssignedQuery];
}
