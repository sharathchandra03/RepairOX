import "server-only";
/* AES-256-GCM for the channel secrets (SMTP password, WhatsApp token, SMS auth key).
   Key: MESSAGING_SECRET_KEY if set, otherwise derived from the service-role key,
   so a company needs no extra setup. Format: "v1:<iv>:<tag>:<data>" (base64url). */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

function key(): Buffer {
  const secret = process.env.MESSAGING_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("Server is missing its secret key, so channel passwords can't be stored.");
  return createHash("sha256").update(`repairox-messaging:${secret}`).digest();
}
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(":");
}
export function decryptSecret(blob: unknown): string {
  if (typeof blob !== "string" || !blob.startsWith("v1:")) return "";
  const [, iv, tag, data] = blob.split(":");
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return "";
  }
}
