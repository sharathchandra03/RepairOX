/* ──────────────────────────────────────────────────────────────────────────
   RepairOX — Central Customer Service
   
   Single source of truth for customer creation, deduplication, and
   lifecycle management. All modules must use this service to ensure
   ONE canonical customer identity across Ticket, Walk-In, Invoice, Field,
   Warranty, and Leads.
   
   Key responsibilities:
   1. Find or create customers (deduplication via phone/email)
   2. Maintain customer source/origin provenance
   3. Automatic customer group assignment (High Value, Frequent, etc.)
   4. Loyalty ledger transactions and tier management
   5. Cross-module customer references
   ────────────────────────────────────────────────────────────────────────── */

import type { Customer, CustomerGroup, DuplicateMatch } from "@/lib/customer-data";
import { findDuplicates, createCustomer, searchCustomers } from "@/lib/customer-data";

/* ──────────────────────────────────────────────────────────────────────────
   Loyalty Ledger — immutable transaction record
   ────────────────────────────────────────────────────────────────────────── */

export type LoyaltyTier = "bronze" | "silver" | "gold" | "platinum";

export const LOYALTY_TIERS: LoyaltyTier[] = ["bronze", "silver", "gold", "platinum"];

/** Default point thresholds. The tier KEYS are fixed (they persist in the DB
 *  `loyalty_accounts.tier` column and every consumer); admins can override
 *  these thresholds — and the display labels — via
 *  `settings.loyaltyConfig.tiers`. */
export const LOYALTY_TIER_THRESHOLDS: Record<LoyaltyTier, number> = {
  bronze: 0,
  silver: 1000,
  gold: 5000,
  platinum: 10000,
};

/** Default display labels for each fixed tier key. */
export const LOYALTY_TIER_LABELS: Record<LoyaltyTier, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
};

/** A resolved tier definition (key + admin-configurable label + threshold). */
export interface LoyaltyTierDef {
  key: LoyaltyTier;
  label: string;
  threshold: number;
}

/** Build the effective threshold map from configurable tier defs, falling back
 *  to the hardcoded defaults for any missing/invalid entry. */
export function thresholdsFromTiers(
  tiers?: LoyaltyTierDef[] | null
): Record<LoyaltyTier, number> {
  const out: Record<LoyaltyTier, number> = { ...LOYALTY_TIER_THRESHOLDS };
  if (Array.isArray(tiers)) {
    for (const t of tiers) {
      if (t && LOYALTY_TIERS.includes(t.key) && Number.isFinite(t.threshold)) {
        out[t.key] = Math.max(0, Math.round(t.threshold));
      }
    }
  }
  return out;
}

type LoyaltyTransactionType = "earn" | "redeem" | "adjustment" | "tier_change";

export interface LoyaltyTransaction {
  id: string;
  customerId: string;
  type: LoyaltyTransactionType;
  pointsChange: number; // positive for earn, negative for redeem
  pointsBalance: number; // cumulative after this transaction
  tier?: LoyaltyTier; // if tier_change
  sourceType?: "invoice" | "adjustment" | "admin"; // how points were earned
  sourceId?: string; // e.g. invoice ID for earning
  description: string;
  createdAt: string;
  createdBy?: string; // staff ID
}


/**
 * Calculate which tier a customer should be in based on lifetime value.
 * Business logic: the tier is determined by total points balance.
 */
export function tierForLifetimeValue(
  pointsBalance: number,
  thresholds: Record<LoyaltyTier, number> = LOYALTY_TIER_THRESHOLDS
): LoyaltyTier {
  if (pointsBalance >= thresholds.platinum) return "platinum";
  if (pointsBalance >= thresholds.gold) return "gold";
  if (pointsBalance >= thresholds.silver) return "silver";
  return "bronze";
}

/**
 * Award loyalty points from a finalized invoice.
 * Use: 1 point per ₹100 (or configured rate).
 * Do NOT award from Estimate/Proforma/Draft.
 */
export function pointsFromInvoiceAmount(amount: number, rate: number = 100): number {
  if (!amount || amount <= 0) return 0;
  return Math.floor(amount / rate);
}


/* ──────────────────────────────────────────────────────────────────────────
   Customer Grouping — automatic and manual classification
   ────────────────────────────────────────────────────────────────────────── */

export interface GroupingRuleContext {
  customer: Customer;
  lifetimeValue: number;
  totalTickets: number;
  totalVisits: number;
  daysSinceLastActivity: number;
  loyaltyTier?: LoyaltyTier;
}

/**
 * Automatic grouping rules. Returns group IDs to assign (not replace existing).
 * Rules are evaluated fresh every time to keep grouping up-to-date.
 */
export function evaluateAutomaticGroups(
  context: GroupingRuleContext,
  availableGroups: CustomerGroup[]
): string[] {
  const assigned: string[] = [];

  const groupByName = new Map(availableGroups.map((g) => [g.name.toLowerCase(), g]));

  // Rule: Lifetime value > ₹50,000 → "High Value"
  if (context.lifetimeValue > 50000) {
    const hvGroup = groupByName.get("high value");
    if (hvGroup) assigned.push(hvGroup.id);
  }

  // Rule: 5+ completed tickets → "Frequent Customer"
  if (context.totalTickets >= 5) {
    const fcGroup = groupByName.get("frequent customer");
    if (fcGroup) assigned.push(fcGroup.id);
  }

  // Rule: No activity for 180 days → "Inactive"
  if (context.daysSinceLastActivity > 180) {
    const inactGroup = groupByName.get("inactive");
    if (inactGroup) assigned.push(inactGroup.id);
  }

  // Rule: Platinum loyalty tier → "VIP"
  if (context.loyaltyTier === "platinum") {
    const vipGroup = groupByName.get("vip");
    if (vipGroup) assigned.push(vipGroup.id);
  }

  return assigned;
}

/* ──────────────────────────────────────────────────────────────────────────
   Customer Creation Workflow
   ────────────────────────────────────────────────────────────────────────── */

export interface FindOrCreateInput {
  firstName: string;
  lastName: string;
  mobile: string;
  /** Alternate/secondary contact number. Also used to identify a returning
   *  customer who reaches out from their other number. */
  altMobile?: string;
  email?: string;
  type?: "personal" | "business";
  source?: string;
  /** WHERE this record was captured (module of origin). Stamped on new records. */
  captureSource?: import("@/lib/customer-data").CaptureSource;
  /** Store the person is first captured in (Origin Store). Falls back to the
   *  active store when omitted (stamped in addCustomer). */
  originBranchId?: string | null;
  company?: string;
  address?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  /**
   * Bypass deduplication and always create a new customer record, even if
   * findDuplicates() would otherwise match an existing one. Used by the
   * explicit "Create Anyway" confirmation step after a duplicate warning
   * has already been shown to the user — never set this on the initial
   * lookup. Requires the caller to already hold create_customer permission;
   * this function does not check permissions itself.
   */
  forceCreate?: boolean;
}

export interface FindOrCreateResult {
  customer: Customer;
  created: boolean;
  duplicateMatches: DuplicateMatch[];
}

/**
 * Core customer creation workflow: find existing or create new.
 *
 * IMPORTANT: This function is the single entry point for customer identity.
 * All modules (Ticket, Walk-In, Invoice, Field, Leads) must call this
 * to maintain ONE canonical customer identity.
 *
 * Process:
 * 1. Search for existing customer by phone/email
 * 2. If found, return existing (duplicateMatches will be populated)
 * 3. If not found, create new with deduplication check
 * 4. Never silently create duplicates
 */
export function findOrCreateCustomer(
  input: FindOrCreateInput,
  existingCustomers: Customer[]
): FindOrCreateResult {
  // Step 1: Search for duplicates (exact phone/email/name+company AND the
  // proactive fuzzy name+city "possible" tier).
  const duplicateMatches = findDuplicates(existingCustomers, {
    mobile: input.mobile,
    altMobile: input.altMobile,
    email: input.email,
    firstName: input.firstName,
    lastName: input.lastName,
    company: input.company,
    city: input.city,
  });

  // A DEFINITE match (exact phone/email, or name+company) is deduped: we return
  // the existing customer instead of creating a duplicate. A "low"-confidence
  // fuzzy match (name+city / same name with a DIFFERENT number) is only a
  // POSSIBILITY — it is reported to the caller as a warning but does NOT block
  // creation, so a genuinely different person with the same name isn't merged.
  const definiteMatches = duplicateMatches.filter((m) => m.confidence !== "low");

  // Step 2: If we found a DEFINITE match and the caller hasn't explicitly opted
  // to force-create, return the existing customer (don't create a duplicate).
  if (definiteMatches.length > 0 && !input.forceCreate) {
    return {
      customer: definiteMatches[0].customer,
      created: false,
      duplicateMatches,
    };
  }

  // Step 3: Create new customer
  const newCustomer = createCustomer({
    firstName: input.firstName,
    lastName: input.lastName,
    mobile: input.mobile,
    altMobile: input.altMobile,
    email: input.email,
    type: input.type,
    source: (input.source as any) ?? undefined,
    captureSource: input.captureSource,
    originBranchId: input.originBranchId ?? null,
    company: input.company,
    address: input.address,
    city: input.city,
    state: input.state,
    postalCode: input.postalCode,
  });

  return {
    customer: newCustomer,
    created: true,
    duplicateMatches: [],
  };
}

/* ──────────────────────────────────────────────────────────────────────────
   Customer Search
   ────────────────────────────────────────────────────────────────────────── */

/**
 * Search customers by name, phone, email, ID, or company.
 * Returns relevance-ranked results (best matches first).
 */
export function searchForCustomer(
  query: string,
  customers: Customer[]
): Customer[] {
  return searchCustomers(customers, query);
}







/* ──────────────────────────────────────────────────────────────────────────
   Helpers: Customer Identity & Display
   ────────────────────────────────────────────────────────────────────────── */

/**
 * Format customer name for display.
 */
export function formatCustomerName(customer: Customer): string {
  if (customer.fullName) return customer.fullName;
  return `${customer.firstName} ${customer.lastName}`.trim();
}


/**
 * Format customer phone for display (e.g., "+91 XXXXX XXXXX").
 */
export function formatPhone(phone: string): string {
  if (!phone) return "";
  const clean = phone.replace(/\D/g, "");
  if (clean.length >= 10) {
    const last10 = clean.slice(-10);
    return `+91 ${last10.slice(0, 5)} ${last10.slice(5)}`;
  }
  return phone;
}
