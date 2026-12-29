import { json, type LoaderFunctionArgs } from "@remix-run/node";
import { authenticate, unauthenticated } from "../shopify.server";
import { prisma } from "../db.server";
import { detectPlan, getLimits, type PlanTier } from "../billing.server";
import { hydrateOptionSet, matchOptionSetForProduct } from "../lib/option-types";

// Lightweight 60-second in-memory cache for shop plan tier so storefront
// product pageviews stay fast and don't call Shopify GraphQL on every request.
const planCache = new Map<string, { tier: PlanTier; expiresAt: number }>();

async function getCachedPlanTier(shop: string): Promise<PlanTier> {
  const cached = planCache.get(shop);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.tier;
  }

  let tier: PlanTier = "Free";
  try {
    const { admin } = await unauthenticated.admin(shop);
    const info = await detectPlan(shop, admin);
    tier = info.tier;
  } catch (err) {
    console.warn(`[Proxy] Could not detect plan for ${shop}, defaulting to Free:`, err);
  }

  planCache.set(shop, { tier, expiresAt: Date.now() + 60_000 });
  return tier;
}

/**
 * Shopify App Proxy endpoint:
 * Storefront fetches `/apps/variantiq/options?productId=123&collectionIds=1,2&tags=a,b`
 * Shopify proxies the signed request to `/proxy/options`.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  let shop = "";
  try {
    const auth = await authenticate.public.appProxy(request);
    shop = auth.session?.shop || new URL(request.url).searchParams.get("shop") || "";
  } catch (err) {
    console.error("[Proxy] App proxy authentication failed:", err);
    return json({ optionSet: null, error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const productId = url.searchParams.get("productId") || "";
  const collectionIds = (url.searchParams.get("collectionIds") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const tags = (url.searchParams.get("tags") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!shop || !productId) {
    return json({ optionSet: null }, { status: 200 });
  }

  try {
    const [rawSets, tier] = await Promise.all([
      prisma.optionSet.findMany({
        where: { shop, active: true },
        include: { options: { orderBy: { sort: "asc" } } },
        orderBy: { updatedAt: "desc" },
      }),
      getCachedPlanTier(shop),
    ]);

    const limits = getLimits(tier);

    // Enforce plan entitlements on storefront delivery
    const entitledSets = rawSets
      .slice(0, Number.isFinite(limits.maxOptionSets) ? limits.maxOptionSets : undefined)
      .filter((set) => limits.allowBulkTargeting || set.targetType === "products")
      .map((set) => {
        if (
          set.targetType === "products" &&
          Number.isFinite(limits.maxTargetProducts) &&
          Array.isArray(set.targetIdsJson)
        ) {
          return {
            ...set,
            targetIdsJson: (set.targetIdsJson as string[]).slice(0, limits.maxTargetProducts),
          };
        }
        return set;
      });

    const matched = matchOptionSetForProduct(entitledSets, {
      productId,
      collectionIds,
      tags,
    });

    if (!matched) {
      return json(
        { optionSet: null },
        {
          headers: {
            "Cache-Control": "public, max-age=15",
          },
        }
      );
    }

    const hydrated = hydrateOptionSet(matched);

    // Strip any features not covered by the shop's current tier
    const sanitizedOptions = hydrated.options
      .slice(0, Number.isFinite(limits.maxOptionsPerSet) ? limits.maxOptionsPerSet : undefined)
      .map((opt) => ({
        ...opt,
        condition: limits.allowConditionalLogic ? opt.condition : { enabled: false, match: "all", rules: [] },
        choices: opt.choices.map((ch) => ({
          id: ch.id,
          label: ch.label,
          color: ch.color,
          imageUrl: limits.allowImageSwatches ? ch.imageUrl : undefined,
          price: limits.allowPriceAddons && Number(ch.price || 0) > 0 ? Number(ch.price) : undefined,
          addonVariantId:
            limits.allowPriceAddons && ch.addonVariantGid
              ? ch.addonVariantGid.replace(/^gid:\/\/shopify\/ProductVariant\//i, "")
              : undefined,
        })),
      }));

    return json(
      {
        optionSet: {
          id: hydrated.id,
          name: hydrated.name,
          styleMode: limits.allowCustomStyles ? hydrated.styleMode : "auto",
          swatchShape: hydrated.swatchShape,
          showSwatchLabels: hydrated.showSwatchLabels,
          customStyles: limits.allowCustomStyles ? hydrated.customStyles : {},
          options: sanitizedOptions,
        },
      },
      {
        headers: {
          "Cache-Control": "public, max-age=15",
        },
      }
    );
  } catch (err) {
    console.error("[Proxy] Error loading options:", err);
    return json({ optionSet: null }, { status: 500 });
  }
}
