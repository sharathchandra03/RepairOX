import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { signupConfig } from "@/lib/signup-server";

export const dynamic = "force-dynamic";

/* GET /api/signup — is self-service trial signup open, and on what terms. */
export async function GET() {
  let admin;
  try { admin = createAdminClient(); } catch { return NextResponse.json({ ok: true, enabled: false, reason: "not_ready" }); }
  const cfg = await signupConfig(admin);
  return NextResponse.json({ ok: true, ...cfg });
}
