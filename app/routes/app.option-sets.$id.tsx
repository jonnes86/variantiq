import { useState, useEffect, useCallback } from "react";
import { json, redirect } from "@remix-run/node";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData, useActionData, useSubmit, useNavigate, useNavigation } from "@remix-run/react";
import {
  Page,
  Card,
  BlockStack,
  InlineStack,
  Text,
  TextField,
  Button,
  Badge,
  Banner,
  Select,
  Checkbox,
  Divider,
  Box,
  RadioButton,
  Tag,
  Icon,
  Thumbnail,
} from "@shopify/polaris";
import { DragHandleIcon } from "@shopify/polaris-icons";
import { useAppBridge } from "@shopify/app-bridge-react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { authenticate } from "../shopify.server";
import { prisma } from "../db.server";
import { detectPlan, getLimits } from "../billing.server";
import { syncAddonVariantsForOptions } from "../addon-sync.server";
import {
  createClientId,
  emptyCondition,
  hydrateOptionSet,
  type CustomStyles,
  type OptionChoice,
  type OptionItem,
  type OptionType,
  type StyleMode,
  type SwatchShape,
  type TargetLabel,
  type TargetType,
} from "../lib/option-types";
import { OptionSetPreview } from "../components/OptionSetPreview";

const OPTION_TYPE_LABELS: Record<OptionType, string> = {
  buttons: "Buttons / Pills",
  swatches: "Color or Image Swatches",
  dropdown: "Dropdown",
  text: "Text Input",
  checkbox: "Checkbox / Add-On",
};

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const id = params.id;
  if (!id) return redirect("/app");

  const [row, planInfo] = await Promise.all([
    prisma.optionSet.findFirst({
      where: { id, shop: session.shop },
      include: { options: { orderBy: { sort: "asc" } } },
    }),
    detectPlan(session.shop, admin),
  ]);

  if (!row) {
    throw new Response("Option Set not found", { status: 404 });
  }

  const limits = getLimits(planInfo.tier);

  return json({
    optionSet: hydrateOptionSet(row),
    planInfo,
    limits: {
      maxOptionsPerSet: Number.isFinite(limits.maxOptionsPerSet) ? limits.maxOptionsPerSet : null,
      maxTargetProducts: Number.isFinite(limits.maxTargetProducts) ? limits.maxTargetProducts : null,
      allowBulkTargeting: limits.allowBulkTargeting,
      allowImageSwatches: limits.allowImageSwatches,
      allowConditionalLogic: limits.allowConditionalLogic,
      allowCustomStyles: limits.allowCustomStyles,
      allowPriceAddons: limits.allowPriceAddons,
    },
  });
}

export async function action({ request, params }: ActionFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const id = params.id;
  if (!id) return redirect("/app");

  const existing = await prisma.optionSet.findFirst({
    where: { id, shop: session.shop },
  });
  if (!existing) {
    return json({ ok: false, error: "Option Set not found." }, { status: 404 });
  }

  const form = await request.formData();
  const intent = String(form.get("_intent") || "");

  if (intent === "delete") {
    await prisma.optionSet.delete({ where: { id } });
    return redirect("/app");
  }

  if (intent === "save") {
    const planInfo = await detectPlan(session.shop, admin);
    const limits = getLimits(planInfo.tier);

    let payload: {
      name: string;
      active: boolean;
      targetType: TargetType;
      targetIds: string[];
      targetLabels: TargetLabel[];
      styleMode: StyleMode;
      swatchShape: SwatchShape;
      showSwatchLabels: boolean;
      customStyles: CustomStyles;
      options: OptionItem[];
    };

    try {
      payload = JSON.parse(String(form.get("payload") || "{}"));
    } catch {
      return json({ ok: false, error: "Invalid save payload." }, { status: 400 });
    }

    const name = String(payload.name || "").trim();
    if (!name) {
      return json({ ok: false, error: "Please enter a name for this Option Set." }, { status: 400 });
    }

    // Enforce plan entitlements cleanly on the server
    let targetType: TargetType = payload.targetType || "products";
    let targetIds: string[] = Array.isArray(payload.targetIds) ? payload.targetIds : [];
    let targetLabels: TargetLabel[] = Array.isArray(payload.targetLabels) ? payload.targetLabels : [];

    if (!limits.allowBulkTargeting && targetType !== "products") {
      targetType = "products";
      targetIds = [];
      targetLabels = [];
    }
    if (
      targetType === "products" &&
      Number.isFinite(limits.maxTargetProducts) &&
      targetIds.length > limits.maxTargetProducts
    ) {
      targetIds = targetIds.slice(0, limits.maxTargetProducts);
      targetLabels = targetLabels.slice(0, limits.maxTargetProducts);
    }

    let options: OptionItem[] = Array.isArray(payload.options) ? payload.options : [];
    if (Number.isFinite(limits.maxOptionsPerSet) && options.length > limits.maxOptionsPerSet) {
      options = options.slice(0, limits.maxOptionsPerSet);
    }

    // Sanitize image swatches on Free tier
    if (!limits.allowImageSwatches) {
      options = options.map((opt) => ({
        ...opt,
        choices: opt.choices.map((ch) => ({ ...ch, imageUrl: undefined })),
      }));
    }

    // Sync paid add-on variants on Growth/Developer tier
    const syncedOptions = await syncAddonVariantsForOptions(
      admin,
      session.shop,
      options,
      limits.allowPriceAddons
    );

    const styleMode: StyleMode =
      limits.allowCustomStyles && payload.styleMode === "custom" ? "custom" : "auto";

    // Persist OptionSet + Options cleanly, preserving client/DB IDs so inline condition optionIds stay valid!
    await prisma.$transaction(async (tx) => {
      await tx.optionSet.update({
        where: { id },
        data: {
          name,
          active: Boolean(payload.active),
          targetType,
          targetIdsJson: targetIds as any,
          targetLabelsJson: targetLabels as any,
          styleMode,
          swatchShape: payload.swatchShape === "square" ? "square" : "circle",
          showSwatchLabels: payload.showSwatchLabels !== false,
          customStylesJson: (payload.customStyles || {}) as any,
        },
      });

      await tx.option.deleteMany({ where: { optionSetId: id } });

      // Create each option while mapping old/temp IDs → final DB IDs
      const idMap = new Map<string, string>();
      const createdIds: Array<{ oldId: string; newId: string; condition: any }> = [];

      for (let i = 0; i < syncedOptions.length; i++) {
        const opt = syncedOptions[i];
        const created = await tx.option.create({
          data: {
            optionSetId: id,
            type: opt.type,
            label: (opt.label || "Untitled Option").trim(),
            required: Boolean(opt.required),
            placeholder: opt.placeholder || null,
            maxLength: opt.maxLength ? Number(opt.maxLength) : null,
            multiSelect: Boolean(opt.multiSelect),
            choicesJson: opt.choices as any,
            conditionJson: (opt.condition || emptyCondition()) as any,
            sort: i,
          },
        });
        idMap.set(opt.id, created.id);
        createdIds.push({ oldId: opt.id, newId: created.id, condition: opt.condition });
      }

      // Remap condition rule optionIds to newly created DB Option IDs
      for (const item of createdIds) {
        if (item.condition?.enabled && Array.isArray(item.condition.rules) && item.condition.rules.length > 0) {
          const remapped = {
            ...item.condition,
            rules: item.condition.rules.map((r: any) => ({
              ...r,
              optionId: idMap.get(r.optionId) || r.optionId,
            })),
          };
          await tx.option.update({
            where: { id: item.newId },
            data: { conditionJson: remapped as any },
          });
        }
      }
    });

    return json({ ok: true, savedAt: Date.now() });
  }

  return json({ ok: true });
}

// --- Sortable Inline Option Card ---
function SortableOptionCard({
  option,
  allOptions,
  isExpanded,
  onToggleExpand,
  onChange,
  onDelete,
  allowImageSwatches,
  allowConditionalLogic,
  allowPriceAddons,
  onUpgradeClick,
}: {
  option: OptionItem;
  allOptions: OptionItem[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  onChange: (updated: OptionItem) => void;
  onDelete: () => void;
  allowImageSwatches: boolean;
  allowConditionalLogic: boolean;
  allowPriceAddons: boolean;
  onUpgradeClick: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: option.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : 1,
  };

  const otherOptions = allOptions.filter((o) => o.id !== option.id);

  const updateChoice = (choiceId: string, patch: Partial<OptionChoice>) => {
    onChange({
      ...option,
      choices: option.choices.map((ch) => (ch.id === choiceId ? { ...ch, ...patch } : ch)),
    });
  };

  const addChoice = () => {
    const newChoice: OptionChoice = {
      id: createClientId("ch"),
      label: option.type === "swatches" ? "New Color" : `Choice ${option.choices.length + 1}`,
      color: option.type === "swatches" ? "#3b82f6" : undefined,
    };
    onChange({ ...option, choices: [...option.choices, newChoice] });
  };

  const removeChoice = (choiceId: string) => {
    onChange({
      ...option,
      choices: option.choices.filter((ch) => ch.id !== choiceId),
    });
  };

  const handleTypeChange = (nextType: OptionType) => {
    let nextChoices = option.choices;
    if (nextType === "text") {
      nextChoices = [
        {
          id: option.choices[0]?.id || createClientId("ch"),
          label: option.label || "Custom Text",
          price: option.choices[0]?.price,
        },
      ];
    } else if (nextChoices.length === 0) {
      nextChoices = [
        {
          id: createClientId("ch"),
          label: nextType === "swatches" ? "Black" : "Option 1",
          color: nextType === "swatches" ? "#18181b" : undefined,
        },
      ];
    } else if (nextType === "swatches") {
      nextChoices = nextChoices.map((ch, idx) => ({
        ...ch,
        color: ch.color || ["#18181b", "#1e3a5f", "#4a6741", "#b45309"][idx % 4],
      }));
    }
    onChange({ ...option, type: nextType, choices: nextChoices });
  };

  const toggleConditionEnabled = (enabled: boolean) => {
    if (enabled && (!option.condition.rules || option.condition.rules.length === 0)) {
      const firstOther = otherOptions[0];
      const defaultVal =
        firstOther?.type === "text"
          ? "__non_empty__"
          : firstOther?.choices?.[0]?.label || "";
      onChange({
        ...option,
        condition: {
          enabled: true,
          match: "all",
          rules: firstOther
            ? [{ optionId: firstOther.id, operator: "equals", values: defaultVal ? [defaultVal] : [] }]
            : [],
        },
      });
    } else {
      onChange({
        ...option,
        condition: { ...option.condition, enabled },
      });
    }
  };

  const choiceSummary =
    option.type === "text"
      ? option.placeholder || "Free-form text input"
      : option.choices.map((c) => c.label).filter(Boolean).join(", ") || "No choices yet";

  return (
    <div ref={setNodeRef} style={style}>
      <Card>
        <BlockStack gap="300">
          {/* Card Header Row */}
          <InlineStack align="space-between" blockAlign="center" gap="200">
            <InlineStack gap="200" blockAlign="center">
              <div
                {...attributes}
                {...listeners}
                style={{ cursor: "grab", touchAction: "none", display: "flex" }}
              >
                <Icon source={DragHandleIcon} tone="subdued" />
              </div>
              <div onClick={onToggleExpand} style={{ cursor: "pointer" }}>
                <BlockStack gap="050">
                  <InlineStack gap="200" blockAlign="center">
                    <Text as="h3" variant="headingSm" fontWeight="semibold">
                      {option.label || "Untitled Option"}
                    </Text>
                    <Badge>{OPTION_TYPE_LABELS[option.type]}</Badge>
                    {option.required && <Badge tone="attention">Required</Badge>}
                    {option.condition?.enabled && option.condition.rules?.length > 0 && (
                      <Badge tone="info">Conditional</Badge>
                    )}
                  </InlineStack>
                  {!isExpanded && (
                    <Text as="p" variant="bodySm" tone="subdued">
                      {choiceSummary}
                    </Text>
                  )}
                </BlockStack>
              </div>
            </InlineStack>

            <InlineStack gap="200">
              <Button size="slim" onClick={onToggleExpand}>
                {isExpanded ? "Collapse" : "Edit"}
              </Button>
              <Button size="slim" tone="critical" variant="plain" onClick={onDelete}>
                Remove
              </Button>
            </InlineStack>
          </InlineStack>

          {/* Expanded Inline Editor */}
          {isExpanded && (
            <BlockStack gap="400">
              <Divider />

              <InlineStack gap="300" wrap={false}>
                <div style={{ flex: 1 }}>
                  <TextField
                    label="Option Label"
                    value={option.label}
                    onChange={(val) => onChange({ ...option, label: val })}
                    autoComplete="off"
                    placeholder="e.g., Color, Size, Engraving"
                  />
                </div>
                <div style={{ width: "210px" }}>
                  <Select
                    label="Type"
                    options={[
                      { label: "Buttons / Pills", value: "buttons" },
                      { label: "Color or Image Swatches", value: "swatches" },
                      { label: "Dropdown", value: "dropdown" },
                      { label: "Text Input", value: "text" },
                      { label: "Checkbox / Add-On", value: "checkbox" },
                    ]}
                    value={option.type}
                    onChange={(val) => handleTypeChange(val as OptionType)}
                  />
                </div>
              </InlineStack>

              <InlineStack gap="400">
                <Checkbox
                  label="Required selection"
                  checked={option.required}
                  onChange={(checked) => onChange({ ...option, required: checked })}
                />
                {option.type === "checkbox" && (
                  <Checkbox
                    label="Allow selecting multiple checkboxes"
                    checked={Boolean(option.multiSelect)}
                    onChange={(checked) => onChange({ ...option, multiSelect: checked })}
                  />
                )}
              </InlineStack>

              {/* Text Input Settings */}
              {option.type === "text" ? (
                <BlockStack gap="300">
                  <InlineStack gap="300" wrap={false}>
                    <div style={{ flex: 1 }}>
                      <TextField
                        label="Placeholder text"
                        value={option.placeholder || ""}
                        onChange={(val) => onChange({ ...option, placeholder: val })}
                        autoComplete="off"
                        placeholder="e.g., Enter name or initials..."
                      />
                    </div>
                    <div style={{ width: "130px" }}>
                      <TextField
                        label="Max characters"
                        type="number"
                        value={option.maxLength ? String(option.maxLength) : ""}
                        onChange={(val) =>
                          onChange({ ...option, maxLength: val ? parseInt(val, 10) : null })
                        }
                        autoComplete="off"
                        placeholder="None"
                      />
                    </div>
                  </InlineStack>

                  <div style={{ maxWidth: "240px" }}>
                    <TextField
                      label={
                        allowPriceAddons
                          ? "Price add-on when filled ($)"
                          : "Price add-on ($ — Growth plan)"
                      }
                      type="number"
                      prefix="+$"
                      value={
                        option.choices?.[0]?.price !== undefined && option.choices[0].price > 0
                          ? String(option.choices[0].price)
                          : ""
                      }
                      onChange={(val) => {
                        const num = parseFloat(val);
                        const baseChoice = option.choices[0] || {
                          id: createClientId("ch"),
                          label: option.label || "Custom Text",
                        };
                        onChange({
                          ...option,
                          choices: [
                            { ...baseChoice, price: !isNaN(num) && num > 0 ? num : undefined },
                          ],
                        });
                      }}
                      autoComplete="off"
                      placeholder="0.00"
                    />
                  </div>
                </BlockStack>
              ) : (
                /* Choices List */
                <BlockStack gap="200">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text as="h4" variant="bodyMd" fontWeight="semibold">
                      Choices
                    </Text>
                    {!allowPriceAddons && (
                      <Button variant="plain" size="slim" onClick={onUpgradeClick}>
                        Unlock +$ Price Add-Ons (Growth)
                      </Button>
                    )}
                  </InlineStack>

                  {option.choices.map((ch) => (
                    <Box
                      key={ch.id}
                      padding="200"
                      background="bg-surface-secondary"
                      borderRadius="200"
                    >
                      <BlockStack gap="200">
                        <InlineStack gap="200" blockAlign="end" wrap={false}>
                          {option.type === "swatches" && (
                            <div>
                              <label
                                style={{
                                  display: "block",
                                  fontSize: "12px",
                                  marginBottom: "4px",
                                  color: "#52525b",
                                }}
                              >
                                Color
                              </label>
                              <input
                                type="color"
                                value={ch.color || "#18181b"}
                                onChange={(e) => updateChoice(ch.id, { color: e.target.value })}
                                style={{
                                  width: "36px",
                                  height: "36px",
                                  border: "1px solid #d4d4d8",
                                  borderRadius: "6px",
                                  padding: "2px",
                                  cursor: "pointer",
                                  background: "#fff",
                                }}
                              />
                            </div>
                          )}

                          <div style={{ flex: 1 }}>
                            <TextField
                              label="Label"
                              labelHidden
                              value={ch.label}
                              onChange={(val) => updateChoice(ch.id, { label: val })}
                              autoComplete="off"
                              placeholder="Choice name"
                            />
                          </div>

                          <div style={{ width: "115px" }}>
                            <TextField
                              label="+$ Price"
                              labelHidden
                              type="number"
                              prefix="+$"
                              value={ch.price && ch.price > 0 ? String(ch.price) : ""}
                              onChange={(val) => {
                                const num = parseFloat(val);
                                updateChoice(ch.id, {
                                  price: !isNaN(num) && num > 0 ? num : undefined,
                                });
                              }}
                              autoComplete="off"
                              placeholder="0.00"
                            />
                          </div>

                          <Button
                            size="slim"
                            tone="critical"
                            variant="plain"
                            onClick={() => removeChoice(ch.id)}
                            disabled={option.choices.length <= 1}
                          >
                            ✕
                          </Button>
                        </InlineStack>

                        {option.type === "swatches" && (
                          <InlineStack gap="200" blockAlign="center">
                            <div style={{ flex: 1 }}>
                              <TextField
                                label="Image swatch URL (optional)"
                                labelHidden
                                value={ch.imageUrl || ""}
                                disabled={!allowImageSwatches}
                                onChange={(val) =>
                                  updateChoice(ch.id, { imageUrl: val.trim() || undefined })
                                }
                                autoComplete="off"
                                placeholder={
                                  allowImageSwatches
                                    ? "Optional image URL for fabric/pattern swatch"
                                    : "Image swatches require Pro ($4.99/mo)"
                                }
                              />
                            </div>
                            {!allowImageSwatches && (
                              <Button variant="plain" size="slim" onClick={onUpgradeClick}>
                                Pro
                              </Button>
                            )}
                          </InlineStack>
                        )}
                      </BlockStack>
                    </Box>
                  ))}

                  <div>
                    <Button size="slim" onClick={addChoice}>
                      + Add choice
                    </Button>
                  </div>
                </BlockStack>
              )}

              {/* Inline Conditional Display */}
              {otherOptions.length > 0 && (
                <>
                  <Divider />
                  <BlockStack gap="200">
                    <InlineStack align="space-between" blockAlign="center">
                      <Checkbox
                        label="Only show this option conditionally"
                        checked={Boolean(option.condition?.enabled)}
                        onChange={toggleConditionEnabled}
                      />
                      {!allowConditionalLogic && (
                        <Badge tone="info">Pro ($4.99/mo)</Badge>
                      )}
                    </InlineStack>

                    {option.condition?.enabled && (
                      <Box padding="300" background="bg-surface-secondary" borderRadius="200">
                        <BlockStack gap="300">
                          {option.condition.rules.length > 1 && (
                            <div style={{ maxWidth: "200px" }}>
                              <Select
                                label="Match"
                                labelInline
                                options={[
                                  { label: "All rules", value: "all" },
                                  { label: "Any rule", value: "any" },
                                ]}
                                value={option.condition.match}
                                onChange={(val) =>
                                  onChange({
                                    ...option,
                                    condition: {
                                      ...option.condition,
                                      match: val as "all" | "any",
                                    },
                                  })
                                }
                              />
                            </div>
                          )}

                          {option.condition.rules.map((rule, idx) => {
                            const refOpt = otherOptions.find((o) => o.id === rule.optionId) || otherOptions[0];
                            const valueOptions =
                              refOpt?.type === "text"
                                ? [{ label: "is not empty", value: "__non_empty__" }]
                                : (refOpt?.choices || []).map((c) => ({
                                    label: c.label || "Untitled",
                                    value: c.label,
                                  }));

                            return (
                              <InlineStack key={idx} gap="200" blockAlign="end" wrap>
                                <div style={{ minWidth: "140px", flex: 1 }}>
                                  <Select
                                    label="When option"
                                    options={otherOptions.map((o) => ({
                                      label: o.label || "Untitled",
                                      value: o.id,
                                    }))}
                                    value={refOpt?.id || ""}
                                    onChange={(nextOptId) => {
                                      const nextRef = otherOptions.find((o) => o.id === nextOptId);
                                      const firstVal =
                                        nextRef?.type === "text"
                                          ? "__non_empty__"
                                          : nextRef?.choices?.[0]?.label || "";
                                      const nextRules = option.condition.rules.map((r, i) =>
                                        i === idx
                                          ? { ...r, optionId: nextOptId, values: firstVal ? [firstVal] : [] }
                                          : r
                                      );
                                      onChange({
                                        ...option,
                                        condition: { ...option.condition, rules: nextRules },
                                      });
                                    }}
                                  />
                                </div>

                                <div style={{ width: "110px" }}>
                                  <Select
                                    label="Condition"
                                    options={[
                                      { label: "is", value: "equals" },
                                      { label: "is not", value: "not_equals" },
                                    ]}
                                    value={rule.operator}
                                    onChange={(op) => {
                                      const nextRules = option.condition.rules.map((r, i) =>
                                        i === idx ? { ...r, operator: op as "equals" | "not_equals" } : r
                                      );
                                      onChange({
                                        ...option,
                                        condition: { ...option.condition, rules: nextRules },
                                      });
                                    }}
                                  />
                                </div>

                                <div style={{ minWidth: "150px", flex: 1 }}>
                                  <Select
                                    label="Value"
                                    options={
                                      valueOptions.length > 0
                                        ? valueOptions
                                        : [{ label: "(No choices)", value: "" }]
                                    }
                                    value={rule.values?.[0] || ""}
                                    onChange={(val) => {
                                      const nextRules = option.condition.rules.map((r, i) =>
                                        i === idx ? { ...r, values: val ? [val] : [] } : r
                                      );
                                      onChange({
                                        ...option,
                                        condition: { ...option.condition, rules: nextRules },
                                      });
                                    }}
                                  />
                                </div>

                                {option.condition.rules.length > 1 && (
                                  <Button
                                    size="slim"
                                    tone="critical"
                                    variant="plain"
                                    onClick={() => {
                                      const nextRules = option.condition.rules.filter((_, i) => i !== idx);
                                      onChange({
                                        ...option,
                                        condition: { ...option.condition, rules: nextRules },
                                      });
                                    }}
                                  >
                                    ✕
                                  </Button>
                                )}
                              </InlineStack>
                            );
                          })}

                          <div>
                            <Button
                              size="slim"
                              variant="plain"
                              onClick={() => {
                                const first = otherOptions[0];
                                const val =
                                  first.type === "text"
                                    ? "__non_empty__"
                                    : first.choices?.[0]?.label || "";
                                onChange({
                                  ...option,
                                  condition: {
                                    ...option.condition,
                                    rules: [
                                      ...option.condition.rules,
                                      {
                                        optionId: first.id,
                                        operator: "equals",
                                        values: val ? [val] : [],
                                      },
                                    ],
                                  },
                                });
                              }}
                            >
                              + Add another condition
                            </Button>
                          </div>
                        </BlockStack>
                      </Box>
                    )}
                  </BlockStack>
                </>
              )}
            </BlockStack>
          )}
        </BlockStack>
      </Card>
    </div>
  );
}

// --- Main Split-Screen Editor ---
export default function OptionSetEditor() {
  const { optionSet, planInfo, limits } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>() as { ok?: boolean; error?: string; savedAt?: number } | undefined;
  const submit = useSubmit();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const shopify = useAppBridge();

  const [name, setName] = useState(optionSet.name);
  const [active, setActive] = useState(optionSet.active);
  const [options, setOptions] = useState<OptionItem[]>(optionSet.options);
  const [expandedId, setExpandedId] = useState<string | null>(optionSet.options[0]?.id || null);

  const [targetType, setTargetType] = useState<TargetType>(optionSet.targetType);
  const [targetIds, setTargetIds] = useState<string[]>(optionSet.targetIds);
  const [targetLabels, setTargetLabels] = useState<TargetLabel[]>(optionSet.targetLabels);
  const [tagInput, setTagInput] = useState("");

  const [styleMode, setStyleMode] = useState<StyleMode>(optionSet.styleMode);
  const [swatchShape, setSwatchShape] = useState<SwatchShape>(optionSet.swatchShape);
  const [showSwatchLabels, setShowSwatchLabels] = useState<boolean>(optionSet.showSwatchLabels);
  const [customStyles, setCustomStyles] = useState<CustomStyles>(optionSet.customStyles || {});

  const [isDirty, setIsDirty] = useState(false);

  // Re-sync local state when loader returns fresh DB IDs after save
  useEffect(() => {
    setName(optionSet.name);
    setActive(optionSet.active);
    setOptions(optionSet.options);
    setTargetType(optionSet.targetType);
    setTargetIds(optionSet.targetIds);
    setTargetLabels(optionSet.targetLabels);
    setStyleMode(optionSet.styleMode);
    setSwatchShape(optionSet.swatchShape);
    setShowSwatchLabels(optionSet.showSwatchLabels);
    setCustomStyles(optionSet.customStyles || {});
    setIsDirty(false);
  }, [optionSet]);

  useEffect(() => {
    if (actionData?.ok && actionData?.savedAt) {
      try {
        shopify.toast?.show("Option Set saved");
      } catch {
        // Fallback if outside App Bridge iframe
      }
    }
  }, [actionData, shopify]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active: dragActive, over } = event;
    if (!over || dragActive.id === over.id) return;
    setOptions((prev) => {
      const oldIdx = prev.findIndex((o) => o.id === dragActive.id);
      const newIdx = prev.findIndex((o) => o.id === over.id);
      if (oldIdx < 0 || newIdx < 0) return prev;
      return arrayMove(prev, oldIdx, newIdx).map((o, idx) => ({ ...o, sort: idx }));
    });
    setIsDirty(true);
  };

  const atOptionLimit =
    limits.maxOptionsPerSet !== null && options.length >= limits.maxOptionsPerSet;

  const handleAddOption = () => {
    if (atOptionLimit) {
      navigate("/app/billing");
      return;
    }
    const newOpt: OptionItem = {
      id: createClientId("opt"),
      type: "buttons",
      label: `Option ${options.length + 1}`,
      required: false,
      choices: [
        { id: createClientId("ch"), label: "Choice 1" },
        { id: createClientId("ch"), label: "Choice 2" },
      ],
      condition: emptyCondition(),
      sort: options.length,
    };
    setOptions((prev) => [...prev, newOpt]);
    setExpandedId(newOpt.id);
    setIsDirty(true);
  };

  const handlePickResources = useCallback(
    async (type: "product" | "collection") => {
      try {
        const picked = await (shopify as any).resourcePicker({
          type,
          multiple: true,
          selectionIds: targetIds.map((id) => ({ id })),
        });
        if (!picked) return;

        let items = Array.isArray(picked) ? picked : [];
        if (type === "product" && limits.maxTargetProducts !== null) {
          items = items.slice(0, limits.maxTargetProducts);
        }

        setTargetIds(items.map((item: any) => item.id));
        setTargetLabels(
          items.map((item: any) => ({
            id: item.id,
            title: item.title || item.id,
            image:
              item.images?.[0]?.originalSrc ||
              item.images?.[0]?.src ||
              item.image?.originalSrc ||
              item.image?.src ||
              null,
          }))
        );
        setIsDirty(true);
      } catch (err) {
        console.error("[VariantIQ] Resource picker failed:", err);
      }
    },
    [shopify, targetIds, limits.maxTargetProducts]
  );

  const handleAddTag = () => {
    const clean = tagInput.trim();
    if (!clean) return;
    if (!targetIds.includes(clean)) {
      setTargetIds((prev) => [...prev, clean]);
      setTargetLabels((prev) => [...prev, { id: clean, title: clean }]);
      setIsDirty(true);
    }
    setTagInput("");
  };

  const handleRemoveTarget = (targetId: string) => {
    setTargetIds((prev) => prev.filter((x) => x !== targetId));
    setTargetLabels((prev) => prev.filter((x) => x.id !== targetId));
    setIsDirty(true);
  };

  const handleSave = () => {
    const fd = new FormData();
    fd.append("_intent", "save");
    fd.append(
      "payload",
      JSON.stringify({
        name,
        active,
        targetType,
        targetIds,
        targetLabels,
        styleMode,
        swatchShape,
        showSwatchLabels,
        customStyles,
        options,
      })
    );
    submit(fd, { method: "post" });
  };

  const handleDeleteSet = () => {
    if (!window.confirm(`Delete "${name}"? This cannot be undone.`)) return;
    const fd = new FormData();
    fd.append("_intent", "delete");
    submit(fd, { method: "post" });
  };

  const isSaving = navigation.state === "submitting";

  return (
    <Page
      title={name || "Edit Option Set"}
      backAction={{ content: "Option Sets", url: "/app" }}
      titleMetadata={
        <Badge tone={active ? "success" : undefined}>{active ? "Active" : "Draft"}</Badge>
      }
      primaryAction={{
        content: isSaving ? "Saving..." : "Save",
        onAction: handleSave,
        loading: isSaving,
      }}
      secondaryActions={[
        {
          content: active ? "Set to Draft" : "Set Active",
          onAction: () => {
            setActive((a) => !a);
            setIsDirty(true);
          },
        },
        {
          content: "Delete",
          destructive: true,
          onAction: handleDeleteSet,
        },
      ]}
    >
      <BlockStack gap="400">
        {actionData?.error && (
          <Banner tone="critical" title="Could not save">
            <Text as="p">{actionData.error}</Text>
          </Banner>
        )}

        {isDirty && (
          <Banner
            tone="warning"
            title="You have unsaved changes"
            action={{ content: "Save now", onAction: handleSave }}
          />
        )}

        {/* Responsive Split-Screen Layout */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.35fr) minmax(320px, 0.95fr)",
            gap: "20px",
            alignItems: "start",
          }}
        >
          {/* LEFT COLUMN: Builder */}
          <BlockStack gap="500">
            {/* 1. Name */}
            <Card>
              <TextField
                label="Option Set Name"
                helpText="Internal name only — shoppers won't see this."
                value={name}
                onChange={(val) => {
                  setName(val);
                  setIsDirty(true);
                }}
                autoComplete="off"
              />
            </Card>

            {/* 2. Options Stack */}
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center">
                <BlockStack gap="050">
                  <Text as="h2" variant="headingMd">
                    Options ({options.length}
                    {limits.maxOptionsPerSet !== null ? ` / ${limits.maxOptionsPerSet}` : ""})
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    Drag to reorder. Click any option to edit choices, swatches, prices, or visibility rules.
                  </Text>
                </BlockStack>
                <Button variant="primary" onClick={handleAddOption}>
                  {atOptionLimit ? "Upgrade for More Options" : "+ Add Option"}
                </Button>
              </InlineStack>

              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={options.map((o) => o.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <BlockStack gap="300">
                    {options.map((opt) => (
                      <SortableOptionCard
                        key={opt.id}
                        option={opt}
                        allOptions={options}
                        isExpanded={expandedId === opt.id}
                        onToggleExpand={() =>
                          setExpandedId((curr) => (curr === opt.id ? null : opt.id))
                        }
                        onChange={(updated) => {
                          setOptions((prev) =>
                            prev.map((o) => (o.id === opt.id ? updated : o))
                          );
                          setIsDirty(true);
                        }}
                        onDelete={() => {
                          setOptions((prev) => prev.filter((o) => o.id !== opt.id));
                          setIsDirty(true);
                        }}
                        allowImageSwatches={limits.allowImageSwatches}
                        allowConditionalLogic={limits.allowConditionalLogic}
                        allowPriceAddons={limits.allowPriceAddons}
                        onUpgradeClick={() => navigate("/app/billing")}
                      />
                    ))}
                  </BlockStack>
                </SortableContext>
              </DndContext>
            </BlockStack>

            {/* 3. Applies To */}
            <Card>
              <BlockStack gap="300">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingMd">
                    Applies To
                  </Text>
                  <Badge tone={planInfo.tone}>{planInfo.tier}</Badge>
                </InlineStack>

                <BlockStack gap="200">
                  <RadioButton
                    label={
                      limits.maxTargetProducts !== null
                        ? `Specific products (up to ${limits.maxTargetProducts} on Free)`
                        : "Specific products"
                    }
                    checked={targetType === "products"}
                    id="target-products"
                    name="targetType"
                    onChange={() => {
                      if (targetType !== "products") {
                        setTargetType("products");
                        setTargetIds([]);
                        setTargetLabels([]);
                        setIsDirty(true);
                      }
                    }}
                  />

                  <RadioButton
                    label={
                      limits.allowBulkTargeting
                        ? "Specific collections"
                        : "Specific collections (Pro — $4.99/mo)"
                    }
                    checked={targetType === "collections"}
                    disabled={!limits.allowBulkTargeting}
                    id="target-collections"
                    name="targetType"
                    onChange={() => {
                      if (targetType !== "collections") {
                        setTargetType("collections");
                        setTargetIds([]);
                        setTargetLabels([]);
                        setIsDirty(true);
                      }
                    }}
                  />

                  <RadioButton
                    label={
                      limits.allowBulkTargeting
                        ? "Products with specific tags"
                        : "Products with specific tags (Pro — $4.99/mo)"
                    }
                    checked={targetType === "tags"}
                    disabled={!limits.allowBulkTargeting}
                    id="target-tags"
                    name="targetType"
                    onChange={() => {
                      if (targetType !== "tags") {
                        setTargetType("tags");
                        setTargetIds([]);
                        setTargetLabels([]);
                        setIsDirty(true);
                      }
                    }}
                  />

                  <RadioButton
                    label={
                      limits.allowBulkTargeting
                        ? "All products in my store"
                        : "All products in my store (Pro — $4.99/mo)"
                    }
                    checked={targetType === "all"}
                    disabled={!limits.allowBulkTargeting}
                    id="target-all"
                    name="targetType"
                    onChange={() => {
                      setTargetType("all");
                      setTargetIds([]);
                      setTargetLabels([]);
                      setIsDirty(true);
                    }}
                  />
                </BlockStack>

                {!limits.allowBulkTargeting && (
                  <Box background="bg-surface-secondary" padding="200" borderRadius="200">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text as="p" variant="bodySm">
                        Want to target entire collections or all products at once?
                      </Text>
                      <Button size="slim" onClick={() => navigate("/app/billing")}>
                        Try Pro Free (30 days)
                      </Button>
                    </InlineStack>
                  </Box>
                )}

                <Divider />

                {/* Target Picker UI */}
                {targetType === "products" && (
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text as="p" variant="bodySm" tone="subdued">
                        {targetIds.length} product{targetIds.length === 1 ? "" : "s"} selected
                      </Text>
                      <Button onClick={() => handlePickResources("product")}>
                        {targetIds.length > 0 ? "Change products" : "Select products"}
                      </Button>
                    </InlineStack>
                    {targetLabels.length > 0 && (
                      <BlockStack gap="200">
                        {targetLabels.map((item) => (
                          <InlineStack
                            key={item.id}
                            align="space-between"
                            blockAlign="center"
                            gap="200"
                          >
                            <InlineStack gap="200" blockAlign="center">
                              {item.image && (
                                <Thumbnail source={item.image} alt={item.title} size="extraSmall" />
                              )}
                              <Text as="span" variant="bodyMd">
                                {item.title}
                              </Text>
                            </InlineStack>
                            <Button
                              size="slim"
                              variant="plain"
                              tone="critical"
                              onClick={() => handleRemoveTarget(item.id)}
                            >
                              Remove
                            </Button>
                          </InlineStack>
                        ))}
                      </BlockStack>
                    )}
                  </BlockStack>
                )}

                {targetType === "collections" && (
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text as="p" variant="bodySm" tone="subdued">
                        {targetIds.length} collection{targetIds.length === 1 ? "" : "s"} selected
                      </Text>
                      <Button onClick={() => handlePickResources("collection")}>
                        {targetIds.length > 0 ? "Change collections" : "Select collections"}
                      </Button>
                    </InlineStack>
                    {targetLabels.length > 0 && (
                      <InlineStack gap="200" wrap>
                        {targetLabels.map((item) => (
                          <Tag key={item.id} onRemove={() => handleRemoveTarget(item.id)}>
                            {item.title}
                          </Tag>
                        ))}
                      </InlineStack>
                    )}
                  </BlockStack>
                )}

                {targetType === "tags" && (
                  <BlockStack gap="300">
                    <InlineStack gap="200" blockAlign="end">
                      <div style={{ flex: 1 }}>
                        <TextField
                          label="Product tag"
                          value={tagInput}
                          onChange={setTagInput}
                          autoComplete="off"
                          placeholder="e.g., customizable, apparel"
                        />
                      </div>
                      <Button onClick={handleAddTag}>Add tag</Button>
                    </InlineStack>
                    {targetIds.length > 0 && (
                      <InlineStack gap="200" wrap>
                        {targetIds.map((t) => (
                          <Tag key={t} onRemove={() => handleRemoveTarget(t)}>
                            {t}
                          </Tag>
                        ))}
                      </InlineStack>
                    )}
                  </BlockStack>
                )}

                {targetType === "all" && (
                  <Text as="p" variant="bodySm" tone="subdued">
                    This Option Set will appear on every product page in your store (unless a product has a more specific Option Set assigned).
                  </Text>
                )}
              </BlockStack>
            </Card>

            {/* 4. Look & Feel */}
            <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">
                  Look &amp; Feel
                </Text>

                <InlineStack gap="400" wrap>
                  <div style={{ minWidth: "180px" }}>
                    <Select
                      label="Swatch shape"
                      options={[
                        { label: "Circle", value: "circle" },
                        { label: "Square", value: "square" },
                      ]}
                      value={swatchShape}
                      onChange={(val) => {
                        setSwatchShape(val as SwatchShape);
                        setIsDirty(true);
                      }}
                    />
                  </div>
                  <div style={{ paddingTop: "26px" }}>
                    <Checkbox
                      label="Show choice names under swatches"
                      checked={showSwatchLabels}
                      onChange={(checked) => {
                        setShowSwatchLabels(checked);
                        setIsDirty(true);
                      }}
                    />
                  </div>
                </InlineStack>

                <Divider />

                <InlineStack align="space-between" blockAlign="center">
                  <Checkbox
                    label="Use custom colors & border radius (instead of auto-matching my theme)"
                    checked={styleMode === "custom"}
                    disabled={!limits.allowCustomStyles}
                    onChange={(checked) => {
                      setStyleMode(checked ? "custom" : "auto");
                      setIsDirty(true);
                    }}
                  />
                  {!limits.allowCustomStyles && <Badge tone="info">Pro</Badge>}
                </InlineStack>

                {styleMode === "custom" && limits.allowCustomStyles && (
                  <Box padding="300" background="bg-surface-secondary" borderRadius="200">
                    <InlineStack gap="400" wrap>
                      <div>
                        <Text as="p" variant="bodySm">Button bg</Text>
                        <input
                          type="color"
                          value={customStyles.buttonBg || "#ffffff"}
                          onChange={(e) => {
                            setCustomStyles((s) => ({ ...s, buttonBg: e.target.value }));
                            setIsDirty(true);
                          }}
                        />
                      </div>
                      <div>
                        <Text as="p" variant="bodySm">Button text</Text>
                        <input
                          type="color"
                          value={customStyles.buttonText || "#18181b"}
                          onChange={(e) => {
                            setCustomStyles((s) => ({ ...s, buttonText: e.target.value }));
                            setIsDirty(true);
                          }}
                        />
                      </div>
                      <div>
                        <Text as="p" variant="bodySm">Border</Text>
                        <input
                          type="color"
                          value={customStyles.buttonBorder || "#d4d4d8"}
                          onChange={(e) => {
                            setCustomStyles((s) => ({ ...s, buttonBorder: e.target.value }));
                            setIsDirty(true);
                          }}
                        />
                      </div>
                      <div>
                        <Text as="p" variant="bodySm">Selected bg</Text>
                        <input
                          type="color"
                          value={customStyles.selectedBg || "#18181b"}
                          onChange={(e) => {
                            setCustomStyles((s) => ({ ...s, selectedBg: e.target.value }));
                            setIsDirty(true);
                          }}
                        />
                      </div>
                      <div>
                        <Text as="p" variant="bodySm">Selected text</Text>
                        <input
                          type="color"
                          value={customStyles.selectedText || "#ffffff"}
                          onChange={(e) => {
                            setCustomStyles((s) => ({ ...s, selectedText: e.target.value }));
                            setIsDirty(true);
                          }}
                        />
                      </div>
                      <div style={{ width: "110px" }}>
                        <TextField
                          label="Radius (px)"
                          type="number"
                          value={String(customStyles.borderRadius ?? 6)}
                          onChange={(val) => {
                            setCustomStyles((s) => ({
                              ...s,
                              borderRadius: Math.max(0, Math.min(50, parseInt(val || "0", 10))),
                            }));
                            setIsDirty(true);
                          }}
                          autoComplete="off"
                        />
                      </div>
                    </InlineStack>
                  </Box>
                )}
              </BlockStack>
            </Card>
          </BlockStack>

          {/* RIGHT COLUMN: Sticky Live Preview */}
          <div style={{ position: "sticky", top: "20px" }}>
            <OptionSetPreview
              options={options}
              styleMode={styleMode}
              swatchShape={swatchShape}
              showSwatchLabels={showSwatchLabels}
              customStyles={customStyles}
              allowConditionalLogic={limits.allowConditionalLogic}
              allowPriceAddons={limits.allowPriceAddons}
            />
          </div>
        </div>
      </BlockStack>
    </Page>
  );
}
