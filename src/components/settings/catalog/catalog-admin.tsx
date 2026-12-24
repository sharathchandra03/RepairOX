"use client";

import { useSearchParams } from "next/navigation";
import { LayoutGrid, Building2, Laptop, Wrench, ArrowLeftRight, Images } from "lucide-react";
import { cn } from "@/lib/utils";
import { SettingsPage } from "@/components/settings/settings-page";
import { useCatalog } from "@/lib/catalog-context";
import { CatalogSelectionProvider, useCatalogSelection, type CatalogTabId } from "./catalog-selection";
import { CategoriesTab } from "./categories-tab";
import { BrandsTab } from "./brands-tab";
import { ModelsTab } from "./models-tab";
import { PartsTab } from "./parts-tab";
import { ImportExportTab } from "./import-export-tab";
import { MediaTab } from "./media-tab";
import { mediaCount } from "./media-library";

const TABS: { id: CatalogTabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "categories", label: "Categories", icon: LayoutGrid },
  { id: "brands", label: "Brands", icon: Building2 },
  { id: "models", label: "Models", icon: Laptop },
  { id: "parts", label: "Parts & Pricing", icon: Wrench },
  { id: "media", label: "Media", icon: Images },
  { id: "import", label: "Import / Export", icon: ArrowLeftRight },
];

export function CatalogAdmin() {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab");
  // Optional deep-link context (e.g. from Shop → Price List "Edit Model"):
  // preselect the category/brand/model and open the matching tab.
  const initialCategoryId = searchParams.get("cat");
  const initialBrandId = searchParams.get("brand");
  const initialModelId = searchParams.get("model");
  return (
    <CatalogSelectionProvider
      initialTab={initialTab}
      initialCategoryId={initialCategoryId}
      initialBrandId={initialBrandId}
      initialModelId={initialModelId}
    >
      <CatalogAdminInner />
    </CatalogSelectionProvider>
  );
}

function CatalogAdminInner() {
  const { tab, setTab } = useCatalogSelection();
  const { categories, brands, models, parts, hydrated } = useCatalog();

  const counts: Record<CatalogTabId, number | null> = {
    categories: categories.length,
    brands: brands.length,
    models: models.length,
    parts: parts.length,
    media: mediaCount({ categories, brands, models, parts }),
    import: null,
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Price List", href: "/settings/inventory/price-lists" }, { label: "Device Catalog" }]}
      title="Device Catalog"
      description="The master source for categories, brands, models, images, parts and pricing across RepairOX."
      lockControls={false}
    >
    <div>
      {/* Tab bar — wraps to a second row on narrow widths so every tab
          (including Import / Export) stays reachable; never clips a tab. */}
      <div className="mb-5 flex flex-wrap items-center gap-x-1 gap-y-0 rounded-2xl border-[1.5px] border-border bg-card px-2 shadow-[0_1px_2px_rgba(20,30,80,0.04)]">
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "relative flex shrink-0 items-center gap-2 px-3.5 py-2.5 text-[13px] font-medium transition-colors",
                active ? "text-[#3347B8] font-semibold" : "text-foreground/75 hover:text-foreground"
              )}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
              {counts[t.id] !== null && (
                <span className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                  active ? "bg-brand-500 text-white" : "bg-muted text-muted-foreground"
                )}>
                  {counts[t.id]}
                </span>
              )}
              {active && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-500" />}
            </button>
          );
        })}
      </div>

      {/* Content */}
      {!hydrated ? (
        <div className="rounded-2xl border border-dashed border-border py-16 text-center text-sm text-muted-foreground">
          Loading catalog…
        </div>
      ) : (
        <>
          {tab === "categories" && <CategoriesTab />}
          {tab === "brands" && <BrandsTab />}
          {tab === "models" && <ModelsTab />}
          {tab === "parts" && <PartsTab />}
          {tab === "media" && <MediaTab />}
          {tab === "import" && <ImportExportTab />}
        </>
      )}
    </div>
    </SettingsPage>
  );
}
