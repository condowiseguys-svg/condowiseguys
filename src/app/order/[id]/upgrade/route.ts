import { NextResponse } from "next/server";
import { startUpgradeCheckout } from "@/lib/checkout";
import { logEvent } from "@/lib/ops/events";
import { getOrderWithToken } from "@/lib/orders";
import { upgradePriceCents } from "@/lib/site";
import { isStripeTestMode } from "@/lib/stripe";
import { UPGRADABLE_STATUSES } from "@/lib/upgrade";

/**
 * Link from the report email (Standard orders only): opens Stripe Checkout for the upgrade to
 * Expert Reviewed, priced at the difference so the Standard fee is credited.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const order = await getOrderWithToken(id, token);
  if (!order) return new NextResponse("Not found", { status: 404 });
  const donePage = new URL(`/order/${order.id}/done?token=${token}`, req.url);
  if (order.tier !== "standard") return NextResponse.redirect(`${donePage}&upgraded=1`, 303);
  const amount = upgradePriceCents(isStripeTestMode());
  if (amount === null || !UPGRADABLE_STATUSES.includes(order.status)) {
    return NextResponse.redirect(`${donePage}&upgrade_unavailable=1`, 303);
  }
  await logEvent(order.id, "buyer", "upgrade_started", { amount_cents: amount });
  return NextResponse.redirect(await startUpgradeCheckout(order, amount), 303);
}
