import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { licenceTerms, products } from "@/lib/products-catalog";
import { buyersGuide, formatPrice, founder, gstRegistered, sisterCompany } from "@/lib/site";

export const metadata: Metadata = {
  title: "Strata guides for BC councils",
  description:
    "The Strata Maintenance Manual, Strata Council Guide and Component Replacement Log Book for BC strata corporations, written by a Certified Reserve Planner.",
  alternates: { canonical: "/guides" },
  openGraph: {
    title: "Strata guides for BC councils | Condo Wise Guys",
    description: "Maintenance manual, council guide and component log book for BC strata corporations.",
    images: ["/guides/manual-cover.png"],
  },
};

function price(cad: number) {
  return `${formatPrice(cad)}${gstRegistered() ? " + GST" : ""}`;
}

export default function GuidesPage() {
  const singles = products.filter((p) => p.cover);
  const bundle = products.find((p) => p.id === "bundle")!;
  const firm = products.find((p) => p.id === "firm")!;

  return (
    <>
      <section className="bg-gradient-to-b from-navy-900 to-navy-800 text-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-20">
          <p className="inline-flex rounded-full bg-white/10 px-3 py-1 text-sm text-brand-300 ring-1 ring-white/15">
            For BC strata councils and managers
          </p>
          <h1 className="mt-5 max-w-3xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
            Look after your building, and run your strata well
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-silver-200">
            Practical guides for BC strata corporations from {founder.name}, {founder.designations}: a Certified
            Reserve Planner who prepares depreciation reports for BC strata corporations. They use the same component names as your
            depreciation report, so the manual, the log book and the report all line up.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/guides/buy?item=bundle" className="rounded-lg bg-brand-600 px-6 py-3 text-center font-semibold hover:bg-brand-500">
              Get all three for {price(bundle.priceCad)}
            </Link>
            <a href="#guides" className="rounded-lg px-6 py-3 text-center font-semibold ring-1 ring-white/30 hover:bg-white/10">
              See each guide
            </a>
          </div>
        </div>
      </section>

      <section id="guides" className="scroll-mt-20 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="grid gap-8 lg:grid-cols-3">
            {singles.map((p) => (
              <article key={p.id} className="flex flex-col rounded-2xl p-6 ring-1 ring-slate-200">
                <div className="flex h-52 items-center justify-center rounded-xl bg-slate-100">
                  <Image
                    src={p.cover!.src}
                    alt={`Cover of the ${p.name}`}
                    width={p.cover!.width}
                    height={p.cover!.height}
                    className="max-h-44 w-auto rounded shadow-lg ring-1 ring-black/10"
                  />
                </div>
                <h2 className="mt-5 text-xl font-semibold text-navy-900">{p.name}</h2>
                <p className="mt-1 text-2xl font-bold text-navy-900">{price(p.priceCad)}</p>
                <p className="mt-3 text-sm leading-6 text-slate-600">{p.summary}</p>
                <ul className="mt-4 flex-1 space-y-2 text-sm text-slate-700">
                  {p.points.map((pt) => (
                    <li key={pt} className="flex gap-2">
                      <span aria-hidden className="text-brand-600">✓</span>
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/guides/buy?item=${p.id}`}
                  className="mt-6 rounded-lg px-4 py-2 text-center font-semibold text-brand-600 ring-1 ring-brand-500 hover:bg-brand-100/50"
                >
                  Buy the {p.name}
                </Link>
              </article>
            ))}
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-2">
            {[bundle, firm].map((p) => (
              <article
                key={p.id}
                className={`flex flex-col rounded-2xl p-6 sm:p-8 ${p.highlight ? "bg-navy-900 text-white ring-2 ring-brand-500" : "ring-1 ring-slate-200"}`}
              >
                <h2 className="text-xl font-semibold">{p.name}</h2>
                <p className="mt-2 text-3xl font-bold">{price(p.priceCad)}</p>
                <p className={`mt-3 text-sm leading-6 ${p.highlight ? "text-silver-200" : "text-slate-600"}`}>{p.summary}</p>
                <ul className="mt-4 flex-1 space-y-2 text-sm">
                  {p.points.map((pt) => (
                    <li key={pt} className="flex gap-2">
                      <span aria-hidden className={p.highlight ? "text-brand-300" : "text-brand-600"}>✓</span>
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/guides/buy?item=${p.id}`}
                  className={`mt-6 rounded-lg px-4 py-3 text-center font-semibold ${
                    p.highlight ? "bg-brand-600 text-white hover:bg-brand-500" : "text-brand-600 ring-1 ring-brand-500 hover:bg-brand-100/50"
                  }`}
                >
                  {p.id === "firm" ? "Buy the firm licence" : "Get all three"}
                </Link>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-slate-50">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 md:grid-cols-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-navy-900">How it works</h2>
            <ol className="mt-4 space-y-3 text-slate-700">
              <li>1. Choose a guide or the bundle and enter your strata corporation&apos;s name.</li>
              <li>2. Pay securely by card through Stripe.</li>
              <li>3. Download right away. We also email you the link, which works for a year.</li>
            </ol>
            <p className="mt-4 text-sm text-slate-600">
              Each PDF is marked with the name of the strata corporation (or firm) it is licensed to.
            </p>
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-navy-900">The licence</h2>
            {licenceTerms("strata").map((t) => (
              <p key={t} className="mt-3 text-slate-700">{t}</p>
            ))}
            <p className="mt-3 text-slate-700">
              Property management firms can license all the stratas they manage with the {firm.name}.
            </p>
          </div>
        </div>
      </section>

      <section className="bg-white">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-14 sm:px-6 md:grid-cols-2">
          <div className="rounded-2xl p-6 ring-1 ring-slate-200">
            <h2 className="text-lg font-semibold text-navy-900">Buying a strata home instead?</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              The {buyersGuide.title} is free, and we review strata packages for buyers.
            </p>
            <div className="mt-4 flex flex-wrap gap-4 text-sm font-semibold">
              <Link href={buyersGuide.pagePath} className="text-brand-600 hover:underline">Get the free guide</Link>
              <Link href="/order" className="text-brand-600 hover:underline">Order a review</Link>
            </div>
          </div>
          <div className="rounded-2xl p-6 ring-1 ring-slate-200">
            <h2 className="text-lg font-semibold text-navy-900">Depreciation report clients</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Strata corporations with a depreciation report from {sisterCompany.shortName} receive all three guides free.
              If you haven&apos;t had yours, <Link href="/contact" className="text-brand-600 hover:underline">let us know</Link>.
            </p>
          </div>
        </div>
      </section>

      <p className="mx-auto max-w-6xl px-4 pb-12 text-xs text-slate-500 sm:px-6">
        General information for BC strata corporations, current to November 2026. Not legal, engineering, accounting or
        financial advice. The Strata Property Act, its regulations and your own bylaws govern.
      </p>
    </>
  );
}
