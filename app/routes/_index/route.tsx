import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { Form, useLoaderData } from "@remix-run/react";
import { login } from "../../shopify.server";
import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function Index() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>VariantIQ — Custom Product Options</h1>
        <p className={styles.text}>
          Add swatches, size buttons, personalization fields, conditional logic, and paid
          add-ons to your Shopify store in minutes — auto-styled to match your theme.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g. my-store.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>2-Minute Setup</strong>. Start with Smart Presets and a live
            interactive preview — zero coding or complicated rule canvases.
          </li>
          <li>
            <strong>Auto-Matches Your Theme</strong>. Automatically detects and matches
            your theme&apos;s native variant buttons with a 1-click App Embed.
          </li>
          <li>
            <strong>Native Checkout Add-Ons</strong>. Charge +$ upcharges that bundle
            cleanly in Cart &amp; Checkout with Shop Pay, Apple Pay, and discount codes.
          </li>
        </ul>
      </div>
    </div>
  );
}
