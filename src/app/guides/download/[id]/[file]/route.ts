import { NextResponse } from "next/server";
import { PRODUCT_FILE_KEYS, type ProductFileKey } from "@/lib/products-catalog";
import { getProductOrderWithToken, productDownloadUrl } from "@/lib/products";

// Stamping a large PDF the first time it's downloaded can take a few seconds.
export const maxDuration = 60;

/** Checks the buyer's link, counts the download and sends them to a two-minute private address for the file. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const order = await getProductOrderWithToken(id, token);
  if (!order || !PRODUCT_FILE_KEYS.includes(file as ProductFileKey)) return new NextResponse("Not found", { status: 404 });

  const back = (error: string) =>
    NextResponse.redirect(new URL(`/guides/order/${order.id}?token=${order.download_token}&error=${error}`, req.url), 303);
  if (order.status !== "paid") return back("inactive");
  try {
    const result = await productDownloadUrl(order, file as ProductFileKey);
    if ("error" in result) return result.error === "notfound" ? new NextResponse("Not found", { status: 404 }) : back(result.error);
    return NextResponse.redirect(result.url, 303);
  } catch (err) {
    console.error("guide download failed", id, file, err);
    return back("missing");
  }
}
