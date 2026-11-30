import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DOWNLOAD_DAYS, findProduct, licenceTerms, productFiles } from "@/lib/products-catalog";
import { ensureProductPaid, getProductOrderWithToken } from "@/lib/products";

export const metadata: Metadata = { title: "Your downloads", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  limit: "This download link has expired or been used too many times. Contact us and we'll send a new one.",
  missing: "That file is being updated. Please try again later, or contact us and we'll email it.",
  inactive: "This download link is no longer active. Please contact us.",
};

export default async function ProductOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string; session_id?: string; error?: string }>;
}) {
  const { id } = await params;
  const { token = "", session_id, error } = await searchParams;
  const found = await getProductOrderWithToken(id, token);
  if (!found) notFound();
  const order = await ensureProductPaid(found, session_id);
  const product = findProduct(order.product_id);
  if (!product) notFound();

  const ready = order.status === "paid";
  const until = order.downloads_until
    ? new Date(order.downloads_until).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "America/Vancouver" })
    : null;

  return (
    <div className="bg-slate-50">
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 md:py-16">
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">{order.gift ? "A gift for your strata" : "Thank you"}</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-navy-900">{product.name}</h1>
        <p className="mt-2 text-slate-600">Licensed to {order.licensee}</p>

        {error && ERRORS[error] && (
          <p role="alert" className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-risk-red ring-1 ring-red-200">{ERRORS[error]}</p>
        )}

        {ready ? (
          <div className="mt-8 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
            <h2 className="text-lg font-semibold text-navy-900">Your downloads</h2>
            <ul className="mt-4 divide-y divide-slate-100">
              {product.files.map((key) => (
                <li key={key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    <span className="block font-medium text-slate-900">{productFiles[key].label}</span>
                    <span className="block text-sm text-slate-500">{productFiles[key].format}</span>
                  </span>
                  <a
                    href={`/guides/download/${order.id}/${key}?token=${order.download_token}`}
                    className="shrink-0 rounded-lg bg-brand-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-brand-500"
                  >
                    Download
                  </a>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-slate-500">
              We&apos;ve also emailed this link to {order.buyer_email}. It works for {DOWNLOAD_DAYS} days{until ? `, until ${until}` : ""}.
              Save the files somewhere your council can find them.
            </p>
          </div>
        ) : order.status === "pending_payment" ? (
          <p className="mt-8 rounded-lg bg-white px-4 py-3 text-slate-700 ring-1 ring-slate-200">
            We&apos;re waiting for Stripe to confirm your payment. Refresh this page in a minute; your download link will also be emailed to you.
          </p>
        ) : (
          <p className="mt-8 rounded-lg bg-white px-4 py-3 text-slate-700 ring-1 ring-slate-200">
            This order is not active. If you think that&apos;s a mistake, please <Link href="/contact" className="underline">contact us</Link>.
          </p>
        )}

        <div className="mt-8 text-sm leading-6 text-slate-600">
          <p className="font-semibold text-navy-900">Your licence</p>
          {licenceTerms(order.licence).map((t) => (
            <p key={t} className="mt-1">{t}</p>
          ))}
        </div>
      </div>
    </div>
  );
}
