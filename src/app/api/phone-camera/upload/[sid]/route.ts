/* Phone side of "Sync Mobile" — PUBLIC (no login); the unguessable sid in the QR
   code is the credential. GET checks the session is live, POST stores one photo.
   Rate limited per IP; image bytes only, ≤ 6 MB, ≤ 10 per session. */
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { BUCKET, MAX_BYTES, SID_RE, readSession } from "@/lib/phone-camera-server";
export const dynamic = "force-dynamic";
const hits = new Map<string, { n: number; t: number }>();
function limited(ip: string) {
  const now = Date.now(), w = hits.get(ip);
  if (!w || now - w.t > 60_000) { hits.set(ip, { n: 1, t: now }); return false; }
  w.n += 1;
  if (hits.size > 5000) hits.clear();
  return w.n > 30;
}
const ip = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
export async function GET(req: Request, { params }: { params: { sid: string } }) {
  if (limited(ip(req))) return NextResponse.json({ ok: false, error: "Too many requests." }, { status: 429 });
  if (!SID_RE.test(params.sid)) return NextResponse.json({ ok: false, error: "Invalid link." }, { status: 404 });
  let admin; try { admin = createAdminClient(); } catch { return NextResponse.json({ ok: false, error: "Unavailable." }, { status: 503 }); }
  const s = await readSession(admin, params.sid);
  if (!s) return NextResponse.json({ ok: false, error: "This link has expired. Scan the QR code again." }, { status: 410 });
  return NextResponse.json({ ok: true });
}
export async function POST(req: Request, { params }: { params: { sid: string } }) {
  if (limited(ip(req))) return NextResponse.json({ ok: false, error: "Too many photos too fast." }, { status: 429 });
  if (!SID_RE.test(params.sid)) return NextResponse.json({ ok: false, error: "Invalid link." }, { status: 404 });
  let admin; try { admin = createAdminClient(); } catch { return NextResponse.json({ ok: false, error: "Unavailable." }, { status: 503 }); }
  const s = await readSession(admin, params.sid);
  if (!s) return NextResponse.json({ ok: false, error: "This link has expired. Scan the QR code again." }, { status: 410 });
  const buf = await req.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return NextResponse.json({ ok: false, error: "Photo is too large." }, { status: 413 });
  const b = new Uint8Array(buf);
  const jpeg = b[0] === 0xff && b[1] === 0xd8;
  const png = b[0] === 0x89 && b[1] === 0x50;
  const webp = b[8] === 0x57 && b[9] === 0x45;
  if (!jpeg && !png && !webp) return NextResponse.json({ ok: false, error: "Only photos can be sent." }, { status: 415 });
  const { data: existing } = await admin.storage.from(BUCKET).list(params.sid, { limit: 20 });
  if ((existing?.length ?? 0) > 10) return NextResponse.json({ ok: false, error: "Enough photos for now." }, { status: 429 });
  const ext = jpeg ? "jpg" : png ? "png" : "webp";
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await admin.storage.from(BUCKET).upload(`${params.sid}/${name}`, buf, { contentType: jpeg ? "image/jpeg" : png ? "image/png" : "image/webp" });
  if (error) return NextResponse.json({ ok: false, error: "Couldn't send the photo." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
