// ============================================================
// addon-sync.server.ts — Syncs paid option choices to clean,
// named variants on a single UNLISTED Shopify product and
// registers the VariantIQ Cart Transform function.
// ============================================================

import { prisma } from "./db.server";
import type { OptionItem } from "./lib/option-types";

const ADDON_PRODUCT_HANDLE = "variantiq-addons";
const ADDON_PRODUCT_TAG = "variantiq-addon-container";

/**
 * Formats a clean, human-readable variant option value for a paid add-on.
 * Reusing the exact same (label, price) string prevents duplicate variants.
 */
export function formatAddonVariantLabel(choiceLabel: string, price: number): string {
  const cleanLabel = (choiceLabel || "Custom Option").trim().slice(0, 80);
  const formattedPrice = price.toFixed(2);
  return `${cleanLabel} (+$${formattedPrice})`;
}

/**
 * Ensure a single UNLISTED Shopify product exists for this shop to hold
 * clean, named add-on variants, and ensure it is published to Online Store
 * (required for Shopify Cart Transform `linesMerge`).
 */
export async function ensureAddonProduct(admin: any, shop: string): Promise<string | null> {
  const existingConfig = await prisma.shopAddonConfig.findUnique({ where: { shop } });

  // 1. Verify cached product still exists in Shopify
  if (existingConfig?.addonProductGid) {
    try {
      const checkRes = await admin.graphql(
        `#graphql
        query checkAddonProduct($id: ID!) {
          product(id: $id) {
            id
            status
          }
        }`,
        { variables: { id: existingConfig.addonProductGid } }
      );
      const checkData = await checkRes.json();
      if (checkData?.data?.product?.id) {
        return checkData.data.product.id;
      }
    } catch (err) {
      console.warn("[VariantIQ Addons] Cached addon product check failed:", err);
    }
  }

  // 2. Search for an existing container product by tag
  try {
    const findRes = await admin.graphql(
      `#graphql
      query findAddonProduct($q: String!) {
        products(first: 1, query: $q) {
          nodes {
            id
            status
          }
        }
      }`,
      { variables: { q: `tag:'${ADDON_PRODUCT_TAG}'` } }
    );
    const findData = await findRes.json();
    const foundId = findData?.data?.products?.nodes?.[0]?.id;
    if (foundId) {
      await prisma.shopAddonConfig.upsert({
        where: { shop },
        create: { shop, addonProductGid: foundId },
        update: { addonProductGid: foundId },
      });
      await publishProductToOnlineStore(admin, foundId);
      return foundId;
    }
  } catch (err) {
    console.warn("[VariantIQ Addons] Search for existing addon product failed:", err);
  }

  // 3. Create a fresh UNLISTED container product (2025-10 native UNLISTED status)
  try {
    const createRes = await admin.graphql(
      `#graphql
      mutation createAddonProduct($product: ProductCreateInput!) {
        productCreate(product: $product) {
          product {
            id
            status
          }
          userErrors {
            field
            message
          }
        }
      }`,
      {
        variables: {
          product: {
            title: "VariantIQ Add-ons",
            handle: ADDON_PRODUCT_HANDLE,
            status: "UNLISTED",
            productType: "Custom Option Add-on",
            tags: [ADDON_PRODUCT_TAG],
            productOptions: [
              {
                name: "Add-on",
                values: [{ name: "Default Add-on" }],
              },
            ],
          },
        },
      }
    );

    const createData = await createRes.json();
    const userErrors = createData?.data?.productCreate?.userErrors || [];
    if (userErrors.length > 0) {
      console.error("[VariantIQ Addons] productCreate userErrors:", userErrors);
      return null;
    }

    const productId = createData?.data?.productCreate?.product?.id;
    if (!productId) return null;

    await publishProductToOnlineStore(admin, productId);

    await prisma.shopAddonConfig.upsert({
      where: { shop },
      create: { shop, addonProductGid: productId },
      update: { addonProductGid: productId },
    });

    return productId;
  } catch (err) {
    console.error("[VariantIQ Addons] Failed to create UNLISTED addon product:", err);
    return null;
  }
}

async function publishProductToOnlineStore(admin: any, productId: string): Promise<void> {
  try {
    const pubRes = await admin.graphql(`#graphql
      query getPublications {
        publications(first: 10) {
          nodes {
            id
            name
          }
        }
      }
    `);
    const pubData = await pubRes.json();
    const pubs: Array<{ id: string; name: string }> = pubData?.data?.publications?.nodes || [];
    const onlineStore = pubs.find((p) => p.name.toLowerCase().includes("online store")) || pubs[0];
    if (!onlineStore) return;

    await admin.graphql(
      `#graphql
      mutation publishAddonProduct($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) {
          userErrors {
            field
            message
          }
        }
      }`,
      {
        variables: {
          id: productId,
          input: [{ publicationId: onlineStore.id }],
        },
      }
    );
  } catch (err) {
    console.warn("[VariantIQ Addons] Failed to publish addon product:", err);
  }
}

/**
 * Ensure the VariantIQ Cart Transform function is registered on this shop.
 * Runs idempotently once per shop and gracefully no-ops if the function
 * extension hasn't been deployed yet.
 */
export async function ensureCartTransformRegistered(admin: any, shop: string): Promise<string | null> {
  const existingConfig = await prisma.shopAddonConfig.findUnique({ where: { shop } });
  if (existingConfig?.cartTransformId) {
    return existingConfig.cartTransformId;
  }

  try {
    // 1. Check if already registered on the store
    const existingRes = await admin.graphql(`#graphql
      query listCartTransforms {
        cartTransforms(first: 10) {
          nodes {
            id
            functionId
          }
        }
      }
    `);
    const existingData = await existingRes.json();
    const existingTransform = existingData?.data?.cartTransforms?.nodes?.[0];
    if (existingTransform?.id) {
      await prisma.shopAddonConfig.upsert({
        where: { shop },
        create: { shop, cartTransformId: existingTransform.id },
        update: { cartTransformId: existingTransform.id },
      });
      return existingTransform.id;
    }

    // 2. Look up our deployed cart_transform function
    const fnRes = await admin.graphql(`#graphql
      query findCartTransformFunction {
        shopifyFunctions(first: 25) {
          nodes {
            id
            title
            apiType
          }
        }
      }
    `);
    const fnData = await fnRes.json();
    const fns: Array<{ id: string; title: string; apiType: string }> =
      fnData?.data?.shopifyFunctions?.nodes || [];
    const cartFn = fns.find((f) => f.apiType === "cart_transform");
    if (!cartFn) {
      console.log("[VariantIQ Addons] No cart_transform Shopify Function deployed yet; skipping registration.");
      return null;
    }

    // 3. Register it
    const createRes = await admin.graphql(
      `#graphql
      mutation createCartTransform($functionId: String!) {
        cartTransformCreate(functionId: $functionId) {
          cartTransform {
            id
          }
          userErrors {
            field
            message
          }
        }
      }`,
      { variables: { functionId: cartFn.id } }
    );
    const createData = await createRes.json();
    const createdId = createData?.data?.cartTransformCreate?.cartTransform?.id;
    if (createdId) {
      await prisma.shopAddonConfig.upsert({
        where: { shop },
        create: { shop, cartTransformId: createdId },
        update: { cartTransformId: createdId },
      });
      return createdId;
    }
  } catch (err) {
    console.warn("[VariantIQ Addons] Cart Transform registration skipped/failed:", err);
  }

  return null;
}

/**
 * Sync all paid choices (price > 0) across an OptionSet's options to clean
 * named variants on the shop's UNLISTED add-on product.
 * Returns a new options array with `addonVariantGid` populated on paid choices.
 */
export async function syncAddonVariantsForOptions(
  admin: any,
  shop: string,
  options: OptionItem[],
  allowPriceAddons: boolean
): Promise<OptionItem[]> {
  // Strip add-on variant bindings if plan doesn't permit price add-ons
  if (!allowPriceAddons) {
    return options.map((opt) => ({
      ...opt,
      choices: opt.choices.map((ch) => ({
        ...ch,
        addonVariantGid: undefined,
      })),
    }));
  }

  // Collect all required (label, price) pairs
  const needed = new Map<string, { variantLabel: string; price: number }>();
  for (const opt of options) {
    for (const ch of opt.choices) {
      const price = Number(ch.price || 0);
      if (price > 0) {
        const displayLabel = opt.type === "text" ? opt.label : ch.label;
        const variantLabel = formatAddonVariantLabel(displayLabel, price);
        needed.set(variantLabel, { variantLabel, price });
      }
    }
  }

  if (needed.size === 0) {
    return options.map((opt) => ({
      ...opt,
      choices: opt.choices.map((ch) => ({ ...ch, addonVariantGid: undefined })),
    }));
  }

  // Ensure UNLISTED container product & Cart Transform registration
  const [productGid] = await Promise.all([
    ensureAddonProduct(admin, shop),
    ensureCartTransformRegistered(admin, shop),
  ]);

  if (!productGid) {
    return options;
  }

  // Fetch existing variants on the UNLISTED container product
  const existingMap = new Map<string, { id: string; price: string }>();
  let optionName = "Add-on";
  try {
    const varRes = await admin.graphql(
      `#graphql
      query getAddonVariants($id: ID!) {
        product(id: $id) {
          options {
            name
          }
          variants(first: 250) {
            nodes {
              id
              title
              price
            }
          }
        }
      }`,
      { variables: { id: productGid } }
    );
    const varData = await varRes.json();
    optionName = varData?.data?.product?.options?.[0]?.name || "Add-on";
    const nodes: Array<{ id: string; title: string; price: string }> =
      varData?.data?.product?.variants?.nodes || [];
    for (const v of nodes) {
      existingMap.set(v.title, { id: v.id, price: v.price });
    }
  } catch (err) {
    console.error("[VariantIQ Addons] Failed to fetch existing addon variants:", err);
  }

  // Create any missing variants in a single bulk call
  const toCreate: Array<{
    price: string;
    inventoryPolicy: "CONTINUE";
    inventoryItem: { tracked: boolean; requiresShipping: boolean };
    optionValues: Array<{ optionName: string; name: string }>;
  }> = [];

  for (const { variantLabel, price } of needed.values()) {
    if (!existingMap.has(variantLabel)) {
      toCreate.push({
        price: price.toFixed(2),
        inventoryPolicy: "CONTINUE",
        inventoryItem: { tracked: false, requiresShipping: false },
        optionValues: [{ optionName, name: variantLabel }],
      });
    }
  }

  if (toCreate.length > 0) {
    try {
      const bulkRes = await admin.graphql(
        `#graphql
        mutation createAddonVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
          productVariantsBulkCreate(productId: $productId, variants: $variants) {
            productVariants {
              id
              title
              price
            }
            userErrors {
              field
              message
            }
          }
        }`,
        { variables: { productId: productGid, variants: toCreate } }
      );
      const bulkData = await bulkRes.json();
      const created: Array<{ id: string; title: string; price: string }> =
        bulkData?.data?.productVariantsBulkCreate?.productVariants || [];
      for (const v of created) {
        existingMap.set(v.title, { id: v.id, price: v.price });
      }
      const errs = bulkData?.data?.productVariantsBulkCreate?.userErrors || [];
      if (errs.length > 0) {
        console.warn("[VariantIQ Addons] productVariantsBulkCreate userErrors:", errs);
      }
    } catch (err) {
      console.error("[VariantIQ Addons] Failed to create addon variants:", err);
    }
  }

  // Attach synced addonVariantGid onto each paid choice
  return options.map((opt) => ({
    ...opt,
    choices: opt.choices.map((ch) => {
      const price = Number(ch.price || 0);
      if (price <= 0) {
        return { ...ch, price: undefined, addonVariantGid: undefined };
      }
      const displayLabel = opt.type === "text" ? opt.label : ch.label;
      const variantLabel = formatAddonVariantLabel(displayLabel, price);
      const synced = existingMap.get(variantLabel);
      return {
        ...ch,
        price: Math.round(price * 100) / 100,
        addonVariantGid: synced?.id || ch.addonVariantGid,
      };
    }),
  }));
}
