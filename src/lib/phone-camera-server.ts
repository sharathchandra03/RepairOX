import "server-only";
import { randomBytes } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
/* Phone-as-camera ("Sync Mobile") — server helpers.
   A session is a folder `<sid>/` in the private storage bucket `phone-camera`
   holding a `.session` marker (owner + created time) and the photos the phone
   sends. The sid is a 24-char random secret that lives in the QR code. Sessions
   expire after SESSION_TTL_MS; the desktop deletes each photo once imported. */
export const BUCKET = "phone-camera";
export const SESSION_TTL_MS = 30 * 60_000;
export const MAX_BYTES = 6_000_000;
export const SID_RE = /^[A-Za-z0-9_-]{24}$/;
export const newSid = () => randomBytes(18).toString("base64url");
export async function ensureBucket(admin: SupabaseClient) {
  const { error } = await admin.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_BYTES, allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "application/json"] });
  if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(error.message);
}
export async function readSession(admin: SupabaseClient, sid: string): Promise<{ owner: string; createdAt: number } | null> {
  const { data, error } = await admin.storage.from(BUCKET).download(`${sid}/.session`);
  if (error || !data) return null;
  try {
    const j = JSON.parse(await data.text());
    if (typeof j.owner !== "string" || typeof j.createdAt !== "number") return null;
    if (Date.now() - j.createdAt > SESSION_TTL_MS) return null;
    return j;
  } catch { return null; }
}
/** Best-effort removal of expired session folders. */
export async function sweep(admin: SupabaseClient) {
  const { data: folders } = await admin.storage.from(BUCKET).list("", { limit: 100 });
  for (const f of folders ?? []) {
    if (!SID_RE.test(f.name)) continue;
    if (await readSession(admin, f.name)) continue;
    const { data: files } = await admin.storage.from(BUCKET).list(f.name, { limit: 100 });
    if (files?.length) await admin.storage.from(BUCKET).remove(files.map((x) => `${f.name}/${x.name}`));
  }
}
