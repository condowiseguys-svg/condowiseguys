import "server-only";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type Stripe from "stripe";
import { gstLines, gstRate, sessionSettled } from "@/lib/checkout";
import { emailHtml, escapeHtml, sendEmailOnce } from "@/lib/ops/email";
import { adminEmail } from "@/lib/ops/notify";
import { siteUrl } from "@/lib/ops/urls";
import {
  DOWNLOAD_DAYS,
  downloadLimit,
  findProduct,
  licenceTerms,
  PRODUCT_FILE_KEYS,
  productFiles,
  type ProductFileKey,
} from "@/lib/products-catalog";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { site, sisterCompany } from "@/lib/site";

/** Private storage bucket for the files people buy (created by Step 13). Nothing in it is public. */
export const PRODUCT_BUCKET = "product-files";
/** Copies of PDFs stamped with the licence holder's name, made on first download. */
const STAMPED_PREFIX = "stamped";

export type ProductOrder = {
  id: string;
  product_id: string;
  licence: "strata" | "firm";
  licensee: string;
  buyer_name: string;
  buyer_email: string;
  amount_cents: number;
  status: "pending_payment" | "paid" | "cancelled" | "refunded" | "revoked";
  gift: boolean;
  gift_note: string | null;
  stripe_session_id: string | null;
  stripe_payment_intent: string | null;
  download_token: string;
  downloads_until: string | null;
  download_count: number;
  last_download_at: string | null;
  paid_at: string | null;
  created_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getProductOrderWithToken(id: string, token: string): Promise<ProductOrder | null> {
  if (!UUID.test(id) || !UUID.test(token)) return null;
  const { data } = await supabaseAdmin()
    .from("product_orders")
    .select("*")
    .eq("id", id)
    .eq("download_token", token)
    .maybeSingle();
  return (data as ProductOrder | null) ?? null;
}

export function downloadPageLink(order: Pick<ProductOrder, "id" | "download_token">) {
  return `${siteUrl()}/guides/order/${order.id}?token=${order.download_token}`;
}

function money(cents: number) {
  return `$${(cents / 100).toFixed(2)} CAD`;
}

function expiry() {
  return new Date(Date.now() + DOWNLOAD_DAYS * 24 * 60 * 60_000).toISOString();
}

// ------------------------------------------------------------------ checkout

/** Opens Stripe Checkout for a guide or manual order. Returns the payment URL. */
export async function startProductCheckout(order: ProductOrder) {
  const product = findProduct(order.product_id);
  if (!product) throw new Error(`Unknown product ${order.product_id}`);
  const base = siteUrl();
  const back = `${base}/guides/order/${order.id}?token=${order.download_token}`;
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    // Brian's discount codes, created in the Stripe dashboard (Products > Coupons).
    allow_promotion_codes: true,
    customer_email: order.buyer_email,
    metadata: { kind: "product", product_order_id: order.id, product_id: product.id },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "cad",
          unit_amount: order.amount_cents,
          product_data: {
            name: product.name,
            description: `Licensed to: ${order.licensee}`.slice(0, 300),
          },
        },
      },
      ...gstLines(order.amount_cents),
    ],
    success_url: `${back}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/guides/buy?item=${product.id}&cancelled=1`,
  });
  await supabaseAdmin()
    .from("product_orders")
    .update({ stripe_session_id: session.id })
    .eq("id", order.id)
    .eq("status", "pending_payment");
  return session.url!;
}

export function isProductSession(session: Stripe.Checkout.Session) {
  return session.metadata?.kind === "product";
}

/** Records a paid guide order and emails the download link. Safe to call more than once. */
export async function markProductPaidFromSession(session: Stripe.Checkout.Session) {
  const id = session.metadata?.product_order_id;
  if (!id || !isProductSession(session) || !sessionSettled(session)) return false;
  const paymentIntent =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  const discount = session.total_details?.amount_discount ?? 0;
  const { data, error } = await supabaseAdmin()
    .from("product_orders")
    .update({
      status: "paid",
      paid_at: new Date().toISOString(),
      downloads_until: expiry(),
      stripe_payment_intent: paymentIntent ?? null,
      // A discount code lowers what was actually paid; keep the amount before GST.
      ...(discount ? { amount_cents: Math.round((session.amount_total ?? 0) / (1 + gstRate())) } : {}),
    })
    .eq("id", id)
    .eq("stripe_session_id", session.id)
    .in("status", ["pending_payment", "cancelled"])
    .select("*");
  if (error) throw error;
  const order = data?.[0] as ProductOrder | undefined;
  if (!order) return true; // Already recorded.

  await sendProductEmail(order, `product-delivery:${order.id}`);
  await notifyAdminOfProduct(order, `product-paid:${session.id}`, "New guide sale", [
    `Paid ${money(session.amount_total ?? 0)}${discount ? ` after a ${money(discount)} discount code` : ""}. The download link has been emailed.`,
  ]);
  return true;
}

/** The buyer can land back on the site before Stripe's webhook arrives. If so, confirm with Stripe. */
export async function ensureProductPaid(order: ProductOrder, sessionId?: string): Promise<ProductOrder> {
  if (order.status !== "pending_payment" || !order.stripe_session_id) return order;
  if (sessionId && sessionId !== order.stripe_session_id) return order;
  const session = await stripe().checkout.sessions.retrieve(order.stripe_session_id);
  if (session.metadata?.product_order_id !== order.id) return order;
  if (sessionSettled(session) && (await markProductPaidFromSession(session))) {
    const { data } = await supabaseAdmin().from("product_orders").select("*").eq("id", order.id).single();
    return (data as ProductOrder) ?? order;
  }
  return order;
}

export async function markProductCheckoutExpired(session: Stripe.Checkout.Session) {
  const id = session.metadata?.product_order_id;
  if (!id) return;
  await supabaseAdmin()
    .from("product_orders")
    .update({ status: "cancelled" })
    .eq("id", id)
    .eq("stripe_session_id", session.id)
    .eq("status", "pending_payment");
}

/** A refund from the Stripe dashboard. A full refund switches the download link off. Returns true if it was a guide order. */
export async function markProductRefunded(charge: Stripe.Charge) {
  const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!pi) return false;
  const db = supabaseAdmin();
  const { data } = await db.from("product_orders").select("*").eq("stripe_payment_intent", pi).maybeSingle();
  const order = data as ProductOrder | null;
  if (!order) return false;
  const full = charge.amount_refunded >= charge.amount;
  if (full && order.status !== "refunded") {
    await db.from("product_orders").update({ status: "refunded", refunded_at: new Date().toISOString() }).eq("id", order.id);
  }
  await notifyAdminOfProduct(order, `product-refund:${charge.id}:${charge.amount_refunded}`, "Guide order refunded", [
    full
      ? "The payment was refunded in full, so the download link no longer works."
      : `A partial refund of ${money(charge.amount_refunded)} was made. The download link still works.`,
  ]);
  return true;
}

// ------------------------------------------------------------------ gifts

/** Brian's free copies for his depreciation report clients: recorded as a paid $0 order and emailed. */
export async function createGift(g: {
  productId: string;
  buyerName: string;
  buyerEmail: string;
  licensee: string;
  note: string | null;
}) {
  const product = findProduct(g.productId);
  if (!product) throw new Error("Choose a product.");
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin()
    .from("product_orders")
    .insert({
      product_id: product.id,
      licence: product.licence,
      licensee: g.licensee,
      buyer_name: g.buyerName,
      buyer_email: g.buyerEmail,
      amount_cents: 0,
      status: "paid",
      gift: true,
      gift_note: g.note,
      paid_at: now,
      downloads_until: expiry(),
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(`Could not save the gift: ${error?.message ?? "unknown error"}`);
  const order = data as ProductOrder;
  const result = await sendProductEmail(order, `product-gift:${order.id}`);
  return { order, result };
}

/**
 * Sends the link again (for a buyer who lost it). Gives a fresh year and a fresh download count,
 * and makes a new link so an old forwarded one stops working.
 */
export async function resendProductLink(id: string) {
  const { data, error } = await supabaseAdmin()
    .from("product_orders")
    .update({ download_token: crypto.randomUUID(), downloads_until: expiry(), download_count: 0 })
    .eq("id", id)
    .eq("status", "paid")
    .select("*");
  if (error) throw error;
  const order = data?.[0] as ProductOrder | undefined;
  if (!order) throw new Error("Only paid or gifted orders can be sent again.");
  return sendProductEmail(order, `product-resend:${order.id}:${Date.now()}`);
}

/** Switches a download link off, for example if a copy turns up where it shouldn't. */
export async function revokeProductOrder(id: string) {
  const { error } = await supabaseAdmin().from("product_orders").update({ status: "revoked" }).eq("id", id).eq("status", "paid");
  if (error) throw error;
}

// ------------------------------------------------------------------ emails

const PRODUCT_FOOTER = `General information for BC strata corporations, not legal, engineering or financial advice. ${site.name}, ${site.mailingAddress ?? site.domain}.`;

async function sendProductEmail(order: ProductOrder, key: string) {
  const product = findProduct(order.product_id);
  const name = product?.name ?? "your guides";
  const link = downloadPageLink(order);
  const first = order.buyer_name.split(/\s+/)[0] || order.buyer_name;
  const files = (product?.files ?? []).map((f) => `${productFiles[f].label} (${productFiles[f].format})`);
  const paragraphs = order.gift
    ? [
        `Hi ${escapeHtml(first)},`,
        `As a thank-you for choosing ${escapeHtml(sisterCompany.shortName)} for your depreciation report, here is a free copy of the ${escapeHtml(name)} for ${escapeHtml(order.licensee)}.`,
        ...(order.gift_note ? [escapeHtml(order.gift_note).replace(/\n/g, "<br>")] : []),
        `It includes: ${files.map(escapeHtml).join("; ")}.`,
      ]
    : [
        `Hi ${escapeHtml(first)},`,
        `Thank you for buying the ${escapeHtml(name)}. Your copy is licensed to ${escapeHtml(order.licensee)}.`,
        `It includes: ${files.map(escapeHtml).join("; ")}.`,
      ];
  paragraphs.push(
    `Your download link works for ${DOWNLOAD_DAYS} days. Save the files somewhere your council can find them. If the link stops working, reply to this email and we'll send a new one.`,
    `<span style="color:#475569;font-size:14px">${licenceTerms(order.licence).map(escapeHtml).join(" ")}</span>`,
    `Brian Hill<br>${escapeHtml(site.name)}`,
  );
  const subject = order.gift ? `A gift for your strata: the ${name}` : `Your ${name} is ready to download`;
  return sendEmailOnce({
    key,
    orderId: null,
    kind: order.gift ? "product_gift" : "product_delivery",
    to: order.buyer_email,
    subject,
    html: emailHtml(paragraphs, { href: link, label: "Download your files" }, PRODUCT_FOOTER),
    text: `${paragraphs.map((p) => p.replace(/<br>/g, "\n").replace(/<[^>]+>/g, "")).join("\n\n")}\n\nDownload: ${link}\n`,
  });
}

/** Tells Brian about a guide sale or refund. Never throws. */
async function notifyAdminOfProduct(order: ProductOrder, key: string, subject: string, lines: string[]) {
  try {
    const product = findProduct(order.product_id);
    const about = `${product?.name ?? order.product_id} · licensed to ${order.licensee} · ${order.buyer_name} (${order.buyer_email})`;
    const link = `${siteUrl()}/admin/products`;
    await sendEmailOnce({
      key: `admin:${key}`,
      orderId: null,
      kind: "admin_notice",
      to: adminEmail(),
      subject: `${subject}: ${product?.name ?? order.product_id}`,
      html: emailHtml([escapeHtml(about), ...lines.map(escapeHtml)], { href: link, label: "Open guide orders" }),
      text: `${about}\n${lines.join("\n")}\n${link}\n`,
    });
  } catch (err) {
    console.error("guide order notification failed", key, err);
  }
}

// ------------------------------------------------------------------ files

/** Which product files are uploaded, with size and date, for the admin page. */
export async function productFileStatus() {
  const storage = supabaseAdmin().storage.from(PRODUCT_BUCKET);
  return Promise.all(
    PRODUCT_FILE_KEYS.map(async (key) => {
      const { data } = await storage.info(key);
      return {
        key,
        ...productFiles[key],
        uploaded: Boolean(data),
        size: data?.size ?? null,
        updatedAt: (data?.lastModified ?? data?.createdAt ?? null) as string | null,
      };
    }),
  );
}

/** A one-time address Brian's browser uploads a new edition of a product file to. */
export async function productUploadTicket(key: ProductFileKey) {
  const { data, error } = await supabaseAdmin().storage.from(PRODUCT_BUCKET).createSignedUploadUrl(key, { upsert: true });
  if (error || !data) throw new Error(`Could not start the upload: ${error?.message ?? "unknown error"}. Has Step 13 been run?`);
  return { signedUrl: data.signedUrl, contentType: productFiles[key].contentType };
}

/** Plain letters only: the standard PDF font can't draw every character a buyer might type. */
function pdfSafe(s: string) {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
}

/** Adds "Licensed to ..." at the top of every page. */
export async function stampPdf(bytes: Uint8Array, order: Pick<ProductOrder, "id" | "licensee" | "licence">) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const who = pdfSafe(order.licensee) || "the purchaser";
  const line = `Licensed to ${who}${order.licence === "firm" ? " (property management firm licence)" : ""} - Condo Wise Guys order ${order.id.slice(0, 8).toUpperCase()} - Not for resale or public posting`;
  const size = 6.5;
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    let text = line;
    while (text.length > 20 && font.widthOfTextAtSize(text, size) > width - 40) text = text.slice(0, -1);
    const w = font.widthOfTextAtSize(text, size);
    page.drawText(text, { x: (width - w) / 2, y: height - 14, size, font, color: rgb(0.45, 0.5, 0.58) });
  }
  pdf.setSubject(`Licensed to ${who}`);
  return pdf.save();
}

/**
 * Counts a download and returns a short-lived private address for the file, or an error for
 * the buyer. PDFs are stamped with the licence holder's name the first time they're downloaded.
 */
export async function productDownloadUrl(
  order: ProductOrder,
  key: ProductFileKey,
): Promise<{ url: string } | { error: "notfound" | "inactive" | "missing" | "limit" }> {
  const product = findProduct(order.product_id);
  if (!product?.files.includes(key)) return { error: "notfound" };
  if (order.status !== "paid") return { error: "inactive" };

  const db = supabaseAdmin();
  const storage = db.storage.from(PRODUCT_BUCKET);
  const { data: original } = await storage.info(key);
  if (!original) {
    console.error("product file missing in storage", key);
    return { error: "missing" };
  }

  const { data: allowed, error } = await db.rpc("use_product_download", {
    p_id: order.id,
    p_token: order.download_token,
    p_limit: downloadLimit(order.licence),
  });
  if (error) throw error;
  if (!allowed) return { error: "limit" };

  const file = productFiles[key];
  let path: string = key;
  if (file.contentType === "application/pdf") {
    const edition = String(original.etag ?? original.lastModified ?? original.version ?? "1").replace(/[^a-z0-9]/gi, "").slice(0, 24);
    const stampedPath = `${STAMPED_PREFIX}/${order.id}/${key}-${edition}.pdf`;
    const { data: existing } = await storage.info(stampedPath);
    if (existing) {
      path = stampedPath;
    } else {
      try {
        const { data: blob, error: dlError } = await storage.download(key);
        if (dlError || !blob) throw dlError ?? new Error("download failed");
        const stamped = await stampPdf(new Uint8Array(await blob.arrayBuffer()), order);
        const { error: upError } = await storage.upload(stampedPath, stamped, { contentType: "application/pdf", upsert: true });
        if (upError) throw upError;
        path = stampedPath;
      } catch (err) {
        // Better an unstamped copy than no copy for a paying buyer.
        console.error("could not stamp product PDF; sending the original", key, err);
      }
    }
  }

  const { data: signed, error: signError } = await storage.createSignedUrl(path, 120, { download: file.fileName });
  if (signError || !signed) throw signError ?? new Error("Could not sign the download");
  return { url: signed.signedUrl };
}
