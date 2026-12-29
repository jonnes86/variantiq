import { describe, it, expect } from "vitest";
import { cartTransformRun } from "../src/cart_transform_run";

describe("VariantIQ Cart Transform (linesMerge)", () => {
  it("returns no operations for regular cart lines", () => {
    const result = cartTransformRun({
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 1,
            groupId: null,
            role: null,
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/100",
            },
          },
        ],
      },
    });

    expect(result).toEqual({ operations: [] });
  });

  it("merges parent product with paid add-on variants sharing _variantiq_group", () => {
    const result = cartTransformRun({
      cart: {
        lines: [
          {
            id: "gid://shopify/CartLine/1",
            quantity: 2,
            groupId: { value: "viq_1" },
            role: { value: "parent" },
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/100",
            },
          },
          {
            id: "gid://shopify/CartLine/2",
            quantity: 2,
            groupId: { value: "viq_1" },
            role: { value: "addon" },
            merchandise: {
              __typename: "ProductVariant",
              id: "gid://shopify/ProductVariant/200",
            },
          },
        ],
      },
    });

    expect(result).toEqual({
      operations: [
        {
          linesMerge: {
            parentVariantId: "gid://shopify/ProductVariant/100",
            cartLines: [
              { cartLineId: "gid://shopify/CartLine/1", quantity: 2 },
              { cartLineId: "gid://shopify/CartLine/2", quantity: 2 },
            ],
          },
        },
      ],
    });
  });
});
