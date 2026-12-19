// ============================================================
// billing.server.ts — Single source of truth for VariantIQ v2
// plan detection and entitlements across all routes.
//
// Plans (configured in Shopify Partner Dashboard Managed Pricing):
//   - Free:   $0/mo
//   - Pro:    $4.99/mo (30-day free trial)
//   - Growth: $9.99/mo (30-day free trial)
//   - Developer: FREE_STORES env bypass (all features unlocked)
// ============================================================

export type PlanTier = "Developer" | "Growth" | "Pro" | "Free";

export type PlanInfo = {
  tier: PlanTier;
  label: string;
  tone: "success" | "info" | "attention" | undefined;
  subscriptionName?: string;
};

export type PlanLimits = {
  maxOptionSets: number;
  maxOptionsPerSet: number;
  maxTargetProducts: number;
  allowBulkTargeting: boolean;
  allowImageSwatches: boolean;
  allowConditionalLogic: boolean;
  allowCustomStyles: boolean;
  allowPriceAddons: boolean;
};

export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  Free: {
    maxOptionSets: 1,
    maxOptionsPerSet: 3,
    maxTargetProducts: 5,
    allowBulkTargeting: false,
    allowImageSwatches: false,
    allowConditionalLogic: false,
    allowCustomStyles: false,
    allowPriceAddons: false,
  },
  Pro: {
    maxOptionSets: Infinity,
    maxOptionsPerSet: Infinity,
    maxTargetProducts: Infinity,
    allowBulkTargeting: true,
    allowImageSwatches: true,
    allowConditionalLogic: true,
    allowCustomStyles: true,
    allowPriceAddons: false,
  },
  Growth: {
    maxOptionSets: Infinity,
    maxOptionsPerSet: Infinity,
    maxTargetProducts: Infinity,
    allowBulkTargeting: true,
    allowImageSwatches: true,
    allowConditionalLogic: true,
    allowCustomStyles: true,
    allowPriceAddons: true,
  },
  Developer: {
    maxOptionSets: Infinity,
    maxOptionsPerSet: Infinity,
    maxTargetProducts: Infinity,
    allowBulkTargeting: true,
    allowImageSwatches: true,
    allowConditionalLogic: true,
    allowCustomStyles: true,
    allowPriceAddons: true,
  },
};

export function getLimits(tier: PlanTier): PlanLimits {
  return PLAN_LIMITS[tier];
}

export function isPaid(tier: PlanTier): boolean {
  return tier === "Pro" || tier === "Growth" || tier === "Developer";
}

export function hasPriceAddons(tier: PlanTier): boolean {
  return tier === "Growth" || tier === "Developer";
}

/**
 * Resolve a Shopify active subscription name into a VariantIQ tier.
 * Partner Dashboard Managed Pricing plan names should contain "Growth" or "Pro".
 */
export function resolveTierFromSubscriptionName(name: string): PlanTier {
  const normalized = (name || "").toLowerCase();
  if (normalized.includes("growth") || normalized.includes("plus") || normalized.includes("add-on") || normalized.includes("addon")) {
    return "Growth";
  }
  return "Pro";
}

export async function detectPlan(shop: string, admin: any): Promise<PlanInfo> {
  // 1. Check FREE_STORES env var first — zero billing API calls needed.
  const freeStores = (process.env.FREE_STORES || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (freeStores.includes(shop.toLowerCase())) {
    return { tier: "Developer", label: "Developer (All Unlocked)", tone: "info" };
  }

  // 2. Query Shopify billing API for an active subscription.
  try {
    const res = await admin.graphql(`#graphql
      query {
        appInstallation {
          activeSubscriptions {
            name
            status
          }
        }
      }
    `);
    const data = await res.json();
    const subs: Array<{ name: string; status: string }> =
      data?.data?.appInstallation?.activeSubscriptions ?? [];
    const activeSubs = subs.filter((s) => s.status === "ACTIVE");

    if (activeSubs.length > 0) {
      // If somehow multiple active subscriptions exist, pick the highest tier.
      const hasGrowth = activeSubs.find((s) => resolveTierFromSubscriptionName(s.name) === "Growth");
      if (hasGrowth) {
        return {
          tier: "Growth",
          label: "Growth ($9.99/mo)",
          tone: "success",
          subscriptionName: hasGrowth.name,
        };
      }
      return {
        tier: "Pro",
        label: "Pro ($4.99/mo)",
        tone: "success",
        subscriptionName: activeSubs[0].name,
      };
    }
  } catch (e) {
    console.error("[VariantIQ] Could not fetch billing status:", e);
  }

  // 3. No active subscription → Free starter tier.
  return { tier: "Free", label: "Free Starter", tone: "attention" };
}
