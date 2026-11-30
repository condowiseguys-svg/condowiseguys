import "server-only";
import type Stripe from "stripe";
import { logEvent, raiseIssue } from "@/lib/ops/events";
import { startProcessing } from "@/lib/ops/jobs";
import { notifyAdmin } from "@/lib/ops/notify";
import { sessionSettled } from "@/lib/checkout";
import { recordStripeFee, type OrderRow } from "@/lib/orders";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Statuses where a Standard order can be upgraded: paid, and not mid-delivery or closed. */
export const UPGRADABLE_STATUSES: OrderRow["status"][] = ["paid", "awaiting_documents", "processing", "in_review", "delivered"];

/** Statuses where work on the Standard report has started, so a fresh Expert draft is written. */
const REDRAFT_STATUSES = ["processing", "in_review", "delivered"];

export function isUpgradeSession(session: Stripe.Checkout.Session) {
  return session.metadata?.kind === "upgrade";
}

/**
 * Records a paid upgrade: the order becomes Expert Reviewed. If a Standard draft or report
 * already exists, processing starts again so Brian gets a fresh Expert draft for his full
 * review (it is then delivered as usual). Safe to call more than once.
 */
export async function markUpgradedFromSession(session: Stripe.Checkout.Session) {
  const orderId = session.metadata?.order_id ?? session.client_reference_id;
  if (!orderId || !isUpgradeSession(session) || !sessionSettled(session)) return false;
  const paymentIntent =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  const db = supabaseAdmin();

  const { data: current } = await db.from("orders").select("status").eq("id", orderId).maybeSingle();
  if (!current) return false;
  const redraft = REDRAFT_STATUSES.includes(current.status as string);
  const { data, error } = await db
    .from("orders")
    .update({
      tier: "expert",
      upgraded_at: new Date().toISOString(),
      upgrade_payment_intent: paymentIntent ?? null,
      upgrade_amount_cents: session.amount_total,
      ...(redraft ? { status: "processing", processing_run_id: null, processing_started_at: null } : {}),
    })
    .eq("id", orderId)
    .eq("upgrade_session_id", session.id)
    .eq("tier", "standard")
    .eq("status", current.status)
    .select("id, submission_count, property_address");
  if (error) throw error;
  const row = data?.[0];
  if (!row) return true; // Already recorded (or the order changed under us; Stripe will retry).

  await logEvent(orderId, "stripe", "upgraded", { session: session.id, amount: session.amount_total, redraft });
  if (paymentIntent) await recordStripeFee(orderId, paymentIntent);
  if (redraft) {
    try {
      await startProcessing(orderId, row.submission_count as number, `:upgrade-${session.id}`);
    } catch (err) {
      await raiseIssue({
        orderId,
        kind: "processing_failed",
        message: `Upgraded to Expert, but the new draft could not be started: ${err instanceof Error ? err.message : String(err)}. Use "Re-run processing".`.slice(0, 500),
        dedupeKey: `upgrade-start:${session.id}`,
      });
    }
  }
  await notifyAdmin({
    key: `upgraded:${session.id}`,
    orderId,
    subject: "Order upgraded to Expert Reviewed",
    lines: [
      `The buyer paid ${((session.amount_total ?? 0) / 100).toFixed(2)} ${(session.currency ?? "cad").toUpperCase()} to upgrade ${row.property_address} to Expert Reviewed.`,
      redraft
        ? "A fresh Expert draft is being written. You'll get the usual email when it's ready for your full review."
        : "The report hasn't been written yet; it will come to you as an Expert review.",
    ],
  });
  return true;
}

/** The buyer can land back on the site before Stripe's webhook arrives. If so, confirm with Stripe. */
export async function ensureUpgraded(order: OrderRow & { upgrade_session_id?: string | null }, sessionId?: string) {
  if (order.tier !== "standard" || !order.upgrade_session_id) return order;
  if (sessionId && sessionId !== order.upgrade_session_id) return order;
  const session = await stripe().checkout.sessions.retrieve(order.upgrade_session_id);
  if (session.metadata?.order_id !== order.id) return order;
  if (sessionSettled(session) && (await markUpgradedFromSession(session))) return { ...order, tier: "expert" as const };
  return order;
}
