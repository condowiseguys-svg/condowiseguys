#!/usr/bin/env node
/**
 * Agent driver for the Condo Wise Guys site (Next.js). Starts/stops a local dev server and
 * drives it with headless Chromium (Playwright). Run from the repo root.
 *
 *   node .claude/skills/run-condowiseguys/driver.mjs start [--order]   dev server on :3000
 *   node .claude/skills/run-condowiseguys/driver.mjs stop
 *   node .claude/skills/run-condowiseguys/driver.mjs shot <path> [name] [--phone] [--full] [--admin]
 *   node .claude/skills/run-condowiseguys/driver.mjs tour              every public page + /admin
 *   node .claude/skills/run-condowiseguys/driver.mjs contact           fill + submit the contact form
 *   node .claude/skills/run-condowiseguys/driver.mjs order [--submit]  fill (and submit) the order form (needs start --order)
 *
 * Screenshots -> /tmp/cwg-shots/. Server log -> /tmp/cwg-dev.log. Admin login: brian / local-only.
 */
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, openSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const PORT = process.env.CWG_PORT || "3000";
const BASE = `http://localhost:${PORT}`;
const SHOTS = "/tmp/cwg-shots";
const LOG = "/tmp/cwg-dev.log";
const ADMIN = { username: "brian", password: "local-only" };
mkdirSync(SHOTS, { recursive: true });

const [cmd, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith("--")));
const args = rest.filter((a) => !a.startsWith("--"));

async function up() {
  try {
    const r = await fetch(BASE, { signal: AbortSignal.timeout(3000) });
    return r.status < 500;
  } catch {
    return false;
  }
}

async function start() {
  if (await up()) return console.log(`already serving ${BASE}`);
  const env = { ...process.env, ADMIN_PASSWORD: ADMIN.password, NEXT_TELEMETRY_DISABLED: "1" };
  if (flags.has("--order")) {
    // Dummy values only make the order form render (orderingEnabled() just checks they exist).
    // Submitting still fails: Supabase is unreachable from this container.
    Object.assign(env, {
      SUPABASE_URL: "http://127.0.0.1:9/dummy",
      SUPABASE_SERVICE_ROLE_KEY: "dummy",
      STRIPE_SECRET_KEY: "sk_test_dummy",
    });
  }
  const out = openSync(LOG, "w");
  // detached = own process group, so `stop` can kill npm + next + next-server together.
  const child = spawn("npx", ["next", "dev", "-p", PORT], { env, detached: true, stdio: ["ignore", out, out] });
  child.unref();
  for (let i = 0; i < 120; i++) {
    if (await up()) {
      // First request compiles the home page (~4 s); warm it so the first screenshot isn't slow.
      await fetch(BASE).catch(() => {});
      return console.log(`serving ${BASE} (pid ${child.pid}, log ${LOG})`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.error(readFileSync(LOG, "utf8").slice(-2000));
  throw new Error("dev server did not come up in 120 s");
}

function stop() {
  // lsof can't see listening sockets in this container; fuser can.
  try {
    execSync(`fuser -k ${PORT}/tcp`, { stdio: "inherit" });
  } catch {
    console.log("nothing listening");
  }
}

async function browser(opts = {}) {
  const { chromium, devices } = require("playwright");
  const b = await chromium.launch();
  const ctxOpts = flags.has("--phone")
    ? { ...devices["iPhone 13"] }
    : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 };
  if (opts.admin || flags.has("--admin")) ctxOpts.httpCredentials = ADMIN;
  const ctx = await b.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  return { b, page, errors };
}

const slug = (p) => (p === "/" ? "home" : p.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "-"));

async function shot(page, path, name, full = flags.has("--full")) {
  const res = await page.goto(BASE + path, { waitUntil: "networkidle", timeout: 90_000 });
  const file = `${SHOTS}/${name || slug(path)}${flags.has("--phone") ? "-phone" : ""}.png`;
  await page.screenshot({ path: file, fullPage: full });
  const h1 = (await page.locator("h1").first().textContent({ timeout: 2000 }).catch(() => null))?.trim();
  console.log(`${res?.status()} ${path} -> ${file}  h1: ${h1 ?? "(none)"}`);
  return res?.status();
}

const PUBLIC = ["/", "/about", "/order", "/sample-report", "/buyers-guide", "/guides", "/guides/buy", "/for-realtors", "/contact", "/privacy"];

async function main() {
  if (cmd === "start") return start();
  if (cmd === "stop") return stop();
  if (!["shot", "tour", "contact", "order"].includes(cmd))
    return console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 15).join("\n"));
  if (!(await up())) throw new Error(`nothing at ${BASE}; run: node .claude/skills/run-condowiseguys/driver.mjs start`);

  if (cmd === "shot") {
    const { b, page, errors } = await browser();
    await shot(page, args[0] || "/", args[1]);
    if (errors.length) console.log("console errors:\n  " + errors.join("\n  "));
    return b.close();
  }

  if (cmd === "tour") {
    const { b, page, errors } = await browser({ admin: true });
    let bad = 0;
    for (const p of [...PUBLIC, "/admin"]) {
      const s = await shot(page, p);
      if (!s || s >= 400) bad++;
    }
    if (errors.length) console.log("console errors:\n  " + errors.join("\n  "));
    await b.close();
    if (bad) process.exitCode = 1;
    return;
  }

  if (cmd === "contact") {
    const { b, page, errors } = await browser();
    await page.goto(`${BASE}/contact`, { waitUntil: "networkidle" });
    await page.fill("#name", "Driver Test");
    await page.fill("#email", "driver-test@example.com");
    await page.fill("#message", "Local driver smoke test, please ignore.");
    await page.click('button[type="submit"]');
    // Without RESEND_API_KEY the server action answers with a red role="alert" error (expected
    // locally); with a key the form is replaced by a role="status" thank-you.
    // Scope to <main>: Next's route announcer is also role="alert" (empty) at the end of <body>.
    const result = page.locator('main [role="alert"], main [role="status"]').first();
    await result.waitFor({ timeout: 30_000 });
    await page.screenshot({ path: `${SHOTS}/contact-submitted.png`, fullPage: true });
    console.log("result:", (await result.textContent().catch(() => "?"))?.trim());
    console.log(`-> ${SHOTS}/contact-submitted.png`);
    if (errors.length) console.log("console errors:\n  " + errors.join("\n  "));
    return b.close();
  }

  if (cmd === "order") {
    const { b, page, errors } = await browser();
    await page.goto(`${BASE}/order?tier=standard`, { waitUntil: "networkidle" });
    if (!(await page.locator("#property_address").count()))
      throw new Error("order form not shown; restart with: driver.mjs stop && driver.mjs start --order");
    await page.fill("#property_address", "1909 - 1009 Expo Blvd, Vancouver");
    await page.fill("#strata_plan", "LMS2995");
    await page.fill("#buyer_name", "Driver Test");
    await page.fill("#buyer_email", "driver-test@example.com");
    await page.check('input[name="accept_terms"]');
    await page.check('input[name="agree"]');
    await page.screenshot({ path: `${SHOTS}/order-filled.png`, fullPage: true });
    console.log(`filled -> ${SHOTS}/order-filled.png`);
    if (flags.has("--submit")) {
      await page.click('button[type="submit"]');
      // The Supabase call to the dummy URL takes ~7 s to fail, then a red role="alert" appears.
      const alert = page.locator('main [role="alert"]').first();
      await alert.waitFor({ timeout: 30_000 });
      console.log("result:", (await alert.textContent())?.trim());
      await page.screenshot({ path: `${SHOTS}/order-submitted.png`, fullPage: true });
      console.log(`submitted -> ${SHOTS}/order-submitted.png (expect an error: no real Supabase/Stripe)`);
    }
    if (errors.length) console.log("console errors:\n  " + errors.join("\n  "));
    return b.close();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
