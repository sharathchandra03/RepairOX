/* POST /api/share/link  { type, id, format }
   Issues (or reuses) the customer view link for one invoice / ticket /
   quotation. Permission + org + store scope are checked server-side; draft
   invoices are refused. Returns { ok, url }. */
import { NextResponse } from "next/server";
import { requirePermission, ADMIN_ROLES } from "@/lib/api-auth";
import {
  ALL_SHARE_KEYS, checkShareAccess, getOrCreateShareLink, isShareDocType, isShareFormat, shareOrigin,
} from "@/lib/document-share-server";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const guard = await requirePermission(req, ALL_SHARE_KEYS);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const body = (await req.json().catch(() => ({}))) as { type?: unknown; id?: unknown; format?: unknown };
  if (!isShareDocType(body.type) || typeof body.id !== "string" || !body.id || body.id.length > 80) {
    return NextResponse.json({ ok: false, error: "Invalid document." }, { status: 400 });
  }
  const format = isShareFormat(body.format) ? body.format : "a4";
  const access = await checkShareAccess(guard.admin, guard.user.id, guard.permissions, ADMIN_ROLES.includes(guard.roleId), body.type, body.id);
  if (!access.ok) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
  const link = await getOrCreateShareLink(guard.admin, body.type, access.row, format, access.caller.staffId);
  if ("error" in link) return NextResponse.json({ ok: false, error: link.error }, { status: 400 });
  return NextResponse.json({ ok: true, url: `${shareOrigin(req)}/d/${link.token}` });
}
