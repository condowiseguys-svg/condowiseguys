"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { orderingEnabled } from "@/lib/config";
import { findProduct } from "@/lib/products-catalog";
import { startProductCheckout, type ProductOrder } from "@/lib/products";
import { isStripeTestMode } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";

export type BuyFormState = { error?: string };

function text(form: FormData, name: string, max = 300) {
  const v = form.get(name);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

const recent = new Map<string, number[]>();

/** Stops a script from opening thousands of checkout pages. Best effort per server, plus a database check. */
async function tooMany(email: string) {
  const h = await headers();
  const ip = h.get("x-real-ip") || h.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  const hits = (recent.get(ip) ?? []).filter((t) => t > now - 10 * 60_000);
  hits.push(now);
  recent.set(ip, hits);
  if (recent.size > 5000) recent.clear();
  if (hits.length > 10) return true;

  const db = supabaseAdmin();
  const [byEmail, unpaid] = await Promise.all([
    db
      .from("product_orders")
      .select("id", { count: "exact", head: true })
      .ilike("buyer_email", email.replace(/[%_\\]/g, "\\$&"))
      .gte("created_at", new Date(now - 60 * 60_000).toISOString()),
    db
      .from("product_orders")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending_payment")
      .gte("created_at", new Date(now - 10 * 60_000).toISOString()),
  ]);
  return (byEmail.count ?? 0) >= 5 || (unpaid.count ?? 0) >= 40;
}

export async function buyProduct(_prev: BuyFormState, form: FormData): Promise<BuyFormState> {
  if (!orderingEnabled()) return { error: "Online ordering is not switched on yet." };
  if (text(form, "cwg_trap")) return { error: "We couldn't accept this order (code T). Please contact us." };

  const product = findProduct(text(form, "product"));
  const buyerName = text(form, "buyer_name", 120);
  const buyerEmail = text(form, "buyer_email", 200);
  const licensee = text(form, "licensee", 160);

  if (!product) return { error: "Please choose what you'd like to buy." };
  if (!buyerName || !buyerEmail || !licensee) return { error: "Please fill in every field marked *." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)) return { error: "Please enter a valid email." };
  if (form.get("agree") !== "on") return { error: "Please tick the box to accept the licence terms." };
  if (await tooMany(buyerEmail)) return { error: "We're getting a lot of orders right now. Please wait a few minutes and try again." };

  const { data, error } = await supabaseAdmin()
    .from("product_orders")
    .insert({
      product_id: product.id,
      licence: product.licence,
      licensee,
      buyer_name: buyerName,
      buyer_email: buyerEmail,
      amount_cents: Math.round(product.priceCad * 100),
    })
    .select("*")
    .single();
  if (error || !data) {
    console.error("product order insert failed", error);
    const detail = isStripeTestMode() && error?.message ? `: ${error.message}` : "";
    return { error: `Something went wrong saving your order (code S${detail}). Please try again or contact us.` };
  }

  let url: string;
  try {
    url = await startProductCheckout(data as ProductOrder);
  } catch (e) {
    console.error("stripe checkout failed (guides)", e);
    const detail = isStripeTestMode() && e instanceof Error ? ` (${e.message})` : "";
    return { error: `We could not open the payment page${detail}. Please try again or contact us.` };
  }
  redirect(url);
}
