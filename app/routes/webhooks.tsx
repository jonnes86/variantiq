import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { prisma } from "../db.server";

/**
 * Catch-all compliance webhook handler.
 * Handles customers/data_request, customers/redact, and shop/redact.
 */
export async function action({ request }: ActionFunctionArgs) {
  const { topic, shop } = await authenticate.webhook(request);

  console.log(`[Webhook] Received topic: ${topic} for shop: ${shop}`);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
    case "CUSTOMERS_REDACT":
      console.log(`[GDPR] ${topic} — no customer PII stored. Acknowledging.`);
      break;

    case "SHOP_REDACT":
      try {
        await prisma.optionSet.deleteMany({ where: { shop } });
        await prisma.shopAddonConfig.deleteMany({ where: { shop } });
        await prisma.session.deleteMany({ where: { shop } });
        console.log(`[GDPR] Purged all data for shop: ${shop}`);
      } catch (error) {
        console.error(`[GDPR] Error purging data for shop ${shop}:`, error);
      }
      break;

    default:
      console.log(`[Webhook] Unhandled topic: ${topic}`);
  }

  return json({ success: true });
}
