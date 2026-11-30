"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin } from "@/lib/admin-auth";
import { PRODUCT_FILE_KEYS, type ProductFileKey } from "@/lib/products-catalog";
import { createGift, productUploadTicket, resendProductLink, revokeProductOrder } from "@/lib/products";

function done(msg: string): never {
  revalidatePath("/admin/products");
  redirect(`/admin/products?msg=${encodeURIComponent(msg)}`);
}

function text(form: FormData, name: string, max = 300) {
  const v = form.get(name);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export async function sendGift(form: FormData) {
  let msg: string;
  try {
    await assertAdmin();
    const buyerName = text(form, "buyer_name", 120);
    const buyerEmail = text(form, "buyer_email", 200);
    const licensee = text(form, "licensee", 160);
    if (!buyerName || !buyerEmail || !licensee) throw new Error("Fill in the name, email and strata corporation.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)) throw new Error("That email address doesn't look right.");
    const { result } = await createGift({
      productId: text(form, "product", 40),
      buyerName,
      buyerEmail,
      licensee,
      note: text(form, "note", 2000) || null,
    });
    msg =
      result === "not_configured"
        ? "Error: the gift was saved but email isn't set up (RESEND_API_KEY), so nothing was sent. Use Send again once it is."
        : `Gift sent to ${buyerEmail} for ${licensee}.`;
  } catch (err) {
    msg = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
  done(msg);
}

export async function resendLink(form: FormData) {
  let msg = "Sent a new download link. The old link no longer works.";
  try {
    await assertAdmin();
    await resendProductLink(text(form, "id", 40));
  } catch (err) {
    msg = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
  done(msg);
}

export async function revokeLink(form: FormData) {
  let msg = "Download link switched off.";
  try {
    await assertAdmin();
    await revokeProductOrder(text(form, "id", 40));
  } catch (err) {
    msg = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
  done(msg);
}

/** A one-time upload address for a new edition of a product file. Called from the browser. */
export async function startProductUpload(key: string): Promise<{ signedUrl: string; contentType: string } | { error: string }> {
  try {
    await assertAdmin();
    if (!PRODUCT_FILE_KEYS.includes(key as ProductFileKey)) return { error: "Unknown file." };
    return await productUploadTicket(key as ProductFileKey);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function finishProductUpload() {
  await assertAdmin();
  revalidatePath("/admin/products");
}
