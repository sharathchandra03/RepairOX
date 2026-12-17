/* Display-id core: the id → business-number map. No React or store imports, so logging / notification
   code can use it without import cycles. See display-id.ts for the hook + the registry component. */
let map = new Map<string, string>();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version++; listeners.forEach((l) => l()); };

/** Internal ids look like TK-<base36>-<base36> or WK-<base36>-<base36>. */
const RAW_ID = /\b(?:TK|WK)-[a-z0-9]{5,}-[a-z0-9]{4,}\b/gi;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

export function setDisplayIds(entries: Iterable<[string, string]>) {
  const next = new Map<string, string>();
  for (const [id, no] of entries) if (id && no && id !== no) next.set(id, no);
  // Skip the re-render storm when nothing changed.
  if (next.size === map.size && [...next].every(([k, v]) => map.get(k) === v)) return;
  map = next;
  emit();
}

/** The business number for an internal id; the input unchanged when it is already short or unknown. */
export function displayId(raw?: string | null): string {
  if (!raw) return "";
  return map.get(raw) ?? raw;
}

/** Replace every internal id inside a sentence with its business number. */
export function humanizeIds(text?: string | null): string {
  if (!text) return text ?? "";
  return text.replace(RAW_ID, (m) => map.get(m) ?? m).replace(UUID, (m) => map.get(m) ?? m);
}


export const subscribeDisplayIds = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const displayIdVersion = () => version;
