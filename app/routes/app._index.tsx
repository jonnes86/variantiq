import { useState, useEffect } from "react";
import { json, redirect } from "@remix-run/node";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData, useSubmit, useNavigate, useNavigation } from "@remix-run/react";
import {
  Page,
  Card,
  BlockStack,
  InlineStack,
  InlineGrid,
  Text,
  Button,
  Badge,
  Banner,
  Modal,
  Box,
  Divider,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { prisma } from "../db.server";
import { detectPlan, getLimits } from "../billing.server";
import {
  buildPreset,
  SMART_PRESETS_META,
  type PresetKey,
} from "../lib/option-types";

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);

  const [optionSets, planInfo] = await Promise.all([
    prisma.optionSet.findMany({
      where: { shop: session.shop },
      include: {
        options: {
          select: { id: true },
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
    detectPlan(session.shop, admin),
  ]);

  const limits = getLimits(planInfo.tier);
  const url = new URL(request.url);
  const upgraded = url.searchParams.get("upgraded") === "1";

  const shopHandle = session.shop.replace(".myshopify.com", "");
  const apiKey = process.env.SHOPIFY_API_KEY || "";
  const themeEmbedUrl = apiKey
    ? `https://admin.shopify.com/store/${shopHandle}/themes/current/editor?context=apps&activateAppId=${apiKey}/variantiq-embed`
    : `https://admin.shopify.com/store/${shopHandle}/themes/current/editor?context=apps`;

  const summaries = optionSets.map((set) => {
    const targetIds = Array.isArray(set.targetIdsJson) ? set.targetIdsJson : [];
    return {
      id: set.id,
      name: set.name,
      active: set.active,
      targetType: set.targetType,
      targetCount: targetIds.length,
      optionCount: set.options.length,
      updatedAt: set.updatedAt,
    };
  });

  return json({
    optionSets: summaries,
    planInfo,
    limits: {
      maxOptionSets: Number.isFinite(limits.maxOptionSets) ? limits.maxOptionSets : null,
      allowPriceAddons: limits.allowPriceAddons,
      allowConditionalLogic: limits.allowConditionalLogic,
    },
    atOptionSetLimit:
      Number.isFinite(limits.maxOptionSets) && summaries.length >= limits.maxOptionSets,
    upgraded,
    themeEmbedUrl,
  });
}

export async function action({ request }: ActionFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("_intent") || "");

  if (intent === "createFromPreset") {
    const planInfo = await detectPlan(session.shop, admin);
    const limits = getLimits(planInfo.tier);
    const existingCount = await prisma.optionSet.count({ where: { shop: session.shop } });

    if (existingCount >= limits.maxOptionSets) {
      return json(
        { error: "Upgrade to Pro ($4.99/mo) to create unlimited Option Sets." },
        { status: 403 }
      );
    }

    const presetKey = (String(form.get("preset") || "blank") as PresetKey) || "blank";
    const preset = buildPreset(presetKey);

    // Strip prices or conditions if the preset has features above the merchant's current tier
    // (they can still see & preview them inside the editor)
    const presetOptions = preset.options.slice(
      0,
      Number.isFinite(limits.maxOptionsPerSet) ? limits.maxOptionsPerSet : undefined
    );

    // Create the OptionSet first, then create options so we can remap condition optionIds to real DB IDs
    const createdSet = await prisma.optionSet.create({
      data: {
        shop: session.shop,
        name: preset.name,
        active: true,
        targetType: "products",
        targetIdsJson: [],
        targetLabelsJson: [],
      },
    });

    const idMap = new Map<string, string>();
    for (const opt of presetOptions) {
      const createdOpt = await prisma.option.create({
        data: {
          optionSetId: createdSet.id,
          type: opt.type,
          label: opt.label,
          required: opt.required,
          placeholder: opt.placeholder || null,
          maxLength: opt.maxLength ?? null,
          multiSelect: Boolean(opt.multiSelect),
          choicesJson: opt.choices as any,
          conditionJson: opt.condition as any,
          sort: opt.sort,
        },
      });
      idMap.set(opt.id, createdOpt.id);
    }

    // Remap any preset condition optionIds to newly persisted Option IDs
    for (const opt of presetOptions) {
      if (opt.condition?.enabled && opt.condition.rules?.length > 0) {
        const realId = idMap.get(opt.id);
        if (!realId) continue;
        const remappedCondition = {
          ...opt.condition,
          rules: opt.condition.rules.map((r) => ({
            ...r,
            optionId: idMap.get(r.optionId) || r.optionId,
          })),
        };
        await prisma.option.update({
          where: { id: realId },
          data: { conditionJson: remappedCondition as any },
        });
      }
    }

    return redirect(`/app/option-sets/${createdSet.id}`);
  }

  if (intent === "toggleActive") {
    const id = String(form.get("id") || "");
    const nextActive = form.get("active") === "true";
    await prisma.optionSet.updateMany({
      where: { id, shop: session.shop },
      data: { active: nextActive },
    });
    return json({ ok: true });
  }

  if (intent === "duplicate") {
    const planInfo = await detectPlan(session.shop, admin);
    const limits = getLimits(planInfo.tier);
    const existingCount = await prisma.optionSet.count({ where: { shop: session.shop } });
    if (existingCount >= limits.maxOptionSets) {
      return json(
        { error: "Upgrade to Pro ($4.99/mo) to create unlimited Option Sets." },
        { status: 403 }
      );
    }

    const id = String(form.get("id") || "");
    const source = await prisma.optionSet.findFirst({
      where: { id, shop: session.shop },
      include: { options: { orderBy: { sort: "asc" } } },
    });
    if (!source) return json({ error: "Option Set not found" }, { status: 404 });

    const copy = await prisma.optionSet.create({
      data: {
        shop: session.shop,
        name: `${source.name} (Copy)`,
        active: false,
        targetType: source.targetType,
        targetIdsJson: source.targetIdsJson as any,
        targetLabelsJson: source.targetLabelsJson as any,
        styleMode: source.styleMode,
        swatchShape: source.swatchShape,
        showSwatchLabels: source.showSwatchLabels,
        customStylesJson: (source.customStylesJson ?? undefined) as any,
      },
    });

    const idMap = new Map<string, string>();
    for (const opt of source.options) {
      const created = await prisma.option.create({
        data: {
          optionSetId: copy.id,
          type: opt.type,
          label: opt.label,
          required: opt.required,
          placeholder: opt.placeholder,
          maxLength: opt.maxLength,
          multiSelect: opt.multiSelect,
          choicesJson: opt.choicesJson as any,
          conditionJson: (opt.conditionJson ?? undefined) as any,
          sort: opt.sort,
        },
      });
      idMap.set(opt.id, created.id);
    }

    // Remap conditional rules to duplicated option IDs
    for (const opt of source.options) {
      const cond = opt.conditionJson as any;
      if (cond?.enabled && Array.isArray(cond.rules) && cond.rules.length > 0) {
        const realId = idMap.get(opt.id);
        if (!realId) continue;
        await prisma.option.update({
          where: { id: realId },
          data: {
            conditionJson: {
              ...cond,
              rules: cond.rules.map((r: any) => ({
                ...r,
                optionId: idMap.get(r.optionId) || r.optionId,
              })),
            } as any,
          },
        });
      }
    }

    return redirect(`/app/option-sets/${copy.id}`);
  }

  if (intent === "delete") {
    const id = String(form.get("id") || "");
    await prisma.optionSet.deleteMany({ where: { id, shop: session.shop } });
    return json({ ok: true });
  }

  return json({ ok: true });
}

function formatTargetSummary(targetType: string, targetCount: number): string {
  if (targetType === "all") return "All products";
  if (targetType === "collections") {
    return targetCount === 0
      ? "No collections selected"
      : `${targetCount} ${targetCount === 1 ? "collection" : "collections"}`;
  }
  if (targetType === "tags") {
    return targetCount === 0
      ? "No tags selected"
      : `${targetCount} product ${targetCount === 1 ? "tag" : "tags"}`;
  }
  return targetCount === 0
    ? "Not applied to any products yet"
    : `${targetCount} ${targetCount === 1 ? "product" : "products"}`;
}

export default function OptionSetsHome() {
  const {
    optionSets,
    planInfo,
    atOptionSetLimit,
    upgraded,
    themeEmbedUrl,
  } = useLoaderData<typeof loader>();
  const submit = useSubmit();
  const navigate = useNavigate();
  const navigation = useNavigation();

  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [embedDismissed, setEmbedDismissed] = useState(false);

  useEffect(() => {
    setEmbedDismissed(localStorage.getItem("variantiq_embed_dismissed_v2") === "true");
  }, []);

  const dismissEmbedBanner = () => {
    localStorage.setItem("variantiq_embed_dismissed_v2", "true");
    setEmbedDismissed(true);
  };

  const handleSelectPreset = (preset: PresetKey) => {
    setPresetModalOpen(false);
    const fd = new FormData();
    fd.append("_intent", "createFromPreset");
    fd.append("preset", preset);
    submit(fd, { method: "post" });
  };

  const handleToggleActive = (id: string, currentActive: boolean) => {
    const fd = new FormData();
    fd.append("_intent", "toggleActive");
    fd.append("id", id);
    fd.append("active", String(!currentActive));
    submit(fd, { method: "post" });
  };

  const handleDuplicate = (id: string) => {
    const fd = new FormData();
    fd.append("_intent", "duplicate");
    fd.append("id", id);
    submit(fd, { method: "post" });
  };

  const handleDelete = (id: string, name: string) => {
    if (!window.confirm(`Delete "${name}"? This cannot be undone.`)) return;
    const fd = new FormData();
    fd.append("_intent", "delete");
    fd.append("id", id);
    submit(fd, { method: "post" });
  };

  const isSubmitting = navigation.state !== "idle";

  return (
    <Page
      title="Option Sets"
      titleMetadata={<Badge tone={planInfo.tone}>{planInfo.label}</Badge>}
      primaryAction={
        atOptionSetLimit
          ? {
              content: "Upgrade for More Sets",
              onAction: () => navigate("/app/billing"),
            }
          : {
              content: "New Option Set",
              onAction: () => setPresetModalOpen(true),
              loading: isSubmitting,
            }
      }
      secondaryActions={[
        {
          content: "Enable in Theme",
          onAction: () => window.open(themeEmbedUrl, "_blank", "noopener,noreferrer"),
        },
        {
          content: "Plans & Pricing",
          onAction: () => navigate("/app/billing"),
        },
      ]}
    >
      <BlockStack gap="500">
        {upgraded && (
          <Banner tone="success" title="Plan updated!">
            <Text as="p">
              Your subscription is active and all included features are unlocked.
            </Text>
          </Banner>
        )}

        {/* Step 1 Storefront Embed Banner */}
        {!embedDismissed && (
          <Banner
            tone="info"
            title="Turn on VariantIQ in your theme (1-click setup)"
            onDismiss={dismissEmbedBanner}
            action={{
              content: "Open Theme App Embeds",
              onAction: () => window.open(themeEmbedUrl, "_blank", "noopener,noreferrer"),
            }}
          >
            <Text as="p">
              Click <strong>Open Theme App Embeds</strong> — it opens your Theme Editor in a new tab with{" "}
              <strong>VariantIQ Product Options</strong> ready to activate, then just hit <strong>Save</strong>.
            </Text>
          </Banner>
        )}

        {/* Plan limit prompt for Free tier */}
        {planInfo.tier === "Free" && (
          <Banner
            tone={atOptionSetLimit ? "warning" : "info"}
            title={
              atOptionSetLimit
                ? "You've reached the Free plan limit (1 Option Set)"
                : "Try Pro or Growth free for 30 days"
            }
            action={{
              content: "See Plans (from $4.99/mo)",
              onAction: () => navigate("/app/billing"),
            }}
          >
            <Text as="p">
              Free includes 1 Option Set, up to 3 options, and up to 5 products. Upgrade to{" "}
              <strong>Pro ($4.99/mo)</strong> for unlimited sets, collections targeting,
              image swatches &amp; conditional logic — or{" "}
              <strong>Growth ($9.99/mo)</strong> to add paid +$ upsells.
            </Text>
          </Banner>
        )}

        {/* Option Sets List or Empty State */}
        {optionSets.length === 0 ? (
          <Card>
            <Box padding="800">
              <BlockStack gap="400" inlineAlign="center">
                <div
                  style={{
                    width: "64px",
                    height: "64px",
                    borderRadius: "16px",
                    background: "#f1f5f9",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <svg
                    width="32"
                    height="32"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#0f172a"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="7" cy="7" r="3" fill="#18181b" />
                    <circle cx="17" cy="7" r="3" fill="#3b82f6" stroke="#3b82f6" />
                    <rect x="4" y="14" width="7" height="5" rx="1.5" />
                    <rect x="13" y="14" width="7" height="5" rx="1.5" />
                  </svg>
                </div>
                <BlockStack gap="200" inlineAlign="center">
                  <Text as="h2" variant="headingMd" alignment="center">
                    Create your first Option Set in 30 seconds
                  </Text>
                  <div style={{ maxWidth: "460px" }}>
                    <Text as="p" tone="subdued" alignment="center">
                      Add color swatches, size buttons, custom engraving text, or paid gift-wrap
                      add-ons to your products — automatically styled to match your store.
                    </Text>
                  </div>
                </BlockStack>
                <Button variant="primary" onClick={() => setPresetModalOpen(true)}>
                  New Option Set
                </Button>
              </BlockStack>
            </Box>
          </Card>
        ) : (
          <BlockStack gap="300">
            {optionSets.map((set) => (
              <Card key={set.id}>
                <InlineStack align="space-between" blockAlign="center" gap="400" wrap>
                  <BlockStack gap="100">
                    <InlineStack gap="200" blockAlign="center">
                      <Button
                        variant="plain"
                        onClick={() => navigate(`/app/option-sets/${set.id}`)}
                      >
                        {set.name}
                      </Button>
                      <Badge tone={set.active ? "success" : undefined}>
                        {set.active ? "Active" : "Draft"}
                      </Badge>
                    </InlineStack>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {set.optionCount} {set.optionCount === 1 ? "option" : "options"} ·{" "}
                      {formatTargetSummary(set.targetType, set.targetCount)}
                    </Text>
                  </BlockStack>

                  <InlineStack gap="200" blockAlign="center">
                    <Button
                      variant="primary"
                      onClick={() => navigate(`/app/option-sets/${set.id}`)}
                    >
                      Edit
                    </Button>
                    <Button onClick={() => handleToggleActive(set.id, set.active)}>
                      {set.active ? "Pause" : "Activate"}
                    </Button>
                    {!atOptionSetLimit && (
                      <Button onClick={() => handleDuplicate(set.id)}>Duplicate</Button>
                    )}
                    <Button
                      tone="critical"
                      variant="plain"
                      onClick={() => handleDelete(set.id, set.name)}
                    >
                      Delete
                    </Button>
                  </InlineStack>
                </InlineStack>
              </Card>
            ))}
          </BlockStack>
        )}
      </BlockStack>

      {/* Smart Preset Picker Modal */}
      <Modal
        open={presetModalOpen}
        onClose={() => setPresetModalOpen(false)}
        title="Start with a preset"
      >
        <Modal.Section>
          <BlockStack gap="400">
            <Text as="p" tone="subdued">
              Pick a ready-made starting point — you can customize every option, swatch,
              and condition in the live editor.
            </Text>
            <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
              {SMART_PRESETS_META.map((preset) => (
                <Box
                  key={preset.key}
                  padding="400"
                  borderWidth="025"
                  borderColor="border"
                  borderRadius="200"
                >
                  <BlockStack gap="200">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text as="h3" variant="headingSm" fontWeight="semibold">
                        {preset.title}
                      </Text>
                      {preset.badge && <Badge tone="info">{preset.badge}</Badge>}
                    </InlineStack>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {preset.description}
                    </Text>
                    <Divider />
                    <Button
                      fullWidth
                      variant={preset.key === "swatches" ? "primary" : "secondary"}
                      onClick={() => handleSelectPreset(preset.key)}
                    >
                      Use this preset
                    </Button>
                  </BlockStack>
                </Box>
              ))}
            </InlineGrid>
          </BlockStack>
        </Modal.Section>
      </Modal>
    </Page>
  );
}
