# Order operations: records, retries and exceptions

How Condo Wise Guys handles an order from payment to delivery, what is kept permanently,
and what happens when something goes wrong. The admin dashboard is at `/admin`.

## Order states

| State | Meaning | Who acts |
|---|---|---|
| Awaiting payment | Form filled, buyer is on Stripe Checkout | Buyer |
| Payment failed | A delayed payment (e.g. bank debit) bounced | Buyer (emailed a retry link) |
| Cancelled | Checkout expired unpaid (24 h) | Nobody; the buyer can still use the pay link |
| Paid, no documents | Paid, waiting for uploads | Buyer |
| Processing | Documents submitted; checks and analysis running | System |
| Waiting on buyer | We asked for replacement or missing documents | Buyer |
| Waiting for your check | Draft report ready for Brian (Expert orders, and Standard while auto-send is off) | Brian |
| Approved, sending | Report approved and archived; email going out | System |
| Delivered | Report emailed | Done |
| Refunded | Fully refunded in Stripe | Done |

## Permanent record of what was approved

When a report version is approved (by Brian for Expert, automatically for Standard):

1. The draft PDF is checked against the SHA-256 fingerprint taken when it was created.
2. The report and **every source document it was based on** are copied into the private
   `order-records` bucket under `<order>/v<version>-<id>/`.
3. `record.json` is written next to them: order details, the report fingerprint, each
   source document's name and SHA-256, who approved it and when.
4. The database row is marked approved. From then on the database refuses any change or
   delete of that version, its source documents, or the order. The bucket also blocks deletes.

Corrections are a new version; the earlier approved one stays as it was.

## Retention (how long things are kept)

Decided 2026-11-19; on 2026-11-27 reports (Step 9) and then their uploaded documents (Step 10)
moved to 5 years, because signed reports are professional work (USPAP record keeping, E&O
claims) and the documents are their workfile. Set up by `database-setup/Step 5 - retention.sql`,
then `Step 9 - keep reports 5 years.sql` and `Step 10 - keep documents 5 years.sql`; runs daily from Vercel
(`/api/cron/retention`, needs `CRON_SECRET` in Vercel).

- **Delivered orders, 5 years after delivery:** uploaded documents, drafts, the approved report
  and `record.json` are all deleted (both buckets), and the buyer's
  name, email, phone, address and notes are erased from the order, its emails and its event log.
  The order row stays (tier, amount, dates) as an anonymous business record.
- **Refunded, cancelled or unpaid orders** (no report delivered): uploaded documents are deleted
  90 days after the refund or order date; everything else after 5 years.
- **In-progress orders** are never touched.

"Permanent" above means permanent until these dates: the database refuses any earlier delete.
`/admin/health` shows whether retention is set up and how many orders are due.

## Duplicate protection when jobs retry

- **Payments:** each Stripe event id is stored; a repeated webhook is ignored. Payment
  status only moves forward (`pending_payment → paid`), so a late duplicate changes nothing.
- **Submitting:** `submit_order()` is atomic. Two clicks give one submission number, and
  the job is started with the key `process-order:<order>:<submission>`, so one run per submission.
- **Processing:** the run claims the order (`claim_order_processing`). Another run for the
  same order exits immediately. Document fingerprints are written once; issues, costs and
  emails each have their own key, so a retried step can't repeat them.
- **Report drafts:** created with a source key; a retry returns the same version.
- **Delivery:** queued once per approved version (`deliver:<version>`). The email row is
  created before sending, and the same key is sent to Resend as its idempotency key, so a
  crash right after sending still can't produce a second email. The order only moves to
  delivered from approved.

## Large packages: how uploads work

Buyers can upload the package exactly as they got it: ZIP files up to 1 GB each, loose PDFs,
JPG/PNG photos, or whole folders, by drag-and-drop or the file and folder buttons.

1. **Straight to storage, in pieces.** The browser asks our server for a one-time permission to
   write one new file in the order's folder (`getUploadTicket`), then sends the file directly to
   Supabase Storage (Canada) in 6 MB pieces using TUS resumable uploads. Our web server never
   handles the file, so Vercel's 4.5 MB request limit doesn't apply. Three files upload at a time,
   each with its own progress bar, Pause, Resume and Cancel.
2. **Retry and resume.** Dropped pieces are retried automatically (up to about two minutes of
   back-off). If the connection goes, the upload pauses and carries on when the buyer is back
   online. If the page is closed, adding the same file again on the same computer continues from
   the last piece. Permissions are re-signed before Supabase's two-hour limit runs out.
3. **Checked as soon as it lands** (`prepare-upload` job in Trigger.dev, or on the web server when
   Trigger.dev isn't set up). A PDF or photo gets its fingerprint (SHA-256), page count and a first
   guess at its type from its name and first pages. A ZIP is unpacked into separate documents.
   The upload page updates itself every few seconds and shows what was found.
4. **Safe unpacking.** ZIPs are opened on the job's temporary disk, never in memory or the
   browser. We refuse archives with unsafe paths ("../"), more than 10,000 files, more than
   4 GB unpacked, or suspicious compression (ZIP bombs), and we skip links, password-protected
   entries, files over 500 MB and anything that isn't really a PDF, JPG or PNG (checked by its
   first bytes, not its name). ZIPs inside ZIPs are opened two levels deep. Skipped files are
   listed for the buyer. PDFs with scripts or attachments are noted; we never run or open those.
5. **Duplicates.** A document already in the order (same fingerprint) is marked "duplicate" and
   reviewed once. The copy is kept, so removing the other copy later doesn't lose it.
6. **Emails.** When the last ZIP finishes unpacking, the buyer gets "Your documents are
   unpacked" with a Submit button (they may have left the page). After Submit and the checks,
   they get "Documents received" with the document and page count. If an upload fails for
   good, Brian gets an email.
7. **The report.** Unpacked documents are stored in a sensible reading order (Form B, bylaws,
   depreciation report, financials ... minutes by date). The report writer reads two files at a
   time and keeps every page's file and page number, so findings cite e.g.
   "Minutes/2024-03 Council.pdf p. 3".

Limits: 1 GB per ZIP, 500 MB per PDF, 5 GB and 1,000 files per order (`src/lib/uploads/limits.ts`).
Supabase also has its own limit for the whole project: 50 MB per file on the Free plan; on Pro
it can be raised (Storage > Settings > Upload file size limit). Database: Step 8.

## Exceptions

### Failed payment
- Card declined in Checkout: Stripe shows the error and the buyer tries again there. Nothing to do.
- Buyer leaves checkout: their page shows "Payment not completed" with a "Try payment again" button.
- Checkout expires (24 h): order marked cancelled, no email. The pay link still works.
- Delayed payment fails: order marked "Payment failed", buyer emailed a pay-again link,
  logged on the order. No work starts until payment succeeds.
- Refund or dispute: done in Stripe. A refund marks the order refunded; a dispute shows on
  the dashboard as urgent.

### Unreadable files
Checked automatically when the buyer submits:
- Empty files, damaged PDFs or images, and files that aren't really PDFs are **unreadable**.
- Scanned (image-only) pages are **not** a problem; they go to OCR.
- Secured PDFs with edit or print restrictions are accepted and noted.

If anything is unreadable, the order moves to "Waiting on buyer", the buyer gets one email
listing the files, and their upload page reopens with the problem next to each file. They
remove it, upload a new copy and submit again. The turnaround clock restarts from that submission.

### Incomplete packages
From the order page, Brian ticks what's missing (Form B, bylaws, two years of minutes,
financials, budget, depreciation report, insurance, and optional items) and adds a note.
The buyer gets one email and the upload page reopens. When the analysis step is added it
will raise the same request automatically when it can't find a required document.

### Processing or delivery failure
After retries are used up, an issue appears on the dashboard. Use **Re-run processing** or
**Retry delivery** on the order page. Both are safe to press more than once.

### Waiting too long
The dashboard flags: paid with no documents after 2 days, waiting on the buyer for more
than 3 days, processing over 2 hours, approved but not delivered after an hour, and any
order within 2 days of its subject removal date.

**Policy to confirm with Brian:** how long to wait on a buyer before offering a refund
(suggested: a reminder at 3 days, refund offer at 7 days).

## Automatic report writer

Runs in the Trigger.dev task `process-order` after the document checks pass
(`src/lib/analysis/`). It needs Trigger.dev: a large package takes 10 to 30 minutes, longer
than a Vercel function may run. Without Trigger.dev, the site still checks the files and
Brian can upload a report by hand.

1. **Read every page** (`extract.ts`). Text comes from the PDF itself. Pages with almost no
   text are scans; Claude reads those, 8 pages per request.
2. **Sort the package** (`classify.ts`). Claude splits it into documents (Form B, each set of
   minutes, depreciation report, bylaws, ...), 300 pages per request. Any required item not
   found is listed as missing in the report and in Brian's email.
3. **Review** (`review.ts`, checklist in `checklist.ts`). Each group of documents is checked
   against its BC checklist. Edit the `checks` text in `checklist.ts` to change what the
   writer looks for.
4. **Write** (`compose.ts`). Claude turns the notes into the report: rating, summary, top
   findings, key numbers, special levies with this unit's estimated share, Form B line by
   line, a section per area, missing documents and questions to ask.
5. **Draw the PDF** (`render-pdf.ts`) and save it as a draft report version.
   Page one also gives the buyer up to four things to do before removing subjects.
   Forecast levies are described as projections with their assumptions; the unit's share
   uses the unit entitlement from the fee schedule and is labelled an illustration.
6. **Route it.** Expert orders, and Standard orders while `AUTO_SEND_STANDARD` is off, move
   to "Waiting for your check" and Brian gets an email (to `ADMIN_EMAIL`, or
   info@condowiseguys.com when that isn't set). The email lists the scanned pages and any pages that could not be read:
   check those and every top finding against its cited page before approving. With
   `AUTO_SEND_STANDARD=true`, Standard drafts are approved and emailed
   straight away.

Every finished step is saved in the `order-records` bucket under
`<order>/analysis/s<submission>/v<version>/`, so a retry continues where it stopped without paying
Claude again. "Re-run processing" reuses the reading, sorting and review notes and writes a
fresh report.

Every fact in the report cites package page numbers. When the buyer uploaded several files,
pages are cited as "file name p. N".

Settings (Trigger.dev env): `ANALYSIS_MODEL` (default `claude-opus-5-5`), `OCR_MODEL`
(defaults to the same), `AUTO_SEND_STANDARD`, `ADMIN_EMAIL`.

### Emails to Brian

Brian is emailed (to `ADMIN_EMAIL`, default info@condowiseguys.com) when an order is paid,
when the buyer submits or resubmits documents, when a draft is ready for his check, and
whenever a new issue is raised (failed payment, unreadable file, failed processing or
delivery, dispute). Each is sent once. Emails go out only where `RESEND_API_KEY` and
`EMAIL_FROM` are set: in Vercel for payments and uploads, and in Trigger.dev for processing.

To check the PDF layout without calling Claude:
`npx tsx scripts/render-sample.mts <package.pdf> out.pdf`.

## Cost per order
Recorded automatically, each once:
- Stripe fee (CAD) when payment succeeds.
- Trigger.dev compute for each processing run (USD).
- Claude tokens for each analysis call, priced from `src/lib/ops/costs.ts` (USD).

The dashboard shows cost and margin per order in CAD. US dollar amounts use `USD_TO_CAD`
(default 1.38).

## Setup checklist
1. Supabase SQL editor: run `0002_status_values.sql`, then `0003_operations.sql`.
2. Vercel env: `ADMIN_PASSWORD` (and optionally `ADMIN_USER`, default `brian`),
   `EMAIL_FROM` (e.g. `Condo Wise Guys <reports@send.condowiseguys.com>`), optional
   `EMAIL_REPLY_TO`, `NEXT_PUBLIC_SITE_URL`, optional `USD_TO_CAD`.
3. Trigger.dev project env (Production): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
   `RESEND_API_KEY`, `EMAIL_FROM`, `NEXT_PUBLIC_SITE_URL`, `ANTHROPIC_API_KEY`. The easiest
   way is Trigger.dev Settings > Connect GitHub, then Connect Vercel: Trigger.dev then copies
   these from Vercel, puts `TRIGGER_SECRET_KEY` into Vercel, and redeploys the tasks on every
   push to `main`.
4. Stripe webhook: add the events `checkout.session.async_payment_failed`,
   `checkout.session.expired`, `charge.refunded`, `charge.dispute.created` to the endpoint.

## DreamHomeGroup.ca cross-promotion

Condo Wise Guys and DreamHomeGroup.ca – Real Property Solutions have the same owner, and every
mention says so.

- **Report:** a "Related services from our sister company" section near the end. It always offers
  a market value appraisal, and adds a depreciation report or insurance appraisal note when the
  review finds the strata's report or appraisal out of date or missing (`service_signals` in the
  report data). The link carries `utm_source=condowiseguys` so DreamHomeGroup.ca analytics show it.
- **Order form:** an optional, unticked box to get emails from DreamHomeGroup.ca. Ticking it
  saves a row in `marketing_consents` (needs `database-setup/Step 6 - marketing consent.sql`),
  with the exact wording agreed to. If the table is missing, the order still goes through and an
  issue appears on the dashboard.
- **Report email:** one extra line about DreamHomeGroup.ca, only for buyers who opted in, and only
  once `site.mailingAddress` is set in `src/lib/site.ts` (CASL requires a mailing address in any
  email that promotes a service).
- **Unsubscribes:** when someone replies "unsubscribe", set `withdrawn_at` on their rows in
  `marketing_consents` within 10 business days.
- **Website:** `/for-realtors`, a footer link, and a line in the "Who reviews Expert orders" section.

## Guides and manuals (added 2026-11-30)

- Shop at `/guides` (buy form `/guides/buy`). Prices in `src/lib/products-catalog.ts`: Manual $99,
  Council Guide $49, Log Book $29, bundle $149, property management firm licence $499. One purchase
  licenses one strata corporation (or, for the firm licence, every strata the firm manages).
- Setup: run `database-setup/Step 13 - guides and manuals.sql`, then upload the four files at
  `/admin/products` (from the project files). Files live in the private `product-files` bucket.
- After payment the buyer sees their download page and gets it by email. Links work for a year and
  allow 40 downloads (200 for the firm licence). PDFs are stamped "Licensed to ..." on every page
  the first time they are downloaded.
- Gifts for DreamHomeGroup.ca depreciation report clients: `/admin/products` > Send a free copy.
- A full refund in Stripe switches the link off. "Send again" issues a new link; "Switch off" revokes it.
