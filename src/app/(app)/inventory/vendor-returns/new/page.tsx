"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ReturnWizard } from "@/components/inventory/vendor-return/return-wizard";

function Inner() {
  const edit = useSearchParams().get("edit") ?? undefined;
  return <ReturnWizard editId={edit} />;
}
export default function NewPurchaseReturnPage() {
  return <Suspense fallback={<p className="py-16 text-center text-muted-foreground">Loading…</p>}><Inner /></Suspense>;
}
