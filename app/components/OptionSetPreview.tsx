import { useState, useEffect } from "react";
import { Card, BlockStack, InlineStack, Text, Badge, Divider, Box } from "@shopify/polaris";
import {
  calculateAddonTotal,
  isOptionVisible,
  type CustomStyles,
  type OptionItem,
  type StyleMode,
  type SwatchShape,
} from "../lib/option-types";

interface OptionSetPreviewProps {
  options: OptionItem[];
  styleMode: StyleMode;
  swatchShape: SwatchShape;
  showSwatchLabels: boolean;
  customStyles: CustomStyles;
  allowConditionalLogic: boolean;
  allowPriceAddons: boolean;
}

const SAMPLE_BASE_PRICE = 29.0;

export function OptionSetPreview({
  options,
  styleMode,
  swatchShape,
  showSwatchLabels,
  customStyles,
  allowConditionalLogic,
  allowPriceAddons,
}: OptionSetPreviewProps) {
  const [selections, setSelections] = useState<Record<string, string | string[]>>({});

  // Only auto-select non-required preview defaults; required options stay unselected
  // so merchants can test how Add to Cart stays gated until required choices are picked.
  useEffect(() => {
    setSelections((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const opt of options) {
        if (
          !opt.required &&
          (opt.type === "buttons" || opt.type === "swatches" || opt.type === "dropdown") &&
          !next[opt.id] &&
          opt.choices.length > 0
        ) {
          next[opt.id] = opt.choices[0].label;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [options]);

  const missingRequired = options.filter((opt) => {
    if (!opt.required || !isOptionVisible(opt, selections, true)) return false;
    const raw = selections[opt.id];
    return Array.isArray(raw)
      ? raw.length === 0
      : typeof raw !== "string" || raw.trim().length === 0;
  });

  const isCustom = styleMode === "custom";
  const btnBg = isCustom && customStyles.buttonBg ? customStyles.buttonBg : "#ffffff";
  const btnText = isCustom && customStyles.buttonText ? customStyles.buttonText : "#18181b";
  const btnBorder = isCustom && customStyles.buttonBorder ? customStyles.buttonBorder : "#d4d4d8";
  const selBg = isCustom && customStyles.selectedBg ? customStyles.selectedBg : "#18181b";
  const selText = isCustom && customStyles.selectedText ? customStyles.selectedText : "#ffffff";
  const radius = isCustom && customStyles.borderRadius !== undefined ? customStyles.borderRadius : 6;

  // In the interactive preview we always evaluate conditions & prices so merchants
  // can test how their setup behaves (with a clear badge if a feature requires upgrade)
  const addonTotal = calculateAddonTotal(options, selections, true, true);
  const displayTotal = SAMPLE_BASE_PRICE + addonTotal;

  const hasAnyConditional = options.some(
    (o) => o.condition?.enabled && o.condition.rules?.length > 0
  );
  const hasAnyPrices = options.some((o) =>
    o.choices.some((c) => Number(c.price || 0) > 0)
  );

  const toggleCheckbox = (optionId: string, label: string, multiSelect: boolean) => {
    setSelections((prev) => {
      const current = Array.isArray(prev[optionId])
        ? (prev[optionId] as string[])
        : prev[optionId]
          ? [String(prev[optionId])]
          : [];
      if (multiSelect) {
        const exists = current.includes(label);
        return {
          ...prev,
          [optionId]: exists ? current.filter((x) => x !== label) : [...current, label],
        };
      }
      return {
        ...prev,
        [optionId]: current.includes(label) ? [] : [label],
      };
    });
  };

  return (
    <Card>
      <BlockStack gap="400">
        <InlineStack align="space-between" blockAlign="center">
          <BlockStack gap="050">
            <Text as="h2" variant="headingMd">
              Live Preview
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              Click options below to test swatches, logic &amp; pricing.
            </Text>
          </BlockStack>
          <Badge tone="info">Interactive</Badge>
        </InlineStack>

        {(!allowConditionalLogic && hasAnyConditional) && (
          <Box background="bg-surface-warning" padding="200" borderRadius="200">
            <Text as="p" variant="bodySm">
              Previewing conditional logic — upgrade to <strong>Pro ($4.99/mo)</strong> to enable on your storefront.
            </Text>
          </Box>
        )}

        {(!allowPriceAddons && hasAnyPrices) && (
          <Box background="bg-surface-warning" padding="200" borderRadius="200">
            <Text as="p" variant="bodySm">
              Previewing +$ price add-ons — upgrade to <strong>Growth ($9.99/mo)</strong> to charge add-ons at checkout.
            </Text>
          </Box>
        )}

        <Divider />

        {/* Mock Storefront Product Card */}
        <div
          style={{
            border: "1px solid #e4e4e7",
            borderRadius: "10px",
            padding: "18px",
            background: "#fafafa",
          }}
        >
          {/* Product Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "14px" }}>
            <div style={{ fontSize: "16px", fontWeight: 600, color: "#18181b" }}>
              Sample Product
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span style={{ fontSize: "16px", fontWeight: 700, color: "#18181b" }}>
                ${displayTotal.toFixed(2)}
              </span>
              {addonTotal > 0 && (
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    background: "#dcfce7",
                    color: "#166534",
                    padding: "2px 6px",
                    borderRadius: "999px",
                  }}
                >
                  +${addonTotal.toFixed(2)}
                </span>
              )}
            </div>
          </div>

          {/* Options */}
          {options.length === 0 ? (
            <div style={{ padding: "24px 12px", textAlign: "center", color: "#71717a", fontSize: "13px" }}>
              Add an option on the left to preview it here.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              {options.map((opt) => {
                const visible = isOptionVisible(opt, selections, true);
                if (!visible) return null;

                const currentVal = selections[opt.id];
                const selectedStr = typeof currentVal === "string" ? currentVal : "";
                const selectedArr = Array.isArray(currentVal)
                  ? currentVal
                  : selectedStr
                    ? [selectedStr]
                    : [];

                return (
                  <div key={opt.id} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "#27272a" }}>
                      {opt.label || "Untitled Option"}
                      {opt.required && <span style={{ color: "#dc2626", marginLeft: "3px" }}>*</span>}
                      {opt.type === "swatches" && selectedStr && (
                        <span style={{ fontWeight: 400, color: "#71717a", marginLeft: "6px" }}>
                          — {selectedStr}
                        </span>
                      )}
                    </div>

                    {/* BUTTONS / PILLS */}
                    {opt.type === "buttons" && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                        {opt.choices.map((ch) => {
                          const isSelected = selectedStr === ch.label;
                          const price = Number(ch.price || 0);
                          return (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => setSelections((p) => ({ ...p, [opt.id]: ch.label }))}
                              style={{
                                padding: "8px 14px",
                                borderRadius: `${radius}px`,
                                border: `1px solid ${isSelected ? selBg : btnBorder}`,
                                background: isSelected ? selBg : btnBg,
                                color: isSelected ? selText : btnText,
                                fontSize: "13px",
                                fontWeight: isSelected ? 600 : 400,
                                cursor: "pointer",
                                transition: "all 0.15s ease",
                              }}
                            >
                              {ch.label || "Option"}
                              {price > 0 ? ` (+$${price.toFixed(2)})` : ""}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* COLOR / IMAGE SWATCHES */}
                    {opt.type === "swatches" && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
                        {opt.choices.map((ch) => {
                          const isSelected = selectedStr === ch.label;
                          const price = Number(ch.price || 0);
                          const shapeRadius = swatchShape === "circle" ? "999px" : "6px";
                          return (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => setSelections((p) => ({ ...p, [opt.id]: ch.label }))}
                              title={ch.label}
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "center",
                                gap: "4px",
                                background: "transparent",
                                border: "none",
                                padding: 0,
                                cursor: "pointer",
                                maxWidth: "68px",
                              }}
                            >
                              <span
                                style={{
                                  width: "34px",
                                  height: "34px",
                                  borderRadius: shapeRadius,
                                  backgroundColor: ch.color || "#3f3f46",
                                  backgroundImage: ch.imageUrl ? `url(${ch.imageUrl})` : undefined,
                                  backgroundSize: "cover",
                                  backgroundPosition: "center",
                                  border: isSelected ? `2px solid ${selBg}` : "1px solid #d4d4d8",
                                  boxShadow: isSelected ? "0 0 0 2px #fff inset" : "none",
                                  display: "block",
                                }}
                              />
                              {showSwatchLabels && (
                                <span
                                  style={{
                                    fontSize: "11px",
                                    color: isSelected ? "#18181b" : "#52525b",
                                    fontWeight: isSelected ? 600 : 400,
                                    textAlign: "center",
                                    lineHeight: 1.2,
                                    wordBreak: "break-word",
                                  }}
                                >
                                  {ch.label}
                                  {price > 0 ? ` +$${price}` : ""}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* DROPDOWN */}
                    {opt.type === "dropdown" && (
                      <select
                        value={selectedStr}
                        onChange={(e) => setSelections((p) => ({ ...p, [opt.id]: e.target.value }))}
                        style={{
                          width: "100%",
                          padding: "9px 10px",
                          borderRadius: `${radius}px`,
                          border: `1px solid ${btnBorder}`,
                          background: "#ffffff",
                          color: "#18181b",
                          fontSize: "13px",
                        }}
                      >
                        <option value="">Select {opt.label || "option"}...</option>
                        {opt.choices.map((ch) => {
                          const price = Number(ch.price || 0);
                          return (
                            <option key={ch.id} value={ch.label}>
                              {ch.label}
                              {price > 0 ? ` (+$${price.toFixed(2)})` : ""}
                            </option>
                          );
                        })}
                      </select>
                    )}

                    {/* TEXT INPUT */}
                    {opt.type === "text" && (
                      <div>
                        <input
                          type="text"
                          value={selectedStr}
                          maxLength={opt.maxLength || undefined}
                          placeholder={opt.placeholder || "Enter text..."}
                          onChange={(e) => setSelections((p) => ({ ...p, [opt.id]: e.target.value }))}
                          style={{
                            width: "100%",
                            padding: "9px 10px",
                            borderRadius: `${radius}px`,
                            border: `1px solid ${btnBorder}`,
                            background: "#ffffff",
                            color: "#18181b",
                            fontSize: "13px",
                            boxSizing: "border-box",
                          }}
                        />
                        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "4px", fontSize: "11px", color: "#71717a" }}>
                          <span>
                            {Number(opt.choices?.[0]?.price || 0) > 0
                              ? `+$${Number(opt.choices[0].price).toFixed(2)} when filled`
                              : ""}
                          </span>
                          {opt.maxLength ? (
                            <span>
                              {selectedStr.length}/{opt.maxLength}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    )}

                    {/* CHECKBOX / ADD-ONS */}
                    {opt.type === "checkbox" && (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {opt.choices.map((ch) => {
                          const checked = selectedArr.includes(ch.label);
                          const price = Number(ch.price || 0);
                          return (
                            <label
                              key={ch.id}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "8px",
                                padding: "8px 10px",
                                borderRadius: `${radius}px`,
                                border: `1px solid ${checked ? selBg : "#e4e4e7"}`,
                                background: checked ? "#f4f4f5" : "#ffffff",
                                cursor: "pointer",
                                fontSize: "13px",
                              }}
                            >
                              <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleCheckbox(opt.id, ch.label, Boolean(opt.multiSelect))}
                                />
                                <span>{ch.label || "Add-on"}</span>
                              </span>
                              {price > 0 && (
                                <span style={{ fontWeight: 600, color: "#166534", fontSize: "12px" }}>
                                  +${price.toFixed(2)}
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Mock Add to Cart Button */}
          {missingRequired.length > 0 && (
            <div style={{ marginTop: "14px", fontSize: "12px", color: "#b45309", fontWeight: 500 }}>
              Required before adding to cart: {missingRequired.map((o) => o.label || "Untitled").join(", ")}
            </div>
          )}
          <button
            type="button"
            disabled
            style={{
              width: "100%",
              marginTop: missingRequired.length > 0 ? "8px" : "18px",
              padding: "11px 16px",
              borderRadius: `${radius}px`,
              border: "none",
              background: "#18181b",
              color: "#ffffff",
              fontSize: "14px",
              fontWeight: 600,
              opacity: missingRequired.length > 0 ? 0.5 : 0.92,
              cursor: missingRequired.length > 0 ? "not-allowed" : "default",
            }}
          >
            {missingRequired.length > 0
              ? `Select required options to add — $${displayTotal.toFixed(2)}`
              : `Add to cart — $${displayTotal.toFixed(2)}`}
          </button>
        </div>

        <Text as="p" variant="bodySm" tone="subdued">
          {styleMode === "auto"
            ? "Auto-match is ON: on your live store, buttons automatically adopt your theme's native variant styles."
            : "Custom styling is ON: your custom colors and border radius will be applied on your storefront."}
        </Text>
      </BlockStack>
    </Card>
  );
}
