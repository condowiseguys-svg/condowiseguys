import type { Metadata } from "next";
import Link from "next/link";
import { orderingEnabled } from "@/lib/config";
import { licenceTerms, products } from "@/lib/products-catalog";
import { isStripeTestMode } from "@/lib/stripe";
import { formatPrice, gstRegistered } from "@/lib/site";
import { BuyForm } from "./BuyForm";

export const metadata: Metadata = {
  title: "Buy the strata guides",
  description: "Buy the Strata Maintenance Manual, Strata Council Guide and Component Replacement Log Book.",
  robots: { index: false, follow: true },
};

export const dynamic = "force-dynamic";

export default async function BuyPage({ searchParams }: { searchParams: Promise<{ item?: string; cancelled?: string }> }) {
  const params = await searchParams;
  const initial = products.some((p) => p.id === params.item) ? params.item! : "bundle";
  const enabled = orderingEnabled();

  return (
    <div className="bg-slate-50">
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 md:py-16">
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">
          <Link href="/guides" className="hover:underline">Strata guides</Link>
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-navy-900">
          {enabled ? "Buy the strata guides" : "Online ordering opens soon"}
        </h1>
        {params.cancelled && (
          <p className="mt-4 rounded-lg bg-white px-4 py-3 text-sm text-slate-600 ring-1 ring-slate-200">
            Payment was cancelled and you have not been charged. You can try again below.
          </p>
        )}
        {enabled ? (
          <div className="mt-8 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
            <BuyForm
              initial={initial}
              testMode={isStripeTestMode()}
              options={products.map((p) => ({
                id: p.id,
                name: p.name,
                price: `${formatPrice(p.priceCad)}${gstRegistered() ? " + GST" : ""}`,
                licence: p.licence,
                terms: licenceTerms(p.licence),
              }))}
            />
          </div>
        ) : (
          <p className="mt-6 text-slate-600">
            Please <Link href="/contact" className="underline">contact us</Link> to order.
          </p>
        )}
      </div>
    </div>
  );
}
