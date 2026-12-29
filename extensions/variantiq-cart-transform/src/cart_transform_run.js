// @ts-check

/**
 * @typedef {import("../generated/api").CartTransformRunInput} CartTransformRunInput
 * @typedef {import("../generated/api").CartTransformRunResult} CartTransformRunResult
 */

/**
 * VariantIQ Cart Transform Function (cart.transform.run)
 *
 * Groups cart lines sharing `_variantiq_group` and merges the main product line
 * (`_variantiq_role = "parent"`) with its UNLISTED add-on variant lines
 * (`_variantiq_role = "addon"`) via `linesMerge`.
 *
 * Works on ALL Shopify plans (Basic, Grow, Advanced, Plus).
 *
 * @param {CartTransformRunInput} input
 * @returns {CartTransformRunResult}
 */
export function cartTransformRun(input) {
  const lines = input?.cart?.lines || [];
  if (lines.length === 0) {
    return { operations: [] };
  }

  /** @type {Map<string, { parent: any | null, addons: any[] }>} */
  const groups = new Map();

  for (const line of lines) {
    const groupId = line?.groupId?.value;
    const role = line?.role?.value;
    if (!groupId || !role) continue;
    if (line?.merchandise?.__typename !== "ProductVariant" || !line?.merchandise?.id) {
      continue;
    }

    if (!groups.has(groupId)) {
      groups.set(groupId, { parent: null, addons: [] });
    }
    const bucket = groups.get(groupId);
    if (!bucket) continue;

    if (role === "parent") {
      bucket.parent = line;
    } else if (role === "addon") {
      bucket.addons.push(line);
    }
  }

  /** @type {any[]} */
  const operations = [];

  for (const { parent, addons } of groups.values()) {
    if (!parent || addons.length === 0) continue;

    const parentQty = Math.max(1, Number(parent.quantity) || 1);
    const cartLines = [
      {
        cartLineId: parent.id,
        quantity: parentQty,
      },
      ...addons.map((addon) => ({
        cartLineId: addon.id,
        quantity: Math.min(parentQty, Math.max(1, Number(addon.quantity) || 1)),
      })),
    ];

    operations.push({
      linesMerge: {
        parentVariantId: parent.merchandise.id,
        cartLines,
      },
    });
  }

  return { operations };
}
