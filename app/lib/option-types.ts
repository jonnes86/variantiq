// ============================================================
// option-types.ts — Shared VariantIQ v2 types, smart presets,
// conditional logic evaluator, and storefront targeting matcher.
// ============================================================

export type OptionType = "buttons" | "swatches" | "dropdown" | "text" | "checkbox";
export type TargetType = "products" | "collections" | "tags" | "all";
export type SwatchShape = "circle" | "square";
export type StyleMode = "auto" | "custom";

export interface OptionChoice {
  id: string;
  label: string;
  price?: number;            // Optional +$ upcharge (Growth tier)
  color?: string;            // Hex color for swatch, e.g. "#1f2937"
  imageUrl?: string;         // Optional image swatch URL (Pro+ tier)
  addonVariantGid?: string;  // Synced Shopify UNLISTED add-on variant GID
}

export interface ConditionRule {
  optionId: string;
  operator: "equals" | "not_equals";
  values: string[];          // Matches selected choice label(s), or "__non_empty__" for text
}

export interface OptionCondition {
  enabled: boolean;
  match: "all" | "any";
  rules: ConditionRule[];
}

export interface CustomStyles {
  buttonBg?: string;
  buttonText?: string;
  buttonBorder?: string;
  selectedBg?: string;
  selectedText?: string;
  borderRadius?: number;
}

export interface OptionItem {
  id: string;
  type: OptionType;
  label: string;
  required: boolean;
  placeholder?: string | null;
  maxLength?: number | null;
  multiSelect?: boolean;
  choices: OptionChoice[];
  condition: OptionCondition;
  sort: number;
}

export interface TargetLabel {
  id: string;
  title: string;
  image?: string | null;
}

export interface OptionSetData {
  id: string;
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
}

export type PresetKey = "swatches" | "personalization" | "addons" | "blank";

export interface SmartPreset {
  key: PresetKey;
  title: string;
  description: string;
  badge?: string;
  defaultName: string;
  options: Omit<OptionItem, "sort">[];
}

export function createClientId(prefix = "opt"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function emptyCondition(): OptionCondition {
  return { enabled: false, match: "all", rules: [] };
}

export function buildPreset(key: PresetKey): { name: string; options: OptionItem[] } {
  switch (key) {
    case "swatches":
      return {
        name: "Color & Size Options",
        options: [
          {
            id: createClientId("opt"),
            type: "swatches",
            label: "Color",
            required: true,
            choices: [
              { id: createClientId("ch"), label: "Midnight Black", color: "#18181b" },
              { id: createClientId("ch"), label: "Ocean Navy", color: "#1e3a5f" },
              { id: createClientId("ch"), label: "Forest Sage", color: "#4a6741" },
              { id: createClientId("ch"), label: "Warm Sand", color: "#d6c7b2" },
            ],
            condition: emptyCondition(),
            sort: 0,
          },
          {
            id: createClientId("opt"),
            type: "buttons",
            label: "Size",
            required: true,
            choices: [
              { id: createClientId("ch"), label: "S" },
              { id: createClientId("ch"), label: "M" },
              { id: createClientId("ch"), label: "L" },
              { id: createClientId("ch"), label: "XL" },
            ],
            condition: emptyCondition(),
            sort: 1,
          },
        ],
      };

    case "personalization": {
      const toggleId = createClientId("opt");
      return {
        name: "Custom Personalization",
        options: [
          {
            id: toggleId,
            type: "checkbox",
            label: "Personalization",
            required: false,
            multiSelect: false,
            choices: [{ id: createClientId("ch"), label: "Add custom engraving" }],
            condition: emptyCondition(),
            sort: 0,
          },
          {
            id: createClientId("opt"),
            type: "text",
            label: "Engraving Text",
            required: true,
            placeholder: "Enter up to 20 characters...",
            maxLength: 20,
            choices: [{ id: createClientId("ch"), label: "Engraving" }],
            condition: {
              enabled: true,
              match: "all",
              rules: [
                {
                  optionId: toggleId,
                  operator: "equals",
                  values: ["Add custom engraving"],
                },
              ],
            },
            sort: 1,
          },
          {
            id: createClientId("opt"),
            type: "text",
            label: "Gift Note (Optional)",
            required: false,
            placeholder: "Write a short message for the recipient...",
            maxLength: 120,
            choices: [{ id: createClientId("ch"), label: "Gift Note" }],
            condition: emptyCondition(),
            sort: 2,
          },
        ],
      };
    }

    case "addons":
      return {
        name: "Paid Add-Ons & Upsells",
        options: [
          {
            id: createClientId("opt"),
            type: "checkbox",
            label: "Optional Upgrades",
            required: false,
            multiSelect: true,
            choices: [
              { id: createClientId("ch"), label: "Premium Gift Wrap", price: 5 },
              { id: createClientId("ch"), label: "Rush 24-Hour Processing", price: 10 },
            ],
            condition: emptyCondition(),
            sort: 0,
          },
        ],
      };

    case "blank":
    default:
      return {
        name: "New Option Set",
        options: [
          {
            id: createClientId("opt"),
            type: "buttons",
            label: "Style",
            required: false,
            choices: [
              { id: createClientId("ch"), label: "Standard" },
              { id: createClientId("ch"), label: "Deluxe" },
            ],
            condition: emptyCondition(),
            sort: 0,
          },
        ],
      };
  }
}

export const SMART_PRESETS_META: Array<{
  key: PresetKey;
  title: string;
  description: string;
  badge?: string;
}> = [
  {
    key: "swatches",
    title: "Swatches & Choices",
    description: "Visual color swatches and native-style size/variant buttons.",
  },
  {
    key: "personalization",
    title: "Personalization",
    description: "Custom engraving text and gift notes with conditional reveal.",
  },
  {
    key: "addons",
    title: "Paid Add-Ons & Upsells",
    description: "Gift wrap, rush processing, or warranty checkboxes with +$ pricing.",
    badge: "Growth",
  },
  {
    key: "blank",
    title: "Start Blank",
    description: "Begin with a clean slate and add any option types you need.",
  },
];

/**
 * Evaluate whether an option should be visible given current selections.
 * Selection map: Record<optionId, string | string[]>
 */
export function isOptionVisible(
  option: Pick<OptionItem, "condition">,
  selections: Record<string, string | string[]>,
  allowConditionalLogic = true
): boolean {
  if (!allowConditionalLogic) return true;
  const cond = option.condition;
  if (!cond || !cond.enabled || !Array.isArray(cond.rules) || cond.rules.length === 0) {
    return true;
  }

  const results = cond.rules.map((rule) => {
    const raw = selections[rule.optionId];
    const selectedList = Array.isArray(raw)
      ? raw.filter(Boolean)
      : typeof raw === "string" && raw.trim() !== ""
        ? [raw.trim()]
        : [];

    const targets = (rule.values || []).filter(Boolean);
    if (targets.length === 0) return true;

    const matched = targets.some((target) => {
      if (target === "__non_empty__") {
        return selectedList.length > 0;
      }
      return selectedList.includes(target);
    });

    return rule.operator === "not_equals" ? !matched : matched;
  });

  return cond.match === "any" ? results.some(Boolean) : results.every(Boolean);
}

/**
 * Calculate total add-on price across all currently visible options.
 */
export function calculateAddonTotal(
  options: OptionItem[],
  selections: Record<string, string | string[]>,
  allowConditionalLogic = true,
  allowPriceAddons = true
): number {
  if (!allowPriceAddons) return 0;
  let total = 0;

  for (const opt of options) {
    if (!isOptionVisible(opt, selections, allowConditionalLogic)) continue;
    const raw = selections[opt.id];

    if (opt.type === "text") {
      if (typeof raw === "string" && raw.trim().length > 0) {
        const textPrice = Number(opt.choices?.[0]?.price || 0);
        if (textPrice > 0) total += textPrice;
      }
      continue;
    }

    const selected = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const label of selected) {
      const choice = opt.choices.find((c) => c.label === label);
      const price = Number(choice?.price || 0);
      if (price > 0) total += price;
    }
  }

  return Math.round(total * 100) / 100;
}

/**
 * Match the highest-priority active OptionSet for a storefront product.
 * Priority: Specific Product (1) > Collection (2) > Product Tag (3) > All Products (4)
 */
export function matchOptionSetForProduct<
  T extends {
    active: boolean;
    targetType: string;
    targetIdsJson: unknown;
    updatedAt?: Date | string;
  }
>(
  optionSets: T[],
  context: {
    productId: string;        // Numeric ID or GID
    collectionIds: string[];  // Numeric IDs or GIDs
    tags: string[];           // Product tag strings
  }
): T | null {
  const normId = (val: string) => String(val || "").replace(/^gid:\/\/shopify\/(Product|Collection)\//i, "").trim();
  const productNum = normId(context.productId);
  const collectionSet = new Set(context.collectionIds.map(normId).filter(Boolean));
  const tagSet = new Set(context.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));

  const priority: Record<string, number> = {
    products: 1,
    collections: 2,
    tags: 3,
    all: 4,
  };

  const activeSets = optionSets.filter((s) => s.active);
  const matches: Array<{ set: T; rank: number }> = [];

  for (const set of activeSets) {
    const rawIds = Array.isArray(set.targetIdsJson) ? (set.targetIdsJson as string[]) : [];
    let matched = false;

    if (set.targetType === "all") {
      matched = true;
    } else if (set.targetType === "products") {
      matched = rawIds.some((id) => normId(id) === productNum);
    } else if (set.targetType === "collections") {
      matched = rawIds.some((id) => collectionSet.has(normId(id)));
    } else if (set.targetType === "tags") {
      matched = rawIds.some((tag) => tagSet.has(String(tag || "").trim().toLowerCase()));
    }

    if (matched) {
      matches.push({ set, rank: priority[set.targetType] ?? 99 });
    }
  }

  if (matches.length === 0) return null;
  matches.sort((a, b) => a.rank - b.rank);
  return matches[0].set;
}

/**
 * Helper to hydrate a Prisma OptionSet (with Json columns) into clean typed OptionSetData.
 */
export function hydrateOptionSet(row: any): OptionSetData {
  const parseArr = (val: any) => {
    if (Array.isArray(val)) return val;
    if (typeof val === "string") {
      try {
        const parsed = JSON.parse(val);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  const parseObj = (val: any, fallback: any = {}) => {
    if (val && typeof val === "object" && !Array.isArray(val)) return val;
    if (typeof val === "string") {
      try {
        const parsed = JSON.parse(val);
        return parsed && typeof parsed === "object" ? parsed : fallback;
      } catch {
        return fallback;
      }
    }
    return fallback;
  };

  return {
    id: row.id,
    name: row.name,
    active: Boolean(row.active),
    targetType: (row.targetType || "products") as TargetType,
    targetIds: parseArr(row.targetIdsJson),
    targetLabels: parseArr(row.targetLabelsJson),
    styleMode: (row.styleMode || "auto") as StyleMode,
    swatchShape: (row.swatchShape || "circle") as SwatchShape,
    showSwatchLabels: row.showSwatchLabels !== false,
    customStyles: parseObj(row.customStylesJson, {}),
    options: (row.options || [])
      .slice()
      .sort((a: any, b: any) => (a.sort ?? 0) - (b.sort ?? 0))
      .map((opt: any) => ({
        id: opt.id,
        type: opt.type as OptionType,
        label: opt.label,
        required: Boolean(opt.required),
        placeholder: opt.placeholder ?? "",
        maxLength: opt.maxLength ?? null,
        multiSelect: Boolean(opt.multiSelect),
        choices: parseArr(opt.choicesJson),
        condition: parseObj(opt.conditionJson, emptyCondition()),
        sort: opt.sort ?? 0,
      })),
  };
}
