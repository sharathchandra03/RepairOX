/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Reports V2 · Shared mock scaffolding for preview modules
   ──────────────────────────────────────────────────────────────────────────
   Sales Management and Field Management don't have a real reporting engine
   yet, so their Comparison / Builder / Saved screens can't call
   applyFilters/runCustomReport/saveReport like Shop does. To let the backend
   team review (and later wire) the complete UI/UX flow, this file provides:

     • A tiny deterministic "mock RNG" so switching between periods/entities
       in the preview visibly changes the numbers (instead of everything
       looking frozen), while staying stable across re-renders.
     • Generic types describing a "mock data source" (fields, groupings,
       metrics, and small sample series) that the Builder preview reads from.
     • A generic mock-row generator for the Builder's "detail table" mode.

   NONE of this is real business logic — it exists purely so the UI has
   something plausible to render. Replace it by following the wiring notes in
   `sales/mock-data.ts` and `field/mock-data.ts`.
   ────────────────────────────────────────────────────────────────────────── */

import type { KpiFormat, SeriesPoint } from "@/lib/reports/types";

/* ─── Deterministic pseudo-random scaling (stable per seed string) ──────── */




/* ─── Mock data-source definitions (for the Builder preview) ────────────── */

interface MockFieldDef {
  key: string;
  label: string;
  kind: "text" | "number" | "currency" | "date" | "status";
}

interface MockGroupDef {
  key: string;
  label: string;
}

interface MockMetricDef {
  key: string;
  label: string;
}

export interface MockDataSourceDef {
  id: string;
  label: string;
  fields: MockFieldDef[];
  groupBy: MockGroupDef[];
  metrics: MockMetricDef[];
  /** Precomputed sample series per group-by key, e.g. { stage: [...] }. */
  groupSamples: Record<string, SeriesPoint[]>;
}



export type { KpiFormat, SeriesPoint };
