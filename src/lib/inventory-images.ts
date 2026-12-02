/* Inventory photos. In database mode they are uploaded to the `inventory-images`
   bucket (migration 0136) at <organization_id>/<uuid>.webp and only the public URL
   is saved on the item. The photo is never stored inside the item row. In demo /
   local mode (no database) a small data URL is used so the feature still works. */
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

export const INVENTORY_IMAGE_BUCKET = "inventory-images";
const MAX_DIM = 1000;
const MAX_BYTES = 1_000_000;
let orgCache: string | null = null;

async function orgId(): Promise<string | null> {
  if (orgCache) return orgCache;
  if (!supabase) return null;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return null;
  const { data } = await supabase.from("staff").select("organization_id").eq("auth_user_id", u.user.id).maybeSingle();
  orgCache = (data?.organization_id as string) ?? null;
  return orgCache;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This file isn't a readable image.")); };
    img.src = url;
  });
}

/** Resize to at most 1000 px and encode as webp, shrinking quality until it is under 1 MB. */
async function toWebp(file: File): Promise<Blob> {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser can't process images.");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const q of [0.85, 0.7, 0.55, 0.4]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", q));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error("This photo is too large even after shrinking. Pick a smaller one.");
}

export type UploadResult = { url: string } | { error: string };

export async function uploadInventoryImage(file: File): Promise<UploadResult> {
  if (!file.type.startsWith("image/")) return { error: `${file.name} is not an image.` };
  try {
    const blob = await toWebp(file);
    if (!(isSupabaseConfigured && supabase)) {
      // Demo / local mode: keep a compact data URL (never used with a database).
      const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("Could not read the photo.")); r.readAsDataURL(blob); });
      return { url };
    }
    const org = await orgId();
    if (!org) return { error: "You're signed out. The photo was not saved." };
    const path = `${org}/${crypto.randomUUID()}.webp`;
    const { error } = await supabase.storage.from(INVENTORY_IMAGE_BUCKET).upload(path, blob, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
    if (error) {
      const m = error.message.toLowerCase();
      return { error: m.includes("bucket not found") ? "Photo storage isn't set up yet (apply migration 0136)." : m.includes("row-level security") || m.includes("policy") ? "You don't have permission to upload item photos." : `Upload failed: ${error.message}` };
    }
    return { url: supabase.storage.from(INVENTORY_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Upload failed." };
  }
}

/** The storage path of one of OUR bucket urls, or null for anything else (data URLs, other buckets). */
export function inventoryImagePath(url: string): string | null {
  const marker = `/object/public/${INVENTORY_IMAGE_BUCKET}/`;
  const i = url.indexOf(marker);
  return i < 0 ? null : decodeURIComponent(url.slice(i + marker.length).split("?")[0]);
}

/** Delete photos from the bucket (urls from other places are ignored). Best effort, never throws. */
export async function deleteInventoryImages(urls: string[]): Promise<void> {
  if (!(isSupabaseConfigured && supabase)) return;
  const paths = urls.map(inventoryImagePath).filter((p): p is string => !!p);
  if (paths.length === 0) return;
  try { await supabase.storage.from(INVENTORY_IMAGE_BUCKET).remove(paths); } catch { /* an orphaned file is harmless */ }
}
