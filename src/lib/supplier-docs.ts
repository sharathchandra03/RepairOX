/* Supplier document files (proforma / invoice / credit note PDF or photo).
   Database mode: private bucket `supplier-documents` (migration 0140); the bill stores only the path and the
   file is opened through a short-lived signed link. Demo / local mode: a data URL (small files only). */
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

export const SUPPLIER_DOC_BUCKET = "supplier-documents";
export const SUPPLIER_DOC_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const MAX_BYTES = 5 * 1024 * 1024;
const LOCAL_MAX = 700 * 1024;
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type DocUpload = { path: string } | { error: string };
export async function uploadSupplierDoc(file: File): Promise<DocUpload> {
  const ext = EXT[file.type];
  if (!ext) return { error: "Attach a PDF or a photo (JPG, PNG, WebP)." };
  if (file.size > MAX_BYTES) return { error: "The file is over 5 MB. Compress it or attach a smaller one." };
  if (!(isSupabaseConfigured && supabase)) {
    if (file.size > LOCAL_MAX) return { error: "In demo mode only files under 700 KB can be attached." };
    const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("read")); r.readAsDataURL(file); }).catch(() => "");
    return url ? { path: url } : { error: "Could not read the file." };
  }
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return { error: "You're signed out. The file was not saved." };
  const { data: s } = await supabase.from("staff").select("organization_id").eq("auth_user_id", u.user.id).maybeSingle();
  const org = s?.organization_id as string | undefined;
  if (!org) return { error: "Could not find your organization." };
  const path = `${org}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(SUPPLIER_DOC_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) {
    const m = error.message.toLowerCase();
    return { error: m.includes("bucket not found") ? "Document storage isn't set up yet (apply migration 0140)." : m.includes("row-level") || m.includes("policy") ? "You don't have permission to attach documents." : `Upload failed: ${error.message}` };
  }
  return { path };
}

/** A link that opens the stored file (signed, 10 minutes) or the local data URL. */
export async function supplierDocUrl(path: string): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith("data:") || path.startsWith("http")) return path;
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(SUPPLIER_DOC_BUCKET).createSignedUrl(path, 600);
  return error ? null : data.signedUrl;
}
export async function removeSupplierDoc(path: string): Promise<void> {
  if (!path || path.startsWith("data:") || path.startsWith("http") || !supabase) return;
  await supabase.storage.from(SUPPLIER_DOC_BUCKET).remove([path]);
}
