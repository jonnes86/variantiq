import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { prisma } from "../db.server";

/**
 * GDPR Mandatory Webhook: shop/redact
 * Purges ALL VariantIQ v2 records for the shop 48h after uninstall.
 */
export async function action({ request }: ActionFunctionArgs) {
  const { shop } = await authenticate.webhook(request);

  console.log(`[GDPR] shop/redact received for shop: ${shop}`);

  try {
    await prisma.optionSet.deleteMany({ where: { shop } });
    await prisma.shopAddonConfig.deleteMany({ where: { shop } });
    await prisma.session.deleteMany({ where: { shop } });
    console.log(`[GDPR] Purged all data for shop: ${shop}`);
  } catch (error) {
    console.error(`[GDPR] Error purging data for shop ${shop}:`, error);
  }

  return json({ success: true });
}
