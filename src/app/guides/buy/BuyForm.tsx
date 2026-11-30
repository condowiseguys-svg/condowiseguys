"use client";

import { useActionState, useState } from "react";
import { buyProduct, type BuyFormState } from "./actions";

type Option = { id: string; name: string; price: string; licence: "strata" | "firm"; terms: string[] };

const input =
  "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100";
const label = "block text-sm font-medium text-slate-700";

export function BuyForm({ options, initial, testMode }: { options: Option[]; initial: string; testMode: boolean }) {
  const [state, action, pending] = useActionState<BuyFormState, FormData>(buyProduct, {});
  const [choice, setChoice] = useState(initial);
  const chosen = options.find((o) => o.id === choice) ?? options[0];
  const firm = chosen.licence === "firm";

  return (
    <form action={action} className="space-y-8">
      {/* Spam trap: hidden from people, but simple bots fill in every field. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Do not fill in
          <input type="text" name="cwg_trap" tabIndex={-1} autoComplete="one-time-code" data-1p-ignore data-lpignore="true" defaultValue="" />
        </label>
      </div>
      {testMode && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-risk-amber ring-1 ring-amber-200">
          Test mode: no real charge. Use card 4242 4242 4242 4242, any future date and any CVC.
        </p>
      )}

      <fieldset>
        <legend className="text-lg font-semibold text-navy-900">1. Choose</legend>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {options.map((o) => (
            <label
              key={o.id}
              className={`cursor-pointer rounded-xl p-4 ring-1 ${
                choice === o.id ? "bg-brand-100/60 ring-2 ring-brand-500" : "bg-white ring-slate-200"
              }`}
            >
              <input
                type="radio"
                name="product"
                value={o.id}
                checked={choice === o.id}
                onChange={() => setChoice(o.id)}
                className="sr-only"
              />
              <span className="block font-semibold text-navy-900">{o.name}</span>
              <span className="mt-1 block font-semibold">{o.price}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold text-navy-900">2. Who it&apos;s for</legend>
        <div>
          <label className={label} htmlFor="licensee">
            {firm ? "Property management firm name *" : "Strata corporation (name or strata plan number) *"}
          </label>
          <input
            id="licensee"
            name="licensee"
            required
            maxLength={160}
            className={input}
            placeholder={firm ? "e.g. Okanagan Strata Management Ltd." : "e.g. The Lakeview, Strata Plan KAS1234"}
          />
          <p className="mt-1 text-xs text-slate-500">
            The licence is in this name, and it is printed at the top of each page of the PDFs.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="buyer_name">Your name *</label>
            <input id="buyer_name" name="buyer_name" required autoComplete="name" className={input} />
          </div>
          <div>
            <label className={label} htmlFor="buyer_email">Email for the download link *</label>
            <input id="buyer_email" name="buyer_email" type="email" required autoComplete="email" className={input} />
          </div>
        </div>
      </fieldset>

      <div className="rounded-xl bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-700 ring-1 ring-slate-200">
        <p className="font-semibold text-navy-900">Licence</p>
        {chosen.terms.map((t) => (
          <p key={t} className="mt-1">{t}</p>
        ))}
      </div>

      <label className="flex items-start gap-3 text-sm text-slate-700">
        <input type="checkbox" name="agree" required className="mt-1 h-4 w-4" />
        <span>
          I accept the licence terms above. I understand these are general guides for BC strata corporations, not legal,
          engineering or financial advice, and that my details are handled as described in the{" "}
          <a href="/privacy" target="_blank" className="underline">privacy policy</a>.
        </span>
      </label>

      {state.error && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-risk-red ring-1 ring-red-200">
          {state.error}
        </p>
      )}

      <div>
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-lg bg-brand-600 px-6 py-3 font-semibold text-white hover:bg-brand-500 disabled:opacity-60 sm:w-auto"
        >
          {pending ? "Taking you to payment…" : "Continue to secure payment"}
        </button>
        <p className="mt-3 text-sm text-slate-500">
          Payment is handled by Stripe. Your download link appears right after paying and is emailed to you.
        </p>
      </div>
    </form>
  );
}
