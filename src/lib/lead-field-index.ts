"use client";
/* The Lead Table lives in a provider that can't see Field jobs (FieldProvider is nested inside
   LeadsProvider). This tiny shared index lets the Lead Table search by the Field ID (FJ-016) of a
   lead's trips, and show it next to the lead id. Filled by the Lead Table page from useField(). */
import { useSyncExternalStore } from "react";

let index: Map<string, string[]> = new Map();
const subs = new Set<() => void>();
export function setLeadFieldIndex(next: Map<string, string[]>) { index = next; subs.forEach((f) => f()); }
export function useLeadFieldIndex(): Map<string, string[]> {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => index, () => index);
}
