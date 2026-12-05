/* Inbound logistics: HOW purchased goods reach us. Shared by Direct Purchase and Purchase Orders
   (stored on the document as data.logistics). Purchase Returns have their own outbound dispatch options. */
export type LogisticsMode = "supplier_delivers" | "company_pickup" | "courier" | "transport" | "hand_carried" | "other";
/** `mode` is the human label ("Courier", or a custom one the user added). Old documents stored the key; readLogistics converts it. */
export type Logistics = { mode: string; carrier: string; reference: string; person: string; vehicle: string; note: string };

export const LOGISTICS_MODES: { value: LogisticsMode; label: string; hint: string }[] = [
  { value: "supplier_delivers", label: "Supplier delivers", hint: "The supplier sends it with their own vehicle or staff" },
  { value: "company_pickup", label: "We pick up", hint: "Our staff or vehicle collects it from the supplier" },
  { value: "courier", label: "Courier", hint: "Sent through a courier company" },
  { value: "transport", label: "Transport / lorry", hint: "Goods transport with an LR / docket number" },
  { value: "hand_carried", label: "Hand carried", hint: "Brought by hand, e.g. bought over the counter" },
  { value: "other", label: "Other", hint: "Anything else" },
];
export const logisticsLabel = (m: string): string => LOGISTICS_MODES.find((x) => x.value === m)?.label ?? m;
/** Default option for a label (or old key); custom labels have none and behave like "Other". */
const modeKey = (m: string): LogisticsMode | "" => LOGISTICS_MODES.find((x) => x.value === m || x.label.toLowerCase() === m.trim().toLowerCase())?.value ?? (m.trim() ? "other" : "");

export const emptyLogistics = (): Logistics => ({ mode: "", carrier: "", reference: "", person: "", vehicle: "", note: "" });

/** Which extra fields a mode needs (labels differ per mode so the form reads naturally). */
export function logisticsFields(modeLabel: string): { key: keyof Logistics; label: string; placeholder: string }[] {
  const mode = modeKey(modeLabel);
  switch (mode) {
    case "courier": return [{ key: "carrier", label: "Courier name", placeholder: "e.g. Blue Dart" }, { key: "reference", label: "Tracking / AWB no.", placeholder: "Optional" }];
    case "transport": return [{ key: "carrier", label: "Transport name", placeholder: "e.g. VRL Logistics" }, { key: "reference", label: "LR / docket no.", placeholder: "Optional" }, { key: "vehicle", label: "Vehicle no.", placeholder: "Optional" }];
    case "company_pickup": return [{ key: "person", label: "Picked up by", placeholder: "Staff name" }, { key: "vehicle", label: "Vehicle no.", placeholder: "Optional" }];
    case "supplier_delivers": return [{ key: "person", label: "Delivered by", placeholder: "Driver / person (optional)" }, { key: "vehicle", label: "Vehicle no.", placeholder: "Optional" }];
    case "other": return [{ key: "note", label: "Details", placeholder: "Describe how it arrives" }];
    default: return [];
  }
}
export function readLogistics(data: Record<string, unknown>): Logistics {
  const l = (data.logistics ?? {}) as Partial<Logistics>;
  const out = { ...emptyLogistics(), ...Object.fromEntries(Object.entries(l).filter(([, v]) => typeof v === "string")) } as Logistics;
  out.mode = logisticsLabel(out.mode);
  return out;
}
/** Keep only the fields the chosen mode uses, so switching mode never leaves stale values behind. */
export function cleanLogistics(l: Logistics): Logistics | null {
  if (!l.mode) return null;
  const keep = new Set(logisticsFields(l.mode).map((f) => f.key));
  const out = emptyLogistics(); out.mode = l.mode;
  for (const k of keep) if (k !== "mode") out[k] = l[k].trim();
  return out;
}
