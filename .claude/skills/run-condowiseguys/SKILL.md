---
name: run-condowiseguys
description: Run, start, build, test, screenshot or drive the Condo Wise Guys site (Next.js) locally, and render a sample review report PDF. Use when asked to launch the site, check a page or form change in a real browser, take screenshots (desktop or phone), look at /admin, or check a report-writer layout change without Claude or Supabase.
---

The site is a Next.js 15 app. An agent drives it with
`.claude/skills/run-condowiseguys/driver.mjs`: it starts `next dev` in the background and
drives headless Chromium (Playwright) against it. Report-writer changes (`src/lib/analysis`)
are checked separately with `scripts/render-sample.mts`, which draws a full report PDF from a
fixed set of findings with no Claude, Supabase or Stripe. All paths are relative to the repo root.

## Prerequisites

Node 22 and npm 10 are already in the cloud container, and so are Playwright and Chromium
(`require('playwright')` resolves through `NODE_PATH`). Do not `npx playwright install`.
`pdftoppm` (poppler) is there for turning report PDFs into PNGs.

## Setup

```bash
npm ci          # ~45 s
```

No `.env.local` is needed. With no secrets the public pages render, ordering shows
"Online ordering opens soon", and the contact form answers with its "didn't go through" error.

## Run (agent path)

```bash
D=.claude/skills/run-condowiseguys/driver.mjs
node $D start                     # next dev on :3000, waits until it serves (~5 s)
node $D tour                      # screenshots 10 public pages + /admin, prints status + <h1>
node $D shot /about               # one page; add --phone (iPhone 13), --full (whole page), --admin
node $D contact                   # fills and submits the contact form, prints the result
node $D stop
```

To see the order form (it only renders when Supabase and Stripe variables exist), restart with
dummy values:

```bash
node $D stop; node $D start --order
node $D order                     # fills the Standard order form + ticks both terms boxes
node $D order --submit            # also submits; prints the expected "code S: fetch failed" error
```

| output | where |
|---|---|
| Screenshots | `/tmp/cwg-shots/<page>.png` (`home.png`, `admin.png`, `contact-submitted.png`, `order-filled.png`, `<page>-phone.png`) |
| Server log | `/tmp/cwg-dev.log` (server action errors such as `order insert failed` show up here) |
| Admin login | user `brian`, password `local-only` (the driver sets `ADMIN_PASSWORD` itself) |

Look at the PNGs with the Read tool. Any browser console errors are printed after each command.

## Direct invocation: report PDF (for report-writer PRs)

```bash
npx -y tsx scripts/render-sample.mts "/mnt/project-files/Strata Docs Pkg#1 for Expo Blvd.pdf" /tmp/cwg/sample-expert.pdf
SAMPLE_TIER=standard npx -y tsx scripts/render-sample.mts "/mnt/project-files/Strata Docs Pkg#1 for Expo Blvd.pdf" /tmp/cwg/sample-standard.pdf
pdftoppm -r 60 -png -f 1 -l 2 /tmp/cwg/sample-expert.pdf /tmp/cwg/rep    # -> rep-01.png, rep-02.png
```

Make `/tmp/cwg` first (`mkdir -p /tmp/cwg`). The 735-page Expo package takes about 10 s and prints
hundreds of `Warning: TT: undefined function` lines (harmless font noise from the PDF reader);
the last lines are `735 pages, 271 need OCR`, `qc: []` and `wrote ... bytes`. Any PDF works as
input (a 5-page one finished fine); the findings are fixed in the script, only the page count
comes from the input. `SAMPLE_UNREVIEWED=1` draws a Standard report sent without Brian's check.

A merged report-writer change only reaches customers after a Trigger.dev deploy
(`npx trigger.dev deploy --env prod`, needs Brian's login code). That is not part of running locally.

## Run (human path)

`npm run dev`, then open http://localhost:3000. Headless, that is only useful together with the driver.

## Test

There is no test suite. The checks that exist, all passing on 2026-12-12:

```bash
npx tsc --noEmit        # ~5 s, no output when clean
npm run lint            # ~3 s
npm run build           # ~32 s; postbuild prints "check-client-bundle: 51 browser files checked, nothing private found."
```

Stop the dev server before `npm run build`: both write to `.next/`.

## Gotchas

- **`lsof` can't see listening sockets in this container**, so `lsof -ti:3000 | xargs kill`
  silently does nothing and the next `npm run dev` quietly moves to port 3001 ("Port 3000 is in
  use by an unknown process"). `fuser 3000/tcp` does see them; `driver.mjs stop` uses `fuser -k`.
- **`/admin` returns 503 "Admin is not set up."** unless `ADMIN_PASSWORD` is set when the server
  starts. The driver sets it; a hand-started `npm run dev` won't have it.
- **Next's route announcer is an empty `role="alert"`** at the end of `<body>`. A bare
  `[role="alert"]` locator resolves to it immediately; scope to `main [role="alert"]`.
- **Order submit with the dummy Supabase URL takes ~7 s** before the error appears; the button
  reads "Taking you to payment..." meanwhile. A 3 s wait screenshots the spinner, not the result.
- **Full-page screenshots show the sticky header in the middle of the page** (where the viewport
  was scrolled). It's a screenshot artifact, not a layout bug.
- **The round "N" button bottom-left** is the Next.js dev indicator, not part of the site.
- **Supabase hosts are blocked by the container's proxy**, so anything that saves an order,
  uploads, or lists orders in `/admin` can't be exercised end to end here. Admin shows
  "Supabase isn't connected yet".
- **`tsx` is not a dependency**; `npx -y tsx` downloads it on first use (registry is allowed).

## Troubleshooting

- **`nothing at http://localhost:3000; run: ... start`**: the dev server isn't up. Run `node $D start`.
- **`order form not shown`**: the server was started without `--order`. `node $D stop; node $D start --order`.
- **Driver screenshots an old server's pages**: a server started outside the driver is still on
  3000. `fuser -k 3000/tcp 3001/tcp`, then `node $D start`.
