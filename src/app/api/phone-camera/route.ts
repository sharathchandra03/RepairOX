/* Desktop side of "Sync Mobile" (signed-in staff only).
   POST            → start a session, returns { sid, url }
   GET ?sid=       → photos the phone has sent so far (short-lived signed URLs)
   DELETE ?sid=&name= → drop a photo after the desktop imported it */
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/account-security";
import { BUCKET, SID_RE, ensureBucket, newSid, readSession, sweep } from "@/lib/phone-camera-server";
export const dynamic = "force-dynamic";
const NAME_RE = /^[A-Za-z0-9_.-]{1,80}$/;
export async function POST(req: Request) {
  const g = await requireUser(req);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  try {
    await ensureBucket(g.admin);
    await sweep(g.admin).catch(() => {});
    const sid = newSid();
    const { error } = await g.admin.storage.from(BUCKET).upload(`${sid}/.session`,
      new Blob([JSON.stringify({ owner: g.user.id, createdAt: Date.now() })], { type: "application/json" }), { contentType: "application/json" });
    if (error) throw new Error(error.message);
    const base = (process.env.PUBLIC_APP_URL || new URL(req.url).origin).replace(/\/$/, "");
    return NextResponse.json({ ok: true, sid, url: `${base}/phone-camera/${sid}` });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message ?? "Couldn't start phone sync." }, { status: 500 });
  }
}
export async function GET(req: Request) {
  const g = await requireUser(req);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const sid = new URL(req.url).searchParams.get("sid") ?? "";
  if (!SID_RE.test(sid)) return NextResponse.json({ ok: false, error: "Invalid session." }, { status: 400 });
  const s = await readSession(g.admin, sid);
  if (!s || s.owner !== g.user.id) return NextResponse.json({ ok: false, expired: true, error: "Session expired." }, { status: 410 });
  const { data: files } = await g.admin.storage.from(BUCKET).list(sid, { limit: 20 });
  const photos: { name: string; url: string }[] = [];
  for (const f of (files ?? []).filter((x) => x.name !== ".session").sort((a, b) => a.name.localeCompare(b.name))) {
    const { data } = await g.admin.storage.from(BUCKET).createSignedUrl(`${sid}/${f.name}`, 120);
    if (data?.signedUrl) photos.push({ name: f.name, url: data.signedUrl });
  }
  return NextResponse.json({ ok: true, photos });
}
export async function DELETE(req: Request) {
  const g = await requireUser(req);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });
  const sp = new URL(req.url).searchParams;
  const sid = sp.get("sid") ?? "", name = sp.get("name") ?? "";
  if (!SID_RE.test(sid)) return NextResponse.json({ ok: false, error: "Invalid session." }, { status: 400 });
  const s = await readSession(g.admin, sid);
  if (!s || s.owner !== g.user.id) return NextResponse.json({ ok: false, error: "Session expired." }, { status: 410 });
  // No name → end the session and remove everything.
  if (!name) {
    const { data: files } = await g.admin.storage.from(BUCKET).list(sid, { limit: 100 });
    if (files?.length) await g.admin.storage.from(BUCKET).remove(files.map((x) => `${sid}/${x.name}`));
  } else if (NAME_RE.test(name) && name !== ".session") {
    await g.admin.storage.from(BUCKET).remove([`${sid}/${name}`]);
  }
  return NextResponse.json({ ok: true });
}
