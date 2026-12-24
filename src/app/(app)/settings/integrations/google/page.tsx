"use client";
/* Settings → Integrations → Google
   Google Business Profile review link. After a customer rates a Pickup / Drop /
   On-site visit on the review page, a rating at or above the threshold shows an
   "Also review us on Google" button that opens this link (/review/[token]). */
import { useEffect, useState } from "react";
import { ExternalLink, Star } from "lucide-react";
import { SettingsPage, SettingsSection, SettingsStatusPill } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { SegmentedTabs } from "@/components/ui/tabs";
import { InfoHint } from "@/components/ui/info-hint";
import { toast } from "@/components/ui/toaster";
import { useStoreSettings } from "@/lib/store-settings";
import { useCanEdit } from "@/lib/use-can-edit";
import { CAP } from "@/lib/capabilities";

export default function GoogleIntegrationPage() {
  const canEdit = useCanEdit(CAP.settings.integrations);
  const { settings, updateSettings } = useStoreSettings();
  const [url, setUrl] = useState(settings.googleConfig.reviewUrl);
  const [minRating, setMinRating] = useState(settings.googleConfig.minRating);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setUrl(settings.googleConfig.reviewUrl); setMinRating(settings.googleConfig.minRating); }, [settings.googleConfig]);

  const clean = url.trim();
  const invalid = clean !== "" && !/^https:\/\/\S+$/i.test(clean);
  const connected = !!settings.googleConfig.reviewUrl;

  const save = () => {
    if (invalid) { toast.error("Paste the full link starting with https://"); return; }
    setSaving(true);
    updateSettings({ googleConfig: { reviewUrl: clean, minRating } });
    toast.success(clean ? "Google review link saved" : "Google review link removed");
    setTimeout(() => setSaving(false), 400);
  };

  return (
    <SettingsPage
      breadcrumbs={[{ label: "Integrations", href: "/settings/integrations/email" }, { label: "Google" }]}
      title="Google"
      description="Turn happy customers into Google reviews for your business."
      onSave={save}
      saving={saving}
      canEdit={canEdit}
    >
      <SettingsSection
        title="Google review link"
        description="Shown after a field visit rating."
        icon={Star}
        tone="amber"
        action={<SettingsStatusPill ok={connected} okLabel="Link added" offLabel="No link yet" />}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label>Review link <InfoHint>In your Google Business Profile press &quot;Ask for reviews&quot; and copy the link, for example https://g.page/r/…/review.</InfoHint></Label>
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Input value={url} invalid={invalid} onChange={(e) => setUrl(e.target.value)} placeholder="https://g.page/r/your-business/review" />
              </div>
              <Button variant="outline" className="rounded-full" disabled={!clean || invalid} onClick={() => window.open(clean, "_blank", "noopener,noreferrer")}>
                <ExternalLink className="h-4 w-4" /> Open
              </Button>
            </div>
            {invalid && <p className="text-[11.5px] text-rose-600">Paste the full link starting with https://</p>}
          </div>
          <div className="space-y-1.5">
            <Label>Ask for a review at <InfoHint>Lower ratings still reach your team but are not sent to Google. Customers get the review page from the Ninja app (Trip → Ask for review). Store map locations are set in Field → Assignment Rules.</InfoHint></Label>
            <SegmentedTabs size="sm" value={String(minRating)} onChange={(v) => setMinRating(Number(v))}
              options={[{ label: "5★", value: "5" }, { label: "4★+", value: "4" }, { label: "3★+", value: "3" }]} />
          </div>
        </div>
      </SettingsSection>

    </SettingsPage>
  );
}
