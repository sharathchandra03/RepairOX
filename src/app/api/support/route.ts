import { NextResponse } from "next/server";
import { requireStaffOrg } from "@/lib/billing-server";

export const dynamic = "force-dynamic";

/* POST /api/support — a signed-in staff member reports a bug or shares an idea.
   Org and author are resolved server-side from the session, never from the body. */
export async function POST(req: Request) {
  const g = await requireStaffOrg(req);
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error }, { status: g.status });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 }); }

  const kind = body.kind === "idea" ? "idea" : body.kind === "bug" ? "bug" : null;
  const title = String(body.title ?? "").trim();
  const details = String(body.details ?? "").trim();
  const severity = ["low", "medium", "high"].includes(String(body.severity)) ? String(body.severity) : null;
  if (!kind) return NextResponse.json({ ok: false, error: "Choose Bug or Idea." }, { status: 400 });
  if (title.length < 3 || title.length > 140) return NextResponse.json({ ok: false, error: "Title must be 3-140 characters." }, { status: 400 });
  if (details.length < 5 || details.length > 4000) return NextResponse.json({ ok: false, error: "Details must be 5-4000 characters." }, { status: 400 });

  const { data: staff } = await g.admin
    .from("staff").select("id, name, email").eq("auth_user_id", g.userId).maybeSingle();

  const { error } = await g.admin.from("support_requests").insert({
    organization_id: g.orgId,
    kind,
    title,
    details,
    severity: kind === "bug" ? severity ?? "medium" : null,
    page_url: String(body.pageUrl ?? "").slice(0, 500) || null,
    user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300) || null,
    staff_id: staff?.id ?? null,
    staff_name: staff?.name ?? null,
    staff_email: staff?.email ?? null,
  });
  if (error) return NextResponse.json({ ok: false, error: "Could not save your request. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
