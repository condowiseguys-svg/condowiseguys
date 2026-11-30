import { GIFT_PRODUCT_ID, products } from "@/lib/products-catalog";
import { productFileStatus, type ProductOrder } from "@/lib/products";
import { sisterCompany } from "@/lib/site";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { money, when } from "../format";
import { resendLink, revokeLink, sendGift } from "./actions";
import { FileUpload } from "./FileUpload";

export const dynamic = "force-dynamic";

const STATUS: Record<ProductOrder["status"], string> = {
  pending_payment: "Not paid",
  paid: "Active",
  cancelled: "Abandoned",
  refunded: "Refunded",
  revoked: "Switched off",
};

const input = "mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm";

function size(bytes: number | null) {
  return bytes === null ? "" : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default async function ProductsAdmin({ searchParams }: { searchParams: Promise<{ msg?: string; all?: string }> }) {
  const { msg, all } = await searchParams;
  let files: Awaited<ReturnType<typeof productFileStatus>> = [];
  let orders: ProductOrder[] = [];
  let setupError: string | null = null;
  try {
    files = await productFileStatus();
    let q = supabaseAdmin().from("product_orders").select("*").order("created_at", { ascending: false }).limit(100);
    if (!all) q = q.neq("status", "pending_payment").neq("status", "cancelled");
    const { data, error } = await q;
    if (error) throw error;
    orders = (data ?? []) as ProductOrder[];
  } catch (err) {
    const m = (err as { message?: unknown })?.message;
    setupError = typeof m === "string" ? m : JSON.stringify(err).slice(0, 300);
  }
  const missing = files.filter((f) => !f.uploaded);
  const sales = orders.filter((o) => !o.gift && o.status === "paid").reduce((n, o) => n + o.amount_cents, 0);

  return (
    <div className="space-y-10">
      <h1 className="text-2xl font-semibold text-navy-900">Guides and manuals</h1>
      {msg && (
        <p
          className={`rounded-lg px-4 py-3 text-sm ring-1 ${
            msg.startsWith("Error") ? "bg-red-50 text-red-800 ring-red-200" : "bg-green-50 text-green-800 ring-green-200"
          }`}
        >
          {msg}
        </p>
      )}
      {setupError && (
        <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200">
          Not set up yet: run database-setup/Step 13 - guides and manuals.sql in Supabase. ({setupError})
        </p>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-navy-900">1. Send a free copy</h2>
        <p className="text-sm text-slate-600">
          For your {sisterCompany.shortName} depreciation report clients. They get an email with a download link that
          works for a year, and the PDFs are marked with their strata&apos;s name.
        </p>
        <form action={sendGift} className="grid gap-4 rounded-lg bg-white p-4 ring-1 ring-slate-200 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-800">
            What to send
            <select name="product" defaultValue={GIFT_PRODUCT_ID} className={input}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-800">
            Strata corporation (name or plan number)
            <input name="licensee" required maxLength={160} className={input} placeholder="The Lakeview, KAS1234" />
          </label>
          <label className="text-sm font-medium text-slate-800">
            Contact name
            <input name="buyer_name" required maxLength={120} className={input} placeholder="Council president or strata manager" />
          </label>
          <label className="text-sm font-medium text-slate-800">
            Their email
            <input name="buyer_email" type="email" required maxLength={200} className={input} />
          </label>
          <label className="text-sm font-medium text-slate-800 sm:col-span-2">
            Personal note (optional, goes in the email)
            <textarea name="note" rows={3} maxLength={2000} className={input} />
          </label>
          <div className="sm:col-span-2">
            <button className="rounded-md bg-navy-900 px-4 py-2 text-sm font-medium text-white hover:bg-navy-800">Send the gift</button>
          </div>
        </form>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-navy-900">2. Orders and gifts</h2>
          <p className="text-sm text-slate-600">
            Sales shown: {money(sales)} ·{" "}
            <a href={all ? "/admin/products" : "/admin/products?all=1"} className="underline">
              {all ? "Hide unpaid" : "Show unpaid too"}
            </a>
          </p>
        </div>
        {orders.length === 0 ? (
          <p className="text-sm text-slate-500">None yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">What</th>
                  <th className="px-3 py-2">Licensed to</th>
                  <th className="px-3 py-2">Contact</th>
                  <th className="px-3 py-2">Paid</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Downloads</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="whitespace-nowrap px-3 py-2">{when(o.created_at)}</td>
                    <td className="px-3 py-2">{products.find((p) => p.id === o.product_id)?.name ?? o.product_id}</td>
                    <td className="px-3 py-2">{o.licensee}</td>
                    <td className="px-3 py-2">
                      {o.buyer_name}
                      <br />
                      <span className="text-slate-500">{o.buyer_email}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{o.gift ? "Gift" : money(o.amount_cents)}</td>
                    <td className="px-3 py-2">{STATUS[o.status] ?? o.status}</td>
                    <td className="px-3 py-2">{o.download_count}</td>
                    <td className="space-y-1 px-3 py-2">
                      {o.status === "paid" && (
                        <>
                          <form action={resendLink}>
                            <input type="hidden" name="id" value={o.id} />
                            <button className="text-brand-600 hover:underline">Send again</button>
                          </form>
                          <form action={revokeLink}>
                            <input type="hidden" name="id" value={o.id} />
                            <button className="text-red-700 hover:underline">Switch off</button>
                          </form>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-slate-500">
          Send again makes a new link (the old one stops working) and resets the year. Refunds are made in Stripe; a full
          refund switches the link off by itself.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-navy-900">3. The files buyers download</h2>
        {missing.length > 0 && !setupError && (
          <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
            {missing.length} file{missing.length === 1 ? " is" : "s are"} not uploaded yet. Buyers can&apos;t download{" "}
            {missing.length === 1 ? "it" : "them"} until you do.
          </p>
        )}
        <div className="divide-y divide-slate-100 rounded-lg bg-white ring-1 ring-slate-200">
          {files.map((f) => (
            <div key={f.key} className="grid gap-3 p-4 sm:grid-cols-[1fr_1fr] sm:items-center">
              <div>
                <p className="font-medium text-slate-900">{f.label}</p>
                <p className="text-xs text-slate-500">From the project files: {f.sourceHint}</p>
                <p className={`mt-1 text-sm ${f.uploaded ? "text-green-700" : "text-amber-800"}`}>
                  {f.uploaded ? `Uploaded ${when(f.updatedAt)} · ${size(f.size)}` : "Not uploaded"}
                </p>
              </div>
              <FileUpload
                fileKey={f.key}
                accept={f.contentType === "application/pdf" ? ".pdf,application/pdf" : ".xlsx"}
                expectedType={f.contentType}
              />
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          To publish a new edition, upload the new file here. Everyone downloading from then on gets it.
        </p>
      </section>
    </div>
  );
}
