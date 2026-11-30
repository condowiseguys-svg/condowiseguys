import { logEvent } from "@/lib/ops/events";
import { emailFrom, emailHtml, escapeHtml, sendEmailOnce } from "@/lib/ops/email";
import { missingRequired } from "@/lib/ops/package-checklist";
import { approveReportVersion, buildManifest, createReportVersion } from "@/lib/ops/records";
import { adminEmail } from "@/lib/ops/notify";
import { loadSignature } from "@/lib/ops/signature";
import { siteUrl } from "@/lib/ops/urls";
import { DOCUMENTS_BUCKET, supabaseAdmin } from "@/lib/supabase/admin";
import { cachedStep, stepPath } from "./cache";
import { REVIEW_GROUPS, SATISFIES } from "./checklist";
import { classifyPackage, type Segment } from "./classify";
import { analysisModel } from "./claude";
import { composeReport, type Report } from "./compose";
import { extractDocument, type PageText } from "./extract";
import { makeCiter, numberPages } from "./pages";
import { mapLimit } from "./pool";
import { REVIEW_CHECKLIST } from "./qc";
import { renderReportPdf } from "./render-pdf";
import { researchLocation, type LocationResearch } from "./research";
import { groupChunks, reviewGroup, type GroupReview, type OrderContext } from "./review";

type OrderRow = OrderContext & {
  id: string;
  status: string;
  tier: "standard" | "expert";
  buyer_name: string;
  processing_run_id: string | null;
  submission_count: number;
  reviewer_notes?: string | null;
};

/** Standard reports are emailed without Brian's check only when AUTO_SEND_STANDARD=true. */
export function autoSendStandard() {
  return /^(1|true|yes|on)$/i.test(process.env.AUTO_SEND_STANDARD ?? "");
}

function contactEmail() {
  const from = emailFrom();
  return from.match(/<([^>]+)>/)?.[1] ?? from;
}

async function loadOrder(orderId: string) {
  const { data, error } = await supabaseAdmin()
    .from("orders")
    .select("id, status, tier, buyer_name, property_address, unit_number, strata_plan, notes, listing, processing_run_id, submission_count, reviewer_notes")
    .eq("id", orderId)
    .single();
  if (error || !data) throw error ?? new Error("Order not found");
  return data as OrderRow;
}

/** True while this run still owns the order (Brian hasn't re-run it or acted on it meanwhile). */
async function stillOurs(orderId: string, runId: string, submission: number) {
  const o = await loadOrder(orderId);
  return o.status === "processing" && o.processing_run_id === runId && o.submission_count === submission;
}

/**
 * Reads the package, sorts it into documents, reviews each group against the BC checklist,
 * writes the report and saves it as a draft version. Each step's result is saved, so a
 * retry continues where the last attempt stopped.
 */
export async function draftReport(
  orderId: string,
  submission: number,
  runId: string,
  /**
   * Redraw an existing draft (for example with Brian's reviewer's notes added): every step is
   * read back from the saved results of run runId, so nothing is rewritten or paid for again.
   * key names this redraw, so a retry returns the same version.
   */
  redraw?: { key: string },
) {
  const order = await loadOrder(orderId);
  const manifest = await buildManifest(orderId);
  if (!manifest.length) throw new Error("No readable documents to review.");
  const db = supabaseAdmin();
  const path = (step: string) => stepPath(orderId, submission, step);
  // Reading, sorting and reviewing are reused by a re-run of the same submission; the
  // written report is per run, so "Re-run processing" gives Brian a freshly written draft.
  const runSlug = runId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60);

  // 1. Text of every page, scans read by Claude. Two files at a time: a package unpacked from
  // a ZIP can hold hundreds of files. Every page keeps its file and page number for citations.
  const perDoc: PageText[][] = await mapLimit(manifest, 2, async (doc, i) => {
    const read = await cachedStep(path(`pages-${doc.sha256.slice(0, 16)}`), async () => {
      const { data, error } = await db.storage.from(DOCUMENTS_BUCKET).download(doc.storage_path);
      if (error || !data) throw error ?? new Error(`Could not download ${doc.file_name}`);
      const bytes = new Uint8Array(await data.arrayBuffer());
      return extractDocument({ orderId, submission, docIndex: i, doc, bytes });
    });
    // Position in the manifest can change between submissions; keep it current.
    return read.map((p) => ({ ...p, doc: i }));
  });
  const pages = numberPages(perDoc);
  const ocrPages = pages.filter((p) => p.source === "ocr").length;
  const cite = makeCiter(pages, manifest);
  const scanned = cite(pages.filter((p) => p.source !== "text").map((p) => p.n), Infinity);
  const unreadable = cite(pages.filter((p) => p.source === "unreadable").map((p) => p.n), Infinity);
  await logEvent(orderId, "system", "analysis_pages_read", { pages: pages.length, scanned: ocrPages, files: manifest.length });

  // 2. Which documents are in the package.
  const segments = await cachedStep<Segment[]>(path("segments"), () => classifyPackage(orderId, submission, pages));
  const found = new Set(segments.map((s) => SATISFIES[s.type]).filter(Boolean) as string[]);
  const missing = missingRequired(found).map((m) => m.label);
  await logEvent(orderId, "system", "analysis_documents_sorted", { documents: segments.length, missing });

  // 3. Review each group of documents against its checklist.
  const jobs = REVIEW_GROUPS.flatMap((group) =>
    groupChunks(group, segments, pages).map((chunk, k, all) => ({ group, chunk, k, count: all.length })),
  );
  const reviews = await mapLimit(jobs, 3, async ({ group, chunk, k, count }) => ({
    group: group.id,
    title: count > 1 ? `${group.title} (part ${k + 1} of ${count})` : group.title,
    review: await cachedStep<GroupReview>(path(`review-${group.id}-${k}`), () =>
      reviewGroup({
        orderId,
        submission,
        group,
        chunkIndex: k,
        chunkCount: count,
        segments: chunk.segments,
        allSegments: segments,
        pages: chunk.pages,
        order,
      }),
    ),
  }));
  await logEvent(orderId, "system", "analysis_reviewed", { groups: reviews.length });

  // 4. Research the location in public sources (never stops the report if it fails).
  const today = new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "America/Vancouver" });
  const research = await cachedStep<LocationResearch | null>(path("research"), () =>
    researchLocation({
      orderId,
      costKey: `claude:research:${orderId}:s${submission}`,
      address: order.property_address,
      unit: order.unit_number,
      listing: order.listing ?? null,
      today,
    }),
  );

  // 5. Write the report.
  const report = await cachedStep<Report>(path(`report-${runSlug}`), () =>
    composeReport({
      orderId,
      submission,
      runSlug,
      order,
      segments,
      reviews,
      missing,
      today,
      unreadablePages: unreadable,
      research,
    }),
  );

  // 6. Draw the PDF and save it as a draft version. The draft date is fixed by the saved
  // step so a retry produces the same file.
  const meta = await cachedStep(path(`meta-${runSlug}`), async () => ({ preparedOn: new Date().toISOString() }));
  // Brian checks and approves every report except Standard ones sent automatically; only
  // those he approves carry his certification and signature.
  const professionallyReviewed = order.tier === "expert" || !autoSendStandard();
  const signaturePng = professionallyReviewed ? await loadSignature() : null;
  const pdf = await renderReportPdf(
    report,
    segments,
    {
      orderId,
      propertyAddress: order.property_address,
      unitNumber: order.unit_number,
      strataPlan: order.strata_plan,
      buyerName: order.buyer_name,
      tier: order.tier,
      preparedOn: new Date(meta.preparedOn),
      totalPages: pages.length,
      fileCount: manifest.length,
      ocrPages,
      contactEmail: contactEmail(),
      professionallyReviewed,
      signaturePng,
      reviewerNotes: order.tier === "expert" ? (order.reviewer_notes ?? null) : null,
    },
    cite,
  );

  if (!redraw && !(await stillOurs(orderId, runId, submission))) return { status: "superseded" as const };
  const version = await createReportVersion({
    orderId,
    pdf,
    createdBy: `pipeline:${runId}`,
    sourceKey: redraw ? `pipeline:${runId}:redraw-${redraw.key}` : `pipeline:${runId}`,
    model: analysisModel(),
  });
  return { status: "drafted" as const, version, report, missing, scanned, unreadable };
}

/**
 * After a draft exists: Standard orders are approved and emailed automatically (when
 * AUTO_SEND_STANDARD is on); everything else waits for Brian in the admin dashboard.
 */
export async function routeDraft(
  orderId: string,
  versionId: string,
  rating: string,
  missing: string[],
  pagesToCheck: { scanned: string; unreadable: string } = { scanned: "", unreadable: "" },
  qcProblems: string[] = [],
): Promise<{ status: string; approvedVersionId: string | null }> {
  const order = await loadOrder(orderId);
  if (order.status !== "processing") return { status: order.status, approvedVersionId: null };

  if (order.tier === "standard" && autoSendStandard()) {
    const v = await approveReportVersion(versionId, "auto");
    return { status: "approved", approvedVersionId: v.id };
  }

  const { data: moved } = await supabaseAdmin()
    .from("orders")
    .update({ status: "in_review" })
    .eq("id", orderId)
    .eq("status", "processing")
    .select("id");
  if (moved?.length) {
    await logEvent(orderId, "system", "ready_for_review", { versionId, rating, missing });
    const adminTo = adminEmail();
    const link = `${siteUrl()}/admin/orders/${orderId}`;
    await sendEmailOnce({
      key: `review-ready:${versionId}`,
      orderId,
      kind: "admin_review_ready",
      to: adminTo,
      subject: `Report ready for your check: ${order.property_address}`,
      html: emailHtml(
        [
          `The draft report for <strong>${escapeHtml(order.property_address)}</strong> (${order.tier === "expert" ? "Expert Reviewed" : "Standard"}) is ready.`,
          `Overall assessment: <strong>${escapeHtml(rating)}</strong>.${
            missing.length ? ` Not found in the package: ${missing.map(escapeHtml).join(", ")}.` : ""
          }`,
          ...(qcProblems.length
            ? [`<strong>Automated checks still flag:</strong><br>${qcProblems.map((p) => `&bull; ${escapeHtml(p)}`).join("<br>")}`]
            : []),
          order.tier === "expert"
            ? "Expert review: confirm the ratings, the financial interpretation and the executive summary, then approve to sign."
            : "Standard release check (10 to 15 minutes): sections 2, 5, 7 and 8 (overall assessment, top findings, key numbers, levies) against their source pages.",
          `Final quality control (report standard):<br>${REVIEW_CHECKLIST.map((c, i) => `${i + 1}. ${escapeHtml(c)}`).join("<br>")}`,
          "Before approving, please check by hand:",
          `&bull; every top finding, key number and levy figure against the pages they cite;<br>&bull; the scanned pages, which were read by text recognition: ${escapeHtml(
            pagesToCheck.scanned || "none",
          )}${pagesToCheck.unreadable ? `;<br>&bull; <strong>pages that could not be read at all: ${escapeHtml(pagesToCheck.unreadable)}</strong>` : ""}.`,
          "Then approve and send it, write a new draft, or ask the buyer for more documents.",
        ],
        { href: link, label: "Open the order" },
      ),
      text: `The draft report for ${order.property_address} is ready. Overall assessment: ${rating}.${qcProblems.length ? `\nAutomated checks still flag: ${qcProblems.join("; ")}` : ""}\nFinal quality control:\n${REVIEW_CHECKLIST.map((c, i) => `${i + 1}. ${c}`).join("\n")}\nCheck the top findings against their pages, and the scanned pages: ${
        pagesToCheck.scanned || "none"
      }${pagesToCheck.unreadable ? `\nCould not be read: ${pagesToCheck.unreadable}` : ""}\n${link}\n`,
    });
  }
  return { status: "in_review", approvedVersionId: null };
}

/**
 * Redraws an Expert draft with Brian's reviewer's notes (saved on the order). It reuses the
 * saved results of the run that wrote the draft, so the wording stays exactly what he reviewed
 * and nothing is paid for again. The old draft is discarded once the new one exists.
 */
export async function redrawDraft(orderId: string, versionId: string, key: string) {
  const db = supabaseAdmin();
  const { data: v } = await db.from("report_versions").select("id, status, created_by").eq("id", versionId).maybeSingle();
  if (!v || v.status !== "draft") return { status: "skipped" as const, reason: "not a draft" };
  const createdBy = String(v.created_by ?? "");
  if (!createdBy.startsWith("pipeline:"))
    throw new Error('This draft was uploaded by hand, so it can\'t be redrawn. Use "Write a new draft".');
  const order = await loadOrder(orderId);
  if (order.status !== "in_review") return { status: "skipped" as const, reason: `order is ${order.status}` };
  const result = await draftReport(orderId, order.submission_count, createdBy.slice("pipeline:".length), { key });
  if (result.status === "drafted" && result.version.id !== versionId) {
    await db.from("report_versions").update({ status: "discarded" }).eq("id", versionId).eq("status", "draft");
    await logEvent(orderId, "system", "report_redrawn", { from: versionId, to: result.version.id, version: result.version.version });
  }
  return { status: result.status };
}
