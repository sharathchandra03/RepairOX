import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { hasCompanyKeys } from "@/lib/tenancy-server";
import { orgIdForAuthUser } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/* ──────────────────────────────────────────────────────────────────────────
   POST /api/invoice/[id]/finalize-costing

   SERVER-OWNED costing finalization for an invoice (review findings #5, #6, #8).

   Replaces the former browser-side `invoice_line_costs` upsert, which only
   worked for a cost-capable creator (a non-cost creator got no cost rows under
   RLS and the upsert was silently swallowed, permanently corrupting profit by
   who created the invoice). This route runs under the service role, so:

     • COST SNAPSHOT (findings #5, #6) — it resolves each part line's cost from
       the AUTHORITATIVE records server-side (branch-scoped weighted-average over
       remaining stock layers via inventory_weighted_avg_cost, else the org-level
       default CP from inventory_item_costs, else "not configured") REGARDLESS of
       the invoice creator's read grants, and upserts the cost-scoped
       invoice_line_costs snapshot. The snapshot has no end-user write policy, so
       it is immutable from any client and parent-stamped (org/branch) by the DB
       scope guard. Service lines snapshot their standard labour cost.

     • IDEMPOTENT SALES CONSUMPTION (finding #8 / FR-12) — for a DIRECT invoice
       (no linked ticket) it deducts each part line's stock EXACTLY ONCE through
       consume_invoice_line_stock, protected by a unique fulfilment key, so a
       retry / concurrent finalize is a no-op. For a TICKET-LINKED invoice the
       ticket flow (deductPartsForTicket) remains the authority; this route marks
       those lines consumed (mark_ticket_line_consumed) so a later direct-sale
       finalize can never double-deduct them.

   AUTHORIZATION: the caller must hold an invoice-edit/create key (they are
   finalizing their own invoice). Cost is never returned — the response carries
   only non-sensitive confirmation counts.
   ────────────────────────────────────────────────────────────────────────── */

const INVOICE_EDIT_KEYS = ["manage_invoices", "manage_payments", "manage_sales", "use_pos"];

interface LineRow {
  id?: string;
  kind?: "part" | "service";
  sku?: string;
  qty?: number;
  total?: number;
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  // `create_invoice` (e.g. a Ninja billing in the field) is accepted ONLY for an invoice the
  // caller created themself (checked below); the broad keys keep org-wide behaviour.
  const guard = await requirePermission(req, [...INVOICE_EDIT_KEYS, "create_invoice"]);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { admin, user, permissions } = guard;
  const hasBroadKey = permissions.has("*") || permissions.has("full_access") || INVOICE_EDIT_KEYS.some((k) => permissions.has(k));

  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ ok: false, error: "Missing invoice id." }, { status: 400 });

  const orgId = await orgIdForAuthUser(admin, user.id);
  if (!orgId) return NextResponse.json({ ok: false, error: "No organization." }, { status: 400 });

  // Load the invoice within the caller's org (service role bypasses RLS; org is
  // the authoritative tenant boundary here).
  const { data: row, error } = await admin
    .from("invoices")
    .select("id, organization_id, branch_id, ticket_id, items, devices, created_by, discount")
    .eq("id", id)
    .eq("organization_id", orgId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  if (!row) return NextResponse.json({ ok: false, error: "Invoice not found." }, { status: 404 });
  // Business ids repeat across companies (0158): every stock / cost RPC below
  // runs as the service role, so it must be told which company it is for.
  const perCompany = await hasCompanyKeys(admin);
  const orgArg: { p_org?: string } = perCompany ? { p_org: orgId } : {};

  if (!hasBroadKey) {
    const { data: me } = await admin.from("staff").select("id").eq("auth_user_id", user.id).maybeSingle();
    if (!me?.id || (row as any).created_by !== me.id) return NextResponse.json({ ok: false, error: "You can only finalize invoices you created." }, { status: 403 });
  }
  const hasTicket = !!(row as any).ticket_id;

  // Flatten the part/service lines from the invoice JSON (items + device parts).
  const rawDevices = (row as any).devices ?? {};
  const isLegacyArray = Array.isArray(rawDevices);
  const deviceRecords: { parts?: LineRow[] }[] = (
    isLegacyArray ? rawDevices : ((rawDevices as any).records ?? [])
  ) as { parts?: LineRow[] }[];

  const lines: LineRow[] = [];
  if (deviceRecords.length > 0) {
    for (const d of deviceRecords) for (const p of d.parts ?? []) lines.push(p);
  } else {
    for (const p of ((row as any).items ?? []) as LineRow[]) lines.push(p);
  }

  // Commission rules of every item on the bill (one read), and the invoice discount spread
  // over the lines in proportion to their value, so commission is worked out on what the
  // customer really pays before GST.
  const skus = [...new Set(lines.map((l) => l.sku).filter((x): x is string => !!x))];
  const commissionRules = new Map<string, { type: string; value: number }>();
  if (skus.length) {
    const { data: rules } = await admin.from("inventory_items").select("id, commission_type, commission_value").in("id", skus).eq("organization_id", orgId);
    for (const r of (rules ?? []) as any[]) if (r.commission_type && r.commission_type !== "none") commissionRules.set(r.id, { type: r.commission_type, value: Number(r.commission_value ?? 0) });
  }
  const linesSubtotal = lines.reduce((s, l) => s + Number(l.total ?? 0), 0);
  const discountFactor = linesSubtotal > 0 ? Math.max(0, linesSubtotal - Math.max(0, Number((row as any).discount ?? 0))) / linesSubtotal : 1;
  const commissionOf = (l: LineRow): number | null => {
    const rule = l.sku ? commissionRules.get(l.sku) : undefined;
    if (!rule || !(rule.value > 0)) return null;
    const net = Number(l.total ?? 0) * discountFactor;
    const amt = rule.type === "percent" ? (Math.max(0, net) * rule.value) / 100 : Math.max(0, Number(l.qty ?? 0)) * rule.value;
    return Math.round(amt * 100) / 100;
  };
  // Resolve + snapshot each line's cost server-side.
  const costRows: Record<string, unknown>[] = [];
  let consumed = 0;
  let marked = 0;
  // Running quantity per SKU, so two lines of the same part consume the right
  // total (consume_units_fifo is idempotent per invoice and takes the running total).
  const unitTotals = new Map<string, number>();

  for (const line of lines) {
    const lineId = line.id;
    if (!lineId) continue;
    const kind = line.kind === "service" ? "service" : "part";
    const qty = Number(line.qty ?? 0);

    if (kind === "service") {
      // Service line → snapshot its standard labour cost from the cost table
      // (resolved by SKU/item id when the service came from the catalogue).
      let labour: number | null = null;
      let state = "not_configured";
      if (line.sku) {
        const { data: c } = await admin
          .from("inventory_item_costs")
          .select("standard_labour_cost, cost_configured")
          .eq("item_id", line.sku)
          .eq("organization_id", orgId)
          .maybeSingle();
        if (c && (c as any).cost_configured) {
          labour = Number((c as any).standard_labour_cost ?? 0);
          state = "cp";
        }
      }
      costRows.push({
        invoice_id: id, line_id: lineId, kind: "service", qty,
        cost: labour, cost_state: state, commission_amount: commissionOf(line),
      });
      continue;
    }

    // Part line → weighted-average over remaining layers, else org CP, else n/c.
    let cost: number | null = null;
    let state = "not_configured";
    if (line.sku) {
      const { data: wac } = await admin.rpc("inventory_weighted_avg_cost", { p_item_id: line.sku, ...orgArg });
      if (wac != null) {
        cost = Number(wac);
        state = "resolved";
      } else {
        const { data: c } = await admin
          .from("inventory_item_costs")
          .select("cost_price, cost_configured")
          .eq("item_id", line.sku)
          .eq("organization_id", orgId)
          .maybeSingle();
        if (c && (c as any).cost_configured) {
          cost = Number((c as any).cost_price ?? 0);
          state = "cp";
        }
      }
    }
    costRows.push({ invoice_id: id, line_id: lineId, kind: "part", qty, cost, cost_state: state, commission_amount: commissionOf(line) });

    // Idempotent stock consumption for a trackable part with a known item id.
    if (line.sku && qty > 0) {
      if (hasTicket) {
        // Ticket owns consumption; record it so a later finalize won't re-deduct.
        const { error: mErr } = await admin.rpc("mark_ticket_line_consumed", {
          p_invoice_id: id, p_line_id: lineId, p_item_id: line.sku, p_qty: qty, ...orgArg,
        });
        if (!mErr) marked += 1;
      } else {
        // Direct invoice → take the oldest serialized units first (idempotent per
        // invoice), then deduct stock once (fulfilment-key idempotent). A failure
        // here never blocks the sale: the stock trigger keeps units in step.
        // A Unit ID the user picked on the line is claimed first; consume_units_fifo counts
        // units already tagged to this invoice, so it only takes the remainder oldest-first.
        const pickedUnit = (line as any).unitId as string | undefined;
        if (pickedUnit) {
          await admin.from("inventory_serials")
            .update({ status: "sold", ticket_id: id, used_at: new Date().toISOString(), used_ref_type: "invoice" })
            .eq("organization_id", orgId).eq("item_id", line.sku).eq("unit_code", pickedUnit).eq("status", "in_stock");
        }
        const running = (unitTotals.get(line.sku) ?? 0) + qty;
        unitTotals.set(line.sku, running);
        await admin.rpc("consume_units_fifo", { p_item_id: line.sku, p_qty: Math.round(running), p_status: "sold", p_ref: id, p_ref_type: "invoice", ...orgArg });
        const { data: didConsume, error: cErr } = await admin.rpc("consume_invoice_line_stock", {
          p_invoice_id: id, p_line_id: lineId, p_item_id: line.sku, p_qty: qty, ...orgArg,
        });
        if (!cErr && didConsume === true) consumed += 1;
      }
    }
  }

  if (costRows.length > 0) {
    // Service role bypasses RLS; the scope guard stamps org/branch from the
    // parent invoice and rejects any mismatch. Immutable from the client.
    const { error: upErr } = await admin
      .from("invoice_line_costs")
      .upsert(costRows.map((r) => ({ ...r, organization_id: orgId })), {
        onConflict: perCompany ? "organization_id,invoice_id,line_id" : "invoice_id,line_id",
      });
    if (upErr) return NextResponse.json({ ok: false, error: upErr.message }, { status: 400 });
  }

  // Usage log: what this invoice used (parts that really left stock, services in hours), per item. Idempotent;
  // never blocks the sale. Ticket-linked invoices only add what the ticket did not already log.
  let usageLogged = 0;
  {
    const { data: me } = await admin.from("staff").select("id").eq("auth_user_id", user.id).maybeSingle();
    const { data: n, error: uErr } = await admin.rpc("inv_usage_log_invoice", { p_invoice_id: id, p_actor: (me as any)?.id ?? null, ...orgArg });
    if (uErr) console.error("[finalize-costing] inv_usage_log_invoice failed:", uErr.message);
    else usageLogged = Number(n ?? 0);
  }
  return NextResponse.json({ ok: true, snapshotLines: costRows.length, consumed, marked, usageLogged });
}
