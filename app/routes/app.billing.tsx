import { json } from "@remix-run/node";
import type { LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import {
  Page,
  Card,
  BlockStack,
  Text,
  Button,
  InlineGrid,
  InlineStack,
  Badge,
  List,
  Divider,
  Banner,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { detectPlan } from "../billing.server";

// App handle from the Shopify Partner Dashboard
const APP_HANDLE = "variantiq-3";

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const planInfo = await detectPlan(session.shop, admin);

  const url = new URL(request.url);
  const error = url.searchParams.get("error");

  const shopHandle = session.shop.replace(".myshopify.com", "");
  const pricingUrl = `https://admin.shopify.com/store/${shopHandle}/charges/${APP_HANDLE}/pricing_plans`;

  return json({ planInfo, error, pricingUrl });
}

export default function BillingPage() {
  const { planInfo, error, pricingUrl } = useLoaderData<typeof loader>();
  const current = planInfo.tier;

  return (
    <Page
      title="Plans & Pricing"
      backAction={{ content: "Option Sets", url: "/app" }}
      titleMetadata={<Badge tone={planInfo.tone}>{`Current: ${planInfo.label}`}</Badge>}
    >
      <BlockStack gap="500">
        {error && (
          <Banner tone="critical" title="Billing Error">
            <Text as="p">{error}</Text>
          </Banner>
        )}

        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingMd">
              Simple, fair pricing — start with a 30-day free trial
            </Text>
            <Text as="p" tone="subdued">
              Every paid plan starts with a full 30-day free trial through Shopify Billing.
              Cancel or switch anytime with zero hidden fees.
            </Text>
          </BlockStack>
        </Card>

        <InlineGrid columns={{ xs: 1, md: 3 }} gap="400">
          {/* Free Starter */}
          <Card>
            <BlockStack gap="400">
              <BlockStack gap="100">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingLg">
                    Free
                  </Text>
                  {current === "Free" && <Badge tone="attention">Current Plan</Badge>}
                </InlineStack>
                <InlineStack blockAlign="end" gap="100">
                  <Text as="p" variant="headingXl" fontWeight="bold">
                    $0
                  </Text>
                  <Text as="p" tone="subdued">
                    / month
                  </Text>
                </InlineStack>
                <Text as="p" tone="subdued" variant="bodySm">
                  Free forever for getting started.
                </Text>
              </BlockStack>

              <Divider />

              <List>
                <List.Item>1 Option Set</List.Item>
                <List.Item>Up to 3 options per set</List.Item>
                <List.Item>Apply to up to 5 individual products</List.Item>
                <List.Item>Buttons, Color Swatches, Dropdown, Text, Checkbox</List.Item>
                <List.Item>Automatic theme style matching</List.Item>
              </List>

              <Button disabled fullWidth>
                {current === "Free" ? "Your Current Plan" : "Included"}
              </Button>
            </BlockStack>
          </Card>

          {/* Pro — $4.99/mo */}
          <Card>
            <BlockStack gap="400">
              <BlockStack gap="100">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingLg">
                    Pro
                  </Text>
                  {current === "Pro" ? (
                    <Badge tone="success">Current Plan</Badge>
                  ) : (
                    <Badge tone="info">Best Value</Badge>
                  )}
                </InlineStack>
                <InlineStack blockAlign="end" gap="100">
                  <Text as="p" variant="headingXl" fontWeight="bold">
                    $4.99
                  </Text>
                  <Text as="p" tone="subdued">
                    / month
                  </Text>
                </InlineStack>
                <Text as="p" tone="subdued" variant="bodySm">
                  Includes 30-day free trial. Cancel anytime.
                </Text>
              </BlockStack>

              <Divider />

              <List>
                <List.Item>
                  <strong>Unlimited</strong> Option Sets &amp; Options
                </List.Item>
                <List.Item>
                  <strong>Bulk targeting:</strong> All Products, Collections &amp; Tags
                </List.Item>
                <List.Item>
                  <strong>Image Swatches</strong> (textures, fabrics, patterns)
                </List.Item>
                <List.Item>
                  <strong>Conditional Logic</strong> (&ldquo;Only show when...&rdquo;)
                </List.Item>
                <List.Item>Custom style overrides</List.Item>
              </List>

              <Button
                variant={current === "Free" ? "primary" : "secondary"}
                fullWidth
                url={pricingUrl}
                target="_top"
                disabled={current === "Pro" || current === "Developer"}
              >
                {current === "Pro"
                  ? "Your Current Plan"
                  : current === "Developer"
                    ? "Unlocked (Developer)"
                    : "Start 30-Day Free Trial"}
              </Button>
            </BlockStack>
          </Card>

          {/* Growth — $9.99/mo */}
          <Card>
            <BlockStack gap="400">
              <BlockStack gap="100">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingLg">
                    Growth
                  </Text>
                  {current === "Growth" || current === "Developer" ? (
                    <Badge tone="success">Current Plan</Badge>
                  ) : (
                    <Badge tone="success">Revenue Booster</Badge>
                  )}
                </InlineStack>
                <InlineStack blockAlign="end" gap="100">
                  <Text as="p" variant="headingXl" fontWeight="bold">
                    $9.99
                  </Text>
                  <Text as="p" tone="subdued">
                    / month
                  </Text>
                </InlineStack>
                <Text as="p" tone="subdued" variant="bodySm">
                  Includes 30-day free trial. 1 paid add-on order pays for the app.
                </Text>
              </BlockStack>

              <Divider />

              <List>
                <List.Item>Everything in Pro</List.Item>
                <List.Item>
                  <strong>Unlimited Price Add-Ons (+$ upcharges)</strong>
                </List.Item>
                <List.Item>
                  <strong>Native Checkout Bundling</strong> via Shopify Cart Transform
                </List.Item>
                <List.Item>
                  Works with Shop Pay, Apple Pay &amp; Discount Codes on all plans
                </List.Item>
                <List.Item>Priority support</List.Item>
              </List>

              <Button
                variant="primary"
                tone="success"
                fullWidth
                url={pricingUrl}
                target="_top"
                disabled={current === "Growth" || current === "Developer"}
              >
                {current === "Growth"
                  ? "Your Current Plan"
                  : current === "Developer"
                    ? "Unlocked (Developer)"
                    : "Start 30-Day Free Trial"}
              </Button>
            </BlockStack>
          </Card>
        </InlineGrid>
      </BlockStack>
    </Page>
  );
}
