import "server-only";
import Stripe from "stripe";

let client: Stripe | null = null;

export function stripe(): Stripe {
  if (client) return client;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Stripe is not configured (STRIPE_SECRET_KEY).");
  client = new Stripe(key);
  return client;
}

export function isStripeTestMode() {
  return (process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test_");
}

/**
 * A short, safe reason to show the buyer when Stripe refuses a request: the full message in
 * test mode, otherwise only Stripe's error code (e.g. "api_key_expired"), which names no keys
 * or customer details but tells Brian what to fix.
 */
export function stripeErrorDetail(e: unknown): string {
  if (!(e instanceof Error)) return "";
  if (isStripeTestMode()) return ` (${e.message})`;
  const err = e as { code?: string; type?: string; statusCode?: number };
  const reason = err.code ?? err.type;
  return reason ? ` (Stripe: ${reason}${err.statusCode ? `, ${err.statusCode}` : ""})` : "";
}
