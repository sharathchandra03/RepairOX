"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Input, Textarea, Select, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { requireFields } from "@/lib/form-validation";

/* Generic field descriptor used by QuickEditDrawer. Keeps section-wise
   editing on View Ticket / View Invoice lightweight and consistent without
   duplicating drawer markup for every section. */
export type QuickField = QuickFieldBase & (
  | { key: string; label: string; type: "text" | "number"; placeholder?: string }
  | { key: string; label: string; type: "textarea"; placeholder?: string; rows?: number }
  | { key: string; label: string; type: "select"; options: { label: string; value: string }[] }
  /* Native date / date+time pickers. The value is the raw input string
     ("YYYY-MM-DD" for date, "YYYY-MM-DDTHH:mm" for datetime); the caller
     converts to/from ISO in initialValues / onSave. `hint` shows helper text. */
  | { key: string; label: string; type: "date" | "datetime"; hint?: string; min?: string }
);
/** `required` fields are marked with * and block Save while empty. */
type QuickFieldBase = { required?: boolean };

/* Small, reusable section editor — a Drawer pre-wired with a form built from
   a `fields` config. Since the parent only renders this while `open` is
   true, the internal draft state naturally resets on every open. */
export function QuickEditDrawer({
  open,
  onClose,
  title,
  subtitle,
  icon,
  fields,
  initialValues,
  onSave,
  width = "max-w-sm",
  /** When false the drawer is read-only: fields disabled, Save hidden. */
  canEdit = true,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: React.ComponentType<{ className?: string }>;
  fields: QuickField[];
  initialValues: Record<string, string>;
  onSave: (values: Record<string, string>) => void;
  width?: string;
  canEdit?: boolean;
}) {
  if (!open) return null;
  return (
    <QuickEditDrawerInner
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={icon}
      fields={fields}
      initialValues={initialValues}
      onSave={onSave}
      width={width}
      canEdit={canEdit}
    />
  );
}

function QuickEditDrawerInner({
  onClose, title, subtitle, icon, fields, initialValues, onSave, width, canEdit = true,
}: Omit<Parameters<typeof QuickEditDrawer>[0], "open">) {
  const [values, setValues] = React.useState<Record<string, string>>(initialValues);
  const set = (key: string, v: string) => setValues((prev) => ({ ...prev, [key]: v }));
  const [tried, setTried] = React.useState(false);
  const isEmpty = (f: QuickField) => !!f.required && !(values[f.key] ?? "").trim();
  const handleSave = () => {
    setTried(true);
    if (!requireFields(fields.map((f): [string, boolean] => [f.label, isEmpty(f)]))) return;
    onSave(values);
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      icon={icon}
      width={width}
      footer={
        <div className="flex justify-start gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>{canEdit ? "Cancel" : "Close"}</Button>
          {canEdit && (
            <Button size="sm" onClick={handleSave}><Check className="h-3.5 w-3.5" /> Save</Button>
          )}
        </div>
      }
    >
      <fieldset disabled={!canEdit} className={cn("m-0 min-w-0 border-0 p-0", !canEdit && "opacity-70")}>
      <div className={fields.length > 3 ? "grid grid-cols-1 gap-4 sm:grid-cols-2" : "space-y-4"}>
        {fields.map((f) => (
          <div key={f.key} className={`space-y-1.5 ${f.type === "textarea" || f.type === "datetime" ? "sm:col-span-2" : ""}`}>
            <Label>{f.label}{f.required && <span className="rox-req ml-0.5 text-rose-500">*</span>}</Label>
            {f.type === "select" ? (
              <Select value={values[f.key] ?? ""} onChange={(e: any) => set(f.key, e.target.value)} options={f.options} required={f.required} />
            ) : f.type === "textarea" ? (
              <Textarea value={values[f.key] ?? ""} onChange={(e: any) => set(f.key, e.target.value)} placeholder={f.placeholder} rows={f.rows ?? 3} data-invalid={tried && isEmpty(f) ? "true" : undefined} />
            ) : f.type === "date" || f.type === "datetime" ? (
              <>
                <Input
                  type={f.type === "datetime" ? "datetime-local" : "date"}
                  value={values[f.key] ?? ""}
                  min={f.min}
                  invalid={tried && isEmpty(f)}
                  onChange={(e: any) => set(f.key, e.target.value)}
                />
                {f.hint && <p className="text-[11px] text-muted-foreground">{f.hint}</p>}
              </>
            ) : (
              <Input
                type={f.type === "number" ? "number" : "text"}
                value={values[f.key] ?? ""}
                onChange={(e: any) => set(f.key, e.target.value)}
                placeholder={"placeholder" in f ? f.placeholder : undefined}
                invalid={tried && isEmpty(f)}
              />
            )}
          </div>
        ))}
      </div>
      </fieldset>
    </Drawer>
  );
}
